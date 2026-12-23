// Werkzeugkatalog und Selbstbeschreibung des NiImmo-MCP-Servers (16.11.2026).
// Ohne Bibliotheksimporte — Vitest prüft Katalog und Schemas (src/utils/mcp/*.test.ts).

import type { ServerBeschreibung } from './protokoll.ts';
import type { Werkzeug } from './werkzeug.ts';
import { ANSCHRIFTEN_WERKZEUGE } from './werkzeuge/anschriften.ts';
import { BESTAND_WERKZEUGE } from './werkzeuge/bestand.ts';
import { BKA_SCHREIBEN_WERKZEUGE } from './werkzeuge/bkaSchreiben.ts';
import { HOCHLADE_WERKZEUGE } from './werkzeuge/hochladen.ts';
import { KUENDIGUNG_WERKZEUGE } from './werkzeuge/kuendigung.ts';
import { MIETKONTO_WERKZEUGE } from './werkzeuge/mietkonto.ts';
import { NEBENKOSTEN_WERKZEUGE } from './werkzeuge/nebenkosten.ts';
import { NEBENKOSTEN_SCHREIBEN } from './werkzeuge/nebenkostenSchreiben.ts';
import { PFLEGE_WERKZEUGE } from './werkzeuge/pflege.ts';
import { SCHREIBEN_WERKZEUGE } from './werkzeuge/schreiben.ts';
import { SCHREIBVORLAGEN_WERKZEUGE } from './werkzeuge/schreibvorlagen.ts';
import { VERSAND_WERKZEUGE } from './werkzeuge/versand.ts';
import { STAMMDATEN_WERKZEUGE } from './werkzeuge/stammdaten.ts';
import { VERTRAGS_WERKZEUGE } from './werkzeuge/vertraege.ts';
import { VERTRAGSDOKUMENT_WERKZEUGE } from './werkzeuge/vertragsdokumente.ts';
import { VERTRAGSGERUEST_WERKZEUGE } from './werkzeuge/vertragsgeruest.ts';
import { VERWALTUNGS_WERKZEUGE } from './werkzeuge/verwaltung.ts';
import { ZAEHLER_WERKZEUGE } from './werkzeuge/zaehler.ts';
import { ZAHLUNGS_WERKZEUGE } from './werkzeuge/zahlungen.ts';
import { ZAHLUNG_AUFTEILEN_WERKZEUGE } from './werkzeuge/zahlungAufteilen.ts';

export const WERKZEUGE: readonly Werkzeug[] = [
  ...BESTAND_WERKZEUGE,
  ...MIETKONTO_WERKZEUGE,
  ...ZAHLUNGS_WERKZEUGE,
  ...ZAHLUNG_AUFTEILEN_WERKZEUGE,
  ...VERTRAGS_WERKZEUGE,
  ...PFLEGE_WERKZEUGE,
  ...ZAEHLER_WERKZEUGE,
  ...ANSCHRIFTEN_WERKZEUGE,
  ...VERWALTUNGS_WERKZEUGE,
  ...HOCHLADE_WERKZEUGE,
  ...VERTRAGSDOKUMENT_WERKZEUGE,
  ...NEBENKOSTEN_WERKZEUGE,
  ...NEBENKOSTEN_SCHREIBEN,
  ...STAMMDATEN_WERKZEUGE,
  ...VERTRAGSGERUEST_WERKZEUGE,
  ...SCHREIBEN_WERKZEUGE,
  ...SCHREIBVORLAGEN_WERKZEUGE,
  ...VERSAND_WERKZEUGE,
  ...BKA_SCHREIBEN_WERKZEUGE,
  ...KUENDIGUNG_WERKZEUGE,
];

