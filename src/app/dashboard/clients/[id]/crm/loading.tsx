/**
 * CRM pages without their own loading screen show this while the page data comes back.
 *
 * It also gives every CRM page a Suspense boundary of its own. Without one, anything on the
 * page that suspends while React is recovering from a start-up error unwinds all the way to
 * the root, and React 18 can then give up with error #329: the page stays frozen (no clicks,
 * legacy nav, client name never loads). Static only: no data, no permissions.
 */
export default function CrmLoading(): JSX.Element {
  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-6 sm:px-8" aria-busy="true">
      <div className="h-6 w-32 animate-pulse rounded bg-me-charcoal/10" />
      <div className="mt-6 space-y-2">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-10 animate-pulse rounded bg-me-charcoal/5" />
        ))}
      </div>
      <p className="mt-4 text-xs text-me-charcoal/45">正在打开…</p>
    </div>
  )
}
