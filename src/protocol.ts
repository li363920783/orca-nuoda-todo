// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/** One Nuoda (Plane) work item, already normalized for drawing. */
export type NuodaItem = {
  /** 短号，如 SF-1584（也可用 7 位数字 short_id 作 id，MCP 两者都认）。 */
  id: string
  shortId: string
  /** 需求 / 任务 / 缺陷 */
  type: string
  title: string
  /** 进行中、测试中、已完成…；终态是「已完成」「已拒绝」。 */
  state: string
  priority: string
  assignees: string[]
  creator: string
  system: string
  project: string
  labels: string[]
  created: string
  updated: string
  /** Epoch ms; 0 when Nuoda sent no usable time. */
  updatedAt: number
  /** 诺达网页地址（MCP 返回，缺失时按基地址 + workspace slug 拼）。 */
  link: string
}

export type NuodaListResult = {
  ok: boolean
  /** Why `ok` is false: no token is stored yet, the base address is empty, Nuoda answered
   *  with an error, or the request failed. */
  reason?: 'not_configured' | 'no_token' | 'api_error' | 'network_error'
  message?: string
  owner: string
  project: string
  onlyOpen: boolean
  hasToken: boolean
  fetchedAt: number
  items: NuodaItem[]
  /** Total matching the current filter (from the server), before the display cap. */
  total: number
  /** Work items not in a terminal state; -1 when that count could not be read. */
  openCount: number
}

export type NuodaAttachment = {
  id: string
  name: string
  /** Bytes; 0 when unknown. */
  size: number
  uploadedBy: string
  uploadedAt: string
  /** 30 分钟有效的预签名下载地址；只用于打开，不展示、不落盘、不写日志。 */
  url: string
}

export type NuodaComment = {
  id: string
  author: string
  created: string
  /** Markdown */
  content: string
}

export type NuodaDetail = {
  id: string
  shortId: string
  type: string
  title: string
  state: string
  priority: string
  assignees: string[]
  creator: string
  system: string
  project: string
  labels: string[]
  modules: string[]
  created: string
  updated: string
  link: string
  nextState: string
  /** Markdown */
  description: string
  attachments: NuodaAttachment[]
  commentCount: number
  comments: NuodaComment[]
  /** Epoch ms when this detail was read; attachment links expire 30 minutes later. */
  fetchedAt: number
}

export type NuodaDetailResult = ({ ok: true } & NuodaDetail) | { ok: false; message: string }

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Reads the work items assigned to the configured owner, newest update first. */
    'nuoda.list': { input: { force?: boolean } | undefined; output: NuodaListResult }
    /** Full fields, Markdown description, comments and attachments for one work item. */
    'nuoda.detail': { input: { id: string }; output: NuodaDetailResult }
  }
  interface PluginPanelEvents {
    /** Sent after every successful poll; open panels refresh unless the person is reading details.
     *  `openCount` is -1 when the count could not be read. */
    'nuoda.changed': { fetchedAt: number; openCount: number }
  }
}
