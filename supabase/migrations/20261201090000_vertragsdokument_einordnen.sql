-- 01.12.2026: Vorhandene Dokumente als Vertragsdokument einordnen; Claude darf eigene Fehlablagen zurücknehmen.
--
-- Anlass (Live-Prüfung 01.12.2026): Am 30.11.2026, 12:49–13:05, legte Claude vier Mietverträge als „Mieterunterlagen“
-- ab und versuchte um 12:50, eines per dokument_kategorie_aendern umzusortieren — abgelehnt, und es gab keinen Weg, ein
-- vorhandenes Dokument zum Vertragsdokument zu machen: Umsortieren in die Kategorie Mietvertrag ist gesperrt, und der
-- Pfad <ziel>/<ms>_<zufall>.pdf passt zu keiner Art.
--   1. dokumente.eingeordnet_als: Verweis vom ausgeblendeten Quelldokument auf das Vertragsdokument, das es ersetzt.
--   2. vertragsdokument_einordnen(): App und Claude kopieren die Datei vorher an den Ablageort der Art
--      (_shared/vertragsdokumentEinordnen.ts); die Funktion legt über vertragsdokument_ablegen ab (Regeln, Dublette,
--      Version, Merker, Protokoll — keine zweite Kopie) und blendet die Quelle in derselben Transaktion aus.
--   3. dokumente.kanal (app | claude): woher ein Dokument kam — gesetzt von vertragsdokument_ablegen, für Claudes
--      Uploads seit 27.11.2026 nachgetragen. dokumente_ki_recht: Claude blendet nur eigene Entwürfe, Anlagen und
--      Ergänzungen aus (kanal = claude); eine unterschriebene Fassung nie; Altbestand ohne Art (gilt als hinterlegter
--      Vertrag) nur beim Einordnen als unterschriebene Fassung und mit dem Recht unterschriebene_vertraege_ablegen.
--   4. dokumente_regeln: Meldungen zur unterschriebenen Fassung stimmen für App und Claude.
-- Wiederholbar: if not exists / create or replace.

-- ─── 1. Verweis auf das eingeordnete Dokument ───────────────────────────────

alter table public.dokumente add column if not exists eingeordnet_als uuid;
alter table public.dokumente drop constraint if exists dokumente_eingeordnet_als_fkey;
alter table public.dokumente add constraint dokumente_eingeordnet_als_fkey
  foreign key (eingeordnet_als) references public.dokumente(id) on delete set null;
create index if not exists dokumente_eingeordnet_als_idx on public.dokumente (eingeordnet_als) where eingeordnet_als is not null;

comment on column public.dokumente.eingeordnet_als is
  'Bei einem ausgeblendeten Dokument: das Vertragsdokument, als das es eingeordnet wurde (vertragsdokument_einordnen).';

-- ─── 1b. Woher ein Dokument kam ─────────────────────────────────────────────

-- Bis heute nur aus mcp_dokument_uploads bzw. activity_logs ablesbar. Claude darf seit dem 01.12.2026 eigene
-- Fehlablagen ausblenden — „eigene“ muss sich am Dokument feststellen lassen, auch für eingeordnete (die kommen nicht
-- über mcp_dokument_uploads). Leer = App oder Altbestand.
alter table public.dokumente add column if not exists kanal text;
alter table public.dokumente drop constraint if exists dokumente_kanal_check;
alter table public.dokumente add constraint dokumente_kanal_check check (kanal is null or kanal in ('app', 'claude'));
comment on column public.dokumente.kanal is
  'Woher das Dokument kam: app oder claude (MCP). Leer = App oder Altbestand vor dem 01.12.2026.';

-- Nachtrag: Uploads über Claude (eine Dublette zeigt auf ein fremdes Dokument und zählt nicht) und Ablagen über
-- vertragsdokument_ablegen laut Protokoll
update public.dokumente d set kanal = 'claude'
 where d.kanal is null
   and exists (select 1 from public.mcp_dokument_uploads u where u.dokument_id = d.id and not u.bereits_vorhanden);
