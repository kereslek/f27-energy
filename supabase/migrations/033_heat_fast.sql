-- 033: gyors hőfok-parancs (a tulaj, 2026.12.27: "iszonyat lassú volt", mérve 57 mp). Csak az O2B-n. Újrafuttatható.
-- A Kali folyamatosan fut, és a könnyű heat_poll()-lal pár másodpercenként kérdez. Ha a dashboardon kinyitják a hőfok-ablakot
-- (heat_wake), 3 percig sűrűn kérdez, így a parancs 1-2 mp alatt odaér. A mérést továbbra is a heat_push() küldi, percenként.
alter table public.heat_state add column if not exists wake_until timestamptz;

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
    where id = (select id from public.heat_cmd where status = 'queued' and created_at > now() - interval '10 minutes'
                order by id desc limit 1 for update skip locked)
    returning id, temp into c;
  return jsonb_build_object('fast', coalesce(w, false), 'cmd', case when c.id is null then null else jsonb_build_object('id', c.id, 'temp', c.temp) end);
end $$;
revoke all on function public.heat_poll(text) from public, authenticated;
grant execute on function public.heat_poll(text) to anon;

create or replace function public.heat_wake() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.my_role(), '') not in ('owner', 'member') then raise exception 'csak a tulaj és a családtag' using errcode = '42501'; end if;
  update public.heat_state set wake_until = now() + interval '3 minutes';
end $$;
revoke all on function public.heat_wake() from public, anon;
grant execute on function public.heat_wake() to authenticated;
create index if not exists heat_cmd_queued on public.heat_cmd (id) where status = 'queued';
notify pgrst, 'reload schema';
