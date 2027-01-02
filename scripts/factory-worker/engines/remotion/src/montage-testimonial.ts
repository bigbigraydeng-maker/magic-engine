import {
  isNarrated,
  montageFrameOf,
  type MontageReelProps,
  type MontageShot,
  type MontageWord,
} from './montage.ts';
import { FPS } from './timing.ts';
import type { FrameConfig } from './frame.ts';

const HI_INTRO = /^hi[,!]?\s+i['']?m\b/i;
const PERSON_MAX_BEATS = 4;
const BROLL_BEATS = 2;
const PERSON_CHUNK_BEATS = 3;

function isPersonClip(props: MontageReelProps, clipIndex: number): boolean {
  return props.clips[clipIndex]?.kind === 'person';
}

/**
 * Interview / 口碑: every shot is a person clip, and either the pool is all person
 * (multi-take same talent) or the pool has one person clip used for every shot.
 */
export function isSinglePersonTestimonial(props: MontageReelProps): boolean {
  if (!isNarrated(props) || props.shots === undefined || props.shots.length === 0) {
    return false;
  }
  if (!props.shots.every((s) => isPersonClip(props, s.clip))) {
    return false;
  }
  if (props.clips.every((c) => c.kind === 'person')) {
    return true;
  }
  const personIndexes = props.clips
    .map((c, i) => (c.kind === 'person' ? i : -1))
    .filter((i) => i >= 0);
  if (personIndexes.length !== 1) {
    return false;
  }
  const onlyPerson = personIndexes[0];
  return props.shots.every((s) => s.clip === onlyPerson);
}

/** Pick a punchy caption line for the opening hook; skips name intros. */
export function pickTestimonialHookLine(words: readonly MontageWord[]): string | null {
  let best: { text: string; score: number } | null = null;
  for (const w of words) {
    const text = w.text.trim();
    if (!text || HI_INTRO.test(text)) {
      continue;
    }
    let score = Math.min(text.length, 48);
    if (/\b(enjoy|love|amazing|wonderful|great|best|recommend)\b/i.test(text)) {
      score += 24;
    }
    if (/[!]/.test(text)) {
      score += 8;
    }
    if (!best || score > best.score) {
      best = { text, score };
    }
  }
  return best?.text ?? null;
}

function brollCandidates(props: MontageReelProps): number[] {
  const out: number[] = [];
  props.clips.forEach((c, i) => {
    if (c.kind !== 'person') {
      out.push(i);
    }
  });
  return out;
}

function beatSpanFrames(props: MontageReelProps, beatStart: number, beatLen: number): number {
  return montageFrameOf(props.beats, beatStart + beatLen) - montageFrameOf(props.beats, beatStart);
}

function interleaveBrollShots(
  props: MontageReelProps,
  shots: MontageShot[],
  broll: number[],
): MontageShot[] {
  if (broll.length === 0) {
    return shots;
  }
  const out: MontageShot[] = [];
  let brollRot = 0;
  let timelineBeat = 0;
  for (const shot of shots) {
    const personClip = shot.clip;
    if (!isPersonClip(props, personClip) || shot.beats <= PERSON_MAX_BEATS) {
      out.push(shot);
      if (isPersonClip(props, personClip)) {
        timelineBeat += shot.beats;
      }
      continue;
    }
    let beatsLeft = shot.beats;
    let personSourceFrame = Math.round((shot.startSec ?? 0) * FPS);
    while (beatsLeft > PERSON_MAX_BEATS) {
      out.push({
        clip: personClip,
        beats: PERSON_CHUNK_BEATS,
        startSec: personSourceFrame / FPS,
      });
      personSourceFrame += beatSpanFrames(props, timelineBeat, PERSON_CHUNK_BEATS);
      timelineBeat += PERSON_CHUNK_BEATS;
      beatsLeft -= PERSON_CHUNK_BEATS;
      const br = broll[brollRot % broll.length];
      brollRot += 1;
      const brollBeatStart = timelineBeat;
      out.push({ clip: br, beats: BROLL_BEATS });
      personSourceFrame += beatSpanFrames(props, brollBeatStart, BROLL_BEATS);
      timelineBeat += BROLL_BEATS;
      beatsLeft -= BROLL_BEATS;
    }
    if (beatsLeft > 0) {
      out.push({
        clip: personClip,
        beats: beatsLeft,
        startSec: personSourceFrame / FPS,
      });
      timelineBeat += beatsLeft;
    }
  }
  return out;
}

/** Split long person shots with b-roll; set opening hook when applicable. */
export function enrichTestimonialMontage(props: MontageReelProps): MontageReelProps {
  if (!isSinglePersonTestimonial(props) || props.shots === undefined) {
    return props;
  }
  const broll = brollCandidates(props);
  const shots = interleaveBrollShots(props, props.shots, broll);
  const hookLine = pickTestimonialHookLine(props.words);
  const frame: FrameConfig = { ...(props.frame ?? {}) };
  if (hookLine && frame.hook !== false) {
    frame.hook = { style: 'kinetic', text: hookLine };
  }
  return { ...props, shots, frame };
}

/** Frames spanned by all shots (content length before optional end pad). */
export function montageContentFrames(props: MontageReelProps): number {
  if (!isNarrated(props) || props.shots === undefined) {
    return montageFrameOf(props.beats, props.totalBeats);
  }
  let beat = 0;
  let max = 0;
  for (const shot of props.shots) {
    const to = montageFrameOf(props.beats, beat + shot.beats);
    if (to > max) {
      max = to;
    }
    beat += shot.beats;
  }
  return max;
}