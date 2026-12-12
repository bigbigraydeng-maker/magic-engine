---
id: 2026-12-12-xhs-multi-account-browser-publish
title: 小红书多账号用浏览器发布：一个号一个 Chrome 用户，发前核号，每天自动查登录
status: done
owner: pm
decided_on: 2026-12-12
source: session:1913e2db
verify_by: 2026-12-19
verify_how: 大瑞和 NZ Gift Station 两个号在登记表里都是「已核」（填了小红书号、连接名、编号）；体检任务 xhs-login-check 最近一次运行两个号都是 ok；大屏上没有 xhs-login- 开头的条目，或只剩真实掉登录的
done_on: 2026-12-12
done_ref: doc:docs/ledger/2026-12-12-xhs-multi-account-browser-publish.md
check_note: 流程和定时任务已搭好并试跑；真机核号要等 PM 建好两个 Chrome 用户、扫完码，还要回两个账号号码问题
---
# 小红书多账号（浏览器发布）

PM 2026-12-12：「做小红书多账号」。小红书、视频号没有发帖接口，只能用浏览器发；要管自家和客户多个号，不想来回退出登录。

做了什么（都在本机 `~/.claude/`，不进公开仓库，因为有客户账号信息）：
- 登记表 `~/.claude/xhs-accounts/registry.json`（人话版 README.md）：客户 → Chrome 用户名 → 连接名 → 小红书号 + 昵称 → 扫码负责人。第一批：大瑞、NZ Gift Station。
- 新 skill `xhs-multi-account`：按连接名切浏览器；发前读 creator.rednote.com 首页的「小红书账号」和昵称对登记表，对不上、掉登录、登记表没标「已核」都停发进大屏；不同号之间隔 20 分钟以上，发布记进 publish-log.jsonl。
- `xhs-content-create` 加第 8 步「发布」、`xhs-playbook` 表格加第 8 行和一条红线，都指向这个 skill；`me-todo-board-refresh` 加一节：早上刷新别删 xhs-login- 条目。
- 定时任务 `xhs-login-check` 每天 7:10：逐个看连着的 Chrome 登着哪个号，对登记表，结果写 health-latest.json，用 board_sync.py 把问题挂进 ME 客户待办大屏（写明找谁扫码 + creator.rednote.com 直达）。
- PM 一次性清单 `~/.claude/xhs-accounts/PM-扫码清单.md`。

12-12 真机看到的：Chrome 连着两个浏览器，名字是默认的「Browser 1 / Browser 2」。Browser 1 登着小红书号 11272028136（昵称「大瑞商业AI海外推广」），跟记忆里的大瑞新号 49181679408 对不上；Browser 2 没登录小红书。NZ Gift Station 官号的小红书号哪里都没记，要 PM 或客户给。

等 PM：①大瑞以哪个号为准；②NZGS 官号的号码、昵称、谁拿手机；③照清单建两个 Chrome 用户、装扩展起名、扫码。没做完前两个号都不发。

不做：不扫码、不输密码验证码、不做自动回复；这一轮没发任何作品。

