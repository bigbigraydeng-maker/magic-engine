# Unified media intake automation

Status: decided (local orchestration verified; live vision blocked)
Date: 2026-10-14
Writer: this Codex chat; scripts/media-library only.
Baseline: codex/media-library-storage, HEAD05d58bd8a0adfeb3a4f84f8dfe1226ba54f5b191. Existing untracked storage/pilot files preserved. No commit/push/deployment.

Implementation: existing CLI tag gate plus public-original acquisition request, Dropbox scanner, local job registry, OpenAI sampled-frame tagging and dedicated local Inngest event consumer. Facebook permissionless URLs stay reference-only. Basic tags recorded before AI. No automatic rights/location/production approval. API key is referenced from existing ME config, never copied into media library. Budget10calls/day, quota block and duplicate guard.

## 当场试跑

Local receiver8391, official Inngest Dev Server8288 and watch scan for the actual2026-10-13Shanghai batch. Four events processed to four dry_run_complete local receipts, zero provider calls, zero production writes; repeated scan pending0. Test processes stopped. Real provider attempt returnedHTTP429credit_balance_exhausted; status is tagging_blocked, no AI labels acquired. Never report dry-run as successful visual recognition.

Local checks: node --test scripts/media-library/*.test.mjs exit0,15passed0failed; node --check automation/acquire/CLI exit0. Record receipts in ~/Library/Application Support/Magic Engine/media-intake-inngest-smoke and media-intake-smoke. No unrelated build/e2e or production reads/writes.

Outstanding: existing OpenAI service balance/access must be restored; rerun one real recognition smoke, inspect actual tags; schedule acquisition sources, reconcile registry into main catalogue and private runtime; register/activate persistent Inngest worker only after full live verification. No persistent daemon or new recurring app automation created.

Reuse: existing SDKs, media intake schema and library directories; no new capability line, table, customer facts in shared logic or TikTok changes.

2026-10-14 continuation: 18 tests passed. LaunchAgent com.magiclab.media-intake-local verified running with no error output. Local travel inbox watcher registers and syncs main JSON index every30s, with no AI calls or Inngest dispatch. 26 existing jobs synchronized idempotently. New neutral64px fixture automatically appeared as reference_only, eligibility false (index2475 including fixture). OpenAI direct/gateway quota blocked; cloud/AI activation remains pending. No publishing, scheduling or runtime upload.

2026-10-14 four-hour collection: added verified public cdn.pixabay.com to trusted original-download hosts. Two actual CDN downloads, ffprobe and full decode passed; no redirect policy change. Source/author/license evidence preserved. No cloud writes or publishing.

Four-hour intake: existing Unsplash application key reused by reference for manual public photo discovery. Three downloads tracked through documented download_location; original dimensions JPEG q100, existing ixid preserved. Source credit and hotlink URLs retained. acquire.mjs accepts extensionless images.unsplash.com only when fm=jpg; no extra hosts or redirects allowed. Three real JPEG decodes and visual reviews passed. No website embedding or publication.
