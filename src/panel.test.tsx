// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, hostError, mockHost, mount, test, type MockHost } from 'orca/testing'
import type { NuodaDetailResult, NuodaListResult } from './protocol'
import * as panel from './panel'

const READY: NuodaListResult = {
  ok: true,
  owner: '我',
  project: '随访',
  onlyOpen: true,
  hasToken: true,
  fetchedAt: Date.parse('2026-12-25T13:30:00+08:00'),
  items: [
    {
      id: 'SF-1584',
      shortId: '1010032',
      type: '需求',
      title: '【H5三端优化】三端优化',
      state: '进行中',
      priority: '无',
      assignees: ['李茂林'],
      creator: '李培柱',
      system: '外网随访',
      project: '随访',
      labels: [],
      created: '2026-12-24 18:57',
      updated: '2026-12-25 12:16',
      updatedAt: Date.parse('2026-12-25T12:16:00+08:00'),
      link: 'https://plane.ynzykj.com/yinuo/browse/SF-1584/'
    },
    {
      id: 'SF-1576',
      shortId: '1010024',
      type: '缺陷',
      title: '随访员端话机录音上传失败',
      state: '进行中',
      priority: '高',
      assignees: ['李茂林'],
      creator: '李茂林',
      system: '兰大一内网',
      project: '随访',
      labels: ['来源：内网-兰大一'],
      created: '2026-12-24 12:33',
      updated: '2026-12-24 22:13',
      updatedAt: Date.parse('2026-12-24T22:13:00+08:00'),
      link: 'https://plane.ynzykj.com/yinuo/browse/SF-1576/'
    },
    {
      id: 'SF-1590',
      shortId: '',
      type: '任务',
      title: '整理发布说明',
      state: '待处理',
      priority: '中',
      assignees: ['许远航'],
      creator: '李培柱',
      system: '外网随访',
      project: '随访',
      labels: [],
      created: '2026-12-23 09:00',
      updated: '2026-12-23 09:30',
      updatedAt: Date.parse('2026-12-23T09:30:00+08:00'),
      link: 'https://plane.ynzykj.com/yinuo/browse/SF-1590/'
    },
    {
      id: 'SF-1500',
      shortId: '',
      type: '需求',
      title: '已完成的旧需求',
      state: '已完成',
      priority: '低',
      assignees: ['李茂林'],
      creator: '李培柱',
      system: '外网随访',
      project: '随访',
      labels: [],
      created: '2026-12-20 10:00',
      updated: '2026-12-23 10:00',
      updatedAt: Date.parse('2026-12-23T10:00:00+08:00'),
      link: 'https://plane.ynzykj.com/yinuo/browse/SF-1500/'
    }
  ],
  total: 4,
  openCount: 3
}

const NO_TOKEN: NuodaListResult = {
  ...READY,
  ok: false,
  reason: 'no_token',
  hasToken: false,
  items: [],
  total: 0,
  openCount: 0,
  fetchedAt: Date.now()
}

const DETAIL: NuodaDetailResult = {
  ok: true,
  id: 'SF-1584',
  shortId: '1010032',
  type: '需求',
  title: '【H5三端优化】三端优化',
  state: '进行中',
  priority: '无',
  assignees: ['李茂林'],
  creator: '李培柱',
  system: '外网随访',
  project: '随访',
  labels: [],
  modules: ['【外网随访系统】'],
  created: '2026-12-24 18:57',
  updated: '2026-12-25 12:16',
  link: 'https://plane.ynzykj.com/yinuo/browse/SF-1584/',
  nextState: '测试中',
  description: '## 背景\n\n正文第一段',
  attachments: [
    {
      id: 'a1',
      name: '三端优化需求说明-2026-12-24.md',
      size: 74804,
      uploadedBy: '李培柱',
      uploadedAt: '2026-12-24 18:58',
      url: 'https://files.example.com/a1.md?X-Amz-Signature=test-signature'
    }
  ],
  commentCount: 2,
  comments: [
    { id: 'c1', author: '李培柱', created: '2026-12-24 19:18', content: '视频附件已发送 @李茂林' },
    { id: 'c2', author: '李茂林', created: '2026-12-25 09:28', content: '已进入开发阶段' }
  ],
  fetchedAt: Date.now()
}

function freshDetail(): NuodaDetailResult {
  return DETAIL.ok ? { ...DETAIL, fetchedAt: Date.now() } : DETAIL
}

function readyHost(settings: Record<string, unknown> = {}): MockHost {
  return mockHost({
    requests: {
      'nuoda.list': () => READY,
      'nuoda.detail': () => freshDetail()
    },
    settings: {
      planeBase: 'https://plane.ynzykj.com',
      workspaceSlug: 'yinuo',
      project: '随访',
      owner: '我',
      onlyOpen: true,
      ...settings
    }
  })
}

