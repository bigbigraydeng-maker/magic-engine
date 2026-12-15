import { z } from 'zod';
import { resolveFramePlan } from './frame.ts';
import { FPS } from './timing.ts';
import { enrichTestimonialMontage } from './montage-testimonial.ts';

export { enrichTestimonialMontage, isSinglePersonTestimonial, pickTestimonialHookLine } from './montage-testimonial.ts';
import {
  HEX_COLOR,
  CLIP_EXTS,
  LOGO_EXTS,
  MUSIC_EXTS,
  relFile,
  text,
  formatZodIssues,
  musicGainSchema,
  frameSchema,
} from './schema.ts';

/** Allowed clip kinds for the montage pool. */
export const CLIP_KINDS = ['aerial', 'street', 'person', 'detail'] as const;
/** Allowed word background styles. */
export const WORD_BGS = ['black', 'brand', 'white'] as const;
/** Minimum number of words. */
export const MONTAGE_MIN_WORDS = 10;
/** Maximum number of words. */
export const MONTAGE_MAX_WORDS = 30;
/** Minimum number of clips in the pool. */
export const MONTAGE_MIN_CLIPS = 8;
/** Minimum number of distinct clip kinds. */
export const MONTAGE_MIN_KINDS = 3;
/** Maximum total video length in seconds. */
export const MONTAGE_MAX_SECONDS = 20;
/** Frame shift applied to every beat after the first for sync. */
export const MONTAGE_SYNC_SHIFT_FRAMES = 2;
/** Number of beats the logo stays on screen at the end. */
export const MONTAGE_LOGO_BEATS = 2;
/** Minimum total frames for a montage. */
export const MONTAGE_MIN_TOTAL_FRAMES = 60;
/** Shortest allowed gap between two beats; fast bars halve it. */
export const MONTAGE_MIN_BEAT_GAP_SEC = 0.25;
/** Photosensitivity cap: most flashes allowed in any one second. */
export const MONTAGE_MAX_FLASHES_PER_SEC = 3;
/** Max total seconds for a narrated montage. */
export const MONTAGE_NARRATED_MAX_SECONDS = 45;
/** Max total beats for a narrated montage. */
export const MONTAGE_NARRATED_MAX_TOTAL_BEATS = 96;
/** Min clips in the pool for a narrated montage. */
export const MONTAGE_NARRATED_MIN_CLIPS = 4;
/** Max characters in a caption. */
export const MONTAGE_CAPTION_MAX_CHARS = 64;
/** Max beats a caption can span. */
export const MONTAGE_CAPTION_MAX_BEATS = 16;
/** Extra tail after content beats for narrated end cards (2 s at 30 fps). */
export const MONTAGE_NARRATED_END_PAD_FRAMES = 60;
/** Buffer frames reserved when checking clip length against a shot. */
export const MONTAGE_SHOT_BUFFER_FRAMES = 2;
/** Slowest allowed playback rate when stretching a short clip. */
export const MONTAGE_MIN_PLAYBACK_RATE = 0.8;
/** Max hold (freeze + push-in) extension when a shot is still short. */
export const MONTAGE_MAX_HOLD_FRAMES = Math.round(1.5 * FPS);
/** Minimum supplement segment length; shorter flashes fall through to slowdown/hold. */
export const MONTAGE_MIN_SUPPLEMENT_FRAMES = Math.round(0.5 * FPS);

const SLUG = z
  .string()
  .regex(/^[a-z0-9-]{1,24}$/, { message: '标签只能是小写字母、数字和连字符' });

const VOICEOVER = z
  .object({
    file: relFile('配音文件', MUSIC_EXTS),
    gain: z
      .number()
      .finite()
      .min(0.5, { message: '配音音量必须在 0.5 到 2 之间' })
      .max(2, { message: '配音音量必须在 0.5 到 2 之间' }),
    duckMusicTo: z
      .number()
      .finite()
      .min(0.05, { message: '压低后的音乐音量必须在 0.05 到 1 之间' })
      .max(1, { message: '压低后的音乐音量必须在 0.05 到 1 之间' }),
  })
  .strict();

