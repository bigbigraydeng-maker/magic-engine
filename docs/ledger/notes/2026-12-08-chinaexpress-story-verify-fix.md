# ChinaExpress 快拍自动发布修复（2026-12-08）

- 改动：magic-engine-platform PR 185，合并提交 3a0aa29，12-08 10:50 手动部署成功。
- 原因：Meta 主页快拍列表比发布晚出现；系统约 12 秒查不到就判失败并撤回删除。
- 修法：只有 Meta 明确报视频处理失败才撤回；列表查不到时看视频自身发布状态。
- 真发验证：10:52 一条 meta_page 快拍，状态已发布、confirmed=true，Business Suite「未过期」里可见。
- 更正：改动单里「在线的备份快拍也查不到」不成立，Business Suite 里的编号和接口编号不是同一个。
- 残留风险：未能回读确认时仍记为已发布（confirmed=false），没有程序回头复查。
