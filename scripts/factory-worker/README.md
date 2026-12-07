# Content Factory 本地 worker(P21.J M2)

单机 Mac 产线。领 ME 的 queued 工单 → 生成/取库存 clip → `make_promo.py` 装配 9:16 + brandkit → 上传成片 → 标 `in_review`,直接进 ME 驾驶舱 `/dashboard/factory` 审片队列。

> 2026-07-23 起交付直接转 `in_review`。此前是转 `rendered`,再由 `factory-review-sweeper` cron 推 Airtable 审核卡时改 `in_review`;Airtable 已退役、该 cron 已停调度,`rendered` 成了死胡同(成片永远进不了审片队列),故去掉中间这一站。

## 依赖

- Node 22.18+(用内置 fetch;Remotion 分支要直接 import `.ts` 校验文件,旧流程自己只需 18+)
- Python3 + ffmpeg + ffprobe + tesseract + piper(装配走 `~/Documents/CTS_BrandKit/make_promo.py`,已有)
- Tesseract 用于封面占位字检测;未安装或不可运行时，该审核项保持 `NOT_MEASURED` 并阻止自动通过。可用 `FACTORY_TESSERACT_PATH` 指定可执行文件。
- `CTS_BrandKit/assets`(logo/music/watermark/voice,已有)

## 配置

```bash
cp scripts/factory-worker/.env.example scripts/factory-worker/.env
# 编辑 .env:填 FACTORY_WORKER_TOKEN(= Render 上同名值)
# 可选填 FACTORY_WORKER_TARGET_CLIENT_ID 来限定单客户;不填沿用现有全白名单行为
# 生成路径再填 MUAPI_API_KEY;文案可选 OPENAI_API_KEY
```

`.env` 已 gitignore,只留本地,绝不进 Render/仓库。

## Inngest Cloud dry-run pilot (#1280)

This pilot is isolated from the production factory worker. It never imports `worker.mjs`,
calls a provider, reads or writes Supabase, uploads media, or invokes review/publish APIs.

```bash
npm ci --prefix scripts/factory-worker --legacy-peer-deps --ignore-scripts
INNGEST_PILOT_CRASH_AFTER_EFFECT=1 node scripts/factory-worker/inngest-pilot.mjs connect
node scripts/factory-worker/inngest-pilot.mjs start
node scripts/factory-worker/inngest-pilot.mjs connect
node scripts/factory-worker/inngest-pilot.mjs duplicate
node scripts/factory-worker/inngest-pilot.mjs review pass
```

The pilot uses an outbound Connect worker with concurrency 1. It sends opaque IDs only,
stores atomic receipts in `~/Library/Application Support/Magic Engine/inngest-pilot/`,
and permits only one start, one duplicate probe, and one review. It does not modify the
existing LaunchAgent.

For the crash/restart acceptance run, start Connect with the crash flag, send `start`,
and wait for that worker process to terminate immediately after the local effect receipt.
Restart Connect **without** the crash flag, then send the duplicate probe and review.
Connect remains active until interrupted with `Ctrl-C`; keep exactly one Connect process.

Acceptance requires both the local receipts and Inngest Dashboard to show one admitted
run, `effect_count=1`, `provider_calls=0`, `production_writes=0`, and a final
`dry_run_complete` pass verdict. Never delete or reset pilot state to repeat a run; a new
run requires a new approved task/version and state directory.

## Inngest CTS production relay

The production relay is deliberately narrower than the factory worker: one configured
client, one registered recipe, one candidate, provider cost at or below the configured
cap, and `no_publish=true`. It uses Inngest Connect with concurrency 1, checkpoints the
code gate and generation separately, then waits up to seven days for Ray's correlated
pass/fail event without holding local compute.

```bash
npm run test:cts --prefix scripts/factory-worker
npm run inngest:cts --prefix scripts/factory-worker -- connect
npm run inngest:cts --prefix scripts/factory-worker -- start
npm run inngest:cts --prefix scripts/factory-worker -- review pass
```

The worker additionally verifies the claimed order has the exact configured client,
recipe id/version, and budget before any provider call. If
`single_image_i2v_multicut_9s` is not registered in the checked-out code, `start` ends as
`blocked_code_gate`; it never falls back to the old 12-second or legacy renderer. A
correct recipe order must already be queued by the existing factory scheduler. Local
receipts live in `~/Library/Application Support/Magic Engine/inngest-cts-workflow/`.
`FACTORY_WORKER_TOKEN` is required only when the code gate passes and generation starts;
the relay can therefore report a missing/unregistered recipe without production access.

## Remotion 引擎分支(R2a)

