// Runs src/worker.ts's activate(orca) with the orca object Orca passes, over a mock host.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

// The status-bar poll would otherwise race these fetch stubs with an initial tick.
main.setPollingEnabled(false)
// `nuoda.open` would otherwise fork the real `orca` CLI.
main.setExternalCliEnabled(false)

const ITEM_SF_1584 = {
  id: 'SF-1584',
  short_id: 1010032,
  type: '需求',
  system: '外网随访',
  name: '【H5三端优化】三端优化',
  state: '进行中',
  priority: '无',
  assignees: ['李茂林'],
  creator: '李培柱',
  created_at: '2026-12-24 18:57',
  updated_at: '2026-12-25 12:16',
  url: 'https://plane.ynzykj.com/yinuo/browse/SF-1584/',
  project: '随访',
  labels: []
}

const ITEM_SF_1576 = {
  id: 'SF-1576',
  short_id: 1010024,
  type: '缺陷',
  system: '兰大一内网',
  name: '随访员端话机录音上传失败',
  state: '进行中',
  priority: '高',
  assignees: ['李茂林'],
  creator: '李茂林',
  labels: ['来源：内网-兰大一'],
  created_at: '2026-12-24 12:33',
  updated_at: '2026-12-24 22:13',
  url: 'https://plane.ynzykj.com/yinuo/browse/SF-1576/',
  project: '随访'
}

const ITEM_DONE = {
  id: 'SF-1500',
  short_id: 1001150,
  type: '任务',
  system: '外网随访',
  name: '已完成的任务',
  state: '已完成',
  priority: '中',
  assignees: ['李茂林'],
  creator: '李培柱',
  created_at: '2026-12-20 10:00',
  updated_at: '2026-12-23 10:00',
  url: 'https://plane.ynzykj.com/yinuo/browse/SF-1500/',
  project: '随访'
}

const DETAIL_SF_1584 = {
  ...ITEM_SF_1584,
  modules: ['【外网随访系统】'],
  next_state: '测试中',
  description: '## 背景\n\n正文第一段',
  description_images: [],
  attachments: [
    {
      id: 'a1',
      name: '三端优化需求说明-2026-12-24.md',
      size: 74804,
      uploaded_by: '李培柱',
      uploaded_at: '2026-12-24 18:58',
      download_url: 'https://files.example.com/a1.md?X-Amz-Signature=test-signature'
    },
    {
      id: 'a2',
      name: '没有下载链接的附件.txt',
      size: 10,
      uploaded_by: '李培柱',
      uploaded_at: '2026-12-24 18:58',
      download_url: ''
    }
  ],
  comment_count: 2,
  comments: [
    { id: 'c1', author: '李培柱', created_at: '2026-12-24 19:18', content: '视频附件已发送 @李茂林' },
    { id: 'c2', author: '李茂林', created_at: '2026-12-25 09:28', content: '' }
  ]
}

const realFetch = globalThis.fetch

type McpAnswer = { payload: unknown; isError?: boolean; httpStatus?: number }
type CapturedCall = { name: string; args: Record<string, unknown> }
type CapturedRequest = { url: string; headers: Record<string, string>; call: CapturedCall }

function mcpEnvelope(payload: unknown, isError: boolean): unknown {
  return {
    jsonrpc: '2.0',
    id: 1,
    result: isError
      ? { isError: true, content: [{ type: 'text', text: String(payload) }] }
      : { content: [{ type: 'text', text: JSON.stringify(payload) }] }
  }
}

function stubMcp(answer: (call: CapturedCall) => McpAnswer): CapturedRequest[] {
  const requests: CapturedRequest[] = []
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      params?: { name?: string; arguments?: Record<string, unknown> }
    }
    const call = {
      name: String(body.params?.name ?? ''),
      args: body.params?.arguments ?? {}
    }
    requests.push({ url, headers, call })
    const result = answer(call)
    if (result.httpStatus && result.httpStatus !== 200) {
      return new Response(JSON.stringify({ error: result.payload }), { status: result.httpStatus })
    }
    return new Response(JSON.stringify(mcpEnvelope(result.payload, result.isError === true)), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }) as typeof fetch
  return requests
}

function listAnswer(
  call: CapturedCall,
  items: Record<string, unknown>[] = [ITEM_SF_1584, ITEM_SF_1576]
): McpAnswer {
  if (call.name !== 'search_work_items') return { payload: DETAIL_SF_1584 }
  return {
    payload: {
      total: call.args['open_only'] === false ? items.length + 1 : items.length,
      page: Number(call.args['page'] ?? 1),
      has_more: false,
      items
    }
  }
}

function contextHost(overrides: Record<string, unknown> = {}, secrets: Record<string, string> = { token: 'test-token' }) {
  return mockHost({
    settings: {
      planeBase: 'https://plane.ynzykj.com',
      workspaceSlug: 'yinuo',
      project: '',
      owner: '我',
      onlyOpen: true,
      limit: 50,
      pollMinutes: 5,
      ...overrides
    },
    secrets
  })
}

