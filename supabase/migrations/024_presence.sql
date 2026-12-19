-- 024: jelenlét a lakásban (a tulaj kérése, 2026.12.19): nem csak a naptárból, hanem a mért jelekből
-- (bejárati ajtó, ablaknyitás, zuhany, melegvíz-használat, főzés). A "collect" Supabase-függvény 5 percenként
-- írja (egy sor); a tulaj, a családtag és a takarító olvassa (a dashboard is). Újrafuttatható.

create table if not exists public.presence (
  id         int primary key default 1 check (id = 1),
  state      text not null default 'nincs_jel',
  last_at    timestamptz,
  last_kind  text,
  signals    jsonb,
  updated_at timestamptz not null default now()
);

alter table public.presence enable row level security;
drop policy if exists presence_select on public.presence;
create policy presence_select on public.presence for select to authenticated
  using ((select public.my_role()) in ('owner', 'member', 'cleaner'));
revoke all on public.presence from anon;
grant select on public.presence to authenticated;

-- Egyszeri adatjavítás (újrafuttatható): a Booking-export korábban előre tolta a már megkezdett foglalás
-- érkezési napját. A kályha-szabályzó megjegyezte az eredetit (edge_state "stove" -> stays: "forrás:távozás"
-- -> első érkezés); ahol az korábbi és már elkezdődött, visszaírjuk. Dátum nincs a fájlban.
update public.bookings b
   set start_date = (s.value -> 'stays' ->> (b.source || ':' || b.end_date::text))::date
  from public.edge_state s
 where s.key = 'stove'
   and s.value -> 'stays' ? (b.source || ':' || b.end_date::text)
   and (s.value -> 'stays' ->> (b.source || ':' || b.end_date::text))::date < b.start_date
   and (s.value -> 'stays' ->> (b.source || ':' || b.end_date::text))::date <= (now() at time zone 'Europe/Budapest')::date
   and b.end_date >= (now() at time zone 'Europe/Budapest')::date;
