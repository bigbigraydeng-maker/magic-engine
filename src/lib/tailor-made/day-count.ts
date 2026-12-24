/**
 * 来由 CTS4271015：导入时把 10 月 15 日拆成第 1、2 两天，11 天的团在标题、天数、概述、Duration 四处都写成 12 天。
 *
 * 不引入 node 模块；setDayCount / syncDayCount 会直接改传入的行程。所有函数对 null / undefined 输入安全。
 */

import type { TailorMadeDay, TailorMadeItinerary } from './types';

const MIN_DAYS = 1;
const MAX_DAYS = 120;

/** 匹配 "<数字> day(s)" 或 "<数字>-day"，分隔符为空格或一个连字符/短破折号。 */
const DAY_COUNT_RE = /(\d+)(\s+|[-–])(days?)\b/i;

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const DEFAULT_START_YEAR = 2027;

function isValidDayCount(n: number): boolean {
  return Number.isInteger(n) && n >= MIN_DAYS && n <= MAX_DAYS;
}

export function parseDayCount(text: string | undefined | null): number | null {
  if (!text) return null;
  const m = DAY_COUNT_RE.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return isValidDayCount(n) ? n : null;
}

export function duplicateDates(days: TailorMadeDay[]): Array<{ first: number; second: number; date: string }> {
  const out: Array<{ first: number; second: number; date: string }> = [];
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  for (let i = 0; i < days.length - 1; i++) {
    const a = days[i]?.date ?? '';
    const b = days[i + 1]?.date ?? '';
    if (!a.trim() || !b.trim()) continue;
    if (norm(a) === norm(b)) {
      out.push({ first: i + 1, second: i + 2, date: a.trim() });
    }
  }
  return out;
}

interface DateParts {
  day: number;
  month: number;
  year: number | null;
}

function parseDatePart(raw: string): DateParts | null {
  const s = raw.trim().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, '');
  const m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:\s+(\d{4}))?$/.exec(s);
  if (!m) return null;
  const day = Number(m[1]);
  const monthKey = m[2].slice(0, 3).toLowerCase();
  const month = MONTHS[monthKey];
  if (month === undefined) return null;
  const year = m[3] ? Number(m[3]) : null;
  if (day < 1 || day > 31) return null;
  return { day, month, year };
}

function utcDay(p: DateParts, year: number): number {
  return Date.UTC(year, p.month, p.day) / 86_400_000;
}

export function dateRangeDays(range: string | undefined | null): number | null {
  if (!range) return null;
  const s = range.trim();
  const sep = /\s*(?:–|—|-|\bto\b)\s*/i;
  const parts = s.split(sep);
  if (parts.length !== 2) return null;
  const end = parseDatePart(parts[1]);
  // "15–25 Oct"：起始日没写月份，借结束日的
  const bareDay = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(parts[0].trim());
  const start = bareDay && end ? { ...end, day: Number(bareDay[1]) } : parseDatePart(parts[0]);
  if (!start || !end) return null;

  const startYear = start.year ?? end.year ?? DEFAULT_START_YEAR;
  let endYear = end.year ?? startYear;
  const startDay = utcDay(start, startYear);
  let endDay = utcDay(end, endYear);
  if (endDay < startDay) {
    endYear += 1;
    endDay = utcDay(end, endYear);
  }
  const span = endDay - startDay + 1;
  if (!Number.isFinite(span) || span < 1 || span > MAX_DAYS) return null;
  return span;
}

/** 8 / 11 / 18 / 80 多读元音开头，前面用 an */
function article(original: string, n: number): string {
  const word = /^(?:8|11|18|8\d)$/.test(String(n)) ? 'an' : 'a';
  return original[0] === 'A' ? word[0].toUpperCase() + word.slice(1) : word;
}

/** 只换等于原总天数的那个数：「4-Day Yangtze Cruise」「2-Day Express Pass」这类局部天数不许动。 */
function replaceDayCount(text: string, oldCount: number, newCount: number): string {
  return text.replace(
    /(?:\b(an?)(\s+))?\b(\d+)(\s+|[-–])(days?)\b/gi,
    (match, art: string | undefined, gap: string | undefined, num: string, sep: string, word: string) => {
      if (Number(num) !== oldCount) return match;
      return `${art ? article(art, newCount) + gap : ''}${newCount}${sep}${word}`;
    },
  );
}

