-- Vertragsgerüst: Aktivieren an den gesehenen Stand binden (Review 06.12.2026 zu 20261206100000)
--
--   1. Versionsnummern werden nie wieder vergeben. Bisher bekam ein neuer Entwurf nach dem Verwerfen des höchsten
--      dieselbe Nummer (max + 1) — Bestätigung und Protokoll nannten dann dieselbe Version für einen anderen Text.
--   2. mietvertrag_geruest_aktivieren nimmt den Stand (updated_at), den der Nutzer gesehen hat. Hat ein zweites
--      Gespräch oder die App den Entwurf inzwischen geändert, wird nicht aktiviert.
--   3. Der Kanal im Protokoll kommt aus dem Token (ki_zugriff), nicht vom Aufrufer.

create sequence if not exists public.mietvertrag_gerueste_version_seq as integer minvalue 1;
select setval('public.mietvertrag_gerueste_version_seq', greatest((select max(version) from public.mietvertrag_gerueste), 1),
              (select max(version) from public.mietvertrag_gerueste) is not null);
revoke all on sequence public.mietvertrag_gerueste_version_seq from public, anon, authenticated;

create or replace function public.mietvertrag_gerueste_regeln()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    -- security definer nur für die Sequenz: Aufrufer brauchen kein Recht darauf
    new.version := nextval('public.mietvertrag_gerueste_version_seq');
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'entwurf' then
      raise exception 'Version % ist festgeschrieben und bleibt stehen. Verworfen werden kann nur ein Entwurf.', old.version;
    end if;
    return old;
  end if;
  if new.version <> old.version or new.id <> old.id or new.created_at <> old.created_at
     or new.erstellt_von is distinct from old.erstellt_von then
    raise exception 'Version, Kennung und Herkunft eines Gerüsts ändern sich nicht.';
  end if;
  if old.status = 'entwurf' and new.status = 'entwurf' then
    return new;
  end if;
  if old.status = 'entwurf' and new.status = 'aktiv'
     and coalesce(current_setting('niimmo.geruest_aktivieren', true), '') = 'an' then
    if new.inhalt is distinct from old.inhalt then
      raise exception 'Beim Aktivieren ändert sich der Text nicht.';
    end if;
    return new;
  end if;
  if old.status = 'aktiv' and new.status = 'abgeloest'
     and coalesce(current_setting('niimmo.geruest_aktivieren', true), '') = 'an'
     and new.inhalt is not distinct from old.inhalt and new.notiz is not distinct from old.notiz then
    return new;
  end if;
  raise exception 'Version % (%) ist festgeschrieben. Änderungen gehen über einen neuen Entwurf.', old.version, old.status;
end;
$function$;
revoke all on function public.mietvertrag_gerueste_regeln() from public, anon, authenticated;

drop function if exists public.mietvertrag_geruest_aktivieren(integer, text);

create or replace function public.mietvertrag_geruest_aktivieren(p_version integer, p_stand timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_entwurf public.mietvertrag_gerueste%rowtype;
  v_vorher integer;
  v_kanal text := case when public.ki_zugriff() then 'claude' else 'app' end;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf das Vertragsgerüst aktivieren.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht('vorlagen_pflegen') then
    raise exception '%', public.ki_recht_meldung('vorlagen_pflegen');
  end if;

  perform pg_advisory_xact_lock(hashtext('mietvertrag_gerueste'));
  select * into v_entwurf from public.mietvertrag_gerueste where status = 'entwurf' for update;
  if not found then
    raise exception 'Es gibt keinen offenen Entwurf des Vertragsgerüsts.';
  end if;
  if p_version is distinct from v_entwurf.version then
    raise exception 'Der offene Entwurf ist Version %, nicht %. Bitte die Vorschau erneut ansehen.', v_entwurf.version, p_version;
  end if;
  if p_stand is distinct from v_entwurf.updated_at then
    raise exception 'Der Entwurf (Version %) wurde nach der Vorschau noch geändert. Bitte die Vorschau erneut ansehen.', v_entwurf.version;
  end if;

  perform set_config('niimmo.geruest_aktivieren', 'an', true);
  update public.mietvertrag_gerueste set status = 'abgeloest' where status = 'aktiv' returning version into v_vorher;
  update public.mietvertrag_gerueste
     set status = 'aktiv', aktiviert_am = now(), aktiviert_von = (select auth.uid())
   where id = v_entwurf.id;
  perform set_config('niimmo.geruest_aktivieren', '', true);

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values ((select auth.uid()), (select auth.jwt()) ->> 'email', 'vertragsgeruest_aktiviert', 'vertragsgeruest',
          v_entwurf.id::text, jsonb_build_object('kanal', v_kanal, 'version', v_entwurf.version, 'abgeloest', v_vorher));

  return jsonb_build_object('geruest_id', v_entwurf.id, 'version', v_entwurf.version, 'abgeloest', v_vorher);
end;
$function$;

revoke all on function public.mietvertrag_geruest_aktivieren(integer, timestamptz) from public, anon;
grant execute on function public.mietvertrag_geruest_aktivieren(integer, timestamptz) to authenticated;
