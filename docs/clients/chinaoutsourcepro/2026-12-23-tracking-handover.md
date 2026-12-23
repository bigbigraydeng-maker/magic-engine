# chinaoutsourcepro.com 四件套交付单（2026-12-23）

自家品牌网站。所有后台都用 Magic Engine 的公司邮箱登录。没有投广告，没有花钱。

| 项 | 编号 | 归谁名下 | 状态 |
|---|---|---|---|
| 代码管理器 | GTM-K7ZNV6GC（第 2 版） | China Outsource Pro 账户 | 已验证：线上 11 页都有代码，容器里是刚发布的版本 |
| 谷歌分析 | G-ZJZN75JR9F | Magic Engine 账户下的 China Outsource Pro | 已验证：实时报告看到访问和询价；一次打开只记一次 |
| 搜索后台 | 网址前缀 chinaoutsourcepro.com | Magic Engine | 已验证：归属通过，站点地图成功（11 页），已关联谷歌分析；收录还没核 |
| Meta 像素 | 1746264977097706 | Magic Engine 商务账户 | 已接通：Meta 后台显示 12-23 19:58 收到数据；按事件分的数量当时还没显示 |
| Meta 域名验证 | chinaoutsourcepro.com | Magic Engine 商务账户 | 已验证 |

## 记什么

| 客人做了什么 | 谷歌分析 | Meta |
|---|---|---|
| 打开网页 | page_view | PageView |
| 表单提交成功 | generate_lead（关键事件） | Lead |
| 点 WhatsApp | whatsapp_click（关键事件） | Contact |

12-23 用真浏览器各试一次，两边都只发一条。发出去的数据里没有客人填的姓名、邮箱。Meta 的自动匹配是关的，不要打开，否则和隐私页写的不一样。
谷歌分析数据保留 14 个月。隐私页同日改成实际情况。

## 还缺什么

- 没有 Facebook 主页和 Instagram。
- 像素没有关联任何广告账户，要投广告时再定用哪个。
- 谷歌分析和代码管理器都只有一位管理员。
- 网站代码在私有仓库 bigbigraydeng-maker/china-outsource-pro（12-23 起）。以后每次改完上线，要同时推送，否则备份会落后。

## 复查

`python3 ~/.claude/skills/new-client-tracking-setup/scripts/verify_tracking.py chinaoutsourcepro.com --gtm GTM-K7ZNV6GC --ga4 G-ZJZN75JR9F --pixel 1746264977097706`