const SHOT = z
  .object({
    clip: z.number().int().min(0, { message: '镜头序号必须是非负整数' }),
    beats: z
      .number()
      .int()
      .min(1, { message: '每个镜头 1 到 16 拍' })
      .max(16, { message: '每个镜头 1 到 16 拍' }),
    startSec: z.number().finite().min(0).max(60).optional(),
  })
  .strict();

const WORD = z
  .object({
    at: z.number().int().min(0, { message: '词的起始拍必须是非负整数' }),
    beats: z
      .number()
      .int()
      .min(1, { message: '词的持续拍数必须是 1 到 16' })
      .max(MONTAGE_CAPTION_MAX_BEATS, { message: '词的持续拍数必须是 1 到 16' }),
    text: text(MONTAGE_CAPTION_MAX_CHARS),
    bg: z.enum(WORD_BGS),
    rot: z
      .number()
      .int()
      .min(-4, { message: '旋转角度必须在 -4 到 4 之间' })
      .max(4, { message: '旋转角度必须在 -4 到 4 之间' }),
    clipTag: SLUG.optional(),
  })
  .strict();

const CLIP = z
  .object({
    file: relFile('镜头文件', CLIP_EXTS),
    tag: SLUG,
    kind: z.enum(CLIP_KINDS),
    source: z.enum(['own', 'stock', 'ai']),
    lenFrames: z
      .number()
      .int()
      .min(30, { message: '镜头长度必须是 30 到 900 帧' })
      .max(900, { message: '镜头长度必须是 30 到 900 帧' }),
    luma: z
      .number()
      .min(1, { message: '亮度必须在 1 到 255 之间' })
      .max(255, { message: '亮度必须在 1 到 255 之间' })
      .optional(),
  })
  .strict();

const MontageBaseSchema = z
  .object({
    brandColor: z.string().regex(HEX_COLOR, {
      message: '颜色必须是 #RRGGBB 十六进制',
    }),
    logoFile: relFile('logo 文件', LOGO_EXTS),
    frame: frameSchema.optional(),
    musicFile: relFile('音乐文件', MUSIC_EXTS),
    musicGain: musicGainSchema,
    beats: z.array(z.number().finite().min(0).max(120)).max(120),
    totalBeats: z
      .number()
      .int()
      .min(16, { message: '总拍数必须是 16 到 96' })
      .max(MONTAGE_NARRATED_MAX_TOTAL_BEATS, {
        message: '总拍数必须是 16 到 96',
      }),
    fastBars: z.array(z.number().int().min(0)),
    placeTerms: z.array(z.string().min(1).max(24)).max(30),
    words: z
      .array(WORD)
      .min(1, { message: '词数量最少 1 个' })
      .max(MONTAGE_MAX_WORDS, {
        message: `词数量最多 ${MONTAGE_MAX_WORDS} 个`,
      }),
    clips: z
      .array(CLIP)
      .min(MONTAGE_NARRATED_MIN_CLIPS, {
        message: `镜头池最少 ${MONTAGE_NARRATED_MIN_CLIPS} 个`,
      })
      .max(24, { message: '镜头池最多 24 个' }),
    logoMode: z
      .enum(['last_beats', 'always'], {
        message: 'logoMode 只能是 last_beats 或 always',
      })
      .optional(),
    voiceover: VOICEOVER.optional(),
    shots: z.array(SHOT).max(40).optional(),
  })
  .strict();

type MontageBase = z.infer<typeof MontageBaseSchema>;

/** True when the props use the narrated (voiceover) mode. */
export function isNarrated(props: { voiceover?: unknown }): boolean {
  return props.voiceover !== undefined;
}

