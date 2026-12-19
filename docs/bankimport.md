# Bankimport: Abgleich, Idempotenz, Prüfmodus

Stand 19.12.2026 (Altdaten korrigiert, siehe unten). Anlass: Beim erneuten Import älterer Kontoauszüge am 14.12.2026 galten 27 von 242 Buchungen
(März 2026), 329 (1. Halbjahr 2025) und weitere 484 aus drei anderen Dateien als neu. Zusammen waren es 840 Zeilen
mit Buchungstag vor dem 01.12.2026.

## Ursache (aus den Daten belegt)

Die Originaldateien früherer Importe sind nirgends gespeichert. Die Einordnung beruht deshalb auf dem Bestand:
840 Zeilen vom 14.12. gegen die älteren Zeilen, zuerst mit derselben Logik wie der neue Import (`gleicheAb`), am
18.12.2026 dann die Verdachtsfälle und alle Zeilen mit Vertrag einzeln gegen die vollständigen Konten.

| Befund (nach der Einzelprüfung vom 18.12.2026) | Zeilen | Bedeutung |
|---|---|---|
| echte Dubletten | 15 | 12 Rechnungsabschlüsse, 3 früher von Hand aufgeteilte Zahlungen (695 €) – gelöscht |
| Dublette mit Aufteilung | 1 | 240 € Garagenmiete, am 19.12.2026 bereinigt (siehe Nachtrag) |
| nicht entscheidbar | 1 | 650 € vom 15.08.2025, neue Zeile ohne Verwendungszweck, steht auf Ignorieren |
| echte, vorher fehlende Buchungen | 823 | bleiben |

Die erste Auswertung vom 17.12.2026 nannte 15 / 30 / 795 und lag in Teilen falsch. Zwei der „sicheren“ Dubletten waren
Durchläufe derselben Miete über zwei eigene Konten (…515 → …500 → …501): gleicher Tag, Betrag und Text, aber andere
Gegenseite, also zwei Bankbuchungen. Ebenso waren drei Überträge zu je 500 € und drei Entgelte zu je 6,99 € echt, je
eines pro Unterkonto (500 − 6,99 − 7,69 = 485,32 € Abschlusssaldo auf jedem Konto).

Warum fehlten diese Buchungen?

1. **Kontoumfang.** Die Reimportdateien enthielten mehrere Konten: Darlehens-Unterkonten (189 Rechnungsabschlüsse
   „ABSCHLUSS PER …“, 199 Gegenbuchungen „ZU LASTEN IBAN …“) und Konten anderer Gesellschaften der Gruppe. Diese
   Buchungen gab es im Bestand nie, weil frühere Exporte nur das Hauptkonto enthielten. Ab Januar 2026 enthält auch
   der Tagesimport Abschlüsse und Gegenbuchungen.
2. **Echte Lücken.** 2025 sind 44 Buchungen mit einer IBAN, die im Bestand sonst nie vorkommt, und 208 mit einer
   bekannten IBAN neu (Darlehen, Versicherungen, Gebäudeservice, Betriebskosten). Die Abbuchungen der Darlehenskonten
   für Februar 2025 fehlen bis heute ganz, die für März 2026 fehlten bis zum Reimport.
   Bis zum 27.10.2026 las der Import mit `split('\n')`/`split(';')`. Zeilen mit Zeilenumbruch oder Semikolon im
   Verwendungszweck fielen still weg. Fehler beim Speichern erschienen nur in der Konsole (Commit a77c8b1 und
   früher). Ob eine Lücke vom Kontoumfang eines Exports oder von einem stillen Verlust stammt, lässt sich ohne die
   damaligen Dateien nicht mehr unterscheiden.
3. **Duplikaterkennung zu eng und zu weit zugleich.** Sie verlangte dieselbe IBAN und denselben Text. Ältere Exporte
   schreiben anders: führendes Leerzeichen, Umlaute als Steuerzeichen (`Stra\x1fe`), Kurz- statt Langtext oder ein
   falsches Jahr beim Abschluss. Daraus entstanden 12 Dubletten, 3 weitere aus Zahlungen, die vor der
   Aufteilungsfunktion von Hand zerlegt worden waren. Gleichzeitig galt eine
   gleiche Buchung bis zu fünf Tage daneben still als Duplikat und wurde nicht angelegt. Eine echte zweite Zahlung
   ging so unbemerkt verloren.
