-- Tailor-made 行程单：同一个报价编号允许用在多张单上（同一位客人的改版单 / 不同方案）。
-- 只去掉一条唯一约束，换成普通索引；不改任何已有行，不碰 RLS。留给 Ray 亲手合、亲手应用。
--
-- 为什么：CTS 顾问会直接用自家订单号当报价编号（CTS4270104 等），同一位客人改一版行程
-- 就新开一张单、填同一个号。原约束 (client_id, quote_ref) unique 让第二张单永远存不上
-- （2026-12-08 Bigio 夫妇那张单实测：编辑页每 1.5 秒自动保存一次，全部报 duplicate key），
-- 顾问以前只能手动改成 CTS4270408R、CTS04270826 这类变体绕过去。
--
-- 代码里没有任何地方靠这条约束「按编号找唯一一张单」：所有读写都按 id。
-- 自动生成的 CTS-2026-xxxx 取「当年最大号 + 1」，两个顾问同一秒点「新建」可能拿到同一个号，
-- 现在不再被拦——编号只是显示用，顾问可在页面上改，可接受。
--
-- 回退：先确认没有重复编号（select client_id, quote_ref, count(*) ... having count(*) > 1），再
--   drop index if exists public.idx_tailor_made_client_quote_ref;
--   alter table public.tailor_made_itineraries
--     add constraint tailor_made_itineraries_quote_ref_per_client unique (client_id, quote_ref);

alter table public.tailor_made_itineraries
  drop constraint if exists tailor_made_itineraries_quote_ref_per_client;

-- 生成下一个编号时按 (client_id, quote_ref) 查最大号，原约束顺带提供的索引要补回来。
create index if not exists idx_tailor_made_client_quote_ref
  on public.tailor_made_itineraries (client_id, quote_ref);
