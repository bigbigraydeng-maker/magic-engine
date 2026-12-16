# Facebook 原创内容新口径：拼接素材或照画面念稿而没加新东西，会被降权甚至失去推荐资格
状态：candidate　　行业：平台规则（全行业）　　支柱：社媒

来源：https://about.fb.com/news/2026/03/rewarding-original-creators-on-facebook/ ｜ Meta 官方公告 ｜ 2026-03（按网址路径，页面正文未读到具体日） ｜ 可信度：平台一手 ｜ 读取方式：Claude in Chrome `get_page_text` 读整篇；文中链接的帮助页与申诉说明未读。

## 专家怎么做（自己的话）

1. 主页或个人自己拍摄、制作的内容算原创（小节「Clearer Guidelines for Original Content」）。
2. 用了他人内容的 Reels，要以出镜创作者带来新信息或分析为主才算原创；只拼接多段、只照画面解说而不添东西，算非原创（同上）。
3. 重传他人帖子、只做加边框、加字幕、改速度等小改动会被降权；长期如此可能失去推荐和收益资格，可申诉（同上）。
4. 有内容保护与冒充举报工具（小节「New Tools to Report Impersonation」）。

## 数字与门槛（每条带原文位置；全部是来源自述，未用 ME 数据验证）
- 2025 下半年原创 Reels 观看与时长约为上年同期两倍（小节「More Views…」）：平台自述。
- 2025 年移除冒充账号超 2,000 万、相关举报降 33%（同上）。

## 适用条件 / 不适用（反例）
- 适用：任何 Facebook 主页的 Reels。
- 边界：公告里「拼接、解说」一句写在使用第三方内容的语境下；ME 用授权图库素材拼片是否落入，公告没有明说，不能直接下结论。

## 对账（已有一致 / 疑似冲突 / 摘要里没有）
读过：`docs/skill-cards/ME-SOCIAL-RULES-DIGEST.md`（全文）。`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md`（origin/main；文件自标 v1.1、A 级草案待 PM 单独审批）仅读开头、SO-04/06/08–11 相关规则行、§6、§9.1–§9.2，非通读。旧社媒卡只看了机器索引里的要点。另只读 `docs/sops/2026-10-29-social-new-client-cold-start-v0.1.md`（origin/main，v0.2；§零第 3 项等部分段落）与本机记忆 `playbook-social-general.md` §五、§八。

| 要点 | 对账 | 依据 |
|---|---|---|
| 授权图库拼接加配音的成片可能被当非原创 | 摘要里没有 | — |
| 自己拍摄制作的内容算原创 | 摘要里没有 | — |
| 搬运加小改动会降权 | 摘要里没有 | — |
| 用内容保护与冒充举报工具 | 摘要里没有 | — |

## 裁决（默认不改 ME；`candidate`）
| 要点 | 裁决 | 理由 | 谁拍板 / 接手 |
|---|---|---|---|
| 授权图库拼接加配音的成片可能被当非原创 | 待验证 | 可能是新风险；是否适用未核实 | 106 号（97 号协同） |
| 自己拍摄制作的内容算原创 | 待验证 | 支持优先用客户实拍素材 | 106 号 |
| 搬运加小改动会降权 | 待验证 | 授权不等于原创，两件事分开审 | 97 号 |
| 用内容保护与冒充举报工具 | PM 拍板项（只记录） | 改账号设置、对外举报 | PM |

## 验证
未验证。本次只做来源读取与对账，没有查生产数据，没有发布、回复或改任何设置。
- 「待验证（优先）」授权图库拼接加配音的成片可能被当非原创（106 号（97 号协同））：1) 读公告链接的帮助页原创指南（公开页）确认图库素材口径；2) 请有权限的人只看在管客户主页的专业面板/主页状态有无推荐限制；3) 统计近 30 天成片中客户实拍与图库占比。只读，不申诉不改。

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
   "key": "stock-montage-originality-risk",
   "text": "授权图库拼接加配音的成片可能被当非原创",
   "state": "verifying", "handoff": "2026-12-01-skill-handoff-97-original-content-status",
   "note": "可能是新风险；是否适用未核实（优先）"
  },
  {
   "key": "own-footage-is-original",
   "text": "自己拍摄制作的内容算原创",
   "state": "learning",
   "note": "支持优先用客户实拍素材"
  },
  {
   "key": "minor-edit-reupload-demoted",
   "text": "搬运加小改动会降权",
   "state": "learning",
   "note": "授权不等于原创，两件事分开审"
  },
  {
   "key": "impersonation-protection-tool",
   "text": "用内容保护与冒充举报工具",
   "state": "pm_decision",
   "note": "改账号设置、对外举报"
  }
 ]
}
```
