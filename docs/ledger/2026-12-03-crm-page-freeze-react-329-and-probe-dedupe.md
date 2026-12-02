---
id: 2026-12-03-crm-page-freeze-react-329-and-probe-dedupe
title: CRM 页面偶尔整页点不动（React 329）修复，跟进进度页的邮件模板探测从 10 次降到 1 次
status: decided
owner: agent
decided_on: 2026-12-03
source: session:f354b6b7
verify_by: 2026-12-10
verify_how: 上线后用管理员账号在同一浏览器标签里先展开左侧大菜单某个折叠分组，再连续打开跟进进度页 10 次；控制台不再出现 React 329 或 418/423/425，客户切换器每次都显示客户名而不是 c0000000；网络里 email-templates 每次加载只有 1 条
---
根因：左侧两个侧栏首次绘制就读标签页里记住的分组展开状态，跟服务器画的不一致，触发启动期错误；React 18 恢复时可能以 329 放弃，整页不跑任何客户端效果。
修法：首次绘制只用默认值，记住的状态在启动完成后立刻套上（`src/app/dashboard/shell/use-open-sections.ts`）；CRM 加了整段的加载占位和出错重试页，顶栏外面套了出错兜底。
探测去重：同一客户同时发起的权限探测共用一个请求（`useCrmNavAccess.ts`）。
