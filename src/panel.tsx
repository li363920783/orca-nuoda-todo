// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Collapsible,
  EmptyState,
  Grid,
  Heading,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  host,
  type PanelContext,
  type Tone
} from 'orca'
import type { OrcaNode } from 'orca'
import type {
  NuodaAttachment,
  NuodaDetail,
  NuodaDetailResult,
  NuodaItem,
  NuodaListResult
} from './protocol'

type ListState =
  | { phase: 'loading' }
  | { phase: 'ready'; result: NuodaListResult }
  | { phase: 'error'; message: string }

type DetailState =
  | { phase: 'loading'; item: NuodaItem }
  | { phase: 'ready'; item: NuodaItem; result: NuodaDetailResult }
  | { phase: 'error'; item: NuodaItem; message: string }

type Filters = { type: string; state: string; priority: string; keyword: string }

/** Presigned attachment links are valid for 30 minutes; refresh the detail before that. */
const ATTACHMENT_REFRESH_MS = 25 * 60 * 1000

const state = atom<ListState>({ phase: 'loading' })
const config = atom({
  planeBase: 'https://plane.ynzykj.com',
  workspaceSlug: 'yinuo',
  project: '',
  owner: '我',
  onlyOpen: true
})
const tokenDraft = atom('')
const busy = atom(false)
const configOpen = atom(false)
const filters = atom<Filters>({ type: 'all', state: 'all', priority: 'all', keyword: '' })
const detail = atom<DetailState | null>(null)
const detailSeq = atom(0)
const live = atom<{ fetchedAt: number; openCount: number } | null>(null)
const actionError = atom('')

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function refresh(silent = false): Promise<void> {
  if (!silent) set(state, { phase: 'loading' })
  try {
    const result = await plugin.request('nuoda.list', { force: true })
    set(state, { phase: 'ready', result })
    if (result.fetchedAt) {
      set(live, { fetchedAt: result.fetchedAt, openCount: result.openCount })
    }
    if (result.reason === 'not_configured') set(configOpen, true)
  } catch (error) {
    if (!silent) set(state, { phase: 'error', message: messageOf(error) })
  }
}

async function saveToken(): Promise<void> {
  const value = read(tokenDraft).trim()
  if (!value) return
  set(busy, true)
  try {
    await host.call('secrets.set', { key: 'token', value })
    set(tokenDraft, '')
    await refresh()
  } catch (error) {
    set(state, { phase: 'error', message: messageOf(error) })
  } finally {
    set(busy, false)
  }
}

async function saveConfig(): Promise<void> {
  const current = read(config)
  set(busy, true)
  try {
    await host.call('settings.set', { key: 'planeBase', value: current.planeBase.trim() })
    await host.call('settings.set', { key: 'workspaceSlug', value: current.workspaceSlug.trim() })
    await host.call('settings.set', { key: 'project', value: current.project.trim() })
    await host.call('settings.set', { key: 'owner', value: current.owner.trim() })
    await host.call('settings.set', { key: 'onlyOpen', value: current.onlyOpen })
    await refresh()
  } catch (error) {
    set(state, { phase: 'error', message: messageOf(error) })
  } finally {
    set(busy, false)
  }
}

/** Bumped for each detail request so a late reply cannot overwrite a newer view. */
function nextDetailSeq(): number {
  const next = read(detailSeq) + 1
  set(detailSeq, next)
  return next
}

/** True while this exact request is still the one the person is looking at. */
function stillShowing(item: NuodaItem, seq: number): boolean {
  const current = read(detail)
  return read(detailSeq) === seq && current !== null && current.item.id === item.id
}

async function openDetail(item: NuodaItem): Promise<void> {
  const seq = nextDetailSeq()
  set(actionError, '')
  set(detail, { phase: 'loading', item })
  try {
    const result = await plugin.request('nuoda.detail', { id: item.id })
    if (stillShowing(item, seq)) set(detail, { phase: 'ready', item, result })
  } catch (error) {
    if (stillShowing(item, seq)) set(detail, { phase: 'error', item, message: messageOf(error) })
  }
}

function closeDetail(): void {
  nextDetailSeq()
  set(actionError, '')
  set(detail, null)
}

async function refreshDetail(): Promise<void> {
  const current = read(detail)
  if (current === null) return
  const item = current.item
  const seq = nextDetailSeq()
  try {
    const result = await plugin.request('nuoda.detail', { id: item.id })
    if (stillShowing(item, seq)) set(detail, { phase: 'ready', item, result })
  } catch (error) {
    if (stillShowing(item, seq)) set(detail, { phase: 'error', item, message: messageOf(error) })
  }
}

async function openExternal(url: string): Promise<void> {
  if (!url) return
  set(actionError, '')
  try {
    await host.call('shell.openExternal', { url })
  } catch (error) {
    set(actionError, `打开链接失败：${messageOf(error)}`)
  }
}

