-- 035: ha a heat_poll() válasza útközben elveszett, a parancs ne vesszen el (audit, 2026.12.27). Csak az O2B-n. Újrafuttatható.
-- A Kali egyszerre egy parancson dolgozik, és közben nem kérdez: ami 3 mp-nél régebben "running", azt nem kapta meg.
-- Csak a legutolsó kérés mehet ki újra, régebbi soha.
create or replace function public.heat_poll(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; w boolean;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' or not exists (
      select 1 from public.edge_state where key = 'heat_key'
        and value->>'hash' = encode(extensions.digest(p_key, 'sha256'), 'hex')) then
    raise exception 'ismeretlen kulcs';
  end if;
  select coalesce(wake_until > now(), false) into w from public.heat_state;
  update public.heat_cmd set status = 'running', taken_at = now()
    where id = (select max(id) from public.heat_cmd)
      and (status = 'queued' and created_at > now() - interval '10 minutes'
        or status = 'running' and taken_at < now() - interval '3 seconds' and created_at > now() - interval '2 minutes')
    returning id, temp into c;
  return jsonb_build_object('fast', coalesce(w, false), 'cmd', case when c.id is null then null else jsonb_build_object('id', c.id, 'temp', c.temp) end);
end $$;
revoke all on function public.heat_poll(text) from public, authenticated;
grant execute on function public.heat_poll(text) to anon;
