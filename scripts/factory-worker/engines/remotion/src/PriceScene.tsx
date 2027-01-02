import React from 'react'
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { Footage, Reveal } from './components'
import { fontFamily } from './theme'
import { dateLineFontSizeFor, footnoteFontSizeFor, priceFontSizeFor, priceFontSizeForWidth } from './priceSize'
import { SAFE_RIGHT } from './safeZone'
import { useStage } from './stage'

const SIDE_CORNER_WIDTH = 320
const SIDE_CORNER_LEFT = 72
/** List price beside a centred landmark: stay inside safe right with a visible gutter and clear the subject bulge. */
const SIDE_SKY_WIDTH = 210
const SIDE_SKY_PAD_RIGHT = 56
const SIDE_SKY_MIN_LEFT = 722
const sideSkyRightLeft = () =>
  Math.max(SIDE_SKY_MIN_LEFT, SAFE_RIGHT - SIDE_SKY_PAD_RIGHT - SIDE_SKY_WIDTH)

export const PriceScene: React.FC<{ backdrop: string; brandColor: string; fromLabel: string; currencyPrefix: string; amount: number; qualifier: string; dateLine?: string; footnote: string; footnoteSize?: number; top: number; scrim?: number; layout?: 'center' | 'corner'; qualifierSize?: number; footnoteBackdrop?: boolean; left?: number; fastReveal?: boolean; zoomTo?: number; showContent?: boolean; cornerSide?: 'left' | 'right'; cornerVariant?: 'lower' | 'side'; priceBand?: 'default' | 'sideSky' }> = ({ backdrop, brandColor, fromLabel, currencyPrefix, amount, qualifier, dateLine, footnote, footnoteSize, top, scrim, layout, qualifierSize, footnoteBackdrop, left, fastReveal, zoomTo, showContent = true, cornerSide = 'right', cornerVariant = 'lower', priceBand = 'default' }) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const stage = useStage()
  const priceFontSize = priceFontSizeFor(currencyPrefix, amount, fastReveal === true)
  const pop = spring({ frame: frame - (fastReveal ? 2 : 4), fps, config: { damping: 11, stiffness: 160, mass: 0.7 } })
  const corner = layout === 'corner'
  const sideRail = priceBand === 'sideSky' || (corner && cornerVariant === 'side')
  const narrow = corner || sideRail
  const designLeft = sideRail
    ? cornerSide === 'left'
      ? SIDE_CORNER_LEFT
      : sideSkyRightLeft()
    : corner
      ? cornerSide === 'left'
        ? 90
        : 270
      : (left ?? 0)
  const designWidth = sideRail ? SIDE_SKY_WIDTH : corner ? 690 : left === undefined ? 960 : 1080 - 2 * left
  const blockTop = sideRail ? top + 40 : corner ? top + 120 : top
  const placed = stage.place({ left: designLeft, top: blockTop, width: designWidth, fontSize: priceFontSize, lines: 5, lineHeight: 1.1, blockPx: 80 })
  const sz = (n: number) => stage.fit(n, placed, priceFontSize)
  const qualPx = sideRail ? Math.min(qualifierSize ?? 40, 34) : (qualifierSize ?? 40)
  const sideSkyPricePx = priceFontSizeForWidth(currencyPrefix, amount, designWidth)
  const pricePx = sideRail
    ? sideSkyPricePx
    : narrow
      ? Math.floor(priceFontSize * 0.62)
      : priceFontSize
  const priceScale = Math.min(1, 0.7 + 0.3 * pop)
  const priceLabel = `${currencyPrefix}${amount.toLocaleString('en-US')}`
  const containerStyle: React.CSSProperties = {
    position: 'absolute',
    left: placed.left,
    width: placed.width,
    maxWidth: placed.width,
    top: placed.top,
    display: sideRail ? 'flex' : undefined,
    flexDirection: sideRail ? 'column' : undefined,
    alignItems: sideRail ? 'stretch' : undefined,
    textAlign: sideRail ? (cornerSide === 'left' ? 'left' : 'right') : corner ? (cornerSide === 'left' ? 'left' : 'right') : 'center',
    fontFamily,
    color: '#fff',
    textShadow: '0 4px 24px rgba(0,0,0,0.55)',
  }
  const note = footnoteFontSizeFor(footnote ?? '', footnoteSize ?? 30, designWidth - 40)
  const noteSize = sz(note.fontSize)
  const footnoteStyle: React.CSSProperties = footnoteBackdrop
    ? { display: 'inline-block', background: 'rgba(0,0,0,0.55)', padding: '6px 20px', borderRadius: 8, opacity: 1, fontSize: noteSize, fontWeight: 600, letterSpacing: 1, textWrap: 'balance' }
    : { fontSize: noteSize, fontWeight: 600, opacity: 0.92, letterSpacing: 1 }
  return (
    <AbsoluteFill>
      <Footage src={backdrop} zoomTo={zoomTo ?? 1.05} scrim={scrim} />
      <AbsoluteFill style={{ background: 'rgba(5,10,18,0.22)' }} />
      {showContent ? (
      <div style={containerStyle}>
        <Reveal delay={0}><div style={{ fontSize: sz(narrow ? (fastReveal ? 40 : 34) : 46), fontWeight: 800, letterSpacing: narrow ? 6 : 10 }}>{fromLabel}</div></Reveal>
        <div style={{ background: brandColor, padding: sideRail ? '7px 14px' : '8px 34px', borderRadius: 14, display: sideRail ? 'block' : 'inline-block', margin: '6px 0', width: sideRail ? '100%' : undefined, maxWidth: '100%', fontSize: sz(pricePx), fontWeight: 900, lineHeight: 1.05, textAlign: sideRail ? 'center' : undefined, whiteSpace: 'nowrap', overflow: sideRail ? 'hidden' : undefined, opacity: Math.min(1, pop * 2), transform: sideRail || priceScale === 1 ? undefined : `scale(${priceScale})`, transformOrigin: sideRail ? undefined : '50% 50%', boxSizing: 'border-box' }}>{priceLabel}</div>
        <Reveal delay={fastReveal ? 4 : 14}><div style={{ display: sideRail ? 'block' : 'inline-block', background: '#fff', color: brandColor, padding: sideRail ? '8px 14px' : '10px 28px', borderRadius: 8, fontSize: sz(qualPx), fontWeight: 800, letterSpacing: sideRail ? 1 : 2, textWrap: 'balance', width: sideRail ? '100%' : undefined, maxWidth: '100%', textAlign: sideRail ? 'center' : undefined, boxSizing: 'border-box' }}>{qualifier}</div></Reveal>
        {typeof dateLine === 'string' ? <Reveal delay={fastReveal ? 7 : 22} style={{ marginTop: 34 }}><div style={{ fontSize: sz(dateLineFontSizeFor(dateLine, narrow ? 44 : 62, designWidth - 40)), fontWeight: 900, whiteSpace: sideRail ? 'normal' : 'nowrap', textWrap: sideRail ? 'balance' : undefined }}>{dateLine}</div></Reveal> : null}
        {footnote ? <Reveal delay={fastReveal ? 10 : 28}><div style={note.oneRow ? { ...footnoteStyle, whiteSpace: 'nowrap' } : footnoteStyle}>{footnote}</div></Reveal> : null}
      </div>
      ) : null}
    </AbsoluteFill>
  )
}
