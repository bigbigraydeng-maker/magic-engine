-- Behaviour checks for supabase/migrations/20261216100000_crm_booking_passengers.sql
-- Run on a THROWAWAY local Postgres only, after the tour catalog migrations,
-- 20261012200000_crm_booking_tracker.sql, 20261013100000_crm_booking_origin_evidence.sql
-- and the migration under test. Safe to run after the other crm_booking test files (own fixture ids).
-- Run with psql -v ON_ERROR_STOP=1; every line printed as PASS/FAIL at the end is one check and
-- any FAIL raises at the end. A = client a1, B = client b2. Names are made up.

create temp table presults(name text, ok boolean, detail text); grant all on presults to public;
create temp table pctx(k text primary key, v text); grant all on pctx to public;

create function pg_temp.pcheck(n text, c boolean, d text default '') returns void language sql as $$
  insert into presults values (n, coalesce(c, false), d) $$;

-- Fingerprint of the traveller table and the audit log: a refused call must move neither.
create function pg_temp.pfp() returns text language sql as $$
  select md5(
    coalesce((select string_agg(to_jsonb(p)::text, '|' order by p.id) from public.crm_booking_passengers p), '') ||
    (select count(*)::text from public.crm_booking_events)
  );
$$;

-- Run one statement that must fail with a message LIKE p_pat and must leave everything unchanged.
create function pg_temp.prefused(n text, q text, pat text) returns void language plpgsql as $$
declare v_before text := pg_temp.pfp(); v_err text := 'no error';
begin
  begin execute q; exception when others then v_err := sqlerrm; end;
  insert into presults values (n, v_err like pat and pg_temp.pfp() = v_before,
    format('error=%s unchanged=%s', v_err, pg_temp.pfp() = v_before));
end $$;

create function pg_temp.pid(p_key text) returns uuid language sql as $$
  select v::uuid from pctx where k = p_key $$;

create function pg_temp.ptok(p_id uuid) returns timestamptz language sql as $$
  select updated_at from public.crm_booking_passengers where id = p_id $$;

insert into public.contacts(id, client_id) values
 ('cccccccc-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1'),
 ('cccccccc-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a1'),
 ('cccccccc-0000-0000-0000-0000000000f9', '00000000-0000-0000-0000-0000000000b2');
insert into public.tour_catalog_tours(id, client_id, slug, destination, tier, name, manages_departures) values
 ('aaaaaaaa-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', 'pax-a1', 'china', 'pax', 'Pax A1 tour', true),
 ('bbbbbbbb-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000b2', 'pax-b1', 'china', 'pax', 'Pax B1 tour', true);
insert into public.tour_catalog_departures(id, tour_id, client_id, depart_on, return_on, status, status_source) values
 ('aaaaaaaa-0000-0000-0000-0000000000f2', 'aaaaaaaa-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '2029-05-01', '2029-05-12', 'open', 'manual'),
 ('bbbbbbbb-0000-0000-0000-0000000000f2', 'bbbbbbbb-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000b2', '2029-05-01', '2029-05-12', 'open', 'manual');

-- Two bookings for A (one will be cancelled), one for B.
do $$ declare v jsonb; begin
  v := public.crm_booking_create('00000000-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-0000000000f1',
    'aaaaaaaa-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-0000000000f2', date '2029-01-02', 2::smallint, false, null, 'Staff1@Example.com');
  insert into pctx values ('bkA', v->>'id');
  v := public.crm_booking_create('00000000-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-0000000000f2',
    'aaaaaaaa-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-0000000000f2', date '2029-01-02', 1::smallint, false, null, 'Staff1@Example.com');
  insert into pctx values ('bkA2', v->>'id');
  v := public.crm_booking_create('00000000-0000-0000-0000-0000000000b2', 'cccccccc-0000-0000-0000-0000000000f9',
    'bbbbbbbb-0000-0000-0000-0000000000f1', 'bbbbbbbb-0000-0000-0000-0000000000f2', date '2029-01-02', 1::smallint, false, null, 'StaffB@Example.com');
  insert into pctx values ('bkB', v->>'id');
end $$;

-- P01..P03 create
do $$ declare v jsonb; v_ev public.crm_booking_events; begin
  v := public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'),
    '{"passport_name":"  Test Traveller One ","room_label":" R3 ","dietary":"","gender":"female"}', 'Staff1@Example.com');
  insert into pctx values ('p1', v->>'id');
  perform pg_temp.pcheck('P01 create trims text, blanks become null, defaults applied, sort_order 1',
    v->>'passport_name' = 'Test Traveller One' and v->>'room_label' = 'R3' and (v->>'dietary') is null
      and v->>'bed_pref' = 'tbc' and v->>'passport_status' = 'pending' and (v->>'sort_order')::int = 1
      and v->>'updated_by' = 'staff1@example.com' and v->>'client_id' = '00000000-0000-0000-0000-0000000000a1', v::text);
  select * into v_ev from public.crm_booking_events
   where booking_id = pg_temp.pid('bkA') and action = 'passenger_added';
  perform pg_temp.pcheck('P02 one passenger_added event, staff source, actor set, no personal data in detail',
    v_ev.source = 'staff' and v_ev.actor_email = 'staff1@example.com'
      and v_ev.detail = jsonb_build_object('passenger_id', v->>'id')
      and v_ev.detail::text not like '%Traveller%', to_jsonb(v_ev)::text);
  v := public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'),
    '{"passport_name":"Test Traveller Two","bed_pref":"twin","passport_status":"received","passport_expiry":"2031-02-03"}', 'Staff1@Example.com');
  insert into pctx values ('p2', v->>'id');
  perform pg_temp.pcheck('P03 second traveller gets sort_order 2 and keeps given values',
    (v->>'sort_order')::int = 2 and v->>'bed_pref' = 'twin' and v->>'passport_expiry' = '2031-02-03', v::text);
