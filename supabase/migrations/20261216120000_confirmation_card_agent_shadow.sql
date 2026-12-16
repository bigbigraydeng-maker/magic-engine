-- Agent shadow comparison on confirmation cards (issue #4311).
-- Append-only decisions: AI suggestion vs human verdict on agent-issued ads/social cards.

create table public.confirmation_card_agent_shadow (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null,
  confirmation_run_id uuid not null,
  agent_line text not null check (agent_line in ('ads', 'social')),
  subject_key text not null,
  ai_suggestion text not null,
  ai_suggested_verdict text not null check (ai_suggested_verdict in ('approve')),
  human_verdict text not null check (human_verdict in ('approve', 'modify', 'reject')),
  matched boolean not null,
  decided_at timestamptz not null default now(),
  decided_by_email text,
  constraint confirmation_card_agent_shadow_run_unique unique (confirmation_run_id)
);

create index confirmation_card_agent_shadow_client_line_idx
  on public.confirmation_card_agent_shadow (client_id, agent_line, decided_at desc);

comment on table public.confirmation_card_agent_shadow is
  'Shadow log: agent-issued confirmation cards vs human decision (approve/modify/reject). Does not affect execution.';

alter table public.confirmation_card_agent_shadow enable row level security;

create policy confirmation_card_agent_shadow_service_role_full
  on public.confirmation_card_agent_shadow
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.confirmation_card_agent_shadow from anon, authenticated;
grant all on public.confirmation_card_agent_shadow to service_role;