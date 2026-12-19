// Vorlage des Mieterhöhungsverlangens (19.12.2026): Katalog und Startfassung wie bei der Mahnung (mahnungVorlage.ts).
// Die Software rechnet Mieten, Differenz und Wirksamkeitstag; pruefeErhoehungsdaten sperrt weiter ohne Begründung.
// Ohne Bibliotheksimporte.

import { anredeFuerSchreiben } from './kuendigungsbestaetigung.ts';
import { formatBetrag } from './mahnungVorlage.ts';
import type { MieterhoehungPdfData } from './mieterhoehungSchreiben.ts';
import type { Schreibvorlage, VorlagenKatalog, VorlagenKontext } from './schreibvorlage.ts';

export const MIETERHOEHUNG_SCHLUESSEL = 'mieterhoehung';

/** Die vier zulässigen Begründungsmittel des § 558a Abs. 2 BGB. */
export type BegruendungsArt =
  | 'mietspiegel'
  | 'mietdatenbank'
  | 'gutachten'
  | 'vergleichswohnungen';

export const BEGRUENDUNGS_BEZEICHNUNG: Record<BegruendungsArt, string> = {
  mietspiegel: 'Mietspiegel (§ 558a Abs. 2 Nr. 1 BGB)',
  mietdatenbank: 'Auskunft aus einer Mietdatenbank (§ 558a Abs. 2 Nr. 2 BGB)',
  gutachten: 'Sachverständigengutachten (§ 558a Abs. 2 Nr. 3 BGB)',
  vergleichswohnungen: 'Entsprechende Entgelte für einzelne vergleichbare Wohnungen (§ 558a Abs. 2 Nr. 4 BGB)',
};

export const MIETERHOEHUNG_KATALOG: VorlagenKatalog = {
  art: 'mieterhoehung',
  titel: 'Mieterhöhungsverlangen',
  eigeneFelder: false,
  platzhalter: {
    anrede: { beschreibung: 'Briefanrede mit Komma, aus Anrede und Namen der Mieter', beispiel: 'Sehr geehrte Frau Mustermann,' },
    briefdatum: { beschreibung: 'Datum des Schreibens', beispiel: '19.12.2026' },
    mieter_namen: { beschreibung: 'Namen aller Mieter', beispiel: 'Erika Mustermann' },
    objekt_name: { beschreibung: 'Name des Objekts', beispiel: 'Haus Musterweg' },
    objekt_adresse: { beschreibung: 'Anschrift des Objekts', beispiel: 'Musterweg 12, 30159 Hannover', nurWenn: 'objekt_adresse' },
    einheit: { beschreibung: 'Bezeichnung der Wohnung', beispiel: 'WE 03' },
    wirksam_ab: { beschreibung: 'Tag, ab dem die erhöhte Miete geschuldet wird (§ 558b Abs. 1 BGB)', beispiel: '01.03.2027' },
    kaltmiete_alt: { beschreibung: 'Bisherige Nettokaltmiete', beispiel: '500,00 €' },
    kaltmiete_neu: { beschreibung: 'Verlangte Nettokaltmiete', beispiel: '560,00 €' },
    kaltmiete_differenz: { beschreibung: 'Erhöhung der Kaltmiete', beispiel: '60,00 €' },
    betriebskosten_alt: { beschreibung: 'Bisherige Betriebskostenvorauszahlung', beispiel: '120,00 €' },
    betriebskosten_neu: { beschreibung: 'Neue Betriebskostenvorauszahlung', beispiel: '120,00 €' },
    betriebskosten_differenz: { beschreibung: 'Änderung der Betriebskostenvorauszahlung', beispiel: '0,00 €' },
    gesamtmiete_alt: { beschreibung: 'Bisherige Gesamtmiete', beispiel: '620,00 €' },
    gesamtmiete_neu: { beschreibung: 'Neue Gesamtmiete', beispiel: '680,00 €' },
    gesamtmiete_differenz: { beschreibung: 'Erhöhung der Gesamtmiete', beispiel: '60,00 €' },
    erhoehung_prozent: { beschreibung: 'Erhöhung der Kaltmiete in Prozent', beispiel: '12,00 %' },
    begruendungsmittel: { beschreibung: 'Gewähltes Begründungsmittel mit Fundstelle (§ 558a Abs. 2 BGB)', beispiel: 'Mietspiegel (§ 558a Abs. 2 Nr. 1 BGB)' },
  },
  bedingungen: {
    mietspiegel: { beschreibung: 'Begründet wird mit dem Mietspiegel', beispiel: true },
    mietdatenbank: { beschreibung: 'Begründet wird mit einer Mietdatenbank', beispiel: false },
    gutachten: { beschreibung: 'Begründet wird mit einem Gutachten', beispiel: false },
    vergleichswohnungen: { beschreibung: 'Begründet wird mit Vergleichswohnungen', beispiel: false },
    betriebskosten_geaendert: { beschreibung: 'Auch die Betriebskostenvorauszahlung ändert sich', beispiel: false },
    objekt_adresse: { beschreibung: 'Die Anschrift des Objekts ist eingetragen', beispiel: true },
  },
  gruppen: [['mietspiegel', 'mietdatenbank', 'gutachten', 'vergleichswohnungen']],
  bloecke: {
    mietvergleich: {
      beschreibung: 'Tabelle mit bisheriger und neuer Miete, Differenz und Prozent. Ein Titel am Abschnitt steht als Einleitungssatz darüber.',
      beispiel: ['  | Aktuell | Neu | Differenz', 'Kaltmiete | 500,00 € | 560,00 € | 60,00 €', 'Betriebskosten | 120,00 € | 120,00 € | 0,00 €', 'Gesamtmiete | 620,00 € | 680,00 € | 60,00 €', 'Erhöhung der Kaltmiete | | | 12,00 %'],
    },
    begruendung: { beschreibung: 'Die Begründung im Einzelnen, wie sie für dieses Verlangen eingegeben wurde', beispiel: ['Mietspiegel Hannover 2025, Feld C3: 8,10–9,40 €/m².'] },
  },
  texte: {},
  einstellungen: {},
  pflicht: [
    { was: 'Das Verlangen nach Zustimmung, § 558a BGB', woerter: ['zustimm', 'erhöhung'] },
    { was: 'Das Begründungsmittel, § 558a Abs. 2 BGB', platzhalter: ['begruendungsmittel'] },
    { was: 'Die Begründung des Verlangens, § 558a BGB', bloecke: ['begruendung'] },
    { was: 'Die verlangte Miete', bloecke: ['mietvergleich'], platzhalter: ['kaltmiete_neu'] },
    { was: 'Der Tag, ab dem die erhöhte Miete gilt', platzhalter: ['wirksam_ab'] },
  ],
  probeKontexte: () => mieterhoehungProbeKontexte(),
};

