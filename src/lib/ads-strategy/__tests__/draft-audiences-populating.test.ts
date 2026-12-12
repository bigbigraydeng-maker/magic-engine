import { describe, expect, it } from 'vitest'
import { audienceReadinessError, type AudienceFact } from '../draft-audiences'

const fact = (id: string, over: Partial<AudienceFact> = {}): AudienceFact => ({
  id,
  name: null,
  operationStatusCode: 200,
  deliveryStatusCode: 200,
  countLowerBound: 2800,
  ...over,
})

const check = (included: AudienceFact[], excluded: AudienceFact[] = []) =>
  audienceReadinessError(
    included.map((f) => f.id),
    excluded.map((f) => f.id),
    new Map([...included, ...excluded].map((f) => [f.id, f])),
  )

describe('audienceReadinessError · operation_status 441 (populating)', () => {
  it('passes an included and an excluded audience that is populating and deliverable', () => {
    expect(check([fact('1', { operationStatusCode: 441 })], [fact('2', { operationStatusCode: 441 })])).toBeNull()
  })

  it('refuses a populating audience whose delivery status is not 200', () => {
    expect(check([fact('1', { operationStatusCode: 441, deliveryStatusCode: 300 })])).toContain('状态 441')
    expect(check([], [fact('2', { operationStatusCode: 441, deliveryStatusCode: null })])).toContain('排除名单 2')
  })

  it('still refuses other operation status codes', () => {
    for (const operationStatusCode of [410, 434, 471]) {
      expect(check([fact('1', { operationStatusCode })])).toContain(`状态 ${operationStatusCode}`)
      expect(check([], [fact('2', { operationStatusCode })])).toContain('排除名单 2')
    }
  })

  it('still refuses a populating audience that is too small', () => {
    expect(check([fact('1', { operationStatusCode: 441, countLowerBound: 20 })])).toContain('太小')
  })
})
