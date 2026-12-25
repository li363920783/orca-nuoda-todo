// The plugin's own worker. Orca starts it on the panel's first plugin.request and transpiles
// this file when it loads: no build step. The Nuoda (Plane) API token lives in the plugin's
// encrypted secrets; the base address, workspace, project, owner and filters are declared
// settings the person edits in Settings -> Plugins (or the panel's 配置 form).
//
// Data comes from Nuoda's Streamable HTTP MCP endpoint (`<base>/mcp`, JSON-RPC `tools/call`),
// which already returns Chinese field names, Markdown descriptions, presigned attachment links
// and server-side filtering by assignee / open state / project. v0.1 is read-only.
//
// It also polls while the plugin is enabled so the status bar item ("诺达 3") stays current.
import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import * as path from 'node:path'
import type {
  NuodaAttachment,
  NuodaComment,
  NuodaDetailResult,
  NuodaItem,
  NuodaListResult
} from './protocol'

const TOKEN_KEY = 'token'
const STATUS_BAR_ID = 'nuoda-pending'
const COMMAND_ID = 'nuoda.open'
const PANEL_ID = 'nuoda'
const DEFAULT_BASE = 'https://plane.ynzykj.com'
const DEFAULT_OWNER = '我'
const DEFAULT_LIMIT = 100
const DEFAULT_POLL_MINUTES = 5
/** MCP `search_work_items` accepts at most 100 per page; the `limit` setting caps at 200. */
const MCP_PAGE_MAX = 100

class NuodaError extends Error {
  constructor(
    readonly reason: 'not_configured' | 'api_error' | 'network_error',
    message: string
  ) {
    super(message)
  }
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    .map((entry) => entry.trim())
}

/** Nuoda sends Beijing local time ("2026-12-25 12:16") or full ISO strings; normalize to ms. */
function toMs(value: unknown): number {
  if (typeof value !== 'string' || !value) return 0
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T') + '+08:00')
  return Number.isNaN(parsed) ? 0 : parsed
}

function toNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Parse a JSON-RPC reply body; SSE (`data:` lines) is tolerated as a fallback. */
function parseRpc(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Not plain JSON; try SSE data lines below.
  }
  const lines = trimmed.split(/\r?\n/).filter((line) => line.startsWith('data:'))
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed: unknown = JSON.parse(lines[index].slice(5).trim())
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // Try an earlier line.
    }
  }
  return null
}

/** Non-2xx bodies are either `{error: "text"}` or JSON-RPC `{error: {code, message}}`. */
function responseErrorDetail(body: Record<string, unknown> | null): string {
  if (!body) return ''
  const error = body['error']
  if (typeof error === 'string') return error.trim()
  if (error && typeof error === 'object' && !Array.isArray(error)) {
    return text((error as Record<string, unknown>)['message'], '')
  }
  return ''
}

function mcpText(result: Record<string, unknown>): string {
  const content = Array.isArray(result['content']) ? result['content'] : []
  const parts: string[] = []
  for (const entry of content) {
    if (entry && typeof entry === 'object') {
      const record = entry as Record<string, unknown>
      if (record['type'] === 'text' && typeof record['text'] === 'string') {
        parts.push(record['text'])
      }
    }
  }
  return parts.join('')
}

/**
 * Calls one read-only Nuoda MCP tool and returns its parsed JSON payload. The token is only
 * ever sent in the Authorization header; it never appears in thrown messages or logs.
 */
async function mcpCall(
  base: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args }
      }),
      signal
    })
  } catch (error) {
    throw new NuodaError(
      'network_error',
      `连接诺达失败：${error instanceof Error ? error.message : String(error)}`
    )
  }

  const raw = await response.text().catch(() => '')
  const body = parseRpc(raw)
  if (!response.ok) {
    const detail = responseErrorDetail(body)
    throw new NuodaError(
      'api_error',
      `诺达返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`
    )
  }
  if (!body) throw new NuodaError('api_error', '诺达返回了空响应')

  const rpcError = responseErrorDetail(body)
  if (body['error'] !== undefined) {
    throw new NuodaError('api_error', `诺达 MCP 错误：${rpcError || '未知错误'}`)
  }
  const result = body['result']
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new NuodaError('api_error', '诺达返回了意外的响应格式')
  }
  const resultRecord = result as Record<string, unknown>
  const payload = mcpText(resultRecord)
  if (resultRecord['isError'] === true) {
    throw new NuodaError('api_error', payload || '诺达 MCP 工具返回错误')
  }
  try {
    return JSON.parse(payload)
  } catch {
    return payload
  }
}

