import { describe, it, expect } from 'vitest';
import {
  parseDayCount,
  duplicateDates,
  dateRangeDays,
  setDayCount,
  syncDayCount,
} from '../day-count';
import { auditItinerary } from '../audit';
import { blankDay, createBlankItinerary } from '../types';

describe('parseDayCount', () => {
  it('parses plain day counts', () => {
    expect(parseDayCount('12 days')).toBe(12);
    expect(parseDayCount('12-Day Tour')).toBe(12);
    expect(parseDayCount('23 days / 22 nights')).toBe(23);
  });

  it('returns null for non-matches', () => {
    expect(parseDayCount('Day 5')).toBeNull();
    expect(parseDayCount('')).toBeNull();
    expect(parseDayCount(null)).toBeNull();
    expect(parseDayCount(undefined)).toBeNull();
  });

  it('rejects out-of-range counts', () => {
    expect(parseDayCount('0 days')).toBeNull();
    expect(parseDayCount('121 days')).toBeNull();
    expect(parseDayCount('120 days')).toBe(120);
  });
});

describe('duplicateDates', () => {
  it('finds adjacent duplicate dates', () => {
    const days = [
      { ...blankDay(1), date: '15 Oct' },
      { ...blankDay(2), date: ' 15  oct ' },
      { ...blankDay(3), date: '16 Oct' },
    ];
    expect(duplicateDates(days)).toEqual([{ first: 1, second: 2, date: '15 Oct' }]);
  });

  it('ignores blank dates', () => {
    const days = [
      { ...blankDay(1), date: '' },
      { ...blankDay(2), date: '' },
    ];
    expect(duplicateDates(days)).toEqual([]);
  });
});

describe('dateRangeDays', () => {
  it('computes inclusive spans', () => {
    expect(dateRangeDays('15 Oct – 25 Oct')).toBe(11);
    expect(dateRangeDays('8 May – 28 May 2027')).toBe(21);
    expect(dateRangeDays('13 Oct – 4 Nov')).toBe(23);
    expect(dateRangeDays('28 Dec – 3 Jan')).toBe(7);
    expect(dateRangeDays('1 April – 9 April')).toBe(9);
  });

  it('supports "to" and ordinals', () => {
    expect(dateRangeDays('1st April to 9th April')).toBe(9);
  });

  it('returns null for unparseable input', () => {
    expect(dateRangeDays('')).toBeNull();
    expect(dateRangeDays('sometime in October')).toBeNull();
    expect(dateRangeDays(null)).toBeNull();
  });
});

describe('setDayCount', () => {
  it('updates title, duration, Duration fact and summary', () => {
    const it = createBlankItinerary('CTS-2027-0001');
    it.trip.title = "China's Timeless Wonders — 12-Day Tour";
    it.trip.duration = '12 days';
    it.trip.summary = 'Discover the best of China on this 12-day journey';
    const fact = it.trip.facts.find((f) => f.label === 'Duration');
    if (fact) fact.value = '12 days';

    const changed = setDayCount(it, 11);
    expect(changed).toBe(true);
    expect(it.trip.title).toBe("China's Timeless Wonders — 11-Day Tour");
    expect(it.trip.duration).toBe('11 days');
    expect(it.trip.summary).toBe('Discover the best of China on this 11-day journey');
    expect(fact?.value).toBe('11 days');
  });

  it('preserves unrelated day counts', () => {
    const it = createBlankItinerary('CTS-2027-0002');
    it.trip.title = '12-Day Tour';
    it.trip.duration = '12 days';
    it.trip.summary = 'Includes a 2-Day Express Pass on this 12-day journey';
    setDayCount(it, 11);
    expect(it.trip.summary).toBe('Includes a 2-Day Express Pass on this 11-day journey');
  });

  it('adjusts nights to preserve the difference', () => {
    const it = createBlankItinerary('CTS-2027-0003');
    it.trip.duration = '23 days / 22 nights';
    setDayCount(it, 22);
    expect(it.trip.duration).toBe('22 days / 21 nights');
  });

  it('fills blank duration fields', () => {
    const it = createBlankItinerary('CTS-2027-0004');
    it.trip.duration = '';
    const fact = it.trip.facts.find((f) => f.label === 'Duration');
    if (fact) fact.value = '';
    setDayCount(it, 1);
    expect(it.trip.duration).toBe('1 day');
    expect(fact?.value).toBe('1 day');
  });

  it('does nothing for invalid counts', () => {
    const it = createBlankItinerary('CTS-2027-0005');
    it.trip.duration = '12 days';
    expect(setDayCount(it, 0)).toBe(false);
    expect(setDayCount(it, 121)).toBe(false);
    expect(setDayCount(it, 1.5)).toBe(false);
    expect(it.trip.duration).toBe('12 days');
  });
});

