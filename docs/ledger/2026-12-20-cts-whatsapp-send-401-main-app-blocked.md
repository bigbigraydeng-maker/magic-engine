---
id: 2026-12-20-cts-whatsapp-send-401-main-app-blocked
title: CTS WhatsApp 自动回复 401：主应用加不了 WhatsApp，停在卡点 1，等大瑞回「止血」走备选方案
status: done
owner: pm
decided_on: 2026-12-20
source: session:b1e86574
verify_by: 2026-12-23
verify_how: 大瑞回「止血」或「先别动」；止血做完后看下一条真实客人来信的自动回复发信记录是否为 sent
done_on: 2026-12-20
done_ref: doc:scripts/register-whatsapp-number.ts
last_checked: 2026-12-23
check_note: 12-23 读库：CTS 那行钥匙记录仍在；发信记录表 12-20 12:00 后只有邮件 175 条（全 sent），查不到 WhatsApp 自动回复发信记录，无法确认 sent，仍待 PM 或窗口看下一条真实来信
---
只读核实：Meta 官方开发者工具查 Magic Engine 主应用，已配置和可添加的功能都是空，加不了 WhatsApp；同法查 Magic Engine Messaging、TradePlus Messaging 都能看到 WhatsApp。
没写库、没改 Render、没改 Meta 后台；收信不受影响，发信仍 401。
备选：在 CTStours 业务后台给 Magic Engine Messaging 生成永不过期系统用户钥匙（PM 本人复制），只读校验后写库（写库前再问一次，不设 WA_APP_SECRET）。
2026-12-20 已做：大瑞回「止血」「写」。在 CTStours 后台给 Magic Engine Messaging 生成永不过期系统用户钥匙（本机只读校验通过），在 Render crazycontent 命令窗口跑写入脚本（未设 WA_APP_SECRET），库里 CTS 一行 active；New Asian 与 whatsapp_app_credentials 未变。待验：下一条真实客人来信后自动回复为 sent。回滚：把该行 status 改为 revoked。
