/**
 * 按表存真行、真过滤的假 Supabase，并把**每一次**读写（表、动作、过滤条件、写入的行）记下来。
 * 护栏测试靠这份记录证明：自测碰过的每一张表、每一条读写，都只落在演示旅行社上。
 *
 * 只实现自测和诊断加载器用得到的那几个方法；用到没实现的方法会直接报错，不会静默放过。
 */

export type Row = Record<string, unknown>
export type FakeDb = Record<string, Row[]>

export interface Filter {
  op: 'eq' | 'neq' | 'in' | 'is' | 'gte' | 'lte' | 'lt' | 'gt'
  col: string
  val: unknown
}

export interface RecordedOp {
  table: string
  op: 'select' | 'insert' | 'delete' | 'update' | 'upsert'
  filters: Filter[]
  rows: Row[]
}

function matches(row: Row, f: Filter): boolean {
  const v = row[f.col]
  switch (f.op) {
    case 'eq': return v === f.val
    case 'neq': return v !== f.val
    case 'is': return v === f.val || (f.val === null && v === undefined)
    case 'in': return Array.isArray(f.val) && f.val.includes(v)
    case 'gte': return String(v) >= String(f.val)
    case 'lte': return String(v) <= String(f.val)
    case 'lt': return String(v) < String(f.val)
    case 'gt': return String(v) > String(f.val)
  }
}

function compare(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined
  const bNull = b === null || b === undefined
  if (aNull || bNull) return aNull && bNull ? 0 : aNull ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  const as = String(a)
  const bs = String(b)
  return as < bs ? -1 : as > bs ? 1 : 0
}

type Result = { data: unknown; error: { message: string } | null }

export interface RecordingSupabase {
  client: { from(table: string): unknown }
  db: FakeDb
  ops: RecordedOp[]
}

export function makeRecordingSupabase(db: FakeDb = {}): RecordingSupabase {
  const ops: RecordedOp[] = []
  let seq = 0

  function from(table: string) {
    let op: RecordedOp['op'] = 'select'
    let payload: Row[] = []
    let returning = false
    const filters: Filter[] = []
    const orders: Array<{ col: string; ascending: boolean }> = []
    let limitN: number | null = null
    let range: [number, number] | null = null
    const rows = (): Row[] => (db[table] ??= [])
    const hits = (): Row[] => rows().filter(r => filters.every(f => matches(r, f)))

    function run(): Result {
      ops.push({ table, op, filters: [...filters], rows: payload.map(r => ({ ...r })) })
      if (op === 'insert') {
        const inserted = payload.map(p => ({ id: `fake-${++seq}`, ...p }))
        rows().push(...inserted)
        return { data: returning ? inserted.map(r => ({ ...r })) : null, error: null }
      }
      if (op === 'upsert') {
        for (const p of payload) {
          const existing = rows().find(r => r.id !== undefined && r.id === p.id)
          if (existing) Object.assign(existing, p)
          else rows().push({ ...p })
        }
        return { data: null, error: null }
      }
      if (op === 'update') {
        const hit = hits()
        for (const r of hit) Object.assign(r, payload[0])
        return { data: returning ? hit.map(r => ({ ...r })) : null, error: null }
      }
      if (op === 'delete') {
        const hit = hits()
        db[table] = rows().filter(r => !hit.includes(r))
        return { data: returning ? hit.map(r => ({ ...r })) : null, error: null }
      }
      let out = hits().map(r => ({ ...r }))
      if (orders.length > 0) {
        out.sort((a, b) => {
          for (const o of orders) {
            const c = compare(a[o.col], b[o.col])
            if (c !== 0) return o.ascending ? c : -c
          }
          return 0
        })
      }
      if (limitN !== null) out = out.slice(0, limitN)
      if (range) out = out.slice(range[0], range[1] + 1)
      return { data: out, error: null }
    }

    const b: Record<string, unknown> = {
      select() { if (op !== 'select') returning = true; return b },
      insert(p: Row | Row[]) { op = 'insert'; payload = Array.isArray(p) ? p : [p]; return b },
      upsert(p: Row | Row[]) { op = 'upsert'; payload = Array.isArray(p) ? p : [p]; return b },
      update(p: Row) { op = 'update'; payload = [p]; return b },
      delete() { op = 'delete'; return b },
      eq(col: string, val: unknown) { filters.push({ op: 'eq', col, val }); return b },
      neq(col: string, val: unknown) { filters.push({ op: 'neq', col, val }); return b },
      in(col: string, val: unknown) { filters.push({ op: 'in', col, val }); return b },
      is(col: string, val: unknown) { filters.push({ op: 'is', col, val }); return b },
      gte(col: string, val: unknown) { filters.push({ op: 'gte', col, val }); return b },
      lte(col: string, val: unknown) { filters.push({ op: 'lte', col, val }); return b },
      lt(col: string, val: unknown) { filters.push({ op: 'lt', col, val }); return b },
      gt(col: string, val: unknown) { filters.push({ op: 'gt', col, val }); return b },
      order(col: string, opts?: { ascending?: boolean }) { orders.push({ col, ascending: opts?.ascending ?? true }); return b },
      limit(n: number) { limitN = n; return b },
      range(a: number, z: number) { range = [a, z]; return b },
      maybeSingle() { const r = run(); return Promise.resolve({ data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error }) },
      single() { const r = run(); return Promise.resolve({ data: Array.isArray(r.data) ? r.data[0] ?? null : null, error: r.error }) },
      then(resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) {
        try { return Promise.resolve(resolve(run())) } catch (e) { return reject ? Promise.resolve(reject(e)) : Promise.reject(e) }
      },
    }
    return new Proxy(b, {
      get(target, prop) {
        if (typeof prop === 'string' && !(prop in target)) throw new Error(`recording supabase: .${prop}() 没实现（表 ${table}）`)
        return target[prop as string]
      },
    })
  }

  return { client: { from }, db, ops }
}
