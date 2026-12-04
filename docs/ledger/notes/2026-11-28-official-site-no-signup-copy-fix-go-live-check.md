# 2026-11-28-official-site-no-signup-copy-fix-go-live-check · 详细记录

原是台账卡正文，2026-11-28 因超出卡片格式（正文≤5行、不写账户号）搬到这里，内容未改。卡片：docs/ledger/2026-11-28-official-site-no-signup-copy-fix-go-live-check.md

原卡的完成凭据（done_ref）原文：pr:magic-engine-dev/magic-engine-jundong-collab#38（官网仓库的改动单，不在本仓库，卡上改为指向本记录）
原卡的核对办法（verify_how）原文：取线上 https://magicengine.co.nz/zh/ 和 https://magicengine.co.nz/zh/website-check/ 的源码，去掉零宽空格后搜：搜不到「无需注册」且搜得到「留邮箱和电话即可开始」= 成。还搜得到「无需注册」= 没上线，先看改动单 #38 合并没有；没合就再提醒 Jundong，合了没发布就请他发布一次。

PM 2026-11-28：「把官网『无需注册』那句改了」。起因是同一天查到官网写「免费 · 无需注册」，而检测页（build.magicengine.com.au/check）网址、邮箱、电话三项必填。

已做：
- 官网仓库 magic-engine-dev/magic-engine-jundong-collab，分支 ray/official-site-check-copy，提交 3c1156d，改动单 #38（目标分支 official-site）。本机工作目录 ~/Projects/me-official-check-copy。
- 改了三处字符串：首页检测框下面的小字、/website-check/ 标题上方那一行、GEO 产品页常见问题里的一条。中文「留邮箱和电话即可开始」，英文 “Email and phone to start”。新说法是 Claude 拟的，PM 未提修改意见。
- 验证：tsc 和 next build 退出码 0；本地打开中英文首页和检测页，新文案都在；375 宽中文首页那行仍是一行、英文两行，没有横向滚动。没跑 Impeccable（只改文字）；没在检测页真实提交表单。
- PM 回「发」后，2026-11-28 从 hello@ 发邮件给 Jundong 请他合并上线（主题「请合并并上线官网文案修正（jundong-collab #38）」）。

没做：没有上线，合并和发布都由 Jundong 做。

核对用的命令（上线后跑）：
curl -s https://magicengine.co.nz/zh/ https://magicengine.co.nz/zh/website-check/ | python3 -c "import sys; s=sys.stdin.read().replace(chr(0x200b),''); print('无需注册', s.count('无需注册'), '| 留邮箱和电话即可开始', s.count('留邮箱和电话即可开始'))"

2026-11-28 写卡时试跑过这条命令（改动还没上线），输出是「无需注册 4 | 留邮箱和电话即可开始 0」。上线后应变成「无需注册 0」，后一个数大于 0。

日历：2026-12-01 09:00（Pacific/Auckland）「看一下官网『无需注册』那句改掉了没有」。日历只是给 PM 的提醒，到期核对由台账夜巡按本卡 verify_how 做。

2026-11-28 下午提前核对（Claude，同一窗口，不是夜巡）：改动单 #38 已合并（GitHub 显示合并时间 2026-11-27T21:50:58Z，即新西兰时间 11-28 上午 10:50）。重跑上面那条命令，输出「无需注册 0 | 留邮箱和电话即可开始 4」，即已上线。状态仍留 done，盖章归夜巡。
注意：这张卡 11-28 还只在本机（没有提交进仓库），夜巡读不读得到没有核实。
