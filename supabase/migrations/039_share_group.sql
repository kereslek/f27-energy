-- 039: közös vendéglink több embernek (a tulaj kérése, 2026.12.29: kb. 10 ember, 30 nap, csak F27).
-- Újrafuttatható. A 022 és a 030 UTÁN fusson; ha azokat valaki újra lefuttatja, ezt is újra kell.
--
-- * share_links.max_devices: ennyi eszközön nyílhat meg (1 = a régi, egy eszközös link, változatlan).
-- * A közös link lejárata a LÉTREHOZÁSKOR rögzül (mindenkinél ugyanakkor jár le), nem az első megnyitáskor.
-- * share_sessions: eszközönként egy munkamenet-titok lenyomata. A tulaj visszavonása mindet azonnal lezárja.
-- * full_view: a bojler-napló, a kályha célsávja és a gázbecslés is látszik. Írni, kapcsolni ez sem tud.

alter table public.share_links add column if not exists max_devices integer not null default 1;
alter table public.share_links add column if not exists full_view boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'share_links_devices_chk') then
    alter table public.share_links add constraint share_links_devices_chk
      check (max_devices between 1 and 50 and (max_devices = 1 or expires_at is not null));
  end if;
end $$;

create table if not exists public.share_sessions (
  session_hash text primary key check (session_hash ~ '^[0-9a-f]{64}$'),
  link_id      uuid not null references public.share_links (id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_seen    timestamptz not null default now()
);
create index if not exists share_sessions_link on public.share_sessions (link_id);
alter table public.share_sessions enable row level security;
revoke all on public.share_sessions from public, anon, authenticated;

create or replace function public.share_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.share_links l
    where l.token_hash = public.share_hash()
      and l.revoked_at is null and l.expires_at is not null and now() < l.expires_at
      and case when l.max_devices = 1
        then l.session_hash is not null and l.session_hash = public.share_sess()
        else exists (select 1 from public.share_sessions s where s.link_id = l.id and s.session_hash = public.share_sess()) end)
$$;
revoke all on function public.share_ok() from public, authenticated;
grant execute on function public.share_ok() to anon;

-- Érvényes link, amely a bővebb nézetet is kapja.
create or replace function public.share_full() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.share_ok() and exists (
    select 1 from public.share_links l where l.token_hash = public.share_hash() and l.full_view)
$$;
revoke all on function public.share_full() from public, authenticated;
grant execute on function public.share_full() to anon;

