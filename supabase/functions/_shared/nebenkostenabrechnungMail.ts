/**
 * Mailtext und Zustellprüfung der Betriebskostenabrechnung — ohne Deno-Importe, damit Vitest die Datei lädt
 * (Test: src/utils/nebenkostenMailText.test.ts). Den Wortlaut bestimmt seit 19.12.2026 die Schreibvorlage
 * „betriebskostenabrechnung_mail“; hier Katalog, Startfassung und Werte, der Rahmen in mailRahmen.ts.
 *
 * Abnahmeprüfung 30.11.2026:
 * - Befund 2.1: Nach Ablauf der Abrechnungsfrist (§ 556 Abs. 3 S. 3 BGB) verlangte die Mail die volle Nachzahlung.
 *   Jetzt nur den Betrag, den die App als forderbar schickt (geforderteNachzahlung); fehlt er (Frontend vor dem
 *   30.11.2026), nach Fristende vorsichtshalber keinen.
 * - Befund 2.4: Eigene Kopie der Firmendaten ersetzt durch _shared/firma.ts, Pflichtangaben nach § 35a GmbHG in der
 *   Fußzeile, abgelehnte Empfänger werden gemeldet statt als gesendet gezählt.
 */
import { FIRMA_PLATZHALTER, type FertigeMail, firmaWerte, KASTEN_BESCHREIBUNG, kasten, MAIL_TEXTE, mailWerte, setzeMail } from './mailRahmen.ts';
import { formatBetrag } from './mahnungVorlage.ts';
import { rendereVorlage, type Schreibvorlage, type VorlagenKatalog, type VorlagenKontext } from './schreibvorlage.ts';

export interface AbrechnungsMailDaten {
  recipientName: string;
  immobilieAdresse: string;
  einheitBezeichnung: string;
  abrechnungsjahr: number;
  saldo: number;
  /** Seit 30.11.2026: Nachzahlung, die gefordert wird (0 … saldo). Fehlt bei älteren Aufrufen. */
  geforderteNachzahlung?: number | null;
  /** Seit 30.11.2026: Grund, wenn weniger als der Saldo gefordert wird */
  nachzahlungHinweis?: string | null;
}

/**
 * Ablauf des 31.12. des Folgejahres in deutscher Zeit (im Dezember MEZ = UTC+1). Dieselbe Rechnung wie
 * abrechnungsfristEnde in src/utils/nebenkostenBerechnung.ts — ein Test hält beide gleich.
 */
export function abrechnungsfristEnde(abrechnungsjahr: number): Date {
  return new Date(Date.UTC(abrechnungsjahr + 1, 11, 31, 22, 59, 59, 999));
}

/** Nachzahlung, die die Mail fordert: der Wert der App, begrenzt auf 0 … Saldo. */
export function geforderteNachzahlung(daten: AbrechnungsMailDaten, jetzt: Date = new Date()): number {
  const saldo = Number(daten.saldo) || 0;
  if (!(saldo > 0.01)) return 0;
  const angefragt = daten.geforderteNachzahlung;
  if (typeof angefragt === 'number' && Number.isFinite(angefragt)) {
    return Math.min(saldo, Math.max(0, angefragt));
  }
  // Älteres Frontend ohne Angabe: Nach Fristende weiß die Function nicht, ob rechtzeitig mitgeteilt wurde — dann
  // lieber keine Nachzahlung verlangen als eine ausgeschlossene
  return jetzt > abrechnungsfristEnde(daten.abrechnungsjahr) ? 0 : saldo;
}

export const ABRECHNUNG_MAIL_SCHLUESSEL = 'betriebskostenabrechnung_mail';

const euro = (b: number) => `${formatBetrag(b)} €`;

