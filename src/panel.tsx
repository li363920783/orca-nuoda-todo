// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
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
  Skeleton,
  Spinner,
  Stack,
  Switch,
  Text,
  host,
  type IconName,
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
type ItemGroup = { state: string; items: NuodaItem[] }

/** Presigned attachment links are valid for 30 minutes; refresh the detail before that. */
const ATTACHMENT_REFRESH_MS = 25 * 60 * 1000

/** Open states come first, in workflow order; closed states go last. Others keep arrival order. */
const OPEN_STATE_ORDER = ['进行中', '待处理', '测试中', '产品体验']
const CLOSED_STATES = new Set(['已完成', '已拒绝'])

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
const lastViewed = atom('')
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
  set(lastViewed, item.id)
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

function typeIcon(type: string): IconName {
  if (type === '缺陷') return 'bug'
  if (type === '需求') return 'flag'
  return 'check'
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

function openCountTone(openCount: number): Tone {
  if (openCount > 0) return 'warning'
  if (openCount === 0) return 'success'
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

function stateRank(stateValue: string): number {
  if (CLOSED_STATES.has(stateValue)) return 100
  const index = OPEN_STATE_ORDER.indexOf(stateValue)
  return index >= 0 ? index : OPEN_STATE_ORDER.length
}

/** Groups rows by state, keeping the server's order inside each group. */
function groupItems(items: NuodaItem[]): ItemGroup[] {
  const groups = new Map<string, NuodaItem[]>()
  const firstSeen = new Map<string, number>()
  for (const item of items) {
    if (!groups.has(item.state)) {
      firstSeen.set(item.state, groups.size)
      groups.set(item.state, [])
    }
    groups.get(item.state)?.push(item)
  }
  return [...groups.entries()]
    .map(([stateValue, grouped]) => ({ state: stateValue, items: grouped }))
    .sort(
      (left, right) =>
        stateRank(left.state) - stateRank(right.state) ||
        (firstSeen.get(left.state) ?? 0) - (firstSeen.get(right.state) ?? 0)
    )
}

function hasActiveFilters(value: Filters): boolean {
  return (
    value.type !== 'all' ||
    value.state !== 'all' ||
    value.priority !== 'all' ||
    value.keyword.trim() !== ''
  )
}

function clearFilters(): void {
  set(filters, { type: 'all', state: 'all', priority: 'all', keyword: '' })
}

function DetailView(): OrcaNode {
  const current = read(detail)
  if (current === null) return null
  const result = current.phase === 'ready' ? current.result : null
  const ready = result?.ok === true ? result : null

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="sm">
        <Button variant="ghost" size="sm" onPress={closeDetail}>
          ← 返回列表
        </Button>
      </Row>

      {current.phase === 'loading' ? (
        <Stack gap="sm">
          <Spinner label="正在读取详情…" />
          <Box border background="card" radius="lg" padding="md">
            <Skeleton lines={4} label="详情加载中" />
          </Box>
        </Stack>
      ) : null}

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
          <Stack gap="sm">
            <Heading level={1}>{ready.title}</Heading>
            <Row gap="xs" wrap align="center">
              <Badge tone={typeTone(ready.type)}>{ready.type || '工作项'}</Badge>
              <Badge tone={stateTone(ready.state)}>{ready.state}</Badge>
              {ready.priority && ready.priority !== '无' ? (
                <Badge tone={priorityTone(ready.priority)}>{ready.priority}</Badge>
              ) : null}
              {ready.system ? <Badge tone="neutral">{ready.system}</Badge> : null}
            </Row>
          </Stack>

          <Row gap="sm" wrap align="center">
            <Button
              variant="solid"
              tone="accent"
              icon="open-external"
              onPress={() => void openExternal(ready.link)}
            >
              在诺达打开
            </Button>
            <Button variant="outline" icon="refresh" onPress={() => void refreshDetail()}>
              刷新详情
            </Button>
          </Row>

          <Box border background="card" radius="lg" padding="md">
            <KeyValue
              label="工作项信息"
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
          </Box>

          <Stack gap="sm">
            <Text weight="semibold" size="sm">
              描述
            </Text>
            <Box border background="card" radius="lg" padding="md">
              <Markdown content={ready.description || '（无描述）'} />
            </Box>
          </Stack>

          {ready.attachments.length > 0 ? (
            <Stack gap="sm">
              <Text weight="semibold" size="sm">{`附件 ${ready.attachments.length}`}</Text>
              {ready.attachments.map((attachment) => (
                <Box
                  key={attachment.id || attachment.name}
                  direction="row"
                  align="center"
                  gap="sm"
                  border
                  background="card"
                  radius="lg"
                  padding="sm"
                >
                  <Box direction="column" gap="xs" grow>
                    <Text size="sm" weight="medium">
                      {attachment.name}
                    </Text>
                    <Text muted size="xs">
                      {attachmentMeta(attachment)}
                    </Text>
                  </Box>
                  <Box shrink={false}>
                    <Button
                      size="sm"
                      variant="outline"
                      icon="open-external"
                      onPress={() => void openAttachment(ready, attachment)}
                    >
                      打开附件
                    </Button>
                  </Box>
                </Box>
              ))}
              <Text muted size="xs">
                附件下载链接 30 分钟内有效；过期后点「刷新详情」再打开。
              </Text>
            </Stack>
          ) : null}

          {ready.comments.length > 0 ? (
            <Stack gap="sm">
              <Text weight="semibold" size="sm">{`评论 ${ready.commentCount || ready.comments.length}`}</Text>
              {ready.comments.map((comment, index) => (
                <Box
                  key={comment.id || `${comment.created}:${index}`}
                  direction="column"
                  gap="sm"
                  border
                  background="card"
                  radius="lg"
                  padding="sm"
                >
                  <Row justify="between" align="center" gap="sm" wrap>
                    <Text size="sm" weight="semibold">
                      {comment.author}
                    </Text>
                    <Text muted size="xs">
                      {comment.created}
                    </Text>
                  </Row>
                  <Markdown content={comment.content} />
                </Box>
              ))}
            </Stack>
          ) : null}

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
  const lastViewedId = read(lastViewed)
  const result = view.phase === 'ready' ? view.result : null
  const items = result?.items ?? []
  const shown = result ? visibleItems(result) : []
  const stateLabels = [...new Set(items.map((item) => item.state))]
  const groups = groupItems(shown)
  const filtering = hasActiveFilters(currentFilters)

  return (
    <Stack gap="md">
      <Row justify="between" align="start" gap="sm">
        <Stack gap="xs">
          <Heading level={1}>诺达待办</Heading>
          <Row gap="xs" wrap align="center">
            <Text muted size="xs">
              {result
                ? `${result.project || '全部项目'} · ${result.owner}`
                : '按诺达负责人筛选（需求 / 任务 / 缺陷）'}
            </Text>
            {liveState ? (
              <Badge tone={openCountTone(liveState.openCount)}>
                {liveState.openCount >= 0
                  ? `未完成 ${liveState.openCount} 条`
                  : '未完成 — 条（计数读取失败）'}
              </Badge>
            ) : null}
          </Row>
        </Stack>
        <IconButton
          icon="refresh"
          label="刷新"
          tooltip="刷新"
          variant="outline"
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
          {view.phase === 'loading' ? (
            <Stack gap="sm">
              <Spinner label="正在读取诺达…" />
              {[0, 1, 2].map((slot) => (
                <Box key={slot} border background="card" radius="lg" padding="md">
                  <Skeleton lines={2} label="加载待办" />
                </Box>
              ))}
            </Stack>
          ) : null}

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
              <Box direction="column" gap="sm" padding="sm" border background="muted" radius="lg">
                <Input
                  label="关键字"
                  placeholder="搜索标题…"
                  type="search"
                  value={currentFilters.keyword}
                  onChange={(value) => set(filters, { ...read(filters), keyword: value })}
                />
                <Grid columns={3} gap="sm">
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
              </Box>
              {filtering ? (
                <Row justify="between" align="center" gap="sm">
                  <Text muted size="xs">{`筛选后 ${shown.length} / ${items.length} 条`}</Text>
                  <Button size="sm" variant="ghost" icon="close" onPress={clearFilters}>
                    清除筛选
                  </Button>
                </Row>
              ) : null}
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
            >
              <Button variant="outline" size="sm" onPress={clearFilters}>
                清除筛选
              </Button>
            </EmptyState>
          ) : null}

          {result?.ok && shown.length > 0 ? (
            <Stack gap="lg">
              {groups.map((group) => (
                <Stack key={group.state} gap="sm">
                  <Row justify="between" align="center" gap="sm">
                    <Row gap="xs" align="center">
                      <Badge tone={stateTone(group.state)}>{group.state}</Badge>
                      <Text muted size="xs">{`${group.items.length} 条`}</Text>
                    </Row>
                  </Row>
                  {group.items.map((item) => (
                    <Box key={item.id} border background="card" radius="lg" padding="none">
                      <List label={item.title}>
                        <ListItem
                          icon={typeIcon(item.type)}
                          current={item.id === lastViewedId}
                          onPress={() => void openDetail(item)}
                        >
                          <Stack gap="xs">
                            <Text size="sm" weight="medium">
                              {item.title}
                            </Text>
                            <Row gap="xs" wrap align="center">
                              <Badge tone={typeTone(item.type)}>{item.type || '工作项'}</Badge>
                              {item.priority && item.priority !== '无' ? (
                                <Badge tone={priorityTone(item.priority)}>{item.priority}</Badge>
                              ) : null}
                              <Text muted size="xs">
                                {item.id}
                              </Text>
                            </Row>
                            <Text muted size="xs">
                              {`${item.assignees.join('、') || '未指派'} · ${item.updated}`}
                            </Text>
                          </Stack>
                        </ListItem>
                      </List>
                    </Box>
                  ))}
                </Stack>
              ))}
            </Stack>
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
