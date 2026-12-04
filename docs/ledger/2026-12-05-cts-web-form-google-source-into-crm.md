---
id: 2026-12-05-cts-web-form-google-source-into-crm
title: 官网表单进 CRM 时记下谷歌点击编号和进站页，谷歌广告带来的客人在 CRM 里标成谷歌来源
status: decided
owner: agent
decided_on: 2026-12-05
source: session:ff67b7b1
verify_by: 2026-12-09
verify_how: 改动上线后，查老版库 contact_touchpoints 里 channel=web_form、上线后新进的触点。每条都应带 metadata.form_first_landing_path；从谷歌广告进来的那几条带 metadata.gclid，并且 attr_platform=google。上线后有新表单、但一条都没带进站页，就算不成，先看官网通知邮件的正文格式是不是变了
---
PM 12-05 回「修」。查明的情况：官网发出的通知邮件里，本来就写了进站页、来路和谷歌点击编号（团页表单单独一行，首屏表单写在留言末尾），是 ME 读邮件时没存下来。所以 CRM 里分不出哪个客人是谷歌广告带来的。
这次只改 ME 读邮件、写 CRM 的那一段，官网不动。
