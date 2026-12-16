# 证据 · 2026-12-07-cts-youtube-follows-week-card-first-hour · 2026-12-15
fetched_at: 2026-12-15T10:00:00+13:00
查了什么：12-14 18:00 那条片（工单 29154c26）脸书发出去没有，YouTube 跟着发没有。只读老版 ME 库（项目 glbdnayojixmexgofbsd），加两处未登录的公开页。
①周卡点头：有。到点授权上带 youtube_follows.week_card_run_id，授权时间 2026-12-10 18:06 新西兰。
②脸书：发出去了。18:02 转公开时 Meta 回了 500，但那条其实已经公开；未登录打开写着 Public，评论数 1。
③YouTube：没有跟着发。youtube_publish_receipts 里这条片只有 12-08 的私享上传（staged），没有 stage=public_step 的行，一行都没有。未登录查那条 YouTube 视频回 403（对照的公开视频回 200），仍是私享。
④12-15 07:25 的运行记录：youtube.hour_runs 是空的，跟回执一致，没有误报「跟着公开了」。
为什么没跟：脸书报错时系统把这次记成失败，只有「真公开了」才通知 YouTube；23:02 那轮只是补记录（reason=synced），按设计不通知 YouTube。不是被检查拦下，是通知根本没发出去。
已经改了的：报错后先回读，已公开就按已公开收尾并照常通知 YouTube（pr:4255，线上 12-15 03:52 那一版已带上）。真报错还没再遇到过。
结论：不成。按判据②「脸书发出去了却一行 week_card 回执都没有」翻 failed。下一次机会另开卡：2026-12-15-cts-youtube-follow-next-try-1224。