/** Version 1 (Migration 20261219100000 spielt genau diesen Inhalt ein) */
export const MIETERHOEHUNG_STARTVORLAGE: Schreibvorlage = {
  format: 1,
  art: 'mieterhoehung',
  name: 'Mieterhöhungsverlangen',
  beschreibung: 'Verlangen nach Zustimmung zur Erhöhung der Nettokaltmiete bis zur ortsüblichen Vergleichsmiete (§ 558 BGB).',
  betreff: 'Zustimmung zur Mieterhöhung nach § 558 BGB{{#objekt_adresse}} – {{objekt_adresse}}{{/objekt_adresse}}',
  anrede: '{{anrede}}',
  abschnitte: [
    {
      id: 'verlangen',
      text: 'für die von Ihnen gemietete Wohnung in {{objekt_name}}, {{#objekt_adresse}}{{objekt_adresse}}, {{/objekt_adresse}}{{einheit}}, verlangen wir hiermit Ihre Zustimmung zu einer Erhöhung der Nettokaltmiete bis zur ortsüblichen Vergleichsmiete (§ 558 BGB). Bei Ihrer Zustimmung schulden Sie die erhöhte Miete ab dem {{wirksam_ab}}.',
    },
    { id: 'mietvergleich', block: 'mietvergleich', titel: 'Die verlangte Erhöhung stellt sich wie folgt dar:' },
    { id: 'begruendungsmittel', titel: 'Begründung', text: 'Wir stützen unser Verlangen auf folgendes Begründungsmittel: {{begruendungsmittel}}.' },
    { id: 'begruendung', block: 'begruendung' },
    {
      id: 'zustimmung',
      text: 'Sie haben Zeit, dieses Verlangen bis zum Ablauf des zweiten Kalendermonats nach seinem Zugang zu prüfen (§ 558b Abs. 2 BGB). Stimmen Sie zu, schulden Sie die erhöhte Miete ab dem {{wirksam_ab}}; wir bitten Sie, Ihre Zahlungen dann entsprechend anzupassen. Ihre Zustimmung können Sie uns schriftlich oder in Textform erklären. Erteilen Sie sie nicht, bleibt es bei der bisherigen Miete — wir können die Zustimmung dann innerhalb von drei weiteren Monaten gerichtlich geltend machen (§ 558b Abs. 2 Satz 2 BGB).',
    },
  ],
  schlusssatz: 'Für Rückfragen stehen wir Ihnen gerne unter den oben genannten Kontaktdaten zur Verfügung.',
};

