# 证据 · 2026-10-13-cts-paid-orders-first-backfill · 2026-12-02
fetched_at: 2026-12-02T21:36:11+13:00
查了什么：生产库 crm_bookings（CTS）按出发日计数，及 2026-11-03 那 8 单在 crm_booking_milestones 的定金/尾款状态。
数字（带样本量、两边取数状态）：
- 2026-11-03：有效 8 单（另有 1 单已取消）；这 8 单定金 paid 8、尾款 paid 7 / unpaid 1。其中 4 条尾款 paid_on=2026-10-13（就是当时补录的 4 条），另 3 条是员工后来在 10-19、10-29、10-31 标的已付（paid_source=staff）。
- 2026-10-15：当时补录 2 单（created_at 2026-10-12T20:30:59Z），现 1 单有效、1 单已取消（卡上原本就写了含已取消单）。
- 2027-03-11 有效 10 单、2027-03-18 有效 3 单：比卡上的 2/1 多，是后来 60 号带来源标签导入和员工补录的，卡上已说明会有。
取数正常、无报错。
来源/命令：Supabase REST 只读 GET /rest/v1/crm_bookings?client_id=eq.<CTS>&departure_depart_on=in.(…) 与 /rest/v1/crm_booking_milestones?booking_id=in.(…)。
结论：成——首批补录的订单都在库里，付款进度对得上；尾款已付从 4 涨到 7 且来源是员工操作，说明 CTS 员工在用这块并核对过付款状态。