4. **Weitere Schwachstellen:** Der Übernahmepfad überschrieb Kategorie und Bezüge einer gleichen Bestandsbuchung.
   `csv_uploads` zählte nur gespeicherte Zeilen. Keine Buchung wusste, aus welchem Import sie stammt. Die
   Sparkassen-Spalte „Auftragskonto“ (das eigene Konto) wurde als Gegen-IBAN gelesen.
5. **Interne Umbuchungen an Mietverträgen.** Weiterleitungen zwischen den Gesellschaften („Mietzinszahlung …“ von
   der Projektentwicklung an die Wohnungsbau) wurden in der Prüfmaske Mietverträgen zugeordnet. Bei den Abgängen
   (Konto der anderen Gesellschaft) senkt das das Gezahlte des Mieters und `kaution_ist`.

## Neue Architektur

```
CSV ─ kontoauszugLesen (Zeilennummer, Grund je nicht lesbarer Zeile, Auftragskonto)
    ─ process-payments (dryRun): gleicheAb gegen Bestand ±5 Tage und zahlungen_aufteilungen
         → duplicates (vorhanden / vorhanden_abweichend, mit Grund)
         → unsicher (Kandidaten, Grund)          ← nie still verworfen, nie still angelegt
         → results  (neu, mit Zuordnungsvorschlag; Gruppenumbuchungen ohne Vertrag)
    ─ Prüfmaske: „Wahrscheinlich schon vorhanden“ nur mit Haken übernehmen
    ─ Übernahme (PaymentManagement.handleApplyAssignments):
         1. csv_uploads anlegen (Status „laeuft“, Prüfsumme, Zählwerte) – scheitert das, wird nichts geschrieben
         2. Bestand neu laden, planeUebernahme (nur sichere Stufen) – inzwischen Angelegtes nicht noch einmal
         3. nur INSERT, je Zeile mit csv_upload_id und import_schluessel (eindeutiger Index) – 23505 = schon vorhanden
         4. Protokoll je Dateizeile in csv_uploads.protokoll, Status verarbeitet / teilweise_fehlgeschlagen
```

- **Eine Regel:** `supabase/functions/_shared/bankabgleich.ts` (`gleicheAb`), genutzt von der Function, der App,
  dem Prüfmodus und dem Skript. Jede Bestandsbuchung wird höchstens einer Dateizeile zugeordnet. Stufen: gleich →
  Aufteilung → Wertstellung → gleicher Tag und Betrag mit anderer Schreibweise (nur eindeutig und ohne
  widersprechende Rechnungsnummern sicher; zwei genannte, verschiedene IBANs sind nie sicher dieselbe Buchung) →
  Summe mehrerer Buchungen desselben Tages und Kontos (immer unsicher, seit 18.12.2026) → gleicher Betrag, Text und Konto an anderem Tag (immer unsicher).
- **Teilzahlungen** (`aufteilung_id` oder Altmarke `SPLIT_GROUP_`) zählen nie als Bankumsatz. Die Originalbuchung
  vertritt ihr Fingerabdruck in `zahlungen_aufteilungen`.
- **Importschlüssel:** SHA-256 über Tag, Cent, IBAN, Text, Name, Auftragskonto und die laufende Nummer gleicher
  Zeilen in der Datei. Zwei echte gleiche Überweisungen bekommen die Nummern 1 und 2. Dieselbe Datei erzeugt
  dieselben Schlüssel. Der Teilindex `zahlungen_import_schluessel_eindeutig` verhindert Dubletten auch bei
  gleichzeitigen Importen.
- **Bestehende Buchungen werden beim Import nie verändert.** Zuordnungen bleiben erhalten.
- Migration `20261217150000_bankimport_protokoll.sql`: `zahlungen.csv_upload_id`, `import_schluessel`,
  `auftragskonto`, `wertstellungsdatum` sowie Prüfsumme, Zählwerte, Protokoll und Abschluss in `csv_uploads`.

## Prüfmodus (schreibt nichts)

