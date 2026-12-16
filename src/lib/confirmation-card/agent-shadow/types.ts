export type AgentConfirmationLine = 'ads' | 'social'

export type AiSuggestedVerdict = 'approve'

export type HumanVerdict = 'approve' | 'modify' | 'reject'

export interface ShadowLineCounts {
  readonly decided: number
  readonly matched: number
  /** null when decided is 0 */
  readonly rate: number | null
}

export interface ShadowMatchRates {
  readonly ads: ShadowLineCounts
  readonly social: ShadowLineCounts
  readonly total: ShadowLineCounts
}