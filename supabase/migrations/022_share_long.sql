-- 022: hosszabb életű bemutató link (a tulaj kérése, 2026.12.11: 7 napos, egy eszközös link az
-- Airbnb-menedzsernek). Újrafuttatható, mindkét projektben futhat (F27, O2B).
--
-- * share_links.duration: az első megnyitástól ennyi ideig él (alapból 59:59, legfeljebb 30 nap).
-- * share_open: a lejáratot a duration-ből számolja, és visszaadja (duration_s), hogy a böngésző
--   tudja, hosszú linkről van-e szó (ilyenkor a fül bezárása után is megmarad az eszközön).
-- * share_create(p_note, p_hours): a tulaj a térképről is kérhet hosszabb linket (1-720 óra).
-- Minden más változatlan: csak olvas, egy eszközhöz kötődik, a tulaj bármikor visszavonhatja.

alter table public.share_links
  add column if not exists duration interval not null default interval '59 minutes 59 seconds';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'share_links_duration_chk') then
    alter table public.share_links add constraint share_links_duration_chk
      check (duration > interval '0' and duration <= interval '30 days');
  end if;
end $$;

drop function if exists public.share_open();
create or replace function public.share_open(p_ping boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare h text := public.share_hash(); l public.share_links%rowtype; sess text; ds bigint;
begin
  if h is null then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  select * into l from public.share_links where token_hash = h for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  ds := extract(epoch from l.duration)::bigint;
  if l.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked', 'duration_s', ds); end if;
  if l.activated_at is null then
    if now() > l.open_by then return jsonb_build_object('ok', false, 'reason', 'expired', 'duration_s', ds); end if;
    if p_ping then return jsonb_build_object('ok', true, 'pending', true, 'open_by', l.open_by, 'now', now(), 'duration_s', ds); end if;
    sess := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
    update public.share_links set activated_at = now(), expires_at = now() + l.duration,
      session_hash = encode(extensions.digest(sess, 'sha256'), 'hex'), opens = opens + 1, last_seen = now()
      where id = l.id returning * into l;
    return jsonb_build_object('ok', true, 'started', l.activated_at, 'expires_at', l.expires_at, 'now', now(),
      'session', sess, 'duration_s', ds);
  end if;
  if now() >= l.expires_at then return jsonb_build_object('ok', false, 'reason', 'expired', 'duration_s', ds); end if;
  if l.session_hash is distinct from public.share_sess() then return jsonb_build_object('ok', false, 'reason', 'taken', 'duration_s', ds); end if;
  update public.share_links set opens = opens + (case when p_ping then 0 else 1 end), last_seen = now() where id = l.id;
  return jsonb_build_object('ok', true, 'started', l.activated_at, 'expires_at', l.expires_at, 'now', now(), 'duration_s', ds);
end $$;
revoke all on function public.share_open(boolean) from public, authenticated;
grant execute on function public.share_open(boolean) to anon;

drop function if exists public.share_create(text, integer);
create or replace function public.share_create(p_note text, p_hours integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare tok text; n integer; r public.share_links%rowtype; d interval;
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Bemutató linket csak a tulaj készíthet.' using errcode = '42501';
  end if;
  if p_hours is null then d := interval '59 minutes 59 seconds';
  elsif p_hours between 1 and 720 then d := make_interval(hours => p_hours);
  else raise exception 'A link 1 és 720 óra között élhet.' using errcode = '22023'; end if;
  delete from public.share_links where created_at < now() - interval '45 days';
  select count(*) into n from public.share_links
    where revoked_at is null and ((expires_at is null and open_by > now()) or expires_at > now());
  if n >= 20 then raise exception 'Már 20 élő link van: vonj vissza néhányat.' using errcode = 'P0001'; end if;
  tok := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into public.share_links (token_hash, note, created_by, open_by, duration)
    values (encode(extensions.digest(tok, 'sha256'), 'hex'),
            nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', '', 'g')), 60), ''),
            auth.uid(), now() + greatest(interval '24 hours', d), d)
    returning * into r;
  return jsonb_build_object('id', r.id, 'token', tok, 'open_by', r.open_by, 'note', r.note,
    'duration_s', extract(epoch from d)::bigint);
end $$;
revoke all on function public.share_create(text, integer) from public, anon;
grant execute on function public.share_create(text, integer) to authenticated;

-- A tulaj listája: az elmúlt 7 nap linkjei ÉS minden még élő (hosszú) link.
create or replace function public.share_list()
returns table (id uuid, note text, created_at timestamptz, open_by timestamptz, activated_at timestamptz,
               expires_at timestamptz, revoked_at timestamptz, opens integer, last_seen timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.id, l.note, l.created_at, l.open_by, l.activated_at, l.expires_at, l.revoked_at, l.opens, l.last_seen
  from public.share_links l
  where public.my_role() = 'owner'
    and (l.created_at > now() - interval '7 days'
         or (l.revoked_at is null and (l.expires_at > now() or (l.expires_at is null and l.open_by > now()))))
  order by l.created_at desc limit 50
$$;
revoke all on function public.share_list() from public, anon;
grant execute on function public.share_list() to authenticated;
