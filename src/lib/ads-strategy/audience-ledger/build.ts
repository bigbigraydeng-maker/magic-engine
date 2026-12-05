/**
 * 找人台账 · 组装（图纸 §2）。纯函数：只读输入，不写平台，不取当前时间。
 * 规则对事实跑——种类按类型和用法定，不按名字猜。
 */

import type {
  AdsetInput,
  AudienceDetailInput,
  AudienceLedger,
  AudienceSnapshotInput,
  LedgerAdset,
  LedgerAdsetRef,
  LedgerAudience,
  LedgerAudienceKind,
  LedgerBuildInput,
  RegistryInput,
} from './types'
import {
  AUDIENCE_DELIVERABLE_CODE,
  AUDIENCE_SIZE_UNREADABLE_AT_OR_BELOW,
  LOOKALIKE_SUBTYPE,
  UPLOADED_LIST_SUBTYPES,
} from './thresholds'

const DAY_MS = 86_400_000

const GOAL_LABELS: Readonly<Record<string, string>> = {
  LEAD_GENERATION: '表单数量最多',
  QUALITY_LEAD: '合格线索最多',
  CONVERSATIONS: '私信数量最多',
  THRUPLAY: '播放量最多',
  TWO_SECOND_CONTINUOUS_VIDEO_VIEWS: '播放量最多',
  POST_ENGAGEMENT: '互动最多',
  LINK_CLICKS: '点击最多',
  LANDING_PAGE_VIEWS: '落地页浏览最多',
  OFFSITE_CONVERSIONS: '网站转化最多',
  REACH: '覆盖人数最多',
  IMPRESSIONS: '展示次数最多',
  VALUE: '转化价值最多',
}

const KIND_ORDER: Readonly<Record<LedgerAudienceKind, number>> = {
  lookalike: 0,
  customer_list: 1,
  exclusion: 2,
  pool: 3,
}

export function findGoalLabel(goal: string | null): string {
  if (goal === null) return '读不到'
  const hit = GOAL_LABELS[goal]
  return hit ?? `其他（${goal}）`
}

function isInUse(a: AdsetInput): boolean {
  return a.spend30d > 0 || a.effectiveStatus === 'ACTIVE'
}

function toLedgerAdset(a: AdsetInput): LedgerAdset {
  return {
    id: a.id,
    name: a.name,
    adAccountId: a.adAccountId,
    spend30d: a.spend30d,
    lastSpendDay: a.lastSpendDay,
    active: a.effectiveStatus === 'ACTIVE',
    optimizationGoal: a.optimizationGoal,
    findGoal: findGoalLabel(a.optimizationGoal),
    destinationType: a.destinationType,
    includedAudienceIds: a.includedAudienceIds,
    excludedAudienceIds: a.excludedAudienceIds,
    advantageAudience: a.advantageAudience,
  }
}

function sortAdsets(adsets: LedgerAdset[]): LedgerAdset[] {
  return [...adsets].sort((x, y) => {
    if (y.spend30d !== x.spend30d) return y.spend30d - x.spend30d
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0
  })
}

function daysSince(iso: string | null, nowMs: number): number | null {
  if (iso === null) return null
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  return Math.floor((nowMs - ms) / DAY_MS)
}

function unreadableSize(n: number | null): number | null {
  if (n === null) return null
  if (n <= AUDIENCE_SIZE_UNREADABLE_AT_OR_BELOW) return null
  return n
}

function deliverableOf(detail: AudienceDetailInput | undefined): boolean | null {
  if (!detail || detail.deliveryCode === null) return null
  return detail.deliveryCode === AUDIENCE_DELIVERABLE_CODE
}

function classifyKind(
  id: string,
  subtype: string | null,
  registry: RegistryInput | undefined,
  seedSet: ReadonlySet<string>,
  usedAnywhere: ReadonlySet<string>,
  excludedAnywhere: ReadonlySet<string>,
): LedgerAudienceKind {
  if (subtype === LOOKALIKE_SUBTYPE) return 'lookalike'
  if (registry && registry.isExclusion) return 'exclusion'
  if (subtype !== null && UPLOADED_LIST_SUBTYPES.includes(subtype)) {
    if (seedSet.has(id) || usedAnywhere.has(id)) return 'customer_list'
    if (excludedAnywhere.has(id)) return 'exclusion'
    return 'customer_list'
  }
  return 'pool'
}

interface AudienceRow {
  id: string
  name: string | null
  adAccountId: string
  subtype: string | null
  countLower: number | null
  createdAt: string | null
  retentionDays: number | null
}

function snapshotToRow(s: AudienceSnapshotInput): AudienceRow {
  return {
    id: s.id,
    name: s.name,
    adAccountId: s.adAccountId,
    subtype: s.subtype,
    countLower: s.countLower,
    createdAt: s.createdAt,
    retentionDays: s.retentionDays,
  }
}

