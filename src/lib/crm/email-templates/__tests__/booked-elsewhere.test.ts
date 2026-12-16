import { describe, expect, it } from 'vitest'
import { findBookedElsewhere, matchBookedElsewhere, type PersonKeys } from '../booked-elsewhere'
import { CLIENT, OTHER, contact, db, email } from '@/lib/crm/ai-takeover/__tests__/pickup-db'

const person = (contactId: string, name: string | null, over: Partial<PersonKeys> = {}): PersonKeys => ({
  contactId, name, phones: [], emails: [], ...over,
})
const booked = [person('b1', 'Pete Jordan', { emails: ['pete@gmail.example'], phones: ['+64 21 000 1111'] }), person('b2', 'Nikki Smith')]

describe('matchBookedElsewhere', () => {
  it('the same person under a second e-mail: Peter / Pete, same family name', () => {
    expect(matchBookedElsewhere(person('g', 'Peter Jordan', { emails: ['info@work.example'] }), booked)).toMatchObject({ contactId: 'b1', reason: 'name' })
  })

  it('the same phone number, written differently', () => {
    expect(matchBookedElsewhere(person('g', 'Kay', { phones: ['021 000 1111'] }), booked)).toMatchObject({ contactId: 'b1', reason: 'phone' })
  })

  it('the same e-mail address', () => {
    expect(matchBookedElsewhere(person('g', null, { emails: ['PETE@gmail.example'] }), booked)).toMatchObject({ reason: 'email' })
  })

  it.each(['Greg Smith', 'Jordan', 'pete.jordan@x.example', 'Pe Jordan', null])('does not stop %s', (name) => {
    expect(matchBookedElsewhere(person('g', name), booked)).toBeNull()
  })

  it.each([
    ['Mrs Jane Smith', 'Mrs Mary Smith'], ['Facebook User', 'Facebook User'],
  ])('%s is not %s', (a, b) => {
    expect(matchBookedElsewhere(person('g', a), [person('b', b)])).toBeNull()
  })

  it.each([['Jordan, Peter', 'Pete Jordan'], ['José García', 'Jose Garcia'], ['Mr Peter Jordan', 'Pete Jordan']])('%s is %s', (a, b) => {
    expect(matchBookedElsewhere(person('g', a), [person('b', b)])).toMatchObject({ reason: 'name' })
  })

  it('the same digits in two countries are two numbers', () => {
    expect(matchBookedElsewhere(person('g', null, { phones: ['+61 4 1234 5678'] }), [person('b', null, { phones: ['+64 4 1234 5678'] })])).toBeNull()
  })

  it('a booked guest\'s own record is not stopped', () => {
    expect(matchBookedElsewhere(person('b1', 'Pete Jordan'), booked)).toBeNull()
  })
})

describe('findBookedElsewhere (real client, stub network)', () => {
  const named = (id: string, name: string, stage: string, client = CLIENT) => ({ ...contact(id, stage, client), display_name: name, primary_phone: null, primary_email: null })
  const tables = (booked: ReturnType<typeof named>, bookings: Record<string, unknown>[] = []) => ({
    contacts: [named('g', 'Peter Jordan', 'contacted'), booked],
    contact_identities: [email('g')],
    crm_bookings: bookings,
    client_pipeline_stages: [{ client_id: CLIENT, stage_key: 'home', marketing_action: 'postsale' }],
  })
  const find = (t: ReturnType<typeof tables>) => findBookedElsewhere(db(t, []), CLIENT, 'g')

  it.each(['deposit_paid', 'home'])('a guest in stage %s counts as booked even with no order row', async (stage) => {
    expect(await find(tables(named('b', 'Pete Jordan', stage)))).toMatchObject({ contactId: 'b' })
  })

  it('an active order counts; a cancelled one or another client\'s record does not', async () => {
    const row = named('b', 'Pete Jordan', 'contacted')
    const order = { id: 'o', client_id: CLIENT, contact_id: 'b', status: 'active' }
    expect(await find(tables(row, [order]))).toMatchObject({ contactId: 'b' })
    expect(await find(tables(row, [{ ...order, status: 'cancelled' }]))).toBeNull()
    expect(await find(tables(named('b', 'Pete Jordan', 'deposit_paid', OTHER), [{ ...order, client_id: OTHER }]))).toBeNull()
  })
})