async function openAttachment(detailResult: NuodaDetail, attachment: NuodaAttachment): Promise<void> {
  let url = attachment.url
  const seq = read(detailSeq)
  // Links expire 30 minutes after the detail was read: fetch a fresh one before opening.
  if (Date.now() - detailResult.fetchedAt > ATTACHMENT_REFRESH_MS) {
    try {
      const fresh = await plugin.request('nuoda.detail', { id: detailResult.id })
      if (fresh.ok) {
        const updated =
          fresh.attachments.find((entry) => entry.id === attachment.id) ??
          fresh.attachments.find((entry) => entry.name === attachment.name)
        if (updated?.url) url = updated.url
        const current = read(detail)
        if (
          read(detailSeq) === seq &&
          current !== null &&
          current.item.id === detailResult.id
        ) {
          set(detail, { phase: 'ready', item: current.item, result: fresh })
        }
      }
    } catch {
      // Fall back to the link we already have.
    }
  }
  if (url) await openExternal(url)
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('nuoda.changed', (payload) => {
      set(live, payload)
      // Keep a detail view undisturbed: only the open count above it changes.
      if (read(detail) === null) void refresh(true)
    })
  )
  void (async () => {
    try {
      const { settings } = await host.call('settings.get')
      set(config, {
        planeBase: String(settings['planeBase'] ?? 'https://plane.ynzykj.com'),
        workspaceSlug: String(settings['workspaceSlug'] ?? 'yinuo'),
        project: String(settings['project'] ?? ''),
        owner: String(settings['owner'] ?? '我'),
        onlyOpen: settings['onlyOpen'] !== false
      })
    } catch {
      // Settings are only used by the form below; the list request reads them in the worker.
    }
    if (!ctx.signal.aborted) await refresh()
  })()
}

function typeTone(type: string): Tone {
  if (type === '缺陷') return 'danger'
  if (type === '需求') return 'accent'
  return 'neutral'
}

function stateTone(stateValue: string): Tone {
  if (stateValue === '已完成') return 'success'
  if (stateValue === '进行中' || stateValue === '测试中' || stateValue === '产品体验') return 'warning'
  return 'neutral'
}

