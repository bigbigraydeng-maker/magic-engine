import { DEFAULT_EMAIL_COMPOSE_LIMITS } from '@/lib/crm/email-compose/config'

export const DEFAULT_BATCH_SIZE = 25
export const MAX_BATCH_SIZE = DEFAULT_EMAIL_COMPOSE_LIMITS.perUserPerHour

export function clampBatchSize(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : DEFAULT_BATCH_SIZE
  if (!Number.isInteger(n) || n < 1) return DEFAULT_BATCH_SIZE
  return Math.min(n, MAX_BATCH_SIZE)
}

export function nextBatch<T>(rows: readonly T[], size: number): T[] {
  return rows.slice(0, clampBatchSize(size))
}
