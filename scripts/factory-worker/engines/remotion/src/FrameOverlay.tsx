import React from 'react'
import { Sequence } from 'remotion'
import { BrandEndCard } from './BrandEndCard.tsx'
import type { ResolvedEndCard, ResolvedHook } from './frame.ts'
import { END_WINDOW_FRAMES, overlayWindows } from './frame.ts'
import { OpeningHook } from './OpeningHook.tsx'

/** Opt-in opening and ending overlays. Renders nothing when both sides are off, so existing reels stay put. */
export const FrameOverlay: React.FC<{
  totalFrames: number
  hook: ResolvedHook | null
  endCard: ResolvedEndCard | null
  brandColor: string
  endWindowFrames?: number
  endCardSolid?: boolean
}> = ({ totalFrames, hook, endCard, brandColor, endWindowFrames = END_WINDOW_FRAMES, endCardSolid = true }) => {
  if (!hook && !endCard) return null
  const windows = overlayWindows(totalFrames, endWindowFrames)
  return (
    <>
      {hook && windows.hookFrames > 0 ? (
        <Sequence from={0} durationInFrames={windows.hookFrames}>
          <OpeningHook hook={hook} brandColor={brandColor} />
        </Sequence>
      ) : null}
      {endCard && windows.endFrames > 0 ? (
        <Sequence from={windows.endFrom} durationInFrames={windows.endFrames}>
          <BrandEndCard card={endCard} brandColor={brandColor} solid={endCardSolid} />
        </Sequence>
      ) : null}
    </>
  )
}
