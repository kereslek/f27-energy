-- Próba (csak olvas): él-e a termosztát-adat, és mennyi idő egy hőfok-parancs. Szándékosan "hibával" áll le;
-- csak darabszám, frissesség és időtartam, mérés és hőfok nélkül.
do $$ declare a int; b int; c int; d int; e text; begin
  select count(*) into a from public.device_status where pink = 'H1';
  select round(extract(epoch from now() - max(ts))) into b from public.heat_state;
  select count(*), coalesce(sum(cov_s), 0) into c, d from public.heat_daily;
  select string_agg(status || ' atvetel=' || coalesce(round(extract(epoch from taken_at - created_at), 1)::text, '-') || 's kesz=' || coalesce(round(extract(epoch from done_at - created_at), 1)::text, '-') || 's', '; ' order by id desc) into e
    from (select * from public.heat_cmd order by id desc limit 8) x;
  raise exception 'STAT allapotsor=% utolso_mp=% napok=% latott_mp=% parancsok: % | orak=% idojaras_ora_24h=%', a, b, c, d, e, (select count(*) from public.heat_hourly), (select count(*) from public.weather_hourly where ts between now() - interval '24 hours' and now() and temp is not null);
end $$;
