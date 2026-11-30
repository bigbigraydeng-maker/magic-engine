import { describe, expect, it } from 'vitest'
import { matchBookedElsewhere, type PersonKeys } from '../booked-elsewhere'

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

  it('a booked guest\'s own record is not stopped', () => {
    expect(matchBookedElsewhere(person('b1', 'Pete Jordan'), booked)).toBeNull()
  })
})
