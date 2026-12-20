-- 027: Lefekvés és Ébredés (O2B, a tulaj kérése 2026.12.20): a lámpák 2 másodpercenként kapcsolnak egymás után.
-- A kapcsolási zár (010_control.sql, control_slot()) eddig mindig 3 mp-et várt az előző kapcsolás óta. Ez a változat
-- a várakozást paraméterként kapja, 2 és 3 mp között (ennél rövidebbet nem enged). A függvény (control/index.ts) csak
-- akkor kér 2 mp-et, ha az előző és a mostani kapcsolás is lámpa, és a két lámpa különböző; a bojler előtt és után,
-- és ugyanazon eszköz két kapcsolása között marad a 3 mp (CLAUDE.md 9. fejezet). Újrafuttatható.
create or replace function public.control_slot(p_gap double precision) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare t timestamptz; w double precision; g double precision := greatest(2.0, least(3.0, coalesce(p_gap, 3.0)));
begin
  select last_at into t from public.control_lock where id = 1 for update;
  w := extract(epoch from (t + make_interval(secs => g) - clock_timestamp()));
  if w > 0 then perform pg_sleep(least(w, 3.5)); end if;
  update public.control_lock set last_at = clock_timestamp() where id = 1;
  return clock_timestamp();
end $$;
revoke all on function public.control_slot(double precision) from public, anon, authenticated;
