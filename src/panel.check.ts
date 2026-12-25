// `orca plugin check` renders the panel once per scenario, each with the worker on a fresh host.
// The fresh host has no token stored, so `default` lands on the "paste the token" state; `list`
// stubs a ready list so the card layout, state groups and filters draw without touching Nuoda.
import { defineCheck } from 'orca/testing'
import type { NuodaListResult } from './protocol'

const LIST: NuodaListResult = {
  ok: true,
  owner: '我',
  project: '随访',
  onlyOpen: false,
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
      labels: [],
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

export default defineCheck({
  default: {},
  list: {
    requests: { 'nuoda.list': LIST },
    settings: {
      planeBase: 'https://plane.ynzykj.com',
      workspaceSlug: 'yinuo',
      project: '随访',
      owner: '我',
      onlyOpen: false
    },
    secrets: { token: 'check-only-placeholder' }
  }
})
