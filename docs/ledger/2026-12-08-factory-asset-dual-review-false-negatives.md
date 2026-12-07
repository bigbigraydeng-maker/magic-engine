---
id: 2026-12-08-factory-asset-dual-review-false-negatives
title: 视频工厂「仅素材」双审不再误判——整曲核过的配乐算过，清单模板能带官网出处
status: decided
owner: agent
decided_on: 2026-12-08
source: session:afd60ddc
verify_by: 2026-12-11
verify_how: 改动单合并后，对一条在审的 CTS 清单模板付费素材工单（配乐 river-pandas-peaks 两首之一）重跑 asset-accept，看工单 review_ref.dual_review。成=music.reason 是「配乐已核无人声（全曲）」；若该工单的 brief 已补官网出处，sudongpo 不再是「未核验」（对得上或明确指出哪句对不上都算成）。没人重跑或工单还没补出处 → 只盖章写原因，不翻 failed。
---
起因：197 号窗口 12-07 出的 CTS 三月团付费素材，双审全卡在两处代码缺口，跟片子内容无关。
改动：music 走跟外部上传同一条「全曲已核」规则；清单模板加可选出处字段，苏东坡逐行（含价格卡每一行）核。
注意：任务里给的 4 张工单已被取代（superseded），重跑会直接跳过；现在在审的是另外 4 张，且 brief 里还没填出处。
按 §11：频率 中 / IMPACT 高 / 收入 中 → P2。