function detailToRow(d: AudienceDetailInput, adAccountId: string): AudienceRow {
  return {
    id: d.id,
    name: d.name,
    adAccountId,
    subtype: d.subtype,
    countLower: d.countLower,
    createdAt: d.createdAt,
    retentionDays: d.retentionDays,
  }
}

function collectRows(input: LedgerBuildInput): AudienceRow[] {
  const rows: AudienceRow[] = []
  const seen = new Set<string>()
  for (const s of input.audiences) {
    if (seen.has(s.id)) continue
    seen.add(s.id)
    rows.push(snapshotToRow(s))
  }
  if (input.details) {
    const accounts = new Set(input.accounts)
    // 在用的组引用了别的账户共享过来的名单：读到了就进台账（它的账户列写那个账户），不能当成「读不到」
    const referenced = new Set<string>()
    for (const a of input.adsets.filter(isInUse)) for (const id of [...a.includedAudienceIds, ...a.excludedAudienceIds]) referenced.add(id)
    for (const d of input.details) {
      if (seen.has(d.id)) continue
      if (d.adAccountId === null) continue
      if (!accounts.has(d.adAccountId) && !referenced.has(d.id)) continue
      seen.add(d.id)
      rows.push(detailToRow(d, d.adAccountId))
    }
  }
  return rows
}

function collectIds(adsets: AdsetInput[], pick: (a: AdsetInput) => string[]): Set<string> {
  const out = new Set<string>()
  for (const a of adsets) for (const id of pick(a)) out.add(id)
  return out
}

function collectSeeds(details: AudienceDetailInput[] | null): Set<string> {
  const out = new Set<string>()
  if (!details) return out
  for (const d of details) {
    if (d.subtype !== LOOKALIKE_SUBTYPE) continue
    if (!d.seedAudienceIds) continue
    for (const id of d.seedAudienceIds) out.add(id)
  }
  return out
}

function refsFor(
  id: string,
  adsets: LedgerAdset[],
  pick: (a: LedgerAdset) => string[],
): LedgerAdsetRef[] {
  const out: LedgerAdsetRef[] = []
  for (const a of adsets) {
    if (pick(a).includes(id)) out.push({ id: a.id, name: a.name })
  }
  return out
}

interface BuildContext {
  nowMs: number
  detailsById: ReadonlyMap<string, AudienceDetailInput>
  registryById: ReadonlyMap<string, RegistryInput>
  seedSet: ReadonlySet<string>
  usedAnywhere: ReadonlySet<string>
  excludedAnywhere: ReadonlySet<string>
  inUseAdsets: LedgerAdset[]
}

function buildAudience(row: AudienceRow, ctx: BuildContext): LedgerAudience {
  const detail = ctx.detailsById.get(row.id)
  const registry = ctx.registryById.get(row.id)
  const deliverable = deliverableOf(detail)
  const updatedAt = detail?.updatedAt ?? null
  const seedIds =
    row.subtype === LOOKALIKE_SUBTYPE ? (detail ? detail.seedAudienceIds : null) : []
  const retention = row.retentionDays
  return {
    id: row.id,
    name: row.name,
    adAccountId: row.adAccountId,
    kind: classifyKind(
      row.id,
      row.subtype,
      registry,
      ctx.seedSet,
      ctx.usedAnywhere,
      ctx.excludedAnywhere,
    ),
    subtype: row.subtype,
    size: unreadableSize(detail?.countLower ?? row.countLower),
    deliverable,
    deliveryNote: deliverable === false ? (detail?.deliveryDescription ?? null) : null,
    ageDays: daysSince(row.createdAt, ctx.nowMs),
    retentionDays: retention !== null && retention > 0 ? retention : null,
    updatedAt,
    updatedDaysAgo: daysSince(updatedAt, ctx.nowMs),
    seedIds,
    includedBy: refsFor(row.id, ctx.inUseAdsets, a => a.includedAudienceIds),
    excludedBy: refsFor(row.id, ctx.inUseAdsets, a => a.excludedAudienceIds),
    registered: registry !== undefined,
    registryStage: registry?.ladderStage ?? null,
    registryExclusion: registry?.isExclusion ?? false,
    ownerUnverified: false,
  }
}

/**
 * 混着别家组的账户里，名单要有证据才算客户的：客户自己的组（切过以后的）包含 / 排除过、ME 登记过，
 * 或者是相似人群、种子是这样的名单。没有证据的标 ownerUnverified。不按名字猜。
 */
