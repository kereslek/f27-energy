-- 042 (csak O2B): a robotok gyors követése a Supabase-ből ("robots" függvény). Újrafuttatható.
-- px_mm: a tárolt térképkép hány képpontja egy milliméter; ebből és a dokk helyéből számolja a függvény a robot helyét.
alter table public.robot_map add column if not exists px_mm double precision;
notify pgrst, 'reload schema';
