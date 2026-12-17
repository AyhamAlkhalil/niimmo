-- Integrationstest „Zahlung aufteilen“ (Migration 20261217100000), 17.12.2026.
--
-- Läuft gegen die Live-DB in einer Transaktion, die am Ende zurückgerollt wird — es bleibt nichts stehen. Erfolg
-- meldet die Ausnahme „TEST-OK: …“ (absichtlich, damit auch die DO-Blöcke zurückgehen). Aufruf:
--   { echo "begin;"; cat supabase/tests/zahlung_aufteilen.sql; echo "rollback;"; } > .tmp/lauf.sql
--   supabase db query --linked -f .tmp/lauf.sql
-- Vor dem Einspielen der Migration lief sie davor (begin; Migration; Test; rollback).
-- Die sub ist ein Admin-Konto (nur Kennung, kein Name); der Test entzieht ihm in der Transaktion das Claude-Recht.

-- Recht für Claude entziehen (nur in dieser Transaktion), um die Sperre zu prüfen
delete from public.ki_rechte where user_id = '104a56c9-4a17-47c2-a75c-95051431837a' and recht = 'zahlungen_aufteilen';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"104a56c9-4a17-47c2-a75c-95051431837a","role":"authenticated","email":"test@example.invalid"}', true);

do $$
declare
  v_z record; v_r jsonb; v_a uuid; v_teile jsonb; v_log int; v_n int; v_kp uuid := gen_random_uuid();
  v_t1 uuid := gen_random_uuid(); v_t2 uuid := gen_random_uuid(); v_t3 uuid := gen_random_uuid();
  v_o1 uuid := '00000000-0000-0000-0000-000000000010'; v_o2 uuid := '00000000-0000-0000-0000-000000000011';
  v_o4 uuid := '00000000-0000-0000-0000-000000000004';
  v_ergebnis text := '';
  v_fehler text;
  v_alt record;
  v_u uuid; v_mv uuid; v_art uuid;
