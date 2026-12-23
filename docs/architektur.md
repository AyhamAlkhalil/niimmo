# Architektur und verbindliche Regeln

Wie die Anwendung gebaut ist und wie an ihr gearbeitet wird. Die Regeln sind aus dem Bestand abgeleitet und
gegen den Code belegt; sie gelten für alle Änderungen — auch für kleine.

## 1. Aufbau

React-SPA ohne eigenen Server. Alles, was nicht im Browser läuft, ist Supabase.

```
Browser (Vite/React)          Supabase
─────────────────────         ─────────────────────────────────
pages/Index.tsx  ─┐           Postgres + RLS  ← einzige Sicherheitsgrenze
  alle Ansichten  │  React    Auth
components/       │  Query    Storage (Bucket „dokumente")
hooks/            ├─────────► Edge Functions (Deno, 13 Stück)
utils/  Fachlogik │             ├ Zahlungen/KI/OCR
                  │             ├ PDF/Mail
integrations/     ┘             └ Cron (Sollstellung, Fälligkeit)
```

**Es gibt keine API-Schicht.** Komponenten sprechen über React Query direkt mit `supabase.from(...)`.
Der Query-Key ist der einzige Cache-Schlüssel. Wer eine Abfrage ändert, muss die Invalidierungen mitziehen.

**Es gibt nur vier Routen** (`/auth`, `/passwort-neu`, `/`, `*`). Alles andere sind Ansichten *innerhalb* von
`pages/Index.tsx`, gesteuert über `useNavigationState` (Zustand in `sessionStorage`). Folge: Auf einen einzelnen
Vertrag kann man nicht verlinken, und der Zurück-Knopf des Browsers verlässt die Anwendung.

**Fachlogik gehört nach `src/utils/`.** Dort liegen alle Tests (234 Stück, 14 Dateien). Komponenten sind
ungetestet — Logik in einer Komponente ist Logik ohne Netz.

## 2. Der Kanon — diese Helfer sind verbindlich

Für die folgenden Fragen gibt es genau eine richtige Antwort im Code. Eine zweite Implementierung anzulegen ist
die häufigste Fehlerquelle dieses Projekts.

| Frage | Verbindlich | Nicht verwenden |
|---|---|---|
| Läuft dieser Vertrag? | `istLaufenderVertrag()` / `getLaufenderVertrag()` | eigener Statusvergleich, `getCurrentContract()` für Summen |
| Wann endet er? | `getVertragsende()` | `ende_datum` oder `kuendigungsdatum` direkt |
| Wie hoch ist Rückstand oder Guthaben? | `berechneMietkontostand()` (fällig, ohne Vorauszahlung) | Inline-Summen über `zahlungen`/`mietforderungen`, `calculateMietvertragRueckstand()` direkt |
| Soll-Miete, Eingang, Noch offen des Monats? | `monatsSaldo()` auf denselben Daten (`useMietkonto()`) | Zahlungen nach `zugeordneter_monat` summieren |
| Wie wird ein Sonderfall im Mietkonto behandelt? | [sonderfaelle-mietkonto.md](sonderfaelle-mietkonto.md) | eine eigene Ausnahme im Code |
| Welche Miete legt die Sollstellung an? | `sollMonatsmiete()` (Nachbildung von `generate_monthly_mietforderungen`) | `kaltmiete + betriebskosten` ohne anteilige Monate |
| Verzugszinsen? | `utils/verzugszinsen.ts` | eigene Zinsrechnung |
| Betriebskosten verteilen? | `utils/nebenkostenBerechnung.ts` | Rechnen in einer Step-Komponente |
| Zahleneingabe? | `components/ui/input.tsx` (normalisiert über `decimalInput.ts`) | rohes `<input type="number">` |
| Zählerstand lesen? | `utils/zaehlerstandUtils.ts` | `parseFloat` auf der Rohkette |
| Welcher Zähler, welcher Verbrauch? | `_shared/zaehler.ts` (`utils/zaehler.ts`), Regeln in [zaehlerverwaltung.md](zaehlerverwaltung.md) | Nummern als Text vergleichen, Differenz zweier Stände ohne Blick auf den Zähler |
| Name anzeigen? | `utils/benutzerName.ts` | lokale Zusammensetzung |
| Briefseite setzen? | `utils/pdf/briefLayout.ts` (`createLayout`) | eigene `checkPageBreak`/`drawJustifiedText`-Kopie |
| Bild ins PDF? | `blobToPdfImage()` aus `utils/pdfImageUtils.ts` | Blob oder DataURL direkt an `addImage` |
| Firmendaten? | `src/config/company.ts` (Absender), Tabelle `vermieter` (Vertragspartei) | Literal im Generator |

