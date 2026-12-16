---
id: 2026-12-08-crm-auto-catalogue-switch-off-until-pm
title: CTS 三类客人自动发目录信的代码上线，开关默认关，等 PM 点头先演练再真发
status: decided
owner: agent
decided_on: 2026-12-08
source: pr:4144
verify_by: 2026-12-15
verify_how: 查三件事。一、4144 已合进主干，Inngest 后台能看到每小时跑一次的 crm-auto-catalogue。二、CTS 开关有没有被 PM 点头打开；没开就写「PM 未点头，开关关」，不算失败。三、若已开成演练模式，运行记录里每类各「会发」几位、被挡几位及原因，有数字；若已开成真发，转去核 2026-12-08-crm-fixed-letters-missed-and-never-called 那张卡。
---
PM 12-08 在 76 号窗口回「合 4144」。代码上线后开关（clients.leads_config.auto_catalogue）默认关，合并本身一封信都不发。
上线后要依次问 PM 三件事，每件单独问：①先开演练模式跑一轮，再开真发并设起算日；②积压的 325 位客人补不补发；③停不停本机每日名单任务 cts-catalogue-new-list-daily。开关打开当天建审核 agent，见 2026-12-08-crm-fixed-letters-missed-and-never-called。
审查机器人提的 P2 记为后续：半发重放碰上 7 天 2 封上限时「AI 跟进中」标记挂不上；回执「授权依据」只能填 human_click，看不出是系统发的。
