---
id: 2026-10-18-cts-youtube-cross-channel-alignment
title: Require sourced website, SEO, campaign and social alignment for CTS YouTube topics
status: expired
owner: agent
decided_on: 2026-10-18
source: session:01a134ba
verify_by: 2026-10-30
verify_how: Confirm one CTS topic card in staging reads the official website, records distinct Google and YouTube evidence, links current campaign and social sources, and blocks unknown or stale evidence before production.
last_checked: 2026-12-11
check_note: 过期两周以上没核，PM 12-11 同意标过期不追（不等于验过）
---
The implementation records topic evidence and blocks confirm, schedule and private staging when evidence is missing. Google website-search evidence is read from stored GSC query-page data for the exact configured keyword and official landing page; missing data remains uncollected.
Database application, deployment and production-data validation require separate verification.
Public publication remains a separate user-authorized gate.