Betrag, Datum und Fläche sind heute 14-fach nachgebaut. Neue Formatierungen kommen aus `contractUtils.ts`
(`formatCurrency`, `formatArea`) und `utils/dateUtils.ts`.

## 3. Fachlogik

- **Rückstand, Forderungs- und Zahlungssumme** ausschließlich über `rueckstandsberechnung.ts`. Der Kern liegt seit
  30.10.2026 in `supabase/functions/_shared/mietkonto.ts` (ohne Importe, für Vite und Deno); `rueckstandsberechnung.ts`,
  `rueckstandSeit.ts` und `getVertragsende()` geben ihn nur weiter, `send-mahnung` importiert ihn direkt. Änderungen
  dort wirken in App und Edge Function zugleich. Die Mahnung rechnet
  heute über eine eigene Inline-Formel, die bezahlte Betriebskostennachzahlungen ignoriert — sie ist zu ersetzen,
  nicht zu kopieren.
- **Die Mahnstufe steigt nur durch erfolgreichen Versand** — per E-Mail oder als gebuchter Postversand, beides
  über `send-mahnung`. Manuell ist ausschließlich Zurücksetzen erlaubt. Durchgesetzt im UI, in
  `useMietvertragMutations` und seit 28.10.2026 per Trigger
  `mahnstufe_nur_durch_versand` in der Datenbank. Stufe, Frist und Kündigung eines Schreibens legt der Server beim
  Speichern in `mahnung_versand` ab (vorgemerkt) und liest sie beim Versand von dort, nicht aus dem Request.
- **Der Vertragsgenerator rät nichts.** Fehlt eine Pflichtangabe, entsteht kein PDF. Blocker in
  `pflichtpruefung.ts` nie zu Warnungen abschwächen, um „durchzukommen".
- **Ein Schriftstück, das den Vertrag beendet, muss den Vertrag beenden.** Wer ein Kündigungs- oder
  Räumungsschreiben erzeugt, ändert im selben Vorgang den Status. Heute verletzt: Mahnung Stufe 3.
- **Gesetzliche Grenzwerte gehören an eine Stelle mit Fundstelle im Kommentar** (Kappungsgrenze §558 Abs. 3 BGB,
  15-Monats-Frist, Kaution ≤ 3 Nettokaltmieten, Verzugsbeginn §556b BGB). Keine Zahl ohne Norm.

## 4. Daten und Abfragen

- **Jede Abfrage auf eine wachsende Tabelle braucht `range()` oder ein bewusstes `limit()`.** PostgREST liefert
  still nur 1000 Zeilen. Betroffen sind heute Auswertungen und Zahlungssichten — sie rechnen mit einem Bruchteil
  der Daten, ohne Fehlermeldung.
- **Query-Keys sind stabile, flache Arrays** aus Konstante plus IDs. Kein `join()` über Listen, keine Objekte.
  Wer invalidiert, muss den Key auch tatsächlich vergeben haben.
- **Kein `select('*')` auf breiten Tabellen** (`mietvertrag` hat 72 Spalten). Spalten benennen.
- **Keine Abfrage in einer Schleife oder pro Karte.** Über `in()` bündeln.
- **Schema-Fragen gegen die Live-Datenbank stellen** (MCP `list_tables`, `execute_sql`), nicht gegen den
  Migrationsordner — der ist seit dem 11.08.2026 geleert. Neue Migration als Datei `<YYYYMMDDHHMMSS>_<name>.sql`
  anlegen und gezielt per `apply_migration` einspielen. **Nie `supabase db push`.**
- **Neue DB-Funktionen brauchen `REVOKE EXECUTE … FROM PUBLIC` und `FROM anon`** — sonst vergeben die
  Default-Privilegien im Schema `public` automatisch EXECUTE.
- **Keine doppelten Fremdschlüssel** auf dieselbe Spalte; sie machen PostgREST-Embeds mehrdeutig (PGRST201).

## 5. Oberfläche

