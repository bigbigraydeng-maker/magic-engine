# ReelsMate 候补名单页上线证据（2026-12-01）

- 代码：magic-engine-dev/reelsmate-site 主线 2457579（PR 1）和随后的 PR 2（补 Meta 启动代码 window._fbq）；俊东先把线上两版推回主线（2a0c844）再合并，线上版本号与主线一致后才部署；本地测试 22 通过 0 失败
- 线上核对：/zh/waitlist/、首页、/login、/signup、/radar、/chat、/app、/expo/ 都返回 200；首页表单仍是邮箱、电话都必填
- 测试登记：NZ 11:35 在线上页面提交 1 条（称呼 TEST），页面显示「登记好了」，hello@ 收到通知，含联系方式、登记页面、来源
- Meta（数据集 Magic Engine Pixel）：NZ 12:17 查到 reelsmate.co.nz，SubmitApplication 浏览器 1 条、服务器 1 条，比提交晚约 30–40 分钟；数据集没开自动匹配；两条会不会合并成一次没有证明
- 没做：真机逐个机型测试
