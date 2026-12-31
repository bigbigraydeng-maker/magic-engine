# TikTok · Levi Steede：2026 年 Meta 广告的几条判断
状态：candidate     行业：通用（偏电商）     支柱：广告（Meta）
来源：TikTok https://www.tiktok.com/@levisteede/video/7591160689062907169 | 作者 Levi | Ads & AI | 发布 2026-01-04 | 时长 1:26 | 播放约 12,500（2027-01-01 页面数据）
可信度：低到中。自称代理公司月花数百万（0:03，未核实）；预测为主，无数据。
读取方式与覆盖：读公开视频页内嵌数据里的英文自动识别字幕轨（ASR），全长约 100%；没看画面；不登录、未做任何互动。

## 专家怎么做（自己的话，时间点 mm:ss）
1. 只换开头钩子的小迭代不再管用（0:08–0:14）。
2. 数量不等于效果，素材长得一样没用，要有差异（0:16–0:28）。
3. 预测会出「按利润优化」目标、投手操作重要性下降（0:31–0:44）。
4. 广告和落地页要对得上（0:46–0:53）。
5. 多做全新概念、合作伙伴广告、讲好故事提高停留（0:55–1:24）。

## 数字与门槛（全部是作者口述，未核实；不进规则）
- 没有可引的门槛数字。

## 适用条件 / 不适用
- 偏网店；预测部分不能当现状。

## 对账（读了：ME-ADS-RULES-DIGEST 全文；原文通读（git show origin/main）：测试 SOP（AT，docs/sops/meta-ads-angle-test-and-budget.md）全文、广告手册（PB，docs/sops/2026-10-10-ads-agent-playbook-and-rules-v1.0.md）§3/§4/§5/§6.1–6.3、通用手册（PG，docs/playbooks/ads/meta-general.md）§四/§二十/§三十二/§四十。PB 其余部分与 PG 其余章节只看了标题或 grep，非通读。）
| 要点 | 对账 | 依据 |
|---|---|---|
| 差异比数量重要 | 已有一致方向 | PB C-20（#5）：「每批覆盖不同格式」；AT §0 不摊薄 |
| 广告与落地页对齐 | 已有一致 | PB C-03（#5）：「先查落地页 / 报价 / 表单」 |
| 新概念重于小迭代 | 已有卡记过 | 2026-11-01 Mark Builds Brands 卡 |
| 合作伙伴广告 | 摘要里没有 | 涉及外部执行方 |

## 裁决（默认不改 ME）
| 点 | 裁决 | 理由 | 谁拍板 |
|---|---|---|---|
| 差异化、落地页对齐 | 吸收（已有一致） | AT §0、C-03 | 无需 |
| 新概念优先 | 待验证（并入已有点） | 观点无数据 | 74 号 |
| 合作伙伴广告 | 待验证（只记录） | 外部创作者 | PM 拍板项 |
| 平台功能预测 | 忽略 | 未发生的预测 | 无需 |

## 验证
未验证。没有可单独验的项。

## 落点
本卡留档；本次没发现需要改 ME 规则的证据。交接卡由协调窗口决定。

## 效果回写
（空）

## 机器索引
```json
{
 "pillar": "ads",
 "points": [
  {"key": "diversity-over-volume", "text": "要差异不要堆数量", "state": "already_in_me", "rule": "C-20"},
  {"key": "ad-page-alignment", "text": "广告与落地页对齐", "state": "already_in_me", "rule": "C-03"},
  {"key": "net-new-concepts", "text": "多做全新概念", "state": "merged", "merged_into": "2026-11-01-meta-ads-concept-per-adset-cbo-mark-builds-brands#new-concept-over-variations"},
  {"key": "partnership-ads", "text": "合作伙伴广告", "state": "pm_decision", "note": "外部创作者"},
  {"key": "profit-goal-forecast", "text": "会出按利润优化目标", "state": "not_applicable", "note": "预测，未核实"}
 ]
}
```
