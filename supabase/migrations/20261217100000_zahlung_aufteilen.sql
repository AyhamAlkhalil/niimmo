-- 17.12.2026: Zahlung aufteilen — eine Transaktion für App und Claude.
--
-- Kunde: Eine Bankzahlung betrifft oft mehrere Rechnungspositionen, Kostenarten und Objekte. Bisher ging das nur über
-- Umwege: PaymentSplitModal teilte nur innerhalb eines Vertrags (im Browser: einfügen, dann löschen, mit Rücknahme),
-- und Kostenarten ließen sich erst zuordnen, nachdem die Zahlung einem Objekt zugeordnet war (Schritt 1 der
-- Betriebskostenabrechnung). Claude konnte gar nicht aufteilen.
--
-- Modell (Fachlogik in supabase/functions/_shared/zahlungAufteilen.ts):
--   * Eine Aufteilung ersetzt den Bankumsatz durch Teilzahlungen (zahlungen.aufteilung_id). Die Summe stimmt auf den
--     Cent. Jede Teilzahlung ist eine gewöhnliche Zahlung — Vertrag ODER Objekt ODER ohne Bezug (CLAUDE.md Regel 5),
--     Kategorie, Monat — mit optionalem Beleg (beleg_dokument_id), Notiz und Kostenpositionen. Leser (Mietkonto,
--     Auswertungen, Abrechnung) sehen nur die Teile, nie Umsatz und Teile zugleich: keine doppelten Umsätze.
--   * Der Bankumsatz bleibt in zahlungen_aufteilungen.original (die ganze Zeile, mit ursprünglicher ID) stehen und
--     kommt beim Aufheben unverändert zurück. Die Fingerabdruck-Spalten (Buchungstag, Betrag, IBAN, Verwendungszweck,
--     Empfänger) nutzt process-payments weiter für die Duplikatprüfung (Migration 20261130130100).
--   * Mit nur einem Teil wird nicht aufgeteilt, sondern die Zahlung in einem Schritt zugeordnet (Objekt, Kategorie,
--     Kostenarten) — ohne vorherige Objektzuordnung.
--   * Kostenpositionen eines Teils sind dieselben wie in Schritt 1 (kostenpositionen, Vorzeichen wie im Bestand). Eine
--     unveränderte Position behält ihre ID und damit ihre Anteile einer erstellten Abrechnung (kostenposition_anteile);
--     eine geänderte oder entfallende in einem Jahr, dessen Abrechnung schon erstellt, versandt oder mitgeteilt ist,
--     verlangt eine ausdrückliche Bestätigung (die Abrechnung selbst wird nicht neu gerechnet).
--
-- Schreibwege: nur zahlung_aufteilung_speichern und zahlung_aufteilung_aufheben (eine Transaktion, SECURITY INVOKER —
-- RLS gilt wie in der App, dazu is_admin). Ein Trigger sperrt jedes andere Anlegen, Löschen oder Umbuchen von
-- Teilzahlungen und Aufteilungen; die Funktionen öffnen ihn transaktionslokal (niimmo.zahlung_aufteilung). Die
-- Umbuchungssperre (zahlung_umbuchung_pruefen) gilt innerhalb der Funktionen nicht, weil sie Zahlung und Positionen
-- in einem Zug konsistent schreiben. Jede Änderung steht mit Vorher/Nachher und Kanal (app/claude) in activity_logs.
--
-- Claude: eigenes Recht zahlungen_aufteilen (ki_rechte, sechstes Recht); die Funktionen setzen es für Tokens mit Claim
-- client_id selbst durch. Heutige Admins mit Claude-Rechten bekommen es dazu, neue mit der Rolle.
--
-- Teilzahlungen sind Kopien der ganzen Bankzeile (auch csv_upload_id, auftragskonto, wertstellungsdatum), nur ohne
-- import_schluessel (eindeutig, bleibt im Original und kommt mit ihm zurück).
--
-- Bestand: 13 Aufteilungen mit 26 Teilzahlungen (live 17.12.2026, alle Summen stimmen, keine Kostenpositionen). Sie
-- bekommen aufteilung_id, das Original aus der SPLIT_GROUP-Markierung und einen sauberen Verwendungszweck; der eigene
-- Text des Teils steht danach in notiz. Die Migration ist wiederholbar.

-- ---------------------------------------------------------------------------------------------------------------
-- 1) Spalten
-- ---------------------------------------------------------------------------------------------------------------

alter table public.zahlungen_aufteilungen add column if not exists original_zahlung_id uuid;
alter table public.zahlungen_aufteilungen add column if not exists original jsonb not null default '{}'::jsonb;
alter table public.zahlungen_aufteilungen add column if not exists version integer not null default 1;
alter table public.zahlungen_aufteilungen add column if not exists kanal text not null default 'app';
alter table public.zahlungen_aufteilungen add column if not exists geaendert_von uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'zahlungen_aufteilungen_kanal_check') then
    alter table public.zahlungen_aufteilungen
      add constraint zahlungen_aufteilungen_kanal_check check (kanal in ('app', 'claude', 'altbestand'));
  end if;
end $$;

create unique index if not exists zahlungen_aufteilungen_original_zahlung
  on public.zahlungen_aufteilungen (original_zahlung_id) where original_zahlung_id is not null;

comment on column public.zahlungen_aufteilungen.original is
  'Die ganze Zeile des Bankumsatzes vor der Aufteilung (to_jsonb), seit 17.12.2026; Altbestand aus der SPLIT_GROUP-Markierung.';
comment on column public.zahlungen_aufteilungen.original_zahlung_id is
  'ID des Bankumsatzes; beim Aufheben kommt er unter dieser ID zurück.';

alter table public.zahlungen add column if not exists aufteilung_id uuid;
alter table public.zahlungen add column if not exists notiz text;
alter table public.zahlungen add column if not exists beleg_dokument_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'zahlungen_aufteilung_id_fkey') then
    alter table public.zahlungen add constraint zahlungen_aufteilung_id_fkey
      foreign key (aufteilung_id) references public.zahlungen_aufteilungen (id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'zahlungen_beleg_dokument_id_fkey') then
    alter table public.zahlungen add constraint zahlungen_beleg_dokument_id_fkey
      foreign key (beleg_dokument_id) references public.dokumente (id) on delete set null;
  end if;
end $$;

create index if not exists zahlungen_aufteilung_id on public.zahlungen (aufteilung_id) where aufteilung_id is not null;

comment on column public.zahlungen.aufteilung_id is
  'Teilzahlung dieser Aufteilung (17.12.2026). Anlegen, Löschen, Betrag nur über zahlung_aufteilung_speichern/_aufheben.';
comment on column public.zahlungen.notiz is 'Eigene Bezeichnung der Teilzahlung oder Zuordnung, z. B. „Wasser Objekt A“.';
comment on column public.zahlungen.beleg_dokument_id is 'Beleg (Rechnung, Zahlungsavis) aus dokumente.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2) Schutz: Teilzahlungen und Aufteilungen ändern nur die Funktionen
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.zahlung_aufteilung_laeuft()
returns boolean
language sql
stable
set search_path = ''
as $function$
  select coalesce(current_setting('niimmo.zahlung_aufteilung', true), '') = 'an'
$function$;

create or replace function public.zahlung_aufteilung_schuetzen()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if public.zahlung_aufteilung_laeuft() then
    return coalesce(new, old);
  end if;
  -- Der Text beginnt mit „Die Zahlung ist“: die Oberfläche erkennt daran die fachliche Ablehnung (umbuchungSperrMeldung)
  if tg_op = 'INSERT' then
    if new.aufteilung_id is not null then
      raise exception using errcode = 'P0001',
        message = 'Die Zahlung ist als Teilzahlung markiert. Teilzahlungen entstehen nur über „Zahlung aufteilen“.';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.aufteilung_id is not null then
      raise exception using errcode = 'P0001',
        message = 'Die Zahlung ist Teil einer Aufteilung. Sie lässt sich nur über „Aufteilung bearbeiten“ oder „Aufteilung aufheben“ entfernen.';
    end if;
    return old;
  end if;
  if new.aufteilung_id is distinct from old.aufteilung_id
     or (old.aufteilung_id is not null and new.betrag is distinct from old.betrag) then
    raise exception using errcode = 'P0001',
      message = 'Die Zahlung ist Teil einer Aufteilung. Betrag und Zugehörigkeit ändern sich nur über „Aufteilung bearbeiten“ — sonst stimmt die Summe nicht mehr mit dem Bankumsatz.';
  end if;
  return new;
end;
$function$;

drop trigger if exists zahlung_aufteilung_schuetzen on public.zahlungen;
create trigger zahlung_aufteilung_schuetzen
  before insert or delete or update of aufteilung_id, betrag on public.zahlungen
  for each row execute function public.zahlung_aufteilung_schuetzen();

create or replace function public.zahlungen_aufteilungen_schuetzen()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if public.zahlung_aufteilung_laeuft() then
    return coalesce(new, old);
  end if;
  raise exception using errcode = 'P0001',
    message = 'Die Zahlung ist aufgeteilt. Aufteilungen ändern sich nur über „Zahlung aufteilen“ bzw. „Aufteilung aufheben“.';
end;
$function$;

drop trigger if exists zahlungen_aufteilungen_schuetzen on public.zahlungen_aufteilungen;
create trigger zahlungen_aufteilungen_schuetzen
  before insert or update or delete on public.zahlungen_aufteilungen
  for each row execute function public.zahlungen_aufteilungen_schuetzen();

revoke execute on function public.zahlung_aufteilung_schuetzen() from public, anon, authenticated;
revoke execute on function public.zahlungen_aufteilungen_schuetzen() from public, anon, authenticated;

-- Umbuchungssperre (20261028120100, live-Definition übernommen): innerhalb der Aufteilungsfunktionen nicht, weil sie
-- Zahlung und Kostenpositionen in einem Zug konsistent schreiben und das selbst prüfen.
create or replace function public.zahlung_umbuchung_pruefen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_anzahl integer;
  v_anderes_objekt boolean;
  v_zuordnung text;
  v_abhilfe constant text :=
    'Bitte die Zuordnung zuerst im Objekt unter Nebenkosten, Schritt 1, entfernen — sonst würde der Betrag doppelt umgelegt.';
