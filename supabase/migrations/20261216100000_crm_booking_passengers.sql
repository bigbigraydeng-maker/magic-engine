-- service-role only; apply only after explicit PM approval.
-- CRM booking tracker: one row per traveller on a booking (passport name, room, bed, dietary,
-- passport status). Staff type these in by hand; nothing here is filled automatically.
-- source_note records where the values came from ("guest email 12-12", "staff confirmed");
-- an empty source_note means the values are unconfirmed and the page shows them greyed out.
-- Additive: one new table, three new write functions, two new triggers, a wider allowed-action
-- list on crm_booking_events (the old list is a subset of the new one) and the erase function
-- re-created with one extra statement. No column, table or row is dropped, renamed or retyped.
--
-- Requires: 20261012200000_crm_booking_tracker.sql.
--
-- Rollback (run by hand, in this order; only after confirming no traveller data you want to keep):
--   re-run the "create function public.crm_booking_erase_actor_email" block of
--     20261012200000_crm_booking_tracker.sql as "create or replace function";
--   drop function public.crm_booking_passenger_delete(uuid, uuid, uuid, timestamptz, text);
--   drop function public.crm_booking_passenger_update(uuid, uuid, uuid, timestamptz, jsonb, text);
--   drop function public.crm_booking_passenger_create(uuid, uuid, jsonb, text);
--   drop table public.crm_booking_passengers;   -- also drops its triggers
--   drop function public.crm_booking_passenger_audit();
--   drop function public.crm_booking_passenger_enforce_client();
--   drop function public.crm_booking_passenger_check_input(jsonb, text);
--   drop function public.crm_booking_passenger_normalise(public.crm_booking_passengers);
--   (leave the wider crm_booking_events action list in place: narrowing it would fail on
--    the passenger_* audit rows already written, and those rows are append-only.)

-- ---------------------------------------------------------------------------
-- 1. Travellers
-- ---------------------------------------------------------------------------
create table public.crm_booking_passengers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  booking_id uuid not null references public.crm_bookings(id) on delete cascade,
  sort_order smallint not null check (sort_order between 1 and 999),
  passport_name text not null check (length(btrim(passport_name)) between 1 and 120),
  gender text check (gender is null or gender in ('female','male','other')),
  room_label text check (room_label is null or length(room_label) between 1 and 20),
  bed_pref text not null default 'tbc' check (bed_pref in ('queen','twin','single','tbc')),
  dietary text check (dietary is null or length(dietary) between 1 and 200),
  passport_status text not null default 'pending'
    check (passport_status in ('received','pending','renewing')),
  passport_expiry date,
  note text check (note is null or length(note) between 1 and 500),
  source_note text check (source_note is null or length(source_note) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null check (length(btrim(updated_by)) > 0),
  unique (booking_id, sort_order)
);

create index crm_booking_passengers_client_booking_idx
  on public.crm_booking_passengers (client_id, booking_id, sort_order);

alter table public.crm_booking_passengers enable row level security;

create policy crm_booking_passengers_service_role
  on public.crm_booking_passengers
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.crm_booking_passengers from anon, authenticated;

create trigger crm_booking_passengers_touch_updated_at
  before update on public.crm_booking_passengers
  for each row
  execute function public.crm_booking_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Same-client integrity for direct table writes: the booking must exist and belong to
--    the same client. On UPDATE check only when client_id or booking_id changed.
-- ---------------------------------------------------------------------------
create function public.crm_booking_passenger_enforce_client()
returns trigger
language plpgsql
as $$
declare
  v_booking_client_id uuid;
begin
  if tg_op = 'UPDATE'
     and new.client_id is not distinct from old.client_id
     and new.booking_id is not distinct from old.booking_id then
    return new;
  end if;

  select client_id
    into v_booking_client_id
    from public.crm_bookings
   where id = new.booking_id;

  if not found or v_booking_client_id is distinct from new.client_id then
    raise exception 'cross_client_reference:%', 'booking';
  end if;

  return new;
end;
$$;

revoke all on function public.crm_booking_passenger_enforce_client() from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_enforce_client() to service_role;

create trigger crm_booking_passengers_enforce_client
  before insert or update on public.crm_booking_passengers
  for each row
  execute function public.crm_booking_passenger_enforce_client();

-- ---------------------------------------------------------------------------
-- 3. Audit: passenger writes land in the existing append-only crm_booking_events log.
--    The old allowed-action list is kept whole; three passenger actions are added.
-- ---------------------------------------------------------------------------
alter table public.crm_booking_events
  drop constraint crm_booking_events_action_check;

