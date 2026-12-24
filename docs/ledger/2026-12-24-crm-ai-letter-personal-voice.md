---
id: 2026-12-24-crm-ai-letter-personal-voice
title: AI 跟进信改成一个人写给一个人的写法：读整段往来，只接客人上次的话，不写价格、不放链接、只落名字；按客户开关，先给 CTS 用
status: decided
owner: agent
decided_on: 2026-12-24
source: session:47c2f6b4
verify_by: 2026-12-31
verify_how: 只读核 CTS 新写法的 AI 稿记录：①有稿子生成，落款只有名字、没有价格和链接；②抽 5 封对客人原话，没有编的事、没有写出未核实的电话内容；③数一数放行检查误拦了几句正常的话，多就放宽。还没打开或没人起草就写明，不算失败
---
PM 12-24 看过四封真实客人样稿后回「信可以」，同意改用中等模型，每封约 1 美分；每封仍由人放行，PM 另回「发」。
代码 src/lib/crm/email-compose/personal-letter.ts、src/lib/crm/ai-takeover/guest-record.ts；通话后的感谢信不变，没配开关的客户不变。
检查是按字面找的，通过不等于没问题，放行的人仍要读一遍。
