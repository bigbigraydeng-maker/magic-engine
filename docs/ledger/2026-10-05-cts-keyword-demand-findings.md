---
id: 2026-10-05-cts-keyword-demand-findings
title: CTS 关键词需求核查结论：新西兰"买家词"需求很小，大头是地名词；工具的"上限"数字因噪音不可用
status: expired
owner: agent
decided_on: 2026-10-05
done_on: 2026-10-05
done_ref: doc:docs/ledger/evidence/2026-10-05-cts-keyword-demand-findings.md
source: session:cdd5dbf9
verify_by: 2026-10-12
verify_how: 与供应商账单核对两次拉取的真实费用；决定是否把"房子之旅等竞品品牌、air china、Warriors 球队"这类词加进过滤（补噪音词 / 竞品域名 houseoftravel.co.nz）并让入口把原始行存进缓存，避免再重拉
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）；原记：代码侧：10-05 提交 b079bde56 已加相关性过滤，测试里 house of travel 这类离题词会被丢掉；供应商账单两次拉取的真实费用夜巡拿不到账单，没核；「要不要再补竞品域名过滤」是人定的事，判不了
---
PM 假设"CTS 主要关键词量很大，排名冲上去存量流量就不错"。数据：已跟踪的 56 个词合计约 2.7 万/月，大头是地名词（chongqing 5,400、chengdu 2,900、terracotta warriors 1,600 等，多为查资料的人）；用品牌手册种子词扩展后，过滤出的相关买家词全部是几百量级（great wall of china tours 210、china tour 260、china holidays 390、visa for china nz 390）。
结论：存量不是没有，但"买家词"需求在新西兰很小，不能靠"冲排名"一项撑起流量目标；地名词能带流量但转化存疑。工具给出的上限数字（3,517 / 5,547）混有 house of travel（NZ 旅行社品牌）、air china、NZ Warriors 球队词，作废，不引用。种子词是 4 月 AI 读官网生成、未经需求验证，其中 "beijing tours kiwi"、"authentic china experiences" 之类没有产出可见的买家词。
