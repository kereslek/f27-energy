-- 026: foglalás-előzmény és látogatások (a tulaj kérése, 2026.12.20: „lehetne egy SQL az összes foglalásról,
-- a historikusat sem dobnánk el: ki foglalt, honnan, miért, lehet leírás is benne (karbantartás)”; „ha a naptár
-- szerint üres a lakás, de valaki jön, az szinte mindig a takarító, én vagy a karbantartó”).
--
-- booking_hist: minden foglalás és zárás, amit valaha láttunk, SOHA nem törlődik. A lemondott foglalás
--   státusza 'lemondva' lesz. A szinkron (a "collect" Supabase-függvény és az f27/bookings.py) a dátumokat és a
--   láthatóságot írja; a tulaj mezőit (kategória, név, létszám, honnan, miért, megjegyzés, kézi érkezés és
--   távozás) soha nem írja felül. Kézi bejegyzés (source 'kezi'): közvetlen foglalás, saját használat,
--   karbantartás. A kézi 'vendeg' bejegyzés a fűtésnek is számít: a bookings táblába 'manual' forrásként tükröződik.
-- presence_visits: a naptár szerint üres időben járt emberek (alapból 'szemelyzet': takarító, tulaj,
--   karbantartó), látogatásonként; a takarító több részletben is jöhet (mosás, szárítás). Fűtést nem indít.
-- Csak a tulaj olvassa és írja (személyes adat is lehet benne: név). Újrafuttatható.

-- a fűtés forrása (bookings) kézi vendég-bejegyzést is kaphat
do $$ begin
  alter table public.bookings drop constraint if exists bookings_source_check;
  alter table public.bookings add constraint bookings_source_check check (source in ('airbnb', 'booking', 'manual'));
end $$;

