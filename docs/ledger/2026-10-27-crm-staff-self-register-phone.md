---
id: 2026-10-27-crm-staff-self-register-phone
title: CRM 员工点「拨打」时没登记手机，就地填一次自己的手机号（以前提示请管理员登记，可后台根本没地方填，CTS 7 个员工账号只有 2 个登记过）
status: expired
owner: pm
decided_on: 2026-10-27
source: session:96dc6edf
verify_by: 2026-11-03
verify_how: 部署后用一个没登记手机的 CTS 员工账号（如 op1 那个）打开任一客人抽屉，点「用 CTS 号码拨打」：应出现「你的手机号」输入框；填 021 开头的新西兰手机后提示已登记，再点拨打能响这个手机（前提：Render 变量 TELEPHONY_OUTBOUND_ENABLED=1 已开）。填固话或同事的号应被拒绝
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
员工只能登记自己登录邮箱对应的号码；只收新西兰手机号（+642 开头），固话、国外号、付费号段不收；号码属于同事时拒绝。
外呼总开关 TELEPHONY_OUTBOUND_ENABLED 是否已开不在本卡范围，由 PM 试拨后决定。
已知风险：不做短信验证，员工可登记任意未被占用的新西兰手机号，之后点拨打会先响那个手机。
Ray 2026-10-27 在 PR 评论里决定接受这个风险，先不加验证；
后续事项：给登记手机号加短信验证（另开卡，不在本 PR）。