export const ABRECHNUNG_MAIL_KATALOG: VorlagenKatalog = {
  art: 'betriebskostenabrechnung_mail',
  titel: 'E-Mail zur Betriebskostenabrechnung',
  mail: true,
  eigeneFelder: false,
  gruppen: [
    ['nachzahlung', 'guthaben', 'ausgeglichen'],
    ['nachzahlung_voll', 'nachzahlung_teilweise', 'nachzahlung_entfaellt', 'guthaben', 'ausgeglichen'],
  ],
  platzhalter: {
    mieter_namen: { beschreibung: 'Namen der Mieter', beispiel: 'Erika Mustermann' },
    jahr: { beschreibung: 'Abrechnungsjahr', beispiel: '2025' },
    einheit: { beschreibung: 'Bezeichnung der Einheit', beispiel: 'WE 03' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Musterweg 12, 30159 Hannover', nurWenn: 'objekt_adresse' },
    nachzahlung: { beschreibung: 'Nachzahlung laut Abrechnung', beispiel: '258,58 €', nurWenn: 'nachzahlung' },
    gefordert: { beschreibung: 'Davon geforderter Betrag (nach Ablauf der Abrechnungsfrist weniger)', beispiel: '120,00 €', nurWenn: 'nachzahlung_teilweise' },
    guthaben: { beschreibung: 'Guthaben laut Abrechnung', beispiel: '84,20 €', nurWenn: 'guthaben' },
    forderung_hinweis: { beschreibung: 'Grund, warum weniger oder nichts gefordert wird', beispiel: 'Ablauf der Abrechnungsfrist, § 556 Abs. 3 S. 3 BGB' },
    datum: { beschreibung: 'Tag des Versands', beispiel: '19.12.2026' },
    ...FIRMA_PLATZHALTER,
  },
  bedingungen: {
    nachzahlung: { beschreibung: 'Die Abrechnung ergibt eine Nachzahlung', beispiel: true },
    nachzahlung_voll: { beschreibung: 'Die ganze Nachzahlung wird gefordert', beispiel: true, impliziert: ['nachzahlung'] },
    nachzahlung_teilweise: { beschreibung: 'Nur ein Teil der Nachzahlung wird gefordert (Ausschlussfrist)', beispiel: false, impliziert: ['nachzahlung'] },
    nachzahlung_entfaellt: { beschreibung: 'Die Nachzahlung wird nicht geltend gemacht (Ausschlussfrist)', beispiel: false, impliziert: ['nachzahlung'] },
    guthaben: { beschreibung: 'Die Abrechnung ergibt ein Guthaben', beispiel: false },
    ausgeglichen: { beschreibung: 'Weder Nachzahlung noch Guthaben', beispiel: false },
    objekt_adresse: { beschreibung: 'Die Anschrift des Objekts ist eingetragen', beispiel: true },
  },
  bloecke: { kasten: { beschreibung: KASTEN_BESCHREIBUNG, beispiel: [] } },
  texte: MAIL_TEXTE,
  einstellungen: {},
  pflicht: [
    { was: 'Der Betrag der Nachzahlung', wenn: 'nachzahlung_voll', platzhalter: ['nachzahlung'] },
    { was: 'Der Betrag des Guthabens', wenn: 'guthaben', platzhalter: ['guthaben'] },
    { was: 'Der geforderte Teil der Nachzahlung', wenn: 'nachzahlung_teilweise', platzhalter: ['gefordert'] },
  ],
  probeKontexte: () => {
    const basis: AbrechnungsMailDaten = { recipientName: 'Erika Mustermann', immobilieAdresse: 'Musterweg 12', einheitBezeichnung: 'WE 03', abrechnungsjahr: 2025, saldo: 0 };
    const tag = new Date('2026-12-19T11:00:00Z');
    return [
      { saldo: 300, geforderteNachzahlung: 300 },
      { saldo: 300, geforderteNachzahlung: 120 },
      { saldo: 300, geforderteNachzahlung: 0, nachzahlungHinweis: 'Frist' },
      { saldo: -84 },
      { saldo: 0 },
      { saldo: 0, immobilieAdresse: '' },
    ].map((d) => abrechnungsMailKontext({ ...basis, ...d }, tag));
  },
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const ABRECHNUNG_MAIL_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'betriebskostenabrechnung_mail',
  name: 'E-Mail zur Betriebskostenabrechnung',
  beschreibung: 'E-Mail, mit der die Betriebskostenabrechnung als PDF verschickt wird.',
  betreff: 'Betriebskostenabrechnung {{jahr}} – {{einheit}}',
  anrede: 'Sehr geehrte/r {{mieter_namen}},',
  abschnitte: [
    { id: 'einleitung', text: 'anbei erhalten Sie Ihre Betriebskostenabrechnung für das Jahr **{{jahr}}** für die Einheit **{{einheit}}**{{#objekt_adresse}}, {{objekt_adresse}}{{/objekt_adresse}}.' },
    {
      id: 'ergebnis',
      block: 'kasten',
      titel:
        '{{#nachzahlung_voll}}**Nachzahlungsbetrag: {{nachzahlung}}**\nBitte überweisen Sie diesen Betrag innerhalb von 30 Tagen auf das bekannte Mietkonto.{{/nachzahlung_voll}}' +
        '{{#nachzahlung_teilweise}}**Nachzahlung laut Abrechnung: {{nachzahlung}}**\nGefordert werden davon nur {{gefordert}} ({{forderung_hinweis}}). Bitte überweisen Sie diesen Betrag innerhalb von 30 Tagen auf das bekannte Mietkonto.{{/nachzahlung_teilweise}}' +
        '{{#nachzahlung_entfaellt}}**Laut Abrechnung ergibt sich eine Nachzahlung von {{nachzahlung}}.**\nDiese machen wir nicht geltend ({{forderung_hinweis}}).{{/nachzahlung_entfaellt}}' +
        '{{#guthaben}}**Guthaben: {{guthaben}}**\nDas Guthaben wird Ihnen umgehend erstattet.{{/guthaben}}' +
        '{{#ausgeglichen}}**Die Abrechnung ist ausgeglichen.**\nEs ergibt sich weder eine Nachzahlung noch ein Guthaben.{{/ausgeglichen}}',
    },
    { id: 'anhang', text: 'Die vollständige Abrechnung mit allen Einzelpositionen finden Sie im beigefügten PDF.' },
    { id: 'einwendungen', text: 'Einwendungen gegen die Abrechnung können Sie innerhalb von zwölf Monaten nach Zugang geltend machen (§ 556 Abs. 3 BGB). Die zugrunde liegenden Belege können Sie nach Terminvereinbarung einsehen. Antworten auf diese E-Mail erreichen uns unter {{firma_email}}.' },
  ],
  gruss: 'Mit freundlichen Grüßen,',
  texte: { kopfzeile: 'Betriebskostenabrechnung {{jahr}}', fusszeile: 'Erstellt am {{datum}}' },
};

export function abrechnungsMailKontext(daten: AbrechnungsMailDaten, jetzt: Date = new Date()): VorlagenKontext {
  const saldo = Number(daten.saldo) || 0;
  const nachzahlung = saldo > 0.01;
  const guthaben = saldo < -0.01;
  const gefordert = geforderteNachzahlung(daten, jetzt);
  const entfaellt = nachzahlung && gefordert <= 0.005;
  const teilweise = nachzahlung && !entfaellt && gefordert < saldo - 0.005;
  const adresse = (daten.immobilieAdresse ?? '').trim();
  return {
    werte: mailWerte({
      mieter_namen: daten.recipientName ?? '',
      jahr: String(Number(daten.abrechnungsjahr)),
      einheit: daten.einheitBezeichnung ?? '',
      objekt_adresse: adresse || undefined,
      nachzahlung: nachzahlung ? euro(saldo) : undefined,
      gefordert: teilweise ? euro(gefordert) : undefined,
      guthaben: guthaben ? euro(Math.abs(saldo)) : undefined,
      forderung_hinweis: daten.nachzahlungHinweis ? String(daten.nachzahlungHinweis).slice(0, 300) : 'Ablauf der Abrechnungsfrist, § 556 Abs. 3 S. 3 BGB',
      // Edge Functions laufen in UTC: Zwischen Mitternacht und 1 bzw. 2 Uhr deutscher Zeit stand
      // bis zum 28.10.2026 noch das Datum des Vortags in der Mail. Deshalb fest Europe/Berlin.
      datum: jetzt.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }),
      ...firmaWerte(),
    }),
    bedingungen: {
      nachzahlung,
      nachzahlung_voll: nachzahlung && !entfaellt && !teilweise,
      nachzahlung_teilweise: teilweise,
      nachzahlung_entfaellt: entfaellt,
      guthaben,
      ausgeglichen: !nachzahlung && !guthaben,
      objekt_adresse: !!adresse,
    },
  };
}

