-- 021: a foglalási naptárak frissessége forrásonként (2026.11.30, a tulaj döntése: „b”).
-- Egy éjszaka csak akkor „valószínűleg üres”, ha MINDKÉT naptár (Airbnb és Booking) friss, és egyikben
-- sincs rajta esemény. A frissességet a foglalások seen_at-ja nem mutatja, ha egy naptárban épp nincs
-- foglalás, ezért forrásonként külön sor: mikor olvastuk sikeresen utoljára.
-- Írja: a "collect" Supabase-függvény és az f27/bookings.py (titkos kulccsal). Olvassa: tulaj, családtag,
-- takarító, és a bemutató link (a foglaltság is látszik ott). Újrafuttatható.

create table if not exists public.calendar_sync (
  source    text primary key check (source in ('airbnb', 'booking')),
  synced_at timestamptz not null
);

alter table public.calendar_sync enable row level security;

drop policy if exists calendar_sync_select on public.calendar_sync;
create policy calendar_sync_select on public.calendar_sync for select to authenticated
  using ((select public.my_role()) in ('owner', 'member', 'cleaner'));

revoke all on public.calendar_sync from anon;
grant select on public.calendar_sync to authenticated;

do $$ begin
  if to_regprocedure('public.share_ok()') is not null then
    grant select (source, synced_at) on public.calendar_sync to anon;
    drop policy if exists calendar_sync_share on public.calendar_sync;
    create policy calendar_sync_share on public.calendar_sync for select to anon
      using ((select public.share_ok()));
  end if;
end $$;
