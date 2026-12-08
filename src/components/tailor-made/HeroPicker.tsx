'use client';

import { useMemo, useState } from 'react';
import {
  filterHeroChoices,
  groupHeroChoices,
  heroGroupOf,
  type HeroChoice,
} from '@/lib/tailor-made/hero-groups';

export const AUTO_HERO = 'auto';

/**
 * 换封面：缩略图点选 + 按地区筛选 + 搜索。
 *
 * 图库已经五十多张，全铺开要一路往下翻。打开时先停在当前封面所在的地区，
 * 上面一排地区按钮切换，输入框直接搜（搜索跨所有地区）。
 * 地区从图名「北京 · 胡同」的前半段自动来，加新图不用改这里。
 *
 * Tailor-made 行程单和确认单共用这一个面板；确认单多一个「自动（按行程选）」。
 */
export default function HeroPicker({
  clientId,
  choices,
  current,
  onPick,
  status,
  allowAuto = false,
  isAuto = false,
}: {
  clientId: string;
  choices: HeroChoice[];
  /** the picture currently shown on the cover (for auto: the one the system picked) */
  current: string | null;
  onPick: (name: string) => void;
  /** overrides the "系统选了「…」" line */
  status?: string;
  allowAuto?: boolean;
  isAuto?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const groups = useMemo(() => groupHeroChoices(choices), [choices]);
  const currentLabel = choices.find((c) => c.name === current)?.label ?? current;
  const shown = filterHeroChoices(choices, group, query);
  const thumbUrl = (name: string) =>
    `/api/clients/${clientId}/tailor-made/heroes?thumb=${encodeURIComponent(name)}`;

  const toggle = () => {
    if (!open) {
      // land on the current picture's place; everything if there is none
      const label = choices.find((c) => c.name === current)?.label;
      setGroup(label ? heroGroupOf(label) : null);
      setQuery('');
    }
    setOpen((v) => !v);
  };
  const pick = (name: string) => { onPick(name); setOpen(false); };

  const chip = (key: string | null, text: string, count: number) => {
    const active = !query.trim() && group === key;
    return (
      <button
        key={key ?? '__all'}
        type="button"
        onClick={() => { setGroup(key); setQuery(''); }}
        aria-pressed={active}
        className={`rounded-full px-2.5 py-1 text-[11px] leading-none ring-1 transition ${
          active
            ? 'bg-me-charcoal text-white ring-me-charcoal'
            : 'bg-white text-me-charcoal/75 ring-black/10 hover:ring-black/30'
        }`}
      >
        {text}<span className="ml-1 opacity-60">{count}</span>
      </button>
    );
  };

  return (
    <div className="mt-3 border-t border-black/5 pt-3">
      <div className="flex flex-wrap items-center gap-3">
        {current && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumbUrl(current)}
            alt=""
            className="h-10 w-16 rounded-md object-cover ring-1 ring-black/10"
          />
        )}
        <span className="text-xs text-me-charcoal/55">
          封面：
          {status
            ? <strong className="ml-1 text-me-charcoal/80">{status}</strong>
            : current
              ? <strong className="ml-1 text-me-charcoal/80">系统选了「{currentLabel}」</strong>
              : <span className="ml-1">默认</span>}
        </span>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="rounded-md border border-black/15 px-2.5 py-1 text-xs text-me-charcoal/80 hover:bg-me-ivory"
        >
          {open ? '收起' : '换一张…'}
        </button>
      </div>

      {open && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜地名，如 京都 / Kyoto"
              aria-label="搜索封面图"
              className="mr-1 w-44 rounded-md border border-black/15 bg-white px-2 py-1 text-xs"
            />
            {chip(null, '全部', choices.length)}
            {groups.map((g) => chip(g.key, g.key, g.count))}
          </div>

          {shown.length === 0 ? (
            <p className="py-6 text-center text-xs text-me-charcoal/50">没有找到「{query.trim()}」，换个词试试</p>
          ) : (
            <ul className="grid max-h-[22rem] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 lg:grid-cols-5">
              {allowAuto && !query.trim() && (
                <li>
                  <button
                    type="button"
                    onClick={() => pick(AUTO_HERO)}
                    aria-pressed={isAuto}
                    className={`flex aspect-[8/5] w-full items-center justify-center rounded-lg bg-me-ivory px-2 text-center text-[11px] text-me-charcoal/75 ring-1 transition ${
                      isAuto ? 'ring-2 ring-me-ochre' : 'ring-black/10 hover:ring-black/30'
                    }`}
                  >
                    自动（按行程选）
                  </button>
                </li>
              )}
              {shown.map((c) => {
                const selected = !isAuto && c.name === current;
                return (
                  <li key={c.name}>
                    <button
                      type="button"
                      onClick={() => pick(c.name)}
                      aria-pressed={selected}
                      className={`group block w-full overflow-hidden rounded-lg bg-white text-left ring-1 transition ${
                        selected ? 'ring-2 ring-me-ochre' : 'ring-black/10 hover:ring-black/30'
                      }`}
                    >
                      <span className="block aspect-[8/5] overflow-hidden bg-me-ivory">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={thumbUrl(c.name)}
                          alt={c.label}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      </span>
                      <span className="block truncate px-2 py-1.5 text-[11px] leading-tight text-me-charcoal/75">
                        {c.label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
