---
id: 2026-12-07-google-ads-403-reason-logged
title: 谷歌开发者令牌填好后接口回「没有权限」，日志改成记下谷歌给的具体原因，查清后再补权限
status: decided
owner: agent
decided_on: 2026-12-07
source: session:ff67b7b1
verify_by: 2026-12-09
verify_how: 本卡改动单合并上线后，在已登录浏览器请求生产只读接口 google-ads/campaigns（CTS，带客户设置里的账户号），再到 Render 日志搜 google-ads/client，看 403 那行是否带 authorizationError 之类的具体原因；带了算成，并把原因和下一步补权限的做法写进新卡。接口已返回系列列表则直接算成
---
12-07 PM 填好开发者令牌，Render 已重新部署，生产只读接口不再报「凭据未配置」，但谷歌返回 403「The caller does not have permission」，系列列表为空。
原日志只截前 300 个字，谷歌给的具体原因在那之后被截掉。本单只把六处日志和拉数失败原因改成提取谷歌的错误码，不改任何读写逻辑。
