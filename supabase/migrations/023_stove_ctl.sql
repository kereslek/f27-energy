-- 023: a kályha-szabályzó a Supabase-ben ("stove" függvény, félóránként; 2026.12.19).
-- stove_log: minden kör egy sora (döntés, ok, hőfokok, kapcsolás). Az állapot (utolsó művelet, kézi
-- beavatkozás, vendégek, foglalás-emlékezet, gázjel) az edge_state "stove" sorában, a mód a "stove_mode"-ban
-- ("ki" | "szaraz" | "dontes"). Csak a titkos kulcs (a függvény és az Actions) éri el. Újrafuttatható.

create table if not exists public.stove_log (
  id     bigserial primary key,
  t      timestamptz not null,
  done   boolean not null default false,
  action text not null default 'none',
  entry  jsonb not null
);
create index if not exists stove_log_t on public.stove_log (t desc);

alter table public.stove_log enable row level security;
revoke all on public.stove_log from anon, authenticated;