describe('syncDayCount', () => {
  it('syncs a CTS4271015-like itinerary after removing a day', () => {
    const it = createBlankItinerary('CTS-2027-1015');
    it.trip.title = "China's Timeless Wonders — 12-Day Tour";
    it.trip.duration = '12 days';
    it.trip.summary = 'Discover the best of China on this 12-day journey';
    const fact = it.trip.facts.find((f) => f.label === 'Duration');
    if (fact) fact.value = '12 days';

    it.days = Array.from({ length: 12 }, (_, i) => ({ ...blankDay(i + 1), date: `${15 + i} Oct` }));
    it.days[0].date = '15 Oct';
    it.days[1].date = '15 Oct';

    it.days.splice(1, 1);
    const changed = syncDayCount(it, 12);
    expect(changed).toBe(true);
    expect(it.trip.title).toBe("China's Timeless Wonders — 11-Day Tour");
    expect(it.trip.duration).toBe('11 days');
    expect(it.trip.summary).toBe('Discover the best of China on this 11-day journey');
    expect(fact?.value).toBe('11 days');
  });

  it('leaves a deliberate mismatch alone', () => {
    const it = createBlankItinerary('CTS-2027-0006');
    it.trip.title = '10-Day Tour';
    it.trip.duration = '10 days';
    it.days = Array.from({ length: 12 }, (_, i) => blankDay(i + 1));
    expect(syncDayCount(it, 12)).toBe(false);
    expect(it.trip.duration).toBe('10 days');
  });
});

describe('auditItinerary — 天数对不上', () => {
  const make = (n: number, stated: string) => {
    const it = createBlankItinerary('T');
    it.trip.title = `Tour — ${stated}`;
    it.trip.duration = stated;
    it.trip.dateRange = '15 Oct – 25 Oct';
    it.days = Array.from({ length: n }, (_, i) => ({ ...blankDay(i + 1), date: `${14 + i} Oct` }));
    return it;
  };
  const hits = (it: ReturnType<typeof make>) =>
    auditItinerary(it).filter((f) => /对不上|拆成了两天|请核对/.test(f.what));

  it('重复日期和区间不符会提醒', () => {
    const it = make(12, '12 days');
    it.days[0].date = '15 Oct';
    const what = hits(it).map((f) => f.what).join('\n');
    expect(what).toContain('拆成了两天');
    expect(what).toContain('是 11 天，逐日行程是 12 天');
  });

  it('写的天数和卡片数不同是 blocker', () => {
    expect(hits(make(11, '12 days')).filter((f) => f.level === 'blocker')).toHaveLength(2);
  });

  it('对得上时、空白新单都不报', () => {
    expect(hits(make(11, '11 days'))).toHaveLength(0);
    expect(hits(createBlankItinerary('T'))).toHaveLength(0);
  });
});

describe('局部天数不许被当成总天数（独立审查 12-25）', () => {
  const cruise = () => {
    const it = createBlankItinerary('T');
    it.trip.title = 'China Highlights with 4-Day Yangtze Cruise';
    it.trip.duration = '12 days / 11 nights incl. 3 nights cruise';
    it.trip.summary = 'Includes a 4-day Yangtze cruise on a 12-day journey.';
    it.days = Array.from({ length: 11 }, (_, i) => blankDay(i + 1));
    return it;
  };

  it('只改总天数和总晚数', () => {
    const it = cruise();
    expect(syncDayCount(it, 12)).toBe(true);
    expect(it.trip.title).toBe('China Highlights with 4-Day Yangtze Cruise');
    expect(it.trip.summary).toBe('Includes a 4-day Yangtze cruise on an 11-day journey.');
    expect(it.trip.duration).toBe('11 days / 10 nights incl. 3 nights cruise');
  });

  it('体检不把游轮天数报成对不上', () => {
    const it = cruise();
    syncDayCount(it, 12);
    expect(auditItinerary(it).some((f) => f.what.includes('对不上'))).toBe(false);
  });

  it('只有概述过时时会提醒', () => {
    const it = cruise();
    it.trip.duration = '11 days';
    expect(auditItinerary(it).find((f) => f.where.includes('概述') && f.what.includes('12 天'))?.level).toBe('warn');
  });

  it('常见日期区间写法都认', () => {
    expect(dateRangeDays('15–25 Oct')).toBe(11);
    expect(dateRangeDays('15 – 24 October 2026')).toBe(10);
    expect(dateRangeDays('Wed 15 Oct - Sat 25 Oct')).toBe(11);
  });
});

it('标题里的小行程天数不改，只提醒不报红', () => {
  const it = createBlankItinerary('T');
  it.trip.title = 'China Tour with 3-day Zhangjiajie trip';
  it.trip.duration = '12 days';
  it.days = Array.from({ length: 11 }, (_, i) => blankDay(i + 1));
  expect(syncDayCount(it, 12)).toBe(true);
  expect(it.trip.duration).toBe('11 days');
  expect(it.trip.title).toBe('China Tour with 3-day Zhangjiajie trip');
  expect(auditItinerary(it).filter((f) => f.what.includes('对不上')).map((f) => f.level)).toEqual(['warn']);
});
