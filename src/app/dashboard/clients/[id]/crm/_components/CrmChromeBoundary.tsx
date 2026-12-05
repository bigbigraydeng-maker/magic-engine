'use client'

/**
 * Guards the CRM top nav / v2 chrome. If that chrome throws, it renders nothing and the page
 * below keeps working (the big ME sidebar and "回 ME 主菜单" are still reachable) instead of
 * the error taking the whole CRM page down with it.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = { children: ReactNode }
type State = { failed: boolean }

export class CrmChromeBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[crm] nav chrome failed:', error, info.componentStack)
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}
