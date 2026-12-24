-- Integrationstest „Zähler mit eigener Identität“ (Migration 20261223180000), 23.12.2026.
--
-- Läuft in einer Transaktion, die am Ende zurückgerollt wird; legt ein eigenes Testobjekt an und berührt keinen Bestand.
-- Erfolg meldet die Ausnahme „TEST-OK: …“. Aufruf wie bei zahlung_aufteilen.sql:
--   { echo "begin;"; cat supabase/tests/zaehler.sql; echo "rollback;"; } > .tmp/lauf.sql
--   supabase db query --linked -f .tmp/lauf.sql
-- Vor dem Einspielen: begin; Migration ohne begin/commit; Test; rollback.
--
-- K1–K3 stellen die Kundenmeldungen nach: Einzug am 17.04., Zählerwechsel am 18.04., Nummer mit und ohne Leerzeichen.

create temporary table zt (name text primary key, id uuid) on commit drop;
grant all on zt to authenticated;
insert into zt values ('objekt', gen_random_uuid()), ('e1', gen_random_uuid()), ('e2', gen_random_uuid()), ('e3', gen_random_uuid()), ('e4', gen_random_uuid()),
  ('v_alt', gen_random_uuid()), ('v_neu', gen_random_uuid()), ('v3', gen_random_uuid()),
  ('admin', (select user_id from public.user_roles where role = 'admin' order by user_id limit 1)),
  ('hausmeister', (select user_id from public.user_roles where role = 'hausmeister' order by user_id limit 1)),
  ('fremd', gen_random_uuid());
insert into public.immobilien (id, name, adresse, einheiten_anzahl) select id, 'Testobjekt Zähler', 'Testweg 1', 4 from zt where name = 'objekt';
insert into public.einheiten (id, immobilie_id) select e.id, o.id from zt e, zt o where e.name like 'e_' and o.name = 'objekt';
insert into public.mietvertrag (id, einheit_id, status, start_datum, ende_datum, kaltmiete, betriebskosten)
  select (select id from zt where name = 'v_alt'), id, 'beendet'::public.mietstatus, '2024-03-15'::date, '2026-01-31'::date, 1, 1 from zt where name = 'e1'
  union all select (select id from zt where name = 'v_neu'), id, 'aktiv'::public.mietstatus, '2026-03-15', null, 1, 1 from zt where name = 'e1'
  union all select (select id from zt where name = 'v3'), id, 'aktiv'::public.mietstatus, '2026-01-01', null, 1, 1 from zt where name = 'e3';

create function pg_temp.id(p text) returns uuid language sql as 'select id from zt where name = p';
create function pg_temp.als(p text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p), 'role', 'authenticated', 'email', 'test@example.invalid')::text, true);
  perform set_config('role', 'authenticated', true);
end $f$;
-- Führt einen Befehl aus, der scheitern muss, und gibt die Meldung zurück
create function pg_temp.scheitert(p text) returns text language plpgsql as $f$
declare v text;
begin
  begin execute p; exception when others then get stacked diagnostics v = message_text; return v; end;
  raise exception 'ging durch, sollte scheitern: %', p;
end $f$;
create function pg_temp.ablesung(p_einheit text, p_typ text, p_nr text, p_stand numeric, p_datum date, p_quelle text default 'manuell', p_vertrag text default null) returns uuid language sql as $f$
  insert into public.zaehlerstand_historie (einheit_id, zaehler_typ, zaehler_nummer, stand, datum, quelle, mietvertrag_id)
  values (pg_temp.id(p_einheit), p_typ, p_nr, p_stand, p_datum, p_quelle, pg_temp.id(p_vertrag)) returning id $f$;

do $$
declare
  v_r jsonb; v_a uuid; v_b uuid; v_c uuid; v_t text; v_e record; v_z record; v_h uuid; v_ergebnis text := '';
