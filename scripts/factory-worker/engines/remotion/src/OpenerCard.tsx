import React from 'react'
import { AbsoluteFill, Audio, Img, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { templateProps } from './aspect'
import { computeAtmosphereTiming, parseAtmosphereProps } from './atmosphere'
import { openerFrames, openerMusicPlan, OPENER_KEY, parseOpener, type Opener } from './opener'
import { TemplateMusicMuted } from './templateAudio'

/** Split the render input into the opener (if any) and the template's own props. */
export function splitOpener(raw: Record<string, unknown>): { opener: Opener | null; rest: Record<string, unknown> } {
  const { [OPENER_KEY]: value, ...rest } = raw
  return { opener: value === undefined || value === null ? null : parseOpener(value), rest }
}

const Soundtrack: React.FC<{ file: string; trackStartFrame: number; gain: number; envelope: MusicEnvelope }> = ({ file, trackStartFrame, gain, envelope }) => {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const volume = interpolate(frame, [0, envelope.fadeInFrames, durationInFrames - envelope.fadeOutFrom, durationInFrames - envelope.fadeOutTo], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return <Audio src={staticFile(file)} startFrom={trackStartFrame} volume={volume * envelope.level * gain} />
}

/** A template's own soundtrack level and fades; `fadeOutFrom` / `fadeOutTo` count back from the last frame. */
interface MusicEnvelope {
  level: number
  fadeInFrames: number
  fadeOutFrom: number
  fadeOutTo: number
}

function musicEnvelope(templateId: string, props: Record<string, unknown>): MusicEnvelope {
  if (templateId === 'montage') return { level: 1, fadeInFrames: 6, fadeOutFrom: 24, fadeOutTo: 2 }
  if (templateId === 'atmosphere') {
    const timing = computeAtmosphereTiming(parseAtmosphereProps(templateProps(props)))
    return { level: 0.9, fadeInFrames: timing.fadeInFrames, fadeOutFrom: timing.fadeOutFrames, fadeOutTo: 0 }
  }
  return { level: 0.9, fadeInFrames: 8, fadeOutFrom: 36, fadeOutTo: 4 }
}

/**
 * Show the designed card full frame, then play the template unchanged. The card is on screen from the very
 * first frame with no animation, so the cover frame is exactly the approved picture.
 */
export function withOpener(templateId: string, Template: React.FC<Record<string, unknown>>): React.FC<Record<string, unknown>> {
  const WithOpener: React.FC<Record<string, unknown>> = (raw) => {
    const { opener, rest } = splitOpener(raw)
    const { durationInFrames } = useVideoConfig()
    if (!opener) return <Template {...rest} />
    const frames = openerFrames(opener)
    const musicFile = typeof rest.musicFile === 'string' ? rest.musicFile : null
    const plan = openerMusicPlan(templateId, frames, typeof rest.musicStartSec === 'number' ? rest.musicStartSec : undefined)
    return (
      <AbsoluteFill style={{ background: '#000' }}>
        <Sequence from={0} durationInFrames={frames}>
          <Img src={staticFile(opener.image)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </Sequence>
        <Sequence from={frames} durationInFrames={durationInFrames - frames}>
          <TemplateMusicMuted.Provider value>
            <Template {...rest} />
          </TemplateMusicMuted.Provider>
        </Sequence>
        {musicFile === null ? null : (
          <Sequence from={plan.fromFrame} durationInFrames={durationInFrames - plan.fromFrame}>
            <Soundtrack file={musicFile} trackStartFrame={plan.trackStartFrame} gain={typeof rest.musicGain === 'number' ? rest.musicGain : 1} envelope={musicEnvelope(templateId, rest)} />
          </Sequence>
        )}
      </AbsoluteFill>
    )
  }
  return WithOpener
}
