-- O2B: az otthoni Kali lenyomata (SHA-256, nem titok; a kulcs csak a Kalin van meg). Újrafuttatható.
insert into public.edge_state (key, value) values ('heat_key', '{"hash":"845f937d8b1ebc9267d2e8519b214a21322c81fa9318193c6e95fbbea37d8ce0"}'::jsonb)
  on conflict (key) do update set value = excluded.value;