工单 `brief.engine === 'remotion'` 时走 `remotion-branch.mjs`：工单自带 `brief.remotion = { template: 'list', props }`，出片机校验 → 暂存素材 → 调 `engines/remotion/render.mjs` 渲染（每 60 秒心跳）→ 上传三件套 → `complete`。成本记 0，只存草稿。

- 先决：`engines/remotion` 里跑过 `npm ci` 且浏览器可用；`.env` 里 `FACTORY_REMOTION_CLIENT_IDS` 列出允许的客户（默认空 = 全部拒绝）。
- 素材：logo 只取该客户品牌包的 `assets/watermark.png`；镜头/音乐放 `<STUDIO_ROOT>/<该客户 studio 文件夹>/remotion-assets/`，`props` 里写相对文件名。
- 不认识的 `engine`、带 `creative_recipe`、打回重开的单一律拒收，不会落进旧流程。
- 片头整屏开场卡（可选，任何模板都能用）：`brief.remotion.opener = { "image": "cards/xxx.png", "seconds": 1.5, "lines": ["图上第一行", "图上第二行", ...] }`。
  - `image` 是 1080×1920 的 png/jpg，放在该客户的 `remotion-assets/`；`seconds` 0.5–4；`lines` 按阅读顺序逐行写出图上的全部文字（含 logo 里的字和条件小字）。
  - `lines` 进红线复扫文字和字幕。出片前用 macOS 自带文字识别核对：图上有、`lines` 里没写的字，或写了但图上认不出的字，一律拒单。需要出片机装有 `swift`（Xcode 命令行工具）。
  - 数字（含小数点、千分位、连字符）必须和图上逐个一致；高度不足约 15 像素的字不算数。素材双签审核把 `lines` 当作没写出处的说法，不能自动放行。
  - 成片时长 = 开场卡 + 模板时长；只出 9:16。
  - 配乐：`musicStartSec` ≥ 开场卡秒数时，开场卡用它前面那段，模板部分听到的和不带卡时一样；否则 list / montage（卡点模板）开场卡静音，其余模板从卡开始播。
- 批准前要过的自动检查：成片必须有音轨，且工单 `brief.copy.endcard` 要有 cta 和 url（见 `docs/audits/2026-10-05-remotion-r2a-worker-branch.md`）。

## 运行

```bash
node scripts/factory-worker/worker.mjs          # 领一单跑完退出(调试用)
node scripts/factory-worker/worker.mjs --loop   # 常驻轮询(生产)
```

常驻可挂 `launchd` / `pm2`,Mac 合盖睡眠 → 心跳超时 → ME `factory-worker-sweeper` 10 分钟后收回工单回 queued(不消耗 attempt),醒来重领。

## 流程与护栏

1. **claim**:`factory_claim_work_order` RPC(FOR UPDATE SKIP LOCKED)。配置 `FACTORY_WORKER_TARGET_CLIENT_ID` 时只领该客户的最老 queued，且服务端先校验它属于既有白名单；不配置时保留原有全白名单领取行为。返回 brief + 库存 clip 签名下载 URL + 成片/生成 clip 签名上传 URL。
2. **clip 就绪**:每段优先用 `clip_ids` 库存实拍;缺则按 `clip_generation_plan` 调 muapi Kling I2V 生成。**预扣硬数本地强制 check**:已生成数 ≥ `max_new_clips` 立即 fail(不可重试)。
3. **文案**:OpenAI 溯源 `angle`+`rationale` 写短文案;无 key 走模板 fallback(不编价格数字)。
4. **装配**:`make_promo.py` 出 1080×1920、brandkit watermark + endcard + 音乐 + 转场。
5. **上传+complete**:三件套(final.mp4 / segments.json / captions.srt)+ 生成 clip 传签名 URL;`complete` 服务端复扫红线 + 校验路径前缀 + 预算硬顶,过 → `in_review`。
6. **心跳**:关键步骤前后发 heartbeat(cost_so_far),超预算返回 `abort`。

## 失败语义

- 可重试(网络/muapi 超时):`fail(retryable=true)` → 回 queued,attempt+1,满 `max_attempts` 进 dead_letter。
- 不可重试(预扣硬顶/无上传通道/缺素材):`fail(retryable=false)` → 直接 dead_letter。
- dead_letter 在 ME 后台 `/dashboard/factory` 一键「复活回队列」(attempt 归零)。

## 待实测(接 muapi 真 key 时验证,见 spec muapi spike)

- Kling 2.1 I2V 确切 slug + body 字段名(`image_url` vs `image`)
- 失败任务是否自动退 credits
- `cdn.muapi.ai` 输出 URL 保留期(worker 已即时转存 bucket,不依赖)