begin
  if public.zahlung_aufteilung_laeuft() then
    return coalesce(new, old);
  end if;

  -- Löschen: NEW ist hier NULL, die Vergleiche unten dürfen nicht laufen
  if tg_op = 'DELETE' then
    select count(*) into v_anzahl
      from public.kostenpositionen kp
     where kp.zahlung_id = old.id;
    if v_anzahl > 0 then
      raise exception using
        errcode = 'P0001',
        message = format(
          'Die Zahlung ist in der Betriebskostenabrechnung %s zugeordnet.',
          case when v_anzahl = 1 then 'einer Kostenposition' else v_anzahl::text || ' Kostenpositionen' end
        ) || ' Sie lässt sich deshalb weder löschen noch aufteilen. ' || v_abhilfe;
    end if;
    return old;
  end if;

  if new.immobilie_id is not distinct from old.immobilie_id
     and new.kategorie is not distinct from old.kategorie
     and new.betrag is not distinct from old.betrag then
    return new;
  end if;

  select count(*), coalesce(bool_or(kp.immobilie_id is distinct from new.immobilie_id), false)
    into v_anzahl, v_anderes_objekt
    from public.kostenpositionen kp
   where kp.zahlung_id = new.id;

  if v_anzahl = 0 then
    return new;
  end if;

  v_zuordnung := format(
    'Die Zahlung ist in der Betriebskostenabrechnung %s zugeordnet.',
    case when v_anzahl = 1 then 'einer Kostenposition' else v_anzahl::text || ' Kostenpositionen' end
  );

  if new.immobilie_id is distinct from old.immobilie_id and v_anderes_objekt then
    raise exception using
      errcode = 'P0001',
      message = v_zuordnung || ' Der Objektbezug lässt sich deshalb nicht ändern. ' || v_abhilfe;
  end if;

  if new.betrag is distinct from old.betrag then
    raise exception using
      errcode = 'P0001',
      message = v_zuordnung || ' Der Betrag lässt sich deshalb nicht ändern. ' || v_abhilfe;
  end if;

  if new.kategorie is distinct from old.kategorie
     and (new.kategorie is null
          or new.kategorie::text not in ('Nebenkosten', 'Nichtmiete')
          or (new.betrag > 0 and new.kategorie::text <> 'Nebenkosten')) then
    raise exception using
      errcode = 'P0001',
      message = v_zuordnung
        || format(' Die Kategorie „%s“ ist deshalb nicht möglich.', coalesce(new.kategorie::text, 'ohne'))
        || case when new.betrag > 0 then ' Eine Gutschrift bleibt unter Nebenkosten.' else '' end
        || ' ' || v_abhilfe;
  end if;

  return new;
end;
$$;

