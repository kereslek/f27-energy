-- 038: teljes fűtési napló, örökre (a tulaj, 2026.12.28: "mentsél mindent"). Csak O2B. Újrafuttatható.
--   heat_log   a termosztát minden változása, különben 5 percenként egy sor: hőfok, beállítás, fűt-e, cél, a becslés értékei, és hogy miért váltott
--   room_log   minden szobahőmérő minden mérése; új hőmérő magától bekerül (a device_status sorából)
--   heat_runs  fűtésenként egy sor: meddig tartott, mit várt az előrejelzés, mi lett belőle, és melyik szoba mikor mennyit melegedett
create table if not exists public.heat_log (
  ts timestamptz primary key, room numeric(4,1) not null, set_c numeric(4,1) not null, heat boolean not null, power boolean not null,
  goal numeric(4,1), fine boolean not null default false, why text, m jsonb
);
create table if not exists public.room_log (
  pink text not null, ts timestamptz not null, temp numeric(5,2) not null, hum numeric(5,1),
  chg timestamptz,                             -- az utolsó valódi értékváltás; ha régi, a sor csak ismétlés
  primary key (pink, ts)
);
alter table public.heat_log enable row level security;
alter table public.room_log enable row level security;
revoke all on public.heat_log, public.room_log from public, anon, authenticated;
grant select on public.heat_log, public.room_log to authenticated;
drop policy if exists heat_log_read on public.heat_log;
create policy heat_log_read on public.heat_log for select to authenticated using ((select public.my_role()) in ('owner', 'member'));
drop policy if exists room_log_read on public.room_log;
create policy room_log_read on public.room_log for select to authenticated using ((select public.my_role()) in ('owner', 'member'));

