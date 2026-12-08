# 入库标签必经闸

Status: verified (local only)
Date: 2026-10-14
Scope: existing scripts/media-library intake; no database/schema/Inngest changes.

User requires immediate labels at intake. manage.mjs import now validates observed subject, shot type, action, season, people presence, channels and evidence before storage upload. Unknown is explicit; template subject placeholders fail. New records persist tags/channels and tagged_pending_review, with automatic selection false. No rights/location approval inferred.

Local-only validate-tags.mjs checks existing collection sidecars without credentials or network. Two real Dropbox batches backfilled:16 records (12 stock videos,3 images,1 I2V). Original sidecars preserved as before-tagging backups. Template and existing intake guide updated.

Validation: node --test scripts/media-library/storage.test.mjs scripts/media-library/tagging.test.mjs:11 passed,0 failed. Both real collection-record.json preflights passed; node --check manage.mjs passed. No live import, runtime backfill, push/deployment or publication. Existing untracked pilot files retained.

Limitation: raw Dropbox copying bypasses CLI; no file watcher or automatic visual analysis exists. Inngest intentionally not added as a monitor without an actual event producer. Next: wire existing acquisition entry to preflight and assess background enrichment with real source events. Unknown labels stay pending.

Reuse: shared CLI validation contains no CTS/geography facts; CTS content observations stay in Dropbox sidecars. No new capability line.
