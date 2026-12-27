-- Próba (csak olvas): él-e a termosztát-adat. Szándékosan "hibával" áll le; csak darabszám és frissesség, mérés nélkül.
do $$ declare a int; b int; c int; d int; begin
  select count(*) into a from public.device_status where pink = 'H1';
  select round(extract(epoch from now() - max(ts))) into b from public.heat_state;
  select count(*), coalesce(sum(cov_s), 0) into c, d from public.heat_daily;
  raise exception 'STAT allapotsor=% utolso_mp=% napok=% latott_mp=% tisztitas=%', a, b, c, d, (select count(*) from public.heat_service);
end $$;