revoke execute on function public.zahlung_umbuchung_pruefen() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 3) Hilfsfunktionen
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.zahlung_aufteilung_ist_uuid(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(p_text, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$function$;

-- Kalendertag aus Text, null wenn keiner (2025-13-45 bricht sonst die ganze Prüfung mit einem Cast-Fehler ab)
create or replace function public.zahlung_aufteilung_datum(p_text text)
returns date
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if coalesce(p_text, '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  return p_text::date;
exception when others then
  return null;
end;
$function$;

-- Verrechnungsmonat wie der Trigger set_zugeordneter_monat (ab dem 28. der Folgemonat). calculate_zugeordneter_monat
-- ist für authenticated gesperrt; diese Hülle gibt nur das Ergebnis heraus.
create or replace function public.zahlung_aufteilung_monat(p_datum date)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select public.calculate_zugeordneter_monat(p_datum)
$function$;

-- Kostenpositionen eines Teils, immer als Liste (null, fehlend oder ein anderer Typ → leer; die Prüfung meldet den Typ)
create or replace function public.zahlung_aufteilung_kp(p_teil jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case when jsonb_typeof(p_teil -> 'kostenpositionen') = 'array' then p_teil -> 'kostenpositionen' else '[]'::jsonb end
$function$;

-- UUID aus Text oder null (für Verknüpfungen, deren Reihenfolge der Planer wählt)
create or replace function public.zahlung_aufteilung_uuid(p_text text)
returns uuid
language sql
immutable
set search_path = ''
as $function$
  select case when public.zahlung_aufteilung_ist_uuid(p_text) then p_text::uuid end
$function$;

-- Nebenkostenart einer Eingabezeile: die angegebene ID oder die gleichnamige Art des Objekts (neue_kostenart)
create or replace function public.zahlung_aufteilung_art(p_immobilie_id uuid, p_k jsonb)
returns uuid
language sql
stable
set search_path = ''
as $function$
  select case
           when public.zahlung_aufteilung_ist_uuid(p_k ->> 'nebenkostenart_id') then (p_k ->> 'nebenkostenart_id')::uuid
           else (select na.id
                   from public.nebenkostenarten na
                  where na.immobilie_id = p_immobilie_id
                    and lower(na.name) = lower(trim(p_k -> 'neue_kostenart' ->> 'name')))
         end
$function$;

-- Zustand von Zahlungen samt Kostenpositionen, in der Reihenfolge der IDs (Lesen, Protokoll, Vergleich)
create or replace function public.zahlung_aufteilung_zustand(p_ids uuid[])
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', z.id,
             'betrag', z.betrag,
             'mietvertrag_id', z.mietvertrag_id,
             'immobilie_id', z.immobilie_id,
             'kategorie', z.kategorie,
             'zugeordneter_monat', z.zugeordneter_monat,
             'notiz', z.notiz,
             'beleg_dokument_id', z.beleg_dokument_id,
             'kostenpositionen', (
               select coalesce(jsonb_agg(jsonb_build_object(
                        'id', kp.id,
                        'nebenkostenart_id', kp.nebenkostenart_id,
                        'kostenart', na.name,
                        'betrag', abs(kp.gesamtbetrag),
                        'gesamtbetrag', kp.gesamtbetrag,
                        'zeitraum_von', kp.zeitraum_von,
                        'zeitraum_bis', kp.zeitraum_bis,
                        'bezeichnung', kp.bezeichnung,
                        'ist_umlagefaehig', kp.ist_umlagefaehig
                      ) order by kp.zeitraum_von, kp.id), '[]'::jsonb)
                 from public.kostenpositionen kp
                 left join public.nebenkostenarten na on na.id = kp.nebenkostenart_id
                where kp.zahlung_id = z.id
             )
           ) order by array_position(p_ids, z.id)), '[]'::jsonb)
    from public.zahlungen z
   where z.id = any(p_ids)
$function$;

-- Vergleichsform ohne IDs: Ist eine Eingabe schon gespeichert (wiederholter Aufruf, unverändert gespeichert)?
-- Leerer Monat und leere Bezeichnung zählen wie beim Speichern: eine vorhandene Zeile behält ihren Wert, eine neue
-- bekommt die Vorgabe (Monat des Bankumsatzes).
create or replace function public.zahlung_aufteilung_kanon(p_teile jsonb, p_monat_vorgabe text)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select coalesce(jsonb_agg(x.teil order by x.teil::text), '[]'::jsonb)
    from (
      select jsonb_build_object(
               'betrag', round((t ->> 'betrag')::numeric, 2),
               'mv', lower(nullif(t ->> 'mietvertrag_id', '')),
               'imm', lower(nullif(t ->> 'immobilie_id', '')),
               'kat', t ->> 'kategorie',
               'monat', left(coalesce(nullif(t ->> 'zugeordneter_monat', ''), z.zugeordneter_monat, p_monat_vorgabe), 7),
               'notiz', nullif(trim(t ->> 'notiz'), ''),
               'beleg', lower(nullif(t ->> 'beleg_dokument_id', '')),
               'kp', (
                 select coalesce(jsonb_agg(y.kp order by y.kp::text), '[]'::jsonb)
                   from (
                     select jsonb_build_object(
                              'art', a.art,
                              'betrag', round(abs((k ->> 'betrag')::numeric), 2),
                              'von', k ->> 'zeitraum_von',
                              'bis', k ->> 'zeitraum_bis',
                              'bez', coalesce(nullif(trim(k ->> 'bezeichnung'), ''),
                                              (select kp.bezeichnung from public.kostenpositionen kp
                                                where kp.id = public.zahlung_aufteilung_uuid(k ->> 'id')
                                                  and kp.nebenkostenart_id = a.art),
                                              (select na.name from public.nebenkostenarten na where na.id = a.art),
                                              trim(k -> 'neue_kostenart' ->> 'name'))
                            ) as kp
                       from jsonb_array_elements(public.zahlung_aufteilung_kp(t)) k
                       cross join lateral (
                         select public.zahlung_aufteilung_art(public.zahlung_aufteilung_uuid(t ->> 'immobilie_id'), k) as art
                       ) a
                   ) y
               )
             ) as teil
        from jsonb_array_elements(coalesce(p_teile, '[]'::jsonb)) t
        left join public.zahlungen z on z.id = public.zahlung_aufteilung_uuid(t ->> 'id')
    ) x
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4) Auswerten: Prüfung und Folgen — gemeinsam für Prüfen (Vorschau) und Speichern
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.zahlung_aufteilung_auswerten(
  p_zahlung_id uuid,
  p_teile jsonb,
  p_version integer,
  p_aufheben boolean,
  p_sperren boolean
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_z public.zahlungen%rowtype;
  v_a public.zahlungen_aufteilungen%rowtype;
  v_gefunden boolean;
  v_modus text;
  v_fehler text[] := '{}';
  v_sperren text[] := '{}';
  v_bisher uuid[] := '{}';
  v_loeschen uuid[] := '{}';
  v_o_id uuid;
  v_o_betrag numeric;
  v_o_datum date;
  v_o_empf text;
  v_o_vz text;
  v_t jsonb;
  v_i bigint;
  v_k jsonb;
  v_j bigint;
  v_nr text;
  v_kn text;
  v_b numeric;
  v_kb numeric;
  v_kp_summe numeric;
  v_mv uuid;
  v_imm uuid;
  v_kat text;
  v_a_id uuid;
  v_kanon_teile jsonb;
  v_monat text;
  v_ids uuid[] := '{}';
  v_kp_ids uuid[] := '{}';
  v_summe_cent bigint := 0;
  v_anzahl integer := 0;
  v_unveraendert boolean := false;
  v_geaendert jsonb := '[]'::jsonb;
  v_abrechnungen jsonb := '[]'::jsonb;
  v_vertragskat constant text[] := array['Miete', 'Mietkaution', 'Rücklastschrift', 'Betriebskostenabrechnung'];
  v_alle_kat constant text[] := array['Miete', 'Mietkaution', 'Rücklastschrift', 'Betriebskostenabrechnung',
                                      'Nebenkosten', 'Nichtmiete', 'Ignorieren'];
begin
  if not public.is_admin((select auth.uid())) then
    raise exception using errcode = 'P0001', message = 'Nur die Verwaltung darf Zahlungen aufteilen.';
  end if;
  if p_zahlung_id is null then
    raise exception using errcode = 'P0001', message = 'Zahlung fehlt.';
  end if;

  -- Ausgangslage: Bankumsatz ohne Aufteilung, Teil einer Aufteilung, oder schon aufgeteilter Umsatz (Wiederholung).
  -- Sperrreihenfolge (Review 17.12.2026): erst die Aufteilung, dann ihre Teile — wer über verschiedene Teile einsteigt,
  -- blockiert sich so nicht gegenseitig. Teilt ein anderer den Umsatz, während wir auf ihn warten, ist die Zeile danach
  -- weg; dann geht es über die Aufteilung weiter.
  select * into v_z from public.zahlungen where id = p_zahlung_id;
  v_gefunden := found;
  if v_gefunden and v_z.aufteilung_id is null and p_sperren then
    select * into v_z from public.zahlungen where id = p_zahlung_id for update;
    v_gefunden := found;
  end if;

  if v_gefunden and v_z.aufteilung_id is null then
    v_modus := 'neu';
    v_o_id := v_z.id;
    v_o_betrag := v_z.betrag;
    v_o_datum := v_z.buchungsdatum;
    v_o_empf := v_z.empfaengername;
    v_o_vz := v_z.verwendungszweck;
    v_bisher := array[v_z.id];
  else
    if v_gefunden then
      v_a_id := v_z.aufteilung_id;
    else
      select a.id into v_a_id from public.zahlungen_aufteilungen a where a.original_zahlung_id = p_zahlung_id;
    end if;
    if v_a_id is null then
      raise exception using errcode = 'P0001', message = 'Die Zahlung gibt es nicht (mehr), oder es fehlt der Zugriff.';
    end if;
    if p_sperren then
      select * into v_a from public.zahlungen_aufteilungen where id = v_a_id for update;
      perform 1 from public.zahlungen where aufteilung_id = v_a_id order by id for update;
    else
      select * into v_a from public.zahlungen_aufteilungen where id = v_a_id;
    end if;
    if v_a.id is null then
      raise exception using errcode = 'P0001',
        message = 'Die Aufteilung wurde inzwischen aufgehoben. Bitte die Zahlung neu laden.';
    end if;
    v_modus := case when p_aufheben then 'aufheben' else 'bearbeiten' end;
    v_o_id := v_a.original_zahlung_id;
    v_o_betrag := v_a.betrag;
    v_o_datum := v_a.buchungsdatum;
    v_o_empf := nullif(v_a.empfaengername, '');
    v_o_vz := nullif(v_a.verwendungszweck, '');
    select coalesce(array_agg(z.id order by coalesce(array_position(v_a.teilzahlung_ids, z.id), 999999), z.id), '{}')
      into v_bisher
      from public.zahlungen z
     where z.aufteilung_id = v_a.id;
  end if;

  -- Monat für Teile ohne eigenen: der des Bankumsatzes (vom Nutzer evtl. umgestellt), sonst wie beim Import
  v_monat := coalesce(case when v_modus = 'neu' then v_z.zugeordneter_monat else nullif(v_a.original ->> 'zugeordneter_monat', '') end,
                      public.zahlung_aufteilung_monat(v_o_datum));

  if p_aufheben and v_modus = 'neu' then
    v_fehler := v_fehler || 'Diese Zahlung ist nicht aufgeteilt.'::text;
  end if;

  -- ---------- Teile prüfen (wie pruefeTeile in _shared/zahlungAufteilen.ts) ----------
  if not p_aufheben then
    if p_teile is null or jsonb_typeof(p_teile) <> 'array' or jsonb_array_length(p_teile) = 0 then
      v_fehler := v_fehler || 'Mindestens eine Zuordnung angeben.'::text;
    else
      v_anzahl := jsonb_array_length(p_teile);
      if v_o_betrag is null or v_o_betrag = 0 then
        v_fehler := v_fehler || 'Eine Zahlung über 0 € lässt sich nicht aufteilen.'::text;
      end if;
      if v_modus = 'bearbeiten' and v_anzahl < 2 then
        v_fehler := v_fehler || 'Eine Aufteilung hat mindestens zwei Teile. Zum Zusammenführen die Aufteilung aufheben.'::text;
      end if;
      if v_anzahl > 50 then
        v_fehler := v_fehler || 'Höchstens 50 Teile.'::text;
      end if;

      for v_t, v_i in select e, n from jsonb_array_elements(p_teile) with ordinality as x(e, n) loop
        v_nr := 'Teil ' || v_i;
        v_b := null;
        v_mv := null;
        v_imm := null;

        if jsonb_typeof(v_t) <> 'object' then
          v_fehler := v_fehler || (v_nr || ': ungültig.');
          continue;
        end if;

        -- Kennung: neu, oder eine der ersetzten Zahlungen
        if not public.zahlung_aufteilung_ist_uuid(v_t ->> 'id') then
          v_fehler := v_fehler || (v_nr || ': ohne Kennung.');
        elsif (v_t ->> 'id')::uuid = any(v_ids) then
          v_fehler := v_fehler || (v_nr || ': doppelte Kennung.');
        else
          v_ids := v_ids || (v_t ->> 'id')::uuid;
          if not ((v_t ->> 'id')::uuid = any(v_bisher))
             and exists (select 1 from public.zahlungen z where z.id = (v_t ->> 'id')::uuid) then
            v_fehler := v_fehler || (v_nr || ': Die Kennung gehört zu einer anderen Zahlung.');
          end if;
        end if;

        -- Betrag
        if (case when jsonb_typeof(v_t -> 'betrag') = 'number' then (v_t ->> 'betrag')::numeric = 0 else true end) then
          v_fehler := v_fehler || (v_nr || ': Betrag fehlt oder ist 0.');
        else
          v_b := (v_t ->> 'betrag')::numeric;
          if abs(v_b) >= 1000000000 then
            v_fehler := v_fehler || (v_nr || ': Betrag zu groß.');
            v_b := null;
          elsif round(v_b, 2) <> v_b then
            v_fehler := v_fehler || (v_nr || ': Betrag mit mehr als zwei Nachkommastellen.');
          elsif v_o_betrag is not null and sign(v_b) <> sign(v_o_betrag) then
            v_fehler := v_fehler || (v_nr || ': Der Betrag muss wie die Zahlung '
              || case when v_o_betrag < 0 then 'negativ (Ausgang)' else 'positiv (Eingang)' end || ' sein.');
          end if;
          if v_b is not null then
            v_summe_cent := v_summe_cent + round(v_b * 100)::bigint;
          end if;
        end if;

        -- Bezug: Vertrag ODER Objekt ODER keiner
        if nullif(v_t ->> 'mietvertrag_id', '') is not null then
          if not public.zahlung_aufteilung_ist_uuid(v_t ->> 'mietvertrag_id') then
            v_fehler := v_fehler || (v_nr || ': Mietvertrag ungültig.');
          else
            v_mv := (v_t ->> 'mietvertrag_id')::uuid;
            if not exists (select 1 from public.mietvertrag mv where mv.id = v_mv) then
              v_fehler := v_fehler || (v_nr || ': Mietvertrag nicht gefunden.');
            end if;
          end if;
        end if;
        if nullif(v_t ->> 'immobilie_id', '') is not null then
          if not public.zahlung_aufteilung_ist_uuid(v_t ->> 'immobilie_id') then
            v_fehler := v_fehler || (v_nr || ': Objekt ungültig.');
          else
            v_imm := (v_t ->> 'immobilie_id')::uuid;
            if not exists (select 1 from public.immobilien i where i.id = v_imm) then
              v_fehler := v_fehler || (v_nr || ': Objekt nicht gefunden.');
            end if;
          end if;
        end if;
        if v_mv is not null and v_imm is not null then
          v_fehler := v_fehler || (v_nr || ': entweder Vertrag oder Objekt, nicht beides.');
        end if;

        v_kat := v_t ->> 'kategorie';
        if v_kat is null or not (v_kat = any(v_alle_kat)) then
          v_fehler := v_fehler || (v_nr || ': Kategorie fehlt oder ist unbekannt.');
        elsif v_mv is not null and not (v_kat = any(v_vertragskat)) then
          v_fehler := v_fehler || (v_nr || ': „' || v_kat || '“ gehört nicht an einen Mietvertrag.');
        elsif v_imm is not null and v_kat = any(v_vertragskat) then
          v_fehler := v_fehler || (v_nr || ': „' || v_kat || '“ gehört an einen Mietvertrag, nicht an ein Objekt.');
        end if;

        if nullif(v_t ->> 'zugeordneter_monat', '') is not null
           and (v_t ->> 'zugeordneter_monat') !~ '^\d{4}-(0[1-9]|1[0-2])$' then
          v_fehler := v_fehler || (v_nr || ': Monat im Format JJJJ-MM angeben.');
        end if;

        if nullif(v_t ->> 'beleg_dokument_id', '') is not null
           and (not public.zahlung_aufteilung_ist_uuid(v_t ->> 'beleg_dokument_id')
                or not exists (select 1 from public.dokumente d
                                where d.id = (v_t ->> 'beleg_dokument_id')::uuid and not coalesce(d.geloescht, false))) then
          v_fehler := v_fehler || (v_nr || ': Beleg nicht gefunden.');
        end if;

        -- Kostenpositionen
        if jsonb_typeof(v_t -> 'kostenpositionen') not in ('array', 'null') then
          v_fehler := v_fehler || (v_nr || ': Kostenarten als Liste angeben.');
        end if;
        if nullif(v_t ->> 'notiz', '') is not null and length(v_t ->> 'notiz') > 500 then
          v_fehler := v_fehler || (v_nr || ': Notiz höchstens 500 Zeichen.');
        end if;
        if jsonb_array_length(public.zahlung_aufteilung_kp(v_t)) > 0 then
          if not (v_imm is not null and v_mv is null
                  and (v_kat = 'Nebenkosten' or (v_kat = 'Nichtmiete' and coalesce(v_b, 0) < 0))) then
            v_fehler := v_fehler || (v_nr || ': Kostenarten nur für eine Ausgabe (Nebenkosten oder Nichtmiete) oder eine Gutschrift (Nebenkosten) mit Objekt.');
          end if;
          if jsonb_array_length(public.zahlung_aufteilung_kp(v_t)) > 20 then
            v_fehler := v_fehler || (v_nr || ': höchstens 20 Kostenarten.');
          end if;
          v_kp_summe := 0;
          for v_k, v_j in select e, n from jsonb_array_elements(public.zahlung_aufteilung_kp(v_t)) with ordinality as y(e, n) loop
            v_kn := v_nr || ', Kostenart ' || v_j;
            if jsonb_typeof(v_k) <> 'object' then
              v_fehler := v_fehler || (v_kn || ': ungültig.');
              continue;
            end if;
            if not public.zahlung_aufteilung_ist_uuid(v_k ->> 'id') then
              v_fehler := v_fehler || (v_kn || ': ohne Kennung.');
            elsif (v_k ->> 'id')::uuid = any(v_kp_ids) then
              v_fehler := v_fehler || (v_kn || ': doppelte Kennung.');
            else
              v_kp_ids := v_kp_ids || (v_k ->> 'id')::uuid;
              if exists (select 1 from public.kostenpositionen kp
                          where kp.id = (v_k ->> 'id')::uuid
                            and (kp.zahlung_id is null or not (kp.zahlung_id = any(v_bisher)))) then
                v_fehler := v_fehler || (v_kn || ': Die Kennung gehört zu einer anderen Kostenposition.');
              end if;
            end if;
            if (case when jsonb_typeof(v_k -> 'betrag') = 'number' then (v_k ->> 'betrag')::numeric <= 0 else true end) then
              v_fehler := v_fehler || (v_kn || ': Betrag ohne Vorzeichen und größer 0 angeben.');
            else
              v_kb := (v_k ->> 'betrag')::numeric;
              if v_kb >= 1000000000 then
                v_fehler := v_fehler || (v_kn || ': Betrag zu groß.');
              else
                if round(v_kb, 2) <> v_kb then
                  v_fehler := v_fehler || (v_kn || ': Betrag mit mehr als zwei Nachkommastellen.');
                end if;
                v_kp_summe := v_kp_summe + v_kb;
              end if;
            end if;
            if jsonb_typeof(v_k -> 'neue_kostenart') = 'object'
               and jsonb_typeof(v_k -> 'neue_kostenart' -> 'ist_umlagefaehig') not in ('boolean', 'null') then
              v_fehler := v_fehler || (v_kn || ': umlagefähig nur als ja/nein angeben.');
            end if;
            if jsonb_typeof(v_k -> 'neue_kostenart') = 'object'
               and length(coalesce(v_k -> 'neue_kostenart' ->> 'verteilerschluessel_art', '')) > 50 then
              v_fehler := v_fehler || (v_kn || ': Verteilerschlüssel ungültig.');
            end if;
            if length(coalesce(v_k ->> 'bezeichnung', '')) > 200 then
              v_fehler := v_fehler || (v_kn || ': Bezeichnung höchstens 200 Zeichen.');
            end if;
            if public.zahlung_aufteilung_ist_uuid(v_k ->> 'nebenkostenart_id') then
              if v_imm is null or not exists (select 1 from public.nebenkostenarten na
                                               where na.id = (v_k ->> 'nebenkostenart_id')::uuid and na.immobilie_id = v_imm) then
                v_fehler := v_fehler || (v_kn || ': Die Kostenart gehört nicht zum Objekt des Teils.');
              end if;
            elsif coalesce(trim(v_k -> 'neue_kostenart' ->> 'name'), '') = '' then
              v_fehler := v_fehler || (v_kn || ': Kostenart fehlt.');
            elsif length(trim(v_k -> 'neue_kostenart' ->> 'name')) > 100 then
              v_fehler := v_fehler || (v_kn || ': Name der Kostenart zu lang.');
            end if;
            if public.zahlung_aufteilung_datum(v_k ->> 'zeitraum_von') is null
               or public.zahlung_aufteilung_datum(v_k ->> 'zeitraum_bis') is null then
              v_fehler := v_fehler || (v_kn || ': Leistungszeitraum fehlt oder ist kein gültiges Datum.');
            elsif (v_k ->> 'zeitraum_bis')::date < (v_k ->> 'zeitraum_von')::date then
              v_fehler := v_fehler || (v_kn || ': Der Zeitraum endet vor seinem Beginn.');
            end if;
          end loop;
          if v_b is not null and v_kp_summe > abs(v_b) then
            v_fehler := v_fehler || (v_nr || ': Den Kostenarten ist mehr zugeordnet als der Teilbetrag ('
              || to_char(v_kp_summe - abs(v_b), 'FM999999990.00') || ' € zu viel).');
          end if;
        end if;
      end loop;

      if cardinality(v_fehler) = 0 and v_summe_cent <> round(v_o_betrag * 100)::bigint then
        v_fehler := v_fehler || ('Die Teile ergeben ' || to_char(v_summe_cent / 100.0, 'FM999999990.00')
          || ' €, die Zahlung lautet auf ' || to_char(v_o_betrag, 'FM999999990.00') || ' € ('
          || case when abs(v_summe_cent) < abs(round(v_o_betrag * 100)::bigint) then 'fehlen' else 'zu viel' end || ': '
          || to_char(abs(v_summe_cent - round(v_o_betrag * 100)::bigint) / 100.0, 'FM999999990.00') || ' €).');
      end if;
    end if;
  end if;

  -- ---------- Schon so gespeichert? (wiederholter Aufruf nach Zeitüberschreitung, unverändert gespeichert) ----------
  if cardinality(v_fehler) = 0 and not p_aufheben then
    -- Ein Teil am Umsatz ordnet die Zahlung selbst zu: ihre Zeile ist gemeint, gleich welche Kennung der Teil trägt
    v_kanon_teile := case when v_modus = 'neu' and v_anzahl = 1
                          then jsonb_build_array((p_teile -> 0) || jsonb_build_object('id', v_o_id))
                          else p_teile end;
    v_unveraendert := public.zahlung_aufteilung_kanon(v_kanon_teile, v_monat)
                      = public.zahlung_aufteilung_kanon(public.zahlung_aufteilung_zustand(v_bisher), v_monat);
    -- Ein neuer Umsatz mit mehreren Teilen ist nie „unverändert“ (der Umsatz selbst ist ein Teil weniger)
    if v_modus = 'neu' and v_anzahl > 1 then
      v_unveraendert := false;
    end if;
  end if;

  -- ---------- Stand der Aufteilung ----------
  if v_modus in ('bearbeiten', 'aufheben') and not v_unveraendert and cardinality(v_fehler) = 0 then
    if p_version is null then
      v_fehler := v_fehler || ('Die Zahlung ist inzwischen aufgeteilt (Stand ' || v_a.version
        || '). Bitte die Aufteilung neu laden und dann ändern.');
    elsif p_version <> v_a.version then
      v_fehler := v_fehler || ('Die Aufteilung wurde inzwischen geändert (Stand ' || v_a.version || ' statt '
        || p_version || '). Bitte neu laden.');
    end if;
  end if;

  -- ---------- Was entfällt: Zahlungen, Kostenpositionen, Abrechnungen ----------
  if v_modus = 'neu' and v_anzahl > 1 then
    v_loeschen := v_bisher;
  elsif v_modus = 'bearbeiten' then
    v_loeschen := array(select b from unnest(v_bisher) b where not (b = any(v_ids)));
  elsif v_modus = 'aufheben' then
    v_loeschen := v_bisher;
  end if;

  -- Alle berührten Zeilen, nicht nur die entfallenden: auch ein geänderter Betrag passt nicht mehr zur Darlehensrate
  if not v_unveraendert
     and exists (select 1 from public.darlehen_zahlungen d
                  where d.zahlung_id = any(v_bisher) or d.zahlung_ref_id = any(v_bisher)) then
    v_sperren := v_sperren || 'Die Zahlung ist einer Darlehensrate zugeordnet. Bitte die Zuordnung im Darlehen zuerst lösen.'::text;
  end if;

  if cardinality(v_fehler) = 0 and not v_unveraendert then
    with alt as (
      select kp.id, kp.immobilie_id as imm, kp.nebenkostenart_id as art, kp.gesamtbetrag as gb,
             kp.zeitraum_von as von, kp.zeitraum_bis as bis
        from public.kostenpositionen kp
       where kp.zahlung_id = any(v_bisher)
    ),
    neu as (
      select (k ->> 'id')::uuid as id,
             nullif(t ->> 'immobilie_id', '')::uuid as imm,
             public.zahlung_aufteilung_art(nullif(t ->> 'immobilie_id', '')::uuid, k) as art,
             trim(k -> 'neue_kostenart' ->> 'name') as neue_art,
             case when (t ->> 'betrag')::numeric > 0 then -1 else 1 end * (k ->> 'betrag')::numeric as gb,
             (k ->> 'zeitraum_von')::date as von,
             (k ->> 'zeitraum_bis')::date as bis
        from jsonb_array_elements(case when p_aufheben then '[]'::jsonb else p_teile end) t
        cross join jsonb_array_elements(public.zahlung_aufteilung_kp(t)) k
      union all
      -- Aufheben stellt die Kostenpositionen wieder her, die der Umsatz vor dem Aufteilen hatte
      select r.id, r.immobilie_id, r.nebenkostenart_id, null::text, r.gesamtbetrag, r.zeitraum_von, r.zeitraum_bis
        from jsonb_populate_recordset(null::public.kostenpositionen,
               case when p_aufheben and jsonb_typeof(v_a.original -> '_kostenpositionen') = 'array'
                    then v_a.original -> '_kostenpositionen' else '[]'::jsonb end) r
       where exists (select 1 from public.immobilien i where i.id = r.immobilie_id)
    ),
    geaendert as (
      select a.id, a.imm, a.art, null::text as neue_art, a.gb, a.von, a.bis, 'entfällt' as art_der_aenderung
        from alt a
       where not exists (select 1 from neu n
                          where n.id = a.id and n.imm = a.imm and n.art is not distinct from a.art
                            and n.gb = a.gb and n.von = a.von and n.bis = a.bis)
      union all
      select n.id, n.imm, n.art, n.neue_art, n.gb, n.von, n.bis, 'neu'
        from neu n
       where not exists (select 1 from alt a
                          where n.id = a.id and n.imm = a.imm and n.art is not distinct from a.art
                            and n.gb = a.gb and n.von = a.von and n.bis = a.bis)
    )
    select
      coalesce((select jsonb_agg(jsonb_build_object(
                  'id', g.id, 'objekt_id', g.imm, 'betrag', g.gb, 'zeitraum_von', g.von, 'zeitraum_bis', g.bis,
                  'kostenart', coalesce(na.name, g.neue_art), 'aenderung', g.art_der_aenderung) order by g.von, g.id)
                  from geaendert g left join public.nebenkostenarten na on na.id = g.art), '[]'::jsonb),
      coalesce((select jsonb_agg(distinct jsonb_build_object(
                  'abrechnung_id', ab.id, 'mietvertrag_id', ab.mietvertrag_id, 'objekt_id', e.immobilie_id,
                  'abrechnungsjahr', ab.abrechnungsjahr,
                  'stand', case
                             when ab.erstmals_mitgeteilt_am is not null or ab.post_zugestellt_am is not null then 'mitgeteilt'
                             when ab.versandt_am is not null then 'versandt'
                             else 'erstellt'
                           end))
                  from geaendert g
                  join public.einheiten e on e.immobilie_id = g.imm
                  join public.mietvertrag mv on mv.einheit_id = e.id
                  join public.nebenkosten_abrechnungen ab on ab.mietvertrag_id = mv.id
                 where ab.abrechnungsjahr between extract(year from g.von)::int and extract(year from g.bis)::int
                   and (ab.pdf_erstellt_am is not null or ab.versandt_am is not null
                        or ab.erstmals_mitgeteilt_am is not null or ab.post_zugestellt_am is not null)), '[]'::jsonb)
      into v_geaendert, v_abrechnungen;
  end if;

  return jsonb_build_object(
    'modus', v_modus,
    'aufteilung_id', v_a.id,
    'version', v_a.version,
    'original', jsonb_build_object(
      'zahlung_id', v_o_id,
      'betrag', v_o_betrag,
      'buchungsdatum', v_o_datum,
      'empfaengername', v_o_empf,
      'verwendungszweck', v_o_vz
    ),
    'bisherige_zahlungen', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', z.id, 'betrag', z.betrag, 'kategorie', z.kategorie,
               'mietvertrag_id', z.mietvertrag_id, 'immobilie_id', z.immobilie_id)
               order by array_position(v_bisher, z.id)), '[]'::jsonb)
        from public.zahlungen z where z.id = any(v_bisher)
    ),
    'entfallende_zahlungen', to_jsonb(v_loeschen),
    'monat_vorgabe', v_monat,
    'geaenderte_kostenpositionen', v_geaendert,
    'betroffene_abrechnungen', v_abrechnungen,
    'sperren', to_jsonb(v_sperren),
    'fehler', to_jsonb(v_fehler),
    'unveraendert', v_unveraendert
  );
