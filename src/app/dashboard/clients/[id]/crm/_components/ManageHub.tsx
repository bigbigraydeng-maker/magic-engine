/**
 * 管理 hub (CRM v2, stage 1): one card per rarely-used tool. Presentational only; the page decides
 * who may see it and whether 同行渠道 applies to this client's industry. The shared page header
 * and nav come from the CRM shell, so this renders just the card grid.
 */

import Link from 'next/link'
import { buildCrmManageCards } from '@/lib/crm/workspace-shell-v2'

export function ManageHub({ clientId, showAgents }: { clientId: string; showAgents: boolean }): JSX.Element {
  const cards = buildCrmManageCards(clientId).filter((card) => card.requires !== 'agents' || showAgents)
  return (
    <ul className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-4 px-6 py-6 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((card) => (
        <li key={card.key}>
          <Link
            href={card.href}
            className="block h-full rounded-xl border border-[#EAE6DF] bg-white p-5 hover:border-[#1A1A1A]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-me-charcoal/40"
          >
            <h2 className="text-[17px] font-semibold text-[#1A1A1A]">{card.title}</h2>
            <p className="mt-1.5 text-sm text-[#6F6A61]">{card.description}</p>
            <p className="mt-3.5 text-[15px] font-semibold text-[#1A1A1A] underline decoration-[#C4912E] underline-offset-[3px]">
              打开 →
            </p>
          </Link>
        </li>
      ))}
    </ul>
  )
}
