# CTS 三月四个中国团：广告版素材 + 社媒短片（197 号窗口，2026-12-07）

台账卡：`docs/ledger/2026-12-07-cts-march-2027-creatives-handoff.md`

## 交付了什么

8 张老版 ME 视频工厂单，全部状态 `in_review`，在审片页可看。每张单都写了来源、官网原句和配方对账表（在 `angle_source.recipe_reconciliation` 里）。

| 团 | 广告版（只当素材，等 171） | 社媒短片（进 164 每周卡） |
|---|---|---|
| Best of China | `64e18554-7fce-4406-b5cd-86edd9baf338` | `09b5101a-ef0b-43fd-bbb4-cbd5d014d8c8` |
| A Tale of Two Cities | `263d006c-0990-46a1-b899-a52b79b8a87f` | `b94ebbe8-256d-4962-b1cb-f8f0a2c2ff3f` |
| China Unveiled | `51b441c7-a538-4e99-99fb-bba55fac06e3` | `26239a59-f0c1-43c5-9dec-0ebca4aa2e37` |
| Shanghai & Beyond | `607a7273-f593-4a91-9ac8-0cff99bf6c3a` | `255e5fd7-84e9-4c07-a6e7-4f77a9cf7374` |

前两轮出的版本已标 `superseded`，`reject_reason` 里写了被谁替换、为什么。

## 怎么做的

- 只走工厂：下单进 `content_work_orders`（状态 queued），本机渲染程序出片、马良自动查帧，没有另写脚本调生成或发布接口。
- 广告版用「价格开场清单」模板（第一帧价格 + 一景一卖点 + 结尾复述），社媒版用明信片模板（问句或短陈述开场，不放价格和日期）。
- 广告版标了 `deliverable: asset_only`：审片页点「通过」也不会被自动发到主页；进广告账户只能走素材池三关和上传确认卡。
- 自检：每条出九宫格、逐镜看、测音量。自检发现并重出了两处：兵马俑盔甲特写认不出、重庆一镜有大块别家店铺招牌。
- 独立审查：苏东坡（文字，对官网原文）和马良（画面）各看一遍，给的是片子和官网原文，不给制作方的结论。按他们的意见改了一轮，见下一节。

## 审查后改了什么

- 广告片尾「FLIGHTS INCLUDED」改「FLIGHTS FROM AUCKLAND INCLUDED」（官网写明外地转飞奥克兰那段不含）。
- 「YOUR N DAYS 1/3」改「HIGHLIGHTS 1/3」（老年读者会读成几分之几）。
- 社媒版去掉小标签和正文重复的字；Best of China 不再说「cross China」；Tale 不再无条件写「Explore the Forbidden City」（官网写了故宫门票有限）。
- 第二轮复审后（最后一轮）：广告片尾那行字缩小一号排成一行；Tale 广告片尾团名改成 A TALE OF TWO CITIES；Tale 社媒版地名改 THE FORBIDDEN CITY（官网原句主语是故宫）；China Unveiled 社媒版改 In Zhangjiajie，帖子路线写成「从广州经桂林到……」。Best of China 和 Shanghai 两条社媒版复审已过，没重出。
- 没采纳的一条：苏东坡说「Shanghai skyline」官网没有，实际官网写着「Water towns, gardens and the Shanghai skyline」，保留。
- Shanghai & Beyond 社媒版片尾团名排成两行，是模板片尾字号固定、放不下 17 个字母导致的自动换行，不是手动断行；要改得动模板，不在本窗口范围。

## 交给别的窗口、要 CTS 确认的事

1. **Shanghai & Beyond 广告版先别投**：3 月 25 日和起价只在官网页头和预订框，出发日期表里没有这一班，表里两班价格更高。要 CTS 确认这一班真开、价格对，并补进表里。
2. China Unveiled：官网只写「From」起价，没按出发日列价；Quick answer 和日期表的出发日不一致，住宿晚数前后不一致。
3. Beijing-Xi'an 页的免签说法写着有效到 2026 年底，回评论时别引用。
4. 目录里日本樱花团显示开放，PM 说 CTS 没有日本团；行业手册 9 月记过「三月 Best of China 已招满」，但官网和目录现在都显示开放，要 CTS 确认。
5. 广告上的出发日一过就要下线或换日期。

## 平台缺口（不在本窗口修）

素材池自动三关现在会把这 4 条广告版都判成「没进池」，原因跟片子内容无关：

- 配乐检查只认写了「核验到第几秒」的记录。PM 签过「整首无人声」的配乐（没有秒数）反而被当成没核验。worker 和外部上传那条路径都认整首，只有这条不认。
- 「价格开场清单」模板的字段里没有地方附官网原句，事实检查只能判「核验不了」。

修好后，用员工的「重跑三关」接口重跑这 4 张单即可，不用重出片。

## Reuse Statement

- 复用：视频工厂下单与渲染、Remotion 清单 / 明信片模板、马良自动查帧、素材池三关、`asset_only` 素材标记、CTS 素材库和配乐库。
- 新增：没有新代码。只新增 8 张工厂单（另有两轮被替换的版本）、这份附注和一张台账卡。
- 行业 / 客户：团名、价格、官网原句、镜头选择都只在 CTS 自己的工厂单里，没写进共享代码。
