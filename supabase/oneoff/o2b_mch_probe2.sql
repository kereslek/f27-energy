-- Csak olvas: melyik mező változott a T1-en 5 nap alatt (mezőnév és óra, érték nélkül), és van-e _mch.
do $$
declare r text; m text;
begin
  select coalesce((array['nincs','van'])[1 + (status ? '_mch')::int] || ' ' || round((extract(epoch from now()) - (status->>'_mch')::numeric) / 3600)::text, 'nincs') into m from public.device_latest where pink = 'T1';
  select string_agg(k || '@' || h || coalesce(n, ''), ', ' order by h) into r from (
    select e.key k, round(extract(epoch from now() - s.ts) / 3600) h, case when e.value = 'null' or s.pv is null then ' null' end n
    from (select ts, status, lag(status) over (order by ts) p, lag(status) over (order by ts) pv from public.device_status where pink = 'T1' and ts > now() - interval '5 days') s,
      lateral jsonb_each(s.status) e
    where s.p is not null and left(e.key, 1) <> '_' and s.p->e.key is distinct from e.value limit 30) q;
  raise exception 'T1 mch: % | %', m, coalesce(r, 'semmi');
end $$;