/** Die Mail zur Betriebskostenabrechnung nach der Vorlage */
export function abrechnungsMail(daten: AbrechnungsMailDaten, vorlage: Schreibvorlage, jetzt: Date = new Date()): FertigeMail {
  const k = abrechnungsMailKontext(daten, jetzt);
  const [farbe, hintergrund] = k.bedingungen.guthaben
    ? ['#27AE60', '#F0FFF4']
    : k.bedingungen.nachzahlung && !k.bedingungen.nachzahlung_entfaellt
      ? ['#C0392B', '#FFF5F5']
      : ['#555555', '#F7F7F7'];
  return setzeMail(rendereVorlage(vorlage, k, ABRECHNUNG_MAIL_KATALOG), {
    farbe,
    bloecke: {
      kasten: kasten(`background-color:${hintergrund};border:2px solid ${farbe};border-radius:8px;padding:20px;margin:20px 0;text-align:center;color:${farbe};`),
    },
  });
}

/**
 * Absender: eigenes Postfach, wenn eingerichtet (NEBENKOSTEN_SMTP_FROM), sonst die Absenderadresse des Mahnungs-
 * Postfachs, mit dem sich die Function anmeldet (MAHNUNG_SMTP_FROM_EMAIL, wie send-mahnung). Bis zum 30.11.2026 stand
 * hier der falsche Name MAHNUNG_SMTP_FROM — live nicht gesetzt, der Absender war fest mahnung@niimmo.de.
 */
