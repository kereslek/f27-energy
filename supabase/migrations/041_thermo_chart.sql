-- 041: a hőmérők grafikonja (F27, a tulaj kérése, 2026.12.29). A 039 UTÁN fusson. Újrafuttatható.
-- Az elmúlt 49 óra félórás körei a kályha-szabályzó naplójából és a legfrissebb előrejelzés. Csak olvas.
-- Látja: minden belépett szerepkör és a közös vendéglink (share_full). Foglalási adat, azonosító nincs benne.
create or replace function public.thermo_chart() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; f jsonb;
begin
  if public.my_role() is null and not coalesce(public.share_full(), false) then raise exception 'nincs jogosultság' using errcode = '42501'; end if;
  select jsonb_agg(jsonb_build_object('t', x.t, '1', e->'t1', '2', e->'t2', '3', e->'t3', '4', e->'t4', '12', e->'t12', '13', e->'t13',
      'o', e->'t_out_now', 's', e->'stage', 'w', e->'w', 'b', e->'band', 'a', e->'action', 'm', e->'mode',
      'h', e->'override_detected'->'kind', 'g', e->'gas'->'boost', 'k', e->'gas'->'est'->'kw',
      'v', jsonb_typeof(e->'guest_key') = 'string') order by x.t) into r
    from (select t, entry e from public.stove_log where t > now() - interval '49 hours') x;
  select jsonb_build_object('t', t, 'off', entry->'fc'->'off', 'one', entry->'fc'->'one', 'three', entry->'fc'->'three') into f
    from public.stove_log where t > now() - interval '3 hours' and jsonb_typeof(entry->'fc'->'three') = 'array' order by t desc limit 1;
  return jsonb_build_object('rows', coalesce(r, '[]'::jsonb), 'fc', f);
end $$;
revoke all on function public.thermo_chart() from public;
grant execute on function public.thermo_chart() to authenticated, anon;
notify pgrst, 'reload schema';
