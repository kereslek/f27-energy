-- O2B: a kazántisztítás napja. Újrafuttatható.
insert into public.heat_service (day) values ('2026-10-07') on conflict (day) do nothing;
