-- Abnahmeprüfung 30.11.2026 (.tmp/abnahmepruefung-2026-11-30.md), Befunde 4.2, 4.4, 4.5 und 5.7.
--
-- 4.2 Das Hausmeister-Konto gehört einer externen Firma. Bis heute las es per REST Geburtsdatum, Ausweisnummer
--     und Bankverbindung aller Mieter, änderte an Einheiten und Objekten jede Spalte (Kappungsgrenze, Vermieter,
--     Fläche, Versorger-Mail) und löschte Ablesungen — ohne Spur in activity_logs. Seine Oberfläche
--     (HausmeisterDashboard.tsx, lib/zaehlerAblesung.ts) und seine vier MCP-Werkzeuge (zaehler_auflisten,
--     zaehlerstaende_anzeigen, zaehlerstand_erfassen, zaehlernummer_aendern) brauchen nur:
--       - Objekte und Einheiten lesen (bleibt),
--       - Zählernummern und Zählerstände an Einheiten und Hausanschlüssen schreiben,
--       - Ablesungen einfügen und das Datum der eigenen Ablesung korrigieren (ablesungSpeichern, datum_korrigieren),
--       - je Einheit einen Kurznamen des Mieters („Vorname N.“) — dafür mieter_kurz_je_einheit().
--     Alles andere ist ab hier Admins vorbehalten.
-- 4.4 Das Änderungsprotokoll (activity_logs) lasen nur das Entwicklerkonto; jetzt jeder Admin.
-- 4.5 send-passwort-reset sucht die Adresse per eq statt ilike; die Spalte ist dafür normalisiert (live geprüft:
--     alle 5 Adressen klein und ohne Leerzeichen) und bleibt es per CHECK.
-- 5.7 pgjwt ist installiert, aber unbenutzt (pg_depend und Funktionsquelltexte am 30.11.2026 geprüft) und blockiert
--     ein späteres Upgrade auf Postgres 17.
--
-- Wiederholbar: Jede neue Policy, jeder Trigger und der CHECK werden vorher per „if exists“ entfernt, Funktionen per
-- „create or replace“ angelegt (Review 30.11.2026: der zweite Lauf brach an „policy … already exists“ ab).
--
-- Wirkung auf das alte Frontend (bis zum Publish): Die Hausmeister-Ansicht zeigt statt des Mieternamens „-“
-- (ihre Abfrage auf mietvertrag liefert jetzt leer, ohne Fehler). Für Admins ändert sich nichts.

-- ---------------------------------------------------------------------------------------------------------------
-- 4.2 (a) Mieter, Verträge und Vertragsparteien nur für Admins lesbar
-- ---------------------------------------------------------------------------------------------------------------
drop policy if exists "Authenticated users can read mieter data" on public.mieter;
drop policy if exists "Nur Admin liest Mieter" on public.mieter;
create policy "Nur Admin liest Mieter" on public.mieter
  for select to authenticated
  using (public.is_admin((select auth.uid())));

drop policy if exists "Authenticated users can read mietvertrag data" on public.mietvertrag;
drop policy if exists "Nur Admin liest Mietvertraege" on public.mietvertrag;
create policy "Nur Admin liest Mietvertraege" on public.mietvertrag
  for select to authenticated
  using (public.is_admin((select auth.uid())));

drop policy if exists "Authenticated users can read mietvertrag_mieter data" on public.mietvertrag_mieter;
drop policy if exists "Nur Admin liest Vertragsparteien" on public.mietvertrag_mieter;
create policy "Nur Admin liest Vertragsparteien" on public.mietvertrag_mieter
  for select to authenticated
  using (public.is_admin((select auth.uid())));

