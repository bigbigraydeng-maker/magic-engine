import React from 'react'
import { captionFontSizeFor } from './priceSize'
import { AbsoluteFill, Audio, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { Logo } from './components'
import { FrameOverlay } from './FrameOverlay'
import { END_WINDOW_FRAMES_SHORT, overlayWindows, resolveFramePlan } from './frame'
import { fontFamily } from './theme'
import { aspectFromCanvas, portraitCoverBox, templateProps } from './aspect'
import { useStage } from './stage'
import {
  parseMontageReelProps,
  computeMontageTiming,
  buildMontageSegments,
  enrichTestimonialMontage,
  montageFrameOf,
  isNarrated,
  rnd,
  type MontageReelProps,
  type MontageSegment,
  type MontageWord,
  narrationDuckIntervals,
} from './montage'

const tornClip = 'polygon(0% 6%, 6% 0%, 14% 5%, 24% 0%, 36% 6%, 48% 0%, 60% 5%, 72% 0%, 84% 6%, 94% 0%, 100% 5%, 100% 94%, 95% 100%, 86% 94%, 74% 100%, 62% 95%, 50% 100%, 38% 94%, 26% 100%, 14% 95%, 5% 100%, 0% 93%)'

const Cut: React.FC<{ props: MontageReelProps; seg: MontageSegment; narrated: boolean }> = ({ props, seg, narrated }) => {
  const frame = useCurrentFrame()
  const punch = seg.freezeZoom
    ? interpolate(frame, [0, seg.dur], [1.02, 1.1], { extrapolateRight: 'clamp' })
    : narrated
      ? interpolate(frame, [0, seg.dur], [1.0, 1.06], { extrapolateRight: 'clamp' })
      : interpolate(frame, [0, 5], [1.22, 1.04], { extrapolateRight: 'clamp' })
  const sx = !narrated && frame < 4 ? (rnd(seg.from + frame) - 0.5) * 26 : 0
  const sy = !narrated && frame < 4 ? (rnd(seg.from + frame + 9) - 0.5) * 26 : 0
  // photosensitivity: flash only on the bar downbeat (every 4 beats); never on every cut
  const flash = !narrated && seg.down ? interpolate(frame, [0, 3], [0.26, 0], { extrapolateRight: 'clamp' }) : 0
  const clip = props.clips[seg.clip]
  // normalise brightness between clips so cut-to-cut luminance jumps stay small (photosensitivity margin)
  const luma = clip.luma ?? 95
  const bright = Math.max(0.72, Math.min(1.7, 95 / luma))
  const { width, height } = useVideoConfig()
  const clipStyle = aspectFromCanvas(width, height) === '9:16'
    ? { width: '100%', height: '100%', objectFit: 'cover' as const }
    : portraitCoverBox(width, height)
  const filter = narrated
    ? `brightness(${bright.toFixed(2)}) contrast(1.05) saturate(1.1)`
    : seg.bw
      ? `grayscale(1) contrast(1.4) brightness(${(bright * 0.95).toFixed(2)})`
      : `brightness(${bright.toFixed(2)}) contrast(1.15) saturate(1.2)`
  return (
    <AbsoluteFill style={{ overflow: 'hidden', background: '#000' }}>
      <AbsoluteFill style={{ transform: `translate(${sx}px, ${sy}px) scale(${punch})`, filter }}>
        <OffthreadVideo src={staticFile(clip.file)} startFrom={seg.start} playbackRate={seg.playbackRate ?? 1} muted style={clipStyle} />
      </AbsoluteFill>
      {!narrated && seg.bw ? <AbsoluteFill style={{ background: props.brandColor, mixBlendMode: 'multiply', opacity: 0.55 }} /> : null}
      <AbsoluteFill style={{ background: '#fff', opacity: flash }} />
    </AbsoluteFill>
  )
}

const WordSlam: React.FC<{ word: MontageWord; brandColor: string }> = ({ word, brandColor }) => {
  const frame = useCurrentFrame()
  const s = interpolate(frame, [0, 3], [1.7, 1], { extrapolateRight: 'clamp' })
  const sx = frame < 3 ? (rnd(word.at * 7 + frame) - 0.5) * 22 : 0
  const stage = useStage()
  const designFs = Math.min(190, Math.floor(1000 / word.text.length))
  const placed = stage.place({ left: 0, top: 700, width: 960, fontSize: designFs, lines: 1, lineHeight: 1.05 })
  const fs = stage.fit(designFs, placed, designFs)
  const col = word.bg === 'black' ? { bg: '#0b0b0b', fg: '#fff' } : word.bg === 'brand' ? { bg: brandColor, fg: '#fff' } : { bg: '#f4f1ea', fg: '#0b0b0b' }
  return (
    <div style={{ position: 'absolute', left: placed.left, width: placed.width, top: placed.top, display: 'flex', justifyContent: 'center' }}>
      <div style={{ fontFamily, fontWeight: 900, fontSize: fs, lineHeight: 1.0, color: col.fg, background: col.bg, padding: `${fs * 0.16}px ${fs * 0.28}px`, clipPath: tornClip, transform: `translateX(${sx}px) scale(${s}) rotate(${word.rot}deg)`, boxShadow: 'none', letterSpacing: -1, textAlign: 'center', maxWidth: placed.width }}>{word.text}</div>
    </div>
  )
}

const Caption: React.FC<{ word: MontageWord }> = ({ word }) => {
  const stage = useStage()
  const placed = stage.place({ left: 60, top: 1000, width: 960, fontSize: 60, lines: 3, lineHeight: 1.2 })
  const fs = stage.fit(captionFontSizeFor(word.text, 60, placed.width), placed, 60)
  return (
    <div style={{ position: 'absolute', left: placed.left, width: placed.width, top: placed.top, display: 'flex', justifyContent: 'center' }}>
      <div style={{ fontFamily, fontWeight: 800, fontSize: fs, color: '#fff', background: 'rgba(0,0,0,0.55)', borderRadius: 18, padding: `${fs * 0.3}px ${fs * 0.5}px`, lineHeight: 1.2, textAlign: 'center', textShadow: '0 2px 8px rgba(0,0,0,0.6)', maxWidth: placed.width, textWrap: 'balance' }}>{word.text}</div>
    </div>
  )
}

const Grain: React.FC = () => {
  const frame = useCurrentFrame()
  const { width, height } = useVideoConfig()
  return (
    <AbsoluteFill style={{ mixBlendMode: 'overlay', opacity: 0.22, pointerEvents: 'none' }}>
      <svg width={width} height={height}><filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={frame % 9} /></filter><rect width={width} height={height} filter="url(#g)" /></svg>
    </AbsoluteFill>
  )
}

/** Music ducking level at a frame, given caption intervals and the ducked target. */
function duckAt(frame: number, intervals: Array<[number, number]>, to: number): number {
  let level = 1
  for (const [from, to2] of intervals) {
    let v: number
    if (frame < from - 6 || frame >= to2 + 6) {
      v = 1
    } else if (frame < from) {
      v = 1 + ((to - 1) * (frame - (from - 6))) / 6
    } else if (frame < to2) {
      v = to
    } else {
      v = to + ((1 - to) * (frame - to2)) / 6
    }
    if (v < level) {
      level = v
    }
  }
  return level
}

export const MontageReel: React.FC<Record<string, unknown>> = (rawProps) => {
  const props = enrichTestimonialMontage(parseMontageReelProps(templateProps(rawProps)))
  const narrated = isNarrated(props)
  const timing = computeMontageTiming(props)
  const segments = buildMontageSegments(props)
  const frame = useCurrentFrame()
  const plan = resolveFramePlan('montage', props)
  const endWindow = plan.endCard ? END_WINDOW_FRAMES_SHORT : undefined
  const windows = overlayWindows(timing.totalFrames, endWindow)
  const captionHoldUntil = plan.hook ? windows.hookFrames : 0
  const fadeEnd = Math.max(0, timing.contentFrames - 8)
  const fade = narrated
    ? interpolate(frame, [fadeEnd, timing.contentFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
    : interpolate(frame, [timing.totalFrames - 8, timing.totalFrames], [1, 0], { extrapolateLeft: 'clamp' })
  const volAt = (f: number): number => interpolate(f, [0, 6, timing.totalFrames - 24, timing.totalFrames - 2], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const vol = volAt(frame)
  const logoUntil = plan.endCard ? windows.endFrom : timing.totalFrames
  const logoSeq = logoUntil > timing.logoFrom ? <Sequence from={timing.logoFrom} durationInFrames={logoUntil - timing.logoFrom}><Logo file={props.logoFile} /></Sequence> : null
  const voiceover = props.voiceover
  const duckIntervals: Array<[number, number]> = narrated
    ? narrationDuckIntervals(props, timing.totalFrames)
    : []
  return (
    <AbsoluteFill style={{ background: '#000' }}>
      {segments.map((seg, i) => (<Sequence key={i} from={seg.from} durationInFrames={seg.dur}><Cut props={props} seg={seg} narrated={narrated} /></Sequence>))}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 45%, rgba(0,0,0,0.55) 100%)' }} />
      {props.words.map((w, i) => {
        const from = montageFrameOf(props.beats, w.at)
        const nextFrom =
          i + 1 < props.words.length
            ? montageFrameOf(props.beats, props.words[i + 1].at)
            : montageFrameOf(props.beats, w.at + w.beats)
        if (narrated && captionHoldUntil > 0 && nextFrom <= captionHoldUntil) {
          return null
        }
        const visFrom = narrated && captionHoldUntil > 0 ? Math.max(from, captionHoldUntil) : from
        const dur = Math.max(1, nextFrom - visFrom)
        return (
          <Sequence key={i} from={visFrom} durationInFrames={dur}>
            {narrated ? <Caption word={w} /> : <WordSlam word={w} brandColor={props.brandColor} />}
          </Sequence>
        )
      })}
      {narrated ? null : <Grain />}
      {!narrated && logoSeq}
      <AbsoluteFill style={{ background: '#000', opacity: 1 - fade }} />
      {narrated ? logoSeq : null}
      <FrameOverlay totalFrames={timing.totalFrames} hook={plan.hook} endCard={plan.endCard} brandColor={props.brandColor} endWindowFrames={endWindow} />
      {narrated && voiceover !== undefined ? (
        <>
          <Audio src={staticFile(props.musicFile)} volume={(f) => volAt(f) * (props.musicGain ?? 1) * duckAt(f, duckIntervals, voiceover.duckMusicTo)} />
          <Audio src={staticFile(voiceover.file)} volume={voiceover.gain} />
        </>
      ) : (
        <Audio src={staticFile(props.musicFile)} volume={vol * (props.musicGain ?? 1)} />
      )}
    </AbsoluteFill>
  )
}
