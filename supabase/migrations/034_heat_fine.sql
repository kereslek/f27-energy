-- 034: 0,1 fokos szabályzás és az üzemidő összehasonlítása (a tulaj, 2026.12.27). Csak az O2B-n. Újrafuttatható.
-- A termosztát csak fél fokot ismer: a Kali a mért hőfok szerint a szomszédos fél fokok közt vált (goal = a kért hőfok).
alter table public.heat_cmd drop constraint if exists heat_cmd_temp_check;
alter table public.heat_cmd add constraint heat_cmd_temp_check check (temp between 16 and 24);   -- numeric(3,1): tizedfok
alter table public.heat_state add column if not exists room numeric, add column if not exists goal numeric, add column if not exists fine boolean not null default false;
create table if not exists public.heat_hourly (
  hour timestamptz not null, fine boolean not null,   -- fine: tizedes szabályzás; különben a termosztát maga szabályoz fél fokra
  on_s integer not null default 0, cov_s integer not null default 0, starts integer not null default 0,
  room_s numeric not null default 0, goal_s numeric not null default 0,   -- hőfok * mp (súlyozott átlaghoz)
  primary key (hour, fine)
);
alter table public.heat_hourly enable row level security;
revoke all on public.heat_hourly from public, anon, authenticated;
grant select on public.heat_hourly to authenticated;
drop policy if exists heat_hourly_read on public.heat_hourly;
create policy heat_hourly_read on public.heat_hourly for select to authenticated using ((select public.my_role()) in ('owner', 'member'));

create or replace function public.heat_push(p_key text, p jsonb, p_ack jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; l record; o record; c record; r text := 'ok'; h boolean; g numeric; f boolean; a timestamptz; b timestamptz; n timestamptz := now(); gap interval; sec integer;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' or not exists (
      select 1 from public.edge_state where key = 'heat_key'
        and value->>'hash' = encode(extensions.digest(p_key, 'sha256'), 'hex')) then
    raise exception 'ismeretlen kulcs';
  end if;
  s := jsonb_build_object('room_c', round((p->>'room_c')::numeric, 1), 'set_c', round((p->>'set_c')::numeric, 1),
    'heat', (p->>'heat')::boolean, 'power', (p->>'power')::boolean, 'auto', (p->>'auto')::boolean);
  if exists (select 1 from jsonb_each(s) e where e.value = 'null'::jsonb)
     or (s->>'room_c')::numeric not between -10 and 60 or (s->>'set_c')::numeric not between 0 and 60 then
    raise exception 'hibás mérés';
  end if;
  g := round((p->>'goal')::numeric, 1);
  if g not between 16 and 24 then raise exception 'hibás mérés'; end if;
  f := g is not null;
  if f then s := s || jsonb_build_object('goal', g); end if;
  g := coalesce(g, (s->>'set_c')::numeric);
  perform pg_advisory_xact_lock(hashtext('heat_push'));
  h := (s->>'heat')::boolean and (s->>'power')::boolean;

  -- üzemidő: az előző állapot tartott idáig; 10 percnél hosszabb kimaradást nem találgatunk
  select * into o from public.heat_state;
  gap := n - o.ts;
  if o.ts is not null and gap > interval '0' and gap <= interval '10 minutes' then
    a := o.ts;
    while a < n loop
      b := least(n, date_trunc('hour', a) + interval '1 hour'); sec := round(extract(epoch from b - a));
      insert into public.heat_daily as d (day, on_s, cov_s) values ((a at time zone 'Europe/Budapest')::date, case when o.heat then sec else 0 end, sec)
        on conflict (day) do update set on_s = d.on_s + excluded.on_s, cov_s = d.cov_s + excluded.cov_s;
      if o.power and o.room is not null then
        insert into public.heat_hourly as d (hour, fine, on_s, cov_s, room_s, goal_s)
          values (date_trunc('hour', a), o.fine, case when o.heat then sec else 0 end, sec, o.room * sec, o.goal * sec)
          on conflict (hour, fine) do update set on_s = d.on_s + excluded.on_s, cov_s = d.cov_s + excluded.cov_s,
            room_s = d.room_s + excluded.room_s, goal_s = d.goal_s + excluded.goal_s;
      end if;
      a := b;
    end loop;
    if h and not o.heat then
      insert into public.heat_daily as d (day, starts) values ((n at time zone 'Europe/Budapest')::date, 1)
        on conflict (day) do update set starts = d.starts + 1;
      insert into public.heat_hourly as d (hour, fine, starts) values (date_trunc('hour', n), f, 1)
        on conflict (hour, fine) do update set starts = d.starts + 1;
    end if;
  end if;
  insert into public.heat_state (one, ts, heat, power, room, goal, fine) values (true, n, h, (s->>'power')::boolean, (s->>'room_c')::numeric, g, f)
    on conflict (one) do update set ts = excluded.ts, heat = excluded.heat, power = excluded.power, room = excluded.room, goal = excluded.goal, fine = excluded.fine;

  select ts, status into l from public.device_status where pink = 'H1' order by ts desc limit 1;
  if l.status = s and l.ts > n - interval '25 minutes' then r := 'valtozatlan';
  else insert into public.device_status (pink, online, status) values ('H1', true, s); end if;

  if p_ack is not null then
    update public.heat_cmd set status = case when (p_ack->>'ok')::boolean then 'done' else 'error' end, done_at = n, note = left(p_ack->>'note', 200)
      where id = (p_ack->>'id')::bigint and status = 'running';
  end if;
  update public.heat_cmd set status = 'expired', done_at = n, note = 'nem vette fel a Kali 10 percen belül' where status = 'queued' and created_at < n - interval '10 minutes';
  update public.heat_cmd set status = 'error', done_at = n, note = 'nem jött visszajelzés' where status = 'running' and taken_at < n - interval '5 minutes';
  update public.heat_cmd set status = 'running', taken_at = n
    where id = (select id from public.heat_cmd where status = 'queued' order by id desc limit 1) returning id, temp into c;
  return jsonb_build_object('r', r, 'cmd', case when c.id is null then null else jsonb_build_object('id', c.id, 'temp', c.temp) end);
