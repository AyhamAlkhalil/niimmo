# Flows zum Durchtesten

Alle Abläufe der Anwendung, gruppiert nach dem, was man tatsächlich tut — nicht nach Technik. Reihenfolge folgt
dem Lebenszyklus einer Mietsache, sodass sich Flow 2 bis 9 am Stück an einem Testvertrag durchspielen lassen.

**Legende:** ⚠️ = am 06.09.2026 geändert, hier genau hinsehen · 🔒 = derzeit gesperrt oder nicht erreichbar ·
❓ = fachlich noch nicht abgenommen

---

## 1. Zugang und Rollen

Einstieg: `/auth`

- [ ] Anmelden mit Admin-Konto → Dashboard erscheint
- [ ] Abmelden über das Benutzermenü → zurück auf `/auth`
- [ ] „Passwort vergessen" → Mail kommt an, Link führt auf `/passwort-neu`, neues Passwort greift
- [ ] ⚠️ Anmelden mit **Hausmeister-Konto** → nur das Hausmeister-Dashboard, keine Objektliste
- [ ] ⚠️ Hausmeister: Zählerstand an einer Einheit erfassen und speichern → **muss weiter gehen**
- [ ] ⚠️ Hausmeister: Hausanschlusszähler am Objekt erfassen → **muss weiter gehen**
- [ ] ⚠️ Hausmeister: Dokumente sind nicht mehr zugänglich → **soll jetzt fehlschlagen**

> Die Rollentrennung lag bisher nur im UI; jedes angemeldete Konto konnte per Direktzugriff schreiben. Wenn beim
> Hausmeister etwas klemmt, das er braucht, liegt es an den neuen Policies — bitte melden.

## 2. Objekt und Einheiten anlegen

Einstieg: Dashboard → Objektkachel

- [ ] Objekt anlegen, Adresse und Objekttyp erfassen
- [ ] Einheit anlegen: Fläche, Etage, Zimmer, Einheitentyp
- [ ] ⚠️ **Mehr als 20 Einheiten** in einem Objekt anzeigen → alle müssen sichtbar sein
- [ ] Einheit bearbeiten, Zählernummern hinterlegen
- [ ] Schalter „angespannter Wohnungsmarkt" setzen → wirkt später auf Kappungsgrenze und Vertrag
- [ ] Versicherung am Objekt anlegen und Police hochladen
- [ ] Einheiten-Historie öffnen → Zeitachse mit Verträgen und Leerstand

## 3. Mieter und Mietvertrag anlegen

Einstieg: Einheitenkarte → „Neuer Mietvertrag"

- [ ] Neuen Mieter anlegen (Name, Mail, Telefon, Geburtsdatum)
- [ ] Bestehenden Mieter zuordnen
- [ ] Mehrere Mieter zuordnen → Reihenfolge im Vertrag prüfen
- [ ] Vertragsdaten erfassen: Beginn, Kaltmiete, Betriebskosten, Kaution, Personenzahl
- [ ] Vertrag speichern → erscheint auf der Einheitenkarte

**Bekannte Lücken hier** (nicht behoben, siehe offene-punkte.md):
- ❓ Der Schalter „Unternehmen" speichert nichts — Firmen landen als Privatperson
- ❓ Mieterrolle und Reihenfolge werden nicht geschrieben
- ❓ Die Mietermaske erfasst keine Anschrift — die braucht der Vertragsdruck (Flow 4)

## 4. Mietvertrag als PDF erzeugen

Einstieg: Vertragsdetails → „Mietvertrag erstellen"

- [ ] Pflichtprüfung: Vertrag ohne Personenzahl → **kein PDF**, Meldung nennt den Grund
- [ ] Ohne Mieteranschrift → **kein PDF**
- [ ] Kaution über drei Nettokaltmieten → **kein PDF**
- [ ] Vollständige Daten → PDF entsteht
- [ ] ⚠️ **Briefkopf und Fußzeile prüfen**: Egestorffstraße 11, 31319 Sehnde, HRB 208111, Steuer-Nr. 16/204/50884
- [ ] Betriebskostenaufstellung im Vertrag: Positionen einzeln mit Betrag, Summe stimmt
- [ ] Vertrag gegen ein unterschriebenes Original legen — Paragraphenfolge und Text
- [ ] 🔒 Gewerbevertrag: **nicht testen** — die Vertragsart ist im UI nicht wählbar, jeder Vertrag wird als
      Wohnraum gedruckt (offene-punkte.md D3)

## 5. Einzug und Übergabe

Einstieg: Dashboard → „Übergabe"

