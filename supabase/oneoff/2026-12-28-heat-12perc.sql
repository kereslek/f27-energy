-- A tulaj kérése (2026.12.28 este), EGYSZERI, nem szabály: 12 perc gázfűtés, utána pontosan a korábbi beállítás megy tovább. Csak O2B.
-- A visszaállítást percenkénti pg_cron végzi, és utána törli magát. Ha közben valaki a dashboardon állít, az nyer.
create or replace function public.heat_once_tick() returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb; c record; s record; w numeric; u bigint;
begin
  select value into v from public.edge_state where key = 'heat_once';
  if v is null or exists (select 1 from public.heat_cmd where id > (v->>'id')::bigint) then
    delete from public.edge_state where key = 'heat_once'; perform cron.unschedule('o2b-heat-once'); return;
  end if;
  select * into c from public.heat_cmd where id = (v->>'id')::bigint;
  if c.status in ('expired', 'replaced') then
    delete from public.edge_state where key = 'heat_once'; perform cron.unschedule('o2b-heat-once'); return;
  end if;
  if c.taken_at is null then return; end if;
  w := extract(epoch from c.taken_at + interval '12 minutes' - now());
  if w > 58 then return; end if;
  if w > 0 then perform pg_sleep(w); end if;
  if exists (select 1 from public.heat_cmd where id > c.id) then return; end if;   -- a következő kör takarít
  u := (v->>'until')::bigint;
  if u is not null and u < extract(epoch from now()) then
    insert into public.heat_cmd (temp, fine, valid_until, note, created_by) values (round((v->>'goal')::numeric * 2) / 2, false, now() + interval '3 hours', 'egyszeri fűtés vége', null);
  else
    insert into public.heat_cmd (temp, fine, hours, valid_until, note, created_by) values ((v->>'goal')::numeric, (v->>'fine')::boolean,
      case when u is not null then greatest(1, round((u - extract(epoch from now())) / 3600.0))::integer end, now() + interval '3 hours', 'egyszeri fűtés vége', null);
  end if;
  delete from public.edge_state where key = 'heat_once'; perform cron.unschedule('o2b-heat-once');
end $$;
revoke all on function public.heat_once_tick() from public, anon, authenticated;

do $$
declare o record; u text; i bigint;
begin
  if exists (select 1 from public.heat_cmd where note = 'egyszeri 12 perc' or note = 'egyszeri fűtés vége') or exists (select 1 from public.edge_state where key = 'heat_once') then return; end if;
  perform pg_advisory_xact_lock(hashtext('heat_push'));
  select * into o from public.heat_state;
  if o.ts is null or o.ts < now() - interval '10 minutes' or not o.power then raise exception 'a termosztát most nem érhető el'; end if;
  if o.heat or o.room not between 18 and 23 or o.goal is null then raise exception 'most nem indítható'; end if;
  select status->>'until' into u from public.device_status where pink = 'H1' order by ts desc limit 1;
  insert into public.heat_cmd (temp, fine, valid_until, note, created_by) values (ceil(o.room * 2) / 2 + 0.5, false, now() + interval '5 minutes', 'egyszeri 12 perc', null) returning id into i;
  insert into public.edge_state (key, value) values ('heat_once', jsonb_build_object('id', i, 'goal', o.goal, 'fine', o.fine, 'until', u));
  perform cron.schedule('o2b-heat-once', '* * * * *', 'select public.heat_once_tick()');
end $$;
