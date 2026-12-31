# Facebook 让用户用自己的话告诉 Feed 和 Reels 想看什么
状态：candidate　　行业：平台规则（全行业）　　支柱：社媒

来源：https://about.fb.com/news/2026/10/introducing-your-algorithm-facebook/ ｜ Meta 官方新闻稿 ｜ 2026-10-13 ｜ 播放量：不适用 ｜ 可信度：平台一手，但只讲用户端功能 ｜ 读取方式：WebFetch 读整页（小模型转述）。上面 Diaz 视频也提到这次更新（5:25），两者不算两个独立证据。

## 专家怎么做（自己的话）

1. 用户可在「Your algorithm」里增删想看的话题，也能用自然语言说想多看或少看什么（小节 Talk to Your Algorithm / More Ways to Tell Us）。
2. 平台用大语言模型理解这些描述，并在同一次浏览里调整（小节 Smarter, More Interactive Ranking Systems）。
3. 文章没讲创作者能控制什么、哪些地区可用。

## 数字与门槛（每条带原文位置；全部是来源自述，未用 ME 数据验证）
- 来源未提供数字门槛。

## 适用条件 / 不适用（反例）
- 适用：理解为什么主题清楚更重要
- 不适用：不给创作者任何新按钮；AU/NZ 是否已开放未核实

## 对账（已有一致 / 疑似冲突 / 摘要里没有）
读过：`docs/skill-cards/ME-SOCIAL-RULES-DIGEST.md`（全文）；`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md`（v1.1，§0–§9 全节；A 级草案待 PM 批）。旧社媒卡只对了机器索引的 key 与状态，未逐张通读正文。另读 `docs/sops/2026-10-28-social-platform-facebook-playbook-v0.1.md`（全文）。

| 要点 | 对账 | 依据 |
|---|---|---|
| 用户可直接指定想看的话题，内容主题要让系统认得出 | 摘要里没有 | — |
| 内容里把主题说清楚 | 旧卡已有同一点 | 旧卡 `2027-01-01-social-facebook-reels-nonfollower-signals-diaz#topic-stated-in-voice-text-visuals` |

## 裁决（默认不改 ME；`candidate`）
| 要点 | 裁决 | 理由 | 谁拍板 / 接手 |
|---|---|---|---|
| 用户可直接指定想看的话题，内容主题要让系统认得出 | 待验证 | 背景变化；对客户主页影响未知，不据此改做法 | 97 号 |
| 内容里把主题说清楚 | 去重（并入旧卡） | 与本批 Diaz 卡同一点 | 无需 |

本卡结论：没发现需要改 ME 规则的证据。

## 验证
未验证。本次只做来源读取与对账，没有查生产数据，没有发布、回复或改任何设置。
- 本卡没有「待验证（优先）」项。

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
   "key": "viewers-steer-topics",
   "text": "用户可直接指定想看的话题，内容主题要让系统认得出",
   "state": "learning",
   "note": "背景变化；对客户主页影响未知，不据此改做法"
  },
  {
   "key": "say-topic-clearly",
   "text": "内容里把主题说清楚",
   "state": "merged",
   "merged_into": "2027-01-01-social-facebook-reels-nonfollower-signals-diaz#topic-stated-in-voice-text-visuals",
   "note": "与本批 Diaz 卡同一点"
  }
 ]
}
```