-- Kurzname des Mieters je Einheit für die Zählerliste des Hausmeisters: nur laufende Verträge (status aktiv, wie
-- bisher HausmeisterDashboard.tsx), nur „Vorname N.“ bzw. der Firmenname — keine weiteren Spalten.
create or replace function public.mieter_kurz_je_einheit(p_einheit_ids uuid[])
returns table (einheit_id uuid, mieter_kurz text)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct on (v.einheit_id)
         v.einheit_id,
         case
           when m.ist_unternehmen and nullif(btrim(m.firmenname), '') is not null then btrim(m.firmenname)
           else nullif(btrim(concat_ws(' ', nullif(btrim(m.vorname), ''), left(nullif(btrim(m.nachname), ''), 1) || '.')), '')
         end
  from public.mietvertrag v
  join public.mietvertrag_mieter vm on vm.mietvertrag_id = v.id
  join public.mieter m on m.id = vm.mieter_id
  where (public.is_admin((select auth.uid())) or public.is_hausmeister((select auth.uid())))
    and v.status = 'aktiv'
    and v.einheit_id = any (p_einheit_ids)
  order by v.einheit_id, v.start_datum desc nulls last, v.id, vm.position nulls last, vm.mieter_id
$function$;

comment on function public.mieter_kurz_je_einheit(uuid[]) is
  'Abnahmeprüfung 30.11.2026 (4.2): Kurzname des Mieters je Einheit für die Hausmeister-Ansicht, ohne Lesezugriff auf mieter/mietvertrag.';

