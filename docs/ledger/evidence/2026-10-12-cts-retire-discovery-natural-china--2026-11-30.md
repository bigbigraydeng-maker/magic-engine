# 证据 · 2026-10-12-cts-retire-discovery-natural-china · 2026-11-30
fetched_at: 2026-11-30T22:57:00+13:00
查了什么：官网旧地址跳转、分类列表页、站点地图、团目录里该团状态。
数字（带样本量、两边取数状态）：www.ctstours.co.nz/tours/china/discovery/natural-china 返回 308 指向 /tours/china/signature/landscapes，目标页 200、标题为 China Signature — Natural China；/tours/china/discovery 返回 200，页面源码里旧地址出现 0 次；sitemap.xml 返回 200，旧地址出现 0 次。正式库团目录 discovery 档 natural-china is_active=false（10-12 09:18 UTC 由启用改为停用，有修改记录），已上架第 19 版里没有在售的该团。官网改动单 chinatravel 231 已合并。
来源/命令：curl（不跟随跳转取状态码）；Supabase 只读 SQL；gh pr view 231。
结论：成，三项判据都成立。
