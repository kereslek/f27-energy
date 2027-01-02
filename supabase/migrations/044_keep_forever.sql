-- 044: örökre megőrzött adatok (a tulaj jóváhagyta, 2027.01.02.). Mindkét projektben fut, újrafuttatható.
--   1. state_changes: minden kapcsolás és állapotváltozás (kapcsolók, kályhafokozatok, nyitás, mozgás, elem, robot, online).
--      A nyers device_status 400 napig él; ez az éjszakai kivonat soha nem törlődik. Az adatgyűjtőt nem érinti.
--   2. bills, bill_lines, meter_points: számlák és valós mérőállások, CSAK a tulajnak; bill_check: egymás mellett.
--   3. Egy eszköz törlése a devices táblából nem viheti magával a mérési előzményét.
-- (A kályhanapló, stove_log: a törlő sora a stove függvényből került ki.)

-- 1. ------------------------------------------------------------------------------------------------------------------
create table if not exists public.state_changes (
  pink  text not null,                 -- szándékosan nincs hivatkozás a devices táblára
  code  text not null,                 -- pl. switch_1, doorcontact_state, pir, battery_percentage, state, online
  ts    timestamptz not null,
  value text not null,
  info  jsonb,                         -- robot állapotváltásakor: terület, perc, akku
  primary key (pink, code, ts)
);
create index if not exists state_changes_ts_idx on public.state_changes (ts);
alter table public.state_changes enable row level security;
drop policy if exists state_changes_owner on public.state_changes;
create policy state_changes_owner on public.state_changes for select to authenticated using ((select public.my_role()) = 'owner');
revoke all on public.state_changes from public, anon, authenticated;
grant select on public.state_changes to authenticated;

-- p_days: ennyi napot néz vissza az utolsó kivonattól (a Tuya-naplóból utólag érkező sorok miatt); null = mindent
create or replace function public.keep_states(p_days int default 10) returns int
language plpgsql security definer set search_path = '' as $$
declare since timestamptz; n int;
begin
  select max(ts) - make_interval(days => p_days) into since from public.state_changes;
  insert into public.state_changes (pink, code, ts, value, info)
  select pink, code, ts, value, info from (
    select k.*, coalesce(lag(value) over (partition by pink, code order by ts),
        (select s.value from public.state_changes s where s.pink = k.pink and s.code = k.code and s.ts < k.ts order by s.ts desc limit 1)) as prev
    from (
      select distinct on (d.pink, e.key, d.ts) d.pink, e.key as code, d.ts, e.value as value,
        case when e.key = 'state' then jsonb_strip_nulls(jsonb_build_object('area_m2', d.status->'area_m2', 'minutes', d.status->'minutes',
          'battery', d.status->'battery', 'error', d.status->'error_key')) end as info,
        d.status->>'_src' = 'log' and e.key = 'pir' as event        -- a mozgásérzékelő minden jelzése önálló esemény, azonos értékkel is
      from public.device_status d
      cross join lateral (
        select j.key, j.value from jsonb_each_text(case when jsonb_typeof(d.status) = 'object' then d.status else '{}'::jsonb end) j
          where j.value is not null and j.key ~ '^(switch(_[0-9]+)?|doorcontact_state|pir|battery_percentage|battery_state|va_battery|state|error_key)$'
        union all select 'online', d.online::text where d.online is not null) e
      where d.pink <> 'H1' and (since is null or d.ts >= since)       -- a termosztáté a heat_log-ban van, örökre
      order by d.pink, e.key, d.ts, d.id desc) k) c
  where value is distinct from prev or event
  on conflict (pink, code, ts) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.keep_states(int) from public, anon, authenticated;
select public.keep_states();
select cron.schedule('keep-states', '41 2 * * *', 'select public.keep_states()');

