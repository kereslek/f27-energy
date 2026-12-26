-- 029: a kályha célsávja és az „Én kapcsoltam” gomb (F27, a tulaj kérése 2026.12.26).
-- A szabályzó a kézi kapcsolásokból tanulja, hogy a vendég melegebbet vagy hűvösebbet szeretne. A tulaj saját
-- kapcsolása ettől nem különböztethető meg, ezért a gomb megjelöli: a 2 órán belüli kapcsolás nem a vendég kérése.
-- p_set = true: jelölés; false: csak olvas. Csak a tulaj hívhatja. Újrafuttatható.
create or replace function public.stove_target(p_set boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb; m jsonb;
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
  return jsonb_build_object('off', coalesce(s->'pref'->'off', '0'::jsonb), 'guest', (s->'pref'->>'guest_key') is not null,
    'win', s->'win'->'since', 'mine_at', m->'at'->0);
end $$;
revoke all on function public.stove_target(boolean) from public, anon;
grant execute on function public.stove_target(boolean) to authenticated;