update public.dokumente d set kanal = a.details ->> 'kanal'
  from public.activity_logs a
 where d.kanal is null
   and a.action = 'vertragsdokument_abgelegt'
   and a.entity_id = d.id::text
   and a.details ->> 'kanal' in ('app', 'claude')
   and not coalesce((a.details ->> 'bereits_vorhanden')::boolean, false);

-- vertragsdokument_ablegen wie in 20261130170000, nur mit kanal am neuen Dokument
create or replace function public.vertragsdokument_ablegen(
  p_dokumentart text,
  p_pfad text,
  p_titel text,
  p_dateityp text,
  p_groesse_bytes bigint,
  p_sha256 text default null,
  p_mietvertrag_id uuid default null,
  p_immobilie_id uuid default null,
  p_einheit_id uuid default null,
  p_mieter_id uuid default null,
  p_kanal text default 'app'
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_vorhanden public.dokumente%rowtype;
  v_dokument public.dokumente%rowtype;
  v_neu boolean := true;
  v_aufgehoben boolean := false;
  v_version integer;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Vertragsdokumente ablegen.';
  end if;
  if p_kanal is null or p_kanal not in ('app', 'claude') then
    raise exception 'Unbekannter Kanal „%“ (erlaubt: app, claude).', p_kanal;
  end if;
  if p_dokumentart is null or p_dokumentart not in ('entwurf', 'unterschrieben', 'anlage', 'ergaenzend') then
    raise exception 'Bitte die Art des Vertragsdokuments angeben: entwurf, unterschrieben, anlage oder ergaenzend.';
  end if;
  if p_sha256 is not null and p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Der Inhalts-Hash muss SHA-256 als Hex in Kleinbuchstaben sein (64 Zeichen).';
  end if;
  if coalesce(btrim(p_titel), '') = '' then
    raise exception 'Bitte einen Titel angeben.';
  end if;
  if p_groesse_bytes is null or p_groesse_bytes < 1 then
    raise exception 'Die Größe der Datei fehlt.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht(
       case when p_dokumentart = 'unterschrieben' then 'unterschriebene_vertraege_ablegen' else 'vertragsentwuerfe_ablegen' end) then
    raise exception '%', public.ki_recht_meldung(
      case when p_dokumentart = 'unterschrieben' then 'unterschriebene_vertraege_ablegen' else 'vertragsentwuerfe_ablegen' end);
  end if;

  -- Zuerst die Zuordnung: Sonst gäbe eine falsche Angabe über den Hash ein fremdes Dokument zurück
  perform public.dokument_zuordnung_pruefen('Mietvertrag', p_dokumentart, p_mietvertrag_id, p_immobilie_id, p_einheit_id, p_mieter_id, p_pfad);

  -- Zwei gleichzeitige Ablagen am selben Anker nacheinander: Dedupe, Versionsnummer und Merker bleiben eindeutig
  perform pg_advisory_xact_lock(hashtext('vertragsdokument:' || coalesce(p_mietvertrag_id, p_immobilie_id)::text));

  if p_sha256 is not null then
    select * into v_vorhanden
      from public.dokumente d
     where d.sha256 = p_sha256
       and d.dokumentart = p_dokumentart
       and not d.geloescht
       and d.mietvertrag_id is not distinct from p_mietvertrag_id
       and d.immobilie_id is not distinct from p_immobilie_id
     order by d.hochgeladen_am, d.id
     limit 1;
  end if;

  if v_vorhanden.id is not null then
    v_dokument := v_vorhanden;
    v_neu := false;
  else
    -- clock_timestamp: zwei Ablagen in einer Transaktion (unterschrift_nachreichen, Tests) bekommen eigene Zeitpunkte —
    -- daran hängt die Versionsnummer
    insert into public.dokumente (titel, pfad, kategorie, dokumentart, dateityp, groesse_bytes, sha256, mietvertrag_id,
                                  immobilie_id, einheit_id, mieter_id, erstellt_von, geloescht, hochgeladen_am, kanal)
    values (btrim(p_titel), p_pfad, 'Mietvertrag'::public.kategorie, p_dokumentart, p_dateityp, p_groesse_bytes, p_sha256,
            p_mietvertrag_id, p_immobilie_id, p_einheit_id, p_mieter_id, (select auth.uid())::text, false, clock_timestamp(),
            p_kanal)
    returning * into v_dokument;
  end if;

  if p_dokumentart = 'unterschrieben' then
    update public.mietvertrag set unterschrift_ausstehend = false where id = p_mietvertrag_id and unterschrift_ausstehend;
    v_aufgehoben := found;
  end if;

  select count(*) into v_version
    from public.dokumente d
   where d.dokumentart = p_dokumentart
     and not d.geloescht
     and d.mietvertrag_id is not distinct from p_mietvertrag_id
     and d.immobilie_id is not distinct from p_immobilie_id
     and (coalesce(d.hochgeladen_am, '-infinity'), d.id) <= (coalesce(v_dokument.hochgeladen_am, '-infinity'), v_dokument.id);

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values (
    (select auth.uid()), (select auth.jwt()) ->> 'email', 'vertragsdokument_abgelegt', 'dokument', v_dokument.id::text,
    jsonb_build_object(
      'kanal', p_kanal, 'dokumentart', p_dokumentart, 'dokument_id', v_dokument.id, 'mietvertrag_id', p_mietvertrag_id,
      'immobilie_id', p_immobilie_id, 'einheit_id', v_dokument.einheit_id, 'mieter_id', v_dokument.mieter_id,
      'version', v_version, 'bereits_vorhanden', not v_neu, 'merker_aufgehoben', v_aufgehoben
    )
  );

  return jsonb_build_object(
    'dokument_id', v_dokument.id,
    'neu', v_neu,
    'bereits_vorhanden', not v_neu,
    'dokumentart', p_dokumentart,
    'version', v_version,
    'merker_aufgehoben', v_aufgehoben,
    'pfad', v_dokument.pfad,
    'titel', v_dokument.titel,
    'mieter_id', v_dokument.mieter_id,
    'einheit_id', v_dokument.einheit_id,
    'hochgeladen_am', v_dokument.hochgeladen_am
  );
