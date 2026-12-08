-- 电话后 AI 自动起草的信（设计稿 docs/specs/2026-12-08-crm-post-call-auto-draft.md）。
-- 1) surface 允许值加 post_call：系统在一通电话分析完后自己起草的信，放在「电话后要发的信」页等人放行。
-- 2) source_call_id：这封信是哪通电话之后写的。同一通电话只起草一次（唯一约束兜底）。
-- 3) discarded_at / discarded_by：员工点了「不发了」。作废不删行，原稿留着做跟踪。
-- 不改 RLS：表已是 service_role 模板（20261128120000）。

alter table public.crm_ai_letters drop constraint crm_ai_letters_surface_check;
alter table public.crm_ai_letters
  add constraint crm_ai_letters_surface_check check (surface in ('drawer', 'letters_page', 'day7_page', 'post_call'));

alter table public.crm_ai_letters
  add column source_call_id uuid references public.telephony_calls(id) on delete set null,
  add column discarded_at timestamptz,
  add column discarded_by text;

create unique index crm_ai_letters_source_call_idx
  on public.crm_ai_letters (client_id, source_call_id)
  where source_call_id is not null;

-- 外键单独的索引：删通话记录（on delete set null）时不用整表扫。
create index crm_ai_letters_source_call_fk_idx
  on public.crm_ai_letters (source_call_id)
  where source_call_id is not null;

comment on column public.crm_ai_letters.source_call_id is '电话后起草的信：对应 telephony_calls.id；同一通电话最多一封。';
comment on column public.crm_ai_letters.discarded_at is '员工点「不发了」的时间；有值的草稿不再显示、不能放行。';
