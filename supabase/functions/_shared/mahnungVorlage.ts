// Vorlage des Mahnschreibens (19.12.2026, Nutzer: „Mahnung, Kündigung etc. — soll auch alles von Claude manipuliert
// werden können!“): Katalog und Startfassung. Eine Vorlage für alle drei Stufen; welcher Absatz wann steht, regeln die
// Bedingungen stufe_1, stufe_2 und stufe_3. Die Beträge, Posten, Zinsen und Fristen rechnet weiter die Software.
//
// Die Startfassung druckt genau den Wortlaut, der bis dahin im Code stand. Ohne Bibliotheksimporte.

import { mietartFuerFrist } from './kuendigungsfristen.ts';
import { anredeFuerSchreiben, anschriftDerMietsache, mietobjekt } from './kuendigungsbestaetigung.ts';
import type { MahnungPdfData } from './mahnungSchreiben.ts';
import type { Schreibvorlage, VorlagenKatalog, VorlagenKontext } from './schreibvorlage.ts';

export const MAHNUNG_SCHLUESSEL = 'mahnung';

export const MAHNUNG_KATALOG: VorlagenKatalog = {
  art: 'mahnung',
  titel: 'Mahnung',
  eigeneFelder: false,
  gruppen: [['stufe_1', 'stufe_2', 'stufe_3'], ['wohnraum', 'gewerbe'], ['grund_a', 'grund_b']],
  platzhalter: {
    anrede: { beschreibung: 'Briefanrede mit Komma, aus Anrede und Namen der Mieter', beispiel: 'Sehr geehrte Frau Mustermann,' },
    briefdatum: { beschreibung: 'Datum des Schreibens', beispiel: '19.12.2026' },
    mieter_namen: { beschreibung: 'Namen aller Mieter', beispiel: 'Erika Mustermann' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Musterweg 12, 30159 Hannover', nurWenn: 'objekt_adresse' },
    mietsache: { beschreibung: 'Anschrift und Bezeichnung der Einheit', beispiel: 'Musterweg 12, 30159 Hannover, WE 03', nurWenn: 'mietsache' },
    mietobjekt: { beschreibung: 'Mietsache mit Artikel nach der Art der Einheit („die Wohnung“, „die Garage“, „den Stellplatz“)', beispiel: 'die Wohnung' },
    mietbeginn: { beschreibung: 'Beginn des Mietverhältnisses', beispiel: '01.03.2024' },
    rueckstand: { beschreibung: 'Gesamter fälliger Rückstand', beispiel: '1.240,00 €' },
    mietrueckstand: { beschreibung: 'Davon offene Miete', beispiel: '1.240,00 €' },
    rueckstand_umfang: { beschreibung: 'Offene Miete mit Zahl der Monatsmieten („2 Monatsmieten in Höhe von insgesamt …“)', beispiel: '2 Monatsmieten in Höhe von insgesamt 1.240,00 €' },
    weitere_forderungen: { beschreibung: 'Offenes neben der Miete (Betriebskosten, Gebühren, Sonstiges)', beispiel: '250,00 €', nurWenn: 'weitere_forderungen' },
    verzugszinsen: { beschreibung: 'Summe der Verzugszinsen', beispiel: '7,12 €' },
    mahnkosten_je_schreiben: { beschreibung: 'Mahnkosten je Schreiben', beispiel: '11,00 €' },
    mahnkosten: { beschreibung: 'Mahnkosten gesamt', beispiel: '11,00 €' },
    gesamtbetrag: { beschreibung: 'Zu zahlen insgesamt: Rückstand, Verzugszinsen und Mahnkosten', beispiel: '1.258,12 €' },
    betragsaufstellung: { beschreibung: 'Woraus der Gesamtbetrag besteht', beispiel: 'Mietrückstand 1.240,00 €, Verzugszinsen 7,12 €, Mahnkosten 11,00 €' },
    zahlungsfrist: { beschreibung: 'Datum, bis zu dem zu zahlen ist', beispiel: '29.12.2026' },
    zahlungsfrist_tage: { beschreibung: 'Länge der Zahlungsfrist in Tagen', beispiel: '10' },
    raeumungsfrist: { beschreibung: 'Datum, bis zu dem zu räumen ist (fristlose Kündigung)', beispiel: '05.01.2027', nurWenn: 'stufe_3' },
    uebergabe_datum: { beschreibung: 'Vorgeschlagener Übergabetermin', beispiel: '05.01.2027', nurWenn: 'uebergabe' },
    grund_seit: { beschreibung: 'Termin, an dem das Recht zur fristlosen Kündigung entstand', beispiel: '08.12.2026', nurWenn: 'grund_seit' },
  },
  bedingungen: {
    stufe_1: { beschreibung: 'Erste Mahnung', beispiel: true },
    stufe_2: { beschreibung: 'Zweite Mahnung', beispiel: false },
    stufe_3: { beschreibung: 'Mahnung mit fristloser Kündigung (nur schriftlich, per Post oder Bote)', beispiel: false },
    freitext: { beschreibung: 'Für dieses eine Schreiben wurde ein eigener Text eingegeben; er ersetzt die Abschnitte mit „!freitext“', beispiel: false },
    offene_posten: { beschreibung: 'Die offenen Posten lassen sich einzeln aufführen', beispiel: true },
    weitere_forderungen: { beschreibung: 'Neben der Miete ist noch anderes offen', beispiel: false },
    miete_offen: { beschreibung: 'Im Rückstand ist Miete enthalten', beispiel: true },
    verzugszinsen: { beschreibung: 'Es werden Verzugszinsen berechnet', beispiel: true },
    mahnkosten: { beschreibung: 'Es werden Mahnkosten berechnet', beispiel: true },
    mehrere_betraege: { beschreibung: 'Der Gesamtbetrag besteht aus mehr als dem Rückstand', beispiel: true },
    uebergabe: { beschreibung: 'Ein Übergabetermin ist eingetragen', beispiel: false },
    grund_a: { beschreibung: 'Kündigungsgrund: zwei aufeinanderfolgende Termine (§ 543 Abs. 2 Nr. 3 Buchst. a BGB)', beispiel: false, impliziert: ['stufe_3'] },
    grund_b: { beschreibung: 'Kündigungsgrund: zwei Monatsmieten über längere Zeit (§ 543 Abs. 2 Nr. 3 Buchst. b BGB)', beispiel: false, impliziert: ['stufe_3'] },
    grund_seit: { beschreibung: 'Der Tag, an dem das Kündigungsrecht entstand, ist bekannt', beispiel: false, impliziert: ['stufe_3'] },
    objekt_adresse: { beschreibung: 'Die Anschrift des Objekts ist eingetragen', beispiel: true },
    mietsache: { beschreibung: 'Anschrift oder Bezeichnung der Einheit ist eingetragen', beispiel: true },
    wohnraum: { beschreibung: 'Die Mietsache ist Wohnraum', beispiel: true },
    gewerbe: { beschreibung: 'Die Mietsache ist kein Wohnraum (Gewerbe, Garage, Stellplatz)', beispiel: false },
  },
  bloecke: {
    freitext: { beschreibung: 'Der Text, der für dieses eine Schreiben eingegeben wurde', beispiel: ['(eigener Text)'] },
    offene_posten: { beschreibung: 'Aufzählung der offenen Posten mit Betrag', beispiel: ['• November 2026: 620,00 €', '• Dezember 2026: 620,00 €'] },
    verzugszinsen: { beschreibung: 'Aufzählung der Verzugszinsen je Monat', beispiel: ['• November 2026 (41 Tage, 6,27%): 4,37 €', '• Dezember 2026 (11 Tage, 6,27%): 2,75 €'] },
  },
  texte: {},
  einstellungen: {},
  pflicht: [
    { was: 'Der eigene Text dieses Schreibens', wenn: 'freitext', bloecke: ['freitext'] },
    { was: 'Der Betrag, der zu zahlen ist', wenn: '!freitext', platzhalter: ['gesamtbetrag'] },
    { was: 'Die Zahlungsfrist', platzhalter: ['zahlungsfrist'] },
    // Die Erklärung selbst: Ohne sie wäre der Vertrag gebucht gekündigt, das Schreiben aber keine Kündigung (19.12.2026)
    { was: 'Die Erklärung der fristlosen Kündigung', wenn: 'stufe_3', woerter: ['kündige', 'fristlos'] },
    { was: 'Die Räumungsfrist der fristlosen Kündigung', wenn: 'stufe_3', platzhalter: ['raeumungsfrist'] },
    // § 569 Abs. 4 BGB: Der zur Kündigung führende Grund gehört ins Schreiben
    { was: 'Der Mietrückstand als Grund der fristlosen Kündigung, § 569 Abs. 4 BGB', wenn: { alle: ['stufe_3', '!freitext'] }, platzhalter: ['rueckstand_umfang', 'mietrueckstand'], woerter: ['verzug'] },
  ],
  probeKontexte: () => mahnungProbeKontexte(),
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const MAHNUNG_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'mahnung',
  name: 'Mahnung',
  beschreibung: 'Mahnschreiben in drei Stufen: erste Mahnung, zweite Mahnung, Mahnung mit fristloser Kündigung wegen Zahlungsverzugs.',
  betreff:
    '{{#stufe_1}}Erste Mahnung wegen Mietrückstand{{/stufe_1}}{{#stufe_2}}Zweite Mahnung wegen Mietrückstand{{/stufe_2}}' +
    '{{#stufe_3}}Mahnung und fristlose Kündigung des Mietvertrages wegen Zahlungsverzuges{{/stufe_3}}{{#objekt_adresse}} – {{objekt_adresse}}{{/objekt_adresse}}',
  anrede: '{{anrede}}',
  abschnitte: [
    { id: 'eigener_text', block: 'freitext', wenn: 'freitext' },
    {
      id: 'einleitung_1',
      wenn: { alle: ['stufe_1', '!freitext'] },
      text:
        '{{#offene_posten}}wir möchten Sie darauf hinweisen, dass folgende {{#weitere_forderungen}}Zahlungen{{/weitere_forderungen}}{{^weitere_forderungen}}Mietzahlungen{{/weitere_forderungen}} noch nicht bei uns eingegangen sind:{{/offene_posten}}' +
        '{{^offene_posten}}wir möchten Sie darauf hinweisen, dass Mietzahlungen noch nicht vollständig bei uns eingegangen sind.{{/offene_posten}}',
    },
    {
      id: 'einleitung_2',
      wenn: { alle: ['stufe_2', '!freitext'] },
      text: 'trotz unserer ersten Mahnung sind {{#offene_posten}}die folgenden Zahlungen{{/offene_posten}}{{^offene_posten}}die offenen Zahlungen{{/offene_posten}} weiterhin nicht bei uns eingegangen. Wir fordern Sie hiermit erneut zur Zahlung auf.',
    },
    {
      id: 'einleitung_3',
      wenn: { alle: ['stufe_3', '!freitext'] },
      text: 'Sie haben seit Beginn des Mietverhältnisses am {{mietbeginn}} Ihre Mietzahlungen wiederholt verspätet und unregelmäßig erbracht. Trotz meiner Mahnung sind die Mietrückstände nicht ausgeglichen worden.{{#offene_posten}} Offen sind:{{/offene_posten}}',
    },
    { id: 'posten', block: 'offene_posten', wenn: { alle: ['offene_posten', '!freitext'] } },
    {
      id: 'summe',
      wenn: { alle: ['!stufe_3', '!freitext'] },
      text:
        '{{^weitere_forderungen}}Der Mietrückstand beläuft sich auf insgesamt {{rueckstand}}.{{/weitere_forderungen}}' +
        '{{#weitere_forderungen}}Der Rückstand beläuft sich auf insgesamt {{rueckstand}}{{#miete_offen}}, davon {{mietrueckstand}} Miete{{/miete_offen}}.{{/weitere_forderungen}}',
    },
    {
      id: 'kuendigungsgrund',
      wenn: { alle: ['stufe_3', '!freitext'] },
      text:
        'Der Mietrückstand beläuft sich inzwischen auf {{rueckstand_umfang}}.{{#weitere_forderungen}} Hinzu kommen weitere offene Forderungen von {{weitere_forderungen}}.{{/weitere_forderungen}}' +
        '{{#grund_a}}{{#grund_seit}} Am {{grund_seit}} waren Sie{{/grund_seit}}{{^grund_seit}} Sie sind damit{{/grund_seit}} für zwei aufeinanderfolgende Termine mit der Entrichtung der Miete in Höhe eines Betrages in Verzug, der eine Monatsmiete übersteigt (§ 543 Abs. 2 Satz 1 Nr. 3 Buchst. a, § 569 Abs. 3 Nr. 1 BGB){{#grund_seit}}; dieser Rückstand ist bis heute nicht vollständig ausgeglichen{{/grund_seit}}.{{/grund_a}}' +
        '{{#grund_b}}{{#grund_seit}} Am {{grund_seit}} waren Sie{{/grund_seit}}{{^grund_seit}} Sie sind damit{{/grund_seit}} in einem Zeitraum, der sich über mehr als zwei Termine erstreckt, mit der Entrichtung der Miete in Höhe eines Betrages in Verzug, der die Miete für zwei Monate erreicht (§ 543 Abs. 2 Satz 1 Nr. 3 Buchst. b BGB){{#grund_seit}}; dieser Rückstand ist bis heute nicht vollständig ausgeglichen{{/grund_seit}}.{{/grund_b}}' +
        '{{^grund_a}}{{^grund_b}} Damit befinden Sie sich im erheblichen Zahlungsverzug im Sinne der §§ 543 Abs. 2 Nr. 3, 569 Abs. 3 Nr. 1 BGB.{{/grund_b}}{{/grund_a}}',
    },
    {
      id: 'zinsen_einleitung',
      wenn: 'verzugszinsen',
      text: 'Zusätzlich schulden Sie für die nicht bzw. verspätet gezahlten Mieten Verzugszinsen nach § 288 BGB. Bis zum heutigen Tage belaufen sich diese auf:',
    },
    { id: 'zinsen', block: 'verzugszinsen', wenn: 'verzugszinsen' },
    {
      id: 'zinsen_summe',
      wenn: 'verzugszinsen',
      text: 'Zwischensumme Verzugszinsen: {{verzugszinsen}} (zuzüglich weiterer Zinsen bis zur vollständigen Zahlung).',
    },
    {
      id: 'mahnkosten',
      wenn: 'mahnkosten',
      text: 'Weiterhin entstehen Mahnkosten i. H. v. {{mahnkosten_je_schreiben}} pro Mahnschreiben, somit {{mahnkosten}}.',
    },
    {
      id: 'gesamtbetrag',
      wenn: '!freitext',
      text: 'Zu zahlen sind insgesamt {{gesamtbetrag}}{{#mehrere_betraege}} ({{betragsaufstellung}}){{/mehrere_betraege}}.',
      fett: true,
      linksbuendig: true,
    },
    {
      id: 'kuendigung',
      wenn: 'stufe_3',
      text: 'Hiermit kündige ich daher das bestehende Mietverhältnis über die Wohnung{{#mietsache}} {{mietsache}}{{/mietsache}} außerordentlich fristlos. Wir fordern Sie auf, die Wohnung unverzüglich, spätestens jedoch bis zum {{raeumungsfrist}} zu räumen.',
    },
    { id: 'zahlung', wenn: '!stufe_3', text: 'Wir bitten Sie, den Gesamtbetrag bis zum {{zahlungsfrist}} auf unser Konto zu überweisen.' },
    {
      id: 'uebergabe',
      wenn: 'uebergabe',
      text: 'Die Wohnungsübergabe findet am {{uebergabe_datum}} statt. Bitte stellen Sie sicher, dass die Wohnung zu diesem Zeitpunkt vollständig geräumt und besenrein übergeben wird.',
    },
    {
      id: 'nachfrist',
      wenn: 'stufe_3',
      text: 'Unabhängig hiervon setze ich Ihnen – ohne Anerkennung einer Rechtspflicht – eine Frist von {{zahlungsfrist_tage}} Kalendertagen, spätestens bis zum {{zahlungsfrist}}, um sämtliche Mietrückstände nebst Zinsen vollständig auszugleichen. Sollten Sie die Rückstände nicht innerhalb dieser Frist begleichen, werde ich die fristlose Kündigung vollumfänglich durchsetzen und Räumungsklage erheben.',
    },
    { id: 'rechtliche_schritte', wenn: 'stufe_2', text: 'Bei ausbleibender Zahlung behalten wir uns rechtliche Schritte vor.' },
  ],
  schlusssatz: 'Für Rückfragen stehen wir Ihnen gerne unter den oben genannten Kontaktdaten zur Verfügung.',
};

/** „1.240,00“ */
export function formatBetrag(betrag: number): string {
  return betrag.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const euro = (betrag: number) => `${formatBetrag(betrag)} €`;

/**
 * „1,5 Monatsmieten“ — die Zahl, mit der Stufe 3 den Verzug nach § 543 Abs. 2 Nr. 3 BGB begründet.
 * Bis zum 27.10.2026 rundete der Dialog auf (Math.ceil): 1,1 Monatsmieten Rückstand standen als
 * „2 Monatsmieten“ im Kündigungsschreiben, also genau an der Schwelle, die nicht erreicht war.
 */
export function monatsmietenText(anzahl: number): string {
  const wert = Number.isFinite(anzahl) ? Math.floor(anzahl * 10) / 10 : 0;
  return `${wert.toLocaleString('de-DE', { maximumFractionDigits: 1 })} ${wert === 1 ? 'Monatsmiete' : 'Monatsmieten'}`;
}

/**
 * „1,5 Monatsmieten in Höhe von insgesamt 1.200,00 €“ — ohne die Monatsmieten, wenn sie (abgerundet)
 * 0 sind: Ohne Miete am Vertrag oder bei sehr kleinem Rückstand stand „auf 0 Monatsmieten“ im
 * Kündigungsschreiben (27.10.2026).
 */
export function rueckstandsUmfang(anzahlMonatsmieten: number, betragText: string): string {
  const wert = Number.isFinite(anzahlMonatsmieten) ? Math.floor(anzahlMonatsmieten * 10) / 10 : 0;
  return wert > 0 ? `${monatsmietenText(wert)} in Höhe von insgesamt ${betragText} €` : `insgesamt ${betragText} €`;
}

/** Steht neben der Miete noch anderes im Rückstand (BKA, Gebühr, Sonstige)? Nur mit Angabe von mietrueckstand. */
function sonstigeNebenMiete(d: Pick<MahnungPdfData, 'gesamtRueckstand' | 'mietrueckstand'>): boolean {
  return typeof d.mietrueckstand === 'number' && Number.isFinite(d.mietrueckstand) &&
    d.mietrueckstand >= 0 && d.gesamtRueckstand - d.mietrueckstand > 0.005;
}

/** Was der Kontext aus den Daten des Schreibens braucht */
export type MahnungKontextDaten = Omit<MahnungPdfData, 'unterzeichner' | 'mieterAdresse' | 'mieterPlzOrt' | 'anschriftZeilen'>;

/** Die offenen Posten als Zeilen („Oktober 2026: 620,00 €“) */
export function postenZeilen(d: Pick<MahnungPdfData, 'offeneForderungen'>): string[] {
  return d.offeneForderungen.map((p) => `${p.monat}: ${euro(p.betrag)}`);
}

export function zinsZeilen(d: Pick<MahnungPdfData, 'verzugszinsenDetails' | 'datum'>): string[] {
  return d.verzugszinsenDetails.map((z) => (z.laufend ? `${z.monat}: ab ${d.datum} weiter laufend` : `${z.monat}: ${euro(z.betrag)}`));
}

/** Werte und Bedingungen eines Mahnschreibens */
export function mahnungKontext(d: MahnungKontextDaten): VorlagenKontext {
  const stufe3 = d.mahnstufe >= 3;
  const stufe2 = d.mahnstufe === 2;
  // Sonstige Forderungen sind keine Miete (Abnahmeprüfung 30.11.2026, 1.4): Ist nicht alles Miete, heißt die Summe
  // „Rückstand“, und Stufe 3 begründet die Kündigung nur mit der offenen Miete
  const sonstige = sonstigeNebenMiete(d);
  const miete = sonstige ? (d.mietrueckstand as number) : d.gesamtRueckstand;
  const teile = [`${sonstige ? 'Rückstand' : 'Mietrückstand'} ${euro(d.gesamtRueckstand)}`];
  if (d.verzugszinsenGesamt > 0) teile.push(`Verzugszinsen ${euro(d.verzugszinsenGesamt)}`);
  if (d.mahnkostenGesamt > 0) teile.push(`Mahnkosten ${euro(d.mahnkostenGesamt)}`);
  const summe = Math.round((d.gesamtRueckstand + d.verzugszinsenGesamt + d.mahnkostenGesamt) * 100) / 100;
  const adresse = (d.immobilieAdresse ?? '').trim();
  const mietsache = anschriftDerMietsache(d.immobilieAdresse, d.einheitBezeichnung);
  const wohnraum = mietartFuerFrist(d.vertragsart ?? null, d.einheitentyp ?? null) === 'wohnraum';
  return {
    werte: {
      anrede: anredeFuerSchreiben(d.anrede, d.mieter ?? [{ vorname: '', nachname: d.mieterNachname }]).gruss,
      briefdatum: d.datum,
      mieter_namen: d.mieterName,
      objekt_adresse: adresse || undefined,
      mietsache: mietsache || undefined,
      mietobjekt: mietobjekt(d.vertragsart, d.einheitentyp).akkusativ,
      mietbeginn: d.vertragStart,
      rueckstand: euro(d.gesamtRueckstand),
      mietrueckstand: euro(miete),
      rueckstand_umfang: rueckstandsUmfang(d.anzahlMonatsmieten, formatBetrag(miete)),
      weitere_forderungen: sonstige ? euro(Math.round((d.gesamtRueckstand - miete) * 100) / 100) : undefined,
      verzugszinsen: euro(d.verzugszinsenGesamt),
      mahnkosten_je_schreiben: euro(d.mahnkostenProSchreiben),
      mahnkosten: euro(d.mahnkostenGesamt),
      gesamtbetrag: euro(summe),
      betragsaufstellung: teile.join(', '),
      zahlungsfrist: d.zahlungsfristDatum,
      zahlungsfrist_tage: String(d.zahlungsfristTage ?? 7),
      raeumungsfrist: stufe3 ? d.raeumungsfristDatum || d.zahlungsfristDatum : undefined,
      uebergabe_datum: d.uebergabeDatum || undefined,
      grund_seit: stufe3 && d.kuendigungsgrund ? d.kuendigungsgrundAm || undefined : undefined,
    },
    bedingungen: {
      stufe_1: !stufe2 && !stufe3,
      stufe_2: stufe2,
      stufe_3: stufe3,
      // Ein Freitext aus Leerzeichen gilt als leer — sonst bliebe das Schreiben ohne Inhalt und ohne Gesamtbetrag
      freitext: !!d.freitext?.trim(),
      offene_posten: d.offeneForderungen.length > 0,
      weitere_forderungen: sonstige,
      miete_offen: miete > 0.005,
      verzugszinsen: d.verzugszinsenDetails.length > 0,
      mahnkosten: d.mahnkostenGesamt > 0,
      mehrere_betraege: teile.length > 1,
      uebergabe: !!d.uebergabeDatum,
      // § 569 Abs. 4 BGB: welche Variante des § 543 Abs. 2 Satz 1 Nr. 3 trägt und seit welchem Termin (Review 30.11.2026:
      // Eine spätere Teilzahlung lässt das Recht bestehen, § 543 Abs. 2 Satz 2 BGB)
      grund_a: stufe3 && d.kuendigungsgrund === 'a',
      grund_b: stufe3 && d.kuendigungsgrund === 'b',
      grund_seit: stufe3 && !!d.kuendigungsgrund && !!d.kuendigungsgrundAm,
      objekt_adresse: !!adresse,
      mietsache: !!mietsache,
      wohnraum,
      gewerbe: !wohnraum,
    },
  };
}

/** Alle möglichen Fälle einer Mahnung für die Prüfung vor dem Speichern */
export function mahnungProbeKontexte(): VorlagenKontext[] {
  const basis: MahnungKontextDaten = {
    anrede: 'Frau', mieterName: 'Erika Mustermann', mieterNachname: 'Mustermann', einheitBezeichnung: 'WE 03',
    immobilieAdresse: 'Musterweg 12, 30159 Hannover', vertragStart: '01.03.2024', mahnstufe: 1, datum: '19.12.2026',
    offeneForderungen: [], gesamtRueckstand: 850, anzahlMonatsmieten: 1.3, verzugszinsenDetails: [], verzugszinsenGesamt: 0,
    mahnkostenProSchreiben: 11, anzahlMahnschreiben: 1, mahnkostenGesamt: 0, zahlungsfristDatum: '29.12.2026', zahlungsfristTage: 10,
    raeumungsfristDatum: '05.01.2027',
  };
  const aus: VorlagenKontext[] = [];
  for (const mahnstufe of [1, 2, 3])
    for (const freitext of [undefined, 'Eigener Text.'])
      for (const posten of [false, true])
        for (const mietrueckstand of [undefined, 600, 0])
          for (const kosten of [false, true])
            for (const uebergabeDatum of [undefined, '05.01.2027'])
              for (const grund of mahnstufe === 3 ? [undefined, 'a', 'b'] as const : [undefined])
                for (const leer of [false, true])
                  aus.push(mahnungKontext({
                    ...basis, mahnstufe, freitext, mietrueckstand, uebergabeDatum, kuendigungsgrund: grund,
                    kuendigungsgrundAm: grund && posten ? '08.12.2026' : undefined,
                    offeneForderungen: posten ? [{ monat: 'Dezember 2026', betrag: 850 }] : [],
                    verzugszinsenDetails: kosten ? [{ monat: 'Dezember 2026', betrag: 2 }] : [],
                    verzugszinsenGesamt: kosten ? 2 : 0, mahnkostenGesamt: kosten ? 11 : 0,
                    ...(leer ? { immobilieAdresse: '', einheitBezeichnung: '', einheitentyp: 'Garage' } : {}),
                  }));
  return aus;
}
