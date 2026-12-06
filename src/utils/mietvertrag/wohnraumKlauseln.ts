/**
 * Klauseltexte für den Wohnraum-Mietvertrag der NiImmo. Seit 06.12.2026 steht der Text im Vertragsgerüst
 * (Datenbank, Startfassung in supabase/functions/_shared/mietvertragStartgeruest.ts); hier bleiben die Typen der
 * Absätze und die Liste der Abweichungen von der Word-Vorlage.
 *
 * Grundlage ist die Word-Hausvorlage (zuletzt verwendet im Vertrag vom
 * 01.01.2025). Aufbau, Paragraphenfolge und Ton wurden übernommen; 30 Klauseln
 * mussten geändert werden, weil sie nach der BGH-Rechtsprechung unwirksam
 * gewesen wären. Jede Abweichung ist in AENDERUNGEN dokumentiert und wird auf
 * der letzten Seite des Vertrags nicht mit ausgegeben — sie dient der internen
 * Nachvollziehbarkeit und der anwaltlichen Freigabe.
 *
 * WICHTIG: Dieser Text ist nicht anwaltlich geprüft. Vor dem ersten
 * Produktiveinsatz muss NiImmo ihn freigeben lassen.
 */
import type { TabellenZeile } from '../pdf/briefLayout';
import { rendereGeruest, type Vertragsgeruest } from '../../../supabase/functions/_shared/mietvertragGeruest.ts';
import { geruestKontext } from './geruestKontext';
import type { MietvertragDaten } from './typen';
import type { Kostentabelle } from './vertragsLayout';

export interface Absatz {
  /** Gliederungsziffer wie „1." oder „2.1" — optional. */
  nummer?: string;
  text: string;
  bold?: boolean;
  /** Ohne Blocksatz rendern, z. B. für Aufzählungen und Beträge. */
  linksbuendig?: boolean;
  /**
   * Betragstabelle statt Fließtext. Die Kostenaufstellung des § 4 ist der
   * Teil, den Mieter und Buchhaltung tatsächlich lesen — sie gehört in eine
   * Spalte, nicht in einen Satz.
   */
  tabelle?: TabellenZeile[];
  /** Betriebskostenaufstellung des § 4 mit Nummer, Kostenart, Verteilerschlüssel und Betrag. */
  kosten?: Kostentabelle;
  /** Ohne Absatzabstand zum nächsten Absatz — für Gesetzestext mit vielen kurzen Zeilen. */
  eng?: boolean;
}

export interface Paragraph {
  nummer: string;
  titel: string;
  absaetze: Absatz[];
}

export interface Aenderung {
  paragraph: string;
  bestand: string;
  neu: string;
  grund: string;
}

/**
 * Was gegenüber der Word-Vorlage geändert wurde. Wird als Anlage für die
 * anwaltliche Freigabe ausgegeben.
 */
