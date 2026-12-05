# WhatsApp 技术提供方：申请准备（Magic Engine Connect，2026-12-01）

PM 2026-12-01 回「准备」：补齐应用资料、写好审核文字和两段视频的拍法。12-01 PM 读过条款摘要后回「同意」，已申报为独立技术提供方（页面显示「已完成 1/2 步」）。**没提交审核、没发布应用。**

## 一、已经做好的（2026-12-01 在 Meta 后台保存并回读）

| 项 | 值 |
|---|---|
| 公司认证 | 已验证，2026-11-30（业务信息页、安全中心、应用第 3 步「已获批」三处一致） |
| 隐私政策 | https://magicengine.co.nz/en/privacy/ |
| 服务条款 | https://magicengine.co.nz/en/terms/ |
| 数据删除说明 | https://magicengine.co.nz/en/privacy/（第 7 条写了删除请求，30 天内处理） |
| 类别 | 商家和公共主页 |
| 应用图标 | 官网正式标志，1024×1024 透明底（白底会被 Meta 拒收） |

保存前页面顶部写「不能提交：缺图标、隐私政策、类别」，保存后刷新，这条提示已消失。

## 二、只能 PM 本人做的（按顺序）

后备管理员已满足，不用加：2026-12-01 看「人员」页，Jundong 和 PM 都是完全访问权限（设计稿 R7 要求至少两位）。

1. **录两段视频**（第四节）。
2. 看完材料回「交」，才提交审核。Meta 官方写平均约 24 小时出结果（实际多久没验证）。

## 二点五、已申报之后（2026-12-01）