const euro = (betrag: number) => `${formatBetrag(betrag)} €`;

export type MieterhoehungKontextDaten = Omit<MieterhoehungPdfData, 'unterzeichner' | 'mieterAdresse' | 'mieterPlzOrt' | 'anschriftZeilen'>;

/**
 * Das Verlangen nach § 558 BGB betrifft die Nettokaltmiete; der Prozentwert bezieht sich darauf wie im Dialog. Bis zum
 * 29.10.2026 stand hier die Erhöhung der Gesamtmiete (500 → 575 € kalt bei 150 € BK: 11,54 % statt 15 %).
 */
export function erhoehungProzent(d: Pick<MieterhoehungPdfData, 'aktuelleKaltmiete' | 'neueKaltmiete'>): string {
  const p = d.aktuelleKaltmiete > 0 ? ((d.neueKaltmiete - d.aktuelleKaltmiete) / d.aktuelleKaltmiete) * 100 : 0;
  return `${formatBetrag(p)} %`;
}

export function mieterhoehungKontext(d: MieterhoehungKontextDaten): VorlagenKontext {
  const adresse = (d.immobilieAdresse ?? '').trim();
  const gesamtAlt = d.aktuelleKaltmiete + d.aktuelleBetriebskosten;
  const gesamtNeu = d.neueKaltmiete + d.neueBetriebskosten;
  return {
    werte: {
      anrede: anredeFuerSchreiben(d.anrede, d.mieter ?? [{ vorname: '', nachname: d.mieterNachname }]).gruss,
      briefdatum: d.datum,
      mieter_namen: d.mieterName,
      objekt_name: d.immobilieName,
      objekt_adresse: adresse || undefined,
      einheit: d.einheitBezeichnung,
      wirksam_ab: d.wirksamDatum,
      kaltmiete_alt: euro(d.aktuelleKaltmiete),
      kaltmiete_neu: euro(d.neueKaltmiete),
      kaltmiete_differenz: euro(d.neueKaltmiete - d.aktuelleKaltmiete),
      betriebskosten_alt: euro(d.aktuelleBetriebskosten),
      betriebskosten_neu: euro(d.neueBetriebskosten),
      betriebskosten_differenz: euro(d.neueBetriebskosten - d.aktuelleBetriebskosten),
      gesamtmiete_alt: euro(gesamtAlt),
      gesamtmiete_neu: euro(gesamtNeu),
      gesamtmiete_differenz: euro(gesamtNeu - gesamtAlt),
      erhoehung_prozent: erhoehungProzent(d),
      begruendungsmittel: BEGRUENDUNGS_BEZEICHNUNG[d.begruendungsart],
    },
    bedingungen: {
      mietspiegel: d.begruendungsart === 'mietspiegel',
      mietdatenbank: d.begruendungsart === 'mietdatenbank',
      gutachten: d.begruendungsart === 'gutachten',
      vergleichswohnungen: d.begruendungsart === 'vergleichswohnungen',
      betriebskosten_geaendert: Math.abs(d.neueBetriebskosten - d.aktuelleBetriebskosten) >= 0.005,
      objekt_adresse: !!adresse,
    },
  };
}

export function mieterhoehungProbeKontexte(): VorlagenKontext[] {
  const basis: MieterhoehungKontextDaten = {
    anrede: 'Frau', mieterName: 'Erika Mustermann', mieterNachname: 'Mustermann', immobilieName: 'Haus Musterweg',
    immobilieAdresse: 'Musterweg 12, 30159 Hannover', einheitBezeichnung: 'WE 03', aktuelleKaltmiete: 500, aktuelleBetriebskosten: 120,
    neueKaltmiete: 560, neueBetriebskosten: 120, datum: '19.12.2026', wirksamDatum: '01.03.2027', begruendungsart: 'mietspiegel',
    begruendungText: 'Mietspiegel',
  };
  const aus: VorlagenKontext[] = [];
  for (const begruendungsart of ['mietspiegel', 'mietdatenbank', 'gutachten', 'vergleichswohnungen'] as const)
    for (const immobilieAdresse of [basis.immobilieAdresse, ''])
      for (const neueBetriebskosten of [120, 140]) aus.push(mieterhoehungKontext({ ...basis, begruendungsart, immobilieAdresse, neueBetriebskosten }));
  return aus;
}
