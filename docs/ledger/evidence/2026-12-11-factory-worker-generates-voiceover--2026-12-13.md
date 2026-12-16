# 证据 · 2026-12-11-factory-worker-generates-voiceover · 2026-12-13
fetched_at: 2026-12-13T21:37:22+1300（新西兰）
查了什么：配音稿工单 8c3d784a 的状态、分段回执、成片音轨自检、本机配音缓存
数字（带样本量、两边取数状态）：工单状态 published（过了审核页）；分段回执 narration.characters=281（工具 elevenlabs-voiceover，UTC 12-10 20:51）；成片自检有音轨、-22.4 LUFS；本机配音音频约 19.9 秒。同批先前一单失败原因是缺配音密钥，之后已解决。样本 1 单。没有亲耳听成片
来源/命令：Supabase 只读查 content_work_orders；存储 content-factory 桶里该单 segments.json 只读取 narration 字段；ffprobe / volumedetect 本机缓存
结论：成，出片程序自己生成了配音，回执带字数，工单走到审核并通过