test('lists assigned items with type, state and priority badges', async () => {
  const view = await mount(panel, { host: readyHost() })

  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
  assert.match(view.find({ type: 'Heading' })?.text ?? '', /诺达待办/)
  assert.ok(view.find({ text: /随访 · 我/ }))
  assert.ok(view.find({ text: /未完成 3 条/ }))
  assert.ok(view.find({ text: /共 4 条/ }))

  const badges = view.findAll({ type: 'Badge' }).map((badge) => badge.text)
  assert.ok(badges.includes('需求'))
  assert.ok(badges.includes('缺陷'))
  assert.ok(badges.includes('任务'))
  assert.ok(badges.includes('进行中'))
  assert.ok(badges.includes('已完成'))
  assert.ok(badges.includes('高'))

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('filters by type, state, priority and keyword', async () => {
  const view = await mount(panel, { host: readyHost() })

  await view.select({ label: '类型' }, '缺陷')
  assert.equal(view.findAll({ type: 'ListItem' }).length, 1)
  assert.ok(view.find({ text: /随访员端话机录音上传失败/ }))
  await view.select({ label: '状态' }, '进行中')
  assert.equal(view.findAll({ type: 'ListItem' }).length, 1)
  await view.select({ label: '优先级' }, '高')
  assert.equal(view.findAll({ type: 'ListItem' }).length, 1)

  await view.select({ label: '类型' }, 'all')
  await view.select({ label: '状态' }, 'all')
  await view.select({ label: '优先级' }, 'all')
  await view.type({ label: '关键字' }, '旧需求')
  assert.equal(view.findAll({ type: 'ListItem' }).length, 1)
  assert.ok(view.find({ text: /已完成的旧需求/ }))

  await view.type({ label: '关键字' }, '不存在的标题', { replace: true })
  assert.equal(view.findAll({ type: 'ListItem' }).length, 0)
  assert.ok(view.find({ text: /没有匹配的待办/ }))

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('opens a work item in-panel: Markdown, attachments, comments, and jump links', async () => {
  const host = readyHost()
  const view = await mount(panel, { host })

  await view.press({ type: 'ListItem', text: /【H5三端优化】三端优化/ })
  await view.settled()
  assert.equal(view.findAll({ type: 'ListItem' }).length, 0)

  const markdown = view.findAll({ type: 'Markdown' }).map((element) => element.props['content'])
  assert.ok(markdown.includes('## 背景\n\n正文第一段'))
  assert.ok(markdown.includes('视频附件已发送 @李茂林'))
  assert.ok(markdown.includes('已进入开发阶段'))

  assert.ok(view.find({ text: /1010032/ }))
  assert.ok(view.find({ text: /李茂林/ }))
  assert.ok(view.find({ text: /三端优化需求说明-2026-12-24\.md/ }))
  assert.ok(view.find({ text: /73\.1 KB · 李培柱 · 2026-12-24 18:58/ }))
  assert.ok(view.find({ text: /评论 2/ }))

  await view.press({ text: '在诺达打开' })
  const openCalls = host.calls.filter((call) => call.method === 'shell.openExternal')
  assert.equal(openCalls.length, 1)
  assert.deepEqual(openCalls[0]?.params, {
    url: 'https://plane.ynzykj.com/yinuo/browse/SF-1584/'
  })

  await view.press({ text: '打开附件' })
  const afterAttachment = host.calls.filter((call) => call.method === 'shell.openExternal')
  assert.equal(afterAttachment.length, 2)
  assert.deepEqual(afterAttachment[1]?.params, {
    url: 'https://files.example.com/a1.md?X-Amz-Signature=test-signature'
  })

  await view.press({ text: /返回列表/ })
  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
  assert.equal(
    view.find({ type: 'ListItem', text: /【H5三端优化】三端优化/ })?.props['current'],
    true
  )

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows a callout when the host refuses to open a link', async () => {
  const host = mockHost({
    requests: {
      'nuoda.list': () => READY,
      'nuoda.detail': () => freshDetail()
    },
    results: {
      'shell.openExternal': () => {
        throw hostError('not_permitted', 'link blocked')
      }
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })

  await view.press({ type: 'ListItem', text: /【H5三端优化】三端优化/ })
  await view.settled()
  await view.press({ text: '在诺达打开' })

  assert.ok(view.find({ text: /操作失败/ }))
  assert.ok(view.find({ text: /打开链接失败：link blocked/ }))

  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('refreshes a stale attachment link before opening it', async () => {
  const urls = ['https://files.example.com/old.md?sig=old', 'https://files.example.com/new.md?sig=new']
  let detailCalls = 0
  const host = mockHost({
    requests: {
      'nuoda.list': () => READY,
      'nuoda.detail': () => {
        detailCalls += 1
        const base = freshDetail()
        if (!base.ok) return base
        const url = urls[detailCalls - 1] ?? urls[urls.length - 1]
        return {
          ...base,
          fetchedAt: detailCalls === 1 ? Date.now() - 30 * 60 * 1000 : Date.now(),
          attachments: [{ ...base.attachments[0], url }]
        }
      }
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })

  await view.press({ type: 'ListItem', text: /【H5三端优化】三端优化/ })
  await view.settled()
  await view.press({ text: '打开附件' })

  assert.equal(detailCalls, 2)
  const openCall = host.calls.find((call) => call.method === 'shell.openExternal')
  assert.deepEqual(openCall?.params, { url: 'https://files.example.com/new.md?sig=new' })

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('asks for a token, stores it in secrets, then reads the list', async () => {
  const host = mockHost({
    requests: {
      'nuoda.list': () => (host.data().secrets['token'] ? READY : NO_TOKEN),
      'nuoda.detail': () => freshDetail()
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })

  assert.match(view.find({ type: 'Callout' })?.text ?? '', /还没有配置诺达令牌/)
  assert.ok(view.find({ text: /settings\/profile\/api-tokens/ }))
  assert.deepEqual(view.findAll({ type: 'ListItem' }), [])

  await view.type({ label: '访问令牌' }, 'plane-test-token')
  await view.press({ text: '保存并读取' })

  assert.equal(host.data().secrets['token'], 'plane-test-token')
  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows a danger callout when Nuoda answers with an error', async () => {
  const host = mockHost({
    requests: {
      'nuoda.list': (): NuodaListResult => ({
        ...READY,
        ok: false,
        reason: 'api_error',
        message: '诺达返回 HTTP 401：令牌不对、已过期或没有带。',
        items: [],
        total: 0,
        openCount: 0
      }),
      'nuoda.detail': () => freshDetail()
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })

  assert.ok(view.find({ text: /诺达返回错误/ }))
  assert.ok(view.find({ text: /HTTP 401/ }))
  const callout = view
    .findAll({ type: 'Callout' })
    .find((element) => element.text.includes('诺达返回错误'))
  assert.equal(callout?.props['tone'], 'danger')

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows a detail error from the worker inside the detail view', async () => {
  const host = mockHost({
    requests: {
      'nuoda.list': () => READY,
      'nuoda.detail': (): NuodaDetailResult => ({
        ok: false,
        message: '没有 SF-999999，或者你没有权限看'
      })
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })

  await view.press({ type: 'ListItem', text: /【H5三端优化】三端优化/ })
  await view.settled()

  assert.ok(view.find({ text: /读取详情失败/ }))
  assert.ok(view.find({ text: /没有 SF-999999/ }))

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows an empty state when nothing is assigned', async () => {
  const host = mockHost({
    requests: {
      'nuoda.list': (): NuodaListResult => ({
        ...READY,
        items: [],
        total: 0,
        openCount: 0
      }),
      'nuoda.detail': () => freshDetail()
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })

  assert.ok(view.find({ text: /没有待办/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('refreshes on nuoda.changed unless a detail is open', async () => {
  let lists = 0
  const host = mockHost({
    requests: {
      'nuoda.list': () => {
        lists += 1
        return READY
      },
      'nuoda.detail': () => freshDetail()
    },
    settings: { planeBase: 'https://plane.ynzykj.com', owner: '我', onlyOpen: true }
  })
  const view = await mount(panel, { host })
  assert.equal(lists, 1)

  await view.post('nuoda.changed', { fetchedAt: Date.now(), openCount: 7 })
  assert.equal(lists, 2)
  // The refresh wins: the header shows the count the worker just answered with.
  assert.ok(view.find({ text: /未完成 3 条/ }))

  await view.press({ type: 'ListItem', text: /【H5三端优化】三端优化/ })
  const before = lists
  await view.post('nuoda.changed', { fetchedAt: Date.now(), openCount: 9 })
  assert.equal(lists, before)
  assert.ok(view.find({ text: /未完成 9 条/ }))

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('groups rows by state with open states first and closed last', async () => {
  const view = await mount(panel, { host: readyHost() })

  const stateBadges = view
    .findAll({ type: 'Badge' })
    .map((badge) => badge.text)
    .filter((text) => ['进行中', '待处理', '已完成'].includes(text))
  assert.deepEqual(stateBadges, ['进行中', '待处理', '已完成'])

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows the filtered count and clears filters', async () => {
  const view = await mount(panel, { host: readyHost() })

  await view.select({ label: '类型' }, '缺陷')
  assert.ok(view.find({ text: /筛选后 1 \/ 4 条/ }))
  assert.equal(view.findAll({ type: 'ListItem' }).length, 1)

  await view.press({ text: '清除筛选' })
  assert.equal(view.findAll({ type: 'ListItem' }).length, 4)
  assert.equal(view.find({ text: /筛选后/ }), null)

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
