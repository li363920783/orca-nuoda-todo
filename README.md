# 诺达待办 · Orca plugin

在 [Orca](https://www.onorca.dev) 右侧栏**只读**查看诺达（Plane，`https://plane.ynzykj.com`）上指派给你的
需求 / 任务 / 缺陷：筛选、读 Markdown 详情与评论、打开附件，并一键跳到诺达网页对应任务。

- **列表**：按负责人（默认「我」= 当前令牌用户）取指派的工作项，可按项目、只看未完成筛选；按更新时间倒序
  - 每项是一张卡片（类型图标 + 多行标题 + 类型/优先级徽章 + 编号 + 负责人/更新时间），按状态分组（未完成状态在前，已完成/已拒绝在最后）
- **筛选**：类型（需求 / 任务 / 缺陷）、状态、优先级、标题关键字，全部叠加；筛选时显示统计并可一键清除
- **插件内详情**：状态、优先级、负责人、创建人、所属系统、项目、时间、Markdown 正文、评论（Markdown 渲染）
- **附件**：列出附件名、大小、上传人、上传时间；点「打开附件」用系统浏览器/默认应用打开下载链接
- **跳转**：详情页「在诺达打开」打开 `https://plane.ynzykj.com/<workspace>/browse/<编号>/`
- **状态栏常驻**：`诺达 N`（N = 未完成待办数），worker 按设置的间隔轮询；点击状态栏打开面板
- **令牌安全**：诺达 API 令牌只存在本机 Orca 插件的加密 secrets，不进设置、不进仓库/日志
- **只读**：v0.1 不创建、不评论、不改状态/字段、不派单
- **唯一外联**：`<Plane 基地址>/mcp`（默认 `https://plane.ynzykj.com/mcp`）；附件由系统浏览器直接访问预签名链接

## 安装

市场收录页（收录后）：`https://www.onorca.dev/plugins/li363920783/orca-nuoda-todo`

直接按 tag 安装（桌面版 Orca 终端）：

```bash
orca plugin install li363920783/orca-nuoda-todo@v0.1.1
```

它是 `trusted-worker` 插件，**首次安装会返回 `approval_required`（退出码 3）**，并给出审批指纹。按提示带指纹重跑一次：

```bash
orca plugin install li363920783/orca-nuoda-todo@v0.1.1 --approve <fingerprint>
```

也可以在 Orca 桌面版插件市场（Settings → Plugins）里找到「诺达待办」点安装，按弹窗确认权限（点一次「允许」）。

升级：`orca plugin update <publisher.id>`（如 `li363920783.nuoda-todo`）升到最新 `vX.Y.Z` tag；
代码更新（未新增 capability/贡献）不会重新审批；**若未来版本新增 capability 或新增面板/命令/设置，升级首次加载需要在桌面点一次「允许」**。

本地开发/文件夹安装：

```bash
git clone https://github.com/li363920783/orca-nuoda-todo.git
cd orca-nuoda-todo
orca plugin dev load .
```

## 配置

1. 在诺达网页「设置 → Profile → API Tokens」新建令牌（形如 `plane_api_…`）：
   `https://plane.ynzykj.com/settings/profile/api-tokens/`
2. 打开右栏「诺达待办」（或点状态栏 `诺达`），首次会提示粘贴令牌 →「保存并读取」。令牌写进插件 secrets。
3. 其他设置可在面板底部「配置」或 Orca `Settings → Plugins → 诺达待办` 里改。

| 设置 | 默认 | 说明 |
|---|---|---|
| `planeBase` | `https://plane.ynzykj.com` | Plane 基地址；MCP 端点固定为 `<基地址>/mcp`，须以 `http(s)://` 开头 |
| `workspaceSlug` | `yinuo` | 诺达网页地址里的工作空间标识（`.../yinuo/browse/SF-1584/` 里的 `yinuo`）；MCP 返回的 `url` 缺失时用它拼网页链接 |
| `project` | 空 | 项目名或标识，如「随访」或 `SF`；留空 = 全部项目 |
| `owner` | `我` | 负责人姓名；`我` 表示当前令牌用户，留空也按 `我` |
| `onlyOpen` | `true` | 只显示未完成（不含「已完成」「已拒绝」）；关掉后列表含全部状态，状态栏仍只计未完成 |
| `limit` | `100` | 最多显示条数（1–200；MCP 每页最多 100，超过自动翻页，最多 2 页） |
| `pollMinutes` | `5` | 状态栏轮询间隔（1–60 分钟） |

令牌不在设置里：它只写进插件加密 secrets（key `token`），由 worker 放进 `Authorization: Bearer <token>` 请求头。

## 数据来源与实测接口（2026-12-25 只读探测）

插件主通道是诺达的 **Streamable HTTP MCP 端点** `POST https://plane.ynzykj.com/mcp`（JSON-RPC 2.0，无会话状态）：

```
POST /mcp
Authorization: Bearer plane_api_…
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_work_items",
 "arguments":{"assignee":"我","open_only":true,"order_by":"updated","limit":100,"page":1}}}
```

实测可用的只读工具：

| 工具 | 参数 | 返回 |
|---|---|---|
| `get_context` | `{project?}` | 当前用户、项目、状态、成员、标签、迭代 |
| `search_work_items` | `assignee`（姓名/`我`）、`open_only`、`project`（名称或标识）、`type`、`states`、`priority`、`order_by`（`updated`/`created`/`due`/`priority`）、`limit`（≤100）、`page` | `{total, page, has_more, items:[{id, short_id, type, system, name, state, priority, assignees, creator, labels?, created_at, updated_at, url, project}]}` |
| `get_work_item` | `id`（`SF-1584` / 7 位 `short_id` / 网页链接）、`include_comments`（默认 true，最近 50 条） | 全部字段 + Markdown `description` + `attachments` + `comments` + `comment_count` + `next_state` + `modules` 等 |

实测样本（脱敏）：

- 工作区：`workspace slug = yinuo`；项目：`随访`（标识 `SF`，id `076b4f97-6ecc-46f8-b38f-295716508bfb`）、`EDC`、`减重`（标识 `3`）
- `search_work_items(assignee="我", open_only=true)`：`total=29`（默认每页 20，`has_more=true`）
  - `SF-1584` · 需求 · 「【H5三端优化】三端优化（2026-12-24）：顶部标题居中、科普视频、斑块总分与目标值联动」· 状态「进行中」· 负责人「李茂林」· 更新时间 `2026-12-25 12:16` · `url=https://plane.ynzykj.com/yinuo/browse/SF-1584/`
  - `SF-1576` · 缺陷 · 「【兰大一院内网版】随访员端话机录音上传失败：HP_UpLoadFile 报「该路径下的文件不存在」Ret=1」· 状态「进行中」· 优先级「高」· 负责人「李茂林」· 更新时间 `2026-12-24 22:13`
- `get_work_item("SF-1584")`：描述 Markdown 3052 字符、`comment_count=5`、评论 5 条、附件 6 个：
  - `三端优化需求说明-2026-12-24.md` · 74804 B · 李培柱 · `2026-12-24 18:58`
  - `患者端-交互原型-2026-12-24.html` · 993540 B；`三端优化-第九轮原型截图.zip` · 1760068 B 等
  - 下载地址：`https://nuoda.tos-s3-cn-beijing.volces.com/<object>?<预签名参数已脱敏>`，30 分钟内有效，**不带令牌**直接 GET；实测 `Range: bytes=0-63` 返回 `HTTP 206`、`Content-Disposition: attachment`、`Content-Type: text/markdown`
- 认证失败：HTTP 401 `{"error":"令牌不对、已过期或没有带。在 https://plane.ynzykj.com/settings/profile/api-tokens/ 新建一个"}`
- 工具级错误（如查不存在的编号）：`result.isError=true`，文本 `没有 SF-999999，或者你没有权限看`

REST 对比（同令牌，`X-Api-Key: plane_api_…`）：

- `GET /api/v1/users/me/` → 200（当前用户）
- `GET /api/v1/workspaces/yinuo/projects/` → 200（3 个项目及 UUID）
- `GET /api/v1/workspaces/yinuo/projects/<project-id>/issues/` 可用，但 `?assignees=<user-id>` 过滤**不生效**（仍返回全量 1558 条、响应约 2.5 MB），且 `description_html` / `state` / `assignees` 都是 HTML 或 UUID，需要二次映射
- 因此插件主通道选 MCP：中文字段名、Markdown 正文、服务端筛选、附件预签名链接都现成

## 状态栏

插件启用后 worker 常驻：立即算一次未完成数，然后按 `pollMinutes` 轮询。状态栏显示 `诺达 N`（N = `search_work_items(open_only=true)` 的 `total`），
有未完成时用 warning 色；无令牌/基地址非法时显示 `诺达 –`。点击状态栏触发命令 `nuoda.open` 打开面板
（通过 `orca plugin open <key> --panel nuoda`，找不到插件 key 时退回 `commands.run: sidebar.right.toggle`）。
轮询失败只写插件日志（`orca plugin logs`），不会让 worker 退出，下一轮继续。

每次成功轮询还会向打开的 panel 发 `nuoda.changed`：列表页静默刷新；正在读详情时只更新顶部未完成计数，不打断阅读。

## 权限说明

| 权限 | 用途 |
|---|---|
| `storage:own` | 插件自有存储（当前版本未写入业务数据，保留给后续版本） |
| `secrets:own` | 加密保存诺达 API 令牌 |
| `settings:own` | 读/写 Plane 基地址、workspace slug、项目、负责人、只显示未完成、条数、轮询间隔 |

## 令牌安全

- 令牌只写进 Orca 插件的加密 secrets（`secrets:own`），不写设置、不写 storage、不进 git、不写日志。
- 请求统一放 `Authorization: Bearer <token>` 头；错误消息只带 HTTP 状态码与诺达的错误文案，不带令牌。
- 附件预签名 URL 只用于「打开附件」；不展示全文、不写入 storage、不写日志。
- 怀疑泄漏时在诺达「设置 → Profile → API Tokens」吊销重建，再在面板里重新保存。
- 本仓库测试夹具只用 `test-token` / `plane-test-token` 这类假数据。

## 已知限制

- **只读**：v0.1 不支持创建/评论/流转/改负责人/派单；需要写操作看后续版本。
- **附件不在插件内预览**：点「打开附件」交给系统浏览器或默认应用打开/下载（预签名链接，30 分钟有效；过期后点「刷新详情」再打开）。不支持 `asset:` 图片内联渲染。
- **评论只取最近 50 条**：`get_work_item` 默认返回最近 50 条，未做分页（更多评论用 `list_comments`，插件暂未接入）。
- **正文图片不内联**：MCP 返回的 `description_images` 与正文里的 `asset:` 引用不展开显示，只在诺达网页里看。
- **列表分页上限**：`limit` 最大 200（MCP 每页 100，最多取 2 页）；超过的用诺达网页或调小筛选范围。
- **状态颜色按固定状态名映射**：`已完成` 绿、`进行中/测试中/产品体验` 黄；自定义状态显示 neutral。
- **MCP 绑定令牌所属 workspace**：`workspaceSlug` 设置只用于兜底拼网页链接；若换 workspace，需用对应 workspace 的令牌。
- 诺达 MCP 若改工具名/字段名（如 `name`→`title`、`attachments` 结构），worker 可能报「意外的数据格式」或字段缺省；改接口后需更新 `src/worker.ts` 的 `normalize*`。

## 开发

```bash
orca plugin types .   # 生成 .orca/types 类型（.orca/ 已 gitignore）
tsc -p .              # 类型检查（需全局 TypeScript）
orca plugin test .    # 面板 + worker 单测（已关轮询定时器与外部 orca CLI）
orca plugin check .   # 无头渲染面板（default=首次无令牌态；list=带数据列表），打印元素树
orca plugin validate . # 校验 manifest / 权限 / 贡献
```

注意：测试里 `main.setPollingEnabled(false)` 与 `main.setExternalCliEnabled(false)` 都在文件顶部调用，
避免 2s 轮询定时器和真 fork `orca` CLI 让 `orca plugin test` 挂住或串测。

不要在本目录 `npm install`：`node_modules/.bin` 里的符号链接会让插件内容校验失败。

## English

Read-only view of Nuoda (Plane, `https://plane.ynzykj.com`) work items assigned to you in Orca's right sidebar:
filter by type/state/priority/keyword, read Markdown descriptions and comments, open attachment links, and
jump to the work item's Nuoda web page. A `诺达 N` status-bar item polls the open count. The API token is stored
only in the plugin's encrypted secrets; all reads go through Nuoda's MCP endpoint (`<base>/mcp`).

## License

MIT
