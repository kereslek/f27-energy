-- 025: O2B éjszakai mód és szokás-tanulás (a tulaj kérése, 2026.12.19). Újrafuttatható.
--
-- Éjszakai mód (a "control" függvény percenkénti köre hajtja végre, supabase/functions/control/night.ts):
--   éjfél után (start_min), ha a lépcső tetején lévő mozgásérzékelő (M1) legalább quiet_min perce nem jelzett,
--   és senki nem kapcsolt kézzel a dashboardról, akkor minden égő lámpa KI és a bojler (C1) KI, egyenként,
--   3 mp-re (control_slot). Reggel a bojler magától vissza BE: a tanult ébredés előtt 60 perccel (05:00 és 06:30
--   között), amíg kevés a tanulóadat, boiler_on_min-kor (alapból 05:30). A meleg víz a tartályban marad:
--   aki éjjel vagy reggel fürdene, a bent lévőt használja.
-- Szokás-tanulás (csak olvas, nézetek): esténként a lefekvés (utolsó esti mozgás) és a kelés (első reggeli
-- mozgás), óránként a lámpák és a bojler használata a device_status előzményből.

create table if not exists public.night_cfg (
  id            integer primary key check (id = 1),
  mode          text not null default 'eles' check (mode in ('ki', 'szaraz', 'eles')),
  quiet_min     integer not null default 70 check (quiet_min between 20 and 240),
  start_min     integer not null default 0 check (start_min between 0 and 299),      -- 00:00-tól
  end_min       integer not null default 300 check (end_min between 60 and 360),     -- 05:00 után már nem kapcsol le
  boiler_on_min integer not null default 330 check (boiler_on_min between 240 and 480),  -- 05:30
  updated_at    timestamptz not null default now()
);
insert into public.night_cfg (id) values (1) on conflict (id) do nothing;

create table if not exists public.night_log (
  night        date primary key,                -- az este napja (a 00:30-as lekapcsolás az előző nap estéjéhez tartozik)
  off_at       timestamptz,
  off_items    jsonb,                           -- [["C3", true], ["C1", true]]: mit kapcsolt le és sikerült-e
  boiler_off   boolean not null default false,
  on_at        timestamptz,                     -- a bojler reggeli visszakapcsolása
  on_min       integer,                         -- a reggeli bekapcsolás tervezett perce (tanult vagy alap)
  last_motion  timestamptz,
  mode         text,
  reason       text check (char_length(reason) <= 300),
  updated_at   timestamptz not null default now()
);

alter table public.night_cfg enable row level security;
alter table public.night_log enable row level security;
drop policy if exists night_cfg_read on public.night_cfg;
create policy night_cfg_read on public.night_cfg for select to authenticated
  using ((select public.my_role()) in ('owner', 'member', 'cleaner', 'viewer'));
drop policy if exists night_cfg_rw on public.night_cfg;
create policy night_cfg_rw on public.night_cfg for update to authenticated
  using ((select public.my_role()) in ('owner', 'member')) with check ((select public.my_role()) in ('owner', 'member'));
drop policy if exists night_log_read on public.night_log;
create policy night_log_read on public.night_log for select to authenticated
  using ((select public.my_role()) in ('owner', 'member', 'cleaner', 'viewer'));
revoke all on public.night_log from anon;
revoke all on public.night_cfg from anon;
grant select on public.night_log to authenticated;
grant select, update on public.night_cfg to authenticated;

-- Esténként: lefekvés = az utolsó mozgás 18:00 és másnap 05:00 között; kelés = az első mozgás 05:00 és 12:00 között.
-- Az M1 a lépcső tetején van (a felső szint és a lépcső): a lenti hálóban alvók és Pamutka éjszakai sétái is
-- torzíthatnak, de mindkettő a biztonságos irányba (későbbi lefekvés, korábbi kelés: kevesebb kikapcsolás).
-- Kelésnek csak az a reggeli mozgás számít, amelyet 20 percen belül legalább két további jelzés követ (ember mozog,
-- nem Pamutka suhan át egyszer a lépcső tetején); a lefekvés az utolsó esti mozgás.
create or replace view public.habits_nights with (security_invoker = true) as
with m as (
  select ts, (ts at time zone 'Europe/Budapest') as l
  from public.device_status
  where pink = 'M1' and status->>'pir' = 'pir' and ts > now() - interval '120 days'
), c as (
  select l, (select count(*) from m m2 where m2.ts > m.ts and m2.ts <= m.ts + interval '20 minutes') as foll from m
), n as (
  select case when extract(hour from l) < 12 then (l - interval '1 day')::date else l::date end as night, l, foll from c
)
select night,
       max(l) filter (where extract(hour from l) >= 18 or extract(hour from l) < 5) as bedtime,
       min(l) filter (where extract(hour from l) between 5 and 11 and foll >= 2) as wake,
       count(*) filter (where extract(hour from l) < 5) as night_events,
       extract(isodow from night + 1)::int as morning_dow
