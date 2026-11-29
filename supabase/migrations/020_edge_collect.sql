-- 020: a gyors adatgyűjtés ("collect" Supabase-függvény, 5 percenként) belső állapota (2026.11.29).
-- Kulcsok: "collect" (életjel és darabszámok), "collect_error" (utolsó hiba rövid szövege),
-- "tuya_token" (a Tuya hozzáférési token a lejáratáig, hogy ne kérjünk minden körben újat).
-- Csak a titkos kulcs (a függvény és az Actions-os gyűjtő) éri el; a böngésző semmit nem lát belőle.
-- Újrafuttatható.

create table if not exists public.edge_state (
  key        text primary key check (char_length(key) <= 60),
  value      jsonb,
  updated_at timestamptz not null default now()
);

alter table public.edge_state enable row level security;
revoke all on public.edge_state from anon, authenticated;