begin
  select * into v_z from public.zahlungen z
   where z.mietvertrag_id is null and z.immobilie_id is null and z.betrag <= -100 and z.aufteilung_id is null
     and not exists (select 1 from public.kostenpositionen k where k.zahlung_id = z.id)
   order by z.buchungsdatum desc limit 1;
  v_ergebnis := v_ergebnis || format('Zahlung %s über %s; ', v_z.id, v_z.betrag);

  -- 1) Summe stimmt nicht
  v_r := public.zahlung_aufteilung_pruefen(v_z.id, jsonb_build_array(
    jsonb_build_object('id', v_t1, 'betrag', -1, 'immobilie_id', v_o1, 'kategorie', 'Nichtmiete', 'kostenpositionen', '[]'::jsonb)), null);
  assert jsonb_array_length(v_r->'fehler') = 1 and v_r->'fehler'->>0 like 'Die Teile ergeben%(fehlen:%', '1 Summe: ' || (v_r->>'fehler');

  -- 2) Regeln: Miete am Objekt, Vertrag und Objekt, positive Teilbeträge, Kostenart ohne Objekt
  v_r := public.zahlung_aufteilung_pruefen(v_z.id, jsonb_build_array(
    jsonb_build_object('id', v_t1, 'betrag', 5, 'immobilie_id', v_o1, 'kategorie', 'Miete', 'kostenpositionen', '[]'::jsonb),
    jsonb_build_object('id', v_t2, 'betrag', 'abc', 'kategorie', 'Ignorieren',
       'kostenpositionen', jsonb_build_array(jsonb_build_object('id', v_kp, 'betrag', 1, 'zeitraum_von', '2025-13-45', 'zeitraum_bis', '2025-12-31')))), null);
  v_ergebnis := v_ergebnis || 'Regeln: ' || (v_r->>'fehler') || '; ';
  assert jsonb_array_length(v_r->'fehler') >= 5, '2 Regeln';

  -- 3) Aufteilen: Objekt A Nebenkosten mit neuer Kostenart 2025, Objekt B Nichtmiete, Rest ohne Bezug
  v_teile := jsonb_build_array(
    jsonb_build_object('id', v_t1, 'betrag', round(v_z.betrag / 2, 2), 'immobilie_id', v_o1, 'kategorie', 'Nebenkosten',
      'zugeordneter_monat', '2025-06', 'notiz', 'Wasser A',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', v_kp, 'neue_kostenart',
          jsonb_build_object('name', 'Wasserversorgung', 'ist_umlagefaehig', true, 'verteilerschluessel_art', 'personen'),
          'betrag', abs(round(v_z.betrag / 2, 2)) - 10, 'zeitraum_von', '2025-01-01', 'zeitraum_bis', '2025-12-31'))),
    jsonb_build_object('id', v_t2, 'betrag', -10, 'immobilie_id', v_o2, 'kategorie', 'Nichtmiete', 'kostenpositionen', '[]'::jsonb),
    jsonb_build_object('id', v_z.id, 'betrag', v_z.betrag - round(v_z.betrag / 2, 2) + 10, 'kategorie', 'Ignorieren', 'kostenpositionen', '[]'::jsonb));
  v_r := public.zahlung_aufteilung_pruefen(v_z.id, v_teile, null);
  assert jsonb_array_length(v_r->'fehler') = 0, '3 pruefen: ' || (v_r->>'fehler');
  assert jsonb_array_length(v_r->'geaenderte_kostenpositionen') = 1, '3 geaendert';
  v_r := public.zahlung_aufteilung_speichern(v_z.id, v_teile, null, false);
  v_a := (v_r->>'aufteilung_id')::uuid;
  assert (v_r->>'version')::int = 1 and jsonb_array_length(v_r->'zahlung_ids') = 3, '3 speichern ' || v_r::text;
  assert not exists (select 1 from public.zahlungen where id = v_z.id), '3 Original noch da';
  assert (select sum(betrag) from public.zahlungen where aufteilung_id = v_a) = v_z.betrag, '3 Summe';
  assert (select count(*) from public.kostenpositionen where id = v_kp and zahlung_id = v_t1 and gesamtbetrag > 0) = 1, '3 Kostenposition';
  assert exists (select 1 from public.nebenkostenarten where immobilie_id = v_o1 and lower(name) = 'wasserversorgung'), '3 Art';
  assert (select original->>'id' from public.zahlungen_aufteilungen where id = v_a) = v_z.id::text, '3 original';
  select count(*) into v_log from public.activity_logs where entity_id = v_a::text and action = 'zahlung_aufgeteilt';
  assert v_log = 1, '3 Protokoll';
  assert (select verwendungszweck from public.zahlungen where id = v_t1) is not distinct from v_z.verwendungszweck, '3 VZ';
  v_ergebnis := v_ergebnis || 'Aufteilung ' || v_a || ' ok; ';

  -- 4) Wiederholter Aufruf mit der Original-ID: unverändert
  v_r := public.zahlung_aufteilung_speichern(v_z.id, v_teile, null, false);
  assert (v_r->>'unveraendert')::boolean, '4 unveraendert ' || v_r::text;

  -- 5) Direkt löschen / Betrag ändern / Aufteilung ändern: gesperrt
  begin
    delete from public.zahlungen where id = v_t2;
    assert false, '5 delete ging durch';
  exception when raise_exception then
    get stacked diagnostics v_fehler = message_text;
    assert v_fehler like 'Die Zahlung ist Teil einer Aufteilung%', '5 delete: ' || v_fehler;
  end;
  begin
    update public.zahlungen set betrag = -1 where id = v_t2;
    assert false, '5 update ging durch';
  exception when raise_exception then null;
  end;
  begin
    delete from public.zahlungen_aufteilungen where id = v_a;
    assert false, '5 header ging durch';
  exception when raise_exception then null;
  end;
  -- Kategorie/Vertrag eines Teils ändern bleibt erlaubt (gewöhnliche Zahlung)
  update public.zahlungen set immobilie_id = v_o4 where id = v_t2;
  update public.zahlungen set immobilie_id = v_o2 where id = v_t2;

  -- 6) Bearbeiten: veralteter Stand, dann richtiger; Kostenposition behält ihre ID; Abrechnungsjahr 2025 an Objekt 4
  begin
    perform public.zahlung_aufteilung_speichern(v_t1, jsonb_set(v_teile, '{1,betrag}', '-11'), 7, false);
    assert false, '6 Stand';
  exception when raise_exception then
    get stacked diagnostics v_fehler = message_text;
    assert v_fehler like '%Stand 1 statt 7%' or v_fehler like 'Die Teile ergeben%', '6 Stand: ' || v_fehler;
  end;
  v_teile := jsonb_build_array(
    jsonb_build_object('id', v_t1, 'betrag', round(v_z.betrag / 2, 2) + 20, 'immobilie_id', v_o1, 'kategorie', 'Nebenkosten',
      'zugeordneter_monat', '2025-06', 'notiz', 'Wasser A',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', v_kp, 'neue_kostenart',
          jsonb_build_object('name', 'Wasserversorgung', 'ist_umlagefaehig', true, 'verteilerschluessel_art', 'personen'),
          'betrag', abs(round(v_z.betrag / 2, 2)) - 20, 'zeitraum_von', '2025-01-01', 'zeitraum_bis', '2025-12-31'))),
    jsonb_build_object('id', v_t3, 'betrag', -30, 'immobilie_id', v_o4, 'kategorie', 'Nebenkosten',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'neue_kostenart',
          jsonb_build_object('name', 'Grundsteuer', 'ist_umlagefaehig', true, 'verteilerschluessel_art', 'gleich'),
          'betrag', 30, 'zeitraum_von', '2025-01-01', 'zeitraum_bis', '2025-03-31'))),
    jsonb_build_object('id', gen_random_uuid(), 'betrag', v_z.betrag - round(v_z.betrag / 2, 2) + 10, 'kategorie', 'Ignorieren', 'kostenpositionen', '[]'::jsonb));
  v_r := public.zahlung_aufteilung_pruefen(v_t2, v_teile, 1);
  assert jsonb_array_length(v_r->'fehler') = 0, '6 pruefen ' || (v_r->>'fehler');
  assert jsonb_array_length(v_r->'betroffene_abrechnungen') >= 1, '6 Abrechnung ' || v_r::text;
  assert jsonb_array_length(v_r->'entfallende_zahlungen') = 2, '6 entfallend ' || (v_r->>'entfallende_zahlungen');
  begin
    perform public.zahlung_aufteilung_speichern(v_t2, v_teile, 1, false);
    assert false, '6 ohne Bestätigung';
  exception when raise_exception then
    get stacked diagnostics v_fehler = message_text;
    assert v_fehler like 'Die Änderung berührt%', '6 Bestaetigung: ' || v_fehler;
  end;
  v_r := public.zahlung_aufteilung_speichern(v_t2, v_teile, 1, true);
  assert (v_r->>'version')::int = 2, '6 Version';
  assert (select count(*) from public.zahlungen where aufteilung_id = v_a) = 3, '6 Anzahl';
  assert not exists (select 1 from public.zahlungen where id in (v_t2, v_z.id)), '6 entfallen';
  assert (select gesamtbetrag from public.kostenpositionen where id = v_kp) = abs(round(v_z.betrag / 2, 2)) - 20, '6 KP';
  assert (select sum(betrag) from public.zahlungen where aufteilung_id = v_a) = v_z.betrag, '6 Summe';
  v_ergebnis := v_ergebnis || 'Bearbeiten ok (' || (v_r->'betroffene_abrechnungen') || '); ';

  -- 7) Lesen
  v_r := public.zahlung_aufteilung_lesen(v_z.id);
  assert v_r->>'modus' = 'bearbeiten' and jsonb_array_length(v_r->'teile') = 3, '7 lesen';
  assert v_r->'teile'->0->>'id' = v_t1::text, '7 Reihenfolge';

  -- 8) Aufheben: Original mit seiner ID zurück, Kostenpositionen weg
  begin
    perform public.zahlung_aufteilung_aufheben(v_t1, 2, false);
    assert false, '8 ohne Bestaetigung';
  exception when raise_exception then null;
  end;
  v_r := public.zahlung_aufteilung_aufheben(v_t1, 2, true);
  assert (v_r->>'zahlung_id')::uuid = v_z.id, '8 ID';
  select * into v_alt from public.zahlungen where id = v_z.id;
  assert v_alt.betrag = v_z.betrag and v_alt.verwendungszweck is not distinct from v_z.verwendungszweck
     and v_alt.iban is not distinct from v_z.iban and v_alt.kategorie is not distinct from v_z.kategorie
     and v_alt.import_datum is not distinct from v_z.import_datum and v_alt.zugeordneter_monat is not distinct from v_z.zugeordneter_monat, '8 Original';
  assert not exists (select 1 from public.zahlungen_aufteilungen where id = v_a), '8 header';
  assert not exists (select 1 from public.kostenpositionen where id = v_kp), '8 KP';
  assert (v_r->>'entfernte_kostenpositionen')::int = 2, '8 KP Anzahl';

  -- 9) Ein Teil: in einem Schritt Objekt + Kostenarten (keine Aufteilung)
  v_teile := jsonb_build_array(jsonb_build_object('id', v_z.id, 'betrag', v_z.betrag, 'immobilie_id', v_o1, 'kategorie', 'Nichtmiete',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'neue_kostenart',
          jsonb_build_object('name', 'Reparaturen', 'ist_umlagefaehig', false, 'verteilerschluessel_art', 'qm'),
          'betrag', abs(v_z.betrag), 'zeitraum_von', '2026-01-01', 'zeitraum_bis', '2026-01-31'))));
  v_r := public.zahlung_aufteilung_speichern(v_z.id, v_teile, null, false);
  assert v_r->>'modus' = 'zuordnung', '9 modus';
  select * into v_alt from public.zahlungen where id = v_z.id;
  assert v_alt.immobilie_id = v_o1 and v_alt.kategorie = 'Nichtmiete' and v_alt.aufteilung_id is null, '9 Zuordnung';
  assert (select count(*) from public.kostenpositionen where zahlung_id = v_z.id) = 1, '9 KP';
  v_r := public.zahlung_aufteilung_speichern(v_z.id, v_teile, null, false);
  assert (v_r->>'unveraendert')::boolean, '9 unveraendert';
  -- Danach aufteilen: Kostenposition des Umsatzes wandert in den Teil (gleiche ID)
  v_teile := jsonb_build_array(
    jsonb_set(v_teile->0, '{betrag}', to_jsonb(v_z.betrag + 1)) || jsonb_build_object('kostenpositionen', jsonb_build_array(
        jsonb_build_object('id', (select id from public.kostenpositionen where zahlung_id = v_z.id),
          'nebenkostenart_id', (select nebenkostenart_id from public.kostenpositionen where zahlung_id = v_z.id),
          'betrag', abs(v_z.betrag) - 1, 'zeitraum_von', '2026-01-01', 'zeitraum_bis', '2026-01-31'))),
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -1, 'kategorie', 'Ignorieren', 'kostenpositionen', '[]'::jsonb));
  select id into v_kp from public.kostenpositionen where zahlung_id = v_z.id;
  v_r := public.zahlung_aufteilung_speichern(v_z.id, v_teile, null, false);
  assert (select zahlung_id from public.kostenpositionen where id = v_kp) <> v_z.id
     and exists (select 1 from public.zahlungen where id = (select zahlung_id from public.kostenpositionen where id = v_kp) and aufteilung_id is not null), '9 KP gewandert';

  -- 10) Bestand: alte Aufteilungen
  select count(*) into v_n from public.zahlungen where verwendungszweck like '%SPLIT_GROUP_%';
  assert v_n = 0, '10 Markierungen ' || v_n;
  select count(*) into v_n from public.zahlungen where aufteilung_id in (select id from public.zahlungen_aufteilungen where kanal = 'altbestand');
  assert v_n = 26, '10 Teile ' || v_n;
  select count(*) into v_n from public.zahlungen_aufteilungen where kanal = 'altbestand' and original ? 'mietvertrag_id';
  v_ergebnis := v_ergebnis || 'Altbestand mit Original: ' || v_n || '; ';
  select * into v_alt from public.zahlungen_aufteilungen where kanal = 'altbestand' order by split_gruppe limit 1;
  v_r := public.zahlung_aufteilung_lesen(v_alt.teilzahlung_ids[1]);
  v_ergebnis := v_ergebnis || 'Alt lesen: ' || left((v_r->'teile')::text, 300) || '; ';
  -- Alte Aufteilung aufheben: Original zurück
  v_r := public.zahlung_aufteilung_aufheben(v_alt.teilzahlung_ids[1], 1, false);
  select * into v_z from public.zahlungen where id = (v_r->>'zahlung_id')::uuid;
  assert v_z.betrag = v_alt.betrag and v_z.verwendungszweck = v_alt.verwendungszweck, '10 alt aufheben';
  v_ergebnis := v_ergebnis || format('Alt aufgehoben: %s %s %s %s; ', v_z.betrag, v_z.kategorie, v_z.mietvertrag_id, v_z.zugeordneter_monat);


  -- 11) Aufheben wiederholt (Teil gibt es nicht mehr): ok, unverändert, gleiche Zahlung
  v_r := public.zahlung_aufteilung_aufheben(v_alt.teilzahlung_ids[1], 1, false);
  assert (v_r->>'unveraendert')::boolean and (v_r->>'zahlung_id')::uuid = v_z.id, '11 idempotent ' || v_r::text;

  -- 12) Typen: kostenpositionen null erlaubt, Text nicht; Element kein Objekt; umlagefähig kein Wahrheitswert; zu groß
  select * into v_z from public.zahlungen z
   where z.mietvertrag_id is null and z.immobilie_id is null and z.betrag <= -100 and z.aufteilung_id is null
     and not exists (select 1 from public.kostenpositionen k where k.zahlung_id = z.id)
   order by z.buchungsdatum desc limit 1;
  v_r := public.zahlung_aufteilung_pruefen(v_z.id, jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'betrag', v_z.betrag + 1, 'kategorie', 'Ignorieren', 'kostenpositionen', null),
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -1, 'kategorie', 'Ignorieren')), null);
  assert jsonb_array_length(v_r->'fehler') = 0, '12 null: ' || (v_r->>'fehler');
  v_r := public.zahlung_aufteilung_pruefen(v_z.id, jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'betrag', v_z.betrag + 1, 'kategorie', 'Ignorieren', 'kostenpositionen', 'x'),
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -1, 'immobilie_id', v_o1, 'kategorie', 'Nebenkosten',
      'kostenpositionen', jsonb_build_array(5, jsonb_build_object('id', gen_random_uuid(), 'betrag', 1e12,
        'neue_kostenart', jsonb_build_object('name', 'X', 'ist_umlagefaehig', 'ja'), 'zeitraum_von', '2025-01-01', 'zeitraum_bis', '2025-01-02')))), null);
  v_ergebnis := v_ergebnis || 'Typen: ' || (v_r->>'fehler') || '; ';
  assert (v_r->>'fehler') like '%als Liste%' and (v_r->>'fehler') like '%Kostenart 1: ungültig%'
     and (v_r->>'fehler') like '%zu groß%' and (v_r->>'fehler') like '%ja/nein%', '12 Typen';
  v_r := public.zahlung_aufteilung_pruefen(v_z.id, jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -1e20, 'kategorie', 'Ignorieren')), null);
  assert (v_r->>'fehler') like '%zu groß%', '12 Riesenbetrag ' || (v_r->>'fehler');

  -- 13) Spalten der Bankzeile: Teile übernehmen Auftragskonto, Wertstellung, Upload und Monat, nicht den Importschlüssel
  v_t1 := gen_random_uuid(); v_t2 := gen_random_uuid(); v_t3 := gen_random_uuid(); v_kp := gen_random_uuid();
  insert into public.zahlungen (id, buchungsdatum, betrag, verwendungszweck, iban, empfaengername, zugeordneter_monat,
                                import_schluessel, auftragskonto, wertstellungsdatum, csv_upload_id)
  values (v_t3, '2026-01-29', -80, 'Rechnung 4711', 'DE00TEST', 'Testfirma', '2026-01', encode(sha256(convert_to(v_t3::text, 'UTF8')), 'hex'),
          'DE99AUFTRAG', '2026-01-30', (select id from public.csv_uploads order by id limit 1));
  v_teile := jsonb_build_array(
    jsonb_build_object('id', v_t1, 'betrag', -50, 'immobilie_id', v_o1, 'kategorie', 'Nebenkosten',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', v_kp, 'neue_kostenart', jsonb_build_object('name', 'Wasserversorgung'),
        'betrag', 50, 'zeitraum_von', '2026-01-01', 'zeitraum_bis', '2026-01-31', 'bezeichnung', 'Rechnung 4711 Wasser'))),
    jsonb_build_object('id', v_t2, 'betrag', -30, 'immobilie_id', v_o2, 'kategorie', 'Nichtmiete'));
  v_r := public.zahlung_aufteilung_speichern(v_t3, v_teile, null, false);
  v_a := (v_r->>'aufteilung_id')::uuid;
  select * into v_alt from public.zahlungen where id = v_t1;
  assert v_alt.auftragskonto = 'DE99AUFTRAG' and v_alt.wertstellungsdatum = '2026-01-30' and v_alt.import_schluessel is null
     and v_alt.csv_upload_id is not distinct from (select id from public.csv_uploads order by id limit 1)
     and v_alt.zugeordneter_monat = '2026-01' and v_alt.iban = 'DE00TEST', '13 Spalten ' || row_to_json(v_alt)::text;
  -- Bezeichnung und Umlagefähigkeit bleiben, wenn die Eingabe sie nicht nennt
  v_teile := jsonb_build_array(
    jsonb_build_object('id', v_t1, 'betrag', -55, 'immobilie_id', v_o1, 'kategorie', 'Nebenkosten',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', v_kp,
        'nebenkostenart_id', (select nebenkostenart_id from public.kostenpositionen where id = v_kp),
        'betrag', 50, 'zeitraum_von', '2026-01-01', 'zeitraum_bis', '2026-01-31'))),
    jsonb_build_object('id', v_t2, 'betrag', -25, 'immobilie_id', v_o2, 'kategorie', 'Nichtmiete'));
  v_r := public.zahlung_aufteilung_speichern(v_t2, v_teile, 1, true);
  assert (select bezeichnung from public.kostenpositionen where id = v_kp) = 'Rechnung 4711 Wasser', '13 Bezeichnung';
  assert (v_r->>'version')::int = 2, '13 Version';
  -- Wiederholt ohne Monat: unverändert
  v_r := public.zahlung_aufteilung_speichern(v_t2, v_teile, 2, true);
  assert (v_r->>'unveraendert')::boolean, '13 unveraendert ' || v_r::text;
  -- Aufheben: Importschlüssel kommt zurück
  v_r := public.zahlung_aufteilung_aufheben(v_t1, 2, true);
  select * into v_alt from public.zahlungen where id = v_t3;
  assert v_alt.import_schluessel = encode(sha256(convert_to(v_t3::text, 'UTF8')), 'hex') and v_alt.auftragskonto = 'DE99AUFTRAG'
     and v_alt.zugeordneter_monat = '2026-01' and v_alt.aufteilung_id is null, '13 zurück ' || row_to_json(v_alt)::text;

  -- 14) Claude ohne Recht: gesperrt, mit der Meldung der Datenbank
  perform set_config('request.jwt.claims', '{"sub":"104a56c9-4a17-47c2-a75c-95051431837a","role":"authenticated","email":"test@example.invalid","client_id":"test"}', true);
  begin
    perform public.zahlung_aufteilung_speichern(v_t3, jsonb_build_array(jsonb_build_object('id', v_t3, 'betrag', -80, 'kategorie', 'Ignorieren')), null, false);
    assert false, '14 ohne Recht ging durch';
  exception when raise_exception then
    get stacked diagnostics v_fehler = message_text;
    assert v_fehler = public.ki_recht_meldung('zahlungen_aufteilen'), '14 Meldung: ' || v_fehler;
  end;
  perform set_config('request.jwt.claims', '{"sub":"104a56c9-4a17-47c2-a75c-95051431837a","role":"authenticated","email":"test@example.invalid"}', true);

  -- 15) Aufheben stellt Kostenpositionen (gleiche ID, damit Abrechnungsanteile bleiben) und KI-Klassifizierung des
  --     Umsatzes wieder her (Review 17.12.2026)
  v_u := gen_random_uuid(); v_kp := gen_random_uuid(); v_t2 := gen_random_uuid();
  v_art := (select id from public.nebenkostenarten where immobilie_id = v_o1 order by id limit 1);
  insert into public.zahlungen (id, buchungsdatum, betrag, verwendungszweck, immobilie_id, kategorie, zugeordneter_monat)
  values (v_u, '2026-02-10', -120, 'Test 15', v_o1, 'Nebenkosten', '2026-02');
  insert into public.kostenpositionen (id, zahlung_id, immobilie_id, nebenkostenart_id, gesamtbetrag, zeitraum_von, zeitraum_bis, bezeichnung)
  values (v_kp, v_u, v_o1, v_art, 120, '2026-01-01', '2026-12-31', 'Original');
  insert into public.nebenkosten_klassifizierungen (zahlung_id, is_betriebskosten, confidence, category, reasoning, bestaetigt)
  values (v_u, true, 'high', 'wasser', 'Test', true);
  v_teile := jsonb_build_array(
    jsonb_build_object('id', v_u, 'betrag', -100, 'immobilie_id', v_o1, 'kategorie', 'Nebenkosten',
      'kostenpositionen', jsonb_build_array(jsonb_build_object('id', v_kp, 'nebenkostenart_id', v_art, 'betrag', 100,
        'zeitraum_von', '2026-01-01', 'zeitraum_bis', '2026-12-31'))),
    jsonb_build_object('id', v_t2, 'betrag', -20, 'immobilie_id', v_o2, 'kategorie', 'Nichtmiete'));
  v_r := public.zahlung_aufteilung_speichern(v_u, v_teile, null, true);
  v_a := (v_r->>'aufteilung_id')::uuid;
  assert not exists (select 1 from public.nebenkosten_klassifizierungen where zahlung_id = v_u), '15 Klassifizierung noch da';
  assert (select jsonb_array_length(original->'_kostenpositionen') from public.zahlungen_aufteilungen where id = v_a) = 1, '15 gemerkt';
  assert (select gesamtbetrag from public.kostenpositionen where id = v_kp) = 100, '15 kp im Teil';
  v_r := public.zahlung_aufteilung_pruefen(v_u, null, 1);
  assert jsonb_array_length(v_r->'geaenderte_kostenpositionen') = 2
     and not exists (select 1 from jsonb_array_elements(v_r->'geaenderte_kostenpositionen') g where (g->>'id')::uuid <> v_kp),
     '15 Vorschau ' || (v_r->>'geaenderte_kostenpositionen');
  v_r := public.zahlung_aufteilung_aufheben(v_u, 1, true);
  assert (select count(*) from public.kostenpositionen where id = v_kp and zahlung_id = v_u and gesamtbetrag = 120
            and bezeichnung = 'Original' and nebenkostenart_id is not distinct from v_art) = 1, '15 kp zurück';
  assert (select count(*) from public.kostenpositionen where zahlung_id = v_u) = 1, '15 nur die eine kp';
  assert exists (select 1 from public.nebenkosten_klassifizierungen where zahlung_id = v_u and bestaetigt and category = 'wasser'), '15 Klassifizierung zurück';
  assert exists (select 1 from public.zahlungen where id = v_u and immobilie_id = v_o1 and kategorie = 'Nebenkosten' and aufteilung_id is null), '15 Umsatz zurück';
  -- Wird die Position beim Aufteilen nicht weitergeführt, legt das Aufheben sie neu an
  v_teile := jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -100, 'immobilie_id', v_o1, 'kategorie', 'Nichtmiete'),
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -20, 'immobilie_id', v_o2, 'kategorie', 'Nichtmiete'));
  perform public.zahlung_aufteilung_speichern(v_u, v_teile, null, true);
  assert not exists (select 1 from public.kostenpositionen where id = v_kp), '15b kp entfallen';
  perform public.zahlung_aufteilung_aufheben(v_u, 1, true);
  assert exists (select 1 from public.kostenpositionen where id = v_kp and zahlung_id = v_u and gesamtbetrag = 120), '15b kp neu angelegt';
  v_ergebnis := v_ergebnis || 'Aufheben mit Kostenposition ok; ';

  -- 16) Die Rücklastschriftgebühr trägt nur ein Teil
  v_u := gen_random_uuid();
  v_mv := (select id from public.mietvertrag order by id limit 1);
  insert into public.zahlungen (id, buchungsdatum, betrag, verwendungszweck, mietvertrag_id, kategorie, zugeordneter_monat, ruecklastschrift_gebuehr)
  values (v_u, '2026-02-11', -60, 'RL Test', v_mv, 'Rücklastschrift', '2026-02', 3.5);
  v_r := public.zahlung_aufteilung_speichern(v_u, jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -40, 'mietvertrag_id', v_mv, 'kategorie', 'Rücklastschrift'),
    jsonb_build_object('id', gen_random_uuid(), 'betrag', -20, 'mietvertrag_id', v_mv, 'kategorie', 'Rücklastschrift')), null, true);
  v_a := (v_r->>'aufteilung_id')::uuid;
  assert (select sum(ruecklastschrift_gebuehr) from public.zahlungen where aufteilung_id = v_a) = 3.5
     and (select count(*) from public.zahlungen where aufteilung_id = v_a and ruecklastschrift_gebuehr > 0) = 1, '16 Gebühr einmal';
  perform public.zahlung_aufteilung_aufheben(v_u, 1, true);
  assert (select ruecklastschrift_gebuehr from public.zahlungen where id = v_u) = 3.5, '16 Gebühr zurück';

  -- 17) Das Protokoll lässt sich nicht von außen schreiben
  begin
    perform public.zahlung_aufteilung_protokoll('zahlung_aufgeteilt', gen_random_uuid(), '{}'::jsonb);
    assert false, '17 Protokoll von außen ging durch';
  exception when raise_exception then
    get stacked diagnostics v_fehler = message_text;
    assert v_fehler like 'Nur innerhalb%', '17 Meldung: ' || v_fehler;
  end;

  raise exception 'TEST-OK: %', v_ergebnis;
end $$;
