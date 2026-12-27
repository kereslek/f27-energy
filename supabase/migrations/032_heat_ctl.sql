-- 032: a gázkazán üzemideje (örökre) és a hőfok kézi állítása a dashboardról (a tulaj, 2026.12.27). Csak az O2B-n. Újrafuttatható.
-- Üzemidő = ameddig a termosztát fűtést kért. A meleg víz készítése és a láng valódi ideje ebből nem látszik.
create table if not exists public.heat_state (one boolean primary key default true check (one), ts timestamptz not null, heat boolean not null, power boolean not null);
create table if not exists public.heat_daily (
  day date primary key,                       -- budapesti nap
  on_s integer not null default 0,            -- fűtést kért (mp)
  cov_s integer not null default 0,           -- ennyi időt láttunk a napból (mp)
  starts integer not null default 0           -- hányszor indult
);
create table if not exists public.heat_service (day date primary key, created_at timestamptz not null default now());
create table if not exists public.heat_cmd (
  id bigserial primary key,
  temp numeric(3,1) not null check (temp between 16 and 24 and temp * 2 = trunc(temp * 2)),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'error', 'expired', 'replaced')),
  note text check (char_length(note) <= 200),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(), taken_at timestamptz, done_at timestamptz
);
alter table public.heat_state enable row level security;
alter table public.heat_daily enable row level security;
alter table public.heat_service enable row level security;
alter table public.heat_cmd enable row level security;
revoke all on public.heat_state, public.heat_daily, public.heat_service, public.heat_cmd from public, anon, authenticated;
grant select on public.heat_daily, public.heat_service, public.heat_cmd to authenticated;
drop policy if exists heat_daily_read on public.heat_daily;
create policy heat_daily_read on public.heat_daily for select to authenticated using ((select public.my_role()) in ('owner', 'member'));
drop policy if exists heat_service_read on public.heat_service;
create policy heat_service_read on public.heat_service for select to authenticated using ((select public.my_role()) in ('owner', 'member'));
drop policy if exists heat_cmd_read on public.heat_cmd;
create policy heat_cmd_read on public.heat_cmd for select to authenticated using ((select public.my_role()) in ('owner', 'member'));

-- a Kali percenként hívja: mérés, üzemidő, az előző parancs eredménye (ack), és válaszul a következő parancs
drop function if exists public.heat_push(text, jsonb);
create or replace function public.heat_push(p_key text, p jsonb, p_ack jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; l record; o record; c record; r text := 'ok'; h boolean; a timestamptz; b timestamptz; n timestamptz := now(); gap interval;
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
  perform pg_advisory_xact_lock(hashtext('heat_push'));
  h := (s->>'heat')::boolean and (s->>'power')::boolean;

  -- üzemidő: az előző állapot tartott idáig; 10 percnél hosszabb kimaradást nem találgatunk
  select * into o from public.heat_state;
  gap := n - o.ts;
  if o.ts is not null and gap > interval '0' and gap <= interval '10 minutes' then
    a := o.ts;
    while a < n loop
      b := least(n, ((a at time zone 'Europe/Budapest')::date + 1)::timestamp at time zone 'Europe/Budapest');
      insert into public.heat_daily as d (day, on_s, cov_s) values ((a at time zone 'Europe/Budapest')::date,
          case when o.heat then round(extract(epoch from b - a)) else 0 end, round(extract(epoch from b - a)))
        on conflict (day) do update set on_s = d.on_s + excluded.on_s, cov_s = d.cov_s + excluded.cov_s;
      a := b;
    end loop;
    if h and not o.heat then
      insert into public.heat_daily as d (day, starts) values ((n at time zone 'Europe/Budapest')::date, 1)
        on conflict (day) do update set starts = d.starts + 1;
    end if;
  end if;
  insert into public.heat_state (one, ts, heat, power) values (true, n, h, (s->>'power')::boolean)
    on conflict (one) do update set ts = excluded.ts, heat = excluded.heat, power = excluded.power;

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

-- a dashboard kézi állítása: csak tulaj és családtag, 16-24 °C, fél fokonként, óránként legfeljebb 10
create or replace function public.heat_set(p_temp numeric) returns bigint
language plpgsql security definer set search_path = '' as $$
declare i bigint; o record;
begin
  if coalesce(public.my_role(), '') not in ('owner', 'member') then raise exception 'csak a tulaj és a családtag állíthatja a fűtést' using errcode = '42501'; end if;
  if p_temp is null or p_temp not between 16 and 24 or p_temp * 2 <> trunc(p_temp * 2) then raise exception '16 és 24 fok között, fél fokonként állítható' using errcode = '22023'; end if;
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

-- kazántisztítás napja (csak a tulaj); p_old: a javítandó régi dátum
create or replace function public.heat_service_set(p_day date, p_old date default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.my_role(), '') <> 'owner' then raise exception 'csak a tulaj írhatja be' using errcode = '42501'; end if;
  if p_day is null or p_day not between date '2020-01-01' and (now() at time zone 'Europe/Budapest')::date then raise exception 'hibás dátum' using errcode = '22023'; end if;
  if p_old is not null then delete from public.heat_service where day = p_old; end if;
  insert into public.heat_service (day) values (p_day) on conflict (day) do nothing;
end $$;
revoke all on function public.heat_service_set(date, date) from public, anon;
grant execute on function public.heat_service_set(date, date) to authenticated;
notify pgrst, 'reload schema';