end $$;

-- P03a..P03c bed type default and source note
do $$ declare v jsonb; v_ev public.crm_booking_events; begin
  v := public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'),
    '{"passport_name":"Test Traveller Three"}', 'Staff1@Example.com');
  insert into pctx values ('p3', v->>'id');
  perform pg_temp.pcheck('P03a a new traveller with no bed type given gets bed_pref = tbc and no source note',
    v->>'bed_pref' = 'tbc' and (v->>'source_note') is null, v::text);
  v := public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'), pg_temp.pid('p3'),
    pg_temp.ptok(pg_temp.pid('p3')), '{"bed_pref":"queen","source_note":"  guest email 12-12 "}', 'Staff1@Example.com');
  select * into v_ev from public.crm_booking_events
   where booking_id = pg_temp.pid('bkA') and action = 'passenger_edited'
     and detail->>'passenger_id' = v->>'id';
  perform pg_temp.pcheck('P03b source note is stored trimmed and logged only as a changed field name',
    v->>'source_note' = 'guest email 12-12' and v->>'bed_pref' = 'queen'
      and v_ev.detail->'changed_fields' = '["bed_pref","source_note"]'::jsonb
      and v_ev.detail::text not like '%guest email%', coalesce(to_jsonb(v_ev)::text, 'no event'));
  perform public.crm_booking_passenger_delete('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'), pg_temp.pid('p3'),
    pg_temp.ptok(pg_temp.pid('p3')), 'Staff1@Example.com');
end $$;
select pg_temp.prefused('P03c a source note over 200 characters is refused',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', %L, jsonb_build_object('passport_name','X','source_note',repeat('s',201)), 'Staff1@Example.com')$q$, pg_temp.pid('bkA')),
  'invalid_passenger:input');

-- P04..P09 cross-client and cross-booking targeting is refused and moves nothing
select pg_temp.prefused('P04 client B cannot add a traveller to client A''s booking',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000b2', %L, '{"passport_name":"X"}', 'StaffB@Example.com')$q$, pg_temp.pid('bkA')),
  'booking_not_found');
select pg_temp.prefused('P05 client B cannot edit client A''s traveller (even with the right booking id)',
  format($q$select public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000b2', %L, %L, %L, '{"note":"x"}', 'StaffB@Example.com')$q$,
    pg_temp.pid('bkA'), pg_temp.pid('p1'), pg_temp.ptok(pg_temp.pid('p1'))),
  'booking_not_found');
select pg_temp.prefused('P06 client B cannot edit client A''s traveller through B''s own booking',
  format($q$select public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000b2', %L, %L, %L, '{"note":"x"}', 'StaffB@Example.com')$q$,
    pg_temp.pid('bkB'), pg_temp.pid('p1'), pg_temp.ptok(pg_temp.pid('p1'))),
  'passenger_not_found');
select pg_temp.prefused('P07 client B cannot delete client A''s traveller through B''s own booking',
  format($q$select public.crm_booking_passenger_delete('00000000-0000-0000-0000-0000000000b2', %L, %L, %L, 'StaffB@Example.com')$q$,
    pg_temp.pid('bkB'), pg_temp.pid('p1'), pg_temp.ptok(pg_temp.pid('p1'))),
  'passenger_not_found');
select pg_temp.prefused('P08 a traveller cannot be edited through another booking of the same client',
  format($q$select public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', %L, %L, %L, '{"note":"x"}', 'Staff1@Example.com')$q$,
    pg_temp.pid('bkA2'), pg_temp.pid('p1'), pg_temp.ptok(pg_temp.pid('p1'))),
  'passenger_not_found');
