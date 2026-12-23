/**
 * Release-Historie für die NiImmo-Verwaltung.
 *
 * Diese Datei ist die einzige Quelle für den "Was ist neu"-Dialog. Sie liegt
 * bewusst im Code und nicht in der Datenbank: So beschreibt der Changelog immer
 * genau den Stand, der auch tatsächlich ausgeliefert ist. Ein Changelog in der
 * DB könnte Änderungen ankündigen, die noch gar nicht deployt sind.
 *
 * PFLEGE (seit 14.09.2026): Eine neue Version gibt es nur für neue Funktionen.
 * Dann oben einen Eintrag ergänzen, je Funktion eine sehr grobe Zeile ohne
 * `detail`, und die `version` in package.json auf denselben Wert setzen.
 * Fehlerbehebungen bekommen weder eine Version noch einen Eintrag.
 *
 * Die Liste beginnt bewusst mit dem Stand vom 3. September 2026. Was davor lag,
 * war nachträglich aus der Entwicklungshistorie zusammengetragen und für die
 * Verwaltung ohne Wert — es hat die Übersicht nur lang gemacht.
 */

export type AenderungsArt = "neu" | "verbessert" | "behoben";

export interface Aenderung {
  art: AenderungsArt;
  /** Eine Zeile, die für sich steht. Details gehören in `detail`. */
  titel: string;
  /** Optional: was vorher schiefging oder worauf zu achten ist. */
  detail?: string;
}

export interface Release {
  version: string;
  /** ISO-Datum des Releases. */
  datum: string;
  /** Optionale Überschrift, wenn das Release ein Thema hat. */
  schwerpunkt?: string;
  aenderungen: Aenderung[];
}

