/**
 * Erfundener Vertrag für die Vorschau eines Vertragsgerüsts (Verwaltung → Mietvertragsvorlage, 06.12.2026). Der
 * Vermieter ist die eigene Firma, Mieter, Wohnung und Konten sind ausgedacht (Konten: öffentliche Test-IBANs). Die
 * Varianten schalten die Teile des Gerüsts, die nur unter einer Bedingung erscheinen.
 */
import { FIRMA } from '../../../supabase/functions/_shared/firma.ts';
import type { MietvertragDaten } from './typen';

export type BeispielVariante = 'standard' | 'befristet_staffel' | 'index_lastschrift' | 'pauschale_buergschaft';

export const BEISPIEL_VARIANTEN: { wert: BeispielVariante; text: string }[] = [
  { wert: 'standard', text: 'Unbefristet, Vorauszahlung, Barkaution' },
  { wert: 'befristet_staffel', text: 'Befristet mit Staffelmiete, zwei Mieter' },
  { wert: 'index_lastschrift', text: 'Indexmiete, Lastschrift, Garage, Etagenheizung' },
  { wert: 'pauschale_buergschaft', text: 'Pauschale, Bürgschaft, unrenoviert, Zusatzvereinbarung' },
];

function grundvertrag(): MietvertragDaten {
  const [strasse, hausnummer] = [FIRMA.strasse.replace(/\s+\S+$/, ''), FIRMA.strasse.split(' ').pop() ?? ''];
  const [plz, ...ort] = FIRMA.plzOrt.split(' ');
  return {
    vertragsart: 'wohnraum',
    vermieter: {
      firmenname: FIRMA.name,
      rechtsform: 'GmbH',
      strasse,
      hausnummer,
      plz,
      ort: ort.join(' '),
      vertretenDurch: FIRMA.geschaeftsfuehrer.split(',').map((n) => n.trim()),
      vertretungArt: 'gesamt',
      registergericht: FIRMA.register.gericht,
      handelsregister: FIRMA.register.nummer,
      steuernummer: FIRMA.steuernummer,
      ustId: null,
      telefon: FIRMA.telefon,
      fax: null,
      email: FIRMA.email,
      mietIban: 'DE02120300000000202051',
      mietBic: 'BYLADEM1001',
      kautionIban: 'DE02500105170137075030',
      kautionBic: 'INGDDEFFXXX',
      stammdatenGeprueft: true,
    },
    mieter: [
      {
        anrede: 'Frau',
        vorname: 'Erika',
        nachname: 'Musterfrau',
        istUnternehmen: false,
        firmenname: null,
        vertretenDurch: null,
        strasse: 'Beispielweg',
        hausnummer: '1',
        plz: '30159',
        ort: 'Hannover',
        geburtsdatum: null,
        telefon: null,
        email: null,
      },
    ],
    objekt: {
      strasse: 'Musterstraße',
      hausnummer: '5',
      plz: '31319',
      ort: 'Sehnde',
      ortsteil: null,
      istAngespannt: false,
      heizungsart: 'zentral',
      warmwasser: 'zentral',
      gesamtwohnflaecheQm: null,
      heizkostenSchluessel: '70/30',
      energieausweisTyp: null,
      energieKennwert: null,
      energietraeger: null,
      energieausweisGueltigBis: null,
      energieeffizienzklasse: null,
    },
    einheit: {
      bezeichnung: 'WE 4',
      lage: '1. Obergeschoss links',
      wohnflaecheQm: 68,
      anzahlZimmer: 3,
      raumaufstellung: '3 Zimmer, 1 Küche, 1 Badezimmer, 1 Flur',
      nebenraeume: 'Kellerraum Nr. 4',
      einbaukueche: false,
    },
    nebenobjekte: [],
    mietbeginn: '2027-01-01',
    vertragsende: null,
    befristungsgrund: null,
    befristungsgrundText: null,
    kuendigungsverzichtBis: null,
    uebergabeDatum: null,
    kaltmiete: 520,
    betriebskostenModus: 'vorauszahlung',
    betriebskostenVorauszahlung: 140,
    heizkostenVorauszahlung: 75,
    betriebskostenPositionen: [
      { nummer: '2.1', bezeichnung: 'Grundsteuer', umgelegt: true, schluessel: 'qm', betrag: 18 },
      { nummer: '2.2', bezeichnung: 'Wasserversorgung', umgelegt: true, schluessel: 'verbrauch', betrag: 32 },
      { nummer: '2.3', bezeichnung: 'Entwässerung', umgelegt: true, schluessel: 'verbrauch', betrag: 24 },
      { nummer: '2.8', bezeichnung: 'Müllbeseitigung', umgelegt: true, schluessel: 'personen', betrag: 21 },
      { nummer: '2.13', bezeichnung: 'Sach- und Haftpflichtversicherung', umgelegt: true, schluessel: 'qm', betrag: 45 },
    ],
    abrechnungszeitraum: 'das Kalenderjahr',
    kautionBetrag: 1560,
    kautionArt: 'barkaution',
    kautionRaten: 3,
    faelligkeitWerktag: 3,
    lastschrift: false,
    lastschriftKontoinhaber: null,
    lastschriftIban: null,
    lastschriftBic: null,
    sepaMandatsreferenz: null,
    mietanpassungArt: 'keine',
    staffelplan: null,
    indexBasisWert: null,
    indexBasisMonat: null,
    anzahlPersonen: 2,
    schluessel: [
      { art: 'Wohnungsschlüssel', anzahl: 2 },
      { art: 'Briefkastenschlüssel', anzahl: 2 },
    ],
    schliessanlageArt: 'zentral',
    mitbenutzungEinrichtungen: 'Waschkeller, Trockenraum, Fahrradkeller',
    uebergabezustand: 'renoviert',
    schoenheitsreparaturen: true,
    kleinreparaturEinzelgrenze: 100,
    kleinreparaturJahresgrenzeProzent: 8,
    vormieteNetto: null,
    vormieteBis: null,
    mietpreisbremseAuskunftAm: null,
    besichtigtAm: '2026-11-20',
    zusatzvereinbarungen: null,
    vertragsdatum: '2026-12-01',
    unterschriftOrt: 'Sehnde',
    // Die Vorschau zeigt das Gerüst, nicht die Anlagen (sie sind nicht Teil des Gerüsts)
    anlagen: {
      hausordnung: false,
      betrkvKatalog: false,
      widerrufsbelehrung: false,
      datenschutzhinweis: false,
      mietspiegelEinwilligung: false,
    },
  };
}