Der Ist-Zustand: Es gibt eine vollständige Token-Schicht (`index.css`, `tailwind.config.ts`), aber im
Anwendungscode stehen **2578 fest verdrahtete Palettenfarben gegen 1187 Token-Klassen**. Vier konkurrierende
Kartensprachen, 31 Dialog-Geometrien, Buttonhöhen 81-mal überschrieben, 155 Textstellen unter 12px. Die Folge ist
eine austauschbare „Modern-SaaS"-Optik, während die Eigenschaften eines Fachprogramms fehlen.

**Designsystem „Exposé“ seit 27.10.2026** (erster Anlauf vom 26.10.2026 mit Elfenbein und Serifentitel
wurde verworfen, weil er sich zu wenig vom alten Stand abhob):

- Weißer Grund, Flächen nur durch Haarlinien (`border-border`) getrennt, Karten ohne Schatten. Schatten
  haben nur schwebende Ebenen (`shadow-popover`, `shadow-dialog`). Hauptfarbe Anthrazit aus dem Logo
  (`primary`), Karmin aus dem Ross (`brand`, `brand-soft`, `brand-strong` für Text auf `brand-soft`)
  ist das einzige Markenzeichen: aktiver Menüpunkt und Reiter, der eine Hauptaufruf („Neuer
  Mietvertrag“), Rückstand, freie Einheit. Rote Knöpfe sonst nur zum Löschen (`destructive`).
- Eine Schrift: Jost, selbst gehostet in `public/fonts` (Latein, Latein erweitert, je gerade und
  kursiv). Inter steht nur als Ersatz für fehlende Zeichen dahinter. `text-xs` und `text-sm` sind
  einen halben Pixel größer als bei Tailwind, weil Jost eine kleinere x-Höhe hat.
- Große Titel und Kennzahlen leicht (`font-light`), Überzeilen als gesperrte Versalien (`.eyebrow`).
  Leitzahlen stehen auf einer Anthrazitlinie (`border-t border-foreground`), Spalten durch Haarlinien
  getrennt; unter `sm` als Zeilen untereinander.
- Fast scharfe Kanten: `tailwind.config.ts` setzt die Rundungsskala auf 1–6 px, auch für die alten
  `rounded-xl`/`-2xl`. `rounded-full` bleibt für Punkte, Avatare und Schalter.
- `tailwind.config.ts` lenkt die Tailwind-Standardfamilien auf eine Markenpalette um (rot → Karmin,
  grün → Waldgrün, blau → Marine, grau → fast unbunter Stein). So erscheinen auch die rund 1800 alten
  Palettenklassen in Markenfarben. Neuer Code nutzt trotzdem die Rollen.
- App-Rahmen: `Hauptnavigation.tsx` über allen Ansichten (Index.tsx), Bereichsmenüs statt Knopfwand,
  auf dem Handy ein Menü-Panel. Unterseiten beginnen mit `Seitenkopf.tsx`. Vollhöhen-Ansichten
  (`h-screen`, `h-dvh`) behalten ihre Klassen; `.app-inhalt` in `index.css` zieht die Leistenhöhe
  `--app-kopf` zentral ab.
- Objekte haben keine Fotos; `Fassade.tsx` zeichnet je Objekt eine feste Ansicht aus Objektart und
  Einheitenzahl (`utils/fassadenPlan.ts`). Information trägt nur der Leerstand (rote Fenster).
- Keine Farbverläufe auf Flächen, kein Zoom beim Überfahren.

**Regeln für neue Oberfläche:**

- **Farben nur über Rollen.** Außerhalb von `components/ui/` keine Klassen der Form `text-/bg-/border-<Palette>-<Zahl>`.
  Verbindlich sind `primary`, `muted`, `destructive`, `border`, `foreground` usw.; seit dem 07.09.2026 auch `success`
  (eingegangen, zugeordnet) und `warning` (offen). Kategoriefarben kommen aus `utils/zahlungKategorie.ts`.
- **Statusfarben aus einer Quelle.** Für `aktiv`/`gekuendigt`/`beendet` genau eine Zuordnung, zentral abgelegt.
  Heute gibt es fünf konkurrierende, und die dafür angelegten `.status-badge-*`-Klassen werden nirgends benutzt.
- **Ein Kartentyp: die shadcn-`Card`.** `glass-card`, `metric-card`, `elegant-card` und handgebaute
  `bg-white`-Container werden nicht neu verwendet. Oft braucht es gar keine Karte: Abschnitte auf
  einer Haarlinie wirken im Exposé-Stil ruhiger.
