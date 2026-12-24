# Zählerverwaltung

Stand 23.12.2026. Verbindlich für alles, was Zähler, Ablesungen, Ein- und Auszugsstände oder Verbräuche berührt.

## Modell

| Was | Wo | Regel |
|---|---|---|
| Zähler (Gerät) | `zaehler` | Die **ID** ist die Identität, die Nummer nur eine Eigenschaft. Je Platz (Einheit bzw. Hausanschluss) und Art höchstens einer `eingebaut`, beliebig viele `ausgebaut`. |
| Ablesung | `zaehlerstand_historie` | Gehört über `zaehler_id` (Pflicht) zu genau einem Zähler. `quelle` nennt den Anlass, `mietvertrag_id` und `protokoll_pfad` den Bezug. |
| Ein-/Auszugsstand | Ablesung mit Vertrag und Anlass | `mietvertrag.<art>_einzug/_auszug` ist nur ein Spiegel. Ohne Ablesung bleibt der alte Wert stehen; die Oberfläche sagt dann „Ablesedatum nicht hinterlegt“. |
| Nummer, Stand, Datum in der Übersicht | `einheiten.*`, `immobilien.allgemein_*` | Spiegel des eingebauten Zählers und seiner jüngsten Ablesung, per Trigger. Nie selbst schreiben. |

Nummern gelten als gleich, wenn sie sich nur in Leerzeichen, unsichtbaren Zeichen oder Groß-/Kleinschreibung
unterscheiden. Führende Nullen, Bindestriche und Punkte zählen. Zusammengeführt wird nie automatisch.
Regel in SQL (`zaehlernummer_norm`) und TypeScript (`normalisiereZaehlernummer`), ein Test vergleicht beide.

## Vorgänge

Drei verschiedene Dinge, die früher ein einziges Textfeld waren:

| Vorgang | Weg | Wirkung |
|---|---|---|
| Nummer berichtigen | `zaehlernummer_korrigieren` | dasselbe Gerät, neue Schreibweise in Übersicht und Historie |
| Ablesung berichtigen | die Zeile in der Historie | Vertragswert, Übersicht und Verbrauch folgen |
| Zähler wechseln | `zaehler_wechseln` | altes Gerät ausgebaut (Ausbaustand), neues eingebaut (Einbaustand); alte Ablesungen bleiben beim alten |
| Wechsel zurücknehmen | `zaehlerwechsel_zuruecknehmen` | nur, solange am neuen Gerät nichts abgelesen ist |
| Früheren Zähler nachtragen | `zaehler_frueheren_nachtragen` | ein Gerät vor dem heutigen, ohne dieses zu ändern |
| Ein-/Auszugsstand setzen | `vertragszaehlerstand_speichern` | Ablesung mit Datum am Zähler, der an diesem Tag eingebaut war |

Ein- und Auszugsstände darf nur die Verwaltung setzen, auch nicht auf dem Umweg über eine Ablesung (`42501`). Einen Stand
vom Vertrag zu entfernen löst nur die Verknüpfung, die Ablesung bleibt.

Eine unbekannte Nummer über einen anderen Weg lehnt die Datenbank ab (`ZAEHLER_UNBEKANNT`). Jede Änderung an Nummer,
Stand, Datum oder Zuordnung steht mit altem und neuem Wert in `activity_logs`, auch das Entfernen eines Werts, der nur am
Vertrag stand. Zwei Zähler lassen sich nicht zusammenführen, wenn dazwischen ein dritter eingebaut war.

## Datumsarten

| Datum | Feld | Nie verwechseln mit |
|---|---|---|
| Mietbeginn laut Vertrag | `mietvertrag.start_datum` | dem Tag der Ablesung |
| Tag der Ablesung bzw. Übergabe | `zaehlerstand_historie.datum` | dem Tag der Erfassung |
| Tag der Erfassung | `erstellt_am` | — |
| Zählerwechsel | `zaehler.ausgebaut_am` / `eingebaut_am` | der ersten Ablesung am neuen Gerät |

Vertragsdatum und tatsächlicher Einzug haben kein eigenes Feld. `mietvertrag.uebergabe_datum` gibt es, es ist aber
überall leer. Eingabemasken schlagen für einen Einzugsstand **kein** Datum vor; bis zum 23.12.2026 setzten zwei
Masken still den Mietbeginn ein.

## Verbrauch

Nur über `vertragsverbrauch` und `verbrauchAbschnitte` in `supabase/functions/_shared/zaehler.ts`:

- je Gerät ein Abschnitt, über beliebig viele Wechsel summiert, vom Einzugsstand bis zum Auszugsstand oder zur
  jüngsten Ablesung;
- ein späterer Stand ersetzt nie den Einzugsstand;
- fehlt ein nötiger Stand oder läuft ein Zähler rückwärts, gibt es keine Zahl, sondern den Grund.

Die Betriebskostenabrechnung liest **nicht** aus den Zählern: Ihre Verbräuche stehen in `nebenkosten_verbrauch` und
werden von Hand erfasst. Änderungen an Zählern verändern deshalb nie eine Abrechnung.

## Bestand prüfen und reparieren

```bash
supabase db query --linked -f scripts/zaehler/pruefung.sql                                  # nur lesend
node scripts/zaehler/reparatur.mjs --belege scripts/zaehler/belege-2026-12-23.json          # Probelauf, legt Plan ab
node scripts/zaehler/reparatur.mjs --ausfuehren --plan .tmp/<plan>.json                     # genau diesen Plan
node scripts/zaehler/reparatur.mjs --zuruecknehmen <lauf>                                   # Rückweg
```

Beide Skripte brauchen die Migration `20261223180000`. `--objekt "<Name>"` begrenzt auf ein Objekt. Ausgeführt wird nur
ein gezeigter, unveränderter Plan (Prüfsumme), in einer Transaktion; weicht der Bestand inzwischen ab, bricht er ohne
Änderung ab. Auch die Rücknahme bricht ab, wenn ein betroffener Vertragswert seither geändert wurde. Sicherung:
`sicherung.zaehler_reparatur`.

Kategorien: **A** eindeutig, repariert das Skript · **B** fachlich zu entscheiden · **C** ohne Beleg nicht zu
reparieren (nichts schätzen) · **I** nur zur Kenntnis.

## Einführung

Noch nicht live. Reihenfolge, in einem ruhigen Moment:

1. Backup der Datenbank prüfen (Supabase → Database → Backups), zusätzlich `supabase db dump --linked`.
2. Migration `20261223180000_zaehler_identitaet.sql` einspielen. Sie ändert keinen angezeigten Wert. Die alte App läuft
   danach weiter, nur eine ganz andere Zählernummer lehnt sie ab. An den 15 Plätzen, deren Übersicht noch die Nummer des
   ausgebauten Zählers zeigt, lehnt die Datenbank bis Schritt 5 auch neue Stände ab (Meldung nennt den Ausbautag) —
   deshalb 2 bis 5 am selben Tag.
3. Edge Function `mcp` ausliefern.
4. Branch nach `main`, in Lovable veröffentlichen, Asset-Hash prüfen.
5. Prüfung laufen lassen, Probelauf der Reparatur ansehen, **freigeben**, ausführen, Prüfung wiederholen.
6. `.claude/CLAUDE.md` (nicht versioniert) um die Regeln dieser Datei ergänzen.

Zurück: Die Reparatur über `--zuruecknehmen`. Das Schema kann stehen bleiben, auch die alte App arbeitet damit.
