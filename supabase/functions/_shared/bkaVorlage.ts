// Vorlage der Betriebskostenabrechnung (16.12.2026): Katalog der Platzhalter, Bedingungen, Blöcke, festen Texte und
// Schalter sowie die Startfassung. Die Werte rechnet abrechnungsKontext aus den Daten des Schreibens; was im Brief
// steht, bestimmt die aktive Vorlage (Tabelle schreibvorlagen, Schlüssel „betriebskostenabrechnung“).
//
// Die Startfassung ersetzt das feste Anschreiben bis 16.12.2026 (nebenkostenAbrechnungSchreiben.ts, seite1). Abweichungen
// mit Absicht, nach der Fassung, die der Kunde am 16.12.2026 selbst verschickt hat: Briefbogen der Kundenvorlage statt
// eigenem Kopf („— Gruppe —“), die Kostenübersicht steht im Brief, Gewerbe ohne Verweis auf § 556 BGB (gilt nur für
// Wohnraum, § 578 BGB verweist nicht darauf), Unterzeichner wählbar statt fest, Anlagenvermerk.
// Ohne Bibliotheksimporte.

import { mietartFuerFrist } from './kuendigungsfristen.ts';
import { mietobjekt } from './kuendigungsbestaetigung.ts';
import type { Schreibvorlage, VorlagenKatalog, VorlagenKontext } from './schreibvorlage.ts';

export const BKA_SCHLUESSEL = 'betriebskostenabrechnung';