export function beispielVertragsdaten(variante: BeispielVariante = 'standard'): MietvertragDaten {
  const d = grundvertrag();
  switch (variante) {
    case 'standard':
      return d;
    case 'befristet_staffel':
      return {
        ...d,
        mieter: [...d.mieter, { ...d.mieter[0], anrede: 'Herr', vorname: 'Max', nachname: 'Mustermann' }],
        vertragsende: '2029-12-31',
        befristungsgrund: 'eigenbedarf',
        befristungsgrundText: 'Die Wohnung wird danach von einem Angehörigen der Geschäftsführung bezogen.',
        mietanpassungArt: 'staffel',
        staffelplan: [
          { gueltigAb: '2028-01-01', kaltmiete: 540 },
          { gueltigAb: '2029-01-01', kaltmiete: 560 },
        ],
        kuendigungsverzichtBis: null,
      };
    case 'index_lastschrift':
      return {
        ...d,
        objekt: { ...d.objekt, heizungsart: 'etage', warmwasser: 'dezentral' },
        heizkostenVorauszahlung: null,
        einheit: { ...d.einheit, einbaukueche: true },
        nebenobjekte: [{ bezeichnung: 'Garage 3', lage: 'Hof', teilmiete: 45 }],
        mietanpassungArt: 'index',
        indexBasisWert: 121.4,
        indexBasisMonat: '2026-10-01',
        lastschrift: true,
        lastschriftKontoinhaber: 'Erika Musterfrau',
        lastschriftIban: 'DE02370502990000684712',
        lastschriftBic: 'COKSDE33XXX',
        sepaMandatsreferenz: 'BEISPIEL-1',
        kuendigungsverzichtBis: '2028-12-31',
        schliessanlageArt: 'einzel',
      };
    case 'pauschale_buergschaft':
      return {
        ...d,
        betriebskostenModus: 'pauschale',
        betriebskostenVorauszahlung: 140,
        kautionArt: 'buergschaft',
        uebergabezustand: 'unrenoviert',
        schoenheitsreparaturen: false,
        mitbenutzungEinrichtungen: null,
        anzahlPersonen: 1,
        zusatzvereinbarungen: 'Der Mieter darf im Garten ein Hochbeet anlegen.\nDer Vermieter streicht das Treppenhaus bis 30.06.2027.',
      };
  }
}