end $$;
revoke all on function public.heat_push(text, jsonb, jsonb) from public, authenticated;
grant execute on function public.heat_push(text, jsonb, jsonb) to anon;

create or replace function public.heat_set(p_temp numeric) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i bigint; o record;
begin
  if coalesce(public.my_role(), '') not in ('owner', 'member') then raise exception 'csak a tulaj és a családtag állíthatja a fűtést' using errcode = '42501'; end if;
  if p_temp is null or p_temp not between 16 and 24 or p_temp * 10 <> trunc(p_temp * 10) then raise exception '16 és 24 fok között, tizedfokonként állítható' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('heat_push'));
  select * into o from public.heat_state;
  if o.ts is null or o.ts < now() - interval '10 minutes' then raise exception 'a termosztát most nem érhető el' using errcode = '55000'; end if;
  if not o.power then raise exception 'a termosztát ki van kapcsolva' using errcode = '55000'; end if;
  if (select count(*) from public.heat_cmd where created_at > now() - interval '1 hour') >= 10 then raise exception 'túl sok állítás az elmúlt órában' using errcode = '54000'; end if;
  update public.heat_cmd set status = 'replaced', done_at = now() where status = 'queued';
  insert into public.heat_cmd (temp, created_by) values (p_temp, auth.uid()) returning id into i;
  return i;
end $$;
revoke all on function public.heat_set(numeric) from public, anon;
grant execute on function public.heat_set(numeric) to authenticated;

-- összehasonlítás: fűtési idő tizedes és fél fokos módban. degh = a benti és a kinti hőfok különbsége * óra (a hidegebb idő így nem torzít)
create or replace view public.heat_compare with (security_invoker = true) as
  select x.fine, round(sum(x.cov_s) / 3600.0, 1) as hours, round(sum(x.on_s) / 60.0) as on_min, sum(x.starts) as starts,
    round(sum(x.room_s) / nullif(sum(x.cov_s), 0), 2) as room_avg, round(sum(x.goal_s) / nullif(sum(x.cov_s), 0), 2) as goal_avg,
    round(sum(w.temp * x.cov_s) / nullif(sum(x.cov_s), 0), 1) as out_avg,
    round(sum(x.room_s - w.temp * x.cov_s) / 3600.0, 1) as degh
  from public.heat_hourly x join (select ts, avg(temp)::numeric as temp from public.weather_hourly where temp is not null group by ts) w on w.ts = x.hour
  group by x.fine;
revoke all on public.heat_compare from public, anon, authenticated;
grant select on public.heat_compare to authenticated;
notify pgrst, 'reload schema';
