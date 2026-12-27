-- A tulaj kérése (2026.12.27): 21,5 °C tizedes pontossággal, 24 órán át. A 24 óra akkor indul, amikor a frissített Kali átveszi
-- (legfeljebb 20 órán belül); utána magától vissza a sima fél fokos 21,5-re. Egyszer fut: ha már van ilyen kérés, nem tesz semmit.
insert into public.heat_cmd (temp, fine, hours, valid_until, note)
  select 21.5, true, 24, now() + interval '20 hours', 'a tulaj kérése a chatben'
  where not exists (select 1 from public.heat_cmd where hours = 24 and created_at > now() - interval '2 days');