type ListOptions = { signal?: AbortSignal }
type SearchPage = { items: Record<string, unknown>[]; total: number; hasMore: boolean }

async function searchWorkItems(
  base: string,
  token: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<SearchPage> {
  const raw = await mcpCall(base, token, 'search_work_items', args, signal)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new NuodaError('api_error', '诺达返回了意外的列表数据')
  }
  const record = raw as Record<string, unknown>
  const items = Array.isArray(record['items'])
    ? record['items'].filter(
        (entry): entry is Record<string, unknown> =>
          !!entry && typeof entry === 'object' && !Array.isArray(entry)
      )
    : []
  return {
    items,
    total: toNumber(record['total'], items.length),
    hasMore: record['has_more'] === true
  }
}

function itemLink(value: unknown, base: string, slug: string, id: string): string {
  const raw = text(value, '')
  if (raw) return raw
  const tail = `/browse/${encodeURIComponent(id)}/`
  return slug ? `${base}/${slug}${tail}` : `${base}${tail}`
}

function normalizeItem(
  row: Record<string, unknown>,
  base: string,
  slug: string
): NuodaItem {
  const id = text(row['id'], '')
  const shortId = row['short_id'] === undefined || row['short_id'] === null ? '' : String(row['short_id'])
  const updated = text(row['updated_at'], '')
  return {
    id,
    shortId,
    type: text(row['type'], ''),
    title: text(row['name'], '(无标题)'),
    state: text(row['state'], '-'),
    priority: text(row['priority'], '无'),
    assignees: strings(row['assignees']),
    creator: text(row['creator'], ''),
    system: text(row['system'], ''),
    project: text(row['project'], ''),
    labels: strings(row['labels']),
    created: text(row['created_at'], ''),
    updated,
    updatedAt: toMs(updated),
    link: itemLink(row['url'], base, slug, id)
  }
}

function normalizeDetail(
  raw: Record<string, unknown>,
  requestedId: string,
  base: string,
  slug: string,
  fetchedAt: number
): NuodaDetailResult {
  const id = text(raw['id'], requestedId)
  const shortId = raw['short_id'] === undefined || raw['short_id'] === null ? '' : String(raw['short_id'])
  const attachments: NuodaAttachment[] = (Array.isArray(raw['attachments']) ? raw['attachments'] : [])
    .filter(
      (entry): entry is Record<string, unknown> =>
        !!entry && typeof entry === 'object' && !Array.isArray(entry)
    )
    .map((entry) => ({
      id: text(entry['id'], ''),
      name: text(entry['name'], '附件'),
      size: toNumber(entry['size'], 0),
      uploadedBy: text(entry['uploaded_by'], ''),
      uploadedAt: text(entry['uploaded_at'], ''),
      url: text(entry['download_url'], '')
    }))
    .filter((attachment) => attachment.url !== '')
  const comments: NuodaComment[] = (Array.isArray(raw['comments']) ? raw['comments'] : [])
    .filter(
      (entry): entry is Record<string, unknown> =>
        !!entry && typeof entry === 'object' && !Array.isArray(entry)
    )
    .map((entry) => ({
      id: text(entry['id'], ''),
      author: text(entry['author'], '-'),
      created: text(entry['created_at'], ''),
      content: typeof entry['content'] === 'string' ? entry['content'] : ''
    }))
    .filter((comment) => comment.content.trim() !== '')

  return {
    ok: true,
    id,
    shortId,
    type: text(raw['type'], ''),
    title: text(raw['name'], '(无标题)'),
    state: text(raw['state'], '-'),
    priority: text(raw['priority'], '无'),
    assignees: strings(raw['assignees']),
    creator: text(raw['creator'], ''),
    system: text(raw['system'], ''),
    project: text(raw['project'], ''),
    labels: strings(raw['labels']),
    modules: strings(raw['modules']),
    created: text(raw['created_at'], ''),
    updated: text(raw['updated_at'], ''),
    link: itemLink(raw['url'], base, slug, id),
    nextState: text(raw['next_state'], ''),
    description: typeof raw['description'] === 'string' ? raw['description'] : '',
    attachments,
    commentCount: toNumber(raw['comment_count'], comments.length),
    comments,
    fetchedAt
  }
}

type Config = {
  base: string
  slug: string
  project: string
  owner: string
  onlyOpen: boolean
  limit: number
}

