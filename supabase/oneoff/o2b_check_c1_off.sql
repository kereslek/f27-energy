-- Ellenőrzés (csak olvas): a C1 (emeleti bojler) az elmúlt 30 percben sikeresen KI-kapcsolt-e. Ha nem, a futás hibával áll le.
do $$ begin
  if not exists (select 1 from public.control_log where pink = 'C1' and action = 'off' and ok and ts > now() - interval '30 minutes') then
    raise exception 'C1: nincs sikeres KI az elmúlt 30 percben';
  end if;
end $$;