- **Dialoge nutzen feste Größenstufen** (S / M / L / Vollbild) — seit dem 07.09.2026 als `size`-Prop von
  `DialogContent` (`sm` / `md` / `lg` / `vollbild`). Keine neuen `max-w-[95vw] w-[1400px]`-Rezepte.
- **Wo Masse anfällt, gehört eine Tabelle hin** — mit ausgerichteten Betragsspalten (`tabular-nums`), sortierbaren
  Kopfzeilen und Tastaturnavigation. Muster seit dem 07.09.2026: die Zahlungsübersicht (`ZahlungenTabelle.tsx`,
  `ZahlungenArbeitsplatz.tsx`) — Tabelle in voller Breite, schmale Detailspalte, Fachlogik in `utils/zahlungenAnsicht.ts`.
- **Schriftgrößen aus der Skala** (`text-xs` aufwärts). Keine `text-[9px]`-Werte; Dichte entsteht über Zeilenhöhe
  und Spaltenführung, nicht über kleinere Schrift.
- **Jede Ansicht behandelt drei Zustände: lädt, Fehler, leer.** Heute behandeln 155 Stellen `isLoading` und genau
  zwei einen Fehler — die Rückstandsansicht zeigt bei fehlgeschlagener Abfrage die grüne Entwarnung „Alle
  Mietverträge sind ausgeglichen". Ein Fehler darf nie wie ein Erfolg aussehen.
- **Icon-Knöpfe brauchen `aria-label`**, klickbare `<div>` brauchen Rolle, `tabIndex` und Tastaturbehandlung.
- **Eine Toast-Bibliothek.** Heute laufen `use-toast` (47 Dateien) und `sonner` (23) parallel. Neuer Code nutzt
  den in `App.tsx` zuerst montierten Weg; Emoji in Toast-Titeln entfallen.
- **Formulare über `react-hook-form` + `zod`** — beide sind installiert und werden nirgends importiert. Validierung
  gehört ans Feld, nicht in einen Toast beim Absenden.

## 6. Schriftstücke

- **Ein Dokumenttyp, ein Generator, und der liegt in `src/utils/`.** Neue jsPDF-Generatoren in Edge Functions sind
  unzulässig. Muss ein Server versenden, erzeugt der Client das PDF und übergibt es als Base64 oder Storage-Pfad
  (Muster: `NebenkostenStep3Abrechnung` → `send-nebenkostenabrechnung`).
- **Alle Generatoren nutzen `createLayout`** aus `utils/pdf/briefLayout.ts`. Eigene Kopien von `checkPageBreak`,
  `drawJustifiedText`, `addFooter` oder `loadLogo` werden nicht angelegt; die vier Briefgeneratoren tragen heute
  je eine wortgleiche Kopie.
- **Jeder Absatz, jede Tabellenzeile, jedes Bild läuft durch die Umbruchprüfung.** Auch bei festen Mehrseiten-
  Layouts. Jedes mehrseitige Schriftstück ruft am Ende `seitenzahlenSetzen()`.
- **Nur WinAnsi-Zeichen**, solange keine Schrift eingebettet ist. Emoji in Generatortexten entfallen.
- **Zu jedem Generator gehört ein Test nach Muster `pdfSmoke.test.ts`**, der das erzeugte PDF zurückliest.
  Ohne diesen Test wird kein Generator geändert.
- **Erzeugte Dateinamen tragen Datum und Uhrzeit.** Vor jedem `upsert: true` prüfen, dass kein zweiter Codepfad
  denselben Pfad schreibt.
- **Ein Wechsel der Renderkette (DOCX/HTML) ist eine Planner-Entscheidung**, kein Nebenbei-Umbau. Bedingungen und
  Bewertung in [offene-punkte.md](offene-punkte.md).

## 7. Sicherheit

**RLS ist die Sicherheitsgrenze, nicht das Frontend.** Eine Berechtigung, die im UI über `isAdmin` ausgeblendet
wird, muss zusätzlich in RLS oder in der Edge Function durchgesetzt sein — sonst ist sie Kosmetik.

- Alle 13 Edge Functions laufen mit `verify_jwt = false` und **müssen selbst prüfen**. Jede schreibende Function
  wertet nach `auth.getUser()` zusätzlich `is_admin` aus und antwortet sonst mit 403.