export const BKA_KATALOG: VorlagenKatalog = {
  art: 'betriebskostenabrechnung',
  titel: 'Betriebskostenabrechnung',
  eigeneFelder: false,
  gruppen: [
    ['nachzahlung', 'guthaben', 'ausgeglichen'],
    ['nachzahlung_voll', 'nachzahlung_teilweise', 'nachzahlung_entfaellt', 'guthaben', 'ausgeglichen'],
    ['wohnraum', 'gewerbe'],
  ],
  platzhalter: {
    jahr: { beschreibung: 'Abrechnungsjahr', beispiel: '2025' },
    briefdatum: { beschreibung: 'Datum des Schreibens', beispiel: '16.12.2026' },
    objekt_name: { beschreibung: 'Name des Objekts in der Verwaltung', beispiel: 'Objekt 4 Hannover' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Celler Straße 79, 30161 Hannover' },
    einheit: { beschreibung: 'Bezeichnung der Einheit', beispiel: 'Einheit 0401' },
    mietobjekt: { beschreibung: 'Mietsache mit Artikel im Akkusativ („die Wohnung“, „die Gewerbeeinheit“)', beispiel: 'die Wohnung' },
    mietobjekt_art: { beschreibung: 'Mietsache ohne Artikel („Wohnung“, „Gewerbeeinheit“)', beispiel: 'Wohnung' },
    mieter_namen: { beschreibung: 'Namen aller Vertragspartner', beispiel: 'Erika Mustermann und Max Mustermann' },
    zeitraum_von: { beschreibung: 'Beginn des Abrechnungszeitraums', beispiel: '01.01.2025' },
    zeitraum_bis: { beschreibung: 'Ende des Abrechnungszeitraums', beispiel: '31.12.2025' },
    nutzung_von: { beschreibung: 'Beginn der Nutzung im Zeitraum', beispiel: '01.01.2025' },
    nutzung_bis: { beschreibung: 'Ende der Nutzung im Zeitraum', beispiel: '31.12.2025' },
    kosten_anteil: { beschreibung: 'Ihre Kosten gesamt', beispiel: '2.418,58 €' },
    vorauszahlungen: { beschreibung: 'Geleistete Vorauszahlungen gesamt', beispiel: '2.160,00 €' },
    vorauszahlungen_rechnung: { beschreibung: 'Monate × Betrag, nach einer Anpassung je Abschnitt', beispiel: '12 × 180,00 €' },
    nachzahlung: { beschreibung: 'Nachzahlung laut Abrechnung', beispiel: '258,58 €', nurWenn: 'nachzahlung' },
    gefordert: { beschreibung: 'Davon geforderter Betrag (nach Ablauf der Abrechnungsfrist weniger)', beispiel: '120,00 €', nurWenn: 'nachzahlung_teilweise' },
    guthaben: { beschreibung: 'Guthaben laut Abrechnung', beispiel: '84,20 €', nurWenn: 'guthaben' },
    zahlungsfrist: { beschreibung: 'Zahlungsfrist der Nachzahlung (Briefdatum + 30 Tage)', beispiel: '15. Januar 2027' },
    forderung_hinweis: { beschreibung: 'Grund, warum weniger oder nichts gefordert wird (§ 556 Abs. 3 S. 3 BGB)', beispiel: 'Abrechnungsfrist versäumt', nurWenn: 'forderung_hinweis' },
    zusatztext: { beschreibung: 'Text, der beim Erstellen dieses einen Schreibens mitgegeben wird (z. B. Grundlage der Kosten)', beispiel: 'Grundlage: WEG-Jahresabrechnung 2025 und Grundsteuerbescheid.', nurWenn: 'zusatztext' },
  },
  bedingungen: {
    nachzahlung: { beschreibung: 'Die Abrechnung ergibt eine Nachzahlung', beispiel: true },
    guthaben: { beschreibung: 'Die Abrechnung ergibt ein Guthaben', beispiel: false },
    ausgeglichen: { beschreibung: 'Kosten und Vorauszahlungen gleichen sich aus', beispiel: false },
    nachzahlung_voll: { beschreibung: 'Die ganze Nachzahlung wird gefordert', beispiel: true, impliziert: ['nachzahlung'] },
    nachzahlung_teilweise: { beschreibung: 'Nur ein Teil der Nachzahlung wird gefordert (Ausschlussfrist)', beispiel: false, impliziert: ['nachzahlung'] },
    nachzahlung_entfaellt: { beschreibung: 'Die Nachzahlung wird nicht geltend gemacht (Ausschlussfrist)', beispiel: false, impliziert: ['nachzahlung'] },
    forderung_hinweis: { beschreibung: 'Es gibt einen Grund für die geringere Forderung', beispiel: false },
    unterjaehrig: { beschreibung: 'Die Nutzung umfasst nicht den ganzen Abrechnungszeitraum', beispiel: false },
    wohnraum: { beschreibung: 'Die Mietsache ist Wohnraum (§ 556 BGB gilt)', beispiel: true },
    gewerbe: { beschreibung: 'Die Mietsache ist kein Wohnraum (Gewerbe, Lager, Büro)', beispiel: false },
    gutschriften: { beschreibung: 'In den Kosten sind Gutschriften der Versorger verrechnet', beispiel: false },
    zusatztext: { beschreibung: 'Beim Erstellen wurde ein Zusatztext mitgegeben', beispiel: false },
  },
  bloecke: {
    kostenuebersicht: {
      beschreibung:
        'Tabelle im Brief: je Kostenart Ihr Anteil, Summe, abzüglich Vorauszahlungen, Ergebnis. Ein Titel am Abschnitt ' +
        'steht als Einleitungssatz darüber.',
      beispiel: ['Kostenart | Ihr Anteil', '2.1 Grundsteuer | 914,76 €', 'Ihre Kosten gesamt | 2.418,58 €', 'abzüglich Vorauszahlungen (12 × 180,00 €) | – 2.160,00 €', 'Nachzahlung | 258,58 €'],
    },
  },
  texte: {
    hinweis_gesamtaufstellung: { beschreibung: 'Hinweis unter der Tabelle der Gesamtaufstellung (Anlage)', pflicht: false },
    fussnote_einzelabrechnung: { beschreibung: 'Fußnote unter der Einzelabrechnung (Anlage): Umlage, Belegeinsicht, Einwendungsfrist', pflicht: false },
  },
  probeKontexte: () => bkaProbeKontexte(),
  einstellungen: {
    gesamtaufstellung: { beschreibung: 'Anlage „Gesamtaufstellung“ (Kosten des Objekts je Kostenart) anhängen', vorgabe: true },
    alle_kostenarten: { beschreibung: 'Gesamtaufstellung mit allen 17 Kostenarten der BetrKV, auch ohne Kosten (sonst nur die mit Kosten)', vorgabe: false },
    einzelabrechnung: { beschreibung: 'Anlage „Einzelabrechnung“ (Rechenweg je Kostenart mit Schlüssel und Einheiten) anhängen', vorgabe: true },
  },
};

/** Version 1 der Vorlage (Migration 20261216100000 spielt genau diesen Inhalt ein) */
export const BKA_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'betriebskostenabrechnung',
  name: 'Betriebskostenabrechnung',
  beschreibung: 'Anschreiben der jährlichen Betriebskostenabrechnung an einen Mieter, mit Kostenübersicht; Gesamtaufstellung und Einzelabrechnung als Anlagen.',
  betreff: 'Betriebskostenabrechnung {{jahr}} – {{objekt_adresse}}, {{einheit}}',
  anrede: 'Sehr geehrte Damen und Herren,',
  abschnitte: [
    {
      id: 'einleitung',
      text:
        'anbei erhalten Sie die Betriebskostenabrechnung {{jahr}} für {{mietobjekt}} {{objekt_adresse}}, {{einheit}} ' +
        '(Abrechnungszeitraum {{zeitraum_von}} bis {{zeitraum_bis}}{{#unterjaehrig}}, Ihre Nutzung {{nutzung_von}} bis {{nutzung_bis}}{{/unterjaehrig}}). Sie ergibt:',
    },
    { id: 'kosten', block: 'kostenuebersicht' },
    {
      id: 'zahlung',
      text:
        '{{#nachzahlung_voll}}Bitte überweisen Sie die Nachzahlung von {{nachzahlung}} bis spätestens {{zahlungsfrist}} auf das bekannte Mietkonto.{{/nachzahlung_voll}}' +
        '{{#nachzahlung_teilweise}}Die Abrechnung weist eine Nachzahlung von {{nachzahlung}} aus. Wir fordern davon nur {{gefordert}}{{#forderung_hinweis}} ({{forderung_hinweis}}){{/forderung_hinweis}} und bitten um Ausgleich bis spätestens {{zahlungsfrist}} auf das bekannte Mietkonto.{{/nachzahlung_teilweise}}' +
        '{{#nachzahlung_entfaellt}}Die Abrechnung weist eine Nachzahlung von {{nachzahlung}} aus. Diese machen wir nicht geltend{{#forderung_hinweis}} ({{forderung_hinweis}}){{/forderung_hinweis}}.{{/nachzahlung_entfaellt}}' +
        '{{#guthaben}}Das Guthaben von {{guthaben}} überweisen wir Ihnen umgehend.{{/guthaben}}' +
        '{{#ausgeglichen}}Kosten und Vorauszahlungen gleichen sich aus, es ergibt sich kein Saldo.{{/ausgeglichen}}',
    },
    { id: 'zusatz', text: '{{zusatztext}}', wenn: 'zusatztext' },
  ],
  schlusssatz:
    'Die Belege können Sie nach Terminvereinbarung bei uns einsehen. Für Rückfragen stehen wir Ihnen gerne zur Verfügung.',
  anlagen: ['Gesamtaufstellung der Betriebskosten {{jahr}}', 'Einzelabrechnung {{jahr}}'],
  texte: {
    hinweis_gesamtaufstellung:
      'Jahresübergreifende Rechnungen (z. B. Heizperioden) sind zeitanteilig mit dem auf diesen Abrechnungszeitraum entfallenden Anteil berücksichtigt.',
    fussnote_einzelabrechnung:
      '{{#wohnraum}}Umlage nach § 2 Betriebskostenverordnung. {{/wohnraum}}{{#gewerbe}}Umlage nach den Vereinbarungen des Mietvertrags. {{/gewerbe}}' +
      'Der Verteilerschlüssel ist je Kostenart in der Spalte „Verteil.“ ausgewiesen; bei unterjährigem Nutzungswechsel erfolgt die Umlage zeitanteilig. ' +
      '{{#gutschriften}}Gutschriften der Versorger sind in „Betrag ges.“ bereits abgezogen; die Gesamtaufstellung weist sie je Kostenart aus. {{/gutschriften}}' +
      '{{#wohnraum}}Gemäß § 556 BGB haben Sie das Recht, die Belege einzusehen. Einwendungen sind innerhalb von 12 Monaten nach Zugang dieser Abrechnung geltend zu machen (§ 556 Abs. 3 BGB).{{/wohnraum}}' +
      '{{#gewerbe}}Die Belege können Sie nach Terminvereinbarung einsehen.{{/gewerbe}}',
  },
  einstellungen: { gesamtaufstellung: true, alle_kostenarten: false, einzelabrechnung: true },
};

