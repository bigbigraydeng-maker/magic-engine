---
id: 2026-12-04-money-card-expired-card-no-longer-blocks
title: 调预算/暂停确认卡过期或改了金额后，再点要出新卡，不能拿回旧卡
status: decided
owner: agent
decided_on: 2026-12-04
source: session:65dbc6f3
verify_by: 2026-12-18
verify_how: 合并上线后查生产 ads.money_card 台账：同一个组有过期卡（status=void 的旧行）之后再点的，都出了新卡且金额等于新请求；没有确认写入金额和请求金额对不上的；样本为 0 就记「判不了」并延后
---
PM 12-04 回「改」。根因：money-card.ts 只看台账 holding，不看卡本身过期/作废，导致过期卡永远挡住同组、改金额拿回旧卡、过期加预算仍占额度。
修法只动 money-card.ts 的出卡前判断和占额度统计；不动花钱判据、批准人、写 Meta。测试：src/lib/action-submission/__tests__/money-card-reissue.test.ts。
A 级（碰花钱路径），留 Ray 亲手合。