select pg_temp.prefused('P09 a direct insert pointing at another client''s booking is refused',
  format($q$insert into public.crm_booking_passengers(client_id, booking_id, sort_order, passport_name, updated_by)
    values ('00000000-0000-0000-0000-0000000000b2', %L, 50, 'X', 'x@y.zz')$q$, pg_temp.pid('bkA')),
  'cross_client_reference:booking');

-- P10..P13 bad input
select pg_temp.prefused('P10 unknown field refused',
  format($q$select public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', %L, %L, %L, '{"client_id":"00000000-0000-0000-0000-0000000000b2"}', 'Staff1@Example.com')$q$,
    pg_temp.pid('bkA'), pg_temp.pid('p1'), pg_temp.ptok(pg_temp.pid('p1'))),
  'field_not_editable:client_id');
select pg_temp.prefused('P11 bed_pref outside the list refused',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', %L, '{"passport_name":"X","bed_pref":"king"}', 'Staff1@Example.com')$q$, pg_temp.pid('bkA')),
  'invalid_passenger:input');
select pg_temp.prefused('P12 blank passport name refused',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', %L, '{"passport_name":"   "}', 'Staff1@Example.com')$q$, pg_temp.pid('bkA')),
  'invalid_passenger:input');
select pg_temp.prefused('P13 malformed date refused',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', %L, '{"passport_name":"X","passport_expiry":"31/02/2031"}', 'Staff1@Example.com')$q$, pg_temp.pid('bkA')),
  'invalid_passenger:input');

-- P14..P16 update, stale token, audit detail
do $$ declare v jsonb; v_ev public.crm_booking_events; v_old timestamptz; begin
  v_old := pg_temp.ptok(pg_temp.pid('p1'));
  insert into pctx values ('p1_old_tok', v_old::text);
  v := public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'), pg_temp.pid('p1'),
    v_old, '{"room_label":"R4","dietary":"Vegetarian, no nuts"}', 'Staff2@Example.com');
  perform pg_temp.pcheck('P14 update writes the fields, keeps the rest, moves the token',
    v->>'room_label' = 'R4' and v->>'dietary' = 'Vegetarian, no nuts' and v->>'passport_name' = 'Test Traveller One'
      and v->>'updated_by' = 'staff2@example.com' and (v->>'updated_at')::timestamptz > v_old, v::text);
  select * into v_ev from public.crm_booking_events
   where booking_id = pg_temp.pid('bkA') and action = 'passenger_edited'
     and detail->>'passenger_id' = pg_temp.pid('p1')::text;
  perform pg_temp.pcheck('P15 one passenger_edited event naming only the changed fields',
    v_ev.detail->'changed_fields' = '["room_label","dietary"]'::jsonb and v_ev.actor_email = 'staff2@example.com'
      and v_ev.detail::text not like '%Vegetarian%', to_jsonb(v_ev)::text);
end $$;
select pg_temp.prefused('P16 the old token is now stale',
  format($q$select public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', %L, %L, %L, '{"note":"x"}', 'Staff1@Example.com')$q$,
    pg_temp.pid('bkA'), pg_temp.pid('p1'), (select v from pctx where k = 'p1_old_tok')),
  'conflict:stale:%');

-- P17 a no-change update writes no event
do $$ declare n_before int; n_after int; v jsonb; begin
  select count(*) into n_before from public.crm_booking_events where booking_id = pg_temp.pid('bkA');
  v := public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'), pg_temp.pid('p1'),
    pg_temp.ptok(pg_temp.pid('p1')), '{"room_label":"R4"}', 'Staff1@Example.com');
  select count(*) into n_after from public.crm_booking_events where booking_id = pg_temp.pid('bkA');
  perform pg_temp.pcheck('P17 an update that changes nothing writes no event', n_after = n_before, format('%s -> %s', n_before, n_after));
end $$;

-- P18..P20 delete
select pg_temp.prefused('P18 delete with a stale token refused',
  format($q$select public.crm_booking_passenger_delete('00000000-0000-0000-0000-0000000000a1', %L, %L, %L, 'Staff1@Example.com')$q$,
    pg_temp.pid('bkA'), pg_temp.pid('p2'), timestamptz '2000-01-01'),
  'conflict:stale:%');
do $$ declare v jsonb; begin
  v := public.crm_booking_passenger_delete('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'), pg_temp.pid('p2'),
    pg_temp.ptok(pg_temp.pid('p2')), 'Staff1@Example.com');
  perform pg_temp.pcheck('P19 delete removes the row',
    not exists (select 1 from public.crm_booking_passengers where id = pg_temp.pid('p2')), v::text);
  perform pg_temp.pcheck('P20 delete writes one passenger_removed event',
    (select count(*) = 1 from public.crm_booking_events where booking_id = pg_temp.pid('bkA')
       and action = 'passenger_removed' and detail = jsonb_build_object('passenger_id', pg_temp.pid('p2'))));