/** "12 days / 11 nights" 的晚数跟着变，保持原来的差；只动第一处，后面多半是游轮、单个城市的晚数。 */
function adjustNights(text: string, oldDays: number, newDays: number): string {
  return text.replace(/\b(\d+)(\s+|[-–])(nights?)\b/i, (match, num: string, sep: string, word: string) => {
    const diff = oldDays - Number(num);
    if (diff < 0 || diff > 2) return match;
    return `${Math.max(0, newDays - diff)}${sep}${word}`;
  });
}

/**
 * 从一句话里认**总**天数：「12-Day Tour」「11-day journey」「Golden China — 12 Days」。
 * 「4-Day Yangtze Cruise」不算 —— 那是行程里的一段。
 */
export function totalDayCountInProse(text: string | undefined | null): number | null {
  if (!text) return null;
  const noun = /\b(\d+)(?:\s+|[-–])days?\s+((?:[\w&'’-]+\s+){0,3})(?:tour|journey|trip|itinerary|adventure)\b/i.exec(text);
  const tail = /[—–:|-]\s*(\d+)(?:\s+|[-–])days?\s*$/i.exec(text);
  const hit = noun && !/cruise|pass/i.test(noun[2]) ? noun : tail;
  const n = hit ? Number(hit[1]) : NaN;
  return isValidDayCount(n) ? n : null;
}

function findDurationFact(it: TailorMadeItinerary): { label: string; value: string } | undefined {
  const facts = it.trip?.facts;
  if (!Array.isArray(facts)) return undefined;
  return facts.find((f) => (f.label ?? '').trim().toLowerCase() === 'duration');
}

/** 行程单上写的总天数：以「天数」那格为准，其次 Duration 事实，最后才看标题。 */
export function statedDayCount(it: TailorMadeItinerary): number | null {
  return (
    parseDayCount(it?.trip?.duration) ??
    parseDayCount(findDurationFact(it)?.value) ??
    totalDayCountInProse(it?.trip?.title)
  );
}

/** 把总天数改成 n：标题、概述、天数、Duration 一次改齐。直接改 it，有改动返回 true。 */
export function setDayCount(it: TailorMadeItinerary, n: number): boolean {
  if (!isValidDayCount(n) || !it?.trip) return false;
  const total = statedDayCount(it);
  let changed = false;

  // 标题和概述只换等于原总天数的数。别的数可能是「3-day Zhangjiajie trip」这种
  // 行程里的一段，改错就是对客户的假承诺 —— 拿不准的交给体检提醒，由人改。
  const prose = (text: string): string =>
    total === null || total === n ? text : replaceDayCount(text, total, n);
  const durationText = (text: string): string => {
    const own = parseDayCount(text);
    if (own === null) return text.trim() ? text : `${n} ${n === 1 ? 'day' : 'days'}`;
    return own === n ? text : adjustNights(replaceDayCount(text, own, n), own, n);
  };
  const apply = (before: string, after: string, write: (v: string) => void) => {
    if (after === before) return;
    write(after);
    changed = true;
  };

  const trip = it.trip;
  const fact = findDurationFact(it);
  const title = trip.title ?? '';
  const summary = trip.summary ?? '';
  apply(title, prose(title), (v) => { trip.title = v; });
  apply(summary, prose(summary), (v) => { trip.summary = v; });
  apply(trip.duration ?? '', durationText(trip.duration ?? ''), (v) => { trip.duration = v; });
  if (fact) apply(fact.value ?? '', durationText(fact.value ?? ''), (v) => { fact.value = v; });
  return changed;
}

/** 增删一天之后调用。原来写的天数和原来的卡片数一致才跟着改；不一致说明是顾问有意写的，不动。 */
export function syncDayCount(it: TailorMadeItinerary, previousLength: number): boolean {
  if (!it?.trip || statedDayCount(it) !== previousLength) return false;
  return setDayCount(it, it.days.length);
}
