# Bankimport: Abgleich, Idempotenz, Prüfmodus

Stand 17.12.2026. Anlass: Beim erneuten Import älterer Kontoauszüge am 14.12.2026 galten 27 von 242 Buchungen
(März 2026), 329 (1. Halbjahr 2025) und weitere 484 aus drei anderen Dateien als neu. Zusammen waren es 840 Zeilen
mit Buchungstag vor dem 01.12.2026.

## Ursache (aus den Daten belegt)

Die Originaldateien früherer Importe sind nirgends gespeichert. Die Einordnung beruht deshalb auf dem Bestand:
840 Zeilen vom 14.12. gegen 4210 ältere Zeilen, mit derselben Logik wie der neue Import (`gleicheAb`).

| Befund | Zeilen | Bedeutung |
|---|---|---|
| sicher vorhanden (gleich oder anders geschrieben) | 15 | durch den Reimport entstandene Dubletten |
| nicht eindeutig (gleicher Betrag, anderer Tag/Text/IBAN) | 30 | von Hand zu entscheiden |
| ohne jedes Gegenstück | 795 | fehlten vorher im Bestand |

Warum fehlten 795 Buchungen?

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
   schreiben anders: führendes Leerzeichen, Umlaute als Steuerzeichen (`Stra\x1fe`), Kurz- statt Langtext beim
   Abschluss, das eigene Konto statt der Gegenseite. Daraus entstanden die 15 Dubletten. Gleichzeitig galt eine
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
  widersprechende Rechnungsnummern sicher) → gleicher Betrag, Text und Konto an anderem Tag (immer unsicher).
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

Gegenprobe vom 17.12.2026: Die 840 Zeilen vom 14.12., als CSV gegen den heutigen Bestand geprüft, ergeben
840 vorhanden und 0 fehlt. Ein erneuter Import legt also nichts an.

## Auswirkungen und Korrektur der Altdaten

- **Mietkonten:** 16 Verträge. 31 Abgänge zwischen Gesellschaften stehen als Miete oder Kaution am Vertrag. Dadurch
  sind 9.143,74 € gezahlte Miete zu wenig und 11.158,00 € `kaution_ist` zu wenig ausgewiesen (Stand 17.12.2026).
  Mahnungen und die § 543-Prüfung sehen dort einen zu hohen Rückstand.
- **Dubletten:** 13 sichere Dubletten, davon 2 als Miete am selben Vertrag (doppelt gutgeschrieben). Bei 2 weiteren
  weicht die Zuordnung zwischen alt und neu ab.
- **Betriebskosten:** keine Dublette unter den Nebenkosten. 7 Kostenpositionen stammen aus Buchungen vom 14.12., die
  vorher wirklich fehlten. Die einzige Abrechnung 2025 (PDF am 16.12., nicht versandt) betrifft ein anderes Objekt.
- **Auswertungen:** Abschlüsse und Gegenbuchungen der Unterkonten sowie Umbuchungen zwischen den Gesellschaften
  stehen als Nichtmiete im Bestand. Ob Unterkonten überhaupt importiert werden sollen, ist eine fachliche
  Entscheidung (offen).

Das Korrekturverfahren liegt **nicht eingecheckt** unter `.tmp/bankimport-2026-12-17/`: Differenzbericht,
Entscheidungsliste, Sicherung, Korrektur in einer Transaktion mit Prüfung jedes erwarteten Zustands, Rückweg. Ein
Probelauf in einer zurückgerollten Transaktion lief am 17.12.2026 durch. **Ausgeführt wird es nur nach ausdrücklicher
Freigabe.**