from n group by night;

-- Óránként (a hét napja és az óra szerint, az elmúlt 8 hét): a lámpák és konnektorok bekapcsolt percei és a
-- bojler fűtési percei (500 W fölött) a device_status változás-soraiból; egy szakasz legfeljebb 2 óra (a sorok
-- változáskor és óránként íródnak). A dashboard és a tanulás ebből számol átlagot.
create or replace view public.habits_usage with (security_invoker = true) as
with s as (
  select pink, ts, lead(ts) over (partition by pink order by ts) as nxt,
         coalesce((status->>'switch_1')::boolean, (status->>'switch')::boolean) as sw,
         nullif(status->>'cur_power', '')::numeric / 10 as w
  from public.device_status
  where pink in ('C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8') and ts > now() - interval '56 days'
), seg as (
  select pink, ts, least(coalesce(nxt, now()), ts + interval '2 hours') as te, sw, w from s
), parts as (
  select pink, gs, sw, w,
         extract(epoch from (least(te, gs + interval '1 hour') - greatest(ts, gs))) / 60 as mins
  from seg, generate_series(date_trunc('hour', ts), te, interval '1 hour') as gs
)
select pink,
       extract(isodow from (gs at time zone 'Europe/Budapest'))::int as dow,
       extract(hour from (gs at time zone 'Europe/Budapest'))::int as hr,
       round(sum(mins) filter (where sw and mins > 0))::int as on_min,
       round(sum(mins) filter (where sw and w > 500 and mins > 0))::int as heat_min,
       count(distinct (gs at time zone 'Europe/Budapest')::date)::int as days
from parts group by 1, 2, 3;

-- Óránként a mozgás (az elmúlt 8 hét): hány jelzés jött az adott napon és órában, és hány különböző napon.
create or replace view public.habits_motion with (security_invoker = true) as
select extract(isodow from l)::int as dow, extract(hour from l)::int as hr,
       count(*)::int as events, count(distinct l::date)::int as days
from (select (ts at time zone 'Europe/Budapest') as l from public.device_status
      where pink = 'M1' and status->>'pir' = 'pir' and ts > now() - interval '56 days') m
group by 1, 2;

grant select on public.habits_nights, public.habits_usage, public.habits_motion to authenticated;
revoke all on public.habits_nights, public.habits_usage, public.habits_motion from anon;

-- A bojler reggeli bekapcsolása (perc, budapesti idő): az elmúlt 4 hét azonos napjain (hétköznap / hétvége)
-- a második legkorábbi kelés előtt 60 perccel, 05:00 és 06:30 között; 4 nap adat alatt az alapérték.
create or replace function public.night_boiler_on_min(p_weekend boolean, p_default integer default 330)
returns integer language sql stable security definer set search_path = public as $$
  with w as (
    select (extract(hour from wake) * 60 + extract(minute from wake))::int as m
    from public.habits_nights
    where wake is not null and night > current_date - 28 and (morning_dow in (6, 7)) = p_weekend
  )
  select case when (select count(*) from w) < 4 then p_default
              else greatest(300, least(390, (select max(m) from (select m from w order by m limit 2) x) - 60)) end;
$$;
revoke all on function public.night_boiler_on_min(boolean, integer) from public, anon;
grant execute on function public.night_boiler_on_min(boolean, integer) to authenticated;

-- a kapcsolási napló forrása: az éjszakai mód saját jelet kap ('night'), hogy a dashboard Napló füle kiírja
alter table public.control_log drop constraint if exists control_log_source_check;
alter table public.control_log add constraint control_log_source_check check (source in ('user', 'rule', 'timer', 'scene', 'night'));
