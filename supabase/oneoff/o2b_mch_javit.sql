-- O2B, egyszeri: a T1 _mch-ja az előzményből (a függvény csak 100 sorra néz vissza, a T1 pedig sűrűn ír, mert
-- ki-be esik az online jelzője). Azóta áll, amióta a hőfok utoljára más volt. Csak a legutolsó sort írja.
update public.device_status d set status = d.status || jsonb_build_object('_mch', floor(extract(epoch from h.ts)))
from (select max(s.ts) ts from public.device_status s, public.device_latest l where l.pink = 'T1' and s.pink = 'T1' and s.status->>'va_temperature' <> l.status->>'va_temperature') h
where d.pink = 'T1' and h.ts is not null and h.ts < now() - interval '1 day' and d.ts = (select max(ts) from public.device_status where pink = 'T1');
