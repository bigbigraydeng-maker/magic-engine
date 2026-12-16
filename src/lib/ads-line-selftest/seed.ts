/**
 * 广告线六站自测 · 喂题与收题（只碰演示旅行社的假账户）。
 *
 * 喂题 = 先把这个假账户在三张广告数据表里的旧行全删掉，再按今天的日期整套重写（幂等，跟 src/lib/demo/refresh.ts 同一个做法）。
 * 收题 = 这一轮查完就删掉。假数据只在库里待几秒钟：
 *   - 周报「其它有广告的客户」那一段按日数据有没有花费挑客户（return-ladder-gather.ts），假数据留着就会把演示旅行社带进去；
 *   - 广告引擎页按最近广告层日数据取前 5000 行，假数据会挤掉真客户的行；
 *   - 每日拉数的健康检查看整张日数据表最新一行的时间，假数据会把「拉数停了」盖住。
 *   三处都是「留着才出事」，所以每轮必须收掉；万一收题失败，下一轮喂题前也会先删。
 *
 * 🔴 每一条删除都同时按「演示旅行社 + 假账户」两个条件过滤，写入的每一行也只带这两个编号。
 *    不往账户登记表、广告设置表写任何东西：登记了，每日拉数会拿假账户去调 Meta；写了设置，好几个跨客户任务会按它把演示客户挑进去。
 */

import { supabaseAdmin } from '@/lib/supabase'
import { SELFTEST_AD_ACCOUNT_ID, SELFTEST_CLIENT_ID, buildExamRows } from './exam'

export const SEED_TABLES = ['ad_daily_insights', 'ad_entity_snapshots', 'ad_snapshot_captures'] as const
export type SeedTable = (typeof SEED_TABLES)[number]

const INSERT_CHUNK = 500

/** 删掉假账户在三张表里的所有行，返回每张表删了几行。读写失败直接抛。 */
export async function clearExam(): Promise<Record<SeedTable, number>> {
  const removed: Record<SeedTable, number> = { ad_daily_insights: 0, ad_entity_snapshots: 0, ad_snapshot_captures: 0 }
  for (const table of SEED_TABLES) {
    const { data, error } = await supabaseAdmin.from(table).delete()
      .eq('client_id', SELFTEST_CLIENT_ID)
      .eq('ad_account_id', SELFTEST_AD_ACCOUNT_ID)
      .select('id')
    if (error) throw new Error(`clear ${table}: ${error.message}`)
    removed[table] = (data ?? []).length
  }
  return removed
}

async function insertRows<T extends object>(table: SeedTable, rows: readonly T[]): Promise<number> {
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const { error } = await supabaseAdmin.from(table).insert(rows.slice(i, i + INSERT_CHUNK))
    if (error) throw new Error(`seed ${table}: ${error.message}`)
  }
  return rows.length
}

export interface SeedResult {
  evalDate: string
  /** 每张表写了几行 */
  seeded: Record<SeedTable, number>
}

/** 喂题：先清再写。`now` = 这一轮开始的时刻（决定评估日）。 */
export async function seedExam(now: Date): Promise<SeedResult> {
  const exam = buildExamRows(now)
  await clearExam()
  const seeded: Record<SeedTable, number> = {
    ad_entity_snapshots: await insertRows('ad_entity_snapshots', exam.snapshots),
    ad_daily_insights: await insertRows('ad_daily_insights', exam.daily),
    ad_snapshot_captures: await insertRows('ad_snapshot_captures', exam.captures),
  }
  return { evalDate: exam.evalDate, seeded }
}

/**
 * 喂题前的只读体检：演示旅行社必须还是「干净的考试用客户」，否则这一轮不喂题、直接报错。
 * 它一旦被改成正式客户、登记了广告账户或写了广告设置，好几个跨客户任务（每日拉数、周报、自动暂停）
 * 就会把它挑进去，这几秒钟的假数据就可能被当成真数据用掉。2026-12-05 生产实查：prospect、0 账户、0 设置。
 */
export async function assertCleanExamClient(): Promise<void> {
  const { data: client, error } = await supabaseAdmin.from('clients')
    .select('id, client_status, meta_ad_account_id')
    .eq('id', SELFTEST_CLIENT_ID).maybeSingle()
  if (error) throw new Error(`读不到演示旅行社：${error.message}`)
  const row = client as { client_status: string | null; meta_ad_account_id: string | null } | null
  if (!row) throw new Error('演示旅行社那一行不在客户表里')
  if (row.client_status === 'active') throw new Error('演示旅行社被改成了正式客户（active）')
  if (row.meta_ad_account_id) throw new Error('演示旅行社填了广告账户')
  for (const table of ['client_meta_ad_accounts', 'ad_strategy_configs'] as const) {
    const { data, error: e } = await supabaseAdmin.from(table).select('client_id')
      .eq('client_id', SELFTEST_CLIENT_ID).limit(1)
    if (e) throw new Error(`读不到 ${table}：${e.message}`)
    if ((data ?? []).length > 0) throw new Error(`演示旅行社在 ${table} 里有行`)
  }
}