async function readConfig(orca: OrcaWorkerApi): Promise<Config & { token: string }> {
  const settings = await orca.settings.get()
  const rawBase = text(settings['planeBase'], DEFAULT_BASE).replace(/\/+$/, '')
  const validBase = /^https?:\/\//i.test(rawBase)
  const rawLimit = settings['limit']
  const rawOwner = text(settings['owner'], '')
  return {
    base: validBase ? rawBase : '',
    slug: text(settings['workspaceSlug'], ''),
    project: text(settings['project'], ''),
    owner: rawOwner || DEFAULT_OWNER,
    onlyOpen: settings['onlyOpen'] !== false,
    limit: Math.min(
      200,
      Math.max(
        1,
        typeof rawLimit === 'number' && Number.isFinite(rawLimit)
          ? Math.round(rawLimit)
          : DEFAULT_LIMIT
      )
    ),
    token: text(await orca.secrets.get(TOKEN_KEY), '')
  }
}

/**
 * One Nuoda read used by both `nuoda.list` and the status-bar poll: server-side filter by
 * assignee / project / open state, newest update first, capped by the `limit` setting.
 */
async function loadList(orca: OrcaWorkerApi, options: ListOptions = {}): Promise<NuodaListResult> {
  const config = await readConfig(orca)
  const base: NuodaListResult = {
    ok: false,
    owner: config.owner,
    project: config.project,
    onlyOpen: config.onlyOpen,
    hasToken: config.token.length > 0,
    fetchedAt: Date.now(),
    items: [],
    total: 0,
    openCount: 0
  }
  if (!config.base) return { ...base, reason: 'not_configured' }
  if (!config.token) return { ...base, reason: 'no_token' }

  const filter = (openOnly: boolean): Record<string, unknown> => {
    const args: Record<string, unknown> = {
      assignee: config.owner,
      open_only: openOnly,
      order_by: 'updated'
    }
    if (config.project) args['project'] = config.project
    return args
  }

  try {
    const rows: Record<string, unknown>[] = []
    let total = 0
    let page = 1
    // `limit` is at most 200 and MCP serves at most 100 per page, so at most two pages.
    while (rows.length < config.limit && page <= 2) {
      const pageLimit = Math.min(MCP_PAGE_MAX, config.limit - rows.length)
      const result = await searchWorkItems(
        config.base,
        config.token,
        { ...filter(config.onlyOpen), limit: pageLimit, page },
        options.signal
      )
      if (page === 1) total = result.total
      rows.push(...result.items)
      if (!result.hasMore || result.items.length === 0) break
      page += 1
    }

    // The status bar counts open items even when the list shows all states.
    // -1 means the count could not be read; the UI shows "—" instead of a misleading 0.
    let openCount = total
    if (!config.onlyOpen) {
      try {
        const openResult = await searchWorkItems(
          config.base,
          config.token,
          { ...filter(true), limit: 1, page: 1 },
          options.signal
        )
        openCount = openResult.total
      } catch (error) {
        orca.log(
          `读取未完成计数失败：${error instanceof Error ? error.message : String(error)}`
        )
        openCount = -1
      }
    }

    const items = rows
      .map((row) => normalizeItem(row, config.base, config.slug))
      .filter((item) => item.id !== '')
      .sort((left, right) => right.updatedAt - left.updatedAt)

    return {
      ...base,
      ok: true,
      fetchedAt: Date.now(),
      items: items.slice(0, config.limit),
      total,
      openCount
    }
  } catch (error) {
    return {
      ...base,
      reason: error instanceof NuodaError ? error.reason : 'network_error',
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

async function loadDetail(
  orca: OrcaWorkerApi,
  id: string,
  signal?: AbortSignal
): Promise<NuodaDetailResult> {
  try {
    const config = await readConfig(orca)
    if (!config.base) return { ok: false, message: '还没有配置 Plane 基地址' }
    if (!config.token) return { ok: false, message: '还没有配置诺达访问令牌' }
    const raw = await mcpCall(config.base, config.token, 'get_work_item', { id }, signal)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, message: '诺达返回了意外的详情数据' }
    }
    return normalizeDetail(raw as Record<string, unknown>, id, config.base, config.slug, Date.now())
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

// --- Panel reveal (status bar click) -------------------------------------------------------

let externalCli = true

/** Test hook: keeps worker tests from forking the real `orca` CLI. */
export function setExternalCliEnabled(enabled: boolean): void {
  externalCli = enabled
}

function runCli(args: string[]): Promise<{ ok: boolean; stdout: string }> {
  const windows = process.platform === 'win32'
  const dirs = [
    path.dirname(process.execPath),
    '/Applications/Orca.app/Contents/Resources/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ]
  const env = {
    ...process.env,
    PATH: [...dirs, process.env['PATH'] ?? ''].filter(Boolean).join(path.delimiter)
  }
  return new Promise((resolve) => {
    execFile(
      windows ? 'orca.cmd' : 'orca',
      args,
      { env, timeout: 5000, shell: windows, windowsHide: true },
      (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? '') })
    )
  })
}

/** No host method opens a plugin panel; `orca plugin open` is the only way. */
async function revealPanel(orca: OrcaWorkerApi): Promise<void> {
  if (!externalCli) return
  try {
    if ((await runCli(['plugin', 'open', `local.nuoda-todo`, '--panel', PANEL_ID])).ok) return
    // Installed from the catalog the key is <owner>.nuoda-todo, so ask Orca which one it is.
    const key = (await runCli(['plugin', 'list'])).stdout.match(/^([\w.-]+\.nuoda-todo)\s+/m)?.[1]
    if (key && (await runCli(['plugin', 'open', key, '--panel', PANEL_ID])).ok) return
    if (orca.host.has('commands.run')) {
      await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
    }
  } catch (error) {
    orca.log(`打开面板失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

// --- Status bar polling --------------------------------------------------------------------

function clampPollMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_POLL_MINUTES
  return Math.min(60, Math.max(1, Math.round(value)))
}

type TimerHandle = number

let stopped = false
let pollingEnabled = true
let polling = false
let timer: TimerHandle | undefined
let settingsSub: { dispose(): void } | undefined
let cmdSub: { dispose(): void } | undefined

/** Test hook: keeps worker tests deterministic by not starting the poll timer. */
export function setPollingEnabled(enabled: boolean): void {
  pollingEnabled = enabled
}

async function updateStatusBar(
  orca: OrcaWorkerApi,
  value: string,
  tone: 'neutral' | 'warning',
  tooltip: string
): Promise<void> {
  await orca.host.call('statusBar.update', {
    id: STATUS_BAR_ID,
    text: value,
    tone,
    tooltip
  })
}

async function pollOnce(orca: OrcaWorkerApi): Promise<void> {
  if (stopped || polling) return
  polling = true
  try {
    const result = await loadList(orca, { signal: AbortSignal.timeout(20_000) })
    if (!result.ok) {
      if (result.reason === 'not_configured' || result.reason === 'no_token') {
        await updateStatusBar(orca, '诺达 –', 'neutral', '诺达待办：先配置访问令牌')
      } else {
        orca.log(`诺达轮询失败（${result.reason ?? 'unknown'}）：${result.message ?? ''}`)
      }
      return
    }
    const openCount = result.openCount
    if (openCount < 0) {
      await updateStatusBar(orca, '诺达 ?', 'neutral', '未完成计数读取失败，稍后重试')
    } else {
      await updateStatusBar(
        orca,
        `诺达 ${openCount}`,
        openCount > 0 ? 'warning' : 'neutral',
        `未完成 ${openCount} 条`
      )
    }
    orca.panels.post('nuoda.changed', { fetchedAt: result.fetchedAt, openCount })
  } catch (error) {
    orca.log(`诺达轮询异常：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    polling = false
  }
}

function startPolling(orca: OrcaWorkerApi): void {
  if (!pollingEnabled || stopped) return
  void pollOnce(orca)
  void orca.settings
    .get()
    .then((settings) => {
      if (stopped) return
      if (timer !== undefined) clearInterval(timer)
      const minutes = clampPollMinutes(settings['pollMinutes'])
      timer = setInterval(() => {
        void pollOnce(orca)
      }, minutes * 60_000)
    })
    .catch((error: unknown) => {
      orca.log(`诺达轮询配置读取失败：${error instanceof Error ? error.message : String(error)}`)
    })
}

export default function activate(orca: OrcaWorkerApi): void {
  stopped = false
  orca.panels.handle('nuoda.list', async (_input, context) =>
    loadList(orca, { signal: context.signal })
  )
  orca.panels.handle('nuoda.detail', async (input, context) =>
    loadDetail(orca, input.id, context.signal)
  )
  cmdSub = orca.commands.register(COMMAND_ID, async () => {
    await revealPanel(orca)
    return '已打开诺达待办面板'
  })

  if (!pollingEnabled) return
  startPolling(orca)
  settingsSub = orca.settings.onDidChange(() => startPolling(orca))
}

export function deactivate(): void {
  stopped = true
  if (timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
  settingsSub?.dispose()
  settingsSub = undefined
  cmdSub?.dispose()
  cmdSub = undefined
}
