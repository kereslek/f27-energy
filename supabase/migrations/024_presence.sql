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
