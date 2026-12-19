-- Egyszeri (O2B, a tulaj kérése, 2026.12.19 22:10): az emeleti bojler (C1) ma este KI, holnap 05:30-kor vissza BE.
-- A "control" függvény percenkénti köre hajtja végre (control_timers), a kapcsolási szabállyal (3 mp-es zár).
-- Újrafuttatható: ugyanazt az időzítőt nem veszi fel kétszer.
insert into public.control_timers (pink, action, due_at, label)
select 'C1', 'off', now(), 'Éjszaka: bojler KI (a tulaj kérése)'
where not exists (select 1 from public.control_timers where label = 'Éjszaka: bojler KI (a tulaj kérése)')
  and not exists (select 1 from public.control_log where pink = 'C1' and action = 'off' and ts > now() - interval '2 hours');
insert into public.control_timers (pink, action, due_at, label)
select 'C1', 'on', timestamp '2026-12-20 05:30' at time zone 'Europe/Budapest', 'Reggel: bojler BE 05:30'
where not exists (select 1 from public.control_timers where label = 'Reggel: bojler BE 05:30');
