# CTS 新客人跟进顺序改动（12-11）：细节

台账卡：`docs/ledger/2026-12-11-cts-welcome-letter-no-tour-list-48h-catalogue.md`

## 新顺序

1. 填表后第二天早上 8 点左右：欢迎信（现有的每日批次，由 PM 谷歌账号里的表格脚本经 Mailchimp 发）。信里不再有团清单和价格。
2. 48 小时内员工打了、聊上了：电话后 AI 起草信，员工放行（12-08 已定）。
3. 48 小时内员工打了、没接通：2 小时后自动发目录信（没变）。
4. 满 48 小时没人打：自动发目录信（原来满 3 天）。

## 12-11 实际改了什么

- 生产设置：CTS `leads_config.auto_catalogue.never_called_days` = 2（原来没填，用代码默认 3），并加了一条说明。改完读回：mode live、since 没变、设置项总数没变。
- Mailchimp 每日欢迎信底稿（名称 Email 1 · T+0 Welcome）：
  - 去掉「Departures coming up in 2027」整段（6 个团的日期、城市、起价）和中转停留那句带价格的话。
  - 「Here are the small-group departures… Click any tour…」那句换成「One of our China travel specialists may give you a call over the next couple of days… In the meantime, just reply to this email and tell me what you have in mind.」
  - 标题改成 Welcome from Baker at CTS Tours；预览文字和信里隐藏的那行预览改成 A personal note from me, and how to reach us.；信内大标题改成 Welcome to CTS Tours。
  - 纯文字版已从新版重新生成。
  - 保留：logo、Baker 照片和自我介绍、两条好评、真实合影、为什么选 CTS、「See all 2027 China tours」按钮、电话和地址、页脚。
  - 底稿仍是草稿，收件人仍是只含内部地址的测试分组；没有发任何信，包括测试信。
- 改完重新打开核对：没有 NZ$、没有 Departures coming、有 may give you a call。

## 旧版在哪

旧版正文留在 Mailchimp 已发出的每日批次里（12-10 及之前的 auto_e1_batch 活动）。要退回：从最近一个旧批次复制正文贴回底稿，标题改回 Your China tour options for 2027 · Baker from CTS Tours。

## 已知的两点

- 欢迎信是第二天早上发，不是填表后立刻发；所以「48 小时」是从填表算，欢迎信到的时候可能已经过去十几个小时。
- 一位客人 7 天最多 2 封：欢迎信走 Mailchimp，ME 这边数不数得到它取决于同步；目录信之后 7 天内 AI 跟进信可能被挡。没有实测。

## 没做

- ME 自己发欢迎信（给真客人）那条路没做完，没打开。等它做完，再把 Mailchimp 这封停掉换过去，同一刻切换防两封。
- 欢迎信里写来电号码：外呼显示的号码没查到，没写。

## 搬到新版 ME 要带走什么

- 顺序本身是客户配置：欢迎信模板、等待小时数、每天上限。新版里应是一份「新客人跟进节奏」配置，不写死在代码里。
- 欢迎信正文（改后版本）要带过去；后台模板 auto-welcome 第 3 版是纯文字备用稿。
- Mailchimp 表格脚本不搬：新版用自己的发信，搬的时候停掉旧脚本。