end;
$function$;


-- ─── 2. Meldungen der Regeln für App und Claude ─────────────────────────────

create or replace function public.dokumente_regeln()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    -- Eine unterschriebene Fassung wird nie überschrieben, verschoben oder umgewidmet; löschen (ausblenden) geht
    if old.dokumentart = 'unterschrieben' then
      if new.dokumentart is distinct from 'unterschrieben' or new.kategorie is distinct from old.kategorie then
        raise exception 'Eine unterschriebene Fassung bleibt eine unterschriebene Fassung in der Kategorie Mietvertrag. Ist es die falsche Datei: in der App im Reiter Dokumente ausblenden („Löschen“) und die richtige als weitere Fassung hochladen — über Claude lässt sich eine unterschriebene Fassung nicht ausblenden.';
      end if;
      if new.pfad is distinct from old.pfad
         or new.mietvertrag_id is distinct from old.mietvertrag_id
         or new.immobilie_id is distinct from old.immobilie_id
         or (old.sha256 is not null and new.sha256 is distinct from old.sha256) then
        raise exception 'Eine unterschriebene Fassung wird nie überschrieben oder verschoben. Eine neue Fassung bitte zusätzlich hochladen; die falsche blendet nur die App aus.';
      end if;
    end if;

    -- Nichts Maßgebliches geändert, oder nur eine Zuordnung entfernt (auch durch on delete set null beim Löschen
    -- eines Mieters oder einer Einheit): nicht neu prüfen, sonst sperrte ein Altdokument das Löschen
    if (new.kategorie, new.dokumentart, new.mietvertrag_id, new.immobilie_id, new.pfad)
         is not distinct from (old.kategorie, old.dokumentart, old.mietvertrag_id, old.immobilie_id, old.pfad)
       and (new.mieter_id is null or new.mieter_id is not distinct from old.mieter_id)
       and (new.einheit_id is null or new.einheit_id is not distinct from old.einheit_id) then
      return new;
    end if;

    -- Raus aus der Kategorie Mietvertrag: Die Art fällt weg (wie bisher zählt das Dokument dann nicht mehr als Fassung)
    if old.kategorie = 'Mietvertrag' and new.kategorie is distinct from 'Mietvertrag'
       and new.dokumentart is not distinct from old.dokumentart then
      new.dokumentart := null;
    end if;
  end if;

  -- Ohne Angabe die Art aus dem Pfad — so tragen auch Einträge der App vor dem 30.11.2026 (Generator, Nachreichen,
  -- Vermietung) ihre Art
  if new.kategorie = 'Mietvertrag' and new.dokumentart is null
     and (tg_op = 'INSERT' or old.kategorie is distinct from 'Mietvertrag' or new.pfad is distinct from old.pfad) then
    new.dokumentart := public.dokumentart_aus_pfad(new.pfad);
  end if;

  perform public.dokument_zuordnung_pruefen(
    new.kategorie::text, new.dokumentart, new.mietvertrag_id, new.immobilie_id, new.einheit_id, new.mieter_id, new.pfad
  );
  return new;
