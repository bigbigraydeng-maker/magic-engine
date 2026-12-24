-- Factory public-email outreach: one batch = one imported list a person confirmed once.
-- Magic Engine's own buyer-side enquiries, not a client capability: no client_id.
-- Additive only (two new tables). Nothing here sends mail.

create table if not exists factory_email_batches (
  id                    uuid primary key default gen_random_uuid(),
  status                text        not null default 'draft' check (status in ('draft', 'confirmed', 'cancelled')),
  fingerprint           text        not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  template_version      text        not null,
  item_count            integer     not null check (item_count between 1 and 60),
  batch_limit           integer     not null check (batch_limit between 1 and 60),
  min_interval_seconds  integer     not null check (min_interval_seconds between 30 and 3600),
  created_by            text        not null,
  created_at            timestamptz not null default now(),
  confirmed_by          text,
  confirmed_at          timestamptz,
  last_dispatch_at      timestamptz,
  -- A batch is confirmed only with a named person and a time; a draft carries neither.
  constraint factory_email_batches_confirmed_has_person
    check ((status = 'confirmed') = (confirmed_by is not null and confirmed_at is not null) or status = 'cancelled')
);

create table if not exists factory_email_sends (
  id                   uuid primary key default gen_random_uuid(),
  batch_id             uuid        not null references factory_email_batches (id) on delete restrict,
  row_index            integer     not null check (row_index >= 0),
  factory_name         text        not null,
  category             text        not null,
  website              text,
  email                text        not null check (email = lower(email)),
  email_domain         text        not null,
  contact_domain       text,
  source_channel       text,
  airtable_record_id   text,
  subject              text        not null,
  body                 text        not null,
  body_sha256          text        not null check (body_sha256 ~ '^[a-f0-9]{64}$'),
  status               text        not null default 'previewed'
                         check (status in ('previewed', 'queued', 'sending', 'sent', 'dry_run', 'failed', 'unknown', 'skipped')),
  note                 text,
  provider_message_id  text,
  attempted_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (batch_id, email),
  unique (batch_id, row_index)
);

-- One live letter per mailbox across every batch: a second batch cannot queue the same mailbox.
create unique index if not exists idx_factory_email_sends_one_live_per_email
  on factory_email_sends (email) where status in ('queued', 'sending', 'sent', 'unknown');

create index if not exists idx_factory_email_sends_batch_status on factory_email_sends (batch_id, status, row_index);
-- One live letter per company domain too: two mailboxes at one factory cannot both be queued,
-- even when two batches are confirmed at the same moment.
create unique index if not exists idx_factory_email_sends_one_live_per_company
  on factory_email_sends (contact_domain)
  where contact_domain is not null and status in ('queued', 'sending', 'sent', 'unknown');
create index if not exists idx_factory_email_sends_status_updated on factory_email_sends (status, updated_at desc);

alter table factory_email_batches enable row level security;
alter table factory_email_sends enable row level security;

drop policy if exists factory_email_batches_service_role on factory_email_batches;
create policy factory_email_batches_service_role on factory_email_batches
  for all to service_role using (true) with check (true);

drop policy if exists factory_email_sends_service_role on factory_email_sends;
create policy factory_email_sends_service_role on factory_email_sends
  for all to service_role using (true) with check (true);
