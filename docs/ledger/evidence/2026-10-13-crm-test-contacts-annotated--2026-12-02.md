# 证据 · 2026-10-13-crm-test-contacts-annotated · 2026-12-02
fetched_at: 2026-12-02T21:36:11+13:00
查了什么：生产库 contacts 表里 important_note 含「测试联系人」的记录，及其所属客户。
数字（带样本量、两边取数状态）：命中 2 条（id 5593e6ae…、37cd0b37…），important_note 都正好是「测试联系人（电话接入测试，非真实客人，请勿跟进）」，client_id 都是 CTS（c0000000-0000-0000-0000-000000000000）。取数正常、无报错。
来源/命令：Supabase REST 只读 GET /rest/v1/contacts?select=id,important_note&important_note=ilike.*测试联系人*，再按 id 读 client_id。
结论：成——两位 CTS 测试联系人身上的重要标记仍在，未被清掉；客人页显示的就是这个字段。热名单是否仍显示他们未查（卡上写明那是另一件事）。