alter table public.crm_booking_events
  add constraint crm_booking_events_action_check check (action in (
    'created','edited','cancelled','milestone_paid','milestone_unpaid','due_overridden',
    'departure_confirmed','auto_tick_proposed','auto_tick_rejected',
    'milestone_created','milestone_deleted','booking_deleted','actor_erased',
    'passenger_added','passenger_edited','passenger_removed'
  ));

-- Personal data (names, passport details, dietary, notes) is never copied into the log:
-- only the traveller id and the names of the fields that changed.
create function public.crm_booking_passenger_audit()
returns trigger
language plpgsql
as $$
declare
  v_actor text := nullif(current_setting('crm_booking.actor', true), '');
  v_source text := coalesce(nullif(current_setting('crm_booking.source', true), ''), 'system');
  v_changed text[] := array[]::text[];
  v_field text;
begin
  if tg_op = 'INSERT' then
    insert into public.crm_booking_events (client_id, booking_id, action, detail, actor_email, source)
    values (new.client_id, new.booking_id, 'passenger_added',
            jsonb_build_object('passenger_id', new.id), v_actor, v_source);
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into public.crm_booking_events (client_id, booking_id, action, detail, actor_email, source)
    values (old.client_id, old.booking_id, 'passenger_removed',
            jsonb_build_object('passenger_id', old.id), v_actor, v_source);
    return old;
  end if;

  foreach v_field in array array[
    'sort_order','passport_name','gender','room_label','bed_pref','dietary',
    'passport_status','passport_expiry','note','source_note'
  ]
  loop
    if to_jsonb(old)->v_field is distinct from to_jsonb(new)->v_field then
      v_changed := v_changed || v_field;
    end if;
  end loop;

  -- updated_by / updated_at alone (e.g. the erase path) are not a passenger edit.
  if array_length(v_changed, 1) is null then
    return new;
  end if;

  insert into public.crm_booking_events (client_id, booking_id, action, detail, actor_email, source)
  values (new.client_id, new.booking_id, 'passenger_edited',
          jsonb_build_object('passenger_id', new.id, 'changed_fields', to_jsonb(v_changed)),
          v_actor, v_source);
  return new;
end;
$$;

revoke all on function public.crm_booking_passenger_audit() from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_audit() to service_role;

create trigger crm_booking_passengers_audit
  after insert or update or delete on public.crm_booking_passengers
  for each row
  execute function public.crm_booking_passenger_audit();

-- ---------------------------------------------------------------------------
-- 4. Write functions (the only path the app uses). Each one sets the actor for the audit
--    trigger, scopes every lookup by client_id AND booking_id, and maps bad input to
--    'invalid_passenger:<field>' so no raw SQL text reaches the caller.
-- ---------------------------------------------------------------------------

-- Trim the free-text fields; empty optional text becomes null.
create function public.crm_booking_passenger_normalise(p_row public.crm_booking_passengers)
returns public.crm_booking_passengers
language plpgsql
immutable
as $$
declare
  v public.crm_booking_passengers := p_row;
begin
  v.passport_name := btrim(coalesce(v.passport_name, ''));
  v.gender := nullif(btrim(coalesce(v.gender, '')), '');
  v.room_label := nullif(btrim(coalesce(v.room_label, '')), '');
  v.bed_pref := coalesce(nullif(btrim(coalesce(v.bed_pref, '')), ''), 'tbc');
  v.dietary := nullif(btrim(coalesce(v.dietary, '')), '');
  v.passport_status := coalesce(nullif(btrim(coalesce(v.passport_status, '')), ''), 'pending');
  v.note := nullif(btrim(coalesce(v.note, '')), '');
  v.source_note := nullif(btrim(coalesce(v.source_note, '')), '');
  return v;
end;
$$;

revoke all on function public.crm_booking_passenger_normalise(public.crm_booking_passengers) from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_normalise(public.crm_booking_passengers) to service_role;

-- Shared input checks: actor present, fields is a JSON object with only editable keys.
create function public.crm_booking_passenger_check_input(p_fields jsonb, p_actor text)
returns text
language plpgsql
as $$
declare
  v_key text;