begin
  -- 0) Dieselben Beispiele prüft src/utils/zaehler.test.ts für die Fassung in TypeScript (_shared/zaehler.ts)
  for v_z in select b ->> 0 as roh, b ->> 1 as norm from jsonb_array_elements($norm$[
    ["07 DWZ03 3147 7484", "07DWZ0331477484"], [" 07 dwz03\u00a03147\u200b7484 ", "07DWZ0331477484"], ["8\tDEL23\n4716", "8DEL234716"],
    ["0123", "0123"], ["8 TLM17 9013 - links", "8TLM179013-LINKS"], ["12.3", "12.3"], ["zähler-ß1", "ZÄHLER-ß1"], ["\u202f\u2060\ufeff", null], ["", null], [null, null]
  ]$norm$::jsonb) b loop
    assert public.zaehlernummer_norm(v_z.roh) is not distinct from v_z.norm, '0 Normalisierung: ' || coalesce(v_z.roh, 'null');
  end loop;
  for v_z in select b ->> 0 as quelle, b ->> 1 as anlass from jsonb_array_elements($anlass$[
    ["Übergabe (Einzug)", "einzug"], ["Übergabe (Auszug)", "auszug"], ["einzug", "einzug"], ["auszug", "auszug"],
    ["Zählerwechsel (Ausbau)", "ausbau"], ["Zählerwechsel (Einbau)", "einbau"], ["manuell", null], [null, null]
  ]$anlass$::jsonb) b loop
    assert public.zaehlerablesung_anlass(v_z.quelle) is not distinct from v_z.anlass, '0 Anlass: ' || coalesce(v_z.quelle, 'null');
  end loop;

  perform pg_temp.als('admin');

  -- 1) Die erste Ablesung legt den Zähler an und zieht Nummer, Stand und Datum an die Einheit
  perform pg_temp.ablesung('e1', 'kaltwasser', '8 DEL23 47164356', 73.084, '2025-01-03');
  select * into v_e from public.einheiten where id = pg_temp.id('e1');
  assert v_e.kaltwasser_zaehler = '8 DEL23 47164356' and v_e.kaltwasser_stand_aktuell = 73.084 and v_e.kaltwasser_stand_datum = '2025-01-03', '1 Spiegel';
  select id into v_a from public.zaehler where einheit_id = pg_temp.id('e1') and zaehler_typ = 'kaltwasser';

  -- 2) Dieselbe Nummer anders geschrieben ist derselbe Zähler, führend bleibt seine Schreibweise
  perform pg_temp.ablesung('e1', 'kaltwasser', E'8DEL23\u00a04716 4356', 197.57, '2026-01-31', 'Übergabe (Auszug)', 'v_alt');
  assert (select count(*) from public.zaehler where einheit_id = pg_temp.id('e1')) = 1, '2 kein zweiter Zähler';
  assert (select count(distinct zaehler_nummer) from public.zaehlerstand_historie where zaehler_id = v_a) = 1, '2 eine Schreibweise';
  assert (select kaltwasser_auszug from public.mietvertrag where id = pg_temp.id('v_alt')) = 197.57, '2 Auszug am Vertrag';

  -- K1) Einzugsprotokoll vom 17.04. bei Mietbeginn 15.03.: Ablesung mit Übergabetag und Zähler, Vertrag folgt
  v_h := pg_temp.ablesung('e1', 'kaltwasser', '8 DEL23 47164356', 198.01, '2026-04-17', 'Übergabe (Einzug)', 'v_neu');
  assert (select kaltwasser_einzug from public.mietvertrag where id = pg_temp.id('v_neu')) = 198.01, 'K1 Vertrag';
  assert (select datum from public.zaehlerstand_historie where id = v_h) = '2026-04-17', 'K1 Datum bleibt Übergabetag';

  -- 3) Dieselbe Übergabe noch einmal: keine zweite Zeile
  v_t := pg_temp.scheitert(format($q$insert into public.zaehlerstand_historie (einheit_id, zaehler_typ, zaehler_nummer, stand, datum, quelle, mietvertrag_id)
    values (%L, 'kaltwasser', '8DEL2347164356', 198.01, '2026-04-17', 'Übergabe (Einzug)', %L)$q$, pg_temp.id('e1'), pg_temp.id('v_neu')));
  assert v_t like '%zaehlerstand_historie_ohne_dubletten%', '3 Dublette: ' || v_t;

  -- K2) Zählerwechsel am 18.04.
  v_r := public.zaehler_wechseln(v_a, '07 DWZ03 31477352', '2026-04-18', 198.066, 0.05);
  v_b := (v_r ->> 'zaehler_id')::uuid;
  select * into v_e from public.einheiten where id = pg_temp.id('e1');
  assert v_e.kaltwasser_zaehler = '07 DWZ03 31477352' and v_e.kaltwasser_stand_aktuell = 0.05 and v_e.kaltwasser_stand_datum = '2026-04-18', 'K2 Übersicht zeigt den neuen Zähler';
  assert (select status = 'ausgebaut' and ausgebaut_am = '2026-04-18' from public.zaehler where id = v_a), 'K2 alter Zähler ausgebaut';
  assert (select count(*) from public.zaehlerstand_historie where zaehler_id = v_a) = 4 and (select count(*) from public.zaehlerstand_historie where zaehler_id = v_b) = 1, 'K2 Ablesungen';
  assert (select kaltwasser_einzug from public.mietvertrag where id = pg_temp.id('v_neu')) = 198.01, 'K2 Einzugsstand unberührt';

  -- 4) Derselbe Aufruf ein zweites Mal (Doppelklick): nichts Neues
  v_r := public.zaehler_wechseln(v_a, '07DWZ0331477352', '2026-04-18', 198.066, 0.05);
  assert (v_r ->> 'bereits')::boolean and (select count(*) from public.zaehler where einheit_id = pg_temp.id('e1') and zaehler_typ = 'kaltwasser') = 2, '4 wiederholt';

  -- K2b) Alter Stand nachgetragen, alter Weg (Nummer an der Einheit zurückgedreht): Die Übersicht bleibt beim neuen Zähler
  update public.einheiten set kaltwasser_zaehler = '8 DEL23 47164356' where id = pg_temp.id('e1');
  perform pg_temp.ablesung('e1', 'kaltwasser', '8 DEL23 47164356', 150, '2025-08-01');
  select * into v_e from public.einheiten where id = pg_temp.id('e1');
  assert v_e.kaltwasser_zaehler = '07 DWZ03 31477352' and v_e.kaltwasser_stand_aktuell = 0.05, 'K2b nachgetragen: ' || v_e.kaltwasser_zaehler;
  assert (select zaehler_id from public.zaehlerstand_historie where stand = 150 and einheit_id = pg_temp.id('e1')) = v_a, 'K2b am alten Zähler';

  -- K3) Nummer in der Historie berichtigt (alter Weg): überall gleich, derselbe Zähler
  update public.zaehlerstand_historie set zaehler_nummer = '07 DWZ03 3147 7352' where zaehler_id = v_b;
  assert (select kaltwasser_zaehler from public.einheiten where id = pg_temp.id('e1')) = '07 DWZ03 3147 7352', 'K3 Übersicht';
  assert (select id from public.zaehler where nummer = '07 DWZ03 3147 7352' and einheit_id = pg_temp.id('e1')) = v_b, 'K3 dieselbe ID';
  -- … und über die Funktion, mit allen Ablesungen des Zählers
  v_r := public.zaehlernummer_korrigieren(v_a, '8 DEL23 4716 4356');
  assert (v_r ->> 'ablesungen')::int = 5 and (select count(*) from public.zaehlerstand_historie where zaehler_nummer = '8 DEL23 4716 4356') = 5, 'K3 alle Ablesungen';
  assert (select kaltwasser_zaehler from public.einheiten where id = pg_temp.id('e1')) = '07 DWZ03 3147 7352', 'K3 Übersicht unberührt vom alten Zähler';
  assert (public.zaehlernummer_korrigieren(v_a, '8 DEL23 4716 4356') ->> 'geaendert')::boolean = false, 'K3 wiederholt';

  -- 5) Später erfasste Ablesung: neuer aktueller Stand, Einzugsstand bleibt
  perform pg_temp.ablesung('e1', 'kaltwasser', '07DWZ0331477352', 12.5, '2026-08-01');
  assert (select kaltwasser_stand_aktuell from public.einheiten where id = pg_temp.id('e1')) = 12.5
     and (select kaltwasser_einzug from public.mietvertrag where id = pg_temp.id('v_neu')) = 198.01, '5 Einzug bleibt';

  -- 6) Einzugsablesung korrigiert: Vertrag folgt; Protokoll hält den alten Wert
  update public.zaehlerstand_historie set stand = 198.018 where id = v_h;
  assert (select kaltwasser_einzug from public.mietvertrag where id = pg_temp.id('v_neu')) = 198.018, '6 Vertrag folgt';
  perform set_config('role', 'postgres', true);
  assert exists (select 1 from public.activity_logs where action = 'zaehlerablesung_geaendert' and details ->> 'ablesung_id' = v_h::text and (details -> 'vorher' ->> 'stand')::numeric = 198.01), '6 Protokoll';
  perform pg_temp.als('admin');

  -- 7) Zeitraum: Eine Ablesung nach dem Ausbau oder vor dem Einbau wird abgelehnt
  assert pg_temp.scheitert($q$select pg_temp.ablesung('e1', 'kaltwasser', '8DEL2347164356', 199, '2026-06-01')$q$) like '%wurde am 18.04.2026 ausgebaut%', '7 nach Ausbau';
  assert pg_temp.scheitert($q$select pg_temp.ablesung('e1', 'kaltwasser', '07DWZ0331477352', 0.01, '2026-04-01')$q$) like '%erst am 18.04.2026 eingebaut%', '7 vor Einbau';

  -- 8) Unbekannte Nummer: nicht deuten, sondern ablehnen — an der Einheit wie bei der Ablesung
  assert pg_temp.scheitert(format($q$update public.einheiten set kaltwasser_zaehler = 'NEU 1' where id = %L$q$, pg_temp.id('e1'))) like '%an diesem Platz neu%', '8 Einheit';
  assert pg_temp.scheitert($q$select pg_temp.ablesung('e1', 'kaltwasser', 'NEU 1', 5, '2026-09-01')$q$) like '%an diesem Platz noch nicht%', '8 Ablesung';
  assert pg_temp.scheitert(format($q$update public.einheiten set kaltwasser_zaehler = null where id = %L$q$, pg_temp.id('e1'))) like '%nicht leeren%', '8 leeren';

  -- 9) Zweiter Wechsel mit Ablesungen nach dem Wechseltag: erst nachfragen, dann umhängen
  v_r := public.zaehler_wechseln(v_b, 'Z-3', '2026-07-01', 10, 0);
  assert v_r ->> 'konflikt' = 'spaetere_ablesungen' and jsonb_array_length(v_r -> 'ablesungen') = 1, '9 Konflikt: ' || v_r::text;
  assert (select count(*) from public.zaehler where einheit_id = pg_temp.id('e1') and zaehler_typ = 'kaltwasser') = 2, '9 nichts geschrieben';
  v_r := public.zaehler_wechseln(v_b, 'Z-3', '2026-07-01', 10, 0, true);
  v_c := (v_r ->> 'zaehler_id')::uuid;
  assert (select zaehler_id from public.zaehlerstand_historie where stand = 12.5 and einheit_id = pg_temp.id('e1')) = v_c, '9 umgehängt';
  assert (select count(*) from public.zaehlerstand_historie where einheit_id = pg_temp.id('e1') and zaehler_typ = 'kaltwasser') = 9, '9 nichts verloren';
  assert (select count(*) from public.zaehler where einheit_id = pg_temp.id('e1') and zaehler_typ = 'kaltwasser' and status = 'eingebaut') = 1, '9 einer eingebaut';

  -- 10) Zurücknehmen erst ohne weitere Ablesungen
  assert pg_temp.scheitert(format('select public.zaehlerwechsel_zuruecknehmen(%L)', v_c)) like '%weitere Ablesung%', '10 Sperre';
  perform public.zaehlerablesung_loeschen((select id from public.zaehlerstand_historie where stand = 12.5 and zaehler_id = v_c));
  v_r := public.zaehlerwechsel_zuruecknehmen(v_c);
  assert (v_r ->> 'zaehler_id')::uuid = v_b and (select kaltwasser_zaehler from public.einheiten where id = pg_temp.id('e1')) = '07 DWZ03 3147 7352', '10 wieder eingebaut';
  assert (select quelle from public.zaehlerstand_historie where zaehler_id = v_b and stand = 10) = 'manuell', '10 Stand bleibt als Ablesung';

  -- 11) Plausibilität in der Datenbank
  assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, 'X', '2099-01-01')$q$, v_b)) like '%Zukunft%', '11 Zukunft';
  assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, '07dwz03 31477352', '2026-09-01')$q$, v_b)) like '%nur anders geschrieben%', '11 gleiche Nummer';
  assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, 'X', '2026-09-01', -1)$q$, v_b)) like '%negativ%', '11 negativ';
  assert pg_temp.scheitert($q$select pg_temp.ablesung('e1', 'kaltwasser', '07DWZ0331477352', -1, '2026-09-01')$q$) like '%stand_nicht_negativ%', '11 Ablesung negativ';
  assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, '8DEL2347164356', '2026-09-01')$q$, v_b)) like '%hier schon Ablesungen%', '11 früherer Zähler';
  v_ergebnis := v_ergebnis || 'Einheit 1 ok; ';

  -- 12) Nummer trägt schon ein anderer Zähler: erst Konflikt, dann zusammenführen ohne Verlust
  perform pg_temp.ablesung('e2', 'warmwasser', '06 DWZ03 3154 7905', 0.049, '2026-05-08');
  select id into v_a from public.zaehler where einheit_id = pg_temp.id('e2');
  v_r := public.zaehler_wechseln(v_a, '9 DWZ03 3154 7905', '2026-10-01', null, 0.148);
  v_b := (v_r ->> 'zaehler_id')::uuid;
  v_r := public.zaehlernummer_korrigieren(v_a, '9 DWZ03 31547905');
  assert v_r ->> 'konflikt' = 'nummer_vorhanden' and (v_r ->> 'zaehler_id')::uuid = v_b, '12 Konflikt';
  v_r := public.zaehlernummer_korrigieren(v_a, '9 DWZ03 3154 7905', true);
  assert (v_r ->> 'zaehler_id')::uuid = v_b and (select count(*) from public.zaehler where einheit_id = pg_temp.id('e2')) = 1
     and (select count(*) from public.zaehlerstand_historie where zaehler_id = v_b) = 2, '12 zusammengeführt';
  assert (select warmwasser_stand_aktuell from public.einheiten where id = pg_temp.id('e2')) = 0.148, '12 Stand';

  -- 13) Früheren Zähler nachtragen, ohne den eingebauten anzufassen
  perform pg_temp.ablesung('e2', 'strom', 'NEU-S', 3730, '2026-12-15');
  select id into v_a from public.zaehler where einheit_id = pg_temp.id('e2') and zaehler_typ = 'strom';
  v_r := public.zaehler_frueheren_nachtragen(v_a, 'ALT-S', '2025-10-17', 120060);
  assert (select strom_zaehler from public.einheiten where id = pg_temp.id('e2')) = 'NEU-S' and (select eingebaut_am from public.zaehler where id = v_a) = '2025-10-17', '13 nachgetragen';
  perform pg_temp.ablesung('e2', 'strom', 'ALT-S', 117475.2, '2024-11-29');
  assert (select strom_stand_aktuell from public.einheiten where id = pg_temp.id('e2')) = 3730, '13 alter Stand ändert nichts';
  assert (public.zaehler_frueheren_nachtragen(v_a, 'alt-s', '2025-10-17', 120060) ->> 'bereits')::boolean, '13 wiederholt';

  -- 14) Ein-/Auszugsstand über die Vertragsansicht: Tag und Zähler, zweite Korrektur ändert dieselbe Ablesung
  update public.einheiten set gas_zaehler = 'G-1' where id = pg_temp.id('e3');
  v_r := public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'gas', 'einzug', 1000, '2026-01-20');
  assert (v_r ->> 'neu')::boolean and (select gas_einzug from public.mietvertrag where id = pg_temp.id('v3')) = 1000, '14 neu';
  v_r := public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'gas', 'einzug', 1001.5, '2026-01-21');
  assert (v_r ->> 'geaendert')::boolean and (select count(*) from public.zaehlerstand_historie where mietvertrag_id = pg_temp.id('v3')) = 1
     and (select gas_einzug from public.mietvertrag where id = pg_temp.id('v3')) = 1001.5, '14 dieselbe Zeile';
  -- schon von Hand erfasst: verknüpfen statt doppeln
  perform pg_temp.ablesung('e3', 'strom', 'S-1', 500, '2026-01-20');
  v_r := public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'strom', 'einzug', 500, '2026-01-20');
  assert (v_r ->> 'verknuepft')::boolean and (select count(*) from public.zaehlerstand_historie where einheit_id = pg_temp.id('e3') and zaehler_typ = 'strom') = 1, '14 verknüpft';
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'strom', 'einzug', null);
  assert (select strom_einzug from public.mietvertrag where id = pg_temp.id('v3')) is null and (select strom_stand_aktuell from public.einheiten where id = pg_temp.id('e3')) = 500
     and (select quelle = 'manuell' and mietvertrag_id is null from public.zaehlerstand_historie where einheit_id = pg_temp.id('e3') and zaehler_typ = 'strom'), '14 gelöst, die Ablesung bleibt';
  assert pg_temp.scheitert(format($q$select public.vertragszaehlerstand_speichern(%L, 'gas', 'einzug', 1, null)$q$, pg_temp.id('v3'))) like '%Tag der Ablesung%', '14 ohne Tag';

  -- 15) Am Wechseltag ist der Zähler nicht eindeutig: nachfragen statt raten
  select id into v_a from public.zaehler where einheit_id = pg_temp.id('e3') and zaehler_typ = 'gas';
  perform public.zaehler_wechseln(v_a, 'G-2', '2026-06-01', 1100, 0);
  assert pg_temp.scheitert(format($q$select public.vertragszaehlerstand_speichern(%L, 'gas', 'auszug', 1100, '2026-06-01')$q$, pg_temp.id('v3'))) like '%nicht eindeutig%', '15 Wechseltag';
  v_r := public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'gas', 'auszug', 1100, '2026-06-01', v_a);
  assert (v_r ->> 'zaehler_id')::uuid = v_a, '15 gewählt';
  -- an anderen Tagen wählt die Datenbank den damals eingebauten
  v_r := public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'gas', 'auszug', 1090, '2026-05-20');
  assert (v_r ->> 'zaehler_id')::uuid = v_a, '15 damals eingebaut';

  -- 16) Einzugsablesung gelöscht: Vertrag zeigt „nicht erfasst“, nicht den alten Wert
  perform public.zaehlerablesung_loeschen((select id from public.zaehlerstand_historie where mietvertrag_id = pg_temp.id('v3') and quelle = 'einzug'));
  assert (select gas_einzug from public.mietvertrag where id = pg_temp.id('v3')) is null, '16 gelöscht';
  v_ergebnis := v_ergebnis || 'Vertrag ok; ';

  -- 17) Hausanschluss mit zweitem Zähler
  insert into public.zaehlerstand_historie (immobilie_id, zaehler_typ, zaehler_nummer, stand, datum, quelle) values (pg_temp.id('objekt'), 'wasser_2', '8 TLM17 9013 - links', 3785, '2026-11-17', 'manuell');
  select id into v_a from public.zaehler where immobilie_id = pg_temp.id('objekt') and zaehler_typ = 'wasser_2';
  perform public.zaehler_wechseln(v_a, '8 TLM26 0382 - links', '2026-11-18', null, 0);
  assert (select allgemein_wasser_zaehler_2 = '8 TLM26 0382 - links' and allgemein_wasser_stand_2 = 0 and allgemein_wasser_datum_2 = '2026-11-18' from public.immobilien where id = pg_temp.id('objekt')), '17 Hausanschluss';

  -- 18) Stand direkt an die Einheit geschrieben (alte Masken): Ablesung des eingebauten Zählers
  update public.einheiten set gas_stand_aktuell = 7, gas_stand_datum = '2026-07-01' where id = pg_temp.id('e3');
  assert (select z.nummer from public.zaehlerstand_historie h join public.zaehler z on z.id = h.zaehler_id where h.einheit_id = pg_temp.id('e3') and h.stand = 7) = 'G-2', '18 direkt';

  -- 19) Rechte: Hausmeister erfasst, berichtigt die Nummer und wechselt; Admin-Vorgänge und Umhängen nicht
  if pg_temp.id('hausmeister') is not null then
    perform pg_temp.als('hausmeister');
    perform pg_temp.ablesung('e4', 'kaltwasser', 'H-1', 10, '2026-05-01');
    select id into v_a from public.zaehler where einheit_id = pg_temp.id('e4');
    perform public.zaehlernummer_korrigieren(v_a, 'H - 1');
    assert (select zaehler_nummer from public.zaehlerstand_historie where zaehler_id = v_a) = 'H - 1' and (select kaltwasser_zaehler from public.einheiten where id = pg_temp.id('e4')) = 'H - 1', '19 Nummer';
    v_r := public.zaehler_wechseln(v_a, 'H-2', '2026-05-10', 11, 0);
    assert v_r ? 'zaehler_id', '19 Wechsel';
    assert pg_temp.scheitert(format('select public.zaehlerwechsel_zuruecknehmen(%L)', v_r ->> 'zaehler_id')) like '%nur Admins%', '19 Zurücknehmen';
    assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, 'H-3', '2026-05-10', null, null, true)$q$, v_r ->> 'zaehler_id')) like '%nur Admins%', '19 Umhängen';
    assert pg_temp.scheitert(format($q$select public.vertragszaehlerstand_speichern(%L, 'gas', 'einzug', 1, '2026-01-01')$q$, pg_temp.id('v3'))) like '%nur Admins%', '19 Vertrag';
    assert pg_temp.scheitert(format($q$update public.zaehlerstand_historie set stand = 99 where zaehler_id = %L$q$, v_a)) like '%nur das Datum%', '19 Stand ändern';
    -- Review 23.12.2026: Über eine Ablesung ließ sich der Vertrag fortschreiben
    assert pg_temp.scheitert(format($q$insert into public.zaehlerstand_historie (einheit_id, zaehler_typ, stand, datum, quelle, mietvertrag_id) values (%L, 'gas', 999, '2026-12-01', 'einzug', %L)$q$, pg_temp.id('e3'), pg_temp.id('v3'))) like '%nur die Verwaltung%', '19 Vertrag über Ablesung';
    assert pg_temp.scheitert(format($q$insert into public.zaehlerstand_historie (einheit_id, zaehler_typ, stand, datum, quelle, protokoll_pfad) values (%L, 'kaltwasser', 20, '2026-12-01', 'manuell', 'x')$q$, pg_temp.id('e4'))) like '%nur die Verwaltung%', '19 Protokollpfad';
    -- Derselbe Wechsel noch einmal: fehlende Stände ergänzen, vorhandene nicht ersetzen
    v_r := public.zaehler_wechseln((v_r ->> 'zaehler_id')::uuid, 'H-4', '2026-05-20');
    v_r := public.zaehler_wechseln((v_r ->> 'alter_zaehler_id')::uuid, 'H-4', '2026-05-20', 3, 0.5);
    assert (v_r ->> 'bereits')::boolean and (select count(*) = 2 from public.zaehlerstand_historie where einheit_id = pg_temp.id('e4') and datum = '2026-05-20'), '19 Stände ergänzt';
    assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, 'H-4', '2026-05-20', 4, 0.5)$q$, v_r ->> 'alter_zaehler_id')) like '%schon mit dem Stand 3 erfasst%', '19 anderer Stand';
  end if;

  -- 19b) Vertrag weicht von seiner Ablesung ab: Nummer oder Tag berichtigen lässt ihn stehen, ein neuer Stand nicht
  perform pg_temp.als('admin');
  v_r := public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'gas', 'einzug', 5, '2026-06-20');
  perform set_config('role', 'postgres', true);
  update public.mietvertrag set gas_einzug = 5.5 where id = pg_temp.id('v3');
  perform pg_temp.als('admin');
  perform public.zaehlernummer_korrigieren((v_r ->> 'zaehler_id')::uuid, (select z.nummer || ' ' || 'x' from public.zaehler z where z.id = (v_r ->> 'zaehler_id')::uuid));
  update public.zaehlerstand_historie set datum = '2026-06-21' where id = (v_r ->> 'ablesung_id')::uuid;
  assert (select gas_einzug = 5.5 from public.mietvertrag where id = pg_temp.id('v3')), '19b Vertrag bleibt';
  update public.zaehlerstand_historie set stand = 6 where id = (v_r ->> 'ablesung_id')::uuid;
  assert (select gas_einzug = 6 from public.mietvertrag where id = pg_temp.id('v3')), '19b Vertrag folgt';
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'gas', 'einzug', null);
  assert (select gas_einzug is null from public.mietvertrag where id = pg_temp.id('v3'))
     and (select mietvertrag_id is null and stand = 6 and quelle = 'manuell' from public.zaehlerstand_historie where id = (v_r ->> 'ablesung_id')::uuid), '19b gelöst statt gelöscht';

  -- 19c) Review 24.12.2026, auf einer frischen Einheit je Fall
  perform set_config('role', 'postgres', true);
  insert into zt values ('e5', gen_random_uuid()), ('e6', gen_random_uuid()), ('e7', gen_random_uuid()), ('v5', gen_random_uuid()), ('v6', gen_random_uuid());
  insert into public.einheiten (id, immobilie_id) select e.id, pg_temp.id('objekt') from zt e where e.name in ('e5', 'e6', 'e7');
  insert into public.mietvertrag (id, einheit_id, status, start_datum, kaltmiete, betriebskosten, kaltwasser_einzug)
    values (pg_temp.id('v5'), pg_temp.id('e5'), 'aktiv', '2026-01-01', 1, 1, 60), (pg_temp.id('v6'), pg_temp.id('e5'), 'aktiv', '2026-01-01', 1, 1, null);
  perform pg_temp.als('admin');
  -- Wert steht nur am Vertrag: Entfernen hinterlässt eine Spur
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v5'), 'kaltwasser', 'einzug', null);
  perform set_config('role', 'postgres', true);
  assert (select count(*) = 1 from public.activity_logs where action = 'vertragszaehlerstand_ersetzt' and details ->> 'mietvertrag_id' = pg_temp.id('v5')::text and (details ->> 'vorher')::numeric = 60), '19c Spur';
  -- Vertrag weicht ab: Speichern des unveränderten Stands gilt trotzdem
  perform pg_temp.als('admin');
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v5'), 'kaltwasser', 'einzug', 50, '2026-01-10');
  perform set_config('role', 'postgres', true); update public.mietvertrag set kaltwasser_einzug = 60 where id = pg_temp.id('v5'); perform pg_temp.als('admin');
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v5'), 'kaltwasser', 'einzug', 50, '2026-01-10');
  assert (select kaltwasser_einzug = 50 from public.mietvertrag where id = pg_temp.id('v5')), '19c bestätigter Stand gilt';
  -- Zwei Verträge mit derselben Ablesung: beide lassen sich löschen, die Stände bleiben
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v6'), 'kaltwasser', 'einzug', 50, '2026-01-10');
  perform set_config('role', 'postgres', true);
  delete from public.mietvertrag where id in (pg_temp.id('v5'), pg_temp.id('v6'));
  assert (select count(*) = 2 from public.zaehlerstand_historie where einheit_id = pg_temp.id('e5') and mietvertrag_id is null), '19c Verträge gelöscht';
  -- Zähler ohne Nummer: über die Ablesung eintragen
  perform pg_temp.als('admin');
  v_a := pg_temp.ablesung('e6', 'strom', null, 5, '2026-01-01');
  update public.zaehlerstand_historie set zaehler_nummer = 'N-1' where id = v_a;
  assert (select strom_zaehler = 'N-1' from public.einheiten where id = pg_temp.id('e6')) and (select count(*) = 1 from public.zaehler where einheit_id = pg_temp.id('e6')), '19c erste Nummer';
  -- A → B, früherer C am selben Tag: Zurücknehmen setzt A wieder ein
  v_a := (select zaehler_id from public.zaehlerstand_historie where id = v_a);
  v_b := (public.zaehler_wechseln(v_a, 'N-2', '2026-04-01') ->> 'zaehler_id')::uuid;
  assert pg_temp.scheitert(format($q$select public.zaehler_frueheren_nachtragen(%L, 'N-0', '2026-04-01')$q$, v_b)) like '%war Zähler N-1 eingebaut%', '19c Ausbautag belegt';
  perform public.zaehler_frueheren_nachtragen(v_b, 'N-0', '2025-12-01');
  perform public.zaehlerwechsel_zuruecknehmen(v_b);
  assert (select strom_zaehler = 'N-1' from public.einheiten where id = pg_temp.id('e6')), '19c richtiger Vorgänger';
  -- A → B → C: A und C sind nicht derselbe Zähler
  v_b := (public.zaehler_wechseln(v_a, 'N-2', '2026-04-01', 10, 0) ->> 'zaehler_id')::uuid;
  perform public.zaehler_wechseln(v_b, 'N-3', '2026-06-01', 7, 0);
  assert pg_temp.scheitert(format($q$select public.zaehlernummer_korrigieren(%L, 'N-3', true)$q$, v_a)) like '%war Zähler N-2 eingebaut%', '19c Zwischenzähler';
  -- Hausmeister: eigener Stand, den die Verwaltung zum Einzugsstand gemacht hat
  perform pg_temp.als('hausmeister');
  v_a := pg_temp.ablesung('e3', 'warmwasser', 'W-9', 5, '2026-05-01');
  update public.zaehlerstand_historie set datum = '2026-05-02' where id = v_a;
  perform pg_temp.als('admin');
  perform public.vertragszaehlerstand_speichern(pg_temp.id('v3'), 'warmwasser', 'einzug', 5, '2026-05-02');
  perform pg_temp.als('hausmeister');
  assert pg_temp.scheitert(format($q$update public.zaehlerstand_historie set datum = '2026-05-03' where id = %L$q$, v_a)) like '%nur die Verwaltung%', '19c Ablesetag des Einzugs';
  perform pg_temp.als('admin');

  -- 20) Ohne Rolle: gar nichts; die Tabelle ist über die Schnittstelle nie beschreibbar
  perform pg_temp.als('fremd');
  assert pg_temp.scheitert(format($q$select public.zaehlernummer_korrigieren(%L, 'X')$q$, v_b)) like '%nur Verwaltung und Hausmeister%', '20 Funktion';
  assert pg_temp.scheitert($q$select pg_temp.ablesung('e2', 'strom', 'NEU-S', 4000, '2026-12-16')$q$) like '%row-level security%', '20 Ablesung';
  perform pg_temp.als('admin');
  assert pg_temp.scheitert($q$update public.zaehler set nummer = 'X'$q$) like '%permission denied%', '20 Tabelle';
  assert pg_temp.scheitert($q$select public.zaehler_protokollieren('x', null, '{}')$q$) like '%permission denied%', '20 Protokoll';
  perform set_config('role', 'anon', true);
  assert pg_temp.scheitert('select count(*) from public.zaehler') like '%permission denied%', '20 anon liest nicht';
  perform set_config('role', 'postgres', true);

  -- 21) Fehler mittendrin: Der Wechsel hinterlässt nichts Halbes
  create function pg_temp.kaputt() returns trigger language plpgsql as 'begin raise exception ''Störung''; end';
  create trigger kaputt before insert on public.zaehlerstand_historie for each row when (new.quelle = 'Zählerwechsel (Einbau)') execute function pg_temp.kaputt();
  perform pg_temp.als('admin');
  select z.id, z.nummer into v_z from public.zaehler z where z.einheit_id = pg_temp.id('e2') and z.zaehler_typ = 'strom' and z.status = 'eingebaut';
  assert pg_temp.scheitert(format($q$select public.zaehler_wechseln(%L, 'S-9', '2026-12-20', 3800, 0)$q$, v_z.id)) like '%Störung%', '21 Störung';
  assert (select strom_zaehler from public.einheiten where id = pg_temp.id('e2')) = v_z.nummer and not exists (select 1 from public.zaehler where nummer = 'S-9')
     and not exists (select 1 from public.zaehlerstand_historie where zaehler_id = v_z.id and stand = 3800), '21 nichts Halbes';
  perform set_config('role', 'postgres', true);
  drop trigger kaputt on public.zaehlerstand_historie;

  -- 22) Einheit gelöscht: Zähler und Ablesungen gehen gemeinsam
  delete from public.einheiten where id = pg_temp.id('e4');
  set constraints all immediate;
  assert not exists (select 1 from public.zaehler where einheit_id = pg_temp.id('e4')), '22 Kaskade';

  -- 23) Invariante: Jede Ablesung trägt die Nummer ihres Zählers
  assert (select count(*) from public.zaehlerstand_historie h join public.zaehler z on z.id = h.zaehler_id
          where (z.immobilie_id = pg_temp.id('objekt') or z.einheit_id in (select id from zt)) and h.zaehler_nummer is distinct from z.nummer) = 0, '23 Nummern';
  v_ergebnis := v_ergebnis || 'Rechte, Störung, Kaskade ok';

  raise exception 'TEST-OK: %', v_ergebnis;
end $$;