- **Der Service-Role-Client wird erst nach bestandener Prüfung erzeugt** — nie oberhalb davon.
- **Nach `auth.getUser()` immer beides prüfen**: `authError` **und** `!userData?.user?.id`.
- **Storage-Pfade und Empfängeradressen nie ungeprüft aus dem Request übernehmen.** Ein `pdfPath` wird gegen die
  übergebene Vertrags-ID validiert, Empfänger werden serverseitig aus `mieter.hauptmail` aufgelöst.
- **Fachliche Werte, die eine Regel tragen, kommen nicht aus dem Request** (z. B. die neue Mahnstufe).
- **Suchbegriffe nie in PostgREST-Filter interpolieren** — vorher auf Buchstaben, Ziffern, Leerzeichen und
  Bindestrich beschränken.
- **Der MCP-Server (Edge Function `mcp`, seit 16.11.2026) arbeitet nur mit dem Token des Nutzers.** Anmeldung per
  OAuth über Supabase Auth; die Zustimmungsseite `/oauth/consent` lässt Codes nur an Claude gehen. Kein Service-Role-
  Client, keine Bank-, Ausweis- oder Geburtsdaten in Werkzeugergebnissen. Einzelheiten in `.claude/CLAUDE.md`.
- **Personenbezogene Daten nur im nötigen Umfang an KI-Gateways.** Geburtsdatum, Telefon, Mail, IBAN,
  WhatsApp-Verlauf und Bewerber-Blacklist gehören nicht in einen Systemprompt.
- **Keine Mieternamen, IBANs oder Beträge in `console.log`** — nur IDs, Zählwerte, Entscheidungsgründe.
- **Fehlermeldungen an den Aufrufer sind fachlich und fest**; `error.message` gehört in `console.error`.
- **Deno-Importe mit exakter Version.** Sechs Functions importieren `supabase-js@2` unversioniert — genau so
  entstand der frühere Boot-Crash der `agent-api`.
- **Secrets nie ins Repo.** `.env` ist derzeit getrackt und fehlt in `.gitignore` (siehe offene Punkte).

## 8. Ablauf einer Änderung

**Vorher**
1. Prüfen, ob die Datei überhaupt lebt: Erscheint sie nicht in [funktionen.md](funktionen.md), sondern in der
   Liste „Gebaut, aber nicht erreichbar", ändert man toten Code.
2. Betroffene Dateien lesen. Schema-Fragen an die Live-Datenbank.
3. `npm test` als Ausgangsstand festhalten (erwartet 234/234).
4. Im Kanon (§2) nachsehen, ob die Frage schon beantwortet ist.

**Währenddessen**
5. Nur ändern, was die Aufgabe verlangt. Generierte Dateien (`types.ts`, `client.ts`) und `.env` nicht anfassen.
6. Fachlogik nach `src/utils/` legen und mit Vitest abdecken.
7. Schema-Änderung = Migrationsdatei **plus** `apply_migration`, danach Typen neu erzeugen.
8. Keine Geheimnisse, keine Mieternamen in Code, Tests oder Commits.

**Danach**
9. `npm test` und `npx eslint src` (0 Fehler erwartet; `npm run lint` ist wegen der Deno-Dateien nie grün).
10. Erzeugte Schriftstücke gegen ein unterschriebenes Original prüfen, nicht nur gegen Tests.
11. Bei kundensichtbaren Änderungen `package.json` und `src/config/changelog.ts` gemeinsam pflegen.
12. Commit auf Deutsch (`feat:`/`fix:`/`security:`/`docs:`), pushen — **und danach prüfen, ob der Stand wirklich
    live ist**: `curl -s https://immobilien-blick-dashboard.lovable.app | grep -o 'assets/index-[^"]*'`.
    Gleicher Hash heißt: nicht neu gebaut. Ein grüner Push ist kein Deployment.

## 9. Konventionen

- Komponenten **PascalCase**, Hooks `useXyz.ts`, Utilities camelCase, DB `snake_case`. Das weicht bewusst von der
  globalen kebab-case-Regel ab — hier gilt der Bestand.
- Fachsprache **Deutsch**: neue Bezeichner, Spalten und Dateien deutsch (`pflichtpruefung.ts`). Älterer Code ist
  englisch; nicht flächendeckend umbenennen.
- Kommentare erklären das **Warum**, mit Datum und Beleg (Muster: `contractUtils.ts`, `decimalInput.ts`).
- Commit-Betreff deutsch, ohne Umlaute.