- **App:** Zahlungen → Import → „Bankdateien abgleichen (ohne Speichern)“ (`BankabgleichPruefung.tsx`). Man wählt
  eine oder mehrere CSV-Dateien und erhält je Datei: fehlt, vorhanden, anders geschrieben, nicht eindeutig,
  möglicherweise doppelt (zweite gleichartige Buchung im Bestand), nur im Bestand, nicht lesbar. Der
  Differenzbericht lässt sich als CSV exportieren. Die Logik steht in `src/utils/bankabgleichBericht.ts`.
- **Skript:** `npx vite-node scripts/bankabgleich-pruefen.ts -- --bestand abzug.json --bericht bericht.csv a.csv b.csv`.
  Der Abzug muss den Dateizeitraum ±5 Tage abdecken, sonst bricht das Skript ab.

Gegenprobe vom 18.12.2026, nach der Korrektur: Die 840 Zeilen vom 14.12. gegen den heutigen Bestand ergeben
825 vorhanden, 8 anders geschrieben, 7 nicht eindeutig und 0 neu. Auch die gelöschten Dubletten kommen also nicht
unbemerkt zurück.

## Korrektur der Altdaten (ausgeführt am 18.12.2026)

- **15 Dubletten gelöscht.** Die ältere Zeile blieb jeweils mit ihrer Zuordnung stehen.
- **38 Umbuchungen zwischen eigenen Konten vom Vertrag gelöst** und auf „Ignorieren“ gesetzt. Es sind nur Zeilen vom
  14.12.2026. Ältere, von Hand gemachte Zuordnungen blieben unverändert. Steht ein älterer Zugang am Vertrag
  (z. B. „Mietzahlung Januar 2025“), blieb der passende Abgang vom 14.12. ebenfalls stehen: Beide heben sich auf.
- **Regel dahinter:** Am Vertrag zählt, was der Mieter gezahlt hat. Eine Umbuchung darf nur paarweise stehen oder gar
  nicht. Wer nur den Abgang löst, schreibt die Miete doppelt gut. Genau das hätte die erste Fassung der Korrektur vom
  17.12.2026 bei sieben Verträgen getan; sie wurde nicht ausgeführt.
- **Wirkung:** Der Saldo von 10 Mietkonten und `kaution_ist` von 6 Verträgen haben sich geändert, gerechnet mit
  `berechneMietkontostand`. Keine Forderung und keine andere Zahlung hat sich verändert.
- **Betriebskosten:** keine betroffene Kostenposition.
- **Sicherung:** Schema `sicherung`, Tabellen `bankimport_20261218_zahlungen` (75 Zeilen) und `_mietvertrag` (16), über
  die API nicht erreichbar. Der Rückweg liegt nicht eingecheckt unter `.tmp/bankimport-2026-12-17/03_rueckgaengig.sql`.
  Protokoll in `activity_logs`, Aktion `bankimport_korrektur_20261218`.

**Nachtrag 19.12.2026 (ausgeführt):**

- **Garagenzahlung 240 € vom 09.01.2025:** Dublette gelöscht, der Umsatz ist über „Zahlung aufteilen“ zerlegt: 80 € als
  Miete Januar 2025, 160 € für November und Dezember 2024 auf „Ignorieren“, weil das Mietkonto erst im Januar 2025
  beginnt. Der Rückstand steigt dadurch von 320 € auf 480 €. Sicherung: `sicherung.garage_20261219_zahlungen`.
- **Abschlussumbuchung 1.170,13 € vom 30.09.2026** (Import vom 02.10.2026) stand als Miete an einem Vertrag: gelöst, auf
  „Ignorieren“. Das Guthaben sinkt von 1.190,10 € auf 19,97 €. Sicherung: `sicherung.umbuchung_20261219_zahlungen`.
  Ursache: Der Import erkannte eine Umbuchung nur, wenn das Gegenkonto ein Auftragskonto derselben Datei war. Jetzt
  erkennt `istKontoabschluss` „ABSCHLUSS PER …“, „ZU LASTEN IBAN …“ und „ABSCHLUSSUMBUCHUNG“ am Banktext.
- **Darlehens-Unterkonten werden weiter importiert** (Entscheidung 19.12.2026): Ein Filter ließe Buchungen unbemerkt weg.
  Keine dieser Zeilen hängt an Vertrag, Objekt oder Kostenposition.
- Protokoll in `activity_logs`, Aktion `bankimport_korrektur_20261219`.
