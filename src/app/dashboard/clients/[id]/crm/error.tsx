'use client'

/**
 * CRM pages: if a page throws while rendering, show a short notice with a retry button
 * inside the CRM shell instead of leaving the whole dashboard blank or frozen.
 * Nothing here reads customer data.
 */

import { useEffect } from 'react'

export default function CrmError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }): JSX.Element {
  useEffect(() => {
    console.error('[crm] page render failed:', error)
  }, [error])

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-6 sm:px-8">
      <div role="alert" className="rounded border border-me-charcoal/20 bg-me-ivory p-4 text-sm text-me-charcoal">
        <p>这一页没能正常打开，请点「重试」；如果一直这样，请告诉 Magic Engine。</p>
        <div className="mt-3 flex gap-3">
          <button type="button" onClick={reset} className="rounded-md bg-me-charcoal px-3 py-1.5 text-white">重试</button>
          <button type="button" onClick={() => window.location.reload()} className="rounded-md border border-me-charcoal/25 px-3 py-1.5">刷新整页</button>
        </div>
      </div>
    </div>
  )
}
