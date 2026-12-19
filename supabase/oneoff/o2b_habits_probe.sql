-- Próba (csak olvas): a szokás-nézetek működnek-e, és hány adat van. Szándékosan "hibával" áll le, hogy a darabszámok
-- (csak számok, személyes adat nélkül) a futás naplójában látszódjanak.
do $$ declare a int; b int; c int; d int; e int; f text; begin
  select count(*), count(bedtime), count(wake) into a, b, c from public.habits_nights;
  select count(*) into d from public.habits_usage;
  select count(*) into e from public.device_status where pink = 'M1' and status->>'pir' = 'pir';
  select coalesce(min(ts)::date::text, '-') into f from public.device_status where pink = 'M1';
  raise exception 'STAT ejszakak=% lefekves=% keles=% hasznalat_sorok=% mozgas_esemeny=% elso_adat=% on_hetvege=% on_hetkoznap=%',
    a, b, c, d, e, f, public.night_boiler_on_min(true), public.night_boiler_on_min(false);
end $$;
