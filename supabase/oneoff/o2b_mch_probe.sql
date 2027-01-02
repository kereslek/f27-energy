-- Csak olvas: a T1 (beragadt) hőmérőt a _mch már állónak látja-e, a T2 (élő) pedig nem. Hibát dob, ha nem.
do $$
declare a numeric; b numeric;
begin
  select (status->>'_mch')::numeric into a from public.device_latest where pink = 'T1';
  select (status->>'_mch')::numeric into b from public.device_latest where pink = 'T2';
  if a is null or extract(epoch from now()) - a < 86400 then raise exception 'T1 nem látszik beragadtnak'; end if;
  if b is null or extract(epoch from now()) - b > 86400 then raise exception 'T2 hibásan beragadt'; end if;
end $$;