end $$;

-- P21..P23 cancelled booking: no adds or edits, but removal is allowed (clearing personal data)
do $$ begin
  perform public.crm_booking_cancel('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA'),
    (select updated_at from public.crm_bookings where id = pg_temp.pid('bkA')), 'Plans changed', 'Staff1@Example.com');
end $$;
select pg_temp.prefused('P21 no new traveller on a cancelled booking',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', %L, '{"passport_name":"X"}', 'Staff1@Example.com')$q$, pg_temp.pid('bkA')),
  'booking_not_active');
select pg_temp.prefused('P22 no edit on a cancelled booking',
  format($q$select public.crm_booking_passenger_update('00000000-0000-0000-0000-0000000000a1', %L, %L, %L, '{"note":"x"}', 'Staff1@Example.com')$q$,
    pg_temp.pid('bkA'), pg_temp.pid('p1'), pg_temp.ptok(pg_temp.pid('p1'))),
  'booking_not_active');

-- P23 the 61st traveller on one booking is refused
do $$ declare i int; begin
  for i in 1..60 loop
    perform public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', pg_temp.pid('bkA2'),
      jsonb_build_object('passport_name', 'Bulk Traveller ' || i), 'Staff1@Example.com');
  end loop;
end $$;
select pg_temp.prefused('P23 the 61st traveller on one booking is refused',
  format($q$select public.crm_booking_passenger_create('00000000-0000-0000-0000-0000000000a1', %L, '{"passport_name":"X"}', 'Staff1@Example.com')$q$, pg_temp.pid('bkA2')),
  'invalid_passenger:too_many');

-- P24..P25 erasure also clears updated_by on travellers, without logging a passenger edit
do $$ declare n_edits_before int; n_edits_after int; begin
  select count(*) into n_edits_before from public.crm_booking_events where action = 'passenger_edited';
  perform public.crm_booking_erase_actor_email('00000000-0000-0000-0000-0000000000a1', 'staff2@example.com', 'Admin@Example.com');
  select count(*) into n_edits_after from public.crm_booking_events where action = 'passenger_edited';
  perform pg_temp.pcheck('P24 erase marks the traveller''s updated_by as (erased)',
    (select updated_by from public.crm_booking_passengers where id = pg_temp.pid('p1')) = '(erased)');
  perform pg_temp.pcheck('P25 erase writes no passenger_edited event', n_edits_after = n_edits_before,
    format('%s -> %s', n_edits_before, n_edits_after));
end $$;

select pg_temp.pcheck('P26 erase leaves client B''s rows alone',
  not exists (select 1 from public.crm_booking_passengers where client_id = '00000000-0000-0000-0000-0000000000b2' and updated_by = '(erased)'));

-- P27..P30 access: only service_role, policy shape exactly the template
select pg_temp.pcheck('P27 row level security is on',
  (select relrowsecurity from pg_class where oid = 'public.crm_booking_passengers'::regclass));
select pg_temp.pcheck('P28 exactly one policy: FOR ALL TO service_role USING (true) WITH CHECK (true)',
  (select count(*) = 1 and bool_and(cmd = 'ALL' and roles = '{service_role}' and qual = 'true' and with_check = 'true')
     from pg_policies where schemaname = 'public' and tablename = 'crm_booking_passengers'));
set role anon;
do $$ declare v_err text := 'no error'; begin
  begin perform count(*) from public.crm_booking_passengers; exception when insufficient_privilege then v_err := 'denied'; end;
  insert into presults values ('P29 anon cannot read travellers', v_err = 'denied', v_err);
end $$;
reset role;
set role authenticated;
do $$ declare v_err text := 'no error'; begin
  begin perform count(*) from public.crm_booking_passengers; exception when insufficient_privilege then v_err := 'denied'; end;
  insert into presults values ('P30 authenticated cannot read travellers', v_err = 'denied', v_err);
end $$;
reset role;

-- P31 deleting the contact cascades the booking and its travellers away
do $$ begin
  delete from public.contacts where id = 'cccccccc-0000-0000-0000-0000000000f2';
  perform pg_temp.pcheck('P31 travellers go with their booking',
    not exists (select 1 from public.crm_booking_passengers where booking_id = pg_temp.pid('bkA2')));
end $$;

select name, case when ok then 'PASS' else 'FAIL' end as r, left(detail, 160) as detail from presults order by name;
do $$ begin if exists (select 1 from presults where ok is not true) then raise exception 'crm booking passenger checks FAILED'; end if; end $$;
