# magicpicks.co.nz 四件套交付单（2026-12-24）

自家品牌网站。所有后台都用 Magic Engine 的公司邮箱登录。没有投广告，没有花钱。

| 项 | 编号 | 归谁名下 | 状态 |
|---|---|---|---|
| 代码管理器 | GTM-NP65CPM2（第 3 版） | Magic Picks 账户 | 已验证：首页、目录、隐私页都有代码 |
| 谷歌分析 | G-R1B8ET7G0D | Magic Engine 账户下的 Magic Picks | 已验证：实时报告看到访问和 1 次询价 |
| 搜索后台 | 网址前缀 magicpicks.co.nz | Magic Engine | 已验证：归属通过，站点地图认出 3 页，已关联谷歌分析；收录还没核 |
| Meta 像素 | 2602762463483941 | Magic Engine 商务账户 | 已接通：Meta 后台显示 12-24 01:37 收到数据；按事件分的数量当时还没显示 |
| Meta 域名验证 | magicpicks.co.nz | Magic Engine 商务账户 | 已验证 |

## 记什么

| 客人做了什么 | 谷歌分析 | Meta |
|---|---|---|
| 打开网页 | page_view | PageView |
| 询盘存进后台成功 | generate_lead（关键事件） | Lead |

- 用真浏览器交过一条测试询盘，两边各记一次。
- 登录和订单页故意不装统计：那个页面的链接会带客人邮箱。以后也不要装。
- Meta 自动匹配是关的，不要打开，否则和隐私页写的不一样。
- 谷歌分析数据保留 14 个月。

## 还缺什么

- 没有 Facebook 主页和 Instagram。像素没有关联广告账户，要投广告时再定。
- 谷歌分析和代码管理器都只有一位管理员。
- 新版 ME 里已建客户（简称 `magic-picks`，12-24），接上了谷歌搜索后台，跟踪 8 个关键词。首批数据还没回来；谷歌分析没有接进 ME。

## 复查

`python3 ~/.claude/skills/new-client-tracking-setup/scripts/verify_tracking.py magicpicks.co.nz --gtm GTM-NP65CPM2 --ga4 G-R1B8ET7G0D --pixel 2602762463483941`
