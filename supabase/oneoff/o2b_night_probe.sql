-- Próba (csak olvas): az éjszakai mód tegnap éjjel lefutott-e. Szándékosan "hibával" áll le, hogy az eredmény
-- (csak igen/nem és darabszám, időpont nélkül) a futás naplójában látszódjon.
do $$ declare r record; n int; begin
  select * into r from public.night_log where night = current_date - 1;
  select count(*) into n from public.control_log where source = 'night' and ts > now() - interval '12 hours';
  raise exception 'NIGHT sor=% lekapcsolt=% eszkoz=% bojler_ki=% visszakapcs=% mod=% night_kapcsolas=% c1_timer_be_ok=%',
    (r.night is not null), (r.off_at is not null), coalesce(jsonb_array_length(r.off_items), 0), coalesce(r.boiler_off, false),
    (r.on_at is not null), coalesce(r.mode, '-'), n,
    exists (select 1 from public.control_log where pink = 'C1' and action = 'on' and ok and ts > now() - interval '3 hours');
end $$;