test('updates the status bar and posts nuoda.changed on the first poll', async () => {
  stubMcp((call) => listAnswer(call))
  main.setPollingEnabled(true)
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    for (let attempt = 0; attempt < 1000 && worker.posts.length === 0; attempt += 1) {
      await Promise.resolve()
    }

    const statusCalls = host.callsOf('statusBar.update')
    assert.equal(statusCalls.length, 1)
    assert.deepEqual(statusCalls[0], {
      id: 'nuoda-pending',
      text: '诺达 2',
      tone: 'warning',
      tooltip: '未完成 2 条'
    })
    assert.equal(worker.posts.length, 1)
    assert.equal(worker.posts[0]?.event, 'nuoda.changed')
    const payload = worker.posts[0]?.payload as { openCount?: number } | undefined
    assert.equal(payload?.openCount, 2)
    await worker.deactivate()
  } finally {
    main.setPollingEnabled(false)
    globalThis.fetch = realFetch
  }
})

test('lists assigned open items with server-side filters and normalizes fields', async () => {
  const requests = stubMcp((call) => listAnswer(call))
  try {
    const host = contextHost({ project: 'SF', limit: 50 })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, true)
    assert.equal(result.owner, '我')
    assert.equal(result.project, 'SF')
    assert.equal(result.onlyOpen, true)
    assert.equal(result.hasToken, true)
    assert.equal(result.openCount, 2)
    assert.equal(result.total, 2)
    assert.equal(result.items.length, 2)
    // Newest update first.
    assert.equal(result.items[0]?.id, 'SF-1584')
    assert.equal(result.items[0]?.shortId, '1010032')
    assert.equal(result.items[0]?.type, '需求')
    assert.equal(result.items[0]?.title, '【H5三端优化】三端优化')
    assert.equal(result.items[0]?.state, '进行中')
    assert.deepEqual(result.items[0]?.assignees, ['李茂林'])
    assert.equal(result.items[0]?.project, '随访')
    assert.equal(result.items[0]?.link, 'https://plane.ynzykj.com/yinuo/browse/SF-1584/')
    assert.equal(result.items[0]?.updatedAt, Date.parse('2026-12-25T12:16:00+08:00'))
    assert.equal(result.items[1]?.id, 'SF-1576')
    assert.equal(result.items[1]?.priority, '高')
    assert.deepEqual(result.items[1]?.labels, ['来源：内网-兰大一'])

    const request = requests[0]
    assert.equal(request?.url, 'https://plane.ynzykj.com/mcp')
    assert.equal(request?.headers['authorization'], 'Bearer test-token')
    assert.equal(request?.call.name, 'search_work_items')
    assert.deepEqual(request?.call.args, {
      assignee: '我',
      open_only: true,
      project: 'SF',
      order_by: 'updated',
      limit: 50,
      page: 1
    })
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('keeps all states when onlyOpen is off but still counts only open items', async () => {
  const requests = stubMcp((call) =>
    call.args['open_only'] === true && call.args['limit'] === 1
      ? { payload: { total: 2, page: 1, has_more: false, items: [ITEM_SF_1584] } }
      : listAnswer(call, [ITEM_SF_1584, ITEM_SF_1576, ITEM_DONE])
  )
  try {
    const host = contextHost({ onlyOpen: false })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, true)
    assert.equal(result.onlyOpen, false)
    assert.equal(result.items.length, 3)
    assert.equal(result.total, 4)
    assert.equal(result.openCount, 2)
    assert.ok(result.items.some((item) => item.state === '已完成'))

    assert.equal(requests.length, 2)
    assert.equal(requests[0]?.call.args['open_only'], false)
    assert.equal(requests[1]?.call.args['open_only'], true)
    assert.equal(requests[1]?.call.args['limit'], 1)
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('reports -1 instead of 0 when the open-count request fails with onlyOpen off', async () => {
  stubMcp((call) =>
    call.args['open_only'] === true && call.args['limit'] === 1
      ? { payload: '临时错误', isError: true }
      : listAnswer(call, [ITEM_SF_1584, ITEM_SF_1576, ITEM_DONE])
  )
  try {
    const host = contextHost({ onlyOpen: false })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, true)
    assert.equal(result.items.length, 3)
    assert.equal(result.openCount, -1)
    assert.ok(
      worker.logs.some((line) => line.includes('读取未完成计数失败'))
    )
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('pages through results when the limit exceeds one MCP page', async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    ...ITEM_SF_1576,
    id: `SF-${2000 + index}`,
    name: `任务 ${index}`,
    updated_at: `2026-12-24 10:${String(index % 60).padStart(2, '0')}`
  }))
  const secondPage = [ITEM_SF_1584]
  const requests = stubMcp((call) => {
    if (call.args['page'] === 2) {
      return { payload: { total: 101, page: 2, has_more: false, items: secondPage } }
    }
    return { payload: { total: 101, page: 1, has_more: true, items: firstPage } }
  })
  try {
    const host = contextHost({ limit: 150 })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, true)
    assert.equal(result.total, 101)
    assert.equal(result.items.length, 101)
    assert.equal(result.openCount, 101)
    assert.equal(requests.length, 2)
    assert.equal(requests[0]?.call.args['limit'], 100)
    assert.equal(requests[1]?.call.args['limit'], 50)
    assert.equal(requests[1]?.call.args['page'], 2)
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('asks for a token instead of calling Nuoda', async () => {
  const requests = stubMcp((call) => listAnswer(call))
  try {
    const host = contextHost({}, {})
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'no_token')
    assert.equal(result.hasToken, false)
    assert.deepEqual(result.items, [])
    assert.deepEqual(requests, [])
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('reports an invalid base address as not configured without fetching', async () => {
  const requests = stubMcp((call) => listAnswer(call))
  try {
    const host = contextHost({ planeBase: 'ftp://plane.example.com' })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'not_configured')
    assert.deepEqual(requests, [])
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('reports an HTTP 401 from Nuoda as an api_error without throwing', async () => {
  stubMcp(() => ({ payload: '令牌不对、已过期或没有带。', httpStatus: 401 }))
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'api_error')
    assert.match(result.message ?? '', /401/)
    assert.match(result.message ?? '', /令牌不对/)
    assert.ok(!(result.message ?? '').includes('test-token'))
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('reads the message from a JSON-RPC error object on a non-2xx reply', async () => {
  stubMcp(() => ({ payload: { code: -32602, message: '参数不合法' }, httpStatus: 400 }))
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'api_error')
    assert.match(result.message ?? '', /HTTP 400：参数不合法/)
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('reports an MCP tool error (isError) on list as an api_error', async () => {
  stubMcp(() => ({ payload: '没有 SF-999999，或者你没有权限看', isError: true }))
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'api_error')
    assert.match(result.message ?? '', /没有 SF-999999/)
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('reports a network failure as network_error', async () => {
  globalThis.fetch = (async () => {
    throw new Error('connect ECONNREFUSED')
  }) as typeof fetch
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.list', {})

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'network_error')
    assert.match(result.message ?? '', /连接诺达失败/)
    assert.match(result.message ?? '', /ECONNREFUSED/)
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('loads a detail with Markdown description, comments and attachments', async () => {
  const requests = stubMcp(() => ({ payload: DETAIL_SF_1584 }))
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.detail', { id: 'SF-1584' })

    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.id, 'SF-1584')
    assert.equal(result.shortId, '1010032')
    assert.equal(result.title, '【H5三端优化】三端优化')
    assert.equal(result.state, '进行中')
    assert.equal(result.nextState, '测试中')
    assert.deepEqual(result.assignees, ['李茂林'])
    assert.deepEqual(result.modules, ['【外网随访系统】'])
    assert.equal(result.link, 'https://plane.ynzykj.com/yinuo/browse/SF-1584/')
    assert.equal(result.description, '## 背景\n\n正文第一段')
    assert.equal(result.commentCount, 2)
    assert.deepEqual(result.comments, [
      { id: 'c1', author: '李培柱', created: '2026-12-24 19:18', content: '视频附件已发送 @李茂林' }
    ])
    // Attachments without a download URL are dropped; the presigned URL is kept for opening.
    assert.equal(result.attachments.length, 1)
    assert.equal(result.attachments[0]?.name, '三端优化需求说明-2026-12-24.md')
    assert.equal(result.attachments[0]?.size, 74804)
    assert.equal(result.attachments[0]?.uploadedBy, '李培柱')
    assert.equal(
      result.attachments[0]?.url,
      'https://files.example.com/a1.md?X-Amz-Signature=test-signature'
    )
    assert.ok(result.fetchedAt > 0)

    assert.equal(requests[0]?.call.name, 'get_work_item')
    assert.deepEqual(requests[0]?.call.args, { id: 'SF-1584' })
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('returns the MCP error message when a detail is not found', async () => {
  stubMcp(() => ({ payload: '没有 SF-999999，或者你没有权限看', isError: true }))
  try {
    const host = contextHost()
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.detail', { id: 'SF-999999' })

    assert.equal(result.ok, false)
    if (result.ok) return
    assert.match(result.message, /没有 SF-999999/)
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('asks for a token instead of calling Nuoda for a detail', async () => {
  const requests = stubMcp(() => ({ payload: DETAIL_SF_1584 }))
  try {
    const host = contextHost({}, {})
    const worker = await mountWorker(main, { host })
    const result = await worker.request('nuoda.detail', { id: 'SF-1584' })

    assert.equal(result.ok, false)
    if (result.ok) return
    assert.match(result.message, /还没有配置诺达访问令牌/)
    assert.deepEqual(requests, [])
    await worker.deactivate()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('registers nuoda.open and answers without the external CLI', async () => {
  const host = contextHost()
  const worker = await mountWorker(main, { host })
  const answer = await worker.command('nuoda.open')
  assert.equal(answer, '已打开诺达待办面板')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
