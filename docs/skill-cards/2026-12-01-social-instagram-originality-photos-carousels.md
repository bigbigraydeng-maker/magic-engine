# Instagram 原创规则扩到图片和轮播：主要搬运的账号不再被推荐给非关注者
状态：candidate　　行业：平台规则（全行业）　　支柱：社媒

来源：https://creators.instagram.com/blog/rewarding-original-creators-on-instagram ｜ Instagram for Creators 官方文章 ｜ 2026-04-30 ｜ 可信度：平台一手 ｜ 读取方式：Claude in Chrome 打开页面用 `get_page_text` 读整篇；文中链接的原创内容指南与帮助中心未读。

## 专家怎么做（自己的话）

1. 原有 Reels 原创保护扩到图片和轮播（小节「How we’re expanding protections」）。
2. 主要发非原创内容的账号不进推荐位；对已关注者展示不受影响，且与版权规则分开（同上）。
3. 自己拍的、自己设计的、做了实质改编的算原创；只加边框、水印、字幕或署名不算（小节「Understanding our originality policy」）。
4. 用合作发布、混剪、转发等内置工具分享他人内容；在账号状态里查限制、删内容或申诉（小节「Tips to follow our originality guidelines」）。

## 数字与门槛（每条带原文位置；全部是来源自述，未用 ME 数据验证）
- 美国推荐内容中 75% 来自原创帖（开头段）：平台自述。
- 恢复资格按滚动 30 天内原创占比「显著」判定，未给百分比（小节「How we’re expanding protections」）。

## 适用条件 / 不适用（反例）
- 适用：任何经营 Instagram 的账号。
- 不适用：ME 目前未接 Instagram 发布（冷启动稿自述），当前只影响人工运营与将来接入。图库素材做的内容算不算原创，本文没有直接回答。

## 对账（已有一致 / 疑似冲突 / 摘要里没有）
读过：`docs/skill-cards/ME-SOCIAL-RULES-DIGEST.md`（全文）。`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md`（origin/main；文件自标 v1.1、A 级草案待 PM 单独审批）仅读开头、SO-04/06/08–11 相关规则行、§6、§9.1–§9.2，非通读。旧社媒卡只看了机器索引里的要点。另只读 `docs/sops/2026-10-29-social-new-client-cold-start-v0.1.md`（origin/main，v0.2；开头、§零前三项相关行、§六、仍待定标题附近）与本机记忆 `playbook-social-general.md` §八及相关段落标题。

| 要点 | 对账 | 依据 |
|---|---|---|
| 在账号状态里查推荐资格是否受限 | 摘要里没有 | — |
| 主要搬运他人内容的账号不进推荐 | 摘要里没有 | — |
| 加边框、水印、字幕、署名不算原创 | 摘要里没有 | — |
| 分享他人内容用合作、混剪、转发工具 | 摘要里没有 | — |

## 裁决（默认不改 ME；`candidate`）
| 要点 | 裁决 | 理由 | 谁拍板 / 接手 |
|---|---|---|---|
| 在账号状态里查推荐资格是否受限 | 待验证 | 只读、零成本 | 97 号 |
| 主要搬运他人内容的账号不进推荐 | 待验证 | 平台规则，建议发前审查知晓；写进规则需另行审批 | 97 号 |
| 加边框、水印、字幕、署名不算原创 | 待验证 | 平台规则 | 106 号 |
| 分享他人内容用合作、混剪、转发工具 | 待验证 | 对外动作仍走既有批准 | 97 号 |

## 验证
未验证。本次只做来源读取与对账，没有查生产数据，没有发布、回复或改任何设置。
- 「待验证（优先）」在账号状态里查推荐资格是否受限（97 号）：请有权限的人逐个打开在管客户 Instagram 的账号状态页，记录有无推荐限制与原因；只看不改、不申诉。

## 落点
暂不落点；不改任何 SOP、手册、skill 或代码。

## 核实日
应建未建：本次无人值守，只写文档，没有建日历，也没有开交接卡。

## 效果回写
（空）

## 交接
已交接：`docs/ledger/2026-12-01-skill-handoff-97-original-content-status.md`（由本次任务汇总时开卡，替代上文「没开交接卡」的说法）。

## 机器索引
<!-- 给 ME 后台「Agent 学习库」页读的。state 词表见 docs/skill-cards/README.md。 -->
```json
{
 "pillar": "social",
 "points": [
  {
   "key": "check-account-status",
   "text": "在账号状态里查推荐资格是否受限",
   "state": "verifying", "handoff": "2026-12-01-skill-handoff-97-original-content-status",
   "note": "只读、零成本（优先）"
  },
  {
   "key": "aggregator-no-recommendation",
   "text": "主要搬运他人内容的账号不进推荐",
   "state": "learning",
   "note": "平台规则，建议发前审查知晓；写进规则需另行审批"
  },
  {
   "key": "minor-edits-not-original",
   "text": "加边框、水印、字幕、署名不算原创",
   "state": "learning",
   "note": "平台规则"
  },
  {
   "key": "share-via-native-tools",
   "text": "分享他人内容用合作、混剪、转发工具",
   "state": "learning",
   "note": "对外动作仍走既有批准"
  }
 ]
}
```
