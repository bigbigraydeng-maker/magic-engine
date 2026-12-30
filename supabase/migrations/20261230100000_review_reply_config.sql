-- Google review replies: one settings row per client. No row = off.
-- Additive only (one new table). What was drafted, approved or posted lives in action_runs.

create table if not exists public.review_reply_config (
  client_id            uuid primary key references public.clients(id) on delete cascade,
  mode                 text        not null default 'off' check (mode in ('off', 'draft', 'auto')),
  -- 3 stars and below are never answered automatically, whatever the UI sends.
  auto_min_rating      smallint    not null default 4 check (auto_min_rating in (4, 5)),
  notes                text        not null default '' check (char_length(notes) <= 1000),
  forbidden_phrases    text[]      not null default '{}',
  max_replies_per_run  smallint    not null default 10 check (max_replies_per_run between 1 and 30),
  lookback_days        smallint    not null default 30 check (lookback_days between 1 and 90),
  updated_by           text        not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

alter table public.review_reply_config enable row level security;
revoke all on public.review_reply_config from anon, authenticated;
grant all on public.review_reply_config to service_role;

drop policy if exists review_reply_config_service_role on public.review_reply_config;
create policy review_reply_config_service_role on public.review_reply_config
  for all to service_role using (true) with check (true);

-- Rollback (restores the state before this file; settings only, no replies are lost):
--   drop table if exists public.review_reply_config;
