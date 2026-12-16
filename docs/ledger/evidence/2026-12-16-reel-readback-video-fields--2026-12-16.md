# 证据 · 2026-12-16-reel-readback-video-fields · 2026-12-16
fetched_at: 2026-12-16T22:12+13:00
查了什么：第一刀（4294，12-16 18:54 上线）之后，熊猫片的 4 小时读数读没读到
数字：social_post_measurement_receipts 里 factory-reel:ac236b77 4 小时窗口，目标 12-16 22:02，22:05 写，status unmeasurable、reason retries_exhausted、values 空；missing.__error 是「transient:graph_bad_request {"message":"(#100) Tried accessing nonexisting field (reactions)","type":"OAuthException","code":100,...}」，里面没有钥匙。12-13 那条片的 72 小时回执 18:05 由旧代码写，同样读不到、没有原文
来源/命令：只读 SQL（social_post_measurement_receipts、flywheel_actions、content_work_orders）；Meta 官方 Video 节点文档（v27.0）：计数边只有 likes、comments，reactions 只挂在 Comment、PagePost、Post 上
结论：败。①没读到数；②报错原文记下了、没有钥匙。根因只找对一半，第二刀见 2026-12-16-reel-readback-video-likes
