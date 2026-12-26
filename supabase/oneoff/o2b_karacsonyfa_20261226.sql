-- Egyszeri (O2B, a tulaj kérése, 2026.12.26): a karácsonyfa (C6) minden éjfélkor KI, hétköznap 07:00-kor,
-- hétvégén 09:00-kor BE, 2027.01.05-ig. Az éjféli KI jan. 6. 00:00-kor még lefut (a jan. 5-i este vége).
-- Újrafuttatható: ugyanazt a szabályt nem veszi fel kétszer. A végén ellenőriz: pontosan ez a három él.
insert into public.control_rules (pink, action, kind, minute, days, until)
select v.* from (values
  ('C6', 'off', 'time',   0, 127, date '2027-01-06'),
  ('C6', 'on',  'time', 420,  31, date '2027-01-05'),
  ('C6', 'on',  'time', 540,  96, date '2027-01-05')) as v(pink, action, kind, minute, days, until)
where not exists (select 1 from public.control_rules r
  where r.pink = v.pink and r.action = v.action and r.kind = v.kind and r.minute = v.minute and r.days = v.days);
do $$ declare n int; m int; begin
  select count(*), count(*) filter (where enabled and until is not null) into n, m from public.control_rules where pink = 'C6';
  if n <> 3 or m <> 3 then raise exception 'C6: % szabaly, ebbol % el, 3 kellene', n, m; end if;
end $$;