revoke all on function public.mieter_kurz_je_einheit(uuid[]) from public, anon;
grant execute on function public.mieter_kurz_je_einheit(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 4.2 (b)+(c) Ohne Admin-Rolle nur freigegebene Spalten ändern
-- ---------------------------------------------------------------------------------------------------------------
-- Gilt für jedes angemeldete Konto ohne Admin-Rolle (heute: der Hausmeister; die UPDATE-Policies lassen sonst
-- niemanden zu). Ohne angemeldeten Nutzer (Cron als postgres, Edge Functions mit Service-Role) greift sie nicht.
-- Das Nachziehen des aktuellen Stands aus der Historie (zaehlerstand_aktuell_nachziehen, läuft mit den Rechten
-- des Aufrufers) schreibt nur Stand- und Datumsspalten und bleibt damit erlaubt.
create or replace function public.nur_freigegebene_spalten_aendern()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_erlaubt text[];
  v_gesperrt text;
begin
  if (select auth.uid()) is null or public.is_admin((select auth.uid())) then
    return new;
  end if;

  v_erlaubt := case tg_table_name
    when 'einheiten' then array[
      'kaltwasser_zaehler', 'kaltwasser_stand_aktuell', 'kaltwasser_stand_datum',
      'warmwasser_zaehler', 'warmwasser_stand_aktuell', 'warmwasser_stand_datum',
      'strom_zaehler', 'strom_stand_aktuell', 'strom_stand_datum',
      'gas_zaehler', 'gas_stand_aktuell', 'gas_stand_datum',
      'aktualisiert_am']
    when 'immobilien' then array[
      'allgemein_wasser_zaehler', 'allgemein_wasser_stand', 'allgemein_wasser_datum',
      'allgemein_strom_zaehler', 'allgemein_strom_stand', 'allgemein_strom_datum',
      'allgemein_gas_zaehler', 'allgemein_gas_stand', 'allgemein_gas_datum',
      'allgemein_wasser_zaehler_2', 'allgemein_wasser_stand_2', 'allgemein_wasser_datum_2',
      'allgemein_strom_zaehler_2', 'allgemein_strom_stand_2', 'allgemein_strom_datum_2',
      'allgemein_gas_zaehler_2', 'allgemein_gas_stand_2', 'allgemein_gas_datum_2',
      'aktualisiert_am']
    -- Die Hausmeister-Ansicht korrigiert nur das Datum einer Ablesung (lib/zaehlerAblesung.ts, datum_korrigieren)
    when 'zaehlerstand_historie' then array['datum']
    else array[]::text[]
  end;

  select string_agg(n.key, ', ' order by n.key)
    into v_gesperrt
  from jsonb_each(to_jsonb(new)) n
  where n.key <> all (v_erlaubt)
    and n.value is distinct from (to_jsonb(old) -> n.key);

  if v_gesperrt is not null then
    raise exception '%', case tg_table_name
      when 'einheiten' then 'Ohne Admin-Rolle lassen sich an einer Einheit nur Zählernummern und Zählerstände ändern (gesperrt: ' || v_gesperrt || ').'
      when 'immobilien' then 'Ohne Admin-Rolle lassen sich an einem Objekt nur die Hausanschlusszähler ändern (gesperrt: ' || v_gesperrt || ').'
      when 'zaehlerstand_historie' then 'Ohne Admin-Rolle lässt sich an einer Ablesung nur das Datum korrigieren (gesperrt: ' || v_gesperrt || ').'
      else 'Ohne Admin-Rolle lässt sich hier nichts ändern (gesperrt: ' || v_gesperrt || ').'
    end;
  end if;
  return new;
end;
$function$;

comment on function public.nur_freigegebene_spalten_aendern() is
  'Abnahmeprüfung 30.11.2026 (4.2): Konten ohne Admin-Rolle ändern an Einheiten/Objekten nur Zählerspalten, an Ablesungen nur das Datum.';

drop trigger if exists einheiten_nur_freigegebene_spalten on public.einheiten;
create trigger einheiten_nur_freigegebene_spalten
  before update on public.einheiten
  for each row execute function public.nur_freigegebene_spalten_aendern();

drop trigger if exists immobilien_nur_freigegebene_spalten on public.immobilien;
create trigger immobilien_nur_freigegebene_spalten
  before update on public.immobilien
  for each row execute function public.nur_freigegebene_spalten_aendern();

drop trigger if exists zaehlerstand_historie_nur_freigegebene_spalten on public.zaehlerstand_historie;
create trigger zaehlerstand_historie_nur_freigegebene_spalten
  before update on public.zaehlerstand_historie
  for each row execute function public.nur_freigegebene_spalten_aendern();

-- Urheber jeder Ablesung: Die App schrieb erstellt_von bisher nicht mit (lib/zaehlerAblesung.ts). Ohne Admin-Rolle
-- immer das eigene Konto, damit die Policy unten „eigene Ablesung“ verlässlich erkennt; Admins dürfen ihn setzen.
create or replace function public.zaehlerstand_historie_urheber_setzen()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if (select auth.uid()) is not null
     and (new.erstellt_von is null or not public.is_admin((select auth.uid()))) then
    new.erstellt_von := (select auth.uid());
  end if;
  return new;
end;
$function$;

drop trigger if exists zaehlerstand_historie_urheber on public.zaehlerstand_historie;
create trigger zaehlerstand_historie_urheber
  before insert on public.zaehlerstand_historie
  for each row execute function public.zaehlerstand_historie_urheber_setzen();

-- Ablesungen: einfügen Admin oder Hausmeister; ändern Admin, der Hausmeister nur das Datum seiner eigenen;
-- löschen nur Admin. Lesen bleibt unverändert („Authenticated can read zaehlerstand_historie“).
drop policy if exists "Admin or Hausmeister can access zaehlerstand_historie" on public.zaehlerstand_historie;

drop policy if exists "Admin oder Hausmeister erfassen Ablesungen" on public.zaehlerstand_historie;
create policy "Admin oder Hausmeister erfassen Ablesungen" on public.zaehlerstand_historie
  for insert to authenticated
  with check (public.is_admin((select auth.uid())) or public.is_hausmeister((select auth.uid())));

drop policy if exists "Admin aendert Ablesungen" on public.zaehlerstand_historie;
create policy "Admin aendert Ablesungen" on public.zaehlerstand_historie
  for update to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

drop policy if exists "Hausmeister korrigiert eigene Ablesungen" on public.zaehlerstand_historie;
create policy "Hausmeister korrigiert eigene Ablesungen" on public.zaehlerstand_historie
  for update to authenticated
  using (public.is_hausmeister((select auth.uid())) and erstellt_von = (select auth.uid()))
  with check (public.is_hausmeister((select auth.uid())) and erstellt_von = (select auth.uid()));

drop policy if exists "Admin loescht Ablesungen" on public.zaehlerstand_historie;
create policy "Admin loescht Ablesungen" on public.zaehlerstand_historie
  for delete to authenticated
  using (public.is_admin((select auth.uid())));

-- ---------------------------------------------------------------------------------------------------------------
-- 4.2 (d) Reste ohne Nutzer in der App: lesen und einfügen nur Admin
-- ---------------------------------------------------------------------------------------------------------------
-- whatsapp_nachrichten: WhatsappNachrichten.tsx ist nicht eingebunden (erreichbarkeit.test.ts), keine Function
-- schreibt sie; die RPCs loesche_mieter_ohne_vertrag/vermietung_zuruecknehmen prüfen sie nur und laufen für Admins.
drop policy if exists "Authenticated users can view WhatsApp messages" on public.whatsapp_nachrichten;
drop policy if exists "Authenticated users can insert WhatsApp messages" on public.whatsapp_nachrichten;
drop policy if exists "Nur Admin liest WhatsApp-Nachrichten" on public.whatsapp_nachrichten;
create policy "Nur Admin liest WhatsApp-Nachrichten" on public.whatsapp_nachrichten
  for select to authenticated
  using (public.is_admin((select auth.uid())));
drop policy if exists "Nur Admin legt WhatsApp-Nachrichten an" on public.whatsapp_nachrichten;
create policy "Nur Admin legt WhatsApp-Nachrichten an" on public.whatsapp_nachrichten
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

-- n8n_chat_histories: Rest des am 28.10.2026 entfernten Telegram-Assistenten, kein Code schreibt hinein
drop policy if exists "Enable insert for authenticated users only" on public.n8n_chat_histories;
drop policy if exists "Nur Admin schreibt den n8n-Chatverlauf" on public.n8n_chat_histories;
create policy "Nur Admin schreibt den n8n-Chatverlauf" on public.n8n_chat_histories
  for insert to authenticated
  with check (public.is_admin((select auth.uid())));

-- system_logs: schreiben nur Service-Role-Functions (send-mahnung, send-kuendigungsbestaetigung) und
-- SECURITY-DEFINER-Funktionen; die App liest sie nicht
drop policy if exists "Allow read access to system logs" on public.system_logs;
drop policy if exists "Nur Admin liest das Systemprotokoll" on public.system_logs;
create policy "Nur Admin liest das Systemprotokoll" on public.system_logs
  for select to authenticated
  using (public.is_admin((select auth.uid())));

-- ---------------------------------------------------------------------------------------------------------------
-- 4.4 Änderungsprotokoll für alle Admins (vorher nur auth.email() = Entwicklerkonto)
-- ---------------------------------------------------------------------------------------------------------------
drop policy if exists dev_read_activity_logs on public.activity_logs;
drop policy if exists "Admins lesen das Aenderungsprotokoll" on public.activity_logs;
create policy "Admins lesen das Aenderungsprotokoll" on public.activity_logs
  for select to authenticated
  using (public.is_admin((select auth.uid())));

-- ---------------------------------------------------------------------------------------------------------------
-- 4.5 Adressen im Benutzerverzeichnis bleiben normalisiert (send-passwort-reset vergleicht per eq)
-- ---------------------------------------------------------------------------------------------------------------
alter table public.app_benutzer drop constraint if exists app_benutzer_email_normalisiert;
alter table public.app_benutzer
  add constraint app_benutzer_email_normalisiert check (email = lower(btrim(email)));

-- ---------------------------------------------------------------------------------------------------------------
-- 5.7 pgjwt entfernen (ohne cascade: hinge doch etwas daran, bricht die Migration ab, statt es mitzulöschen)
-- ---------------------------------------------------------------------------------------------------------------
drop extension if exists pgjwt;