create or replace function public.share_open(p_ping boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare h text := public.share_hash(); l public.share_links%rowtype; sess text; ds bigint; x jsonb;
begin
  if h is null then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  select * into l from public.share_links where token_hash = h for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  ds := extract(epoch from l.duration)::bigint;
  x := jsonb_build_object('duration_s', ds, 'now', now(), 'group', l.max_devices > 1, 'full', l.full_view);
  if l.revoked_at is not null then return x || jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  -- közös link: rögzített lejárat, eszközönként saját munkamenet
  if l.max_devices > 1 then
    if now() >= l.expires_at then return x || jsonb_build_object('ok', false, 'reason', 'expired'); end if;
    x := x || jsonb_build_object('started', l.created_at, 'expires_at', l.expires_at);
    update public.share_sessions set last_seen = now() where link_id = l.id and session_hash = public.share_sess();
    if found then
      update public.share_links set opens = opens + (case when p_ping then 0 else 1 end), last_seen = now() where id = l.id;
      return x || jsonb_build_object('ok', true);
    end if;
    if (select count(*) from public.share_sessions s where s.link_id = l.id) >= l.max_devices then
      return x || jsonb_build_object('ok', false, 'reason', 'full');
    end if;
    if p_ping then return x || jsonb_build_object('ok', true, 'pending', true); end if;
    sess := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
    insert into public.share_sessions (session_hash, link_id) values (encode(extensions.digest(sess, 'sha256'), 'hex'), l.id);
    update public.share_links set activated_at = coalesce(activated_at, now()), opens = opens + 1, last_seen = now() where id = l.id;
    return x || jsonb_build_object('ok', true, 'session', sess);
  end if;
  -- egy eszközös link: mint a 022-ben
  if l.activated_at is null then
    if now() > l.open_by then return x || jsonb_build_object('ok', false, 'reason', 'expired'); end if;
    if p_ping then return x || jsonb_build_object('ok', true, 'pending', true, 'open_by', l.open_by); end if;
    sess := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
    update public.share_links set activated_at = now(), expires_at = now() + l.duration,
      session_hash = encode(extensions.digest(sess, 'sha256'), 'hex'), opens = opens + 1, last_seen = now()
      where id = l.id returning * into l;
    return x || jsonb_build_object('ok', true, 'started', l.activated_at, 'expires_at', l.expires_at, 'session', sess);
  end if;
  if now() >= l.expires_at then return x || jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if l.session_hash is distinct from public.share_sess() then return x || jsonb_build_object('ok', false, 'reason', 'taken'); end if;
  update public.share_links set opens = opens + (case when p_ping then 0 else 1 end), last_seen = now() where id = l.id;
  return x || jsonb_build_object('ok', true, 'started', l.activated_at, 'expires_at', l.expires_at);
end $$;
revoke all on function public.share_open(boolean) from public, authenticated;
grant execute on function public.share_open(boolean) to anon;

-- Kilépés: egy eszközös linknél a link zárul le, közösnél csak ez az eszköz lép ki (a helye felszabadul).
create or replace function public.share_close() returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.share_sessions s using public.share_links l
    where s.link_id = l.id and l.token_hash = public.share_hash() and s.session_hash = public.share_sess();
  if found then return true; end if;
  update public.share_links set revoked_at = now()
    where token_hash = public.share_hash() and revoked_at is null and max_devices = 1
      and session_hash is not null and session_hash = public.share_sess();
  return found;
end $$;
revoke all on function public.share_close() from public, authenticated;
grant execute on function public.share_close() to anon;

-- Új közös link (csak a tulaj): p_hours óráig él a létrehozástól, p_devices eszközön.
create or replace function public.share_create_group(p_note text, p_hours integer, p_devices integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare tok text; n integer; r public.share_links%rowtype; d interval;
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Vendéglinket csak a tulaj készíthet.' using errcode = '42501';
  end if;
  if p_hours is null or p_hours not between 1 and 720 then raise exception 'A link 1 és 720 óra között élhet.' using errcode = '22023'; end if;
  if p_devices is null or p_devices not between 2 and 50 then raise exception 'Az eszközök száma 2 és 50 között lehet.' using errcode = '22023'; end if;
  select count(*) into n from public.share_links
    where revoked_at is null and ((expires_at is null and open_by > now()) or expires_at > now());
  if n >= 20 then raise exception 'Már 20 élő link van: vonj vissza néhányat.' using errcode = 'P0001'; end if;
  d := make_interval(hours => p_hours);
  tok := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into public.share_links (token_hash, note, created_by, open_by, duration, expires_at, max_devices, full_view)
    values (encode(extensions.digest(tok, 'sha256'), 'hex'),
            nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', '', 'g')), 60), ''),
            auth.uid(), now() + d, d, now() + d, p_devices, true)
    returning * into r;
  return jsonb_build_object('id', r.id, 'token', tok, 'open_by', r.open_by, 'expires_at', r.expires_at, 'note', r.note,
    'duration_s', extract(epoch from d)::bigint, 'max_devices', r.max_devices);
end $$;
revoke all on function public.share_create_group(text, integer, integer) from public, anon;
grant execute on function public.share_create_group(text, integer, integer) to authenticated;

-- A tulaj listájához: melyik link közös, és hány eszközön nyitották meg.
create or replace function public.share_devices()
returns table (id uuid, devices bigint, max_devices integer)
language sql stable security definer set search_path = '' as $$
  select l.id, (select count(*) from public.share_sessions s where s.link_id = l.id), l.max_devices
  from public.share_links l where public.my_role() = 'owner' and l.max_devices > 1
$$;
revoke all on function public.share_devices() from public, anon;
grant execute on function public.share_devices() to authenticated;

-- A bővebb nézet: a bojler-napló órás adatai (csak a 7-es kör, 10 nap).
do $$ begin
  if to_regclass('public.metrics_hourly') is not null then
    revoke all on public.metrics_hourly from anon;
    grant select (hour, pink, kwh, w_max) on public.metrics_hourly to anon;
    drop policy if exists metrics_hourly_share on public.metrics_hourly;
    create policy metrics_hourly_share on public.metrics_hourly for select to anon
      using ((select public.share_full()) and pink = 'X7' and hour > now() - interval '10 days');
  end if;
end $$;

-- A mért értékek skálája (devices.meta: csak tizedesjegy és mértékegység) minden nézőnek: nélküle a konyhai
-- hőmérő (13, egész fokban küld) tizedannyit mutatna. Tuya-azonosítót nem ad.
create or replace function public.device_scales()
returns table (pink text, meta jsonb)
language sql stable security definer set search_path = '' as $$
  select d.pink, d.meta from public.devices d
  where d.meta is not null and (public.my_role() is not null or public.share_ok())
$$;
revoke all on function public.device_scales() from public;
grant execute on function public.device_scales() to anon, authenticated;

-- A kályha célsávja és a gázbecslés (a 030 változatlan számítása); a közös link csak olvashatja, jelölni nem tud.
create or replace function public.stove_target(p_set boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb; m jsonb; g jsonb; d0 timestamptz := date_trunc('day', now() at time zone 'Europe/Budapest') at time zone 'Europe/Budapest';
begin
  if public.my_role() is distinct from 'owner' and (coalesce(p_set, true) or not public.share_full()) then raise exception 'csak a tulaj'; end if;
  select value into m from public.edge_state where key = 'stove_mine';
  if p_set then
    select jsonb_build_object('at', jsonb_agg(x)) into m from (
      select x from (select jsonb_array_elements(coalesce(m->'at', '[]'::jsonb)) as x
                     union all select to_jsonb(now())) q order by x desc limit 20) z;
    insert into public.edge_state(key, value, updated_at) values ('stove_mine', m, now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
  select value into s from public.edge_state where key = 'stove';
  -- a becslés félórás pontok átlaga szorozva az eltelt órákkal (kihagyott kör nem torzít)
  with e as (select t, (entry->'gas'->'est'->>'m3h')::numeric v, entry->'gas'->'est' x from public.stove_log
             where t >= d0 - interval '1 day' and jsonb_typeof(entry->'gas'->'est') = 'object')
  select jsonb_build_object('kw', l.x->'kw', 'fth', l.x->'fth', 'at', l.t,
    'today', (select case when min(t) < d0 + interval '90 minutes' then round(avg(v) * (extract(epoch from now() - d0) / 3600)::numeric, 2) end from e where t >= d0),
    'yday', (select case when count(*) >= 24 then round(avg(v) * 24, 2) end from e where t < d0)) into g
  from (select t, x from e order by t desc limit 1) l;
  return jsonb_build_object('gas', g, 'off', coalesce(s->'pref'->'off', '0'::jsonb), 'guest', (s->'pref'->>'guest_key') is not null,
    'win', s->'win'->'since', 'mine_at', m->'at'->0);
end $$;
revoke all on function public.stove_target(boolean) from public, anon;
grant execute on function public.stove_target(boolean) to authenticated, anon;

notify pgrst, 'reload schema';