begin
  if p_actor is null or length(btrim(p_actor)) = 0 then
    raise exception 'invalid_actor';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'invalid_passenger:fields';
  end if;
  for v_key in select jsonb_object_keys(p_fields)
  loop
    if v_key not in ('passport_name','gender','room_label','bed_pref','dietary',
                     'passport_status','passport_expiry','note','source_note') then
      raise exception 'field_not_editable:%', v_key;
    end if;
  end loop;
  return lower(btrim(p_actor));
end;
$$;

revoke all on function public.crm_booking_passenger_check_input(jsonb, text) from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_check_input(jsonb, text) to service_role;

create function public.crm_booking_passenger_create(
  p_client_id uuid,
  p_booking_id uuid,
  p_fields jsonb,
  p_actor text
)
returns jsonb
language plpgsql
as $$
declare
  v_actor text;
  v_booking public.crm_bookings;
  v_new public.crm_booking_passengers;
  v_count integer;
begin
  v_actor := public.crm_booking_passenger_check_input(p_fields, p_actor);
  perform set_config('crm_booking.actor', v_actor, true);
  perform set_config('crm_booking.source', 'staff', true);

  -- Lock the booking: concurrent adds to the same booking queue here, so the count limit
  -- and the next sort_order cannot race.
  select * into v_booking
    from public.crm_bookings
   where id = p_booking_id
     and client_id = p_client_id
   for update;
  if not found then
    raise exception 'booking_not_found';
  end if;
  if v_booking.status <> 'active' then
    raise exception 'booking_not_active';
  end if;

  select count(*) into v_count
    from public.crm_booking_passengers
   where booking_id = p_booking_id;
  if v_count >= 60 then
    raise exception 'invalid_passenger:too_many';
  end if;

  begin
    v_new := jsonb_populate_record(null::public.crm_booking_passengers, p_fields);
  exception
    when data_exception then
      raise exception 'invalid_passenger:input';
  end;
  v_new := public.crm_booking_passenger_normalise(v_new);
  v_new.id := gen_random_uuid();
  v_new.client_id := p_client_id;
  v_new.booking_id := p_booking_id;
  v_new.updated_by := v_actor;
  v_new.created_at := clock_timestamp();
  v_new.updated_at := v_new.created_at;
  select coalesce(max(sort_order), 0) + 1 into v_new.sort_order
    from public.crm_booking_passengers
   where booking_id = p_booking_id;

  begin
    insert into public.crm_booking_passengers select v_new.*;
  exception
    when check_violation or not_null_violation or string_data_right_truncation then
      raise exception 'invalid_passenger:input';
  end;

  perform public.crm_booking_clear_settings();
  return to_jsonb(v_new);
end;
$$;

