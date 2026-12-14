---
id: 2026-12-11-system-mail-touch-marked-automated
title: 系统自动发的信不再被记成「员工联系过客人」
status: decided
owner: agent
decided_on: 2026-12-11
source: session:6c422c4f
verify_by: 2026-12-16
verify_how: 上线后查发信回执里操作人是系统身份（system 开头）且发送成功的信，对应的联系记录（来源 microsoft_mail、同一封信的编号）全部带 automated=true 才算成；上线后至少要有 1 封系统信才能判，0 封写「判不了」。上线前的旧记录不算在内。
---

自动目录信走 Outlook 发信通道，写联系记录时没带发件身份，一律记成「不是自动的」，于是「有没有员工跟过」各处读数都把它算成员工动作。
修在写入处：`src/lib/microsoft/mail-send.ts` 的 `writeTouchpoint` 按发件身份判（不含 @ 的是机器），读取方和 `automated-touch.ts` 都没动。
存量：上线前已写错的旧记录要补标，属于改生产数据，等 PM 本人点头，另行处理，不在这张卡里。
搬到新版要带走：发信写联系记录时必须把「谁发的」一起传下去，机器身份的记录标成自动。
