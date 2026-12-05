// Optional full-frame designed card shown before any template. The picture is a client asset from the work
// order; the words on it are declared with it, so they join the caption / SRT red-line scan, and the worker
// checks the declared words against the picture before rendering.
import { z } from 'zod';
import { formatZodIssues, relFile, text } from './schema.ts';
import { FPS } from './timing.ts';

/** Reserved key that carries the opener in the render input props. */
export const OPENER_KEY = '__opener';

/** Shortest and longest time the card may be held, in seconds. */
export const MIN_OPENER_SEC = 0.5;
export const MAX_OPENER_SEC = 4;

/** Most text lines a card may declare. */
export const MAX_OPENER_LINES = 12;

/** Still-image formats a card may use. */
export const OPENER_EXTS = ['.png', '.jpg', '.jpeg'];

/** Templates whose cuts follow the music, so the music may never be moved against the picture. */
export const BEAT_SYNCED_TEMPLATES = ['list', 'montage'];

export const OpenerSchema = z
  .object({
    image: relFile('开场卡图片', OPENER_EXTS),
    seconds: z
      .number()
      .min(MIN_OPENER_SEC, { message: `开场卡停留必须在 ${MIN_OPENER_SEC} 到 ${MAX_OPENER_SEC} 秒之间` })
      .max(MAX_OPENER_SEC, { message: `开场卡停留必须在 ${MIN_OPENER_SEC} 到 ${MAX_OPENER_SEC} 秒之间` }),
    /** Every line of wording painted on the card, in reading order. */
    lines: z
      .array(text(80))
      .min(1, { message: '开场卡必须逐行写出图上的文字' })
      .max(MAX_OPENER_LINES, { message: `开场卡文字最多 ${MAX_OPENER_LINES} 行` }),
  })
  .strict();

export type Opener = z.infer<typeof OpenerSchema>;

export function parseOpener(input: unknown): Opener {
  const result = OpenerSchema.safeParse(input);
  if (!result.success) {
    throw new Error('开场卡校验失败：\n' + formatZodIssues(result.error));
  }
  return result.data;
}

export function openerFrames(opener: Pick<Opener, 'seconds'>): number {
  return Math.round(opener.seconds * FPS);
}

export interface OpenerMusicPlan {
  /** Video frame at which the track starts playing. */
  fromFrame: number;
  /** Position in the track (frames) played at `fromFrame`. */
  trackStartFrame: number;
}

/**
 * Where the music sits once the card is put in front of a template.
 * - When the order starts the track late enough, the card uses the music just before that point: the track is
 *   continuous and every template frame hears exactly what it heard without a card.
 * - Otherwise a beat-synced template keeps its sync and the card is silent until the track can start.
 * - Otherwise the track simply starts with the card.
 */
export function openerMusicPlan(template: string, frames: number, musicStartSec: number | undefined): OpenerMusicPlan {
  const start = Math.round((musicStartSec ?? 0) * FPS);
  if (start >= frames) return { fromFrame: 0, trackStartFrame: start - frames };
  if (BEAT_SYNCED_TEMPLATES.includes(template)) return { fromFrame: frames - start, trackStartFrame: 0 };
  return { fromFrame: 0, trackStartFrame: start };
}
