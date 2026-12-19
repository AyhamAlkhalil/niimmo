// Mail zur Mahnung (Stufe 1 und 2): Betreff, HTML und Textteil. Seit 06.12.2026 hier statt in send-mahnung: Der
// MCP-Server zeigt dem Nutzer vor dem Versand genau die Mail, die send-mahnung danach verschickt. Ohne Bibliotheksimporte.
//
// Seit 19.12.2026 steht der Wortlaut in der Schreibvorlage „mahnung_mail“ (Tabelle schreibvorlagen); hier Katalog,
// Startfassung und Werte. Beträge stehen seitdem in deutscher Schreibweise (vorher „1240.00 €“).
import { FIRMA_PLATZHALTER, type FertigeMail, firmaWerte, escapeHtml, KASTEN_BESCHREIBUNG, kasten, MAIL_TEXTE, mailHtmlText, mailKlartext, mailWerte, setzeMail } from './mailRahmen.ts';
import { formatBetrag } from './mahnungVorlage.ts';
import { rendereVorlage, type Schreibvorlage, VorlagenFehler, type VorlagenKatalog, type VorlagenKontext } from './schreibvorlage.ts';

/** Was die Mail aus Anfrage und Vormerkung braucht (Teil von MahnungEmailRequest in send-mahnung) */
export interface MahnungMailDaten {
  recipientName: string;
  mahnstufe: number;
  gesamtbetrag: number;
  rueckstandBetrag: number;
  mahngebuehren: number;
  verzugszinsen: number;
  zusaetzlicheKosten: number;
  zahlungsfristTage: number;
  immobilieName: string;
  immobilieAdresse: string;
  forderungen?: Array<{ sollmonat: string; sollbetrag: number }>;
}

/** Beträge eines gespeicherten Schreibens (mahnung_versand.betraege) */
export interface SchreibenBetraegeMail {
  gesamtRueckstand: number;
  mahnkostenGesamt: number;
  verzugszinsenGesamt: number;
  zahlungsfristTage: number;
}

/**
 * Mit Vormerkung nennt die Mail Stufe und Beträge des gespeicherten Schreibens, nicht die der Anfrage (28.10.2026) --
 * beim späteren Versand hat der Dialog die Beträge gar nicht mehr.
 */
export function mailDatenAusVormerkung<T extends MahnungMailDaten>(anfrage: T, stufe: number, b: SchreibenBetraegeMail | null): T {
  return b
    ? {
        ...anfrage,
        mahnstufe: stufe,
        rueckstandBetrag: b.gesamtRueckstand,
        mahngebuehren: b.mahnkostenGesamt,
        verzugszinsen: b.verzugszinsenGesamt,
        zusaetzlicheKosten: 0,
        gesamtbetrag: b.gesamtRueckstand + b.mahnkostenGesamt + b.verzugszinsenGesamt,
        zahlungsfristTage: b.zahlungsfristTage,
      }
    : { ...anfrage, mahnstufe: stufe };
}

/**
 * Kalendertag in deutscher Zeit, um versatzTage verschoben, als TT.MM.JJJJ. Die Function laeuft
 * in UTC: Zwischen 0 und 2 Uhr nannte die Mail bis zum 27.10.2026 Datum und Frist einen Tag
 * frueher als das Schreiben, das im Browser entsteht.
 */
export function berlinerTag(versatzTage: number): string {
  const [tag, monat, jahr] = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date())
    .split('.')
    .map(Number);
  // UTC-Mittag: Addieren von Tagen ueber eine Zeitumstellung hinweg bleibt auf dem Kalendertag
  const ziel = new Date(Date.UTC(jahr, monat - 1, tag + versatzTage, 12));
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ziel);
}

export const MAHNUNG_MAIL_SCHLUESSEL = 'mahnung_mail';

/** Ein Betrag, der nicht ankam, darf nie als 0,00 € in einer Mahnung stehen (Review 19.12.2026) */
function euro(betrag: number, was: string): string {
  const b = betrag as unknown;
  const zahl = b === null || b === undefined || b === '' ? NaN : Number(b);
  if (!Number.isFinite(zahl)) throw new VorlagenFehler(`Für die Mahnungsmail fehlt ein Betrag: ${was}.`);
  return `${formatBetrag(zahl)} €`;
}

