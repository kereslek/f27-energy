-- Vendéglink-audit (újrafuttatható, semmit nem hagy hátra): anon szerepkörrel, érvényes próbalinkkel
-- megpróbál írni minden táblába, és ellenőrzi, melyik függvényt hívhatja. Hibánál megáll, különben OK.
do $$
declare bad text := ''; r record; n bigint; tok text := 'audit-link-' || replace(gen_random_uuid()::text, '-', ''); ses text := 'audit-sess-' || replace(gen_random_uuid()::text, '-', '');
begin
  begin
    insert into public.share_links (token_hash, note, open_by, duration, expires_at, max_devices, full_view)
      values (encode(extensions.digest(tok, 'sha256'), 'hex'), 'audit', now() + interval '1 hour', interval '1 hour', now() + interval '1 hour', 2, true);
    insert into public.share_sessions (session_hash, link_id)
      select encode(extensions.digest(ses, 'sha256'), 'hex'), id from public.share_links where note = 'audit' and token_hash = encode(extensions.digest(tok, 'sha256'), 'hex');
    perform set_config('request.headers', json_build_object('x-share-token', tok, 'x-share-session', ses)::text, true);
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
    if not public.share_full() then bad := bad || ' [a próbalink nem él]'; end if;
    select count(*) into n from public.device_latest; if n = 0 then bad := bad || ' [nem lát élő adatot]'; end if;
    -- minden tábla: törlés és módosítás egyetlen sort se érjen el, beszúrás ne menjen
    for r in select c.relname, (select quote_ident(a.attname) from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and a.attidentity = '' order by a.attnum limit 1) col
             from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') loop
      begin execute format('delete from public.%I', r.relname); get diagnostics n = row_count; if n > 0 then bad := bad || ' [törölhető: ' || r.relname || ']'; end if;
      exception when others then null; end;
      begin execute format('update public.%I set %s = %s', r.relname, r.col, r.col); get diagnostics n = row_count; if n > 0 then bad := bad || ' [írható: ' || r.relname || ']'; end if;
      exception when others then null; end;
      begin execute format('insert into public.%I default values', r.relname); bad := bad || ' [beszúrható: ' || r.relname || ']';
      exception when insufficient_privilege then null;
        when others then bad := bad || ' [beszúrás nem jogosultságon akadt: ' || r.relname || ' ' || sqlstate || ']'; end;
    end loop;
    begin perform public.stove_target(true); bad := bad || ' [Én kapcsoltam hívható]'; exception when others then null; end;
    begin perform public.stove_target(null); bad := bad || ' [Én kapcsoltam null hívható]'; exception when others then null; end;
    -- titkos vagy személyes táblák: olvasni se
    for r in select unnest(array['app_users','share_links','share_sessions','edge_state','tuya_log','booking_hist','presence_visits','alert_settings','alert_log','stove_log','tip_dismissals']) t loop
      begin execute format('select count(*) from public.%I', r.t) into n; if n > 0 then bad := bad || ' [olvasható: ' || r.t || ']'; end if;
      exception when others then null; end;
    end loop;
    reset role;
    raise exception 'VISSZA';
  exception when others then
    if sqlerrm <> 'VISSZA' then bad := bad || ' [' || sqlerrm || ']'; end if;
  end;
  -- az anon által hívható, módosítani is képes (volatile) saját függvények: csak a három ismert
  for r in select p.proname from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.provolatile = 'v'
           and p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'execute')
           and p.proname not in ('share_open', 'share_close', 'stove_target') loop
    bad := bad || ' [hívható függvény: ' || r.proname || ']';
  end loop;
  if bad <> '' then raise exception 'AUDIT:%', bad; end if;
end $$;