/** Re-impose old limits for non-narrated props, or narrated-only rules. */
function checkModeLimits(val: MontageBase, ctx: z.RefinementCtx): void {
  if (!isNarrated(val)) {
    val.words.forEach((w, i) => {
      if (w.text.length > 12) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i, 'text'],
          message: '文字太长（最多 12 个字符）',
        });
      }
      if (w.beats > 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i, 'beats'],
          message: '词的持续拍数必须是 1 到 3',
        });
      }
    });
    if (val.totalBeats > 64) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalBeats'],
        message: '总拍数必须是 16 到 64',
      });
    }
    if (val.fastBars.length < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fastBars'],
        message: '快切小节至少要有一个',
      });
    }
    if (val.words.length < MONTAGE_MIN_WORDS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['words'],
        message: `词数量最少 ${MONTAGE_MIN_WORDS} 个`,
      });
    }
    if (val.clips.length < MONTAGE_MIN_CLIPS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clips'],
        message: `镜头池最少 ${MONTAGE_MIN_CLIPS} 个`,
      });
    }
    if (val.shots !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shots'],
        message: 'shots 只能和 voiceover 一起用（配音版）',
      });
    }
    return;
  }
  if (val.shots === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['shots'],
      message: '配音版必须写 shots（逐个镜头的拍数）',
    });
  }
  if (val.fastBars.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fastBars'],
      message: '配音版不用快切，fastBars 必须是空数组',
    });
  }
  const first = val.words[0];
  if (first !== undefined && first.at !== 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['words', 0],
      message: '配音版第一条字幕必须从第 0 拍开始',
    });
  }
}

/** Validate beats ordering, count and total duration. */
function checkBeats(val: MontageBase, ctx: z.RefinementCtx): void {
  const beats = val.beats;
  let increasing = true;
  for (let i = 1; i < beats.length; i++) {
    if (beats[i] <= beats[i - 1]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['beats'],
        message: '节拍必须严格递增',
      });
      increasing = false;
      break;
    }
  }
  if (increasing) {
    const last = Math.min(beats.length - 1, val.totalBeats);
    for (let i = 1; i <= last; i++) {
      const gap = beats[i] - beats[i - 1];
      if (gap < MONTAGE_MIN_BEAT_GAP_SEC) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['beats'],
          message: `节拍间隔太近：第 ${i} 拍与上一拍只差 ${gap.toFixed(3)} 秒（至少 ${MONTAGE_MIN_BEAT_GAP_SEC} 秒）`,
        });
        break;
      }
    }
  }
  const needed = val.totalBeats + 1;
  if (beats.length < needed) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['beats'],
      message: `节拍数量不够：需要 ${needed} 个，现在只有 ${beats.length} 个`,
    });
    return;
  }
  const limit = isNarrated(val)
    ? MONTAGE_NARRATED_MAX_SECONDS
    : MONTAGE_MAX_SECONDS;
  if (beats[val.totalBeats] > limit) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['beats'],
      message: `成片总时长不能超过 ${limit} 秒`,
    });
  }
}

/** Validate fastBars uniqueness and range. */
function checkFastBars(val: MontageBase, ctx: z.RefinementCtx): void {
  const limit = Math.floor(val.totalBeats / 4);
  const seen = new Set<number>();
  for (const bar of val.fastBars) {
    if (seen.has(bar)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fastBars'],
        message: `快切小节重复：${bar}`,
      });
      return;
    }
    seen.add(bar);
    if (bar >= limit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fastBars'],
        message: `快切小节 ${bar} 超出范围（必须小于 ${limit}）`,
      });
    }
  }
}

