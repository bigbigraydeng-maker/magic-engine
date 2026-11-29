# 谷歌数据养客试点（手动版）· FDE 操作手册 v0.1

2026-11-27 PM 定：先用手动方式拿 3 家试，不写新代码。台账卡：`docs/ledger/2026-11-27-ga4-gsc-lead-nurture-pilot-3.md`。

## 目的

让潜在客户把谷歌分析（GA4）和谷歌搜索后台（Search Console）授权进新版 ME，两周后用他自己网站的真实数据告诉他「哪里在漏客户」，看他愿不愿意付费。
要验证的只有两件事：客户愿不愿意授权；看完报告会不会想付费。

## 每一家走 5 步

### 第 1 步：先看他网站装了什么（5 分钟，不用客户配合）

在终端跑（把网址换成客户的）：

```bash
curl -sL -A "Mozilla/5.0" https://客户网址 | grep -oE "G-[A-Z0-9]{8,12}|GTM-[A-Z0-9]{5,8}|google-site-verification" | sort -u
```

- 出现 `G-` 开头的编号：装了谷歌分析，直接到第 3 步。
- 出现 `G-XXXXXXXXXX` 这类全是 X 的：模板占位符，等于没装，这本身就是一个可以讲给客户听的问题。
- 什么都没有：没装，走第 2 步。
- 有 `google-site-verification`：搜索后台大概率已经验证过了。

### 第 2 步：帮他装谷歌分析（没装的才做）

1. 请客户把我们的公司账号 hello@magicengine.cloud 加为他谷歌分析账号的「管理员」；客户连谷歌分析账号都没有的，我们用客户自己的谷歌账号陪他当场建一个（账号归客户，不归我们）。
2. 拿到 `G-` 开头的衡量 ID，装到网站上：
   - WordPress：装官方「Site Kit by Google」插件，或把代码贴进主题头部。
   - Shopify：后台「在线商店 → 偏好设置 → Google Analytics」填 ID，或用 Google & YouTube 应用。
   - Wix / Squarespace：各自后台的「营销集成 / 外部服务」里填 ID。
3. 装完用第 1 步的命令再查一次，能看到 `G-` 编号才算装好。
4. 搜索后台没验证的：在 https://search.google.com/search-console 用客户账号加「网域资源」，按提示在域名 DNS 加一条 TXT 记录。

### 第 3 步：开户并授权进 ME

1. 新版 ME 暂不开放自助注册（2026-10-30 起只能由运营开通），先在后台给客户开户，再邀请客户的邮箱。
2. 授权可以由客户自己点，也可以 FDE 在后台切到这个客户代点：
   打开 https://portal.magicengine.com.au/portal/settings/channels （右上角切到该客户）→「Google Analytics（GA4）」点「连接」→ 选能看到客户网站的谷歌账号。
3. 会看到「Google hasn't verified this app」：点「Advanced → Go to magicengine.com.au」。这是因为我们的谷歌应用还没过谷歌审核，提前跟客户说一声，免得吓到他。
4. **选择框里只勾这个客户自己的网站。** 我们的账号能看到很多客户的网站，勾错就会把别家数据挂到这个客户名下。目前（改动单 magic-engine-platform#172 没上线前）选择框默认全勾，一定先点「全不选」再勾。
5. 用同样的方法接「Google Search Console」。
6. 回到「设置 → 渠道」，确认两张卡都显示「已接入 1」，名字是客户自己的网站。

### 第 4 步：等第一次同步（第二天）

新版 ME 每天新西兰时间凌晨 3 点后自动拉数据，没有手动同步按钮。第二天打开 https://portal.magicengine.com.au/portal/reports/overview ，Search Console 和 Google Analytics 两个标签应从「待同步」变成「已同步」。

### 第 5 步：两周后给客户一页报告

从报表页取三样真实数字，不估、不编：
1. 网站一周来多少人、从哪里来（GA4「来源」）。
2. 客户在谷歌上被搜到多少次、被点了多少次、排第几（Search Console）。
3. 最值得先修的一件事（例如：被搜到很多但没人点 → 标题和描述要改；没有一个人从谷歌来 → 网站基本没被谷歌收录）。

报告用 ME 统一客户文档版式（个人 skill `me-client-docs`），给 PM 看过再发。

## 记录

每一家在台账卡里记一行：哪天授权、装了什么、第一次同步是否成功、客户反应、两周后有没有付费意向。

## 已知限制（试点阶段接受）

- 谷歌应用未过审核、挂在 Jundong 个人账号下，客户授权时会看到警告。
- 共用 Magic Engine 广告账户的客户，报表里的 Meta 广告花费不准（2026-11-27 发现，PM 定先放着）。
- 新版 ME 的 GitHub 自动检查因付款问题停着，期间任何修复都上不了线。