/** Was der Kontext aus den Daten des Schreibens braucht (Teil von NebenkostenAbrechnungPdfData) */
export interface AbrechnungsKontextDaten {
  abrechnungsjahr: number;
  abrechnungsDatum: string;
  objektName?: string;
  immobilieAdresse: string;
  einheitBezeichnung: string;
  einheitentyp?: string | null;
  mieterName: string;
  abrechnungszeitraumVon: string;
  abrechnungszeitraumBis: string;
  nutzungVon: string;
  nutzungBis: string;
  kostenAnteilGesamt: number;
  vorauszahlungenGesamt: number;
  monatlicheVorauszahlung: number;
  anzahlMonate: number;
  vorauszahlungsAbschnitte?: { monate: number; monatsbetrag: number }[];
  saldo: number;
  nachzahlungGefordert?: number;
  nachzahlungHinweis?: string | null;
  zusatztext?: string | null;
  /** Gutschriften in den Kosten (Seite 2 weist sie aus) */
  mitGutschriften?: boolean;
}

export function euro(v: number): string {
  return `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

function monate(m: number): string {
  return Number.isInteger(m) ? `${m}` : m.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** „12 × 180,00 €“, nach einer Anpassung „8 × 180,00 € + 4 × 200,00 €“ */
export function vorauszahlungsRechnung(d: Pick<AbrechnungsKontextDaten, 'vorauszahlungsAbschnitte' | 'anzahlMonate' | 'monatlicheVorauszahlung'>): string {
  const abschnitte = d.vorauszahlungsAbschnitte?.length ? d.vorauszahlungsAbschnitte : [{ monate: d.anzahlMonate, monatsbetrag: d.monatlicheVorauszahlung }];
  return abschnitte.map((a) => `${monate(a.monate)} × ${euro(a.monatsbetrag)}`).join(' + ');
}

/**
 * Zahlungsfrist der Nachzahlung: Briefdatum (TT.MM.JJJJ) plus 30 Tage, wie Mail und BKA-Forderung.
 * Bis zum 27.10.2026 stand fest „30. März des Folgejahres“.
 */
export function zahlungsfristAus(briefdatum: string): string {
  const [t, m, j] = (briefdatum || '').split('.').map(Number);
  const basis = t && m && j ? new Date(j, m - 1, t) : new Date();
  const frist = new Date(basis.getFullYear(), basis.getMonth(), basis.getDate() + 30);
  return frist.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Werte und Bedingungen eines Abrechnungsschreibens */
export function abrechnungsKontext(d: AbrechnungsKontextDaten): VorlagenKontext {
  const nachzahlung = d.saldo > 0.01;
  const guthaben = d.saldo < -0.01;
  const verlangt = !nachzahlung ? 0 : d.nachzahlungGefordert === undefined ? d.saldo : Math.max(0, Math.min(d.nachzahlungGefordert, d.saldo));
  const voll = nachzahlung && verlangt >= d.saldo - 0.005;
  const entfaellt = nachzahlung && !voll && verlangt <= 0.005;
  const teilweise = nachzahlung && !voll && !entfaellt;
  const hinweis = d.nachzahlungHinweis?.trim() || '';
  const wohnraum = mietartFuerFrist(null, d.einheitentyp ?? null) === 'wohnraum';
  const objekt = mietobjekt(null, d.einheitentyp ?? null);
  const zusatz = d.zusatztext?.trim() || '';
  const unterjaehrig = d.nutzungVon !== d.abrechnungszeitraumVon || d.nutzungBis !== d.abrechnungszeitraumBis;
  return {
    werte: {
      jahr: String(d.abrechnungsjahr),
      briefdatum: d.abrechnungsDatum,
      objekt_name: (d.objektName ?? '').trim() || d.immobilieAdresse,
      objekt_adresse: d.immobilieAdresse,
      einheit: d.einheitBezeichnung,
      mietobjekt: objekt.akkusativ,
      mietobjekt_art: objekt.akkusativ.replace(/^(die|den|das)\s+/, ''),
      mieter_namen: d.mieterName,
      zeitraum_von: d.abrechnungszeitraumVon,
      zeitraum_bis: d.abrechnungszeitraumBis,
      nutzung_von: d.nutzungVon,
      nutzung_bis: d.nutzungBis,
      kosten_anteil: euro(d.kostenAnteilGesamt),
      vorauszahlungen: euro(d.vorauszahlungenGesamt),
      vorauszahlungen_rechnung: vorauszahlungsRechnung(d),
      nachzahlung: nachzahlung ? euro(d.saldo) : undefined,
      gefordert: teilweise ? euro(verlangt) : undefined,
      guthaben: guthaben ? euro(-d.saldo) : undefined,
      zahlungsfrist: zahlungsfristAus(d.abrechnungsDatum),
      forderung_hinweis: hinweis || undefined,
      zusatztext: zusatz || undefined,
    },
    bedingungen: {
      nachzahlung,
      guthaben,
      ausgeglichen: !nachzahlung && !guthaben,
      nachzahlung_voll: voll,
      nachzahlung_teilweise: teilweise,
      nachzahlung_entfaellt: entfaellt,
      forderung_hinweis: !!hinweis,
      unterjaehrig,
      wohnraum,
      gewerbe: !wohnraum,
      gutschriften: !!d.mitGutschriften,
      zusatztext: !!zusatz,
    },
  };
}

/**
 * Alle wirklich möglichen Abrechnungsfälle (Saldo, Forderung, Hinweis, Mietart, Nutzung, Zusatz, Gutschriften) für die
 * Prüfung vor dem Speichern: So fällt etwa {{nachzahlung}} in einem Guthaben-Absatz schon beim Speichern auf.
 */
export function bkaProbeKontexte(): VorlagenKontext[] {
  const basis: AbrechnungsKontextDaten = {
    abrechnungsjahr: 2025, abrechnungsDatum: '16.12.2026', objektName: 'Objekt', immobilieAdresse: 'Musterweg 1, 30159 Hannover',
    einheitBezeichnung: 'Einheit 1', mieterName: 'Erika Mustermann', abrechnungszeitraumVon: '01.01.2025', abrechnungszeitraumBis: '31.12.2025',
    nutzungVon: '01.01.2025', nutzungBis: '31.12.2025', kostenAnteilGesamt: 1000, vorauszahlungenGesamt: 900, monatlicheVorauszahlung: 75,
    anzahlMonate: 12, saldo: 100,
  };
  const aus: VorlagenKontext[] = [];
  for (const saldo of [100, -50, 0])
    for (const gefordert of [undefined, 40, 0])
      for (const hinweis of ['', 'Abrechnungsfrist versäumt'])
        for (const einheitentyp of ['Wohnung', 'Gewerbe'])
          for (const nutzungVon of ['01.01.2025', '01.07.2025'])
            for (const zusatztext of ['', 'Zusatz'])
              for (const mitGutschriften of [false, true]) {
                aus.push(abrechnungsKontext({ ...basis, saldo, nachzahlungGefordert: gefordert, nachzahlungHinweis: hinweis, einheitentyp, nutzungVon, zusatztext, mitGutschriften }));
              }
  return aus;
}
