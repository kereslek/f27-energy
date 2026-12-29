-- Éles próba (csak olvas): a thermo_chart() belépve ad-e friss sorokat és előrejelzést, névtelenül pedig tilt-e. Hibánál megáll.
do $$
declare u uuid; j jsonb; ok boolean := false;
begin
  select user_id into u from public.app_users where role = 'owner' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', u::text, true);
  j := public.thermo_chart();
  if jsonb_array_length(j->'rows') < 60 then raise exception 'kevés sor'; end if;
  if jsonb_array_length(j->'fc'->'three') <> 12 or jsonb_array_length(j->'fc'->'off') <> 12 then raise exception 'nincs előrejelzés'; end if;
  if jsonb_typeof(j->'rows'->-1->'2') <> 'number' or jsonb_typeof(j->'rows'->-1->'s') <> 'number' then raise exception 'hiányos sor'; end if;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true); perform set_config('request.jwt.claim.sub', '', true);
  begin perform public.thermo_chart(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'névtelenül is olvasható'; end if;
end $$;