create table if not exists public.booking_hist (
  id           text primary key,                    -- a bookings.id (forrás + iCal UID hash) vagy 'kezi:<uuid>'
  source       text not null check (source in ('airbnb', 'booking', 'kezi')),
  kind         text not null check (kind in ('reservation', 'blocked')),
  start_date   date not null,
  end_date     date not null,
  first_start  date,                                -- az első látott érkezés (tájékoztató)
  orig_start   date,
  orig_end     date,                                -- ahogy először láttuk
  first_seen   timestamptz,                         -- mikor láttuk először (≈ mikor foglalták); null = nem ismert
  last_seen    timestamptz,
  status       text not null default 'aktiv' check (status in ('aktiv', 'lemondva')),
  cancelled_at timestamptz,
  changes      jsonb not null default '[]'::jsonb,  -- dátum-módosítások [{at, start, end, prev_start, prev_end}]
  -- a tulaj mezői (a dashboardon), a szinkron nem írja:
  category     text check (category in ('vendeg', 'sajat', 'karbantartas', 'zaras', 'egyeb')),
  guest_name   text,
  guests       int check (guests is null or guests between 0 and 20),
  channel      text,                                -- honnan (pl. Airbnb, Booking, közvetlen, ismerős)
  reason       text,                                -- miért (pl. turista, üzleti, karbantartás: vízszerelő)
  note         text,
  -- valódi érkezés és távozás: az ajtónaplóból becsülve ('ajto') vagy kézzel ('kezi')
  arrived_at   timestamptz,
  arrived_src  text check (arrived_src in ('ajto', 'kezi')),
  left_at      timestamptz,
  left_src     text check (left_src in ('ajto', 'kezi')),
  updated_at   timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists booking_hist_end_idx on public.booking_hist (end_date);
create index if not exists booking_hist_src_end_idx on public.booking_hist (source, end_date);

alter table public.booking_hist enable row level security;
drop policy if exists booking_hist_owner on public.booking_hist;
create policy booking_hist_owner on public.booking_hist for all to authenticated
  using ((select public.my_role()) = 'owner') with check ((select public.my_role()) = 'owner');
revoke all on public.booking_hist from anon;
grant select, insert, update, delete on public.booking_hist to authenticated;

-- a szinkron: minden látott esemény (p_rows: [{id, source, kind, start_date, end_date}]). Ugyanaz a foglalás
-- más azonosítóval (a Booking-export a levágott érkezésnél, vagy a 2 órán belül tévesen lemondottnak jelölt)
-- a forrás, a fajta és a távozás napja szerint egyesül. A Booking-export napi levágása (az érkezés ma vagy
-- korábbra csúszik előre) nem módosítás; a többi dátumváltozás a changes listába kerül.
create or replace function public.booking_hist_sync(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; ex public.booking_hist; n int := 0;
  s date; e date; today date := (now() at time zone 'Europe/Budapest')::date;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    s := (r ->> 'start_date')::date; e := (r ->> 'end_date')::date;
    select * into ex from public.booking_hist where id = r ->> 'id';
    if not found then
      select * into ex from public.booking_hist h
       where h.source = r ->> 'source' and h.kind = r ->> 'kind' and h.end_date = e
         and (h.status = 'aktiv' or h.cancelled_at > now() - interval '2 hours')
       order by h.first_seen nulls last limit 1;
    end if;
    if found then
      if s > ex.start_date and s <= today then s := ex.start_date; end if;   -- levágott múlt, nem módosítás
      update public.booking_hist set
        kind = r ->> 'kind', start_date = s, end_date = e,
        first_start = coalesce(first_start, ex.start_date),
        last_seen = now(), status = 'aktiv', cancelled_at = null,
        changes = case when (ex.start_date, ex.end_date) is distinct from (s, e)
          then changes || jsonb_build_array(jsonb_build_object('at', now(), 'start', s, 'end', e,
                                                               'prev_start', ex.start_date, 'prev_end', ex.end_date))
          else changes end,
        updated_at = now()
       where id = ex.id;
    else
      insert into public.booking_hist (id, source, kind, start_date, end_date, first_start, orig_start, orig_end,
                                       first_seen, last_seen)
      values (r ->> 'id', r ->> 'source', r ->> 'kind', s, e, s, s, e, now(), now());
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- a naptárból eltűnt (lemondott) foglalás: a bookings-ból a szinkron törli, itt csak megjelöljük
create or replace function public.booking_hist_gone(p_source text, p_ids text[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.booking_hist set status = 'lemondva', cancelled_at = now(), updated_at = now()
   where source = p_source and id = any(coalesce(p_ids, '{}')) and status = 'aktiv';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.booking_hist_sync(jsonb) from public, anon, authenticated;
revoke all on function public.booking_hist_gone(text, text[]) from public, anon, authenticated;
grant execute on function public.booking_hist_sync(jsonb) to service_role;
grant execute on function public.booking_hist_gone(text, text[]) to service_role;

-- kézi vendég-bejegyzés -> bookings ('manual', reservation): a kályha és a bojler is látja. Más kategória
-- (saját, karbantartás) nem fűt magától.
create or replace function public.booking_hist_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.source = 'kezi' then
    delete from public.bookings where id = old.id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.source = 'kezi' and new.status = 'aktiv'
     and coalesce(new.category, '') = 'vendeg' then
    insert into public.bookings (id, source, kind, start_date, end_date, seen_at)
    values (new.id, 'manual', 'reservation', new.start_date, new.end_date, now())
    on conflict (id) do update set start_date = excluded.start_date, end_date = excluded.end_date, seen_at = now();
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists booking_hist_mirror on public.booking_hist;
create trigger booking_hist_mirror after insert or update or delete on public.booking_hist
  for each row execute function public.booking_hist_mirror();

-- olvasható nézet: éjszakák, előre foglalás (nap), szakasz, kategória-javaslat (a nagyon hosszú esemény zárás)
drop view if exists public.booking_hist_v;
create view public.booking_hist_v with (security_invoker = true) as
select h.*,
       h.end_date - h.start_date as nights,
       case when h.first_seen is not null
            then h.start_date - (h.first_seen at time zone 'Europe/Budapest')::date end as lead_days,
       case when h.status = 'lemondva' then 'lemondva'
            when h.end_date < (now() at time zone 'Europe/Budapest')::date
              or (h.end_date = (now() at time zone 'Europe/Budapest')::date
                  and (now() at time zone 'Europe/Budapest')::time >= time '10:30') then 'lezajlott'
            when h.start_date <= (now() at time zone 'Europe/Budapest')::date then 'folyamatban'
            else 'jovobeli' end as phase,
       coalesce(h.category,
                case when h.end_date - h.start_date >= 60 then 'zaras'
                     when h.kind = 'reservation' then 'vendeg' end) as cat
  from public.booking_hist h;
grant select on public.booking_hist_v to authenticated;
revoke all on public.booking_hist_v from anon;

-- első betöltés: ami most a bookings-ban van (az első látás ideje nem ismert)
insert into public.booking_hist (id, source, kind, start_date, end_date, first_start, orig_start, orig_end, last_seen)
select b.id, case when b.source = 'manual' then 'kezi' else b.source end, b.kind, b.start_date, b.end_date,
       b.start_date, b.start_date, b.end_date, b.seen_at
  from public.bookings b
 where b.source in ('airbnb', 'booking')
on conflict (id) do nothing;

-- látogatások: a naptár szerint üres időben (és vendégcsere napján a vendég ablakán kívül) járt emberek
create table if not exists public.presence_visits (
  id         bigserial primary key,
  start_at   timestamptz not null unique,
  end_at     timestamptz not null,
  who        text not null default 'szemelyzet' check (who in ('vendeg', 'szemelyzet', 'tulaj', 'takarito', 'karbantarto', 'ismeretlen', 'hamis')),
  who_src    text not null default 'auto' check (who_src in ('auto', 'kezi')),
  kinds      jsonb not null default '{}'::jsonb,    -- jelfajták darabszáma
  tags       text[] not null default '{}',
  note       text,
  updated_at timestamptz not null default now()
);
alter table public.presence_visits enable row level security;
drop policy if exists presence_visits_owner on public.presence_visits;
create policy presence_visits_owner on public.presence_visits for all to authenticated
  using ((select public.my_role()) = 'owner') with check ((select public.my_role()) = 'owner');
revoke all on public.presence_visits from anon;
grant select, update, delete on public.presence_visits to authenticated;

-- a gyűjtő írja: a tulaj kézi javítását (who_src 'kezi': ki volt, megjegyzés) nem írja felül
create or replace function public.presence_visits_put(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.presence_visits (start_at, end_at, who, kinds, tags)
    values ((r ->> 'start_at')::timestamptz, (r ->> 'end_at')::timestamptz, coalesce(r ->> 'who', 'szemelyzet'),
            coalesce(r -> 'kinds', '{}'::jsonb), coalesce(array(select jsonb_array_elements_text(r -> 'tags')), '{}'))
    on conflict (start_at) do update set
      end_at = greatest(presence_visits.end_at, excluded.end_at),
      kinds = excluded.kinds, tags = excluded.tags,
      who = case when presence_visits.who_src = 'kezi' then presence_visits.who else excluded.who end,
      updated_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.presence_visits_put(jsonb) from public, anon, authenticated;
grant execute on function public.presence_visits_put(jsonb) to service_role;
