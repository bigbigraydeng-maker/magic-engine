# 桌面小精灵设备接口 v1（2026-12-11）

产品说明（给 PM 看）：Claude 文档《Magic Engine 设备接口需求说明》。本文件是落到代码后的实际契约。

## 接口

`GET /api/device/v1/state`

- 请求头 `Authorization: Bearer me_live_…`。钥匙来自 `client_api_keys`，**只能带 `read:device` 一个权限**（`src/lib/desk-device/scope.ts`）。
- 签发：客户设置页「API Key」面板勾选「桌面小精灵设备钥匙」→ `POST /api/clients/[id]/api-keys` 带 `purpose: 'desk_device'`。作废、最后使用时间沿用现有面板。
- 401 钥匙无效或已作废 · 403 不是设备钥匙（MCP 钥匙、混合权限钥匙都拒）· 429 同一把钥匙一分钟超过 6 次 · 503 某个数据源读不到（不返回 0 冒充）。
- 只读，不缓存（`Cache-Control: no-store`）。

## 返回

字段、示例与 PM 文档一致：`business_name` `currency` `today{leads,spend,cpl}` `inquiries{unreplied,oldest_minutes}` `latest_lead{name}` `mood` `headline` `alert_text` `chime` `chime_id` `quiet` `next_poll_seconds`。

## 数据从哪来（全部复用现有读数）

| 字段 | 来源 |
| --- | --- |
| 今日线索 | `countMetaLeadFormTouchpointsToday`（广告健康页同一口径，新西兰自然日） |
| 今日花费 | `readClientPacing`（实时花费采样，各广告账户相加） |
| 目标线索成本 | `resolveTargetCplMajor`（熔断与素材卡共用的同一个目标） |
| 未回咨询 | `findEmailRepliesDue`，邮件 + WhatsApp，`slaHours: 0`，近 7 天，陌生地址第一次来信不算 |
| 最新线索 | 最近一条 `meta_lead_form` 触点 + 联系人名（只给名 + 姓首字母，非英文名不显示） |

## 规则（`src/lib/desk-device/state.ts`，从上往下第一条命中）

1. 设了目标成本、今天花费 ≥ 目标 2 倍、每条线索成本 > 目标 → `alert`，一天只响一次
2. 最久一条未回咨询 ≥ 120 分钟 → `worried`
3. 10 分钟内有新线索 → `happy`
4. 有未回咨询（未超时）→ `normal` + 响一次
5. 其他 → `normal`

免打扰 21:00–07:00（新西兰时间）只是不响铃，数字照常。

## 已知限制 / 后续事项

- 「今天」和免打扰按新西兰时间；澳洲客户会差 2–3 小时。等客户有时区字段再改。
- 提醒时长、免打扰时段是默认值，还没有按客户设置的页面。
- 线索只数 Meta 表单进线，网站表单、私信进线没算进「今日线索」。
- 设备固件对 HTTPS 证书不校验（原型），正式发给客户前要改。
