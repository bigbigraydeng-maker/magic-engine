---
id: 2026-12-05-cts-web-form-google-source-into-crm
title: 官网表单进 CRM 时记下谷歌点击编号和进站页（谷歌带来的标成谷歌来源），并补上只留电话的客人和活动页 / 定制游两种表单
status: decided
owner: agent
decided_on: 2026-12-05
source: session:ff67b7b1
verify_by: 2026-12-09
verify_how: 改动上线后，查老版库 contact_touchpoints 里 channel=web_form、上线后新进的触点。每条都应带 metadata.form_first_landing_path；从谷歌广告进来的那几条带 metadata.gclid，并且 attr_platform=google。上线后有新表单、但一条都没带进站页，就算不成，先看官网通知邮件的正文格式是不是变了。另查两件：①邮箱里上线后有「只留电话」的表单通知（正文 Email 一栏是「—」）时，CRM 里要有对应的按电话建的客人和一条 web_form 触点；②主题是「Campaign enquiry:」或「Tailor-made enquiry —」的通知，CRM 里也要有对应触点。邮箱里有这类信、CRM 里却没有，就算不成，先看同步回执 formEnquiries.failedReasons 写的是什么原因
---
PM 12-05 回「修」。查明的情况：官网发出的通知邮件里，本来就写了进站页、来路和谷歌点击编号（团页表单单独一行，首屏表单写在留言末尾），是 ME 读邮件时没存下来。所以 CRM 里分不出哪个客人是谷歌广告带来的。
这次只改 ME 读邮件、写 CRM 的那一段，官网不动。

12-05 第二次「修」：查的时候又发现两个漏口，一起补上。
一是落地页首屏表单允许只留电话，这种客人以前整条丢掉、CRM 里没有；现在按电话建人，挂一条官网表单记录。
二是官网的活动页表单（主题 Campaign enquiry）和定制游表单（主题 Tailor-made enquiry）以前 ME 根本不认，现在也认了。
