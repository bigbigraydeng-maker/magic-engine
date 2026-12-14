---
id: 2026-10-06-factory-config-link-lands-on-section
title: 驾驶舱「该客户工厂配置」链接修好：点一下直接落在客户设置里「视频工厂配置」那一节并展开
status: expired
owner: agent
decided_on: 2026-10-06
done_on: 2026-10-06
done_ref: pr:2325
source: session:619710c8
verify_by: 2026-10-13
verify_how: PM 在登录状态下点驾驶舱右上角「该客户工厂配置」，应落在「内容与社媒」页签、「视频工厂配置」已展开
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：11-12 查：PR 2325 已于 10-06 合并；主干 SettingsTabs.tsx 支持 ?section= 深链锚点、视频工厂配置那节 id 为 factory-config。判据要 PM 登录后实点，夜巡点不了，判不了
---
根因：设置页分五个页签，工厂配置在「内容与社媒」页签里且默认折叠，旧链接没带页签和板块，落在「接通」页签。优先级低，合并后改 done 补 done_ref。