- [ ] Vertrag auswählen, Typ „Einzug"
- [ ] Zählerstände je Einheit erfassen — **mit Dezimalkomma tippen** (128,456)
- [ ] Foto je Zähler aufnehmen
- [ ] Beide Unterschriften setzen
- [ ] PDF-Vorschau, dann speichern → Protokoll liegt unter den Dokumenten
- [ ] Zählerstände stehen danach am Vertrag (`strom_einzug` etc.), in der Historie und in der Einheit-Historie, mit dem
      Tag der Übergabe (nicht dem Mietbeginn)
- [ ] Andere Zählernummer eintippen → die App fragt „derselbe Zähler“ oder „gewechselt“; ohne Antwort kein Speichern
- [ ] E-Mail an Mieter versenden (bewusster zweiter Klick)
- [ ] Versorgerbenachrichtigung — ⚠️ Absender muss „NiImmo Wohnungsbaugesellschaft mbH" sein
- [ ] Dialog nach dem Speichern **ohne Versand** schließen → in der Übergabe-Liste den Vertrag erneut wählen →
      „Übergabeprotokoll versenden" zeigt das Protokoll und „Noch nicht versendet"; Mail und Versorger lassen sich
      jetzt senden, danach steht dort „Versendet an … am …" (auch über Dokumente → „Versenden")
- [ ] ❓ **Belastungstest**: 30, dann 100 Fotos in einem Protokoll → wo wird es langsam, wo bricht der Mailversand?

**Auf einem echten iPhone (Safari) — seit 30.11.2026, im Headless-Chrome nur nachgestellt:**

- [ ] 📱 Zählernummer und Zählerstand von Strom bis Warmwasser nacheinander tippen → das aktive Feld bleibt über der
      Tastatur sichtbar, auch beim Wechsel Text-/Zifferntastatur; nichts springt in einen anderen Abschnitt
- [ ] 📱 Mitten in der Übergabe zur Kamera-App wechseln, 2–3 Fotos aufnehmen, zurück zu Safari, Fotos aus der
      Mediathek wählen; mehrmals wiederholen → lädt Safari neu, steht der Dialog am selben Schritt mit allen Eingaben
      und Fotos (ohne „Einzug oder Auszug wählen“)
- [ ] 📱 Flugmodus an, Foto aufnehmen → Kachel „wartet auf Verbindung“, Statuszeile nennt es; Seite neu laden → Foto
      wartet weiter; Flugmodus aus → lädt von selbst hoch
- [ ] 📱 Versorger benachrichtigen (Objekt mit Strom, Gas, Wasser) → alle mit Adresse angehakt, „3 E-Mails senden“ ohne
      Scrollen sichtbar, Antippen der Zeile wählt ab; danach im Abschluss je Versorger „benachrichtigt“ oder der Grund
- [ ] 📱 Nach dem Speichern Seite neu laden → der Versand des Protokolls öffnet sich; schließen → ein weiteres Neuladen
      führt nicht mehr in die Übergabe

> Es gibt keine Fotogrenze. Das ist die wichtigste offene Frage aus D2 — bitte hier bewusst ausreizen und
> festhalten, ab welcher Anzahl es unbrauchbar wird.

## 6. Laufende Miete und Zahlungen

Einstieg: Controlboard

- [ ] CSV-Datei hochladen → Zuordnungsvorschläge erscheinen
- [ ] ⚠️ **Prüfmaske im Vollbild**: eine Zeile je Buchung; Sichten „Offen" / „Unsicher" / „Geändert" zeigen nur die
      passenden Zeilen; „Nächster Prüffall" springt zur nächsten offenen oder unsicheren Buchung
- [ ] ⚠️ Zeile anklicken → rechts Verwendungszweck, Begründung, Kategorie und Vertragsliste; Vertrag dort wählen →
      Zeile wird „Geändert" und ist gewählt; „Zuordnung entfernen" → Zeile wird „Offen"
- [ ] ⚠️ Pfeiltasten blättern, Leertaste wählt ab/an; Kategorie „Nebenkosten" schaltet die Liste auf Objekte um
- [ ] Vorschläge prüfen, einzelne umsetzen, andere abwählen
- [ ] Übernehmen → ⚠️ **Meldung muss die tatsächliche Zahl nennen**
- [ ] ⚠️ Fehlerfall provozieren (z. B. Import ohne Adminrechte) → **muss jetzt eine rote Meldung geben**,
      nicht mehr „erfolgreich"
