// Mail zur Kündigungsbestätigung: Betreff, Textteil, HTML und Anhangname. Seit 06.12.2026 hier statt in
// send-kuendigungsbestaetigung: Der MCP-Server zeigt dem Nutzer vor dem Versand genau die Mail, die die Function danach
// verschickt. Ohne Bibliotheksimporte.
//
// Seit 19.12.2026 steht der Wortlaut in der Schreibvorlage „kuendigungsbestaetigung_mail“; hier Katalog, Startfassung
// und Werte, der Rahmen mit den Pflichtangaben in mailRahmen.ts.
import { mietobjekt } from './kuendigungsbestaetigung.ts';
import { FIRMA_PLATZHALTER, type FertigeMail, firmaWerte, KASTEN_BESCHREIBUNG, kasten, MAIL_TEXTE, mailWerte, setzeMail } from './mailRahmen.ts';
import { rendereVorlage, type Schreibvorlage, type VorlagenKatalog, type VorlagenKontext } from './schreibvorlage.ts';

export const BESTAETIGUNG_MAIL_SCHLUESSEL = 'kuendigungsbestaetigung_mail';

function datumDeutsch(iso: string): string {
  const [jahr, monat, tag] = iso.slice(0, 10).split('-');
  return `${tag}.${monat}.${jahr}`;
}

/** Lage der Mietsache in Betreff und Text: Bezeichnung der Einheit und Anschrift des Objekts */
export function lageDerMietsache(bezeichnung: string | null | undefined, adresse: string | null | undefined): string {
  // Einzeilig: Die Lage steht im Betreff, ein Zeilenumbruch aus den Stammdaten darf dort keine Kopfzeile beginnen
  return [bezeichnung, adresse]
    .map(t => (t ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * Die Anrede ist die einzige Textstelle vom Client — einzeilig, begrenzt (im HTML maskiert); sonst die neutrale Anrede.
 */
export function anredeDerMail(roh: unknown): string {
  const anrede = typeof roh === 'string' ? roh.replace(/[\r\n\t]+/g, ' ').trim() : '';
  return anrede.length > 0 && anrede.length <= 200 && anrede.endsWith(',') ? anrede : 'Sehr geehrte Damen und Herren,';
}

export interface BestaetigungsMailDaten {
  anrede: string;
  vertragsart: string | null | undefined;
  einheitentyp: string | null | undefined;
  lage: string;
  /** Das maßgebliche Ende (JJJJ-MM-TT) */
  vertragsende: string;
}

export interface BestaetigungsMail extends FertigeMail {
  anhangName: string;
}

export const BESTAETIGUNG_MAIL_KATALOG: VorlagenKatalog = {
  art: 'kuendigungsbestaetigung_mail',
  titel: 'E-Mail zur Kündigungsbestätigung',
  mail: true,
  eigeneFelder: false,
  platzhalter: {
    anrede: { beschreibung: 'Briefanrede mit Komma, wie im Schreiben', beispiel: 'Sehr geehrte Frau Mustermann,' },
    mietobjekt: { beschreibung: 'Mietsache mit Artikel („die Wohnung“, „den Stellplatz“)', beispiel: 'die Wohnung' },
    lage: { beschreibung: 'Bezeichnung der Einheit und Anschrift', beispiel: 'WE 03, Musterweg 12, 30159 Hannover', nurWenn: 'lage' },
    vertragsende: { beschreibung: 'Ende des Mietverhältnisses', beispiel: '31.03.2027' },
    ...FIRMA_PLATZHALTER,
  },
  bedingungen: { lage: { beschreibung: 'Bezeichnung oder Anschrift der Einheit ist eingetragen', beispiel: true } },
  bloecke: { kasten: { beschreibung: KASTEN_BESCHREIBUNG, beispiel: [] } },
  texte: MAIL_TEXTE,
  einstellungen: {},
  pflicht: [{ was: 'Das Ende des Mietverhältnisses', platzhalter: ['vertragsende'] }],
  probeKontexte: () =>
    ['WE 03, Musterweg 12', ''].map((lage) =>
      bestaetigungsMailKontext({ anrede: 'Sehr geehrte Damen und Herren,', vertragsart: 'wohnraum', einheitentyp: 'Wohnung', lage, vertragsende: '2027-03-31' }),
    ),
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const BESTAETIGUNG_MAIL_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'kuendigungsbestaetigung_mail',
  name: 'E-Mail zur Kündigungsbestätigung',
  beschreibung: 'E-Mail, mit der die Bestätigung einer Mieterkündigung als PDF verschickt wird.',
  betreff: 'Bestätigung Ihrer Kündigung{{#lage}} – {{lage}}{{/lage}}',
  anrede: '{{anrede}}',
  abschnitte: [
    { id: 'bestaetigung', text: 'anbei erhalten Sie unsere schriftliche Bestätigung Ihrer Kündigung. Das Mietverhältnis über {{mietobjekt}}{{#lage}} {{lage}}{{/lage}} endet zum **{{vertragsende}}**.' },
    { id: 'anhang', text: 'Das Bestätigungsschreiben mit allen Hinweisen zur Rückgabe ist dieser E-Mail als PDF beigefügt. Für die Übergabe vereinbaren wir rechtzeitig vorher einen Termin mit Ihnen.' },
  ],
  gruss: 'Mit freundlichen Grüßen',
  texte: { kopfzeile: 'Bestätigung Ihrer Kündigung' },
};

export function bestaetigungsMailKontext(p: BestaetigungsMailDaten): VorlagenKontext {
  return {
    werte: mailWerte({
      anrede: p.anrede,
      // Das Objekt folgt dem Einheitentyp, die Vertragsart zählt nur, wenn sie bewusst anders gesetzt ist
      mietobjekt: mietobjekt(p.vertragsart, p.einheitentyp).akkusativ,
      lage: p.lage || undefined,
      vertragsende: datumDeutsch(p.vertragsende),
      ...firmaWerte(),
    }),
    bedingungen: { lage: !!p.lage },
  };
}

/** Die Mail zur Bestätigung nach der Vorlage */
export function bestaetigungsMail(p: BestaetigungsMailDaten, vorlage: Schreibvorlage): BestaetigungsMail {
  return {
    ...setzeMail(rendereVorlage(vorlage, bestaetigungsMailKontext(p), BESTAETIGUNG_MAIL_KATALOG), {
      farbe: '#3a3a3a',
      bloecke: { kasten: kasten('background-color:#f7f7f7;border-left:4px solid #3a3a3a;padding:12px 16px;margin-bottom:20px;') },
    }),
    anhangName: `Kuendigungsbestaetigung_${datumDeutsch(p.vertragsende).replace(/\./g, '-')}.pdf`,
  };
}