export function absenderAdresse(env: (name: string) => string | undefined, smtpUser: string): string {
  return env('NEBENKOSTEN_SMTP_FROM') || env('MAHNUNG_SMTP_FROM_EMAIL') || env('MAHNUNG_SMTP_FROM') || smtpUser;
}

/**
 * Wer die Mail angenommen hat. nodemailer wirft nur, wenn KEIN Empfänger angenommen wurde; einzelne Ablehnungen
 * stehen in info.rejected. Bis zum 30.11.2026 galten auch sie als „gesendet“.
 */
export function zustellung(
  empfaenger: readonly string[],
  info: { accepted?: unknown[]; rejected?: unknown[] } | null | undefined
): { angenommen: string[]; abgelehnt: string[] } {
  const adresse = (e: unknown) =>
    (typeof e === 'string' ? e : (e as { address?: string } | null)?.address ?? String(e)).trim().toLowerCase();
  const abgelehnt = new Set((info?.rejected ?? []).map(adresse));
  return {
    angenommen: empfaenger.filter((e) => !abgelehnt.has(e.trim().toLowerCase())),
    abgelehnt: empfaenger.filter((e) => abgelehnt.has(e.trim().toLowerCase())),
  };
}

/** Name des Anhangs, seit 11.12.2026 hier statt in der Function (die Versand-Vorschau des MCP-Servers nennt ihn auch) */
export function abrechnungsAnhangName(abrechnungsjahr: number, recipientName: string): string {
  const safeName = String(recipientName ?? '').replace(/[^\wÄÖÜäöüß -]/g, '').replace(/\s+/g, '_');
  return `Betriebskostenabrechnung_${abrechnungsjahr}_${safeName}.pdf`;
}

/**
 * Empfänger, die am Vertrag nicht hinterlegt sind (seit 11.12.2026). Erlaubt sind nur die Adressen der Vertragsmieter,
 * zerlegt wie mailadressenDerMieter() — dieselbe Liste, die die App als Empfänger vorschlägt.
 */
export function fremdeEmpfaenger(empfaenger: readonly string[], hinterlegt: readonly string[]): string[] {
  const erlaubt = new Set(hinterlegt.map((a) => a.trim().toLowerCase()));
  return empfaenger.filter((a) => !erlaubt.has(a.trim().toLowerCase()));
}