end;
$function$;


-- ─── 3. Rechte für Claude beim Ausblenden ───────────────────────────────────

-- Wie bisher je Art das Recht (dokumente_ablegen, vertragsentwuerfe_ablegen, unterschriebene_vertraege_ablegen). Neu
-- für Claude (Review 01.12.2026):
--  - Altbestand ohne Art in der Kategorie Mietvertrag gilt als hinterlegter Vertrag (fassungenStand) — jede Änderung
--    braucht unterschriebene_vertraege_ablegen.
--  - Ausblenden (geloescht false → true) in der Kategorie Mietvertrag: Entwürfe, Anlagen und Ergänzungen nur, wenn
--    Claude sie abgelegt hat (kanal = claude) — eigene Fehlablagen zurücknehmen —, eine unterschriebene Fassung nie.
--  - Beim Einordnen (eingeordnet_als neu gesetzt) muss der Verweis auf ein sichtbares Vertragsdokument desselben
--    Vertrags bzw. eines Vertrags im selben Objekt zeigen; Altbestand nur auf eine unterschriebene Fassung.
-- Der MCP-Server prüft dasselbe vorab (dokument_loeschen, dokument_als_vertragsdokument_einordnen).
create or replace function public.dokumente_ki_recht()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_art text;
  v_recht text;
  v_altbestand boolean;
  v_ziel public.dokumente%rowtype;
begin
  if not public.ki_zugriff() then
    return new;
  end if;
  v_altbestand := tg_op = 'UPDATE' and old.kategorie = 'Mietvertrag' and old.dokumentart is null;

  if tg_op = 'UPDATE' and new.eingeordnet_als is not null and new.eingeordnet_als is distinct from old.eingeordnet_als then
    select * into v_ziel from public.dokumente z where z.id = new.eingeordnet_als;
    if v_ziel.id is null or v_ziel.geloescht or v_ziel.dokumentart is null or v_ziel.kategorie is distinct from 'Mietvertrag'
       or not (v_ziel.mietvertrag_id = old.mietvertrag_id
               or (old.mietvertrag_id is null and exists (
                     select 1 from public.mietvertrag m join public.einheiten e on e.id = m.einheit_id
                      where m.id = v_ziel.mietvertrag_id and e.immobilie_id = old.immobilie_id))) then
      raise exception 'Eingeordnet wird nur als sichtbares Vertragsdokument desselben Vertrags.';
    end if;
    if v_altbestand and v_ziel.dokumentart is distinct from 'unterschrieben' then
      raise exception 'Ein Mietvertrags-Dokument ohne Art gilt als hinterlegter Vertrag und lässt sich nur als unterschriebene Fassung einordnen.';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.geloescht and not coalesce(old.geloescht, false) and old.kategorie = 'Mietvertrag' then
    if old.dokumentart = 'unterschrieben' then
      raise exception 'Eine unterschriebene Fassung blendet nur die App aus (Reiter Dokumente des Vertrags), nicht Claude.';
    end if;
    if v_altbestand and new.eingeordnet_als is null then
      raise exception 'Mietvertrags-Dokumente aus dem Altbestand blendet nur die App aus. Ist es die unterschriebene Fassung, sie mit dokument_als_vertragsdokument_einordnen als unterschrieben einordnen.';
    end if;
    if not v_altbestand and new.eingeordnet_als is null and old.kanal is distinct from 'claude' then
      raise exception 'Dieses Vertragsdokument wurde in der App abgelegt; ausblenden geht nur dort. Claude blendet nur eigene Fehlablagen aus.';
    end if;
  end if;

  v_art := coalesce(new.dokumentart, case when new.kategorie = 'Mietvertrag' then public.dokumentart_aus_pfad(new.pfad) end);
  v_recht := case
    when v_art = 'unterschrieben' or v_altbestand or (tg_op = 'UPDATE' and old.dokumentart = 'unterschrieben') then 'unterschriebene_vertraege_ablegen'
    when v_art is not null or (tg_op = 'UPDATE' and old.dokumentart is not null) then 'vertragsentwuerfe_ablegen'
    else 'dokumente_ablegen'
  end;
  if not public.hat_ki_recht(v_recht) then
    raise exception '%', public.ki_recht_meldung(v_recht);
  end if;
  return new;
