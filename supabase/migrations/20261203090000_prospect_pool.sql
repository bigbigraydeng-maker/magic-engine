-- prospect_pool: ME's OWN pool of candidate companies found by the background
-- collector (China export SMEs, freight forwarders, overseas-warehouse operators).
-- Design: docs/specs/2026-12-01-prospect-pool-collector-v0.2.md
--
-- Deliberately SEPARATE from outbound_prospects: the hourly prospecting sweep
-- audits / AI-analyses / drafts NZ-English emails for every `discovered` row
-- there and spends money. Rows here must never enter that conveyor.
-- No client_id: these rows belong to ME, not to any client.
-- Nothing here sends anything. A human decides every contact.
--
-- RLS: service-role only, written as `FOR ALL TO service_role` from the start
-- (a policy without `TO service_role` is open to anonymous visitors).

create table if not exists prospect_pool (
  id                        uuid primary key default gen_random_uuid(),
  pool_key                  text        not null,
  domain                    text        not null,
  company_name              text,
  company_type              text check (company_type in ('exporter', 'forwarder', 'overseas_warehouse', 'other')),
  region                    text,
  check_state               text        not null default 'queued'
                              check (check_state in ('queued', 'checked', 'unreadable', 'excluded', 'imported')),
  verdict                   text check (verdict in ('qualified', 'unsure', 'rejected')),
  reason_code               text,
  evidence                  jsonb       not null default '[]'::jsonb,  -- verified quotes, already masked
  contact_page_url          text,
  business_email            text,        -- only a role mailbox published on the company's OWN site
  business_email_source_url text,
  business_email_seen_on    date,
  refusal_found             boolean     not null default false,
  source_query              text,
  source_url                text,
  human_verdict             text check (human_verdict in ('keep', 'remove', 'contacted', 'refused')),
  human_note                text,
  human_verdict_at          timestamptz,
  contacted_at              timestamptz,
  contacted_channel         text,
  contacted_by              text,
  retry_count               integer     not null default 0,
  next_check_at             timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (pool_key, domain),
  -- A site that states it refuses solicitation never carries a stored mailbox.
  constraint prospect_pool_no_email_when_refused check (not (refusal_found and business_email is not null))
);

create index if not exists idx_prospect_pool_created on prospect_pool (pool_key, created_at desc);
create index if not exists idx_prospect_pool_recheck on prospect_pool (check_state, next_check_at);

-- Every search / AI call writes a row BEFORE the call, so the daily cap sees
-- spend even when the call later fails. dry_run rows count toward the cap.
create table if not exists prospect_pool_spend (
  id             uuid primary key default gen_random_uuid(),
  pool_key       text        not null,
  kind           text        not null check (kind in ('search', 'ai')),
  query_key      text,
  started_at     timestamptz not null default now(),
  status         text        not null default 'started' check (status in ('started', 'done', 'failed')),
  results_count  integer,
  new_count      integer,
  est_cost_usd   numeric(10, 5) not null default 0,
  actual_usd     numeric(10, 5),
  usage          jsonb,
  dry_run        boolean     not null default false,
  run_id         text
);

create index if not exists idx_prospect_pool_spend_started on prospect_pool_spend (started_at desc);

-- Refused companies, by domain only. Append-only: the triggers below make an
-- update, delete or truncate fail at the database, whatever the app does.
create table if not exists prospect_do_not_contact (
  domain     text primary key,
  reason     text,
  source     text,
  added_at   timestamptz not null default now()
);

create or replace function prospect_do_not_contact_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'prospect_do_not_contact is append-only';
end;
$$;

drop trigger if exists prospect_do_not_contact_no_change on prospect_do_not_contact;
create trigger prospect_do_not_contact_no_change
  before update or delete on prospect_do_not_contact
  for each row execute function prospect_do_not_contact_immutable();

drop trigger if exists prospect_do_not_contact_no_truncate on prospect_do_not_contact;
create trigger prospect_do_not_contact_no_truncate
  before truncate on prospect_do_not_contact
  for each statement execute function prospect_do_not_contact_immutable();

alter table prospect_pool enable row level security;
alter table prospect_pool_spend enable row level security;
alter table prospect_do_not_contact enable row level security;

drop policy if exists prospect_pool_service_role on prospect_pool;
create policy prospect_pool_service_role on prospect_pool
  for all to service_role using (true) with check (true);

drop policy if exists prospect_pool_spend_service_role on prospect_pool_spend;
create policy prospect_pool_spend_service_role on prospect_pool_spend
  for all to service_role using (true) with check (true);

drop policy if exists prospect_do_not_contact_service_role on prospect_do_not_contact;
create policy prospect_do_not_contact_service_role on prospect_do_not_contact
  for all to service_role using (true) with check (true);