export const RELEASES: Release[] = [
  {
    version: "1.35.0",
    datum: "2026-12-23",
    aenderungen: [
      { art: "neu", titel: "Zählerwechsel erfassen: alter und neuer Zähler bleiben getrennt, der Verbrauch rechnet über den Wechsel" },
      { art: "neu", titel: "Ein- und Auszugsstände am Vertrag mit Ablesetag; fehlende Angaben werden benannt" },
    ],
  },
  {
    version: "1.34.0",
    datum: "2026-12-19",
    aenderungen: [
      { art: "neu", titel: "Claude kann den Text von Mahnung, Mieterhöhung, Kündigung und Kündigungsbestätigung ändern; jede Änderung ist eine Version, die erst nach Freigabe gilt" },
      { art: "neu", titel: "Ebenso die E-Mails zu Mahnung, Kündigungsbestätigung und Betriebskostenabrechnung" },
    ],
  },
  {
    version: "1.33.0",
    datum: "2026-12-17",
    aenderungen: [
      { art: "neu", titel: "Zahlung aufteilen: einen Bankumsatz auf Verträge, Objekte, Kostenarten und Belege verteilen, ändern und wieder aufheben" },
      { art: "neu", titel: "Claude teilt Zahlungen nach Freigabe im Chat selbst auf (eigenes Recht unter Claude-Zugang)" },
    ],
  },
  {
    version: "1.32.0",
    datum: "2026-12-17",
    aenderungen: [
      { art: "neu", titel: "Neue Anschrift ausgezogener Mieter (auch im Ausland) beim Auszug in der Übergabe oder später beim Mieter hinterlegen; alle Schreiben gehen an die am Briefdatum gültige Anschrift" },
      { art: "verbessert", titel: "Betriebskostenabrechnung, Mahnung, Mieterhöhung und Kündigung warnen, wenn nach dem Auszug keine neue Anschrift bekannt ist" },
    ],
  },
  {
    version: "1.31.0",
    datum: "2026-12-17",
    aenderungen: [
      { art: "neu", titel: "Bankdateien abgleichen: zeigt ohne zu speichern, welche Buchungen fehlen, vorhanden, doppelt oder nicht eindeutig sind" },
      { art: "verbessert", titel: "CSV-Import legt dieselbe Buchung nie zweimal an, fragt bei unsicheren Fällen nach und protokolliert jede Zeile" },
    ],
  },
  {
    version: "1.30.0",
    datum: "2026-12-16",
    aenderungen: [
      { art: "neu", titel: "Claude pflegt Vorlagen für Schreiben: Text der Betriebskostenabrechnung und eigene Vorlagen wie die Vermieterbescheinigung" },
      { art: "verbessert", titel: "Betriebskostenabrechnung im Briefbogen der übrigen Schreiben, mit wählbarem Unterzeichner und Kostenübersicht im Brief" },
    ],
  },
  {
    version: "1.29.0",
    datum: "2026-12-11",
    aenderungen: [
      { art: "neu", titel: "Claude erstellt Betriebskostenabrechnungen als PDF und versendet sie nach Freigabe im Chat" },
      { art: "neu", titel: "Claude spricht Kündigungen durch den Vermieter aus (Vorschau, Freigabe, Schreiben unter Dokumente)" },
    ],
  },
  {
    version: "1.28.0",
    datum: "2026-12-06",
    aenderungen: [
      { art: "neu", titel: "Claude erstellt Mahnungen und Kündigungsbestätigungen und versendet sie nach Freigabe im Chat (neues Recht „Schreiben versenden“)" },
    ],
  },
  {
    version: "1.27.0",
    datum: "2026-12-06",
    aenderungen: [
      { art: "neu", titel: "Claude erstellt Mieterhöhungsverlangen im Briefbogen und legt sie ab (ohne Versand)" },
    ],
  },
  {
    version: "1.26.0",
    datum: "2026-12-06",
    aenderungen: [
      { art: "neu", titel: "Der Text des Mietvertrags ist frei gestaltbar: über Claude bearbeiten, in der Verwaltung prüfen und aktivieren" },
    ],
  },
  {
    version: "1.25.0",
    datum: "2026-12-04",
    aenderungen: [
      { art: "neu", titel: "Claude pflegt Stammdaten, Darlehen, Marktdaten und Indexmieten" },
    ],
  },
  {
    version: "1.24.0",
    datum: "2026-12-04",
    aenderungen: [
      { art: "neu", titel: "Claude kann Betriebskosten auswerten und pflegen" },
    ],
  },
  {
    version: "1.23.0",
    datum: "2026-11-30",
    aenderungen: [
      { art: "neu", titel: "Übergabe geht nach dem Neuladen an derselben Stelle weiter" },
      { art: "neu", titel: "Übergabe-Fotos warten ohne Netz und laden von selbst hoch" },
    ],
  },
  {
    version: "1.22.0",
    datum: "2026-11-30",
    aenderungen: [
      { art: "neu", titel: "Indexmiete berechnen und als Mieterhöhung erfassen" },
    ],
  },
  {
    version: "1.21.0",
    datum: "2026-11-27",
    aenderungen: [
      { art: "neu", titel: "Claude kann Dateien an Verträgen und Objekten ablegen" },
    ],
  },
  {
    version: "1.20.0",
    datum: "2026-11-26",
    aenderungen: [
      { art: "neu", titel: "Claude kann Zählerarten festlegen und Ablesungen korrigieren oder löschen" },
    ],
  },
  {
    version: "1.19.0",
    datum: "2026-11-24",
    aenderungen: [
      { art: "neu", titel: "Je Objekt festlegen, welche Zähler Hausanschluss und Einheiten haben" },
    ],
  },
  {
    version: "1.18.0",
    datum: "2026-11-16",
    aenderungen: [
      { art: "neu", titel: "Die Verwaltung lässt sich mit Claude verbinden: Daten abfragen und pflegen per Chat" },
    ],
  },
  {
    version: "1.17.0",
    datum: "2026-11-12",
    aenderungen: [
      { art: "verbessert", titel: "Übergabeprotokoll im Bild des Mietvertrags: Logo, Schrift und Aufbau wie der Vertrag, Fotos nummeriert" },
    ],
  },
  {
    version: "1.16.0",
    datum: "2026-11-12",
    aenderungen: [
      { art: "neu", titel: "Übergabe: Zählernummer eintragen oder ändern, sie wird an der Einheit hinterlegt" },
    ],
  },
  {
    version: "1.15.0",
    datum: "2026-11-12",
    aenderungen: [
      { art: "neu", titel: "Mietvertrag: weitere PDF-Anlagen anhängen, in frei wählbarer Reihenfolge" },
      { art: "neu", titel: "Ausweisnummer der Mieter, auf Wunsch im Mietvertrag" },
      { art: "verbessert", titel: "Mietvertrag ohne Wohnfläche, IBAN fett, Mindestmietdauer im Generator wählbar, Dateiname mit Mieter und Datum" },
    ],
  },
  {
    version: "1.14.0",
    datum: "2026-11-12",
    aenderungen: [
      { art: "verbessert", titel: "Mietvertrag in der Vertragsansicht: Stand sehen, erstellen, neue Fassung, unterschriebene Fassung hochladen – an der Einheit und im Reiter Dokumente gleich" },
    ],
  },
  {
    version: "1.13.0",
    datum: "2026-11-11",
    aenderungen: [
      { art: "verbessert", titel: "Vermietung ganz normal abschließen: Mieter, Miete, Abschließen – der Mietvertrag als PDF ist optional und entsteht jederzeit am laufenden Vertrag" },
      { art: "neu", titel: "Vermietung zurücknehmen, solange keine Zahlung und kein unterschriebener Vertrag daran hängt" },
    ],
  },
  {
    version: "1.12.0",
    datum: "2026-11-11",
    aenderungen: [
      { art: "neu", titel: "Vermietung ohne unterschriebenen Vertrag aktivieren – den Mietvertrag später an der Einheit erstellen und nachreichen" },
    ],
  },
  {
    version: "1.11.0",
    datum: "2026-11-11",
    aenderungen: [
      { art: "verbessert", titel: "Vermietung als Prozess: erst Mieter, dann Miete vormerken, den Mietvertrag später – die Einheit zeigt den Stand" },
    ],
  },
  {
    version: "1.10.0",
    datum: "2026-11-10",
    aenderungen: [
      { art: "neu", titel: "Mieter ohne Mietvertrag löschen – beim Verwerfen des Entwurfs auf Wunsch mit, sonst über die Suche" },
    ],
  },
  {
    version: "1.9.9",
    datum: "2026-11-10",
    aenderungen: [
      { art: "neu", titel: "Mieter anlegen ohne Mietvertrag – an der Einheit oder im Ablauf; den Mietvertrag später fortsetzen, die Suche findet ihn" },
    ],
  },
  {
    version: "1.9.8",
    datum: "2026-11-10",
    aenderungen: [
      { art: "neu", titel: "Verteilerschlüssel „nach tatsächlichem Verbrauch“ – Verbrauch je Mieter in Schritt 2 der Betriebskostenabrechnung eintragen" },
    ],
  },
  {
    version: "1.9.7",
    datum: "2026-11-08",
    aenderungen: [
      { art: "verbessert", titel: "Mietvertrag: § 5 im Wortlaut der Vorlage, Titel der Geschäftsführer im Vertragskopf, Betriebskostenverordnung als Anlage" },
    ],
  },
  {
    version: "1.9.6",
    datum: "2026-11-05",
    aenderungen: [
      { art: "verbessert", titel: "Mietvertrag im Bild der Word-Vorlage: Logo auf jeder Seite, Schrift und Aufbau wie gewohnt, unter der Unterschrift Name und Titel" },
      { art: "verbessert", titel: "Mietvertrag: § 14 aus der Vorlage, Kautionskonto mit Bank, Indexmiete als Vorgabe, Mietkonto aus den Vermieter-Stammdaten" },
      { art: "neu", titel: "Verteilerschlüssel je Kostenart am Objekt festlegen – gilt für Mietvertrag und Betriebskostenabrechnung" },
    ],
  },
  {
    version: "1.9.5",
    datum: "2026-11-03",
    aenderungen: [
      { art: "verbessert", titel: "Neuer Mietvertrag: Zuerst wird der Mieter erfasst und gespeichert, danach folgt der Vertrag" },
      { art: "neu", titel: "Mietvertrag: Auswahl, welcher Geschäftsführer unterschreibt – nur er steht im Vertrag, vorbelegt mit dem Angemeldeten" },
      { art: "neu", titel: "Mietvertrag: Weitere Schlüssel lassen sich frei benennen, etwa für den Müllplatz" },
      { art: "neu", titel: "Mietvertrag: Sonstige Betriebskosten unter 2.19 benennen, auch mehrere – etwa die Lüftungsanlage" },
      { art: "verbessert", titel: "Neuer Mietvertrag: Die Verteilerschlüssel kommen fest vom Objekt und stehen bei jeder Position zur Kontrolle" },
      { art: "verbessert", titel: "Neuer Mietvertrag: Der Energieausweis wird nur noch am Objekt gepflegt, nicht mehr im Ablauf" },
    ],
  },
  {
    version: "1.9.4",
    datum: "2026-11-02",
    aenderungen: [
      { art: "neu", titel: "Unterzeichner: Weitere Personen tragen sich bei Mahnung, Kündigung und Mieterhöhung mit Name, Funktion, Telefon und E-Mail selbst ein" },
      { art: "neu", titel: "Vertragsbearbeitung: Trifft eine geänderte Laufzeit Monate vor der letzten Mieterhöhung, zeigt ein Hinweis die Beträge und lässt wählen – anpassen oder unverändert lassen" },
    ],
  },
  {
    version: "1.9.3",
    datum: "2026-10-31",
    aenderungen: [
      { art: "neu", titel: "Kündigung, Kündigungsbestätigung und Mieterhöhung im Briefbogen der Vorlage – unterzeichnet von dem, der angemeldet ist, oder nach Auswahl" },
    ],
  },
  {
    version: "1.9.2",
    datum: "2026-10-30",
    aenderungen: [
      { art: "neu", titel: "Startseite: „Alle“ neben dem nächsten Vertragsende listet alle anstehenden Kündigungen und Befristungen mit Datum, Mieter, Objekt und Miete" },
    ],
  },
  {
    version: "1.9.1",
    datum: "2026-10-30",
    aenderungen: [
      { art: "neu", titel: "Mahnung: Briefbogen wie die Word-Vorlage, unterzeichnet von dem, der angemeldet ist – oder nach Auswahl" },
    ],
  },
  {
    version: "1.9.0",
    datum: "2026-10-30",
    aenderungen: [
      { art: "neu", titel: "Mieterhöhung in Vertrag und Mietübersicht als Vorgang mit „gilt ab“ – rückwirkend zum Monatsersten mit Hinweis, sonst ab dem gewählten Monat" },
      { art: "verbessert", titel: "Startseite: Soll-Miete aus den Verträgen, Eingang aus allen Mietzahlungen des Monats, Pfeil zum nächsten Monat" },
    ],
  },
  {
    version: "1.8.3",
    datum: "2026-10-29",
    aenderungen: [
      { art: "neu", titel: "Startseite: Liste der Mieter, die die Monatsmiete noch nicht bezahlt haben – jeder Vertrag öffnet in einem neuen Tab" },
      { art: "verbessert", titel: "Rückstandsliste zeigt, seit wann ein Rückstand offen ist und wie viele Monatsmieten er ausmacht" },
    ],
  },
  {
    version: "1.8.2",
    datum: "2026-10-29",
    aenderungen: [
      { art: "neu", titel: "Rückstandsliste weist auf Sonderfälle hin: BKA-Zahlung ohne BKA-Forderung, mögliche Sammelzahlung" },
      { art: "verbessert", titel: "Eine offizielle Mieterhöhung in der Vertragsbearbeitung gilt ab dem Folgemonat" },
    ],
  },
  {
    version: "1.8.1",
    datum: "2026-10-29",
    aenderungen: [
      { art: "neu", titel: "Info-Knöpfe an allen Kennzahlen der Startseite: kurz erklärt, was gezählt wird" },
    ],
  },
  {
    version: "1.8.0",
    datum: "2026-10-28",
    aenderungen: [
      { art: "neu", titel: "Mahnung per Post buchen – auch für Mieter ohne E-Mail, mit Einschreiben-Nummer und später versendbar" },
      { art: "neu", titel: "Gespeicherte Übergabeprotokolle nachträglich an Mieter und Versorger senden" },
      { art: "neu", titel: "Mieterhöhung mit Zustimmung gilt automatisch erst ab dem Wirksamkeitsdatum" },
    ],
  },
  {
    version: "1.7.1",
    datum: "2026-10-27",
    aenderungen: [
      { art: "neu", titel: "Neuer Mietvertrag mit neuen und bestehenden Mietern zugleich – bestehende Mieter per Suche wählen" },
    ],
  },
  {
    version: "1.7.0",
    datum: "2026-10-27",
    schwerpunkt: "Neues Erscheinungsbild",
    aenderungen: [
      { art: "neu", titel: "Neues Erscheinungsbild im Stil eines Exposés – hell, klar und in allen Fenstern einheitlich" },
      { art: "neu", titel: "Menüleiste oben in jeder Ansicht: Portfolio, Verwaltung, Finanzen und System direkt erreichbar" },
      { art: "neu", titel: "Objekte mit eigener Fassadenzeichnung, freie Einheiten sind darin rot markiert" },
    ],
  },
  {
    version: "1.6.4",
    datum: "2026-10-22",
    aenderungen: [
      { art: "neu", titel: "Zählerstände aus der Übergabe stehen in der Historie der Einheit, mit Protokoll, Foto und Vertrag" },
      { art: "neu", titel: "Die Übergabe trägt den aktuellen Zählerstand der Einheit nach" },
    ],
  },
  {
    version: "1.6.3",
    datum: "2026-10-22",
    aenderungen: [
      { art: "neu", titel: "Finanzierung in jedem Objekt: Restschuld, Rate mit Zins und Tilgung, Überschuss und Zahlungsplan zum Aufklappen" },
      { art: "neu", titel: "Darlehen rechnen die Restschuld Monat für Monat fort und werden mit dem Kontoauszug abgeglichen" },
    ],
  },
  {
    version: "1.6.2",
    datum: "2026-10-20",
    aenderungen: [
      { art: "neu", titel: "Übergabe als geführter Ablauf in fünf Schritten, mit Zusammenfassung direkt vor den Unterschriften" },
      { art: "neu", titel: "Zählerstände mit Zählernummer und Vergleich zum letzten Stand – Tippfehler fallen sofort auf" },
      { art: "neu", titel: "Angefangene Übergaben und schon vorhandene Protokolle stehen in der Übergabe-Liste" },
    ],
  },
  {
    version: "1.6.1",
    datum: "2026-10-20",
    aenderungen: [
      { art: "neu", titel: "Neuer Mietvertrag als geführter Ablauf in acht Schritten, mit Zwischenspeichern und Abbrechen" },
      { art: "neu", titel: "Prüfschritt zeigt jeden Platzhalter des Vertrags mit Wert und Herkunft, jeder Wert bleibt änderbar" },
      { art: "neu", titel: "Staffel- und Indexmiete, Schlüssel, Nebenräume und Einbauküche im Vertrag erfassbar" },
    ],
  },
  {
    version: "1.6.0",
    datum: "2026-10-18",
    aenderungen: [
      { art: "neu", titel: "Neuer Mietvertrag entsteht als Entwurf mit PDF-Vorschau und wird erst nach der Unterschrift aktiviert" },
      { art: "neu", titel: "Selbstauskunft hochladen: Interessenten werden automatisch übernommen" },
      { art: "neu", titel: "Werte aus dem Vorvertrag der Einheit werden übernommen und gekennzeichnet" },
    ],
  },
  {
    version: "1.5.1",
    datum: "2026-10-17",
    aenderungen: [
      { art: "neu", titel: "Übergabe: Eingaben bleiben als Entwurf erhalten und kommen beim nächsten Öffnen zurück" },
    ],
  },
  {
    version: "1.5.0",
    datum: "2026-10-06",
    aenderungen: [
      { art: "neu", titel: "3D-Ansicht aller Immobilien: Häuser und Mietparteien räumlich ansehen, per Klick die Detailansicht öffnen" },
    ],
  },
  {
    version: "1.4.6",
    datum: "2026-09-21",
    aenderungen: [
      { art: "neu", titel: "Knopf „Mails“: alle versendeten Mails mit vollem Inhalt nachlesen" },
    ],
  },
  {
    version: "1.4.5",
    datum: "2026-09-16",
    aenderungen: [
      { art: "neu", titel: "Kündigungsbestätigung als PDF erstellen und per E-Mail senden" },
    ],
  },
  {
    version: "1.4.4",
    datum: "2026-09-11",
    aenderungen: [
      { art: "neu", titel: "Nebenkosten: Zahlung auf ein anderes Objekt buchen" },
      { art: "neu", titel: "Nebenkosten: Kategorie nachträglich aufteilen" },
    ],
  },
  {
    version: "1.4.3",
    datum: "2026-09-10",
    schwerpunkt: "Nebenkosten-Zuordnung als Arbeitsplatz",
    aenderungen: [
      {
        art: "verbessert",
        titel: "Der Reiter „Nebenkosten\" sieht aus und arbeitet wie „Alle Zahlungen\"",
        detail:
          "Ausgaben ohne Objekt stehen in einer Tabelle in voller Breite, nach Monaten gruppiert und zunächst eingeklappt, mit Suche, Zeitraum und Kategoriefilter. Rechts zeigt die Detailspalte den vollen Verwendungszweck, den KI-Vorschlag mit Begründung und Sicherheit sowie die Objektliste — ein Klick ordnet zu, danach springt die Auswahl zur nächsten Ausgabe. Das Ziehen der Karten auf Objektkacheln entfällt.",
      },
      {
        art: "neu",
        titel: "Sichten „Zugeordnet\" und „Ausgeblendet\"",
        detail:
          "Bereits zugeordnete Ausgaben lassen sich mit ihrem Objekt durchsehen und umhängen. Ausgeblendete Ausgaben waren bisher nirgends mehr zu sehen; jetzt gibt es dafür eine eigene Sicht mit „Wieder einblenden\".",
      },
      {
        art: "neu",
        titel: "KI-Vorschläge auf Knopfdruck",
        detail:
          "Der Knopf „KI-Vorschläge\" in der Leiste lässt neue Ausgaben klassifizieren. Die Funktion war vorhanden, aber an keinen Knopf gebunden.",
      },
      {
        art: "behoben",
        titel: "Nebenkosten-Listen wären ab 1000 Ausgaben still abgeschnitten worden",
        detail:
          "Beide Listen luden ohne Seitenschleife; mit 541 offenen und 529 zugeordneten Ausgaben war die Grenze absehbar. Sie laden jetzt seitenweise und parallel.",
      },
    ],
  },
  {
    version: "1.4.2",
    datum: "2026-09-09",
    aenderungen: [
      {
        art: "verbessert",
        titel: "Der Knopf \"Vermieter\" heißt jetzt \"Stammdaten\" und zeigt nur die eigene Gesellschaft",
        detail:
          "Bisher standen dort drei Gesellschaften zur Auswahl. Zwei davon waren beim Aufbau aus alten Verträgen übernommen worden, gehören aber zu keinem Objekt und in keinen Mietvertrag; ein Klick darauf hätte falsche Daten in den Vertragskopf gebracht. Die Maske zeigt jetzt nur noch die hinterlegte Standardgesellschaft.",
      },
    ],
  },
  {
    version: "1.4.1",
    datum: "2026-09-08",
    schwerpunkt: "Zahlungen: schneller und übersichtlicher",
    aenderungen: [
      {
        art: "verbessert",
        titel: "Monate in der Zahlungsübersicht sind zunächst eingeklappt",
        detail:
          "Die Übersicht beginnt mit einer Zeile je Monat mit Anzahl und Summe; ein Klick auf die Monatszeile zeigt die Buchungen, ein Knopf in der Leiste klappt alle Monate auf oder zu. Bei einer Textsuche werden die Treffer immer angezeigt, damit nichts versteckt bleibt. Der Sprung aus dem Hinweis auf verdächtige Zuordnungen öffnet den betroffenen Monat selbst.",
      },
      {
        art: "verbessert",
        titel: "Zahlungsübersicht bleibt auch bei tausenden Buchungen flüssig",
        detail:
          "Gezeichnet wird nur, was gerade im Fenster sichtbar ist; beim Scrollen kommen die nächsten Zeilen nach. Vorher standen alle Buchungen gleichzeitig auf der Seite, was auf einem schwächeren Rechner mehrere Sekunden je Sortierung oder Suche kostete. Die vier Datenpakete der Übersicht werden außerdem gleichzeitig statt nacheinander geladen, und ein Wechsel zwischen Fenstern lädt nicht mehr jedes Mal alles neu.",
      },
      {
        art: "verbessert",
        titel: "Übernahme nach dem CSV-Import spart zwei Datenbankabfragen je Buchung",
        detail:
          "Ob eine Buchung schon vorhanden ist und ob am Vertrag eine Bankverbindung fehlt, wird jetzt einmal für den ganzen Import nachgesehen statt für jede Zeile einzeln. Die Prüfung je Zeile und die Reihenfolge des Speicherns sind unverändert; gemessen brauchte die Übernahme vorher rund 150 Millisekunden je Buchung, also etwa 18 Sekunden für 120 Zeilen.",
      },
    ],
  },
  {
    version: "1.4.0",
    datum: "2026-09-07",
    schwerpunkt: "Zahlungsverwaltung: Übersicht und Import-Prüfung neu aufgebaut",
    aenderungen: [
      {
        art: "verbessert",
        titel: "Alle Zahlungen als Tabelle in voller Breite",
        detail:
          "Bisher stand links eine Kartenliste mit sechs bis sieben Buchungen je Bildschirm, rechts blieb die Hälfte leer. Jetzt füllt eine Tabelle den Bildschirm — rund 25 Buchungen auf einen Blick, sortierbar per Klick auf Datum, Betrag, Kategorie oder Zuordnung, mit Zwischensumme je Monat und einer schmalen Detailspalte rechts, die sich ausblenden lässt. Pfeiltasten blättern durch die Zeilen, Enter öffnet die Zuordnung, ein Knopf schaltet in den Vollbildmodus.",
      },
      {
        art: "neu",
        titel: "Filter nach Zuordnung, Zeitraum-Vorgaben und bessere Suche",
        detail:
          "„Alle / Zugeordnet / Nicht zugeordnet\" mit einem Klick, der Zeitraum über Vorgaben wie „Letzter Monat\" oder „Dieses Jahr\". Buchungen, die einen Mietvertrag brauchen und keinen haben, sind in der Tabelle als „Offen\" markiert. Die Suche findet Beträge auch als „1.250,50\" oder „1250,5\" und zeigt die Summe der gefundenen Buchungen an.",
      },
      {
        art: "verbessert",
        titel: "Prüfung der Zuordnungsvorschläge nach dem CSV-Import im Vollbild",
        detail:
          "Jede Buchung steht in einer Zeile; vorher brach der Verwendungszweck auf mehrere Zeilen um und die Liste wurde lang. Über „Offen\", „Unsicher\" und „Geändert\" lassen sich nur die Fälle einblenden, die Aufmerksamkeit brauchen; „Nächster Prüffall\" springt direkt dorthin. Die Korrektur — Mietvertrag oder Objekt wählen — geschieht in der Spalte rechts, ohne ein zweites Fenster. Was gespeichert wird, ist unverändert.",
      },
      {
        art: "behoben",
        titel: "Objektbezug blieb beim Kategoriewechsel stehen",
        detail:
          "Wurde in der Import-Prüfung ein als Nebenkosten vorgeschlagener Umsatz auf Miete umgestellt, ohne einen Vertrag zu wählen, blieb das Objekt unsichtbar am Datensatz hängen. Eine Zahlung darf aber entweder am Vertrag oder am Objekt hängen, sonst zählt sie doppelt. Der Objektbezug wird jetzt abgeräumt.",
      },
      {
        art: "behoben",
        titel: "Gleichartige Buchungen am selben Tag fielen beim Übernehmen weg",
        detail:
          "Zwei Umsätze mit gleichem Tag, Betrag, Konto und Textanfang galten als eine Buchung. War nur eine davon gewählt, wurde die zweite beim Übernehmen stillschweigend verworfen. Jetzt werden beide gespeichert.",
      },
      {
        art: "behoben",
        titel: "Zuordnungsdialog und Import-Prüfung teilten sich eine Vertragsliste",
        detail:
          "Welche Verträge im Zuordnungsdialog erschienen, hing davon ab, welches Fenster zuerst geladen hatte; beendete Verträge fehlten dann. Beide Listen sind jetzt getrennt, und die Import-Prüfung bietet auch beendete Verträge an — für Zahlungen, die nach dem Auszug eingehen.",
      },
    ],
  },
  {
    version: "1.3.0",
    datum: "2026-09-04",
    schwerpunkt: "Mietvertrag: Betriebskosten im Vertrag ausweisen",
    aenderungen: [
      {
        art: "neu",
        titel: "Der Mietvertrag zeigt die Betriebskosten jetzt einzeln mit Betrag",
        detail:
          "Im Vertrag steht eine Aufstellung mit einem Betrag je Kostenart, darunter die Summe der Vorauszahlung und die Summe der monatlichen Zahlungen. Vorher war nur der Gesamtbetrag genannt; wofür er erhoben wird, ging aus dem Vertrag nicht hervor. Die Beträge werden beim Anlegen des Vertrags erfasst und dort gespeichert, sodass ein Nachdruck später denselben Vertrag ergibt.",
      },
      {
        art: "neu",
        titel: "Vermieterdaten lassen sich selbst pflegen",
        detail:
          "Über \"Vermieter\" im Kopfbereich sind Firmierung, Vertretung, Anschrift, Handelsregister und Bankverbindung der vermietenden Gesellschaften einzusehen und zu ändern. Das ging bisher gar nicht. Bei der NiImmo Wohnungsbaugesellschaft mbH fehlte deshalb die Bankverbindung — ohne Mietkonto lässt sich kein Vertrag erzeugen. Die IBAN wird beim Eintippen auf ihre Prüfziffer geprüft.",
      },
      {
        art: "verbessert",
        titel: "Vertragsaufbau folgt der Hausvorlage bis 2.19",
        detail:
          "Die Kostenarten sind jetzt wie in der gewohnten Word-Vorlage bis 2.19 durchnummeriert, einschließlich Rauchwarnmelder und Abgasmessung. Außerdem umfasst der Abschnitt über besondere Einrichtungen wieder Fahrstuhl und Gemeinschaftsempfangsanlage — Kosten dafür dürfen nur umgelegt werden, wenn der Vertrag die Einrichtung auch regelt.",
      },
      {
        art: "behoben",
        titel: "Bei nur einem Mieter fehlte im Vertrag ein Paragraph",
        detail:
          "Der Vertrag sprang von § 22 auf § 24 und sah aus, als fehle eine Seite. Die Zählung ist jetzt lückenlos; der Abschnitt regelt zusätzlich, wer beim Tod des Mieters in das Mietverhältnis eintritt.",
      },
      {
        art: "behoben",
        titel: "Widersprüchliche Betriebskosten werden nicht mehr gedruckt",
        detail:
          "Ergeben die Einzelbeträge eine andere Summe als die vereinbarte Vorauszahlung, wird kein Vertrag erzeugt und der Unterschied angezeigt. Ein Vertrag mit zwei Beträgen für dieselbe Sache müsste im Streitfall ein Gericht auflösen.",
      },
    ],
  },
  {
    version: "1.2.0",
    datum: "2026-09-03",
    schwerpunkt: "Zugang für die Buchhaltung",
    aenderungen: [
      {
        art: "neu",
        titel: "Die Buchhaltung hat einen eigenen Zugang",
        detail:
          "buchhaltung@niimmo.de kann sich jetzt anmelden, mit denselben Rechten wie die Geschäftsführung. Bisher war die Buchhaltung zwar in Aufgaben markierbar, konnte die Meldungen aber nicht abrufen — die aufgelaufenen Hinweise sind jetzt erreichbar.",
      },
      {
        art: "neu",
        titel: "Passwort selbst zurücksetzen",
        detail:
          "Auf der Anmeldeseite lässt sich ein Link anfordern, mit dem man sich selbst ein neues Passwort vergibt. Das ging bisher überhaupt nicht: Ein vergessenes Passwort musste jemand von Hand beim Anbieter zurücksetzen. Der Link gilt eine Stunde und lässt sich nur einmal verwenden; aus Sicherheitsgründen verrät die Seite nie, ob es zu einer Adresse einen Zugang gibt.",
      },
    ],
  },
  {
    version: "1.1.0",
    datum: "2026-09-03",
    schwerpunkt: "Probleme direkt aus der Anwendung melden",
    aenderungen: [
      {
        art: "neu",
        titel: "Bildschirm aufnehmen und daraus sofort eine Aufgabe machen",
        detail:
          "Unten rechts, über dem Chat, sitzt jetzt ein Kamera-Knopf. Ein Klick nimmt den aktuellen Bildschirm auf, im selben Schritt entsteht daraus eine Aufgabe — mit Titel, Dringlichkeit und der Person, die sich darum kümmern soll. Bisher musste ein Problem gesondert beschrieben und auf anderem Weg verschickt werden.",
      },
      {
        art: "neu",
        titel: "Personen markieren, die es sofort erfahren sollen",
        detail:
          "Wer markiert wird, sieht die Meldung unmittelbar an der Glocke im Kopfbereich, ohne die Seite neu zu laden. Markierbar sind die Geschäftsführung, die Entwicklung und die Buchhaltung. Klappt keine Aufnahme, lässt sich auch ein eigenes Bild einfügen oder die Meldung ganz ohne Bild abschicken.",
      },
      {
        art: "neu",
        titel: "Aufgaben-Übersicht mit allen offenen Punkten",
        detail:
          "Erreichbar über „Aufgaben“ im Kopfbereich oder den Listen-Knopf unten rechts. Mit den Ansichten „Für mich“, „Offen“ und „Alle“, dazu Suche, Filter nach Art und Status sowie einem Verlauf je Aufgabe, in dem Rückfragen festgehalten werden.",
      },
      {
        art: "verbessert",
        titel: "Der Hausmeister-Zugang bleibt auf Zählerstände beschränkt",
        detail:
          "Aufgaben, Meldungen und Benachrichtigungen sind für diesen Zugang weder sichtbar noch abrufbar. Zuvor waren die internen Einträge grundsätzlich für jeden angemeldeten Zugang lesbar.",
      },
    ],
  },
  {
    version: "1.0.0",
    datum: "2026-09-03",
    schwerpunkt: "Einheitliche Zahlen und ein eindeutiges Vertragsende",
    aenderungen: [
      {
        art: "behoben",
        titel: "Vertragsende war in Karten- und Detailansicht unterschiedlich",
        detail:
          "Kündigungstermin und Mietende wurden getrennt geführt und nicht abgeglichen. Die Einheiten-Karte zeigte den einen, die Vertragsdetails den anderen Wert — bei 23 Verträgen wichen sie voneinander ab, zwei gekündigte Verträge standen im Detail sogar auf „Unbefristet“. Es gibt jetzt nur noch ein Vertragsende; die Altfälle wurden korrigiert.",
      },
      {
        art: "behoben",
        titel: "Befristete Verträge wurden fälschlich als gekündigt geführt",
        detail:
          "Sobald ein Mietende in der Zukunft eingetragen war, sprang der Status automatisch auf „gekündigt“ — auch ohne jede Kündigung. Das passiert nicht mehr.",
      },
      {
        art: "behoben",
        titel: "Mietaufstellung und Dashboard zeigten unterschiedliche Kaltmieten",
        detail:
          "Dashboard, Mietaufstellung und Mietübersicht zählten jeweils andere Verträge: einmal einen erst im Oktober beginnenden Vertrag, einmal neun bereits beendete. Alle drei rechnen jetzt nach derselben Regel — es zählt, was am Stichtag tatsächlich läuft.",
      },
      {
        art: "behoben",
        titel: "Spalte „Gesamt“ der Mietaufstellung enthielt keine Betriebskosten",
        detail:
          "Sie stand direkt hinter Kaltmiete und Betriebskosten, zeigte aber nur die Kaltmiete — es fehlten rund 12.800 € im Monat. Die Spalte heißt jetzt „Warmmiete“ und enthält beides.",
      },
      {
        art: "behoben",
        titel: "Jahreswerte und Flächensumme fehlten im Ausdruck",
        detail:
          "In der gedruckten Aufstellung blieb „SOLL p.a.“ leer, obwohl „SOLL p.m.“ einen Betrag zeigte, und die Quadratmeter-Gesamtsumme war gar nicht gefüllt. Beides wird jetzt ausgewiesen, dazu der Überschuss auch für die SOLL-Miete.",
      },
      {
        art: "behoben",
        titel: "Soll-Ist-Vergleich verglich Warmmiete gegen Kaltmiete",
        detail:
          "Die Differenzspalte im Ausdruck war um die Betriebskosten verschoben. IST und SOLL sind jetzt beide Kaltmieten.",
      },
      {
        art: "behoben",
        titel: "Annuität und Überschuss der Mietübersicht waren ohne Abzug",
        detail:
          "Die Annuität wurde aus einem Feld gelesen, das bei keinem Objekt gefüllt war — der ausgewiesene „Überschuss“ war damit die ungekürzte Jahresmiete. Sie kommt jetzt aus den hinterlegten Darlehen.",
      },
      {
        art: "neu",
        titel: "Zahlungen lassen sich direkt im Mietvertrag auf Nebenkosten umbuchen",
        detail:
          "Bisher fehlten „Nebenkosten“ und „Nichtmiete“ in der Auswahl — eine falsch zugeordnete Versorgerrechnung ließ sich nur über den Umweg Zahlungsverwaltung korrigieren. Jetzt geht es direkt in der Zahlungs-Timeline, und die Zahlung landet automatisch beim richtigen Objekt.",
      },
      {
        art: "behoben",
        titel: "Umgebuchte Zahlungen waren danach nirgends mehr auffindbar",
        detail:
          "Beim Umbuchen auf Nebenkosten fiel der Mieterbezug weg, ohne dass ein Objektbezug entstand — die Zahlung verschwand aus der Mieter-Timeline und tauchte in der Nebenkostenabrechnung nie auf. Das Objekt wird jetzt immer mitgesetzt. Lässt es sich nicht ermitteln, bricht das Umbuchen mit einem Hinweis ab, statt die Zahlung zu verlieren.",
      },
      {
        art: "verbessert",
        titel: "Nebenkosten je Objekt: Suche und vollständige Zahlungsliste",
        detail:
          "Die Ansicht zeigte nur offene Posten aus zwei Jahren, nach Monaten gruppiert und beim Öffnen komplett zugeklappt — sie wirkte leer, obwohl Zahlungen darin lagen. Neu: Suche über Empfänger, Verwendungszweck, Betrag und Datum, ein Umschalter auf alle Zahlungen des Objekts über alle Jahre, und eine durchgehende Liste statt Monatskacheln.",
      },
      {
        art: "neu",
        titel: "Versionsnummer und diese Übersicht",
        detail:
          "Oben im Kopf steht jetzt die laufende Version. Ein Klick darauf öffnet diese Liste aller Updates.",
      },
    ],
  },
];

/** Die ausgelieferte Version. Kommt aus package.json über den Build. */
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0";

export const BUILD_DATE: string =
  typeof __BUILD_DATE__ !== "undefined" ? __BUILD_DATE__ : "";

export const COMMIT_SHA: string =
  typeof __COMMIT_SHA__ !== "undefined" ? __COMMIT_SHA__ : "unbekannt";

/**
 * Das Release zur laufenden Version — oder das neueste dokumentierte, falls
 * die Changelog-Pflege einmal hinter package.json zurückbleibt.
 */
export const AKTUELLES_RELEASE: Release | undefined =
  RELEASES.find((r) => r.version === APP_VERSION) ?? RELEASES[0];