end;
$function$;

-- ─── 4. Vorhandenes Dokument einordnen ──────────────────────────────────────

-- Die Datei liegt schon unter p_pfad (Kopie der Quelle am Ablageort der Art). Quelle: ein sichtbares Dokument am
-- selben Vertrag oder am Objekt seiner Einheit, nie eine unterschriebene Fassung. Rechte aus Claude: die der Ziel-Art
-- (in vertragsdokument_ablegen) plus dokumente_ablegen. Ein zweiter Aufruf auf eine schon eingeordnete Quelle ändert
-- nichts und nennt das Vertragsdokument (bereits_eingeordnet). Meldungen sind für den Nutzer bestimmt (P0001).
create or replace function public.vertragsdokument_einordnen(
  p_quelle_id uuid,
  p_dokumentart text,
  p_pfad text,
  p_titel text,
  p_dateityp text,
  p_groesse_bytes bigint,
  p_sha256 text,
  p_mietvertrag_id uuid,
  p_einheit_id uuid default null,
  p_mieter_id uuid default null,
  p_kanal text default 'app'
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_quelle public.dokumente%rowtype;
  v_objekt uuid;
  v_ergebnis jsonb;
  v_neu uuid;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Dokumente einordnen.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht('dokumente_ablegen') then
    raise exception '%', public.ki_recht_meldung('dokumente_ablegen');
  end if;

  select * into v_quelle from public.dokumente d where d.id = p_quelle_id for update;
  if not found then
    raise exception 'Dieses Dokument gibt es nicht oder dieses Konto sieht es nicht.';
  end if;
  if v_quelle.geloescht then
    if v_quelle.eingeordnet_als is not null then
      return jsonb_build_object('bereits_eingeordnet', true, 'neu', false, 'dokument_id', v_quelle.eingeordnet_als,
                                'quelle_id', v_quelle.id, 'quelle_ausgeblendet', true);
    end if;
    raise exception 'Das Dokument ist ausgeblendet (gelöscht) und lässt sich nicht mehr einordnen.';
  end if;
  if v_quelle.dokumentart = 'unterschrieben' then
    raise exception 'Das ist schon eine unterschriebene Fassung des Vertrags; sie bleibt, wie sie ist.';
  end if;
  if v_quelle.pfad is null then
    raise exception 'Zu diesem Dokument gibt es keine Datei.';
  end if;
  -- Altbestand ohne Art gilt als hinterlegter Vertrag: eine eingescannte Altfassung ist der Vertrag selbst (Review
  -- 01.12.2026). Eine Anlage oder ein Nachtrag im Altbestand wird in der App erst umsortiert, dann eingeordnet.
  if v_quelle.kategorie = 'Mietvertrag' and v_quelle.dokumentart is null then
    if p_dokumentart is distinct from 'unterschrieben' then
      raise exception 'Ein Mietvertrags-Dokument ohne Art (eingescannte Altfassung) gilt als hinterlegter Vertrag und lässt sich nur als unterschriebene Fassung einordnen. Ist es etwas anderes (Anlage, Nachtrag), in der App erst in eine andere Kategorie verschieben.';
    end if;
    if public.ki_zugriff() and not public.hat_ki_recht('unterschriebene_vertraege_ablegen') then
      raise exception '%', public.ki_recht_meldung('unterschriebene_vertraege_ablegen');
    end if;
  end if;
  if p_pfad is not distinct from v_quelle.pfad then
    raise exception 'Die Datei muss vorher an den Ablageort des Vertrags kopiert werden.';
  end if;
  if v_quelle.mietvertrag_id is not null then
    if v_quelle.mietvertrag_id is distinct from p_mietvertrag_id then
      raise exception 'Das Dokument hängt an einem anderen Mietvertrag. Eingeordnet wird nur am eigenen Vertrag oder vom Objekt des Vertrags aus.';
    end if;
    if v_quelle.dokumentart is not distinct from p_dokumentart then
      raise exception 'Das Dokument ist an diesem Vertrag schon als % abgelegt.', p_dokumentart;
    end if;
  else
    select e.immobilie_id into v_objekt
      from public.mietvertrag m join public.einheiten e on e.id = m.einheit_id
     where m.id = p_mietvertrag_id;
    if v_objekt is null or v_objekt is distinct from v_quelle.immobilie_id then
      raise exception 'Das Dokument hängt an einem anderen Objekt als die Einheit dieses Vertrags.';
    end if;
  end if;

  -- Dieselbe Ablage wie für eine neue Datei: Art, Zuordnung, Ablageort, Dublette, Version, Merker, Protokoll
  v_ergebnis := public.vertragsdokument_ablegen(p_dokumentart, p_pfad, p_titel, p_dateityp, p_groesse_bytes, p_sha256,
                                                p_mietvertrag_id, null, p_einheit_id, p_mieter_id, p_kanal);
  v_neu := (v_ergebnis ->> 'dokument_id')::uuid;
  if v_neu = v_quelle.id then
    raise exception 'Das Dokument ist an diesem Vertrag schon als % abgelegt.', p_dokumentart;
  end if;

  -- Die Quelle ausblenden und auf das Vertragsdokument verweisen; eine gemerkte PDF-Anlage des Generators zeigt weiter
  -- auf die Datei (sonst fiele sie beim nächsten Erstellen still aus der Auswahl)
  update public.dokumente set geloescht = true, eingeordnet_als = v_neu where id = v_quelle.id;
  -- Reihenfolge bleibt, eine doppelte ID nicht (bei einer Dublette kann das neue Dokument schon gewählt sein)
  if p_dokumentart = 'anlage' then
    update public.mietvertrag m
       set pdf_anlagen = (
         select coalesce(array_agg(t.x order by t.erste), '{}')
           from (select u.x, min(u.ord) as erste
                   from unnest(array_replace(m.pdf_anlagen, v_quelle.id, v_neu)) with ordinality as u(x, ord)
                  group by u.x) t)
     where m.id = p_mietvertrag_id and v_quelle.id = any(m.pdf_anlagen);
  end if;

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values (
    (select auth.uid()), (select auth.jwt()) ->> 'email', 'vertragsdokument_eingeordnet', 'dokument', v_neu::text,
    jsonb_build_object('kanal', p_kanal, 'dokumentart', p_dokumentart, 'quelle_id', v_quelle.id,
                       'quelle_kategorie', v_quelle.kategorie, 'dokument_id', v_neu, 'mietvertrag_id', p_mietvertrag_id,
                       'bereits_vorhanden', coalesce((v_ergebnis ->> 'bereits_vorhanden')::boolean, false))
  );

  return v_ergebnis || jsonb_build_object('quelle_id', v_quelle.id, 'quelle_ausgeblendet', true, 'bereits_eingeordnet', false);
end;
$function$;

revoke all on function public.vertragsdokument_einordnen(uuid, text, text, text, text, bigint, text, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.vertragsdokument_einordnen(uuid, text, text, text, text, bigint, text, uuid, uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