end;
$function$;

-- Vorschau für Oberfläche und Claude: ohne p_teile die Folgen des Aufhebens
create or replace function public.zahlung_aufteilung_pruefen(
  p_zahlung_id uuid,
  p_teile jsonb default null,
  p_version integer default null
)
returns jsonb
language sql
set search_path = ''
as $function$
  select public.zahlung_aufteilung_auswerten(p_zahlung_id, p_teile, p_version, p_teile is null, false)
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- 5) Schreiben
-- ---------------------------------------------------------------------------------------------------------------

-- Kostenpositionen der ersetzten Zahlungen an die Teile bringen: entfallene löschen, gleiche ID ändern, neue anlegen.
-- Eine unveränderte Position behält ihre ID und mit ihr die Anteile einer erstellten Abrechnung.
create or replace function public.zahlung_aufteilung_kostenpositionen(p_bisher uuid[], p_teile jsonb)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  v_t jsonb;
  v_k jsonb;
begin
  if not public.zahlung_aufteilung_laeuft() then
    raise exception using errcode = 'P0001', message = 'Nur innerhalb von „Zahlung aufteilen“.';
  end if;

  -- Fehlende Nebenkostenarten mit dem Schlüssel der Kundenvorgabe anlegen (wie findeOderErstelleNebenkostenart)
  for v_t in select e from jsonb_array_elements(p_teile) e loop
    for v_k in select e from jsonb_array_elements(public.zahlung_aufteilung_kp(v_t)) e loop
      if not public.zahlung_aufteilung_ist_uuid(v_k ->> 'nebenkostenart_id') then
        insert into public.nebenkostenarten (immobilie_id, name, ist_umlagefaehig, verteilerschluessel_art)
        values (nullif(v_t ->> 'immobilie_id', '')::uuid,
                trim(v_k -> 'neue_kostenart' ->> 'name'),
                coalesce((v_k -> 'neue_kostenart' ->> 'ist_umlagefaehig')::boolean, true),
                -- ohne Angabe die Vorgabe der Spalte (qm); die App und Claude geben den Schlüssel der BetrKV-Kategorie mit
                coalesce(nullif(v_k -> 'neue_kostenart' ->> 'verteilerschluessel_art', ''), 'qm'))
        on conflict (immobilie_id, lower(name)) do nothing;
      end if;
    end loop;
  end loop;

  delete from public.kostenpositionen kp
   where kp.zahlung_id = any(p_bisher)
     and not exists (
       select 1
         from jsonb_array_elements(p_teile) t
         cross join jsonb_array_elements(public.zahlung_aufteilung_kp(t)) k
        where public.zahlung_aufteilung_uuid(k ->> 'id') = kp.id
     );

  -- Eine vorhandene Position mit gleicher Art behält, was die Eingabe nicht nennt: Bezeichnung, Umlagefähigkeit
  -- (in Schritt 1 einzeln umstellbar), Herkunft und Ersteller (Review 17.12.2026)
  insert into public.kostenpositionen as kp (
    id, immobilie_id, zahlung_id, nebenkostenart_id, gesamtbetrag, zeitraum_von, zeitraum_bis,
    bezeichnung, ist_umlagefaehig, quelle, erstellt_von
  )
  select (k ->> 'id')::uuid,
         nullif(t ->> 'immobilie_id', '')::uuid,
         (t ->> 'id')::uuid,
         na.id,
         case when (t ->> 'betrag')::numeric > 0 then -1 else 1 end * (k ->> 'betrag')::numeric,
         (k ->> 'zeitraum_von')::date,
         (k ->> 'zeitraum_bis')::date,
         coalesce(nullif(trim(k ->> 'bezeichnung'), ''),
                  case when alt.nebenkostenart_id = na.id then alt.bezeichnung end,
                  na.name),
         case when alt.nebenkostenart_id = na.id then alt.ist_umlagefaehig else na.ist_umlagefaehig end,
         coalesce(alt.quelle, 'zahlung'),
         coalesce(alt.erstellt_von, (select auth.uid()))
    from jsonb_array_elements(p_teile) t
    cross join jsonb_array_elements(public.zahlung_aufteilung_kp(t)) k
    join public.nebenkostenarten na on na.id = public.zahlung_aufteilung_art(nullif(t ->> 'immobilie_id', '')::uuid, k)
    left join public.kostenpositionen alt on alt.id = public.zahlung_aufteilung_uuid(k ->> 'id')
  on conflict (id) do update
     set immobilie_id      = excluded.immobilie_id,
         zahlung_id        = excluded.zahlung_id,
         nebenkostenart_id = excluded.nebenkostenart_id,
         gesamtbetrag      = excluded.gesamtbetrag,
         zeitraum_von      = excluded.zeitraum_von,
         zeitraum_bis      = excluded.zeitraum_bis,
         bezeichnung       = excluded.bezeichnung,
         ist_umlagefaehig  = excluded.ist_umlagefaehig,
         quelle            = excluded.quelle;