/** Validate word ordering, first-word rule and coverage. */
function checkWords(val: MontageBase, ctx: z.RefinementCtx): void {
  const words = val.words;
  const first = words[0];
  if (first !== undefined && !isNarrated(val)) {
    const okText = /^\d/.test(first.text) || /[?？]$/.test(first.text);
    if (first.at !== 0 || !okText) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['words', 0],
        message:
          '第一个词必须从第 0 拍开始，且是数字或问句（不许用风景空镜/普通词起手）',
      });
    }
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.at + w.beats > val.totalBeats) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['words', i],
        message: `词「${w.text}」超出总拍数`,
      });
    }
    if (i > 0) {
      const prev = words[i - 1];
      if (w.at < prev.at) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i],
          message: '词必须按起始拍排序',
        });
      } else if (prev.at + prev.beats > w.at) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i],
          message: `词「${w.text}」与上一个词重叠`,
        });
      }
    }
  }
}

/** Validate clip kinds diversity and file uniqueness. */
function checkClips(val: MontageBase, ctx: z.RefinementCtx): void {
  const kinds = new Set<string>();
  const files = new Set<string>();
  for (const clip of val.clips) {
    kinds.add(clip.kind);
    if (files.has(clip.file)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clips'],
        message: `镜头文件重复：${clip.file}`,
      });
      return;
    }
    files.add(clip.file);
  }
  if (!isNarrated(val) && kinds.size < MONTAGE_MIN_KINDS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['clips'],
      message: '镜头池至少要有 3 种类型',
    });
  }
}

/** Validate word clipTags: existence in the pool, place-name binding and tag coverage. */
function checkWordTags(val: MontageBase, ctx: z.RefinementCtx): void {
  const tags = new Set(val.clips.map((c) => c.tag));
  const tagCounts = new Map<string, number>();
  for (const clip of val.clips) {
    tagCounts.set(clip.tag, (tagCounts.get(clip.tag) ?? 0) + 1);
  }
  const terms = val.placeTerms.map((t) => t.toLowerCase());
  val.words.forEach((w, i) => {
    if (w.clipTag !== undefined) {
      if (!tags.has(w.clipTag)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i],
          message: `词「${w.text}」要求的镜头标签「${w.clipTag}」在镜头池里不存在`,
        });
      } else if (!isNarrated(val) && (tagCounts.get(w.clipTag) ?? 0) < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['words', i],
          message: `镜头标签「${w.clipTag}」只有 1 条镜头，连续使用会重复，至少要 2 条`,
        });
      }
      return;
    }
    const lower = w.text.toLowerCase();
    const term = terms.find((t) => lower.includes(t));
    if (term !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['words', i],
        message: `词「${w.text}」含地名「${term}」，必须绑定镜头标签（clipTag）`,
      });
    }
  });
}

/** Validate narrated shots: beat sum, clip range, adjacency and tag binding. */
function checkShots(val: MontageBase, ctx: z.RefinementCtx): void {
  const shots = val.shots;
  if (shots === undefined) {
    return;
  }
  let sum = 0;
  for (const shot of shots) {
    sum += shot.beats;
  }
  if (sum !== val.totalBeats) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['shots'],
      message: `镜头拍数合计 ${sum}，必须等于总拍数 ${val.totalBeats}`,
    });
  }
  shots.forEach((shot, i) => {
    if (shot.clip >= val.clips.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shots', i, 'clip'],
        message: `第 ${i + 1} 个镜头的序号 ${shot.clip} 超出镜头池`,
      });
    }
    if (i > 0 && shot.clip === shots[i - 1].clip) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shots', i, 'clip'],
        message: `第 ${i + 1} 个镜头和上一个用了同一条素材`,
      });
    }
  });
  // Beat ranges of each shot.
  const ranges: { from: number; to: number }[] = [];
  let beat = 0;
  for (const shot of shots) {
    ranges.push({ from: beat, to: beat + shot.beats });
    beat += shot.beats;
  }
  for (const w of val.words) {
    if (w.clipTag === undefined) {
      continue;
    }
    const tag = w.clipTag;
    const wFrom = w.at;
    const wTo = w.at + w.beats;
    shots.forEach((shot, j) => {
      const r = ranges[j];
      const overlaps = r.from < wTo && wFrom < r.to;
      if (!overlaps) {
        return;
      }
      const clip = val.clips[shot.clip];
      if (clip !== undefined && clip.tag !== tag) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shots', j, 'clip'],
          message: `字幕「${w.text}」绑定了标签「${tag}」，但第 ${j + 1} 个镜头不是这个标签的素材`,
        });
      }
    });
  }
}

