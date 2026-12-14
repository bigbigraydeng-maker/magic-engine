# 证据 · 2026-10-10-remotion-footage-scrim · 2026-11-29
fetched_at: 2026-11-29T21:36:11+1300
查了什么：footageScrim 0.35 出的上海第三版成片，下 1/3 屏平均亮度是否明显高于不写该参数的第二版。
数字：第二版成片（工单 cda1d205）取 66 帧，下 1/3 屏平均 22.9；第三版成片（工单 fa4fdd89）取 30 帧，平均 63.4（0–255 灰度）。第三版工单参数里 footageScrim=0.35。两个本地成片文件都读取成功。
来源/命令：本机 Dropbox CTS reels 目录两个 mp4；ffmpeg fps=2，裁 1080x640（y 起 1280），转灰度后逐像素求平均。参数见 docs/clients/cts/2026-10-10-shanghai-reel-v5-orders/E5-15s-price-hook.order.json。
结论：成（按卡上判据）。注意第三版同时换了素材、调轻遮罩并提亮暗部，亮度提升不能全部算在这一个参数上。包内 schema 测试今晚 281 条过 279 条，2 条 render.mjs 退出码用例未过；工作副本没装这个包的依赖，归因未确认。
