-- O2B: az ütemező (pg_cron) futási naplójából csak az utolsó 14 nap marad (a tulaj jóváhagyta, 2027.01.02.).
-- Ez nem mérés: csak azt írja, melyik feladat mikor futott. Percenkénti feladatokkal évente több száz MB lenne, és az
-- ingyenes adatbázis 500 MB. Mérést, termosztát-adatot, naplót ez a fájl nem érint. Újrafuttatható. CSAK az O2B-ben.
do $$
begin
  if not exists (select 1 from cron.job where jobname like 'o2b-%') then
    raise exception 'ez nem az O2B adatbázisa, nem futtatom';
  end if;
end $$;
select cron.schedule('o2b-cron-log-keep', '23 2 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '14 days'$$);
delete from cron.job_run_details where start_time < now() - interval '14 days';
