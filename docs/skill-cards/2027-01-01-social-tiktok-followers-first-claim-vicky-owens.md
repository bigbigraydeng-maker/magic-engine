# 一种说法：TikTok 现在先看老粉反应，再推给陌生人（与别的来源矛盾）
状态：candidate　　行业：通用（全行业）　　支柱：社媒

来源：https://www.tiktok.com/@vicky.owens/video/7595139462598905110 ｜ Vicky Owens（英国）｜ 2026-01-14 ｜ 1:57 ｜ 页面播放 81,000（2027-01-01 读）｜ 可信度：个人创作者经验，未给任何数据或官方出处 ｜ 读取方式：不登录取公开页数据，读平台自动生成的英文字幕轨，覆盖 100%；逐字稿未保存。已发布近一年，可能过时。

## 专家怎么做（自己的话）

1. 过去新片先给几百个陌生人，按反应放大（0:07–1:06）。
2. 她称几个月前起改成先看现有粉丝怎么互动（1:10–1:40）。
3. 文字和标签决定首批看到的人（0:16–0:58）。
4. 发布时间不重要（1:40–1:47）。

## 数字与门槛（每条带原文位置；全部是来源自述，未用 ME 数据验证）
- 首批「几百人」（0:14）：未核实。

## 适用条件 / 不适用（反例）
- 适用：记录为待观察的说法
- 不适用：和库里 Kallaway、Yanda 两张卡的「先给小样本陌生人」不一致，无法判断谁对

## 对账（已有一致 / 疑似冲突 / 摘要里没有）
读过：`docs/skill-cards/ME-SOCIAL-RULES-DIGEST.md`（全文）；`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md`（v1.1，§0–§9 全节；A 级草案待 PM 批）。旧社媒卡只对了机器索引的 key 与状态，未逐张通读正文。

| 要点 | 对账 | 依据 |
|---|---|---|
| 新片先按现有粉丝反应决定要不要推给陌生人 | 摘要里没有 | — |
| 文字和标签决定首批受众 | 旧卡已有同一点 | 旧卡 `2026-10-19-social-tiktok-algorithm-pillars-yanda#hashtags-are-just-signals` |
| 发布时间不影响 TikTok 结果 | 旧卡已有同一点 | 旧卡 `2026-10-19-social-tiktok-algorithm-pillars-yanda#no-magic-posting-time` |

## 裁决（默认不改 ME；`candidate`）
| 要点 | 裁决 | 理由 | 谁拍板 / 接手 |
|---|---|---|---|
| 新片先按现有粉丝反应决定要不要推给陌生人 | 查不了 | ME 读不到 TikTok 的粉丝/非粉丝分布；与他人说法冲突 | 无需 |
| 文字和标签决定首批受众 | 去重（并入旧卡） | 旧卡记为归类信号，非涨量机制 | 无需 |
| 发布时间不影响 TikTok 结果 | 去重（并入旧卡） | 与没有神奇时段同一点 | 无需 |

本卡结论：没发现需要改 ME 规则的证据。

## 验证
未验证。本次只做来源读取与对账，没有查生产数据，没有发布、回复或改任何设置。
- 本卡没有「待验证（优先）」项。

## 落点
丢弃为主，留档防重复评估；不改任何 SOP、手册、skill 或代码。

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
   "key": "followers-first-distribution",
   "text": "新片先按现有粉丝反应决定要不要推给陌生人",
   "state": "cannot_check",
   "note": "ME 读不到 TikTok 的粉丝/非粉丝分布；与他人说法冲突"
  },
  {
   "key": "words-and-hashtags-pick-audience",
   "text": "文字和标签决定首批受众",
   "state": "merged",
   "merged_into": "2026-10-19-social-tiktok-algorithm-pillars-yanda#hashtags-are-just-signals",
   "note": "旧卡记为归类信号，非涨量机制"
  },
  {
   "key": "posting-time-irrelevant",
   "text": "发布时间不影响 TikTok 结果",
   "state": "merged",
   "merged_into": "2026-10-19-social-tiktok-algorithm-pillars-yanda#no-magic-posting-time",
   "note": "与没有神奇时段同一点"
  }
 ]
}
```