- [ ] ⚠️ **Alle Zahlungen**: Tabelle in voller Breite, rund 25 Buchungen je Bildschirm; Klick auf Datum / Betrag /
      Kategorie / Zuordnung sortiert; Monate starten eingeklappt mit Anzahl und Summe, Klick auf die Monatszeile
      klappt auf, der Knopf in der Leiste alle Monate; bei Textsuche sind die Treffer immer sichtbar
- [ ] ⚠️ Suche „1.250,50" und „1250,5" finden dieselbe Buchung; „Nicht zugeordnet" + Zeitraum „Letzter Monat";
      Trefferzahl und Summe in der Leiste stimmen; „Filter zurücksetzen"
- [ ] ⚠️ ↑ ↓ wechselt die Zeile, Enter öffnet „Zahlung zuordnen"; Detailspalte ausblenden, Vollbild ein/aus (Esc)
- [ ] ⚠️ Schnell durch alle Monate scrollen (auch Ende-Taste): keine Lücken, Monatskopf haftet oben, Summe je Monat
      stimmt; Sortierung nach Betrag und Suche reagieren ohne spürbare Wartezeit
- [ ] ⚠️ Anomalien-Banner → „Zur Zahlung springen" markiert die Zeile in der Tabelle
- [ ] ⚠️ Schmales Fenster (< 1024 px): Zeile antippen öffnet die Details als Einschub von rechts
- [ ] Zahlung manuell einem Vertrag zuordnen
- [ ] Zahlung auf Nebenkosten umbuchen → verschwindet aus der Vertrags-Timeline, taucht am Objekt auf
- [ ] ⚠️ **Reiter Nebenkosten**: Tabelle mit Sichten „Ohne Objekt / Zugeordnet / Ausgeblendet"; Zeile wählen → rechts
      Objektliste, Klick ordnet zu, Auswahl springt zur nächsten Zeile; KI-Vorschlag „übernehmen" setzt das Objekt
- [ ] ⚠️ „Als Nichtmiete" nimmt den Objektbezug und blendet aus; unter „Ausgeblendet" wieder einblenden; „KI-Vorschläge"
      liefert eine Meldung mit der Zahl neuer Vorschläge
- [ ] Zahlung aufteilen und wieder zusammenführen
- [ ] Kategorie einer Zahlung ändern
- [ ] Nichtmiete-Regel greift (Jobcenter, Rücklastschrift)
- [ ] Doppelten Import derselben Datei → Duplikate werden erkannt

## 7. Rückstände und Mahnwesen

Einstieg: Dashboard → Rückstände

- [ ] Rückstandsliste zeigt die erwarteten Verträge
- [ ] ⚠️ **Fehlerfall**: Verbindung trennen und neu laden → muss „konnte nicht geladen werden" zeigen,
      **nicht** den grünen Kasten „alle ausgeglichen"
- [ ] Mahnung Stufe 1 erzeugen → Vorschau prüfen, Verzugszinsen plausibel
- [ ] ⚠️ Versand an eine **nicht hinterlegte** Adresse → muss abgelehnt werden
- [ ] Versand an die hinterlegte Adresse → Mail kommt **mit PDF-Anhang** an
- [ ] ⚠️ Mahnstufe steigt erst nach erfolgreichem Versand, um genau eins
- [ ] Vertrag **ohne Mailadresse**: Versand „per Post" vorgewählt, Fristen 10/17 Tage → „Als per Post versandt
      buchen" → Stufe steigt, unter der Mahnstufe steht „Zuletzt: … per Post am …"
- [ ] Schreiben speichern, Dialog schließen, wieder öffnen → „gespeichert, aber noch nicht versandt" wird
      angeboten und lässt sich per E-Mail oder Post versenden
- [ ] Mehrere Mieteradressen: nur angehakte Adressen bekommen die Mail
- [ ] Mahnstufe manuell zurücksetzen → geht; manuell erhöhen → geht nicht
- [ ] Stufe 2 erzeugen und versenden
- [ ] ⚠️ **Stufe 3**: Bestätigungsdialog warnt vor der Kündigung → nach Versand steht der Vertrag auf
      „gekündigt" mit Ende zur Räumungsfrist
- [ ] ❓ Rückstand gegenprüfen bei einem Vertrag mit bezahlter Betriebskostennachzahlung — bekannter Fehler,
      noch nicht behoben (C5)

## 8. Mieterhöhung

Einstieg: Dashboard → Mieterhöhung

