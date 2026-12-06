---
name: youtube-documentary-link-window
description: 本机按时挂纪录片窗口（无人值守）。在 PM 的 Chrome 里从 ME 取「已私享上传、还没挂纪录片」的 YouTube Shorts 清单，到 YouTube 工作室只把每条的「相关视频」设成 ME 指定的那一集纪录片，刷新读回，再用 ME 管理接口记下；最后切回原来的频道、关掉自己开的标签。只给本机定时任务调用，客户、频道、允许挂的纪录片清单都由定时任务的提示词给，这里不写任何客户。
---

# 本机按时挂纪录片窗口

> 为什么要人手（浏览器）做：YouTube 的「相关视频」一栏，接口既不能设、也读不到（`src/lib/youtube-publish/long-video-link.ts` 文件头）。ME 只负责：出清单（每条该挂哪一集，由片名对上纪录片决定）、收记录（只收那一集，一条只收一次）。公开那一步的「已挂关联长视频」检查读的就是这里记下的东西。

## 🔴 红线（任何一条碰到就停，不绕路）

- **不公开任何东西**：不碰「公开范围 / Visibility」，不点 Publish、Public、Schedule，不改成不公开或排期。弹出任何问公开范围的对话框 → 点取消。
- **只改「相关视频」这一栏**：标题、说明、封面、播放列表、受众、标签、字幕、评论设置一概不动。
- **只挂提示词给的那个客户、那个频道、清单里允许的那几集纪录片**。ME 清单里这条的 `episode.key` 不在允许清单里 → 这条跳过，写进结果。
- **不读任何密钥文件**（`.env*`、`bot.env`、`~/.claude/channels/**`），不给任何机器人挂接收地址。
- **Chrome 没开、扩展没连、调用没反应** → 立即停，结果写「Chrome 没开或扩展没连，这次没挂」。不改用内置浏览器、不用电脑操控绕路。
- **ME 没登录（接口回 401/403）或 YouTube 要登录** → 停，结果写清是哪个没登录。不输密码、不点登录。
- 不写生产库：唯一的写是通过 ME 自己的管理接口 POST 记一笔（ME 自己的入口写的回执）。

## 输入（由本机定时任务的提示词给）

| 名字 | 意思 |
|---|---|
| `CLIENT_ID` | ME 客户编号 |
| `CHANNEL_NAME` | 频道切换页上那个频道显示的名字 |
| `CHANNEL_ID` | 频道编号（UC 开头），工作室网址里核对用 |
| `ALLOWED_EPISODES` | 允许挂的纪录片 key 清单 |
| `LINKED_BY` | 记录里写「谁挂的」，例如 `local-link-window` |
| `MAX_PER_RUN` | 一次最多挂几条（默认 6） |

## 步骤

### 0. 接上 Chrome
一次 ToolSearch 载入：`select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__computer,mcp__claude-in-chrome__find,mcp__claude-in-chrome__read_page,mcp__claude-in-chrome__get_page_text,mcp__claude-in-chrome__javascript_tool,mcp__claude-in-chrome__tabs_close_mcp`。
调 `tabs_context_mcp`。报没连 / 没反应 → 按红线停。记下**本次新开的每个标签编号**，最后只关这些。

### 1. 从 ME 取待挂清单
新开标签，打开 `https://app.magicengine.com.au/dashboard/clients/<CLIENT_ID>`，在这个标签里用 `javascript_tool`：
```js
const r = await fetch('/api/clients/<CLIENT_ID>/youtube/long-video-link', { credentials: 'same-origin' })
const body = await r.json().catch(() => null)
JSON.stringify({ status: r.status, tasks: body?.tasks?.filter(t => t.state === 'needs_link').map(t => ({ videoId: t.videoId, title: t.title, href: t.href, episode: t.episode })) })
```
- 401/403 → ME 没登录，停。别的非 200 → 停，结果写状态码。
- 去掉 `episode.key` 不在 `ALLOWED_EPISODES` 里的（写进结果「跳过：不在允许清单」）。
- 剩下 0 条 → 关掉自己开的标签，结果写 **「清单空、正常结束」**，结束（不用碰 YouTube）。
- 多于 `MAX_PER_RUN` 条 → 只做前 `MAX_PER_RUN` 条，其余写「留给下一次」。

### 2. 记下当前频道，切到目标频道
新开标签打开 `https://www.youtube.com/channel_switcher`，读出现在选中的是哪个频道（记作「原频道」）。原频道就是 `CHANNEL_NAME` → 不用切。否则点 `CHANNEL_NAME` 那一格，等页面跳转完。

### 3. 每一条：只挂「相关视频」
对清单里每条：
1. 打开它的 `href`（`https://studio.youtube.com/video/<videoId>/edit`）。核对：网址里的视频编号对得上；页面左上角频道是 `CHANNEL_NAME`；标题跟清单里的 `title` 对得上。任一对不上 → 这条跳过，写原因。
2. 往下找到「相关视频 / Related video」那一栏，点开选择框（选择对话框元素是 `YTCP-VIDEO-PICK-DIALOG`）。
3. 在对话框里找到 `episode.url` 那一集（看缩略图下的标题，或搜索框里贴视频编号）。只选这一集，点选择框里的确认 / 保存。
4. 点页面右上角「保存 / Save」。记下保存那一刻的时间（`linkedAt`，ISO）。**别的按钮都不点。**
5. 刷新页面，再找到「相关视频」那一栏，读出它显示的文字（`observedText`）和读的时间（`observedAt`）。文字里没有那一集的标题 → 这条算没挂上，写原因，不记。
6. 回到 ME 那个标签，用 `javascript_tool` 记下：
```js
const r = await fetch('/api/clients/<CLIENT_ID>/youtube/long-video-link', {
  method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ videoId, episodeKey, linkedBy: '<LINKED_BY>', linkedAt, readback: { method: 'studio_reload', observedText, observedAt } }),
})
JSON.stringify({ status: r.status, body: await r.json().catch(() => null) })
```
   200 且 `recorded: true` = 这条挂好了；409 = 已经有人记过，算挂好；422 = ME 说该挂的不是这一集 → 这条写「ME 拒收：<原因>」，**不要回 YouTube 改第二次**，留给人看。

### 4. 收尾（无论成败都做）
- 切回原频道：打开 `https://www.youtube.com/channel_switcher`，点「原频道」（原频道就是目标频道则跳过）。
- 关掉本次新开的所有标签（只关自己开的）。

### 5. 结果（一行，写在最后一条消息里）
- `清单空、正常结束`
- `挂好 N 条：「标题」→ <episodeKey>；没挂上 M 条：「标题」——原因；跳过 K 条：原因`
- `Chrome 没开或扩展没连，这次没挂` / `ME 没登录，这次没挂` / `YouTube 没登录，这次没挂`

没挂上的不用另外通知：ME 记录里这条还是「等挂纪录片」，第二天早上社媒总管消息会照实写出来；超过 14 小时还没挂上会算成 PM 要做的一件事（开着电脑和 Chrome）。