export const SERVER: ServerBeschreibung = {
  name: 'niimmo',
  titel: 'NiImmo Immobilienverwaltung',
  // 1.1.0 am 30.11.2026: Vertragsdokumente mit Art, Vorlagen, Rechte für Claude, idempotentHint
  // 1.2.0 am 01.12.2026: vorhandene Dokumente als Vertragsdokument einordnen, eigene Fehlablagen ausblenden
  // 1.3.0 am 04.12.2026: Betriebskosten lesen (Kostenarten, Kostenpositionen, offene Ausgaben, Abrechnung, Auswertung)
  // und pflegen (Kostenpositionen, Aufteilen, Schlüssel, Verbrauch, Vorauszahlung, BKA-Forderungen)
  // 1.4.0 am 04.12.2026: Stammdaten (Hausangaben, Einheit, Darlehen anlegen/löschen, Marktdaten, Indexmiete,
  // Zugang der Betriebskostenabrechnung)
  // 1.5.0 am 06.12.2026: Vertragsgerüst (Text des Mietvertrags) lesen, als Entwurf bearbeiten, Vorschau, aktivieren
  // 1.6.0 am 06.12.2026: Schreiben erzeugen und ablegen (ohne Versand), zuerst das Mieterhöhungsverlangen
  // 1.7.0 am 06.12.2026: Mahnung und Kündigungsbestätigung erstellen, ablegen und versenden (Versand-Vorschau mit
  // Freigabe-Code, über send-mahnung und send-kuendigungsbestaetigung; Recht schreiben_versenden)
  // 1.8.0 am 11.12.2026: Betriebskostenabrechnung als Schreiben (ablegen, per E-Mail nach Freigabe-Code über
  // send-nebenkostenabrechnung) und Kündigung durch den Vermieter (Vorschau mit Freigabe-Code, aussprechen)
  // 1.9.0 am 16.12.2026: Schreibvorlagen (Text der Betriebskostenabrechnung, eigene Vorlagen wie die
  // Vermieterbescheinigung) als Entwurf bearbeiten und aktivieren; eigene Schreiben erstellen und ablegen
  // 1.10.0 am 17.12.2026: Korrespondenzanschriften (Post an ausgezogene Mieter, In- und Ausland) anzeigen, hinterlegen,
  // korrigieren, entfernen; alle Schreiben wählen die Anschrift danach
  // 1.11.0 am 17.12.2026: Zahlungen aufteilen und zuordnen (mehrere Verträge, Objekte, Kostenarten, Belege) nach
  // Freigabe-Code, Aufteilung ändern und aufheben — dieselben DB-Funktionen wie die App; Recht zahlungen_aufteilen
  // 1.12.0 am 19.12.2026: Schreibvorlagen auch für Mahnung, Mieterhöhung, Kündigung, Kündigungsbestätigung und die
  // E-Mails zu Mahnung, Bestätigung und Betriebskostenabrechnung
  // 1.13.0 am 23.12.2026: Zähler mit eigener Identität — Nummer berichtigen und Zählerwechsel getrennt, Ein- und
  // Auszugsstände mit Ablesetag, Verbrauch je Vertrag über Zählerwechsel hinweg
  version: '1.13.0',
  hinweise: [
    'Zugang zur Immobilienverwaltung der NiImmo Gruppe (Objekte, Einheiten, Mieter, Mietverträge, Mietkonten, Zahlungen,',
    'Zähler, Aufgaben, Versicherungen, Darlehen, Dokumente). Jeder Aufruf läuft mit den Rechten des angemeldeten Kontos.',
    '',
    'Regeln:',
    '- IDs nie raten: immer aus suche, objekte_auflisten oder einem anderen Lesewerkzeug übernehmen.',
    '- Vor jeder Änderung den Datensatz lesen und dem Nutzer knapp sagen, was sich ändert; bei Geldbeträgen, Löschungen und',
    '  Kündigungen ausdrücklich nachfragen.',
    '- Beträge in Euro, Tage als JJJJ-MM-TT, Monate als JJJJ-MM. „Heute“ ist der Kalendertag in Deutschland.',
    '- Rückstand = fällige Forderungen minus Zahlungen; die Monatsmiete ist am 8. fällig. Rückstand und Guthaben nur aus',
    '  mietkonto_anzeigen bzw. rueckstaende_auflisten übernehmen, nie selbst aus Einzelbuchungen summieren.',
    '- Sammelzahlungen und Rechnungen über mehrere Verträge, Objekte oder Kostenarten: zahlung_aufteilung_anzeigen, Teilbeträge',
    '  aus dem Beleg (Rechnung, Zahlungsavis) oder der Angabe des Nutzers bilden — nie schätzen —, zahlung_aufteilen_vorschau',
    '  zeigen (Teile, Folgen für erstellte Abrechnungen) und erst nach seinem ausdrücklichen Ja zahlung_aufteilen mit dem',
    '  freigabe_code. Ohne Freigabe nie aufteilen. Zurück geht es mit zahlung_aufteilung_aufheben (ebenfalls mit Vorschau).',
    '- Zähler: Eine andere Nummer am Gerät ist entweder ein Tippfehler (zaehlernummer_aendern) oder ein neuer Zähler',
    '  (zaehler_wechseln, mit Tag, End- und Anfangsstand) — immer nachfragen, nie annehmen. Ablesedatum, Mietbeginn,',
    '  Übergabe- und Vertragsdatum sind verschiedene Tage. Fehlt ein Stand, das sagen und nichts schätzen.',
    '- Die Mahnstufe steigt nur durch den Versand einer Mahnung (mahnung_versenden) — von Hand lässt sie sich nur senken.',
    '- Dateien hochladen geht über dokument_upload_vorbereiten und dokument_upload_abschliessen: dazwischen die Datei',
    '  aus der Arbeitsumgebung per HTTP-PUT an die upload_url schicken (curl-Befehl steht in der Antwort).',
    '- Mietvertrags-Dokumente mit dokumentart ablegen: entwurf, unterschrieben (hebt „Unterschrift ausstehend“ auf),',
    '  anlage oder ergaenzend; vorher vertragsdokumente_anzeigen. Nichts wird überschrieben, jede Ablage ist eine neue',
    '  Version; dieselbe Datei ein zweites Mal ergibt kein zweites Dokument. Bei „unterschrieben“ vorher nachfragen.',
    '- Liegt ein Dokument, das zum Mietvertrag gehört, falsch (z. B. unter Mieterunterlagen), es mit',
    '  dokument_als_vertragsdokument_einordnen einordnen — nicht umsortieren und nicht neu hochladen. Eigene falsch',
    '  abgelegte Entwürfe, Anlagen und Ergänzungen blendet dokument_loeschen aus.',
    '- Den Text des Mietvertrags, den die App druckt, bestimmt das Vertragsgerüst: vertragsgeruest_bausteine erklärt',
    '  Aufbau, Platzhalter und Bedingungen. Ablauf: vertragsgeruest_entwurf_anlegen, vertragsgeruest_bearbeiten,',
    '  vertragsgeruest_vorschau und vertragsgeruest_unterschiede zeigen, aktivieren erst nach ausdrücklicher Zustimmung.',
    '  Rechtlich heikle Klauseln (Schönheitsreparaturen, Kleinreparaturen, Kaution, Kündigung) auf Wirksamkeit hinweisen.',
    '- Die Mietvertragsvorlage als Datei (DOCX/PDF) liegt zentral: vorlagen_auflisten, vorlage_link; neue Version per',
    '  Upload mit ziel „vorlage“. Der Generator füllt diese Datei nicht aus, er druckt das Vertragsgerüst.',
    '- Betriebskosten: nebenkostenabrechnung_berechnen rechnet die Abrechnung eines Objekts und Jahres genau wie die App',
    '  (Anteile je Mieter und Leerstand, Vorauszahlungen, Saldo, Sperrgründe); nebenkosten_auswertung vergleicht Jahre und',
    '  Objekte (€/m², Vorjahr, Leerstand, Deckung). Salden nie selbst aus Kostenpositionen nachrechnen. Leerstandskosten',
    '  trägt der Vermieter. Abgerechnet wird erst nach Ablauf des Jahres. Das Schreiben je Mieter: bka_abrechnung_vorschau,',
    '  dann bka_abrechnung_ablegen (PDF für die Post; danach den Zugang mit bka_zugang_bestaetigen) oder per E-Mail',
    '  bka_abrechnung_versand_vorschau und bka_abrechnung_versenden (wie unten beim Versenden).',
    '  Pflegen: Ausgaben mit kostenposition_anlegen einer Kostenart zuordnen, Schlüssel, Verbrauch und Vorauszahlung',
    '  klären, bis keine Sperrgründe mehr bestehen; bka_forderungen_eintragen erst mit nur_vorschau zeigen.',
    '- Indexmiete: indexmiete_berechnen zeigen, indexanpassung_erfassen erst, wenn das Schreiben an den Mieter verschickt',
    '  ist (zugang_am = Tag des Zugangs). Basiszins und VPI kommen automatisch; marktdaten_korrigieren nur bei fehlendem',
    '  oder falschem Wert und nach Rückfrage.',
    '- Schreibvorlagen bestimmen den Wortlaut aller Schreiben — Mahnung (alle drei Stufen), Mieterhöhung, Kündigung,',
    '  Kündigungsbestätigung, Betriebskostenabrechnung —, der E-Mails dazu (Schlüssel mit _mail) und eigener Schreiben',
    '  (etwa einer Vermieterbescheinigung): schreibvorlagen_auflisten, schreibvorlage_bausteine (Aufbau, Platzhalter,',
    '  Bedingungen, Pflichtangaben), dann schreibvorlage_entwurf_anlegen, schreibvorlage_bearbeiten,',
    '  schreibvorlage_vorschau und schreibvorlage_unterschiede zeigen; aktivieren erst nach ausdrücklicher Zustimmung. Ab',
    '  dann drucken App und Claude den neuen Text. Bei Mahnung, Mieterhöhung und Kündigung vorher auf rechtliche Folgen',
    '  einer Änderung hinweisen (Fristen, Begründung, Schriftform). Ein Schreiben, für das es noch',
    '  keine Vorlage gibt, als eigene Vorlage anlegen (inhalt mit art „eigen“ und eigenen Feldern) und mit brief_vorschau',
    '  und brief_ablegen erstellen — nie außerhalb nachbauen. Was nur ein Schreiben betrifft (Grundlage der Kosten, weitere',
    '  Anlagen), gehört in zusatztext und weitere_anlagen, nicht in die Vorlage.',
    '- Anschriften: Die Mietsache (Objekt) und die Anschrift bei Vertragsschluss (mieter_aendern, steht im Mietvertrag)',
    '  bleiben, wie sie sind. Wohin Post nach dem Auszug geht, ist die Korrespondenzanschrift: mieter_anschriften_anzeigen,',
    '  korrespondenzanschrift_hinterlegen (ab gueltig_ab, auch im Ausland), korrigieren nur bei Tippfehlern. Jedes',
    '  Schreiben wählt die am Briefdatum geltende Anschrift; meldet eine Vorschau neue_anschrift_fehlt, den Nutzer nach',
    '  der neuen Anschrift fragen, statt an die Mietsache zu schreiben. Erstellte Schreiben ändern sich dadurch nie.',
    '- Meldet ein Werkzeug ein fehlendes Recht für Claude, kann es nur ein Admin in der App erteilen — nicht umgehen.',
    '- Schreiben (Mieterhöhungsverlangen, Mahnung, Kündigungsbestätigung) erstellt Claude im Briefbogen der App: erst',
    '  …_vorschau zeigen (Eckdaten, Sperren, Hinweise, gedruckter Text — den Brieftext im Chat wiedergeben), dann nach',
    '  Zustimmung …_ablegen mit denselben Angaben und freigegebene_vorlage_version = vorlage.version der Vorschau; den Link zum PDF weitergeben. Das Mieterhöhungsverlangen geht per Post oder Bote raus.',
    '- Versenden (Mahnung, Kündigungsbestätigung, Betriebskostenabrechnung): erst …_versand_vorschau und dem Nutzer die Mail vollständig zeigen',
    '  (an, Kopie, Betreff, Text, Anhang) bzw. die Postbuchung mit ihren Folgen; dann ausdrücklich fragen, ob versendet',
    '  werden soll. Erst nach seinem Ja …_versenden mit demselben freigabe_code. Ändert sich etwas, neu vorschauen. Nie',
    '  ohne Freigabe versenden, nie Empfänger außerhalb der Mieterdaten. Die fristlose Kündigung (Mahnstufe 3) braucht',
    '  die Schriftform: ausdrucken, unterschreiben, einwerfen lassen — erst danach als Post buchen (versendet_am erfragen).',
    '- Kündigung durch den Vermieter: kuendigung_vorschau zeigen (Frist, Gründe, Folgen, Brieftext); die Gründe nur so,',
    '  wie der Nutzer sie nennt — nie ergänzen oder erfinden. Erst nach seinem ausdrücklichen Ja kuendigung_aussprechen',
    '  mit dem freigabe_code. Das Schreiben muss unterschrieben per Bote oder Einschreiben zugehen (§ 568 BGB), nie per',
    '  Mail. Fristlos wegen Zahlungsverzug nur über die Mahnung (Stufe 3); eine Kündigung des Mieters mit kuendigung_erfassen.',
    '- Mietvertrag als PDF, Übergabeprotokoll, die Vermietung einer Einheit und der Import von Kontoauszügen gehen nur in',
    '  der App: https://dashboard.niimmo.de',
  ].join('\n'),
};
