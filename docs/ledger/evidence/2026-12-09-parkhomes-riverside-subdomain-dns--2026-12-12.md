# 证据 · 2026-12-09-parkhomes-riverside-subdomain-dns · 2026-12-12
fetched_at: 2026-12-12T21:50+13:00
查了什么：riverside 子域名能不能打开、有没有锁、官网是否仍正常、域名记录还在不在
数字：curl https://riverside.parkhomes.nz（不加跳过证书参数）→ HTTP/2 200，页面标题「Riverside Neighbours · Rosehill」；curl https://parkhomes.nz → 200；dig CNAME riverside.parkhomes.nz → custom-domains.chatgpt.site.；dig TXT 有返回
来源/命令：curl -sI / dig +short（本机）
结论：成。子域名能开且证书有效，官网仍 200，记录都在
