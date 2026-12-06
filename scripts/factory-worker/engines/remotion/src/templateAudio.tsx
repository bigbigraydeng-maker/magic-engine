import React, { createContext, useContext } from 'react'
import { Audio } from 'remotion'

/** True while a wrapper owns the soundtrack, so the template must not play its own copy. */
export const TemplateMusicMuted = createContext(false)

/** The template soundtrack. Same as <Audio> unless a wrapper has taken the music over. */
export const TemplateAudio: React.FC<React.ComponentProps<typeof Audio>> = (props) => {
  const muted = useContext(TemplateMusicMuted)
  return muted ? null : <Audio {...props} />
}