## 试跑记录
- 2026-12-12 07:36 UTC 用「Run now」当场触发 xhs-login-check（会话 local_4b6f33f5），运行状态 succeeded。读了 2 个浏览器：Browser 1 登着 11272028136，Browser 2 没登录。结论：大瑞「待核」，NZGS「待填」。大屏挂上 xhs-login-dari、xhs-login-nzgs 两条。
- 第一次运行时，读回核对被 Cloudflare 以 403 挡住（urllib 默认的 User-Agent 被拦），任务因此误报「没跑成」，还写进了收件箱。大屏其实已经写进去了。已给 board_sync.py 加上 User-Agent。07:38 重跑 board_sync.py，退出码 0，读回两条都在（大屏共 64 条）。收件箱已补一条更正。
- 2026-12-12 PM 问「11272028136 是不是新注册的？0 粉丝、3 个作品的话就对了」。实读笔记管理：全部 3 篇（12-11 一篇、12-12 两篇），0 粉丝，对得上。登记表改成 11272028136、状态「已核」，暂时用 Browser 1；大屏上 xhs-login-dari 已撤掉，只剩 NZGS 那条。旧记的 49181679408 作废。
- 2026-12-12 PM 给了 NZGS 昵称「NZ Gift 新西兰」。在小红书搜到「NZ GIFT 新西兰」，小红书号 63090881092，约 2000 粉丝、150 篇笔记。登记表状态写「已登记」：第一次在 NZGS 专用 Chrome 里登录、核号对上后才改成「已核」，体检会自动改。大屏条目从「号没登记」换成「Chrome 用户没连上」。扫码人待 PM 说。
- 2026-12-12 PM：NZGS 官号手机在客户手里。登记表扫码人改成客户；以后掉登录，大屏条目的「谁来做」写客户。
- 2026-12-12 PM 截图：NZGS 官号登在某个 Chrome 的 creator.xiaohongshu.com 上，151 篇笔记。我去核号时 Chrome 整个掉线，没核成。发现两个网址的登录是分开的，核号和体检改成两个网址都读（skill 和定时任务都改了）。官号以前发过 NMN、蜂胶、磷虾油、关节胶囊这类保健品笔记（9 月），这跟我们出内容的规矩冲突，已告诉 PM。
- 2026-12-12 PM 回「连上了」后，我这边仍然看不到任何浏览器（查了 2 次，也试了连接请求）。只读看了屏幕：Chrome 窗口「小红书创作服务平台」显示 NZ GIFT 新西兰，全部 151 篇，跟搜索结果「63090881092，150 篇 + 今天新发 1 篇」对得上。但右侧开的是扩展自带的聊天框，不是跟这个窗口的连接，所以没在登录页面上读到号码。状态仍是「已登记」，不发。
- 2026-12-12 晚 PM 把两个 Chrome 用户都打开后连上了。在 device 6579… 的 creator.xiaohongshu.com 用 get_page_text 读到「小红书账号: 63090881092」「NZ GIFT 新西兰」（javascript_tool 读到的正文是空的），NZGS 改成「已核」。发现 Chrome 重开后两个连接名对调了（device 6579… 原来叫 Browser 2，现在叫 Browser 1），所以认浏览器改成只认 device_id，skill、定时任务、登记表都改了。大屏上两条小红书条目都已撤掉（board_sync 退出码 0）。两个号现在都是「已核」，能发；发帖照旧要 PM 点头，客户号还要客户在选稿台确认。
- 2026-12-12 小助理转来 PM 本人 12-12 的原话「不用问我」（记忆 feedback-dari-personal-account-publish-standing-ok-2026-12-12 里有）：大瑞个人号改成常设授权，自检、logo、过审清单、核号、Grok 发布单五条都满足就直接发。已写进 xhs-multi-account、登记表、README，xhs-content-create 和 xhs-playbook 的发布那一步也跟着改了。NZGS 不变。
- 2026-12-12 晚 PM 要隐藏 NZGS 官号里的保健品笔记（改成仅自己可见）。PM 回「连上了」后，我这边试了 5 次都连不上 Chrome，提示扩展可能退出了登录，还没开始隐藏。另外 12-12 当晚连接反复断开，大概十几分钟一次。
- 2026-12-12 晚隐藏保健品笔记：一条都还没改。连接一会儿断一会儿连，而且我选的是 NZGS 那个浏览器（6579…），命令却实际跑到了大瑞那个浏览器里（打开 xiaohongshu.com 就跳到登录页）。分不清改的是哪个号，所以停下没动手。改法：先让 PM 把大瑞那个 Chrome 窗口暂时关掉，只留 NZGS 一个连着，再改。
- 2026-12-12 23:3x 照 249 号查到的原因（选浏览器是整台电脑共用的）加了 Chrome 占用锁：脚本 ~/.claude/chrome-lock/chrome_lock.py，锁文件 ~/.claude/chrome-lock.json，超过 30 分钟自动作废。试过五种情况都对：没人占时能拿到、别人占着时拿不到、不能删别人的锁、自己用完能释放、过期的锁能被接手。skill xhs-multi-account 加了「第零步」（先拿锁，每一步动手前重新选浏览器再核号）。7 个用 Chrome 的定时任务开工都先看锁，被占就跳过这次并写进大屏：chinaexpress-tiktok-youtube-daily、cts-youtube-documentary-link、academy-badge-progress-daily、xhs-login-check、cts-story-result-checker、dari-channels-daily-data，以及 github-issue-pickup 的大瑞发布那段。
- 2026-12-12 补规矩：大视频上传要独占 Chrome 锁，每块不超过 4MB，每块之前等 3 秒，能用 file_upload 或官方接口就不走插件分块；起因是当晚 4 次全体断线都发生在往快手每秒传一块 7MB 之后。已写进 skill xhs-multi-account 第零步、锁脚本说明和出片发布那份记忆。
