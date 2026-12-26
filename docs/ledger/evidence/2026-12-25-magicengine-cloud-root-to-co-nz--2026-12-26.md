# 证据 · 2026-12-25-magicengine-cloud-root-to-co-nz · 2026-12-26
fetched_at: 2026-12-26T21:33+13:00
查了什么：curl -sI 四个地址
数字：
- https://magicengine.cloud/ → 301，location https://magicengine.co.nz/
- https://www.magicengine.cloud/ → 301，location https://magicengine.cloud/（再一跳到 co.nz，链路通）
- https://magicengine.cloud/login → 200，不跳
- https://app.magicengine.com.au/ → 200，页面标题 AI Growth Engine for Auckland Local Businesses（应用落地页，不跳）
结论：成，三条都对