revoke all on function public.crm_booking_passenger_create(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_create(uuid, uuid, jsonb, text) to service_role;

create function public.crm_booking_passenger_update(
  p_client_id uuid,
  p_booking_id uuid,
  p_passenger_id uuid,
  p_expected_updated_at timestamptz,
  p_fields jsonb,
  p_actor text
)
returns jsonb
language plpgsql
as $$
declare
  v_actor text;
  v_status text;
  v_row public.crm_booking_passengers;
  v_next public.crm_booking_passengers;
begin
  v_actor := public.crm_booking_passenger_check_input(p_fields, p_actor);
  perform set_config('crm_booking.actor', v_actor, true);
  perform set_config('crm_booking.source', 'staff', true);

  select status into v_status
    from public.crm_bookings
   where id = p_booking_id
     and client_id = p_client_id;
  if not found then
    raise exception 'booking_not_found';
  end if;
  if v_status <> 'active' then
    raise exception 'booking_not_active';
  end if;

  select * into v_row
    from public.crm_booking_passengers
   where id = p_passenger_id
     and booking_id = p_booking_id
     and client_id = p_client_id
   for update;
  if not found then
    raise exception 'passenger_not_found';
  end if;
  if v_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'conflict:stale:%', p_passenger_id;
  end if;

  begin
    v_next := jsonb_populate_record(v_row, p_fields);
  exception
    when data_exception then
      raise exception 'invalid_passenger:input';
  end;
  v_next := public.crm_booking_passenger_normalise(v_next);

  if to_jsonb(v_next) = to_jsonb(v_row) then
    perform public.crm_booking_clear_settings();
    return to_jsonb(v_row);
  end if;

  begin
    update public.crm_booking_passengers
       set passport_name = v_next.passport_name,
           gender = v_next.gender,
           room_label = v_next.room_label,
           bed_pref = v_next.bed_pref,
           dietary = v_next.dietary,
           passport_status = v_next.passport_status,
           passport_expiry = v_next.passport_expiry,
           note = v_next.note,
           source_note = v_next.source_note,
           updated_by = v_actor
     where id = p_passenger_id
       and booking_id = p_booking_id
       and client_id = p_client_id
     returning * into v_row;
  exception
    when check_violation or not_null_violation or string_data_right_truncation then
      raise exception 'invalid_passenger:input';
  end;

  perform public.crm_booking_clear_settings();
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.crm_booking_passenger_update(uuid, uuid, uuid, timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_update(uuid, uuid, uuid, timestamptz, jsonb, text) to service_role;

-- Removing a traveller is allowed on a cancelled booking too, so staff can clear personal data.
create function public.crm_booking_passenger_delete(
  p_client_id uuid,
  p_booking_id uuid,
  p_passenger_id uuid,
  p_expected_updated_at timestamptz,
  p_actor text
)
returns jsonb
language plpgsql
as $$
declare
  v_actor text;
  v_row public.crm_booking_passengers;
begin
  v_actor := public.crm_booking_passenger_check_input('{}'::jsonb, p_actor);
  perform set_config('crm_booking.actor', v_actor, true);
  perform set_config('crm_booking.source', 'staff', true);

  select * into v_row
    from public.crm_booking_passengers
   where id = p_passenger_id
     and booking_id = p_booking_id
     and client_id = p_client_id
   for update;
  if not found then
    raise exception 'passenger_not_found';
  end if;
  if v_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'conflict:stale:%', p_passenger_id;
  end if;

  delete from public.crm_booking_passengers
   where id = p_passenger_id
     and booking_id = p_booking_id
     and client_id = p_client_id;

  perform public.crm_booking_clear_settings();
  return jsonb_build_object('id', p_passenger_id, 'deleted', true);
end;
$$;

revoke all on function public.crm_booking_passenger_delete(uuid, uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.crm_booking_passenger_delete(uuid, uuid, uuid, timestamptz, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Erase an actor's email: same as 20261012200000 section 17, plus the new
--    crm_booking_passengers.updated_by column (marked '(erased)' like crm_bookings.created_by).
-- ---------------------------------------------------------------------------
create or replace function public.crm_booking_erase_actor_email(
  p_client_id uuid,
  p_email text,
  p_actor text
)
returns integer
language plpgsql
as $$
declare
  v_actor text;
  v_email text;
  v_count integer;
  v_bookings_count integer;
  v_members_count integer;
  v_passengers_count integer;
begin
  if p_actor is null or length(btrim(p_actor)) = 0 then
    raise exception 'invalid_actor';
  end if;

  v_email := nullif(btrim(coalesce(p_email, '')), '');

  if v_email is null then
    raise exception 'invalid_email';
  end if;

  v_actor := lower(btrim(p_actor));
  perform set_config('crm_booking.actor', v_actor, true);
  perform set_config('crm_booking.source', 'staff', true);

  perform set_config('crm_booking.erase', 'on', true);

  update public.crm_booking_events
     set actor_email = null
   where client_id = p_client_id
     and actor_email = lower(v_email);

  get diagnostics v_count = row_count;

  update public.crm_bookings
     set created_by = '(erased)'
   where client_id = p_client_id
     and lower(created_by) = lower(v_email);

  get diagnostics v_bookings_count = row_count;

  update public.crm_booking_members
     set granted_by = '(erased)'
   where client_id = p_client_id
     and lower(granted_by) = lower(v_email);

  get diagnostics v_members_count = row_count;

  update public.crm_booking_passengers
     set updated_by = '(erased)'
   where client_id = p_client_id
     and lower(updated_by) = lower(v_email);

  get diagnostics v_passengers_count = row_count;

  -- One audit event for the erasure itself; the erased email is never stored here.
  insert into public.crm_booking_events (
    client_id, booking_id, action, detail, actor_email, source
  )
  values (
    p_client_id,
    '00000000-0000-0000-0000-000000000000'::uuid,
    'actor_erased',
    jsonb_build_object('rows', v_count),
    v_actor,
    'staff'
  );

  perform set_config('crm_booking.erase', '', true);

  perform public.crm_booking_clear_settings();

  return v_count;
end;
$$;

revoke all on function public.crm_booking_erase_actor_email(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crm_booking_erase_actor_email(uuid, text, text) to service_role;
