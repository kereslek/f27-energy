-- Próba (csak olvas): a termosztát-híd teljes ellenőrzése. Szándékosan "hibával" áll le; hőfok és mérés nélkül, csak darabszám, idő, igen/nem.
do $$ declare s record; h record; d record; j jsonb; e text; o text; begin
  select * into s from public.heat_state;
  select count(*) n, coalesce(sum(cov_s), 0) cov, coalesce(sum(cov_s) filter (where fine), 0) finecov, coalesce(max(cov_s), 0) mx, bool_and(on_s <= cov_s) ok,
    bool_and(cov_s = 0 or (room_s / cov_s between 10 and 30 and goal_s / cov_s between 15 and 25)) sane into h from public.heat_hourly;
  select coalesce(sum(cov_s), 0) cov, bool_and(on_s <= cov_s) ok into d from public.heat_daily;
  select status into j from public.device_latest where pink = 'H1';
  select string_agg(status || case when temp * 2 = trunc(temp * 2) then ' felfok' else ' tized' end || case when fine then ' FINOM' else '' end || ' ' || coalesce(round(extract(epoch from done_at - created_at), 1)::text, '-') || 's ' || round(extract(epoch from now() - created_at) / 60) || 'p-e', '; ' order by id desc) into e
    from (select * from public.heat_cmd order by id desc limit 8) x;
  select string_agg(has.f || '=' || has.v, ' ') into o from (values
    ('anon_set', has_function_privilege('anon', 'public.heat_set(numeric,boolean,integer)', 'execute')::text),
    ('anon_cmd', has_table_privilege('anon', 'public.heat_cmd', 'select')::text),
    ('anon_ora', has_table_privilege('anon', 'public.heat_hourly', 'select')::text),
    ('auth_push', has_function_privilege('authenticated', 'public.heat_push(text,jsonb,jsonb)', 'execute')::text),
    ('auth_poll', has_function_privilege('authenticated', 'public.heat_poll(text,integer)', 'execute')::text)) has(f, v);
  -- a napló kb. 200 karakternél levág, ezért rövid
  raise exception 'STAT %mp t=% e=% osz=% jog=% ora=%/% ok=% | %', round(extract(epoch from now() - s.ts)), s.fine, (j ? 'goal') = s.fine,
    (select count(*) from public.heat_compare), case when o like '%true%' then 'HIBA' else 'OK' end, h.finecov, h.cov, h.ok and h.sane and d.ok, e;
end $$;
