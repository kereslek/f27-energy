-- 028: ütemezés záró dátummal (O2B, a tulaj kérése 2026.12.26: a karácsonyfa jan. 5-ig áll). Újrafuttatható.
-- until = az utolsó nap (budapesti dátum), amikor a szabály még kapcsolhat; üres = nincs vége.
alter table public.control_rules add column if not exists until date;
