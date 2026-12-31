# Instagram 2026-12-02 起：没标注的逼真 AI 内容不再推荐给非粉丝
状态：candidate　　行业：平台规则（全行业）　　支柱：社媒

来源：https://creators.instagram.com/blog/evolving-our-approach-to-labeling-ai-generated-content ｜ Instagram 官方创作者博客 ｜ 2026-12-02 ｜ 播放量：不适用 ｜ 可信度：平台一手 ｜ 读取方式：WebFetch 读整页（由小模型转述，不是逐字原文）；文中链接的透明度中心、帮助中心未读。

## 专家怎么做（自己的话）

1. 逼真的 AI 图片、视频和像真的合成声音需要标注；轻微修改和明显风格化（卡通等）除外（小节 Focusing on AI-generated content that seems real）。
2. 系统判定该标未标的内容失去推荐资格，屡次发可能连累整个账号（小节 What creators need to know）。
3. 带标签本身不降权（同节）。
4. 会收到通知，可在账号状态里补标或申请复核，之后恢复（同节）。
5. 剪辑工具写进文件的 AI 信号也会触发提示（小节 More transparency about how content was made）。

## 数字与门槛（每条带原文位置；全部是来源自述，未用 ME 数据验证）
- 生效日 2026-12-02（开头段）。
- 多少次算屡次：原文没给。

## 适用条件 / 不适用（反例）
- 适用：任何发到 Instagram 的 AI 画面、AI 配音内容
- 不适用：原文没说是否适用于广告和 Facebook：未核实；AI 配音念真实事实是否算「像真的声音」原文没逐例说明

## 对账（已有一致 / 疑似冲突 / 摘要里没有）
读过：`docs/skill-cards/ME-SOCIAL-RULES-DIGEST.md`（全文）；`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md`（v1.1，§0–§9 全节；A 级草案待 PM 批）。旧社媒卡只对了机器索引的 key 与状态，未逐张通读正文。另读 `docs/sops/2026-10-28-social-platform-instagram-playbook-v0.1.md`（全文）。

| 要点 | 对账 | 依据 |
|---|---|---|
| 逼真的 AI 画面和声音要主动标注 | 已有一致 | SO-04｜`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md#3 规则表`｜原句「合成画面或虚构人设时，按平台要求披露」 |
| 发 Instagram 前查成片的 AI 配音和文件里的 AI 信号是否需要标注 | 部分相关 | SO-04｜`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md#3 规则表`｜原句「合成画面或虚构人设时，按平台要求披露」 |
| 未标注会失去推荐资格，屡犯连累整号 | 摘要里没有 | — |
| 在账号状态里查哪些内容被限 | 旧卡已有同一点 | 旧卡 `2026-12-01-social-instagram-originality-photos-carousels#check-account-status` |

## 裁决（默认不改 ME；`candidate`）
| 要点 | 裁决 | 理由 | 谁拍板 / 接手 |
|---|---|---|---|
| 逼真的 AI 画面和声音要主动标注 | 已采纳（ME 早已在做） | 现行规则已要求合成内容按平台要求披露 | 无需 |
| 发 Instagram 前查成片的 AI 配音和文件里的 AI 信号是否需要标注 | 待验证 | 现行规则是原则，出片自检里有没有这一问未核实 | 106 号 |
| 未标注会失去推荐资格，屡犯连累整号 | 待验证 | 平台后果，建议发前审查知晓 | 97 号 |
| 在账号状态里查哪些内容被限 | 去重（并入旧卡） | 与查推荐资格状态同一点 | 无需 |

本卡结论：没发现需要改 ME 规则的证据。

## 验证
未验证。本次只做来源读取与对账，没有查生产数据，没有发布、回复或改任何设置。
- 「待验证（优先）」AI 配音与工具信号（106 号）：列出计划发 Instagram 的成片用了哪些生成画面、合成配音和剪辑工具，逐条对本页判断要不要标，并核发布通道能不能带标注；读帮助中心补广告与 Facebook 的适用范围。只读，不发不改。
- 97 号在做既有「账号状态」检查时顺带记有没有 AI 未标注限制。

## 落点
暂不落点；不改任何 SOP、手册、skill 或代码。

## 核实日
应建未建：本次无人值守，只写技能卡，没有建日历，也没有开交接卡。

## 效果回写
（空）

## 机器索引
<!-- 给 ME 后台「Agent 学习库」页读的。state 词表见 docs/skill-cards/README.md。 -->
```json
{
 "pillar": "social",
 "points": [
  {
   "key": "disclose-realistic-ai",
   "text": "逼真的 AI 画面和声音要主动标注",
   "state": "already_in_me",
   "rule": "SO-04",
   "note": "现行规则已要求合成内容按平台要求披露"
  },
  {
   "key": "ai-voiceover-and-tool-signals-precheck",
   "text": "发 Instagram 前查成片的 AI 配音和文件里的 AI 信号是否需要标注",
   "state": "learning",
   "note": "现行规则是原则，出片自检里有没有这一问未核实"
  },
  {
   "key": "unlabelled-loses-recommendation",
   "text": "未标注会失去推荐资格，屡犯连累整号",
   "state": "learning",
   "note": "平台后果，建议发前审查知晓"
  },
  {
   "key": "check-profile-status",
   "text": "在账号状态里查哪些内容被限",
   "state": "merged",
   "merged_into": "2026-12-01-social-instagram-originality-photos-carousels#check-account-status",
   "note": "与查推荐资格状态同一点"
  }
 ]
}
```