create or replace function public.room_log_row(p_pink text, p_ts timestamptz, p_s jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare c text := case when jsonb_typeof(p_s->'va_temperature') = 'number' then 'va_temperature' when jsonb_typeof(p_s->'temp_current') = 'number' then 'temp_current' end; k integer; v numeric;
begin
  if c is null then return; end if;
  select case when jsonb_typeof(d.meta->c->'scale') = 'number' then (d.meta->c->>'scale')::integer end into k from public.devices d where d.pink = p_pink and d.role = 'thermo';
  if not found then return; end if;
  v := (p_s->>c)::numeric / power(10::numeric, coalesce(k, 1));
  if v not between -40 and 80 then return; end if;
  insert into public.room_log (pink, ts, temp, hum, chg) values (p_pink, p_ts, v,
      case when jsonb_typeof(p_s->'va_humidity') = 'number' and (p_s->>'va_humidity')::numeric between 0 and 100 then (p_s->>'va_humidity')::numeric end,
      case when jsonb_typeof(p_s->'_chg') = 'number' then to_timestamp((p_s->>'_chg')::numeric) end)
    on conflict (pink, ts) do nothing;
end $$;
create or replace function public.room_log_add() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- offline (lemerült) hőmérő utolsó értékét a Tuya napokig ismétli: az nem mérés
  begin if new.online is distinct from false then perform public.room_log_row(new.pink, new.ts, new.status); end if;
  exception when others then null; end;        -- a napló hibája a gyűjtést nem állíthatja meg
  return null;
end $$;
revoke all on function public.room_log_row(text, timestamptz, jsonb), public.room_log_add() from public, anon, authenticated;
drop trigger if exists room_log_add on public.device_status;
create trigger room_log_add after insert on public.device_status for each row execute function public.room_log_add();

-- az eddigi előzmény átvétele
select count(public.room_log_row(pink, ts, status)) from public.device_status where online is distinct from false and status ?| array['va_temperature', 'temp_current'];
delete from public.room_log r using public.device_status s where s.pink = r.pink and s.ts = r.ts and s.online is false;
insert into public.heat_log (ts, room, set_c, heat, power, goal, fine, m)
  select ts, (status->>'room_c')::numeric, (status->>'set_c')::numeric, (status->>'heat')::boolean, (status->>'power')::boolean,
    coalesce((status->>'goal')::numeric, (status->>'set_c')::numeric), status ? 'goal', status->'m'
  from public.device_status where pink = 'H1' and status ? 'room_c' and status ? 'heat' on conflict (ts) do nothing;

create or replace function public.heat_push(p_key text, p jsonb, p_ack jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; l record; o record; r text := 'ok'; h boolean; g numeric; f boolean; a timestamptz; b timestamptz; n timestamptz := now(); gap interval; sec integer; m jsonb; w text;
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
  if f then s := s || jsonb_strip_nulls(jsonb_build_object('goal', g, 'until', (p->>'until')::bigint)); end if;
  g := coalesce(g, (s->>'set_c')::numeric);
  -- a tanuló előrejelzés értékei: csak számok, ismert nevekkel; magukban nem jelentenek új sort
  if jsonb_typeof(p->'m') = 'object' then
    select jsonb_object_agg(key, value) into m from jsonb_each(p->'m')
      where key in ('g', 'c', 'tau', 'n', 'b', 'est', 'rad', 'h1', 'sor', 'dead', 'pk', 'lo', 'dif', 'go', 'cut', 'v') and jsonb_typeof(value) = 'number' and length(value::text) < 12;
  end if;
  w := case when p->>'why' ~ '^[a-z_]{1,20}$' then p->>'why' end;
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
  if l.status - 'm' = s and l.ts > n - interval '25 minutes' then r := 'valtozatlan';
  else insert into public.device_status (pink, online, status) values ('H1', true, s || case when m is null then '{}'::jsonb else jsonb_build_object('m', m) end); end if;

  -- teljes napló, örökre: minden változás, különben 5 percenként egy sor
  insert into public.heat_log (ts, room, set_c, heat, power, goal, fine, why, m)
    select n, (s->>'room_c')::numeric, (s->>'set_c')::numeric, (s->>'heat')::boolean, (s->>'power')::boolean, g, f, w, m
    where w is not null or not exists (select 1 from (select * from public.heat_log order by ts desc limit 1) x
      where x.ts > n - interval '5 minutes' and (x.room, x.set_c, x.heat, x.power, x.goal, x.fine)
        is not distinct from ((s->>'room_c')::numeric, (s->>'set_c')::numeric, (s->>'heat')::boolean, (s->>'power')::boolean, g, f))
    on conflict (ts) do nothing;

  if p_ack is not null then
    update public.heat_cmd set status = case when (p_ack->>'ok')::boolean then 'done' else 'error' end, done_at = n, note = left(p_ack->>'note', 200)
      where id = (p_ack->>'id')::bigint and status = 'running';
  end if;
  update public.heat_cmd set status = 'expired', done_at = n, note = 'nem vette fel a Kali időben' where status = 'queued' and valid_until < n;
  update public.heat_cmd set status = 'error', done_at = n, note = 'nem jött visszajelzés' where status = 'running' and taken_at < n - interval '5 minutes';
  return jsonb_build_object('r', r, 'cmd', null);   -- parancsot csak a heat_poll() ad
end $$;
revoke all on function public.heat_push(text, jsonb, jsonb) from public, authenticated;
grant execute on function public.heat_push(text, jsonb, jsonb) to anon;

drop view if exists public.heat_runs;
create view public.heat_runs with (security_invoker = true) as
with l as (select *, lag(heat and power) over (order by ts) as was from public.heat_log),
e as (select *, heat and power as h from l where was is distinct from (heat and power)),
r as (select ts as t0, h, fine, goal, set_c, room as room0, why as why0, lead(ts) over w as t1, lead(why) over w as why1, lead(m) over w as m1, lead(ts, 2) over w as next from e window w as (order by ts))
select r.t0, r.t1, round(extract(epoch from r.t1 - r.t0) / 60, 1) as minutes, r.fine, r.goal, r.set_c, r.room0, r.why0, r.why1,
  (r.m1->>'pk')::numeric as peak_expected,
  p.room as peak, round(extract(epoch from p.ts - r.t1) / 60) as peak_after_min,
  (select jsonb_object_agg(x.pink, x.v) from (
     select b.pink, jsonb_build_object('before', b.temp, 'max', a.temp, 'after_min', round(extract(epoch from a.ts - r.t0) / 60)) as v
     from (select distinct on (q.pink) q.pink, q.temp from public.room_log q where q.ts between r.t0 - interval '3 hours' and r.t0 order by q.pink, q.ts desc) b
     join lateral (select q.temp, q.ts from public.room_log q where q.pink = b.pink and q.ts > r.t0 and q.ts <= least(coalesce(r.next, now()), r.t0 + interval '150 minutes') order by q.temp desc, q.ts limit 1) a on true) x) as rooms
from r left join lateral (select q.room, q.ts from public.heat_log q where q.ts >= r.t1 and q.ts < least(coalesce(r.next, now()), r.t1 + interval '150 minutes') order by q.room desc, q.ts limit 1) p on true
where r.h;
revoke all on public.heat_runs from public, anon, authenticated;
grant select on public.heat_runs to authenticated;
notify pgrst, 'reload schema';
