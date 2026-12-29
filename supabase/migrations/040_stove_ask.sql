-- 040: „Te voltál?” kérdés az „Én kapcsoltam” gomb helyett (F27, a tulaj kérése, 2026.12.29). Újrafuttatható.
-- A 039 UTÁN fusson. A stove_target() a tulajnak visszaadja a legfrissebb, meg nem válaszolt kézi
-- kályha-kapcsolást (q); a stove_answer() a választ pontosan ahhoz az egy kapcsoláshoz írja.
create or replace function public.stove_target(p_set boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb; m jsonb; g jsonb; q jsonb; d0 timestamptz := date_trunc('day', now() at time zone 'Europe/Budapest') at time zone 'Europe/Budapest';
begin
  if public.my_role() is distinct from 'owner' and (coalesce(p_set, true) or not public.share_full()) then raise exception 'csak a tulaj'; end if;
  select value into m from public.edge_state where key = 'stove_mine';
  if p_set then
    select coalesce(m, '{}'::jsonb) || jsonb_build_object('at', jsonb_agg(x)) into m from (
      select x from (select jsonb_array_elements(coalesce(m->'at', '[]'::jsonb)) as x
                     union all select to_jsonb(now())) q order by x desc limit 20) z;
    insert into public.edge_state(key, value, updated_at) values ('stove_mine', m, now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
  select value into s from public.edge_state where key = 'stove';
  -- a becslés félórás pontok átlaga szorozva az eltelt órákkal (kihagyott kör nem torzít)
  with e as (select t, (entry->'gas'->'est'->>'m3h')::numeric v, entry->'gas'->'est' x from public.stove_log
             where t >= d0 - interval '1 day' and jsonb_typeof(entry->'gas'->'est') = 'object')
  select jsonb_build_object('kw', l.x->'kw', 'fth', l.x->'fth', 'at', l.t,
    'today', (select case when min(t) < d0 + interval '90 minutes' then round(avg(v) * (extract(epoch from now() - d0) / 3600)::numeric, 2) end from e where t >= d0),
    'yday', (select case when count(*) >= 24 then round(avg(v) * 24, 2) end from e where t < d0)) into g
  from (select t, x from e order by t desc limit 1) l;
  -- a legfrissebb, még meg nem válaszolt kézi kapcsolás (2 óráig kérdezünk rá), csak a tulajnak
  if public.my_role() = 'owner' then
    select jsonb_build_object('id', x->'at', 'at', coalesce(x->'press', x->'at'), 'kind', x->'kind', 'stage', x->'stage') into q
      from jsonb_array_elements(case when jsonb_typeof(s->'pref'->'g') = 'array' then s->'pref'->'g' else '[]'::jsonb end) x
      where x->>'kind' in ('on', 'off') and (x->>'at')::numeric > (extract(epoch from now()) - 7200) * 1000
        and not coalesce((x->>'pre')::boolean, false) and not coalesce((x->>'timer')::boolean, false) and not coalesce((x->>'left')::boolean, false)
        and not coalesce(m->'own' @> (x->'at'), false) and not coalesce(m->'guest' @> (x->'at'), false)
      order by (x->>'at')::numeric desc limit 1;
  end if;
  return jsonb_build_object('gas', g, 'off', coalesce(s->'pref'->'off', '0'::jsonb), 'guest', (s->'pref'->>'guest_key') is not null,
    'win', s->'win'->'since', 'mine_at', m->'at'->0, 'q', q);
end $$;
revoke all on function public.stove_target(boolean) from public, anon;
grant execute on function public.stove_target(boolean) to authenticated, anon;

create or replace function public.stove_answer(p_id bigint, p_own boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; m jsonb; k text := case when p_own then 'own' else 'guest' end; l jsonb;
begin
  if public.my_role() is distinct from 'owner' then raise exception 'csak a tulaj' using errcode = '42501'; end if;
  if p_id is null or p_own is null then raise exception 'hiányzó válasz' using errcode = '22023'; end if;
  select value into s from public.edge_state where key = 'stove';
  if not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(s->'pref'->'g') = 'array' then s->'pref'->'g' else '[]'::jsonb end) x
                 where x->>'at' = p_id::text and x->>'kind' in ('on', 'off')) then
    raise exception 'nincs ilyen kapcsolás' using errcode = 'P0002';
  end if;
  insert into public.edge_state(key, value, updated_at) values ('stove_mine', '{}'::jsonb, now()) on conflict (key) do nothing;
  select value into m from public.edge_state where key = 'stove_mine' for update;
  if not coalesce(m->'own' @> to_jsonb(p_id), false) and not coalesce(m->'guest' @> to_jsonb(p_id), false) then
    select jsonb_agg(v order by v::text::numeric desc) into l from (
      select v from (select to_jsonb(p_id) v union all select jsonb_array_elements(coalesce(m->k, '[]'::jsonb))) z
      order by v::text::numeric desc limit 40) y;
    update public.edge_state set value = m || jsonb_build_object(k, l), updated_at = now() where key = 'stove_mine';
  end if;
  return public.stove_target(false);
end $$;
revoke all on function public.stove_answer(bigint, boolean) from public, anon;
grant execute on function public.stove_answer(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';
