---
id: 2026-12-25-magicengine-cloud-root-to-co-nz
title: magicengine.cloud 首页改跳转到官方主站 magicengine.co.nz（Grok 创业计划审核用）
status: verified
owner: agent
decided_on: 2026-12-25
source: pr:4393
verify_by: 2026-12-26
verify_how: 部署后对 https://magicengine.cloud/ 发 HEAD 或 GET，应 301 到 https://magicengine.co.nz/；同域 /login 仍 200、不跳到 co.nz；https://app.magicengine.com.au/ 首页仍是应用落地页、不 301。三条全对翻 verified，任一条不对翻 failed 并查 middleware。
done_on: 2026-12-25
done_ref: pr:4393
last_checked: 2026-12-26
check_note: 四个地址实测：根路径301到co.nz，/login 200，app域名首页200不跳
verified_ref: doc:docs/ledger/evidence/2026-12-25-magicengine-cloud-root-to-co-nz--2026-12-26.md
---
Grok for Startups 申请表填的是 magicengine.cloud；审核员点进去不应看到奥克兰商家落地页。仅根路径 `/` 在 magicengine.cloud 与 www 两个主机名上永久重定向；其余路径及其他域名不动。