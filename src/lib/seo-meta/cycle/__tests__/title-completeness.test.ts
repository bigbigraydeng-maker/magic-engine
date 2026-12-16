import { describe, expect, it } from 'vitest'
import { checkTitleComplete } from '../title-completeness'

describe('checkTitleComplete', () => {
  it.each([
    "Liziba Station Chongqing: China's Most Photographed",
    "Liziba Station Chongqing: China's",
    'Forbidden City Tour Guide: Beijing Imperial Palace and',
    'Chongqing vs Chengdu:',
    'Great Wall Day Trips (Mutianyu',
    'The Complete Guide to the | CTS',
    'Terracotta Warriors History: The Army the First Emperor Built Underground',
    '   ',
  ])('blocks %j', (title) => {
    expect(checkTitleComplete(title).complete).toBe(false)
  })

  // Titles that really went to the site, or passed review.
  it.each([
    "Liziba: China's Most Photographed Train Station",
    'Beijing to Xian High Speed Train Guide',
    "Suzhou & Wuxi: China's Ancient Water Towns Guide",
    'China Visa for NZ: Border Documents & Mistakes',
    'China Visa-Free for NZ: 30 Days, No Application',
    'Chongqing vs Chengdu: Which to Visit in 2026?',
    'How Many Days in Chongqing? 3, 5 or 7 Days',
    'China Tours from New Zealand | CTS',
    'Forbidden City Tour Guide: Beijing Imperial Palace',
  ])('lets %j through', (title) => {
    expect(checkTitleComplete(title)).toEqual({ complete: true, reason: '' })
  })
})
