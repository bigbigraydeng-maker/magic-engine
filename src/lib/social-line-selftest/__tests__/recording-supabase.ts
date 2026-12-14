/**
 * 按表存真行、真过滤的假 Supabase，并把**每一次**读写（表、动作、选了哪些列、过滤条件）记下来。
 * 护栏测试靠这份记录证明：社媒自测只读、点名列、每条读都按客户过滤。
 *
 * 照广告线自测那份（src/lib/ads-line-selftest/__tests__/recording-supabase.ts）抄的，多了两样：
 * 记下 select 的列；过滤条件支持 `a->b->>c` 这种 JSON 路径。用到没实现的方法会直接报错，不会静默放过。
 */

export type Row = Record<string, unknown>
export type FakeDb = Record<string, Row[]>

export interface Filter {
  op: 'eq' | 'neq' | 'in' | 'is' | 'gte' | 'lte' | 'lt' | 'gt' | 'or'
  col: string
  val: unknown
}

export interface RecordedOp {
  table: string
  op: 'select' | 'insert' | 'delete' | 'update' | 'upsert' | 'rpc'
  columns: string | null
  filters: Filter[]
}

/** `published_ref->>video_state` / `plan_data->>planKind` 这种路径取值；普通列名直接取。 */
function valueAt(row: Row, col: string): unknown {
  const parts = col.split(/->>?/)
  let v: unknown = row[parts[0]]
  for (const key of parts.slice(1)) {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
    v = (v as Row)[key]
  }
  if (col.includes('->>') && v !== undefined && v !== null && typeof v !== 'string') return String(v)
  return v
}

/** `a.is.null,b->>c.neq.x`：照 Postgres，空值跟什么比都不成立（所以 neq 拿不到空值的行）。认不得的写法直接报错。 */
function matchesOr(row: Row, expr: string): boolean {
  // 每一段都算一遍再合，后面写了没实现的写法也会报错
  return expr.split(',').map((part) => {
    const m = /^(.+)\.(is|eq|neq)\.([^.]+)$/.exec(part)
    if (!m) throw new Error(`recording supabase: .or() 里有没实现的写法 ${part}`)
    const v = valueAt(row, m[1])
    const isNull = v === null || v === undefined
    if (m[2] === 'is') {
      if (m[3] !== 'null') throw new Error(`recording supabase: .or() 里有没实现的写法 ${part}`)
      return isNull
    }
    return !isNull && (m[2] === 'eq' ? v === m[3] : v !== m[3])
  }).some(Boolean)
}

function matches(row: Row, f: Filter): boolean {
  if (f.op === 'or') return matchesOr(row, f.col)
  const v = valueAt(row, f.col)
  switch (f.op) {
    case 'eq': return v === f.val
    case 'neq': return v !== f.val
    case 'is': return v === f.val || (f.val === null && v === undefined)
    case 'in': return Array.isArray(f.val) && f.val.includes(v)
    case 'gte': return v !== undefined && v !== null && String(v) >= String(f.val)
    case 'lte': return v !== undefined && v !== null && String(v) <= String(f.val)
    case 'lt': return v !== undefined && v !== null && String(v) < String(f.val)
    case 'gt': return v !== undefined && v !== null && String(v) > String(f.val)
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
  client: { from(table: string): unknown; rpc(name: string): unknown }
  db: FakeDb
  ops: RecordedOp[]
  /** 设了就让这张表的读直接报错（测「读不到就抛，不当成没有记录」） */
  failTables: Set<string>
  /** 只有放进这里的表才许写（整轮测试里只放运行记录 cron_run_logs）；别的表一写就报错 */
  allowWrite: Set<string>
}

export function makeRecordingSupabase(db: FakeDb = {}): RecordingSupabase {
  const ops: RecordedOp[] = []
  const failTables = new Set<string>()
  const allowWrite = new Set<string>()

  function from(table: string) {
    let op: RecordedOp['op'] = 'select'
    let columns: string | null = null
    let payload: Row[] = []
    const filters: Filter[] = []
    const orders: Array<{ col: string; ascending: boolean }> = []
    let limitN: number | null = null
    let offsetN = 0
    const rows = (): Row[] => (db[table] ??= [])

    function run(): Result {
      ops.push({ table, op, columns, filters: [...filters] })
      if (op !== 'select') {
        if (!allowWrite.has(table) || (op !== 'insert' && op !== 'upsert')) {
          return { data: null, error: { message: `recording supabase: 社媒自测不许 ${op}（表 ${table}）` } }
        }
        for (const p of payload) {
          const existing = rows().find(r => r.id !== undefined && r.id === p.id)
          if (existing) Object.assign(existing, p)
          else rows().push({ ...p })
        }
        return { data: null, error: null }
      }
      if (failTables.has(table)) return { data: null, error: { message: `boom: ${table}` } }
      let out = rows().filter(r => filters.every(f => matches(r, f))).map(r => ({ ...r }))
      if (orders.length > 0) {
        out.sort((a, b) => {
          for (const o of orders) {
            const c = compare(valueAt(a, o.col), valueAt(b, o.col))
            if (c !== 0) return o.ascending ? c : -c
          }
          return 0
        })
      }
      out = out.slice(offsetN, limitN === null ? undefined : offsetN + limitN)
      return { data: out, error: null }
    }

    const b: Record<string, unknown> = {
      select(cols?: string) { if (op === 'select') columns = cols ?? '*'; return b },
      insert(p: Row | Row[]) { op = 'insert'; payload = Array.isArray(p) ? p : [p]; return b },
      upsert(p: Row | Row[]) { op = 'upsert'; payload = Array.isArray(p) ? p : [p]; return b },
      update() { op = 'update'; return b },
      delete() { op = 'delete'; return b },
      eq(col: string, val: unknown) { filters.push({ op: 'eq', col, val }); return b },
      neq(col: string, val: unknown) { filters.push({ op: 'neq', col, val }); return b },
      in(col: string, val: unknown) { filters.push({ op: 'in', col, val }); return b },
      is(col: string, val: unknown) { filters.push({ op: 'is', col, val }); return b },
      or(expr: string) { filters.push({ op: 'or', col: expr, val: null }); return b },
      gte(col: string, val: unknown) { filters.push({ op: 'gte', col, val }); return b },
      lte(col: string, val: unknown) { filters.push({ op: 'lte', col, val }); return b },
      lt(col: string, val: unknown) { filters.push({ op: 'lt', col, val }); return b },
      gt(col: string, val: unknown) { filters.push({ op: 'gt', col, val }); return b },
      order(col: string, opts?: { ascending?: boolean }) { orders.push({ col, ascending: opts?.ascending ?? true }); return b },
      limit(n: number) { limitN = n; return b },
      range(from: number, to: number) { offsetN = from; limitN = to - from + 1; return b },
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

  function rpc(name: string) {
    ops.push({ table: name, op: 'rpc', columns: null, filters: [] })
    return Promise.resolve({ data: null, error: { message: `recording supabase: 社媒自测不许调 rpc ${name}` } })
  }

  return { client: { from, rpc }, db, ops, failTables, allowWrite }
}
