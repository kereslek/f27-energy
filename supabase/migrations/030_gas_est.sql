-- 030: a gázkonvektor becslése a célsáv-sorhoz (F27, a tulaj kérése 2026.12.26). A 029 függvényének bővítése:
-- 'gas' = a legutóbbi becslés (kW, Ft/óra, ideje) és a mai, tegnapi becsült m³. Csak a tulaj hívhatja. Újrafuttatható.
create or replace function public.stove_target(p_set boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb; m jsonb; g jsonb; d0 timestamptz := date_trunc('day', now() at time zone 'Europe/Budapest') at time zone 'Europe/Budapest';
begin
  if public.my_role() is distinct from 'owner' then raise exception 'csak a tulaj'; end if;
  select value into m from public.edge_state where key = 'stove_mine';
  if p_set then
    select jsonb_build_object('at', jsonb_agg(x)) into m from (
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
  return jsonb_build_object('gas', g, 'off', coalesce(s->'pref'->'off', '0'::jsonb), 'guest', (s->'pref'->>'guest_key') is not null,
    'win', s->'win'->'since', 'mine_at', m->'at'->0);
end $$;
revoke all on function public.stove_target(boolean) from public, anon;
grant execute on function public.stove_target(boolean) to authenticated;