export const AENDERUNGEN: Aenderung[] = [
  {
    paragraph: '§ 5',
    bestand: 'Wertsicherungsklausel auf Indexbasis 2000 = 100, dazu ein von der IHK zu benennender Sachverständiger, der die Miethöhe nach § 317 BGB bestimmt.',
    neu: 'Seit 08.11.2026 auf Kundenwunsch die Wertsicherungsklausel im Wortlaut der Vorlage, nur mit Basis 2020 = 100; wahlweise die ortsübliche Vergleichsmiete nach § 558 BGB oder eine Staffel. Sachverständigenklausel gestrichen.',
    grund: 'Die Basis 2000 = 100 wird vom Statistischen Bundesamt nicht mehr fortgeschrieben. Die Sachverständigenklausel stammt aus einem Gewerbeformular und ist im Wohnraummietrecht unwirksam.',
  },
  {
    paragraph: '§ 6 Ziff. 2',
    bestand: '„Für die Rechtzeitigkeit der Zahlung kommt es auf den Zugang beim Vermieter, nicht auf die Absendung des Geldes an."',
    neu: 'Rechtzeitig ist die Zahlung, wenn der Zahlungsauftrag fristgerecht erteilt wurde und das Konto gedeckt war.',
    grund: 'BGH VIII ZR 222/15: Die Klausel bürdet dem Mieter das Verzögerungsrisiko der Banken auf und ist unwirksam.',
  },
  {
    paragraph: '§ 6 Ziff. 3',
    bestand: 'Mahnkosten 11,00 € je Mahnung, Rücklastschrift 10,00 €, Buchungspauschale 3,50 € bei Nichtteilnahme am Lastschriftverfahren.',
    neu: 'Ersatz der tatsächlich entstandenen Kosten mit ausdrücklichem Recht des Mieters, geringeren Schaden nachzuweisen. Buchungspauschale gestrichen.',
    grund: 'Pauschalen weit über dem typischen Schaden sind nach § 309 Nr. 5 BGB unwirksam. Die Buchungspauschale verlangt Entgelt für eine Leistung, die der Vermieter ohnehin schuldet.',
  },
  {
    paragraph: '§ 7',
    bestand: 'Aufrechnungsverbot des Mieters während des laufenden Mietverhältnisses; Kosten der Kautionsverwahrung trägt der Mieter.',
    neu: 'Aufrechnung mit unbestrittenen oder titulierten Forderungen zulässig, Rechte aus §§ 536a, 539 BGB und § 556b Abs. 2 BGB ausdrücklich unberührt. Zur Verwahrung keine Regelung; seit 04.11.2026 auf Kundenwunsch auch keine Absätze zu Teilzahlung und getrennter Anlage, dafür das Kautionskonto mit Kreditinstitut.',
    grund: '§ 556b Abs. 2 BGB ist zwingend. Teilzahlung (§ 551 Abs. 2) und getrennte Anlage (§ 551 Abs. 3 BGB) gelten kraft Gesetzes; die Kosten der Anlage sind nicht abwälzbar.',
  },
  {
    paragraph: '§ 9 Ziff. 2',
    bestand: 'Untervermietung nur mit Erlaubnis; Vorausabtretung der Untermietforderungen an den Vermieter.',
    neu: 'Anspruch auf Erlaubnis nach § 553 BGB ausformuliert, erlaubnisfreie Aufnahme naher Angehöriger klargestellt, Abtretungsabsatz gestrichen.',
    grund: '§ 553 Abs. 1 BGB gibt dem Mieter einen Anspruch, den ein schlichter Erlaubnisvorbehalt verdeckt. Die Vorausabtretung benachteiligt unangemessen.',
  },
  {
    paragraph: '§ 11',
    bestand: 'Jede Tierhaltung außer „Kleinsttiere in geringer Zahl" ist erlaubnispflichtig.',
    neu: 'Kleintiere in geschlossenen Behältnissen erlaubnisfrei; für sonstige Tiere Erlaubnis mit Anspruch auf ermessensfehlerfreie Entscheidung.',
    grund: 'BGH VIII ZR 168/12: Ein generelles Verbot ohne Interessenabwägung ist unwirksam. Bei Kleintieren besteht ohnehin kein Erlaubnisvorbehalt.',
  },
  {
    paragraph: '§ 14',
    bestand: 'Fristen „im Allgemeinen und nach Notwendigkeit“ (5 Jahre Nassräume / 7 Jahre Wohnräume), Quotenabgeltung mit Prozentstaffel nach Kostenvoranschlag eines vom Vermieter ausgewählten Malerbetriebs.',
    neu: 'Seit 04.11.2026 auf Kundenwunsch Ziff. 1 bis 3 im Wortlaut der Vorlage; die Quotenabgeltung (Kostenvoranschlag, Prozentstaffel, Gegenangebot, Umbaufall) ist gestrichen. Bei nicht renovierter Übergabe werden die Schönheitsreparaturen nicht übertragen.',
    grund: 'BGH VIII ZR 242/13: Quotenabgeltungsklauseln sind unwirksam. BGH VIII ZR 185/14: Bei unrenovierter Übergabe ohne Ausgleich ist die Übertragung unwirksam.',
  },
  {
    paragraph: '§ 15',
    bestand: 'Kleinreparaturen bis 190 € netto je Einzelfall, Jahresgrenze 250 € netto und zugleich 8 % der Jahresmiete; Katalog nennt Öfen, Thermen und Rollläden.',
    neu: 'Einzelgrenze brutto (Vorgabewert 100 €), eine Jahresgrenze in Prozent der Jahresnettokaltmiete, Katalog auf Gegenstände des direkten und häufigen Zugriffs beschränkt, ausdrücklich nur Kostentragung statt Vornahmepflicht.',
    grund: 'Der Betrag von 190 € netto überschreitet die von der Rechtsprechung akzeptierte Spanne. Innenteile von Thermen und Rollladenkästen unterliegen keinem direkten Zugriff. Eine Vornahmepflicht ist nach BGH VIII ZR 129/91 unwirksam.',
  },
  {
    paragraph: '§ 19 Ziff. 4',
    bestand: 'Modernisierungszuschlag 11 % der aufgewendeten Kosten, bei Mischmietverhältnissen 14 %.',
    neu: 'Verweis auf §§ 559 bis 559c BGB in der jeweils geltenden Fassung, ohne festen Prozentsatz.',
    grund: 'Der Satz beträgt seit 2019 8 %, dazu gelten Kappungsgrenzen nach § 559 Abs. 3a BGB. Ein fester Prozentsatz in der Vorlage veraltet mit jeder Gesetzesänderung.',
  },
  {
    paragraph: '§ 20 Ziff. 2',
    bestand: 'Besichtigungspflicht täglich 10–13 Uhr und 15–18 Uhr.',
    neu: 'Betreten nur mit konkretem Anlass, Ankündigung in Textform drei Werktage vorher, Termine werktags in üblichen Zeiten, Rücksicht auf Verhinderungen.',
    grund: 'Ein anlassloses oder starr terminiertes Betretungsrecht verletzt Art. 13 GG und ist unwirksam.',
  },
  {
    paragraph: '§ 21',
    bestand: 'Hausordnung wird durch gesonderte Unterschrift Vertragsbestandteil; der Vermieter darf sie einseitig ändern, Änderungen gelten mit Bekanntgabe als vereinbart.',
    neu: 'Hausordnung als Anlage mit dem Vertrag einbezogen, einseitige Änderung nur bei sachlichem Grund und ohne Einschränkung des Mietgebrauchs, Mitteilung in Textform mit Monatsfrist; Zustimmungsfiktion gestrichen.',
    grund: 'Ein unbegrenztes einseitiges Änderungsrecht mit Zustimmungsfiktion ist nach § 308 Nr. 5, § 307 BGB unwirksam. Die Einbeziehung darf nicht an einer vergessenen Zweitunterschrift scheitern.',
  },
  {
    paragraph: '§ 22 Ziff. 1',
    bestand: 'Rückgabe „in gereinigtem Zustand" einschließlich Fensterscheiben und Rahmen.',
    neu: 'Rückgabe geräumt und besenrein; weitergehende Reinigung nur bei zu vertretenden Verschmutzungen.',
    grund: 'Eine formularmäßige Endreinigungspflicht über „besenrein" hinaus ist unwirksam.',
  },
  {
    paragraph: '§ 25',
    bestand: '„Der Mieter übernimmt die Wohnung im gegenwärtigen Zustand" und „Der Mieter kann nach Einzug keine Minderungsrechte geltend machen."',
    neu: 'Zustandsfeststellung über das Übergabeprotokoll, ausdrückliche Auswahl renoviert/unrenoviert, gesetzliche Mängelrechte bleiben unberührt.',
    grund: '§ 536 Abs. 4 BGB: Ein Ausschluss der Minderung ist bei Wohnraum zwingend unwirksam. Der Übergabezustand entscheidet zudem über die Wirksamkeit von § 14.',
  },
  {
    paragraph: '§ 27',
    bestand: 'Pauschale Einwilligung in die Weitergabe der Vertragsdaten an Dritte, im Vertragstext eingebettet.',
    neu: 'Datenschutzinformation nach Art. 13 DSGVO als Anlage; die Mietspiegel-Einwilligung wird als freiwillige, gesondert anzukreuzende und widerrufliche Erklärung auf eigenem Blatt geführt.',
    grund: 'Eine im Vertrag versteckte Einwilligung ist nach Art. 7 Abs. 2 DSGVO nicht freiwillig und damit unwirksam.',
  },
  {
    paragraph: '§ 28',
    bestand: 'Salvatorische Klausel mit Ersetzungspflicht und Wiederauflebensregel sowie eine Gleichlaufklausel zu zwingendem Mieterschutzrecht.',
    neu: 'Reine Erhaltungsklausel: Unwirksames wird durch die gesetzliche Regelung ersetzt.',
    grund: 'Die Ersetzungs- und Gleichlaufklauseln versuchen, zwingendes Mieterschutzrecht zu neutralisieren, und sind ihrerseits unwirksam.',
  },
  {
    paragraph: 'Anlage Widerrufsbelehrung',
    bestand: 'Kriterienkatalog mit Schriftformzwang für den Widerruf und ohne Wertersatzhinweis.',
    neu: 'Gesetzliches Muster nach Art. 246a EGBGB mit formfreier Widerrufserklärung und Wertersatzhinweis. Wird nur ausgegeben, wenn der Vertrag außerhalb von Geschäftsräumen oder im Fernabsatz geschlossen wurde und keine Besichtigung stattfand.',
    grund: '§ 355 Abs. 1 BGB: Der Widerruf ist formfrei. Eine Belehrung, die mehr verlangt, setzt die Frist nicht in Gang — das Widerrufsrecht bliebe unbefristet bestehen.',
  },
  {
    paragraph: '§ 4 Ziff. 2',
    bestand: 'Heizung, Warmwasser und verbundene Anlagen (2.4 bis 2.6) werden „den Einheiten direkt zugeordnet".',
    neu: 'Abrechnung ausschließlich nach der Heizkostenverordnung mit dem am Objekt hinterlegten Schlüssel; bei eigener Etagenheizung des Mieters entfällt die Umlage.',
    grund: 'Die HeizkostenV ist zwingend und verlangt eine verbrauchsabhängige Abrechnung von mindestens 50 %.',
  },
  {
    paragraph: '§ 4 Ziff. 2',
    bestand: '„Sonstige Betriebskosten" als Sammelposition ohne Benennung; Umlageausfallwagnis von 2 %.',
    neu: 'Sonstige Betriebskosten werden einzeln benannt; das Umlageausfallwagnis entfällt bei nicht preisgebundenem Wohnraum.',
    grund: 'Nicht benannte sonstige Betriebskosten sind nach § 556 Abs. 1 BGB nicht umlagefähig. Das Umlageausfallwagnis ist nur im preisgebundenen Wohnraum zulässig.',
  },
  {
    paragraph: '§ 4 Ziff. 2',
    bestand: 'Wasserversorgung (2.2) nach erfasstem Verbrauch, Antenne und Kabel (2.15) nach Nutzerzahl; Verteilungsschlüssel als Sammelzeilen über der Tabelle.',
    neu: 'Jede Position nennt den Schlüssel, nach dem die Betriebskostenabrechnung des Objekts verteilt — seit 04.11.2026 in einer eigenen Spalte der Tabelle, festgelegt je Kostenart am Objekt; ohne Pflege dort die NiImmo-Vorgabe (Wasser nach Personenzahl, Kabel zu gleichen Teilen). Seit 10.11.2026 auch nach tatsächlichem Verbrauch; dann nennt Ziff. 2 den erfassten Verbrauch der Wohnung als Maßstab.',
    grund: 'Die Abrechnung muss dem vereinbarten Schlüssel folgen (§ 556a Abs. 1 BGB); ohne Vereinbarung gälte überall die Wohnfläche. Die Abrechnung verteilt nach Wohnfläche, Personentagen, Einheiten oder dem je Mieter eingetragenen Verbrauch; fehlt ein Verbrauchswert, rechnet sie nicht.',
  },
  {
    paragraph: '§ 24',
    bestand: 'Vereinbarungen über besondere Einrichtungen: Heizperiode und Messeinrichtungen, Etagenheizung, Warmwasser, Fahrstuhl, Rundfunk- und Fernsehempfang.',
    neu: 'Entfällt seit 04.11.2026 auf Kundenwunsch; die folgenden Paragraphen rücken auf. Die Abrechnung der Heizkosten nach der Heizkostenverordnung regelt § 4 Ziff. 3.',
    grund: 'Kundenentscheidung. Die Pflichten aus HeizkostenV und BetrKV gelten unabhängig davon.',
  },
];

const AUFZAEHLUNG_INDENT = 6;

/**
 * Die Paragraphen des Wohnraum-Mietvertrags nach dem Gerüst (seit 06.12.2026). Bis dahin stand der Text hier als Code;
 * jetzt kommt er aus dem aktiven Gerüst in der Datenbank (mietvertrag_gerueste), die Werte aus den Vertragsdaten.
 * Die Startfassung (supabase/functions/_shared/mietvertragStartgeruest.ts) ergibt Wort für Wort den bisherigen Vertrag.
 */
export function wohnraumParagraphen(d: MietvertragDaten, geruest: Vertragsgeruest): Paragraph[] {
  return rendereGeruest(geruest, geruestKontext(d));
}

export { AUFZAEHLUNG_INDENT };