/** Schema for the montage quick-cut video template props. */
export const MontageReelPropsSchema = MontageBaseSchema.superRefine(
  (val, ctx) => {
    checkModeLimits(val, ctx);
    checkBeats(val, ctx);
    checkFastBars(val, ctx);
    checkWords(val, ctx);
    checkClips(val, ctx);
    checkWordTags(val, ctx);
    checkShots(val, ctx);
  },
);

/** Inferred props type for the montage template. */
export type MontageReelProps = z.infer<typeof MontageReelPropsSchema>;

/** One word entry in the montage. */
export type MontageWord = z.infer<typeof WORD>;

/** One clip entry in the montage pool. */
export type MontageClip = z.infer<typeof CLIP>;

/** One shot entry in a narrated montage. */
export type MontageShot = z.infer<typeof SHOT>;

/** Parse and validate unknown input, throwing a readable error on failure. */
export function parseMontageReelProps(input: unknown): MontageReelProps {
  const result = MontageReelPropsSchema.safeParse(input);
  if (!result.success) {
    throw new Error('props 校验失败：\n' + formatZodIssues(result.error));
  }
  return result.data;
}

/** Collect the de-duplicated list of every referenced asset file name. */
export function collectMontageAssetFiles(props: MontageReelProps): string[] {
  const files: string[] = [props.logoFile, props.musicFile];
  if (props.voiceover !== undefined) {
    files.push(props.voiceover.file);
  }
  for (const clip of props.clips) {
    files.push(clip.file);
  }
  return Array.from(new Set(files));
}

/**
 * Frame number of beat `i`, with a sync shift for every beat after the first.
 * Beat 0 is always frame 0: the music's first beat usually lands after t=0, and the video
 * must open on its first word and clip from the very first frame, never on black.
 */
export function montageFrameOf(beats: readonly number[], i: number): number {
  if (i === 0) {
    return 0;
  }
  return Math.round(Math.max(0, beats[i]) * FPS) + MONTAGE_SYNC_SHIFT_FRAMES;
}

function narratedEndPadFrames(props: MontageReelProps): number {
  if (!isNarrated(props)) {
    return 0;
  }
  const plan = resolveFramePlan('montage', props as Record<string, unknown>);
  return plan.endCard ? MONTAGE_NARRATED_END_PAD_FRAMES : 0;
}

/** Compute total frames and the logo start frame for a montage. */
export function computeMontageTiming(
  props: Pick<MontageReelProps, 'beats' | 'totalBeats' | 'logoMode'> &
    Partial<Pick<MontageReelProps, 'voiceover' | 'frame'>>,
): { totalFrames: number; logoFrom: number; contentFrames: number } {
  const contentFrames = montageFrameOf(props.beats, props.totalBeats);
  const pad = narratedEndPadFrames(props as MontageReelProps);
  const totalFrames = contentFrames + pad;
  if (totalFrames < MONTAGE_MIN_TOTAL_FRAMES) {
    throw new Error(
      `成片太短：只有 ${totalFrames} 帧，至少需要 ${MONTAGE_MIN_TOTAL_FRAMES} 帧`,
    );
  }
  let prev = montageFrameOf(props.beats, 0);
  for (let i = 1; i <= props.totalBeats; i++) {
    const cur = montageFrameOf(props.beats, i);
    if (cur <= prev) {
      throw new Error(`节拍帧必须严格递增：第 ${i} 拍与上一拍太近`);
    }
    prev = cur;
  }
  const logoFrom =
    props.logoMode === 'always'
      ? 0
      : montageFrameOf(props.beats, props.totalBeats - MONTAGE_LOGO_BEATS);
  return { totalFrames, logoFrom, contentFrames };
}