end;
$function$;

create or replace function public.zahlung_aufteilung_protokoll(p_aktion text, p_id uuid, p_details jsonb)
returns void
language plpgsql
set search_path = ''
as $function$
begin
  -- Nur aus Speichern und Aufheben (das Wiederholen nach Zeitüberschreitung liest diese Einträge; Review 17.12.2026)
  if not public.zahlung_aufteilung_laeuft() then
    raise exception using errcode = 'P0001', message = 'Nur innerhalb von „Zahlung aufteilen“.';
  end if;
  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values ((select auth.uid()), (select auth.jwt()) ->> 'email', p_aktion, 'zahlung_aufteilung', p_id::text,
          p_details || jsonb_build_object('kanal', case when public.ki_zugriff() then 'claude' else 'app' end));
end;
$function$;

create or replace function public.zahlung_aufteilung_speichern(
  p_zahlung_id uuid,
  p_teile jsonb,
  p_version integer default null,
  p_abrechnungen_bestaetigt boolean default false
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_aus jsonb;
  v_modus text;
  v_bisher uuid[];
  v_neu_ids uuid[];
  v_gebuehr numeric;
  v_rl_id uuid;
  v_vorher jsonb;
  v_orig public.zahlungen%rowtype;
  v_a public.zahlungen_aufteilungen%rowtype;
  v_vorlage public.zahlungen%rowtype;
  v_teile jsonb;
  v_t jsonb;
  v_a_id uuid;
  v_neu public.zahlungen%rowtype;
  v_monat text;
  v_kanal text := case when public.ki_zugriff() then 'claude' else 'app' end;
begin
  if public.ki_zugriff() and not public.hat_ki_recht('zahlungen_aufteilen') then
    raise exception using errcode = 'P0001', message = public.ki_recht_meldung('zahlungen_aufteilen');
  end if;
  v_aus := public.zahlung_aufteilung_auswerten(p_zahlung_id, p_teile, p_version, false, true);
  if jsonb_array_length(v_aus -> 'fehler') > 0 then
    raise exception using errcode = 'P0001',
      message = (select string_agg(f, ' ') from jsonb_array_elements_text(v_aus -> 'fehler') f);
  end if;
  if jsonb_array_length(v_aus -> 'sperren') > 0 then
    raise exception using errcode = 'P0001',
      message = (select string_agg(f, ' ') from jsonb_array_elements_text(v_aus -> 'sperren') f);
  end if;

  v_modus := v_aus ->> 'modus';
  v_monat := v_aus ->> 'monat_vorgabe';
  v_bisher := array(select (x ->> 'id')::uuid from jsonb_array_elements(v_aus -> 'bisherige_zahlungen') x);

  if (v_aus ->> 'unveraendert')::boolean then
    return jsonb_build_object('ok', true, 'unveraendert', true, 'modus', v_modus,
                              'aufteilung_id', v_aus -> 'aufteilung_id', 'version', v_aus -> 'version',
                              'zahlung_ids', to_jsonb(v_bisher));
  end if;

  if jsonb_array_length(v_aus -> 'betroffene_abrechnungen') > 0 and not coalesce(p_abrechnungen_bestaetigt, false) then
    raise exception using errcode = 'P0001',
      message = 'Die Änderung berührt eine schon erstellte oder verschickte Betriebskostenabrechnung ('
        || (select string_agg(distinct (x ->> 'abrechnungsjahr'), ', ') from jsonb_array_elements(v_aus -> 'betroffene_abrechnungen') x)
        || '). Bitte ausdrücklich bestätigen; die Abrechnung wird nicht automatisch geändert.';
  end if;

  -- Öffnet die Sperren nur für diese Transaktion; vor jeder Rückgabe wieder zu (falls der Aufrufer weiterschreibt)
  perform set_config('niimmo.zahlung_aufteilung', 'an', true);
  v_vorher := public.zahlung_aufteilung_zustand(v_bisher);

  if v_modus = 'neu' and jsonb_array_length(p_teile) = 1 then
    -- ---------- Ein Teil: in einem Schritt zuordnen, ohne Aufteilung ----------
    v_t := (p_teile -> 0) || jsonb_build_object('id', p_zahlung_id);
    update public.zahlungen z
       set mietvertrag_id     = nullif(v_t ->> 'mietvertrag_id', '')::uuid,
           immobilie_id       = nullif(v_t ->> 'immobilie_id', '')::uuid,
           kategorie          = (v_t ->> 'kategorie')::public.zahlkategorien,
           zugeordneter_monat = coalesce(nullif(v_t ->> 'zugeordneter_monat', ''), z.zugeordneter_monat, v_monat),
           notiz              = nullif(trim(v_t ->> 'notiz'), ''),
           beleg_dokument_id  = nullif(v_t ->> 'beleg_dokument_id', '')::uuid
     where z.id = p_zahlung_id;
    perform public.zahlung_aufteilung_kostenpositionen(v_bisher, jsonb_build_array(v_t));
    perform public.zahlung_aufteilung_protokoll('zahlung_zugeordnet', p_zahlung_id, jsonb_build_object(
      'vorher', v_vorher, 'nachher', public.zahlung_aufteilung_zustand(array[p_zahlung_id]),
      'abrechnungen_bestaetigt', v_aus -> 'betroffene_abrechnungen'));
  perform set_config('niimmo.zahlung_aufteilung', '', true);
    return jsonb_build_object('ok', true, 'unveraendert', false, 'modus', 'zuordnung', 'aufteilung_id', null,
                              'version', null, 'zahlung_ids', jsonb_build_array(p_zahlung_id),
                              'betroffene_abrechnungen', v_aus -> 'betroffene_abrechnungen');
  end if;

  if v_modus = 'neu' then
    -- ---------- Bankumsatz aufteilen ----------
    select * into v_orig from public.zahlungen where id = p_zahlung_id;
    insert into public.zahlungen_aufteilungen (
      split_gruppe, buchungsdatum, betrag, iban, verwendungszweck, empfaengername, teilzahlung_ids,
      original_zahlung_id, original, version, kanal, erstellt_von, geaendert_von
    ) values (
      to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS') || lpad(floor(random() * 1000)::int::text, 3, '0'),
      v_orig.buchungsdatum, v_orig.betrag, coalesce(v_orig.iban, ''), coalesce(v_orig.verwendungszweck, ''),
      coalesce(v_orig.empfaengername, ''), '{}', v_orig.id,
      -- Die ganze Zeile, dazu was beim Löschen der Bankzeile verloren ginge: ihre Kostenpositionen (Aufheben stellt sie
      -- wieder her) und die KI-Klassifizierung (CASCADE). jsonb_populate_record übergeht die Zusatzschlüssel.
      to_jsonb(v_orig) || jsonb_build_object(
        '_kostenpositionen', (select coalesce(jsonb_agg(to_jsonb(kp) order by kp.id), '[]'::jsonb)
                                from public.kostenpositionen kp where kp.zahlung_id = v_orig.id),
        '_klassifizierung', (select to_jsonb(n) from public.nebenkosten_klassifizierungen n where n.zahlung_id = v_orig.id)),
      1, v_kanal,
      (select auth.uid()), (select auth.uid())
    )
    returning * into v_a;
    v_vorlage := v_orig;
  else
    -- ---------- Bestehende Aufteilung bearbeiten ----------
    select * into v_a from public.zahlungen_aufteilungen where id = (v_aus ->> 'aufteilung_id')::uuid;
    select * into v_vorlage from public.zahlungen where id = v_bisher[1];
    if v_vorlage.id is null then
      -- Keine Teile mehr da (sollte nicht vorkommen): Vorlage aus dem gemerkten Umsatz
      begin
        v_vorlage := jsonb_populate_record(null::public.zahlungen, v_a.original);
      exception when others then
        v_vorlage := jsonb_populate_record(null::public.zahlungen, '{}'::jsonb);
      end;
      v_vorlage.buchungsdatum := v_a.buchungsdatum;
      v_vorlage.verwendungszweck := coalesce(v_vorlage.verwendungszweck, nullif(v_a.verwendungszweck, ''));
      v_vorlage.iban := coalesce(v_vorlage.iban, nullif(v_a.iban, ''));
      v_vorlage.empfaengername := coalesce(v_vorlage.empfaengername, nullif(v_a.empfaengername, ''));
      v_vorlage.import_datum := coalesce(v_vorlage.import_datum, now());
      v_vorlage.csv_upload_id := (select u.id from public.csv_uploads u where u.id = v_vorlage.csv_upload_id);
    end if;
  end if;
  v_a_id := v_a.id;
  -- Die Rücklastschriftgebühr gehört zum Umsatz, nicht zu jedem Teil (calculateRuecklastschriftGebuehren summiert je Zeile)
  v_gebuehr := greatest(
    coalesce((select max(z.ruecklastschrift_gebuehr) from public.zahlungen z where z.id = any(v_bisher)), 0),
    coalesce(case when (v_a.original ->> 'ruecklastschrift_gebuehr') ~ '^\d+(\.\d+)?$'
                  then (v_a.original ->> 'ruecklastschrift_gebuehr')::numeric end, 0));

  -- Die ID des Bankumsatzes bleibt ihm vorbehalten (er kommt beim Aufheben unter ihr zurück)
  select jsonb_agg(case when (e ->> 'id')::uuid = v_a.original_zahlung_id
                        then e || jsonb_build_object('id', gen_random_uuid()) else e end order by n)
    into v_teile
    from jsonb_array_elements(p_teile) with ordinality as x(e, n);
  v_neu_ids := array(select (e ->> 'id')::uuid from jsonb_array_elements(v_teile) with ordinality as x(e, n) order by n);

  -- Erst ändern und anlegen, dann löschen: Rücklastschriftgebühr und Kaution hängen an „noch eine gleiche Buchung da?“
  update public.zahlungen z
     set betrag             = (e ->> 'betrag')::numeric,
         mietvertrag_id     = nullif(e ->> 'mietvertrag_id', '')::uuid,
         immobilie_id       = nullif(e ->> 'immobilie_id', '')::uuid,
         kategorie          = (e ->> 'kategorie')::public.zahlkategorien,
         zugeordneter_monat = coalesce(nullif(e ->> 'zugeordneter_monat', ''), z.zugeordneter_monat, v_monat),
         notiz              = nullif(trim(e ->> 'notiz'), ''),
         beleg_dokument_id  = nullif(e ->> 'beleg_dokument_id', '')::uuid
    from jsonb_array_elements(v_teile) e
   where z.id = (e ->> 'id')::uuid
     and z.aufteilung_id = v_a_id;

  -- Neue Teile sind Kopien der ganzen Bankzeile (auch csv_upload_id, auftragskonto, wertstellungsdatum und künftige
  -- Spalten) — nur ohne import_schluessel: der ist eindeutig und bleibt beim Umsatz im Original.
  for v_t in select e from jsonb_array_elements(v_teile) e loop
    continue when exists (select 1 from public.zahlungen z where z.id = (v_t ->> 'id')::uuid);
    v_neu := v_vorlage;
    v_neu.id := (v_t ->> 'id')::uuid;
    v_neu.betrag := (v_t ->> 'betrag')::numeric;
    v_neu.mietvertrag_id := nullif(v_t ->> 'mietvertrag_id', '')::uuid;
    v_neu.immobilie_id := nullif(v_t ->> 'immobilie_id', '')::uuid;
    v_neu.kategorie := (v_t ->> 'kategorie')::public.zahlkategorien;
    v_neu.zugeordneter_monat := coalesce(nullif(v_t ->> 'zugeordneter_monat', ''), v_monat);
    v_neu.notiz := nullif(trim(v_t ->> 'notiz'), '');
    v_neu.beleg_dokument_id := nullif(v_t ->> 'beleg_dokument_id', '')::uuid;
    v_neu.aufteilung_id := v_a_id;
    v_neu.import_schluessel := null;
    v_neu.ruecklastschrift_gebuehr := 0;
    insert into public.zahlungen values (v_neu.*);
  end loop;

  -- Die Gebühr trägt nur der erste Teil der Kategorie Rücklastschrift (Review 17.12.2026: vorher jeder)
  select z.id into v_rl_id
    from public.zahlungen z
   where z.id = any(v_neu_ids) and z.kategorie::text = 'Rücklastschrift'
   order by array_position(v_neu_ids, z.id)
   limit 1;
  update public.zahlungen z
     set ruecklastschrift_gebuehr = case when z.id = v_rl_id then v_gebuehr else 0 end
   where z.id = any(v_neu_ids)
     and z.ruecklastschrift_gebuehr is distinct from case when z.id = v_rl_id then v_gebuehr else 0 end;

  perform public.zahlung_aufteilung_kostenpositionen(v_bisher, v_teile);

  delete from public.zahlungen z
   where z.id = any(v_bisher)
     and not (z.id = any(v_neu_ids));

  update public.zahlungen_aufteilungen
     set teilzahlung_ids = v_neu_ids,
         version = case when v_modus = 'neu' then 1 else version + 1 end,
         geaendert_von = (select auth.uid())
   where id = v_a_id
  returning * into v_a;

  perform public.zahlung_aufteilung_protokoll(
    case when v_modus = 'neu' then 'zahlung_aufgeteilt' else 'zahlung_aufteilung_geaendert' end,
    v_a_id,
    jsonb_build_object(
      'original', v_aus -> 'original',
      'version', v_a.version,
      'vorher', v_vorher,
      'nachher', public.zahlung_aufteilung_zustand(v_neu_ids),
      'abrechnungen_bestaetigt', v_aus -> 'betroffene_abrechnungen'
    )
  );

  perform set_config('niimmo.zahlung_aufteilung', '', true);
  return jsonb_build_object('ok', true, 'unveraendert', false, 'modus', v_modus, 'aufteilung_id', v_a_id,
                            'version', v_a.version, 'zahlung_ids', to_jsonb(v_neu_ids),
                            'betroffene_abrechnungen', v_aus -> 'betroffene_abrechnungen');
end;
$function$;

create or replace function public.zahlung_aufteilung_aufheben(
  p_zahlung_id uuid,
  p_version integer,
  p_abrechnungen_bestaetigt boolean default false
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_aus jsonb;
  v_a public.zahlungen_aufteilungen%rowtype;
  v_vorlage public.zahlungen%rowtype;
  v_bisher uuid[];
  v_vorher jsonb;
  v_o jsonb;
  v_r public.zahlungen%rowtype;
  v_id uuid;
  v_kp integer;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception using errcode = 'P0001', message = 'Nur die Verwaltung darf Zahlungen aufteilen.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht('zahlungen_aufteilen') then
    raise exception using errcode = 'P0001', message = public.ki_recht_meldung('zahlungen_aufteilen');
  end if;

  -- Schon aufgehoben (wiederholter Aufruf nach Zeitüberschreitung)? Dann den wiederhergestellten Umsatz melden.
  if p_zahlung_id is not null
     and not exists (select 1 from public.zahlungen_aufteilungen a where a.original_zahlung_id = p_zahlung_id)
     and not exists (select 1 from public.zahlungen z where z.id = p_zahlung_id and z.aufteilung_id is not null) then
    select public.zahlung_aufteilung_uuid(l.details ->> 'wiederhergestellt_als') into v_id
      from public.activity_logs l
     where l.action = 'zahlung_aufteilung_aufgehoben'
       and l.entity_type = 'zahlung_aufteilung'
       and (l.details ->> 'wiederhergestellt_als' = p_zahlung_id::text
            or l.details -> 'vorher' @> jsonb_build_array(jsonb_build_object('id', p_zahlung_id)))
     order by l.created_at desc
     limit 1;
    if v_id is not null and exists (select 1 from public.zahlungen z where z.id = v_id and z.aufteilung_id is null) then
      return jsonb_build_object('ok', true, 'unveraendert', true, 'zahlung_id', v_id, 'entfernte_kostenpositionen', 0,
                                'betroffene_abrechnungen', '[]'::jsonb);
    end if;
  end if;

  v_aus := public.zahlung_aufteilung_auswerten(p_zahlung_id, null, p_version, true, true);
  if jsonb_array_length(v_aus -> 'fehler') > 0 then
    raise exception using errcode = 'P0001',
      message = (select string_agg(f, ' ') from jsonb_array_elements_text(v_aus -> 'fehler') f);
  end if;
  if jsonb_array_length(v_aus -> 'sperren') > 0 then
    raise exception using errcode = 'P0001',
      message = (select string_agg(f, ' ') from jsonb_array_elements_text(v_aus -> 'sperren') f);
  end if;
  if jsonb_array_length(v_aus -> 'betroffene_abrechnungen') > 0 and not coalesce(p_abrechnungen_bestaetigt, false) then
    raise exception using errcode = 'P0001',
      message = 'Das Aufheben entfernt Kostenpositionen einer schon erstellten oder verschickten Betriebskostenabrechnung ('
        || (select string_agg(distinct (x ->> 'abrechnungsjahr'), ', ') from jsonb_array_elements(v_aus -> 'betroffene_abrechnungen') x)
        || '). Bitte ausdrücklich bestätigen; die Abrechnung wird nicht automatisch geändert.';
  end if;

  perform set_config('niimmo.zahlung_aufteilung', 'an', true);
  select * into v_a from public.zahlungen_aufteilungen where id = (v_aus ->> 'aufteilung_id')::uuid;
  v_bisher := array(select (x ->> 'id')::uuid from jsonb_array_elements(v_aus -> 'bisherige_zahlungen') x);
  v_vorher := public.zahlung_aufteilung_zustand(v_bisher);
  select * into v_vorlage from public.zahlungen where id = v_bisher[1];
  v_o := coalesce(v_a.original, '{}'::jsonb);

  v_id := coalesce(v_a.original_zahlung_id, gen_random_uuid());
  if exists (select 1 from public.zahlungen where id = v_id) then
    v_id := gen_random_uuid();
  end if;

  -- Die ganze gemerkte Zeile zurück (auch Spalten, die später dazukommen). Ein unlesbares Original (Altbestand aus
  -- der Markierung) fällt auf den Fingerabdruck der Aufteilung zurück.
  begin
    v_r := jsonb_populate_record(null::public.zahlungen, v_o);
  exception when others then
    v_o := '{}'::jsonb;
    v_r := jsonb_populate_record(null::public.zahlungen, v_o);
  end;
  v_r.id := v_id;
  v_r.aufteilung_id := null;
  v_r.buchungsdatum := v_a.buchungsdatum;
  v_r.betrag := v_a.betrag;
  if not (v_o ? 'verwendungszweck') then v_r.verwendungszweck := nullif(v_a.verwendungszweck, ''); end if;
  if not (v_o ? 'iban') then v_r.iban := nullif(v_a.iban, ''); end if;
  if not (v_o ? 'empfaengername') then v_r.empfaengername := nullif(v_a.empfaengername, ''); end if;
  v_r.import_datum := coalesce(v_r.import_datum, v_vorlage.import_datum, now());
  v_r.ruecklastschrift_gebuehr := coalesce(v_r.ruecklastschrift_gebuehr, 0);
  -- Verknüpfungen nur, wenn es das Ziel noch gibt
  v_r.mietvertrag_id := (select x.id from public.mietvertrag x where x.id = v_r.mietvertrag_id);
  v_r.immobilie_id := (select x.id from public.immobilien x where x.id = v_r.immobilie_id);
  v_r.beleg_dokument_id := (select x.id from public.dokumente x where x.id = v_r.beleg_dokument_id);
  v_r.csv_upload_id := (select x.id from public.csv_uploads x where x.id = v_r.csv_upload_id);
  -- Wurde derselbe Umsatz inzwischen neu eingelesen, trägt der den Schlüssel
  if v_r.import_schluessel is not null
     and exists (select 1 from public.zahlungen x where x.import_schluessel = v_r.import_schluessel) then
    v_r.import_schluessel := null;
  end if;

  -- Erst den Umsatz zurück, dann die Teile weg (Rücklastschriftgebühr hängt an „noch eine gleiche Buchung da?“)
  insert into public.zahlungen values (v_r.*);

  -- Die Kostenpositionen, die der Umsatz vor dem Aufteilen hatte, kommen zurück: in einem Teil weitergeführte samt ihren
  -- Abrechnungsanteilen (gleiche ID), entfallene neu. Die übrigen Positionen der Teile entfallen. (Review 17.12.2026)
  if jsonb_typeof(v_o -> '_kostenpositionen') = 'array' then
    update public.kostenpositionen kp
       set zahlung_id        = v_id,
           immobilie_id      = r.immobilie_id,
           nebenkostenart_id = (select na.id from public.nebenkostenarten na where na.id = r.nebenkostenart_id),
           gesamtbetrag      = r.gesamtbetrag,
           zeitraum_von      = r.zeitraum_von,
           zeitraum_bis      = r.zeitraum_bis,
           bezeichnung       = r.bezeichnung,
           ist_umlagefaehig  = r.ist_umlagefaehig,
           quelle            = r.quelle
      from jsonb_populate_recordset(null::public.kostenpositionen, v_o -> '_kostenpositionen') r
     where kp.id = r.id
       and kp.zahlung_id = any(v_bisher)
       and exists (select 1 from public.immobilien i where i.id = r.immobilie_id);
    begin
      insert into public.kostenpositionen (id, zahlung_id, nebenkostenart_id, immobilie_id, gesamtbetrag, zeitraum_von,
                                           zeitraum_bis, bezeichnung, quelle, ist_umlagefaehig, erstellt_am, erstellt_von)
      select r.id, v_id, (select na.id from public.nebenkostenarten na where na.id = r.nebenkostenart_id), r.immobilie_id,
             r.gesamtbetrag, r.zeitraum_von, r.zeitraum_bis, r.bezeichnung, coalesce(r.quelle, 'zahlung'),
             coalesce(r.ist_umlagefaehig, true), r.erstellt_am, r.erstellt_von
        from jsonb_populate_recordset(null::public.kostenpositionen, v_o -> '_kostenpositionen') r
       where not exists (select 1 from public.kostenpositionen k where k.id = r.id)
         and exists (select 1 from public.immobilien i where i.id = r.immobilie_id);
    exception when foreign_key_violation then
      -- Den damaligen Ersteller gibt es nicht mehr: dann trägt der Aufhebende
      insert into public.kostenpositionen (id, zahlung_id, nebenkostenart_id, immobilie_id, gesamtbetrag, zeitraum_von,
                                           zeitraum_bis, bezeichnung, quelle, ist_umlagefaehig, erstellt_am, erstellt_von)
      select r.id, v_id, (select na.id from public.nebenkostenarten na where na.id = r.nebenkostenart_id), r.immobilie_id,
             r.gesamtbetrag, r.zeitraum_von, r.zeitraum_bis, r.bezeichnung, coalesce(r.quelle, 'zahlung'),
             coalesce(r.ist_umlagefaehig, true), r.erstellt_am, (select auth.uid())
        from jsonb_populate_recordset(null::public.kostenpositionen, v_o -> '_kostenpositionen') r
       where not exists (select 1 from public.kostenpositionen k where k.id = r.id)
         and exists (select 1 from public.immobilien i where i.id = r.immobilie_id);
    end;
  end if;
  if jsonb_typeof(v_o -> '_klassifizierung') = 'object' then
    insert into public.nebenkosten_klassifizierungen
    select (jsonb_populate_record(null::public.nebenkosten_klassifizierungen,
              (v_o -> '_klassifizierung') || jsonb_build_object(
                'zahlung_id', v_id,
                'suggested_immobilie_id', (select i.id from public.immobilien i
                                            where i.id = public.zahlung_aufteilung_uuid(v_o -> '_klassifizierung' ->> 'suggested_immobilie_id'))))).*
    on conflict do nothing;
  end if;

  delete from public.kostenpositionen where zahlung_id = any(v_bisher);
  get diagnostics v_kp = row_count;
  delete from public.zahlungen where aufteilung_id = v_a.id;
  delete from public.zahlungen_aufteilungen where id = v_a.id;

  perform public.zahlung_aufteilung_protokoll('zahlung_aufteilung_aufgehoben', v_a.id, jsonb_build_object(
    'original', v_aus -> 'original',
    'wiederhergestellt_als', v_id,
    'version', v_a.version,
    'vorher', v_vorher,
    'abrechnungen_bestaetigt', v_aus -> 'betroffene_abrechnungen'
  ));

  perform set_config('niimmo.zahlung_aufteilung', '', true);
  return jsonb_build_object('ok', true, 'unveraendert', false, 'zahlung_id', v_id, 'entfernte_kostenpositionen', v_kp,
                            'betroffene_abrechnungen', v_aus -> 'betroffene_abrechnungen');
end;
$function$;

-- Lesen: Bankumsatz und Teile (bzw. die Zahlung selbst als einziger Teil) — für Dialog und Claude
create or replace function public.zahlung_aufteilung_lesen(p_zahlung_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  v_z public.zahlungen%rowtype;
  v_a public.zahlungen_aufteilungen%rowtype;
  v_ids uuid[];
begin
  if not public.is_admin((select auth.uid())) then
    raise exception using errcode = 'P0001', message = 'Nur die Verwaltung darf Zahlungen aufteilen.';
  end if;
  select * into v_z from public.zahlungen where id = p_zahlung_id;
  if found and v_z.aufteilung_id is not null then
    select * into v_a from public.zahlungen_aufteilungen where id = v_z.aufteilung_id;
  elsif not found then
    select * into v_a from public.zahlungen_aufteilungen where original_zahlung_id = p_zahlung_id;
    if v_a.id is null then
      raise exception using errcode = 'P0001', message = 'Die Zahlung gibt es nicht (mehr), oder es fehlt der Zugriff.';
    end if;
  end if;

  if v_a.id is null then
    return jsonb_build_object(
      'modus', 'neu', 'aufteilung_id', null, 'version', null,
      'original', jsonb_build_object(
        'zahlung_id', v_z.id, 'betrag', v_z.betrag, 'buchungsdatum', v_z.buchungsdatum,
        'empfaengername', v_z.empfaengername, 'verwendungszweck', v_z.verwendungszweck, 'iban', v_z.iban,
        'kategorie', v_z.kategorie, 'mietvertrag_id', v_z.mietvertrag_id, 'immobilie_id', v_z.immobilie_id,
        'zugeordneter_monat', v_z.zugeordneter_monat),
      'teile', public.zahlung_aufteilung_zustand(array[v_z.id]));
  end if;

  select coalesce(array_agg(z.id order by coalesce(array_position(v_a.teilzahlung_ids, z.id), 999999), z.id), '{}')
    into v_ids from public.zahlungen z where z.aufteilung_id = v_a.id;
  return jsonb_build_object(
    'modus', 'bearbeiten', 'aufteilung_id', v_a.id, 'version', v_a.version, 'kanal', v_a.kanal,
    'erstellt_am', v_a.created_at, 'geaendert_am', v_a.updated_at,
    'original', jsonb_build_object(
      'zahlung_id', v_a.original_zahlung_id, 'betrag', v_a.betrag, 'buchungsdatum', v_a.buchungsdatum,
      'empfaengername', nullif(v_a.empfaengername, ''), 'verwendungszweck', nullif(v_a.verwendungszweck, ''),
      'iban', nullif(v_a.iban, ''), 'kategorie', v_a.original ->> 'kategorie',
      'mietvertrag_id', v_a.original ->> 'mietvertrag_id', 'immobilie_id', v_a.original ->> 'immobilie_id',
      'zugeordneter_monat', v_a.original ->> 'zugeordneter_monat'),
    'teile', public.zahlung_aufteilung_zustand(v_ids));
end;
$function$;

-- Rechte: nur angemeldete Nutzer (die Funktionen prüfen is_admin), Hilfsfunktionen nur über diese
revoke execute on function public.zahlung_aufteilung_laeuft() from public, anon;
revoke execute on function public.zahlung_aufteilung_ist_uuid(text) from public, anon;
revoke execute on function public.zahlung_aufteilung_datum(text) from public, anon;
revoke execute on function public.zahlung_aufteilung_kp(jsonb) from public, anon;
revoke execute on function public.zahlung_aufteilung_uuid(text) from public, anon;
revoke execute on function public.zahlung_aufteilung_monat(date) from public, anon;
revoke execute on function public.zahlung_aufteilung_art(uuid, jsonb) from public, anon;
revoke execute on function public.zahlung_aufteilung_zustand(uuid[]) from public, anon;
revoke execute on function public.zahlung_aufteilung_kanon(jsonb, text) from public, anon;
revoke execute on function public.zahlung_aufteilung_auswerten(uuid, jsonb, integer, boolean, boolean) from public, anon;
revoke execute on function public.zahlung_aufteilung_kostenpositionen(uuid[], jsonb) from public, anon;
revoke execute on function public.zahlung_aufteilung_protokoll(text, uuid, jsonb) from public, anon;
revoke execute on function public.zahlung_aufteilung_pruefen(uuid, jsonb, integer) from public, anon;
revoke execute on function public.zahlung_aufteilung_speichern(uuid, jsonb, integer, boolean) from public, anon;
revoke execute on function public.zahlung_aufteilung_aufheben(uuid, integer, boolean) from public, anon;
revoke execute on function public.zahlung_aufteilung_lesen(uuid) from public, anon;
grant execute on function public.zahlung_aufteilung_laeuft() to authenticated;
grant execute on function public.zahlung_aufteilung_ist_uuid(text) to authenticated;
grant execute on function public.zahlung_aufteilung_datum(text) to authenticated;
grant execute on function public.zahlung_aufteilung_kp(jsonb) to authenticated;
grant execute on function public.zahlung_aufteilung_uuid(text) to authenticated;
grant execute on function public.zahlung_aufteilung_monat(date) to authenticated;
grant execute on function public.zahlung_aufteilung_art(uuid, jsonb) to authenticated;
grant execute on function public.zahlung_aufteilung_zustand(uuid[]) to authenticated;
grant execute on function public.zahlung_aufteilung_kanon(jsonb, text) to authenticated;
grant execute on function public.zahlung_aufteilung_auswerten(uuid, jsonb, integer, boolean, boolean) to authenticated;
grant execute on function public.zahlung_aufteilung_kostenpositionen(uuid[], jsonb) to authenticated;
grant execute on function public.zahlung_aufteilung_protokoll(text, uuid, jsonb) to authenticated;
grant execute on function public.zahlung_aufteilung_pruefen(uuid, jsonb, integer) to authenticated;
grant execute on function public.zahlung_aufteilung_speichern(uuid, jsonb, integer, boolean) to authenticated;
grant execute on function public.zahlung_aufteilung_aufheben(uuid, integer, boolean) to authenticated;
grant execute on function public.zahlung_aufteilung_lesen(uuid) to authenticated;

comment on function public.zahlung_aufteilung_speichern(uuid, jsonb, integer, boolean) is
  'Teilt einen Bankumsatz auf (oder ordnet ihn mit einem Teil zu, oder ändert eine Aufteilung) — eine Transaktion, seit 17.12.2026.';
comment on function public.zahlung_aufteilung_aufheben(uuid, integer, boolean) is
  'Hebt eine Aufteilung auf: der Bankumsatz kommt unter seiner ID zurück, Teile und ihre Kostenpositionen entfallen.';
comment on function public.zahlung_aufteilung_pruefen(uuid, jsonb, integer) is
  'Prüft eine Aufteilung ohne zu schreiben: Fehler, entfallende Zahlungen und Kostenpositionen, berührte Abrechnungen.';

-- ---------------------------------------------------------------------------------------------------------------
-- 6) Sechstes Recht für Claude: Zahlungen aufteilen
-- ---------------------------------------------------------------------------------------------------------------
-- Aufteilen schreibt Buchungen um und kann Kostenpositionen einer erstellten Abrechnung berühren; deshalb ein eigenes
-- Recht wie beim Versand. speichern und aufheben prüfen es für Tokens aus dem OAuth-Ablauf (ki_zugriff()) selbst.

alter table public.ki_rechte drop constraint if exists ki_rechte_recht_check;
alter table public.ki_rechte add constraint ki_rechte_recht_check check (
  recht in ('dokumente_ablegen', 'vertragsentwuerfe_ablegen', 'unterschriebene_vertraege_ablegen', 'vorlagen_pflegen',
            'schreiben_versenden', 'zahlungen_aufteilen')
);

-- Einmalig: Admins, die heute ein Recht für Claude haben, bekommen das neue dazu (Kunde: „Agent soll die Aufteilung
-- nach Freigabe selbst durchführen“); entzogen wird unter System → Claude-Zugang.
insert into public.ki_rechte (user_id, recht, erteilt_von)
select distinct k.user_id, 'zahlungen_aufteilen', null::uuid
  from public.ki_rechte k
  join public.user_roles ur on ur.user_id = k.user_id and ur.role = 'admin'
 where not exists (select 1 from public.ki_rechte x where x.recht = 'zahlungen_aufteilen')
on conflict (user_id, recht) do nothing;

create or replace function public.ki_rechte_fuer_neuen_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.role = 'admin' and (tg_op = 'INSERT' or old.role is distinct from new.role) then
    insert into public.ki_rechte (user_id, recht, erteilt_von)
    select new.user_id, r.recht, (select auth.uid())
      from (values ('dokumente_ablegen'), ('vertragsentwuerfe_ablegen'), ('unterschriebene_vertraege_ablegen'),
                   ('vorlagen_pflegen'), ('schreiben_versenden'), ('zahlungen_aufteilen')) as r(recht)
    on conflict (user_id, recht) do nothing;
  end if;
  return new;
end;
$function$;

revoke all on function public.ki_rechte_fuer_neuen_admin() from public, anon, authenticated;

-- Wortgleich mit ohneKiRechtMeldung() in supabase/functions/_shared/kiRechte.ts
create or replace function public.ki_recht_meldung(p_recht text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select 'Dieses Konto hat für Claude kein Recht, ' || case p_recht
    when 'dokumente_ablegen' then 'Dokumente abzulegen oder zu ändern'
    when 'vertragsentwuerfe_ablegen' then 'Vertragsentwürfe, Anlagen und ergänzende Dokumente zum Mietvertrag abzulegen'
    when 'unterschriebene_vertraege_ablegen' then 'unterschriebene Mietverträge abzulegen'
    when 'vorlagen_pflegen' then 'Mietvertragsvorlagen zu pflegen'
    when 'schreiben_versenden' then 'Schreiben an Mieter zu versenden oder als per Post versandt zu buchen'
    when 'zahlungen_aufteilen' then 'Zahlungen aufzuteilen, zuzuordnen oder eine Aufteilung aufzuheben'
    else p_recht end
    || '. Ein Admin kann es in der App unter System → Claude-Zugang erteilen.'
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- 7) Bestand übernehmen
-- ---------------------------------------------------------------------------------------------------------------

-- Transaktionslokal: die Datei läuft in einer Transaktion, die Sperren sind danach wieder zu
select set_config('niimmo.zahlung_aufteilung', 'an', true);

do $$
declare
  v_a record;
  v_roh text;
  v_json jsonb;
  v_fehler int := 0;
begin
  for v_a in select * from public.zahlungen_aufteilungen where original = '{}'::jsonb loop
    begin
      select min(substring(z.verwendungszweck from 'SPLIT_GROUP_[0-9]+_ORIGINAL_(.+)$'))
        into v_roh
        from public.zahlungen z
       where z.id = any(v_a.teilzahlung_ids);
      v_json := null;
      if v_roh is not null then
        -- encodeURIComponent rückgängig (wie 20261130130100)
        select convert_from(
                 string_agg(case when t.m[1] is not null then decode(t.m[1], 'hex') else convert_to(t.m[2], 'UTF8') end,
                            ''::bytea order by t.n),
                 'UTF8')::jsonb
          into v_json
          from regexp_matches(v_roh, '%([0-9A-Fa-f]{2})|([^%]+)', 'g') with ordinality as t(m, n);
      end if;
      update public.zahlungen_aufteilungen
         set original = coalesce(v_json, jsonb_build_object(
               'buchungsdatum', buchungsdatum, 'betrag', betrag, 'iban', iban,
               'verwendungszweck', verwendungszweck, 'empfaengername', empfaengername)),
             kanal = 'altbestand'
       where id = v_a.id;
    exception when others then
      v_fehler := v_fehler + 1;
      raise warning 'Aufteilung %: Original nicht lesbar: %', v_a.split_gruppe, sqlerrm;
      update public.zahlungen_aufteilungen
         set original = jsonb_build_object(
               'buchungsdatum', buchungsdatum, 'betrag', betrag, 'iban', iban,
               'verwendungszweck', verwendungszweck, 'empfaengername', empfaengername),
             kanal = 'altbestand'
       where id = v_a.id;
    end;
  end loop;
  if v_fehler > 0 then
    raise notice '% Aufteilungen ohne lesbares Original (Fingerabdruck übernommen)', v_fehler;
  end if;
end $$;

update public.zahlungen z
   set aufteilung_id = a.id
  from public.zahlungen_aufteilungen a
 where z.id = any(a.teilzahlung_ids)
   and z.aufteilung_id is null;

-- Markierung aus dem Verwendungszweck lösen: dort steht wieder der Text der Bank, der eigene Text des Teils in notiz
update public.zahlungen z
   set notiz = coalesce(z.notiz, nullif(nullif(trim(regexp_replace(z.verwendungszweck, '\s*\|?\s*SPLIT_GROUP_[0-9]+_ORIGINAL_.*$', '')), ''),
                                         coalesce(a.original ->> 'verwendungszweck', a.verwendungszweck))),
       verwendungszweck = nullif(coalesce(a.original ->> 'verwendungszweck', a.verwendungszweck), '')
  from public.zahlungen_aufteilungen a
 where z.aufteilung_id = a.id
   and z.verwendungszweck ~ 'SPLIT_GROUP_[0-9]+_ORIGINAL_';

select set_config('niimmo.zahlung_aufteilung', '', true);

notify pgrst, 'reload schema';