export const MAHNUNG_MAIL_KATALOG: VorlagenKatalog = {
  art: 'mahnung_mail',
  titel: 'E-Mail zur Mahnung',
  mail: true,
  eigeneFelder: false,
  gruppen: [['stufe_1', 'stufe_2']],
  platzhalter: {
    mieter_namen: { beschreibung: 'Namen der Mieter', beispiel: 'Erika Mustermann' },
    stufe: { beschreibung: 'Mahnstufe als Zahl (1 oder 2)', beispiel: '1' },
    objekt_name: { beschreibung: 'Name des Objekts', beispiel: 'Haus Musterweg' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Musterweg 12, 30159 Hannover', nurWenn: 'objekt_adresse' },
    rueckstand: { beschreibung: 'Fälliger Rückstand', beispiel: '1.240,00 €' },
    mahnkosten: { beschreibung: 'Mahnkosten', beispiel: '11,00 €' },
    verzugszinsen: { beschreibung: 'Verzugszinsen', beispiel: '7,12 €' },
    zusaetzliche_kosten: { beschreibung: 'Zusätzliche Kosten', beispiel: '5,00 €' },
    gesamtbetrag: { beschreibung: 'Zu zahlen insgesamt', beispiel: '1.258,12 €' },
    zahlungsfrist: { beschreibung: 'Datum, bis zu dem zu zahlen ist (wie im Schreiben)', beispiel: '29.12.2026' },
    datum: { beschreibung: 'Tag des Versands', beispiel: '19.12.2026' },
    ...FIRMA_PLATZHALTER,
  },
  bedingungen: {
    stufe_1: { beschreibung: 'Erste Mahnung', beispiel: true },
    stufe_2: { beschreibung: 'Zweite Mahnung (Stufe 3 geht nie per E-Mail)', beispiel: false },
    forderungen: { beschreibung: 'Die offenen Monate lassen sich einzeln aufführen', beispiel: true },
    mahnkosten: { beschreibung: 'Es werden Mahnkosten berechnet', beispiel: true },
    verzugszinsen: { beschreibung: 'Es werden Verzugszinsen berechnet', beispiel: true },
    zusaetzliche_kosten: { beschreibung: 'Es gibt zusätzliche Kosten', beispiel: false },
    objekt_adresse: { beschreibung: 'Die Anschrift des Objekts ist eingetragen', beispiel: true },
  },
  bloecke: {
    forderungen: { beschreibung: 'Tabelle der offenen Monate mit Betrag', beispiel: ['Monat | Betrag', 'November 2026 | 620,00 €', 'Dezember 2026 | 620,00 €'] },
    betraege: { beschreibung: 'Tabelle mit Rückstand, Mahngebühren, Verzugszinsen und Gesamtbetrag', beispiel: ['Mietrückstand | 1.240,00 €', 'Mahngebühren | 11,00 €', 'Verzugszinsen | 7,12 €', 'Gesamtbetrag | 1.258,12 €'] },
    kasten: { beschreibung: KASTEN_BESCHREIBUNG, beispiel: [] },
  },
  texte: MAIL_TEXTE,
  einstellungen: {},
  pflicht: [
    { was: 'Der Betrag, der zu zahlen ist', bloecke: ['betraege'], platzhalter: ['gesamtbetrag'] },
    { was: 'Die Zahlungsfrist', platzhalter: ['zahlungsfrist'] },
  ],
  probeKontexte: () => {
    const basis: MahnungMailDaten = {
      recipientName: 'Erika Mustermann', mahnstufe: 1, gesamtbetrag: 631, rueckstandBetrag: 620, mahngebuehren: 11, verzugszinsen: 0,
      zusaetzlicheKosten: 0, zahlungsfristTage: 10, immobilieName: 'Haus', immobilieAdresse: 'Musterweg 12',
    };
    const aus: VorlagenKontext[] = [];
    for (const mahnstufe of [1, 2])
      for (const forderungen of [undefined, [{ sollmonat: '2026-12-01', sollbetrag: 620 }]])
        for (const kosten of [0, 5])
          for (const immobilieAdresse of ['Musterweg 12', ''])
            aus.push(mahnungMailKontext({ ...basis, mahnstufe, forderungen, mahngebuehren: kosten, verzugszinsen: kosten, zusaetzlicheKosten: kosten, immobilieAdresse }, '2026-12-29'));
    return aus;
  },
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const MAHNUNG_MAIL_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'mahnung_mail',
  name: 'E-Mail zur Mahnung',
  beschreibung: 'E-Mail, mit der die erste und zweite Mahnung als PDF verschickt wird. Die fristlose Kündigung (Stufe 3) geht nur per Post.',
  betreff: '{{stufe}}. Mahnung — Mietrückstand | {{objekt_name}}',
  anrede: 'Sehr geehrte/r **{{mieter_namen}}**,',
  abschnitte: [
    { id: 'einleitung', text: 'bezüglich Ihres Mietvertrags für das Objekt **{{objekt_name}}**{{#objekt_adresse}}, {{objekt_adresse}}{{/objekt_adresse}}, besteht folgender Zahlungsrückstand:' },
    { id: 'forderungen', block: 'forderungen', wenn: 'forderungen' },
    { id: 'betraege', block: 'betraege' },
    { id: 'zahlung', block: 'kasten', titel: 'Bitte überweisen Sie den Gesamtbetrag von {{gesamtbetrag}} bis spätestens zum **{{zahlungsfrist}}**.' },
    { id: 'stufe_1', wenn: 'stufe_1', text: 'Wir bitten Sie höflich, den ausstehenden Betrag bis zum genannten Datum zu begleichen. Sollte die Zahlung bereits unterwegs sein, betrachten Sie dieses Schreiben als gegenstandslos.' },
    { id: 'stufe_2', wenn: 'stufe_2', text: 'Trotz unserer ersten Mahnung haben wir bislang keinen Zahlungseingang feststellen können. Wir fordern Sie daher nachdrücklich auf, den offenen Betrag umgehend zu begleichen. Sollten Sie nicht innerhalb der genannten Frist zahlen, behalten wir uns die Einleitung weiterer Maßnahmen vor.' },
    { id: 'anhang', text: 'Das Mahnungsschreiben ist dieser E-Mail als PDF beigefügt.' },
  ],
  gruss: 'Mit freundlichen Grüßen',
  texte: {
    kopfzeile: '{{stufe}}. Mahnung — Mietrückstand',
    fusszeile: 'Diese E-Mail wurde automatisch generiert. Bei Fragen wenden Sie sich bitte an {{firma_email}} oder {{firma_telefon}}.\nMahnstufe: {{stufe}} | Datum: {{datum}}',
  },
};

/** Werte und Bedingungen der Mahnungsmail */
export function mahnungMailKontext(d: MahnungMailDaten, fristDatum: string | null): VorlagenKontext {
  // Bei leerem Fristfeld kam null an -- die Mail nannte dann den heutigen Tag als Frist,
  // das PDF heute + 7 (27.10.2026). Gleiche Vorgabe wie im PDF.
  const fristTage = Number.isFinite(Number(d.zahlungsfristTage)) && Number(d.zahlungsfristTage) > 0 ? Number(d.zahlungsfristTage) : 7;
  const adresse = (d.immobilieAdresse ?? '').trim();
  return {
    werte: mailWerte({
      mieter_namen: d.recipientName ?? '',
      stufe: String(d.mahnstufe),
      objekt_name: d.immobilieName ?? '',
      objekt_adresse: adresse || undefined,
      rueckstand: euro(d.rueckstandBetrag, 'Rückstand'),
      mahnkosten: euro(d.mahngebuehren, 'Mahngebühren'),
      // Beide nennt die Mail nur, wenn sie größer null sind
      verzugszinsen: euro(d.verzugszinsen ?? 0, 'Verzugszinsen'),
      zusaetzliche_kosten: euro(d.zusaetzlicheKosten ?? 0, 'Zusätzliche Kosten'),
      gesamtbetrag: euro(d.gesamtbetrag, 'Gesamtbetrag'),
      // Geprueftes Datum aus dem Schreiben; ohne (aeltere App-Fassung) wie bisher ab heute gerechnet
      zahlungsfrist: fristDatum ? fristDatum.split('-').reverse().join('.') : berlinerTag(fristTage),
      datum: berlinerTag(0),
      ...firmaWerte(),
    }),
    bedingungen: {
      stufe_1: d.mahnstufe === 1,
      stufe_2: d.mahnstufe !== 1,
      forderungen: (d.forderungen ?? []).length > 0,
      mahnkosten: d.mahngebuehren > 0,
      verzugszinsen: d.verzugszinsen > 0,
      zusaetzliche_kosten: d.zusaetzlicheKosten > 0,
      objekt_adresse: !!adresse,
    },
  };
}

/**
 * Die Mahnungsmail nach der Vorlage: Betreff, HTML und Textteil, beide mit den Pflichtangaben. Nur Stufe 1 und 2: Stufe 3
 * kuendigt fristlos und geht seit dem 30.11.2026 nicht mehr per Mail (STUFE3_NUR_SCHRIFTLICH).
 */
export function mahnungMail(d: MahnungMailDaten, fristDatum: string | null, vorlage: Schreibvorlage): FertigeMail {
  const s = rendereVorlage(vorlage, mahnungMailKontext(d, fristDatum), MAHNUNG_MAIL_KATALOG);
  const farbe = d.mahnstufe === 1 ? '#E67E22' : '#E74C3C';
  const forderungen = (d.forderungen ?? []).map((f) => [
    new Date(f.sollmonat).toLocaleDateString('de-DE', { month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' }),
    euro(f.sollbetrag, 'offener Monat'),
  ]);
  const betraege: string[][] = [['Mietrückstand', euro(d.rueckstandBetrag, 'Rückstand')], ['Mahngebühren', euro(d.mahngebuehren, 'Mahngebühren')]];
  if (d.verzugszinsen > 0) betraege.push(['Verzugszinsen', euro(d.verzugszinsen, 'Verzugszinsen')]);
  if (d.zusaetzlicheKosten > 0) betraege.push(['Zusätzliche Kosten', euro(d.zusaetzlicheKosten, 'Zusätzliche Kosten')]);
  const gesamt = ['Gesamtbetrag', euro(d.gesamtbetrag, 'Gesamtbetrag')];
  const ueberschrift = (titel: string | undefined) => (titel ? `<p style="margin:0 0 8px;"><strong>${mailHtmlText(mailKlartext(titel))}</strong></p>` : '');
  const alsText = (titel: string | undefined, zeilen: string[][]) => [...(titel ? [mailKlartext(titel)] : []), ...zeilen.map(([a, b]) => `${a}: ${b}`)];
  const zelle = 'padding:8px 12px;font-size:14px;';
  return setzeMail(s, {
    farbe,
    bloecke: {
      forderungen: {
        html: (titel) =>
          `${ueberschrift(titel)}<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;border:1px solid #ddd;border-radius:4px;overflow:hidden;">` +
          `<tr style="background-color:#f8f8f8;"><th style="${zelle}text-align:left;border-bottom:2px solid #ddd;">Monat</th><th style="${zelle}text-align:right;border-bottom:2px solid #ddd;">Betrag</th></tr>` +
          forderungen.map(([m, b]) => `<tr><td style="${zelle}border-bottom:1px solid #eee;">${escapeHtml(m)}</td><td style="${zelle}border-bottom:1px solid #eee;text-align:right;">${escapeHtml(b)}</td></tr>`).join('') +
          '</table>',
        text: (titel) => alsText(titel, forderungen),
      },
      betraege: {
        html: (titel) =>
          `${ueberschrift(titel)}<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;background-color:#fdf2f0;border-radius:6px;padding:4px;">` +
          betraege.map(([a, b]) => `<tr><td style="${zelle}">${a}</td><td style="${zelle}text-align:right;">${b}</td></tr>`).join('') +
          `<tr><td style="${zelle}border-top:2px solid ${farbe};font-size:16px;font-weight:700;color:${farbe};">${gesamt[0]}</td><td style="${zelle}border-top:2px solid ${farbe};text-align:right;font-size:18px;font-weight:700;color:${farbe};">${gesamt[1]}</td></tr></table>`,
        text: (titel) => alsText(titel, [...betraege, gesamt]),
      },
      kasten: kasten('background-color:#fff3cd;border-left:4px solid #ffc107;padding:12px 16px;margin-bottom:20px;border-radius:0 4px 4px 0;'),
    },
  });
}
