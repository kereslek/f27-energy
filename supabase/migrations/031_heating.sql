-- 031: gázkazán-termosztát (O2B, Computherm E400RF) az otthoni Kali gépről, CSAK OLVASÁS (a tulaj, 2026.12.27).
-- A Kali 5 percenként meghívja a heat_push()-t; a kulcsnak itt csak az SHA-256 lenyomata van (edge_state 'heat_key').
-- A függvény csak a H1 állapotsorát tudja írni, mást nem olvas és nem módosít. Csak az O2B-n kell futtatni. Újrafuttatható.
insert into public.devices (pink, role, room, label) values ('H1', 'heating', 'etkezo', 'Gázkazán termosztátja')
  on conflict (pink) do update set role = excluded.role, room = excluded.room, label = excluded.label;

create or replace function public.heat_push(p_key text, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare s jsonb; l record;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' or not exists (
      select 1 from public.edge_state where key = 'heat_key'
        and value->>'hash' = encode(extensions.digest(p_key, 'sha256'), 'hex')) then
    raise exception 'ismeretlen kulcs';
  end if;
  -- csak az ismert mezők, ellenőrzött típussal és tartománnyal
  s := jsonb_build_object('room_c', round((p->>'room_c')::numeric, 1), 'set_c', round((p->>'set_c')::numeric, 1),
    'heat', (p->>'heat')::boolean, 'power', (p->>'power')::boolean, 'auto', (p->>'auto')::boolean);
  if exists (select 1 from jsonb_each(s) e where e.value = 'null'::jsonb)
     or (s->>'room_c')::numeric not between -10 and 60 or (s->>'set_c')::numeric not between 0 and 60 then
    raise exception 'hibás mérés';
  end if;
  perform pg_advisory_xact_lock(hashtext('heat_push'));
  select ts, status into l from public.device_status where pink = 'H1' order by ts desc limit 1;
  if l.status = s and l.ts > now() - interval '25 minutes' then return 'valtozatlan'; end if;
  insert into public.device_status (pink, online, status) values ('H1', true, s);
  return 'ok';
end $$;
revoke all on function public.heat_push(text, jsonb) from public, authenticated;
grant execute on function public.heat_push(text, jsonb) to anon;

-- a bemutató linken ez se látszik (a levett fűtésből kiderülhetne, hogy üres a ház), ahogy a mozgásérzékelő sem
drop policy if exists device_status_share on public.device_status;
create policy device_status_share on public.device_status for select to anon
  using ((select public.share_ok()) and ts > now() - interval '48 hours' and pink not in ('M1', 'H1'));