-- 2. ------------------------------------------------------------------------------------------------------------------
create table if not exists public.bills (
  id          text primary key,                                   -- a számla sorszáma
  utility     text not null check (utility in ('villany', 'gaz', 'viz')),
  kind        text not null check (kind in ('resz', 'elszamolo', 'egyeb')),
  issued      date not null,
  due         date,
  period_from date,
  period_to   date,
  gross_ft    numeric(12, 0),                                     -- a számla bruttó értéke (jóváírásnál negatív)
  payable_ft  numeric(12, 0),
  note        text,
  loaded_at   timestamptz not null default now()
);
create table if not exists public.bill_lines (
  bill_id     text not null references public.bills (id) on delete cascade,
  n           int not null,
  meter       text not null,                                      -- a gyári szám utolsó 4 jegye
  period_from date not null,
  period_to   date not null,
  start_value numeric(12, 2),
  end_value   numeric(12, 2),
  read_mode   text,                                               -- Leol, Dikt, Ell, Becs; null = részszámla (nincs állás)
  qty         numeric(12, 2) not null,                            -- kWh vagy a mérő szerinti m³
  unit        text not null check (unit in ('kWh', 'm3')),
  qty_corr    numeric(12, 2),                                     -- gáz: korrigált m³ (ezt számlázzák)
  mj          numeric(12, 0),                                     -- gáz: hőmennyiség
  primary key (bill_id, n)
);
create table if not exists public.meter_points (                 -- csak valós pont: Leol, Dikt, Ell, Foto
  meter text not null,
  label text,                                                     -- A1, B, gáz, víz, villany
  day   date not null,
  value numeric(12, 2) not null,
  mode  text,
  primary key (meter, day)
);
do $$ declare t text; begin
  foreach t in array array['bills', 'bill_lines', 'meter_points'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.my_role()) = ''owner'')', t || '_owner', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- mérőállás egy nap végén (a számla záró állása is az időszak utolsó napjáé), két valós pont között egyenletesen; a pontokon kívül null (nem jósolunk)
create or replace function public.meter_at(p_meter text, p_day date) returns numeric
language sql stable set search_path = '' as $$
  select case when a.day = b.day then a.value else a.value + (b.value - a.value) * (p_day - a.day) / (b.day - a.day) end
  from (select day, value from public.meter_points where meter = p_meter and day <= p_day order by day desc limit 1) a,
       (select day, value from public.meter_points where meter = p_meter and day >= p_day order by day limit 1) b
$$;
revoke all on function public.meter_at(text, date) from public, anon;
grant execute on function public.meter_at(text, date) to authenticated;

drop view if exists public.bill_check;
create view public.bill_check with (security_invoker = true) as
select b.id as bill_id, b.utility, b.kind, b.issued, l.meter, (select max(p.label) from public.meter_points p where p.meter = l.meter) as label,
  l.period_from, l.period_to, l.read_mode, l.qty as billed, l.unit,
  round(public.meter_at(l.meter, l.period_to) - public.meter_at(l.meter, l.period_from - 1), 1) as by_meter,
  round(l.qty - (public.meter_at(l.meter, l.period_to) - public.meter_at(l.meter, l.period_from - 1)), 1) as diff,
  -- a villanyórán mért körök az okos mérőkből (energy_daily); measured_days: hány napra van adat
  case when b.utility = 'villany' then (select jsonb_object_agg(e.pink, e.kwh) from (select pink, round(sum(kwh), 1) as kwh
    from public.energy_daily where day between l.period_from and l.period_to group by 1) e) end as measured_kwh,
  case when b.utility = 'villany' then (select count(distinct day) from public.energy_daily where day between l.period_from and l.period_to) end as measured_days,
  l.period_to - l.period_from + 1 as days, b.gross_ft, b.payable_ft
from public.bill_lines l join public.bills b on b.id = l.bill_id;
revoke all on public.bill_check from public, anon, authenticated;
grant select on public.bill_check to authenticated;

-- 3. ------------------------------------------------------------------------------------------------------------------
do $$ declare c record; begin
  for c in select conrelid::regclass as tbl, conname from pg_constraint
    where contype = 'f' and confrelid = 'public.devices'::regclass and confdeltype = 'c'
      and conrelid in ('public.energy_daily'::regclass, 'public.metrics_hourly'::regclass, 'public.energy_app_history'::regclass,
                       'public.tuya_log'::regclass, 'public.device_status'::regclass)
  loop execute format('alter table %s drop constraint %I', c.tbl, c.conname); end loop;
end $$;