- [ ] Kandidatenliste: Verlangen ab 12 Monaten nach der letzten Erhöhung, Wirksamwerden frühestens nach 15
- [ ] ⚠️ **Kappungsgrenze prüfen**: normaler Markt 20 %, angespannter Markt 15 %
- [ ] ⚠️ Erhöhung über der Grenze → Warnung erscheint
- [ ] ⚠️ **Ohne Begründung** → kein PDF, Hinweis auf § 558a BGB
- [ ] Begründungsart wählen, Text erfassen → PDF entsteht mit Begründungsabschnitt
- [ ] ⚠️ Brieftext prüfen: verlangt **Zustimmung**, behauptet keine einseitige Erhöhung, sagt nicht
      „Schweigen gilt als Zustimmung"
- [ ] ⚠️ **Ohne Haken** speichern → Kaltmiete am Vertrag bleibt unverändert, Vorgang `verlangt`
- [ ] ⚠️ **Mit Haken „Der Mieter hat der Erhöhung zugestimmt"** → Vorgang `zugestimmt`, Kaltmiete bleibt bis zum
      Wirksamkeitsdatum; Vertrag zeigt „Erhöhung auf … ab … vereinbart"
- [ ] Offenes Verlangen öffnen → „Zustimmung zum Verlangen vom … erfassen" → kein zweiter Vorgang, kein neues PDF
- [ ] Am Wirksamkeitstag (Nachtlauf 05:00 UTC) steht die neue Miete am Vertrag, Vorgang `wirksam`
- [ ] Miete seit dem Verlangen geändert → „überfällig, nicht übernommen" mit „Trotzdem übernehmen"

> Die Vertragsmiete ändert sich seit 28.10.2026 erst zum Wirksamkeitsdatum (§ 558b BGB): Die Zustimmung setzt den
> Vorgang auf `zugestimmt`, `mieterhoehungen_anwenden` übernimmt die Miete im Nachtlauf vor der Sollstellung. Eine
> späte Zustimmung wird sofort übernommen, samt unveränderter Monatsforderungen seit dem Wirksamkeitsdatum.

## 9. Kündigung und Auszug

Einstieg: Vertragsdetails → „Kündigen"

