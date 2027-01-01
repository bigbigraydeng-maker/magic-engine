# Mark Builds Brands：2026 年 10 条网店投放心得（拼想法不拼数量、别看首日、备用账户）
状态：candidate     行业：电商网店     支柱：广告（Meta）
来源：YouTube「everything i learned running meta ads in 2026 (in 21 minutes)」https://www.youtube.com/watch?v=xXEjRe1F9Ak | 作者 Mark Builds Brands | 发布 2026-12-08 | 时长 21:00 | 播放约 80,702（2027-01-01 页面读）
可信度：中偏低。大预算网店自述，无账户截图可核；片尾招生、私信领工具。
读取方式与覆盖：Chrome「Show transcript」整页文字（英文），读到视频结尾附近，约 100%；时间点每 8 段标一次，精度约 1 分钟内；没看画面。

## 专家怎么做（自己的话，时间点 mm:ss）
1. 素材数量不是护城河，关键是每个想法背后的思考；给每个概念测试多花些钱、多放几条（0:00–3:10）。
2. AI 素材人人会做，不再是优势，格式寿命变短（3:10–5:18）。
3. 首日数据会骗人，至少看 3 天再判赢家（6:23–7:27）。
4. 照搬别人爆款很少成头部素材，以自己账户数据为准（8:25–10:30）。
5. 别做微小改动的变体，改动幅度要大（10:30–11:33）。
6. 落地页同理：少开新页、每个多给钱和素材（11:33–13:36）。
7. 投手操作仍有用，可拉长赢家寿命；换落地页或优惠能抬高一条素材能吃下的预算（14:35–17:45）。
8. 在跑得好的东西别动（17:45–18:42）。
9. 备好多套备用广告账户、主页、身份，包括虚拟配置加代理、境外号（18:42–20:42）。

## 数字与门槛（全部是作者口述，未核实；不进规则）
- 称一个品牌今年测了 1.1 万条素材、250 个漏斗（0:00）。
- 每周 30 个新概念够做月销百万（1:01）。
- 单个漏斗测试花 3–5 千美元（12:32）。
- 投手操作能让回报波动 20–30%（14:35）。

## 适用条件 / 不适用
- 网店、大预算；本地服务小预算不照搬金额。

## 对账（读了：ME-ADS-RULES-DIGEST 全文；原文通读（git show origin/main）：测试 SOP（AT，docs/sops/meta-ads-angle-test-and-budget.md）全文、广告手册（PB，docs/sops/2026-10-10-ads-agent-playbook-and-rules-v1.0.md）§3/§4/§5/§6.1–6.3、通用手册（PG，docs/playbooks/ads/meta-general.md）§四/§二十/§三十二/§四十。PB 其余部分与 PG 其余章节只看了标题或 grep，非通读。）
| 要点 | 对账 | 依据 |
|---|---|---|
| 少摊薄、每个概念多给钱 | 已有一致 | AT §0：「钱不够就减少臂数，绝不摊薄」 |
| 别看首日 | 已有一致（ME 更严，至少 7 天） | PB RL-16、AT §3 |
| 在跑的别动 | 已有一致 | PB C-06、RL-05 |
| 用代理、虚拟配置、境外号做备用 | 与 ME 冲突 | PB RL-15（#3）：「不删对象、不换付款方式、不新建广告账户、不充值」；另有平台处罚规避风险 |
| 概念重于变体 | 已有交接过 | 2026-11-01-meta-ads-concept-per-adset-cbo-mark-builds-brands |

## 裁决（默认不改 ME）
| 点 | 裁决 | 理由 | 谁拍板 |
|---|---|---|---|
| 不摊薄、看多天、不乱动 | 吸收（已有一致） | AT §0/§3、C-06 | 无需 |
| 概念重于微变体 | 待验证（并入已有点） | 同一作者重复，不算新增证据 | 74 号 |
| 备用账户、虚拟身份、代理 | 忽略 | 规避平台处置属红线；账户与身份不代建 | PM 拍板项（安全） |
| 换落地页让老素材吃更多预算 | 待验证（只记录） | 无 ME 数据 | 74 号 |

## 验证
未验证。验法：74 号只读看有无「同素材换了落地页」的历史段落可对照；没有就写「未知」。

## 落点
本卡留档；本次没发现需要改 ME 规则的证据。交接卡由协调窗口决定。

## 效果回写
（空）

## 机器索引
```json
{
 "pillar": "ads",
 "points": [
  {"key": "fund-each-concept", "text": "少测几个、每个给足钱", "state": "already_in_me", "rule": "C-08"},
  {"key": "wait-past-day-one", "text": "不凭首日判赢家", "state": "already_in_me", "rule": "RL-16"},
  {"key": "dont-touch-winners", "text": "跑得好的别动", "state": "already_in_me", "rule": "C-06"},
  {"key": "new-concept-over-variations", "text": "新概念重于微变体", "state": "merged", "merged_into": "2026-11-01-meta-ads-concept-per-adset-cbo-mark-builds-brands#new-concept-over-variations"},
  {"key": "backup-identities-proxies", "text": "备多套账户身份、代理、境外号", "state": "not_applicable", "note": "规避平台处置，红线，不做"},
  {"key": "new-funnel-lifts-cap", "text": "换落地页或优惠抬高素材预算上限", "state": "learning", "note": "待验证，74 号"}
 ]
}
```