- 申报的真正一下是第二页的「开始接入」，等于同意[技术提供方条款](https://www.facebook.com/legal/BM-tech-provider-terms)（2026-07-31 版）；约束见台账卡 `2026-12-01-tech-provider-terms-accepted`。
- Meta 另给一条「Meta 托管的嵌入式注册」链接：过审后可能不用等新版 ME 改弹窗就能让客户授权，能不能开并存没试过。
- 同一页「提交应用审核材料」写着「审核中」，但审核页写「未提交」、历史为空；以审核页为准。
- 模板那项权限的测试调用，Meta 指到它的 Postman 集合；最多 24 小时才显示。

## 三、审核文字（英文，原样粘贴）

只申请下面两项。草稿里现在还挂着 `instagram_business_basic` 和 `public_profile`；**提交前把 `instagram_business_basic` 从这次申请里移除**——Meta 写明「多申请用不到的权限」是常见被拒原因。移除只影响这次申请，不影响应用本身。

**whatsapp_business_messaging**
> Magic Engine is a marketing and customer-management platform for small businesses in New Zealand and Australia, operated by Magic Engine AI Technology Limited. A business customer connects its own WhatsApp Business number to Magic Engine. When people message that number, the messages appear in the business's Magic Engine inbox. A staff member replies from the inbox, or an AI assistant that the business has turned on replies on its behalf. We use whatsapp_business_messaging to send these replies from the business's own number, to show whether each reply was delivered and read, and to register the business's number for Cloud API when the business asks us to.

**whatsapp_business_management**
> We use whatsapp_business_management only on accounts that a business customer has chosen to share with Magic Engine: to find the account and its phone numbers, to check each number's registration status, and to subscribe our app to the account's webhooks so that new messages reach the business's Magic Engine inbox. Message templates are currently created in WhatsApp Manager, as shown in the recording.

上面每句都对得上新版 ME 现有功能：收件箱收发、送达/已读、号码注册（`app/channels/whatsapp_setup.py`）、接收订阅（`app/channels/whatsapp_manual.py`）。新版 ME 目前没有建模板的页面，所以模板那段照 Meta 允许的办法在 WhatsApp 管理工具里录。

「数据处理」问卷提交时才出现。负责主体填 Magic Engine AI Technology Limited、新西兰；服务商名单以隐私政策第 5 条为准，具体公司名要 Jundong 给，不许猜。

## 四、两段视频的拍法（各约 1 分钟，分开录，不能合成一段）

录前：Meta 页面语言切成 English (US)；用 Mac 的 Cmd+Shift+5 →「录制所选部分」；不需要声音。

**视频 1：发消息，对方收到**
1. 打开 https://developers.facebook.com/apps/1867184534115905/use_cases/customize/api-testing-v2/?business_id=1265811139097132&use_case_enum=WHATSAPP_BUSINESS_MESSAGING （测试号 +1 555 173 4524 已经有了，不碰任何客户号码）。
2. 录之前先做：「收件人」里加一个你能收验证码的手机号，填验证码；点「生成口令」。**不能用 027 752 0888**（它是接口号，收不了）。
3. 录制框只框左边「发消息」那一块，**不要框右边那段代码**（里面带口令）。旁边并排打开这个手机号登录的 WhatsApp 网页版或桌面版。
4. 开录：停 2 秒让应用名 Magic Engine Connect 在画面里 → 选模板 → 点 Send message → 切到 WhatsApp，看到消息到了 → 停。

**视频 2：建一个消息模板**
1. 打开 WhatsApp 管理工具 → Message templates，账户选 Magic Engine 自己的测试账户（链接没试开过）：https://business.facebook.com/latest/whatsapp_manager/message_templates?business_id=1265811139097132
2. 开录 → Create template → 类别 Utility → 名称 `enquiry_received_demo`，语言 English → 正文 `Hi {{1}}, thanks for your enquiry. Our team will get back to you shortly.`，示例填 Sam → 提交 → 列表里出现这一条 → 停。
3. 测试账户能不能建模板没试过；不行就停下来告诉窗口，别换成客户账户。

## 五、还没解决的

- **两项权限各要 1 次成功的接口调用**，现在都是 0。视频 1 的发送应当计入发消息那项；另一项要在图谱 API 探索工具里用这个应用读一次测试账户的模板列表（只读）。最多 24 小时才显示。注意：Portal 那次 11-26 已做过调用，12-01 看仍是 0，原因没查清。
- 开发者工具报「上一份审核还在审，不能提交」，但同一工具又写「从未提交」、历史为空；后台页面写的是「未提交」，有「继续」按钮。以后台页面为准。
- 联系邮箱 hello@magicengine.cloud 未验证，目前不挡。
- 隐私政策第 7 条的删除说明只点名 Facebook 和 Instagram，建议顺手加上 WhatsApp（官网由 Jundong 维护）。

## 六、过审后新版 ME 要改的（交 Jundong，未开工）

- 接入弹窗现在用主应用编号、`featureType` 为空（`web/src/pages/rs/channels/connect.tsx`）；要改成用 Magic Engine Connect，`featureType` 设 `whatsapp_business_app_onboarding`，登录配置选 v4（Meta 写明 v2/v3 于 2026-10-15 起弃用）。
- `META_WA_CONFIG_ID` 生产配没配没核实；Connect 的密钥要加进 `META_EXTRA_APP_SECRETS`，否则它推来的消息会验签失败。
- 接收字段要加 `history`、`smb_app_state_sync`、`smb_message_echoes`、`account_update`。
- 10 月设计稿 R4 写「问候语、快捷回复、标签、通话会失效」已过时：Meta 现行文档这几项都写「不变」；仍会变的是广播列表、阅后即焚、限时消息、实时位置，已链接设备会被解除（Windows 版和手表版不支持），群聊不同步。

## Reuse Statement

- 复用：已有应用 Magic Engine Connect、官网隐私政策与条款、官方标志、Portal 审核材料的写法。没写代码。
- 平台共享：WhatsApp 接入入口属 L3 连接，挂现有收件箱 / CRM，不新增能力线。行业专属、客户专属：无。
- 学习：审核前置、图标白底被拒、验证状态怎么看，只进 ME 内部记忆，没升级到行业或全局。