function markOwnership(audiences: LedgerAudience[], mixedAccounts: readonly string[], ctx: BuildContext): LedgerAudience[] {
  const mixed = new Set(mixedAccounts)
  if (mixed.size === 0) return audiences
  const proven = new Set<string>()
  for (const a of audiences) {
    if (!mixed.has(a.adAccountId) || a.registered || ctx.usedAnywhere.has(a.id) || ctx.excludedAnywhere.has(a.id)) proven.add(a.id)
  }
  for (const a of audiences) {
    if (a.kind === 'lookalike' && (a.seedIds ?? []).some(s => proven.has(s))) proven.add(a.id)
  }
  return audiences.map(a => (proven.has(a.id) ? a : { ...a, ownerUnverified: true }))
}

function sortAudiences(rows: LedgerAudience[], accounts: string[]): LedgerAudience[] {
  const accountIndex = new Map<string, number>()
  accounts.forEach((a, i) => accountIndex.set(a, i))
  const idx = (id: string): number => accountIndex.get(id) ?? Number.MAX_SAFE_INTEGER
  return [...rows].sort((x, y) => {
    const ax = idx(x.adAccountId)
    const ay = idx(y.adAccountId)
    if (ax !== ay) return ax - ay
    const kx = KIND_ORDER[x.kind]
    const ky = KIND_ORDER[y.kind]
    if (kx !== ky) return kx - ky
    if (x.name !== y.name) {
      if (x.name === null) return 1
      if (y.name === null) return -1
      return x.name < y.name ? -1 : 1
    }
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0
  })
}

function buildCaveats(
  input: LedgerBuildInput,
  detailsStatus: 'ok' | 'not_fetched',
  inUseAdsets: LedgerAdset[],
  audienceIds: ReadonlySet<string>,
): string[] {
  const caveats: string[] = [
    'Facebook 的名单列表会漏掉一部分相似人群（多是不能投的），这张表可能没列全。',
  ]
  if (detailsStatus === 'not_fetched') {
    caveats.push('这次没补查名单细节，状态、种子、最近更新这几列写「读不到」。')
  }
  const referenced = new Set<string>()
  for (const a of inUseAdsets) {
    for (const id of a.includedAudienceIds) referenced.add(id)
    for (const id of a.excludedAudienceIds) referenced.add(id)
  }
  const missing: string[] = []
  for (const id of referenced) if (!audienceIds.has(id)) missing.push(id)
  if (missing.length > 0) {
    missing.sort()
    caveats.push(`有 ${missing.length} 份正在被广告组用的名单读不到：${missing.join('、')}`)
  }
  if (input.snapshotCapturedAt === null) {
    caveats.push('读不到快照抓取时间。')
  }
  caveats.push(...(input.notes ?? []))
  return caveats
}

export function buildLedger(input: LedgerBuildInput): AudienceLedger {
  const inUseAdsets = sortAdsets(input.adsets.filter(isInUse).map(toLedgerAdset))
  const spendingAccounts = Array.from(
    new Set(input.adsets.filter(a => a.spend30d > 0).map(a => a.adAccountId)),
  ).sort()

  const detailsById = new Map<string, AudienceDetailInput>()
  if (input.details) for (const d of input.details) detailsById.set(d.id, d)

  const registryById = new Map<string, RegistryInput>()
  for (const r of input.registry) if (!r.retired) registryById.set(r.audienceId, r)

  const ctx: BuildContext = {
    nowMs: input.nowMs,
    detailsById,
    registryById,
    seedSet: collectSeeds(input.details),
    usedAnywhere: collectIds(input.adsets, a => a.includedAudienceIds),
    excludedAnywhere: collectIds(input.adsets, a => a.excludedAudienceIds),
    inUseAdsets,
  }

  const rows = collectRows(input)
  const audiences = markOwnership(
    sortAudiences(rows.map(r => buildAudience(r, ctx)), input.accounts),
    input.mixedAccounts ?? [],
    ctx,
  )

  const detailsStatus: 'ok' | 'not_fetched' = input.details === null ? 'not_fetched' : 'ok'
  const audienceIds = new Set(audiences.map(a => a.id))
  const caveats = buildCaveats(input, detailsStatus, inUseAdsets, audienceIds)

  return {
    clientId: input.clientId,
    asOfDate: input.asOfDate,
    accounts: input.accounts,
    spendingAccounts,
    audiences,
    adsets: inUseAdsets,
    signals: input.signals,
    registryCount: registryById.size,
    detailsStatus,
    snapshotCapturedAt: input.snapshotCapturedAt,
    caveats,
    adsetScope: input.adsetScope ?? 'complete',
  }
}

export function ledgerRefs(ledger: AudienceLedger): Set<string> {
  const refs = new Set<string>()
  // 分不清是谁的名单不给模型，模型也不许引用它
  for (const a of ledger.audiences) if (!a.ownerUnverified) refs.add(a.id)
  for (const a of ledger.adsets) refs.add(a.id)
  for (const t of ledger.signals.tiers) refs.add(`signal:${t.eventName}`)
  refs.add('ledger:registry')
  refs.add('ledger:accounts')
  refs.add('ledger:signals')
  return refs
}