function priorityTone(priority: string): Tone {
  if (priority === '紧急' || priority === '高') return 'warning'
  return 'neutral'
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function attachmentMeta(attachment: NuodaAttachment): string {
  return [formatSize(attachment.size), attachment.uploadedBy, attachment.uploadedAt]
    .filter(Boolean)
    .join(' · ')
}

const PRIORITY_FILTERS = [
  { value: 'all', label: '全部' },
  { value: '紧急', label: '紧急' },
  { value: '高', label: '高' },
  { value: '中', label: '中' },
  { value: '低', label: '低' },
  { value: '无', label: '无' }
]

function visibleItems(result: NuodaListResult): NuodaItem[] {
  const current = read(filters)
  const keyword = current.keyword.trim().toLowerCase()
  return result.items.filter((item) => {
    if (current.type !== 'all' && item.type !== current.type) return false
    if (current.state !== 'all' && item.state !== current.state) return false
    if (current.priority !== 'all' && item.priority !== current.priority) return false
    if (keyword && !item.title.toLowerCase().includes(keyword)) return false
    return true
  })
}

function DetailView(): OrcaNode {
  const current = read(detail)
  if (current === null) return null
  const result = current.phase === 'ready' ? current.result : null
  const ready = result?.ok === true ? result : null

  return (
    <Stack gap="md">
      <Button variant="ghost" onPress={closeDetail}>
        ← 返回列表
      </Button>

      {current.phase === 'loading' ? <Spinner label="正在读取详情…" /> : null}

      {current.phase === 'error' ? (
        <Callout tone="danger" title="读取详情失败">
          {current.message}
        </Callout>
      ) : null}

      {result && !result.ok ? (
        <Callout tone="danger" title="读取详情失败">
          {result.message}
        </Callout>
      ) : null}

      {ready ? (
        <Stack gap="md">
          <Heading level={3}>{ready.title}</Heading>
          <Row gap="xs" wrap align="center">
            <Badge tone={typeTone(ready.type)}>{ready.type || '工作项'}</Badge>
            <Badge tone={stateTone(ready.state)}>{ready.state}</Badge>
            {ready.priority ? <Badge tone="neutral">{ready.priority}</Badge> : null}
            {ready.system ? <Badge tone="neutral">{ready.system}</Badge> : null}
          </Row>
          <KeyValue
            items={[
              {
                label: '编号',
                value: ready.shortId ? `${ready.id}（${ready.shortId}）` : ready.id
              },
              { label: '负责人', value: ready.assignees.length > 0 ? ready.assignees.join('、') : '-' },
              { label: '创建人', value: ready.creator || '-' },
              { label: '项目', value: ready.project || '-' },
              { label: '所属系统', value: ready.system || '-' },
              { label: '创建时间', value: ready.created || '-' },
              { label: '更新时间', value: ready.updated || '-' }
            ]}
          />
          <Markdown content={ready.description || '（无描述）'} />

          {ready.attachments.length > 0 ? (
            <Stack gap="sm">
              <Text weight="semibold">{`附件 ${ready.attachments.length}`}</Text>
              {ready.attachments.map((attachment) => (
                <Card
                  key={attachment.id || attachment.name}
                  title={attachment.name}
                  description={attachmentMeta(attachment)}
                >
                  <Button
                    size="sm"
                    variant="outline"
                    icon="open-external"
                    onPress={() => void openAttachment(ready, attachment)}
                  >
                    打开附件
                  </Button>
                </Card>
              ))}
              <Text muted size="xs">
                附件下载链接 30 分钟内有效；过期后点「刷新详情」再打开。
              </Text>
            </Stack>
          ) : null}

          {ready.comments.length > 0 ? (
            <Stack gap="sm">
              <Text weight="semibold">{`评论 ${ready.commentCount || ready.comments.length}`}</Text>
              {ready.comments.map((comment, index) => (
                <Card
                  key={comment.id || `${comment.created}:${index}`}
                  title={comment.author}
                  description={comment.created}
                >
                  <Markdown content={comment.content} />
                </Card>
              ))}
            </Stack>
          ) : null}

          <Row gap="sm" wrap align="center">
            <Button
              variant="outline"
              icon="open-external"
              onPress={() => void openExternal(ready.link)}
            >
              在诺达打开
            </Button>
            <Button variant="ghost" icon="refresh" onPress={() => void refreshDetail()}>
              刷新详情
            </Button>
          </Row>

          <Text muted size="xs">
            {`最近读取 ${new Date(ready.fetchedAt).toLocaleTimeString()}`}
          </Text>
        </Stack>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const view = read(state)
  const current = read(config)
  const working = read(busy)
  const currentFilters = read(filters)
  const liveState = read(live)
  const result = view.phase === 'ready' ? view.result : null
  const items = result?.items ?? []
  const shown = result ? visibleItems(result) : []
  const stateLabels = [...new Set(items.map((item) => item.state))]

  return (
    <Stack gap="md">
      <Row justify="between" align="start">
        <Stack gap="none">
          <Heading level={2}>诺达待办</Heading>
          <Text muted size="xs">
            {result
              ? `${result.project || '全部项目'} · ${result.owner}`
              : '按诺达负责人筛选（需求 / 任务 / 缺陷）'}
          </Text>
          {liveState ? (
            <Text muted size="xs">
              {liveState.openCount >= 0 ? `未完成 ${liveState.openCount} 条` : '未完成 — 条（计数读取失败）'}
            </Text>
          ) : null}
        </Stack>
        <IconButton
          icon="refresh"
          label="刷新"
          variant="ghost"
          disabled={view.phase === 'loading'}
          onPress={() => void refresh()}
        />
      </Row>

      {read(actionError) ? (
        <Callout tone="danger" title="操作失败">
          {read(actionError)}
        </Callout>
      ) : null}

      {read(detail) !== null ? (
        <DetailView />
      ) : (
        <Stack gap="md">
          {view.phase === 'loading' ? <Spinner label="正在读取诺达…" /> : null}

          {view.phase === 'error' ? (
            <Callout tone="danger" title="读取失败">
              {view.message}
            </Callout>
          ) : null}

          {result?.reason === 'not_configured' ? (
            <Callout tone="warning" title="先配置 Plane 基地址">
              <Stack gap="sm">
                <Text size="xs" muted>
                  在下方「配置」里填 Plane 基地址（默认 https://plane.ynzykj.com）后保存。
                </Text>
                <Button variant="outline" onPress={() => set(configOpen, true)}>
                  去配置
                </Button>
              </Stack>
            </Callout>
          ) : null}

          {result && !result.hasToken && result.reason !== 'not_configured' ? (
            <Callout tone="warning" title="还没有配置诺达令牌">
              <Stack gap="sm">
                <Text size="xs" muted>
                  在诺达网页「设置 → Profile → API Tokens」新建令牌（形如 plane_api_…）后粘贴到这里；
                  令牌只存在插件的加密 secrets 里，不进设置、不进仓库。
                </Text>
                <Text size="xs" muted>{`${current.planeBase}/settings/profile/api-tokens/`}</Text>
                <Input
                  label="访问令牌"
                  labelHidden
                  type="password"
                  placeholder="粘贴诺达 API 令牌"
                  value={read(tokenDraft)}
                  onChange={(value) => set(tokenDraft, value)}
                />
                <Button
                  disabled={working || read(tokenDraft).trim() === ''}
                  onPress={() => void saveToken()}
                >
                  保存并读取
                </Button>
              </Stack>
            </Callout>
          ) : null}

          {result && result.hasToken && !result.ok ? (
            <Callout tone="danger" title="诺达返回错误">
              {result.message ?? result.reason ?? '未知错误'}
            </Callout>
          ) : null}

          {result?.ok && items.length > 0 ? (
            <Stack gap="sm">
              <Grid columns={3}>
                <Select
                  label="类型"
                  value={currentFilters.type}
                  options={[
                    { value: 'all', label: '全部' },
                    { value: '需求', label: '需求' },
                    { value: '任务', label: '任务' },
                    { value: '缺陷', label: '缺陷' }
                  ]}
                  onChange={(value) => set(filters, { ...read(filters), type: value })}
                />
                <Select
                  label="状态"
                  value={currentFilters.state}
                  options={[
                    { value: 'all', label: '全部' },
                    ...stateLabels.map((label) => ({ value: label, label }))
                  ]}
                  onChange={(value) => set(filters, { ...read(filters), state: value })}
                />
                <Select
                  label="优先级"
                  value={currentFilters.priority}
                  options={PRIORITY_FILTERS}
                  onChange={(value) => set(filters, { ...read(filters), priority: value })}
                />
              </Grid>
              <Input
                label="关键字"
                placeholder="标题包含…"
                type="search"
                value={currentFilters.keyword}
                onChange={(value) => set(filters, { ...read(filters), keyword: value })}
              />
            </Stack>
          ) : null}

          {result?.ok && items.length === 0 ? (
            <EmptyState
              icon="check"
              title="没有待办"
              description={`${result.owner} 在${result.project || '全部项目'}下没有被指派的工作项。`}
            />
          ) : null}

          {result?.ok && items.length > 0 && shown.length === 0 ? (
            <EmptyState
              icon="filter"
              title="没有匹配的待办"
              description="调整类型、状态、优先级或关键字筛选。"
            />
          ) : null}

          {result?.ok && shown.length > 0 ? (
            <List label="诺达待办">
              {shown.map((item) => (
                <ListItem
                  key={item.id}
                  icon={item.type === '缺陷' ? 'bug' : item.type === '需求' ? 'flag' : 'check'}
                  title={item.title}
                  onPress={() => void openDetail(item)}
                >
                  <Row gap="xs" wrap align="center">
                    <Badge tone={typeTone(item.type)}>{item.type || '工作项'}</Badge>
                    <Badge tone={stateTone(item.state)}>{item.state}</Badge>
                    {item.priority && item.priority !== '无' ? (
                      <Badge tone={priorityTone(item.priority)}>{item.priority}</Badge>
                    ) : null}
                    <Text muted size="xs">
                      {`${item.id} · ${item.assignees.join('、') || '未指派'} · ${item.updated}`}
                    </Text>
                  </Row>
                </ListItem>
              ))}
            </List>
          ) : null}

          {result?.ok ? (
            <Text muted size="xs">
              {result.total > items.length
                ? `共 ${result.total} 条，显示 ${items.length} 条`
                : `共 ${result.total} 条`}
              {result.fetchedAt ? ` · 最近读取 ${new Date(result.fetchedAt).toLocaleTimeString()}` : ''}
            </Text>
          ) : null}

          <Collapsible
            title="配置"
            description="基地址、workspace slug、项目与负责人保存在 Orca 设置里"
            open={read(configOpen)}
            onChange={(open) => set(configOpen, open)}
          >
            <Stack gap="sm">
              <Input
                label="Plane 基地址"
                value={current.planeBase}
                placeholder="https://plane.ynzykj.com"
                onChange={(value) => set(config, { ...read(config), planeBase: value })}
              />
              <Input
                label="Workspace slug"
                value={current.workspaceSlug}
                placeholder="yinuo"
                onChange={(value) => set(config, { ...read(config), workspaceSlug: value })}
              />
              <Input
                label="项目（可空 = 全部项目）"
                value={current.project}
                placeholder="随访 或 SF"
                onChange={(value) => set(config, { ...read(config), project: value })}
              />
              <Input
                label="负责人"
                value={current.owner}
                placeholder="我"
                onChange={(value) => set(config, { ...read(config), owner: value })}
              />
              <Row justify="between" align="center">
                <Text size="xs">只显示未完成</Text>
                <Switch
                  label="只显示未完成"
                  checked={current.onlyOpen}
                  onChange={(checked) => set(config, { ...read(config), onlyOpen: checked })}
                />
              </Row>
              <Button variant="outline" disabled={working} onPress={() => void saveConfig()}>
                保存配置并刷新
              </Button>
            </Stack>
          </Collapsible>
        </Stack>
      )}
    </Stack>
  )
}