- [ ] Reiter „Wir kündigen“: mit PDF kündigen → ⚠️ danach **Vertragsende auch in den Vertragsdetails sichtbar**
      (nicht mehr „unbefristet")
- [ ] Dialog öffnet mit dem Reiter **„Mieter hat gekündigt“** (Standard seit 24.09.2026, der Mieter kündigt praktisch immer)
- [ ] Vertragsende, „Schreiben vom“ und „Eingegangen am“ eintragen, Schreiben des Mieters optional hochladen
- [ ] ⚠️ „Weiter zur Kündigungsbestätigung“ → Bestätigung öffnet sich mit denselben Daten; Vertragsende stimmt,
      Anrede je Mieter wählbar, Vorschau aktualisiert sich
- [ ] Reiter „Wir kündigen“ zeigt den Hinweis auf die Mahnung Stufe 3
- [ ] Bestätigung speichern → erscheint einmal unter Dokumente (Kategorie Kündigung)
- [ ] Bestätigung senden → Mail mit PDF-Anhang kommt an; Absender ist das Übergabe-Postfach
- [ ] Vertrag ohne hinterlegte Mailadresse → Hinweis statt Versandknopf, Speichern geht
- [ ] Gekündigter Vertrag → Knopf „Kündigungsbestätigung" öffnet denselben Dialog auch nachträglich
- [ ] Einheitenkarte und Detailansicht zeigen **dasselbe** Enddatum
- [ ] Übergabe „Auszug" durchführen, Zählerstände erfassen
- [ ] Nach Ablauf: Vertrag geht auf „beendet"
- [ ] Einheit erscheint wieder als leer

## 10. Betriebskostenabrechnung ❓

Einstieg: Objekt → Nebenkosten

- [ ] Schritt 1: Ausgaben den Kostenarten zuordnen
- [ ] ⚠️ Schritt 1: Zahlung aufklappen → „Auf anderes Objekt buchen" → Zahlung verschwindet hier und
      liegt im Zielobjekt; bei bereits zugeordneter Zahlung erscheint stattdessen der Hinweis, erst
      die Zuordnung zu entfernen
- [ ] ⚠️ Schritt 1: Kategorie aufklappen → „Auf andere Kategorie aufteilen" → Betrag oder Prozentsatz
      eingeben; Summe beider Kategorien muss danach der Summe davor entsprechen, Positionsanzahl
      verdoppelt sich (Rest + verschobener Anteil je Position)
- [ ] Schritt 2: Verteilerschlüssel je Kostenart prüfen
- [ ] ⚠️ Schritt 2: Objekt mit genau einem Mietvertrag im Zeitraum und ohne Personenzahl — keine
      Warnung, Schritt 3 nicht gesperrt; im PDF steht bei Nutzerzahl und Personentagen ein Strich und
      als Verteilerschlüssel „Alleinnutzung". Objekt mit zwei belegten Zeiträumen: Warnung und Sperre
      wie bisher
- [ ] ⚠️ Abrechnung für Objekt 7 Ilsede, Jahr 2025 erzeugen: 3.062,32 € umlagefähig, davon
      2.629,31 € Wasserversorgung und 433,01 € Straßenreinigung, Vorauszahlung 2.880,00 €,
      Nachzahlung 182,32 € (am 11.09.2026 gegen die Live-Daten gerechnet)
- [ ] 🔒 Schritt 3: **für Objekte mit Stellplatz oder Garage gesperrt** — bitte an einem Objekt ohne
      Stellplätze testen
- [ ] Abrechnung erzeugen, PDF gegen eine früher von Hand erstellte Abrechnung desselben Objekts legen
- [ ] Versand an einen Testmieter

> Der ganze Ablauf ist fachlich nicht abgenommen. Vor dem ersten echten Lauf die zehn Fragen in
> offene-punkte.md D1 klären — insbesondere Heizkosten, Pauschalmieten und Stellplätze.

## 11. Darlehen, Zähler, Dokumente

- [ ] Darlehen anlegen, Objekt zuordnen, Restschuld pflegen
- [ ] ❓ Restschuld in Dashboard, Auswertung und Chatbot vergleichen — bekannter Widerspruch (C8)
- [ ] Zählerverwaltung: Stand erfassen, Historie zeigt Verbrauchsdifferenz
- [ ] Zählernummer berichtigen (nur Leerzeichen) → Übersicht und Historie zeigen sofort dieselbe Nummer
- [ ] Zähler wechseln mit Aus- und Einbaustand → alte Stände bleiben beim alten Zähler, Verbrauch im Vertrag rechnet
      über den Wechsel
- [ ] Einzugsstand am Vertrag nachtragen → Ablesedatum ist Pflicht; ein späterer Stand ändert ihn nicht
- [ ] Vertrag ohne Einzugsstand → „Nicht erfasst“ und kein Verbrauch, keine Null
- [ ] Dokument am Vertrag hochladen, Kategorie setzen, Vorschau öffnen, löschen
- [ ] ⚠️ Als Hausmeister: Dokumente sind gesperrt

## 12. Auswertungen

- [ ] Dashboard-Kennzahlen gegen die Vertragsliste gegenrechnen
- [ ] Analytics über 6, 12, 24 Monate
- [ ] Mietaufstellung für die Bank erzeugen und drucken
- [ ] ❓ **Achtung**: Auswertungen lesen höchstens 1000 Zahlungen von aktuell 3505 — die Zahlen sind zu
      niedrig, bis C3 behoben ist. Nicht als Fehler melden, ist bekannt.

## 13. Aufgaben und Meldungen

- [ ] „Problem melden" mit Bildschirmaufnahme → Aufgabe entsteht
- [ ] Aufgabe zuweisen und kommentieren, Sicht „Für mich" zeigt sie beim Zuständigen
- [ ] Aufgabe erledigen → der Melder sieht beim nächsten Öffnen einen Hinweis

## 14. Assistent

Der Telegram-Assistent „Chilla" ist seit 28.10.2026 entfernt; einen Chat-Assistenten im Dashboard gibt es nicht mehr.

---

## Was beim Testen auffallen darf und trotzdem bekannt ist

Damit Sie nichts doppelt melden — diese Punkte stehen bereits in [offene-punkte.md](offene-punkte.md):

| Beobachtung | Punkt |
|---|---|
| Auswertungen zeigen zu niedrige Summen | C3 |
| Mahnung mahnt bezahlte Betriebskostennachzahlung erneut an | C5 |
| Sollstellung zu niedrig bei getrennter Heizkostenvorauszahlung | C6 |
| Drei verschiedene Restschulden je Ansicht | C8 |
| Betriebskosten Schritt 3 gesperrt bei Stellplätzen | D1 |
| Übergabe wird nicht als Vorgang gespeichert, kein Versandnachweis | D2 |
| Gewerbevertrag nicht wählbar | D3 |
| Vier Brieflayouts leicht unterschiedlich | E |

## Was noch gar nicht erreichbar ist

Gebaut, aber ohne Einstieg in der Oberfläche — siehe [funktionen.md](funktionen.md): Pflege der
Nichtmiete-Regeln, objektübergreifende Zahlungssicht, WhatsApp-Posteingang, Aufteilung rückgängig machen,
Übergabe-Einstieg an der Einheit, Gewerbe- und Nebenverträge.