/** One rendered montage segment. */
export interface MontageSegment {
  from: number;
  dur: number;
  clip: number;
  start: number;
  bw: boolean;
  down: boolean;
  /** Video speed; values below 1 stretch the clip (Remotion playbackRate). */
  playbackRate?: number;
  /** Hold the last source frame with a light push-in. */
  freezeZoom?: boolean;
}

/** Deterministic pseudo-random number in [0, 1) from an integer seed. */
export function rnd(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

/** Find the word covering beat `i`, if any. */
function wordAtBeat(
  words: readonly MontageWord[],
  i: number,
): MontageWord | undefined {
  return words.find((w) => w.at <= i && i < w.at + w.beats);
}

/** Indices of clips matching a predicate. */
function indicesOf(
  clips: readonly MontageClip[],
  pred: (c: MontageClip) => boolean,
): number[] {
  const out: number[] = [];
  clips.forEach((c, idx) => {
    if (pred(c)) {
      out.push(idx);
    }
  });
  return out;
}

/** Mutable rotation counters used while building segments. */
interface Rotations {
  tagged: Map<string, number>;
  person: number;
  general: number;
}

/** Pick a clip index from candidates, avoiding the previous clip when possible. */
function pickClip(
  candidates: number[],
  rotation: number,
  prevClip: number,
): number {
  let idx = candidates[rotation % candidates.length];
  if (idx === prevClip && candidates.length > 1) {
    idx = candidates[(rotation + 1) % candidates.length];
  }
  return idx;
}

/** Choose the candidate clip indices for one segment. */
function candidatesFor(
  props: MontageReelProps,
  beat: number,
  k: number,
): { candidates: number[]; key: string } {
  const word = wordAtBeat(props.words, beat);
  if (word !== undefined && word.clipTag !== undefined) {
    const tag = word.clipTag;
    return {
      candidates: indicesOf(props.clips, (c) => c.tag === tag),
      key: `tag:${tag}`,
    };
  }
  if (k % 3 === 2) {
    const persons = indicesOf(props.clips, (c) => c.kind === 'person');
    if (persons.length > 0) {
      return { candidates: persons, key: 'person' };
    }
  }
  return {
    candidates: props.clips.map((_, idx) => idx),
    key: 'general',
  };
}

/** Read and bump the rotation counter for a candidate-list key. */
function bumpRotation(rot: Rotations, key: string): number {
  if (key === 'person') {
    const v = rot.person;
    rot.person += 1;
    return v;
  }
  if (key === 'general') {
    const v = rot.general;
    rot.general += 1;
    return v;
  }
  const v = rot.tagged.get(key) ?? 0;
  rot.tagged.set(key, v + 1);
  return v;
}

/** Build one segment for a beat part. */
function makeSegment(
  props: MontageReelProps,
  beat: number,
  part: number,
  parts: number,
  k: number,
  prevClip: number,
  rot: Rotations,
): MontageSegment {
  const f0 = montageFrameOf(props.beats, beat);
  const f1 = montageFrameOf(props.beats, beat + 1);
  const a = f0 + Math.round(((f1 - f0) * part) / parts);
  const b = f0 + Math.round(((f1 - f0) * (part + 1)) / parts);
  const dur = b - a;
  if (dur < 1) {
    throw new Error(`片段太短：第 ${beat} 拍第 ${part} 段只有 ${dur} 帧`);
  }
  const { candidates, key } = candidatesFor(props, beat, k);
  const rotation = bumpRotation(rot, key);
  const clip = pickClip(candidates, rotation, prevClip);
  const need = dur + 2;
  const len = props.clips[clip].lenFrames;
  const start = Math.floor(rnd(k + 3) * Math.max(1, len - need));
  const bar = Math.floor(beat / 4);
  return {
    from: a,
    dur,
    clip,
    start,
    bw: bar % 3 === 2,
    down: beat % 4 === 0 && part === 0,
  };
}

/** Largest number of flash frames falling inside any one-second window. */
export function maxFlashesPerSecond(
  segments: readonly MontageSegment[],
): number {
  const flashes = segments.filter((s) => s.down).map((s) => s.from);
  let worst = 0;
  for (const start of flashes) {
    let count = 0;
    for (const f of flashes) {
      if (f - start >= 0 && f - start < FPS) {
        count += 1;
      }
    }
    if (count > worst) {
      worst = count;
    }
  }
  return worst;
}

/**
 * Frame intervals during which the music is ducked under the voiceover: one per caption.
 * The last interval runs to the end of the reel, so the music stays low through the tail and the
 * fade-out instead of jumping back to full volume once the voice stops.
 */
export function narrationDuckIntervals(props: MontageReelProps, totalFrames: number): Array<[number, number]> {
  const out = props.words.map((w): [number, number] => [montageFrameOf(props.beats, w.at), montageFrameOf(props.beats, w.at + w.beats)]);
  if (out.length > 0) {
    const last = out[out.length - 1];
    last[1] = Math.max(last[1], totalFrames);
  }
  return out;
}

function pickSupplementClip(
  props: MontageReelProps,
  shotClip: number,
  prevClip: number,
  shotIndex: number,
): number | null {
  const base = props.clips[shotClip];
  const pool = indicesOf(props.clips, (c) => c.kind === base.kind).filter(
    (i) => i !== shotClip && i !== prevClip,
  );
  if (pool.length === 0) {
    return null;
  }
  return pool[shotIndex % pool.length];
}

function buildNarratedShotSegments(
  props: MontageReelProps,
  shot: MontageShot,
  shotIndex: number,
  from: number,
  dur: number,
  prevClip: number,
): MontageSegment[] {
  const start = Math.round((shot.startSec ?? 0) * FPS);
  const clipIdx = shot.clip;
  const len = props.clips[clipIdx].lenFrames;
  const need = start + dur + MONTAGE_SHOT_BUFFER_FRAMES;
  if (need <= len) {
    return [{ from, dur, clip: clipIdx, start, bw: false, down: false }];
  }

  const supplement = pickSupplementClip(props, clipIdx, prevClip, shotIndex);
  if (supplement !== null) {
    const avail1 = len - start - MONTAGE_SHOT_BUFFER_FRAMES;
    const supLen = props.clips[supplement].lenFrames;
    let dur1 = Math.max(1, Math.min(dur - 1, avail1));
    let dur2 = dur - dur1;
    if (dur2 < MONTAGE_MIN_SUPPLEMENT_FRAMES) {
      const maxDur1 = Math.min(avail1, dur - MONTAGE_MIN_SUPPLEMENT_FRAMES);
      if (maxDur1 >= 1) {
        dur1 = maxDur1;
        dur2 = dur - dur1;
      }
    }
    if (
      dur2 >= MONTAGE_MIN_SUPPLEMENT_FRAMES &&
      dur1 + dur2 === dur &&
      dur2 + MONTAGE_SHOT_BUFFER_FRAMES <= supLen
    ) {
      return [
        { from, dur: dur1, clip: clipIdx, start, bw: false, down: false },
        {
          from: from + dur1,
          dur: dur2,
          clip: supplement,
          start: 0,
          bw: false,
          down: false,
        },
      ];
    }
  }

  const sourceAvail = Math.max(0, len - start - MONTAGE_SHOT_BUFFER_FRAMES);
  const rate = Math.max(
    MONTAGE_MIN_PLAYBACK_RATE,
    sourceAvail / Math.max(1, dur),
  );
  const sourceNeeded = dur * rate;
  if (sourceNeeded <= sourceAvail) {
    return [
      {
        from,
        dur,
        clip: clipIdx,
        start,
        bw: false,
        down: false,
        playbackRate: rate < 0.999 ? rate : undefined,
      },
    ];
  }

  const videoDur = Math.min(
    dur,
    Math.floor(sourceAvail / MONTAGE_MIN_PLAYBACK_RATE),
  );
  const holdDur = dur - videoDur;
  if (holdDur > MONTAGE_MAX_HOLD_FRAMES) {
    const shortBy = holdDur - MONTAGE_MAX_HOLD_FRAMES;
    throw new Error(
      `第 ${shotIndex + 1} 个镜头素材不够长：还差 ${shortBy} 帧（已用同类型补镜、放慢到 ${MONTAGE_MIN_PLAYBACK_RATE}x、定格最多 ${MONTAGE_MAX_HOLD_FRAMES} 帧）`,
    );
  }
  const segments: MontageSegment[] = [];
  if (videoDur > 0) {
    segments.push({
      from,
      dur: videoDur,
      clip: clipIdx,
      start,
      bw: false,
      down: false,
      playbackRate:
        videoDur < dur ? MONTAGE_MIN_PLAYBACK_RATE : undefined,
    });
  }
  if (holdDur > 0) {
    const freezeAt = Math.max(0, len - MONTAGE_SHOT_BUFFER_FRAMES - 1);
    segments.push({
      from: from + videoDur,
      dur: holdDur,
      clip: clipIdx,
      start: freezeAt,
      bw: false,
      down: false,
      freezeZoom: true,
    });
  }
  return segments;
}

/** Build the deterministic list of montage segments. */
export function buildMontageSegments(props: MontageReelProps): MontageSegment[] {
  const enriched = enrichTestimonialMontage(props);
  const out: MontageSegment[] = [];
  if (isNarrated(enriched) && enriched.shots !== undefined) {
    let beat = 0;
    let prevClip = -1;
    enriched.shots.forEach((shot, i) => {
      const from = montageFrameOf(enriched.beats, beat);
      const to = montageFrameOf(enriched.beats, beat + shot.beats);
      const dur = to - from;
      if (dur < 1) {
        throw new Error(`第 ${i + 1} 个镜头太短`);
      }
      const parts = buildNarratedShotSegments(
        enriched,
        shot,
        i,
        from,
        dur,
        prevClip,
      );
      for (const part of parts) {
        out.push(part);
        prevClip = part.clip;
      }
      beat += shot.beats;
    });
    return out;
  }
  const rot: Rotations = { tagged: new Map(), person: 0, general: 0 };
  let prevClip = -1;
  let k = 0;
  for (let beat = 0; beat < props.totalBeats; beat++) {
    const bar = Math.floor(beat / 4);
    const parts = props.fastBars.includes(bar) ? 2 : 1;
    for (let part = 0; part < parts; part++) {
      const seg = makeSegment(props, beat, part, parts, k, prevClip, rot);
      out.push(seg);
      prevClip = seg.clip;
      k += 1;
    }
  }
  const worst = maxFlashesPerSecond(out);
  if (worst > MONTAGE_MAX_FLASHES_PER_SEC) {
    throw new Error(
      `闪白太密：任意 1 秒内最多 ${MONTAGE_MAX_FLASHES_PER_SEC} 次，现在有 ${worst} 次`,
    );
  }
  return out;
}

/** One recipe column the template cannot satisfy for a given set of props. */
export interface RecipeGap {
  column: string;
  status: '未满足';
  reason: string;
}

/** Recipe columns the montage cannot satisfy for these props. */
export function recipeGapsOf(props: MontageReelProps): RecipeGap[] {
  const gaps: RecipeGap[] = [];
  if (!props.clips.some((c) => c.kind === 'person')) {
    gaps.push({
      column: '真人出镜/自拍感',
      status: '未满足',
      reason: '镜头池里没有真人镜头',
    });
  }
  if (!props.clips.some((c) => c.source === 'own')) {
    gaps.push({
      column: '真实感',
      status: '未满足',
      reason: '镜头池里没有自有素材（全部是库存或 AI）',
    });
  }
  return gaps;
}
