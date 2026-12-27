-- 037: a termosztát-híd tanuló előrejelzésének értékei is eltárolódnak (H1 sor, m mező), hogy a tanulás visszanézhető legyen.
-- Csak O2B. Újrafuttatható. A heat_push egyébként azonos a 036-ossal; a régi Kali-program is működik vele.
create or replace function public.heat_push(p_key text, p jsonb, p_ack jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s jsonb; l record; o record; r text := 'ok'; h boolean; g numeric; f boolean; a timestamptz; b timestamptz; n timestamptz := now(); gap interval; sec integer; m jsonb;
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
      where key in ('g', 'c', 'tau', 'n', 'b', 'est', 'rad', 'h1', 'sor') and jsonb_typeof(value) = 'number' and length(value::text) < 12;
  end if;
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
