// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { tour } from '@/lib/crm/email-templates/__tests__/fixtures'
import { askForLetter, buildPersonalSystemPrompt, personalChecks, renderPersonalUser, tourList, withoutOwnName } from '../personal-letter'

const best = tour() // Best of China, leaves 11 March 2027
const gone = tour({ id: 'x', slug: 'x', name: 'China Discovery — Golden China', isActive: false })
const TODAY = '2026-12-24'
const status = (aiBody: string, subject = 'Your China trip') => personalChecks({ subject, aiBody, tours: [best, gone], today: TODAY }).map((c) => c.status)

describe('personal letter', () => {
  it('the writer gets tours on sale only: name, length and month, never a price', () => {
    const list = tourList([best, gone], TODAY)
    expect(list).toContain('Best of China'); expect(list).toContain('March 2027'); expect(list).not.toContain('Golden'); expect(list).not.toMatch(/\$|NZD/)
    expect(tourList([tour({ departures: [{ departOn: '2026-03-11', displayDate: '11 March 2026', status: 'open', priceTextOverride: null }] })], TODAY)).not.toContain('2026')
  })
  it('the prompt carries the client, the signer and the length; no client name is written into it', () => {
    const p = buildPersonalSystemPrompt({ business: 'Acme', signer: 'Alex', maxWords: 80 })
    expect(p).toContain('from Alex at Acme'); expect(p).toContain('40 to 80 words'); expect(p).not.toMatch(/CTS|Baker|China/)
  })
  it('says so when nobody spoke with the guest', () => {
    const u = (spoke: boolean) => renderPersonalUser({ record: 'r', tours: '', today: TODAY, spoke })
    expect(u(false)).toContain('nobody has talked'); expect(u(true)).not.toContain('nobody has talked'); expect(u(true)).toContain('name no tour')
  })
  it('a price, pressure or "I saw you" stops the letter', () => {
    expect(status('What time of year suits you best?')).toEqual(['pass', 'pass'])
    for (const bad of ['It is $6,999 each.', 'There are limited seats.', 'I noticed you opened our email.', 'We have not heard from you.', "I haven't heard back from you."]) expect(status(bad)[0]).toBe('fail')
    expect(status('Fine.', 'Last chance')[0]).toBe('fail')
  })
  it('a month the named tour does not leave in is pointed out; "may" the verb is not', () => {
    expect(status('Best of China leaves in March.')).toEqual(['pass', 'pass'])
    expect(status('Best of China leaves in March or May.')[1]).toBe('warn')
    expect(status('Best of China leaves in October.')[1]).toBe('warn')
    expect(status('Best of China may suit you. You may ask me anything.')[1]).toBe('pass')
    expect(status('Would October suit you?')[1]).toBe('pass')
  })
  it('money, pressure and "I saw you" in plain words', () => {
    for (const bad of ['It is NZD 6,999.', 'About 6,999 each.', 'Around 6999 dollars.', 'It is seven thousand each.', 'We can do 10% off.', 'There is a discount.',
      'Only a few places left.', 'Places are filling up quickly.', 'There are three seats left.', 'Hurry.', 'Please book soon.',
      'I know you have been reading our emails.', 'I saw that you had clicked the link.', 'You did not reply to my last email.', "You haven't replied yet."]) expect([bad, status(bad)[0]]).toEqual([bad, 'fail'])
    for (const fine of ['No hurry, take your time.', 'There is no deadline on our side.', 'There is no rush at all.', 'We would love to see you visit in spring.', 'A wall two thousand years old.', 'It is 2,000 years old.',
      'I know you wanted an easy pace.', 'Which places would you most like to see?', 'You did not mention who is coming.', 'Did my last email reach you?']) expect([fine, status(fine)[0]]).toEqual([fine, 'pass'])
  })
  it('a wrong month in short, in the subject, or next to a tour in small letters', () => {
    expect(status('Best of China leaves in Oct.')[1]).toBe('warn')
    expect(status('best of china leaves in October.')[1]).toBe('warn')
    expect(status('Best of China could suit you.', 'China in October')[1]).toBe('warn')
    const one = tour({ name: 'China Discovery — Highlights' })
    const months = (aiBody: string) => personalChecks({ subject: 'x', aiBody, tours: [one], today: TODAY })[1].status
    expect(months('The Highlights leaves in October.')).toBe('warn'); expect(months('Highlights like October light.')).toBe('pass')
  })
  it('a name the model signed itself is taken off once', () => {
    expect(withoutOwnName('Hello there.\n\nAlex', 'Alex')).toBe('Hello there.'); expect(withoutOwnName('Ask for Alex', 'Alex')).toBe('Ask for Alex')
  })
  it('one call; an answer that cannot be read, or an error, is no letter', async () => {
    const ask = vi.fn(async () => '{"subject":" Hello ","body":" Text "}')
    expect(await askForLetter('s', 'u', ask)).toEqual({ subject: 'Hello', body: 'Text' }); expect(ask).toHaveBeenCalledTimes(1)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const t of ['', 'sure', '{"subject":""}']) expect(await askForLetter('s', 'u', async () => t)).toBeNull()
    expect(await askForLetter('s', 'u', async () => { throw new Error('down') })).toBeNull()
    quiet.mockRestore()
  })
})
