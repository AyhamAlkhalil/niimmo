import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { jsPDF } from 'jspdf';

import {
  aendereVorlage,
  alsLesetext,
  beispielKontext,
  benutzteBausteine,
  feldwerte,
  fuelleText,
  pruefeVorlage,
  pruefeVorSpeichern,
  rendereVorlage,
  schluesselAusName,
  vergleicheVorlagen,
  VorlagenFehler,
  type Schreibvorlage,
} from '../../supabase/functions/_shared/schreibvorlage.ts';
import { abrechnungsKontext, BKA_KATALOG, BKA_STARTVORLAGE, type AbrechnungsKontextDaten } from '../../supabase/functions/_shared/bkaVorlage.ts';
import { EIGEN_KATALOG, eigenerKontext, eigenesSchreiben, eigenesSchreibenSetzen, type EigenesSchreibenDaten } from '../../supabase/functions/_shared/eigenesSchreiben.ts';
import { abrechnungsSchreiben, nachBetrkvNummer, type NebenkostenAbrechnungPdfData } from '../../supabase/functions/_shared/nebenkostenAbrechnungSchreiben.ts';

// Schreibvorlagen (16.12.2026): Text der Betriebskostenabrechnung und eigene Schreiben als versionierte Vorlage.

const UNTERZEICHNER = { email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster', unterschrift: 'Maria Muster', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' };

const ABRECHNUNG: AbrechnungsKontextDaten = {
  abrechnungsjahr: 2025,
  abrechnungsDatum: '16.12.2026',
  objektName: 'Objekt Test',
  immobilieAdresse: 'Musterweg 1, 30159 Hannover',
  einheitBezeichnung: 'Einheit 1',
  einheitentyp: 'Wohnung',
  mieterName: 'Anna Beispiel',
  abrechnungszeitraumVon: '01.01.2025',
  abrechnungszeitraumBis: '31.12.2025',
  nutzungVon: '01.01.2025',
  nutzungBis: '31.12.2025',
  kostenAnteilGesamt: 1500,
  vorauszahlungenGesamt: 1200,
  monatlicheVorauszahlung: 100,
  anzahlMonate: 12,
  saldo: 300,
};

/** Eine eigene Vorlage wie die Vermieterbescheinigung des Kunden (16.12.2026) */
const BESCHEINIGUNG: Schreibvorlage = {
  format: 1,
  art: 'eigen',
  name: 'Vermieterbescheinigung',
  betreff: 'Vermieterbescheinigung – {{objekt_adresse}}',
  anrede: 'Sehr geehrte Damen und Herren,',
  abschnitte: [
    { id: 'kern', text: 'hiermit bestätigen wir, dass {{mieter_namen}} seit dem {{mietbeginn}} {{mietobjekt}} {{objekt_adresse}} gemietet {{#mehrere_mieter}}haben{{/mehrere_mieter}}{{^mehrere_mieter}}hat{{/mehrere_mieter}}.' },
    { id: 'miete', titel: 'Monatliche Miete', aufzaehlung: true, text: 'Kaltmiete: {{kaltmiete}}\nBetriebskosten: {{betriebskosten}}\nGesamt: {{gesamtmiete}}' },
    { id: 'zweck', text: 'Die Bescheinigung wird zur Vorlage bei {{stelle}} ausgestellt.' },
    { id: 'rueckstand', text: '{{#rueckstandsfrei}}Mietrückstände bestehen nicht.{{/rueckstandsfrei}}' },
  ],
  felder: [
    { name: 'stelle', beschreibung: 'Stelle, die die Bescheinigung verlangt', pflicht: true, beispiel: 'dem Jobcenter Hannover' },
    { name: 'rueckstandsfrei', beschreibung: 'Bestätigung, dass keine Rückstände bestehen', beispiel: 'ja' },
  ],
  kategorie: 'Mieterunterlagen',
};

const VERTRAG: EigenesSchreibenDaten['vertrag'] = {
  mieterNamen: ['Anna Beispiel'],
  objektName: 'Objekt Test',
  objektAdresse: 'Musterweg 1, 30159 Hannover',
  einheit: 'Wohnung, 1. OG links, 3 Zimmer, 74 m²',
  einheitentyp: 'Wohnung',
  etage: '1. OG links',
  qm: 74,
  zimmer: 3,
  mietbeginn: '2024-10-01',
  vertragsende: null,
  laufend: true,
  kaltmiete: 650,
  betriebskosten: 180,
};

const BRIEF: EigenesSchreibenDaten = {
  briefdatum: '16.12.2026',
  empfaenger: { anschrift: 'Frau', name: 'Anna Beispiel', zeilen: ['Musterweg 1', '30159 Hannover'], gruss: 'Sehr geehrte Frau Beispiel,' },
  vertrag: VERTRAG,
  felder: { stelle: 'dem Jobcenter Hannover', rueckstandsfrei: 'ja' },
};

describe('Startvorlage der Betriebskostenabrechnung', () => {
  it('besteht Prüfung und Probeläufe', () => {
    expect(pruefeVorlage(BKA_STARTVORLAGE, BKA_KATALOG).fehler).toEqual([]);
    expect(() => pruefeVorSpeichern(BKA_STARTVORLAGE, BKA_KATALOG)).not.toThrow();
  });

  it('steht unverändert als Version 1 in der Migration', () => {
    const sql = readFileSync('supabase/migrations/20261216100000_schreibvorlagen.sql', 'utf8');
    const treffer = sql.match(/\$vorlage\$([\s\S]*?)\$vorlage\$/);
    expect(treffer).not.toBeNull();
    expect(JSON.parse(treffer![1])).toEqual(BKA_STARTVORLAGE);
  });

  it('Wohnraum mit Nachzahlung: Frist ab Briefdatum, Verweis auf § 2 BetrKV', () => {
    const s = rendereVorlage(BKA_STARTVORLAGE, abrechnungsKontext(ABRECHNUNG), BKA_KATALOG);
    expect(s.betreff).toBe('Betriebskostenabrechnung 2025 – Musterweg 1, 30159 Hannover, Einheit 1');
    const text = alsLesetext(s);
    expect(text).toContain('für die Wohnung Musterweg 1, 30159 Hannover, Einheit 1');
    expect(text).toContain('Bitte überweisen Sie die Nachzahlung von 300,00 € bis spätestens 15. Januar 2027');
    expect(text).not.toContain('Ihre Nutzung');
    expect(s.texte.fussnote_einzelabrechnung).toContain('§ 2 Betriebskostenverordnung');
    expect(s.anlagen).toEqual(['Gesamtaufstellung der Betriebskosten 2025', 'Einzelabrechnung 2025']);
  });

  it('Gewerbe ohne Verweis auf § 556 BGB und die BetrKV (Befund 16.12.2026)', () => {
    const s = rendereVorlage(BKA_STARTVORLAGE, abrechnungsKontext({ ...ABRECHNUNG, einheitentyp: 'Gewerbe' }), BKA_KATALOG);
    const alles = JSON.stringify(s);
    expect(alles).not.toContain('556');
    expect(alles).not.toContain('Betriebskostenverordnung');
    expect(s.texte.fussnote_einzelabrechnung).toContain('Vereinbarungen des Mietvertrags');
    expect(alsLesetext(s)).toContain('für die Gewerbeeinheit');
  });

  it('Teilforderung, entfallene Forderung, Guthaben, ausgeglichen, unterjährig und Zusatztext', () => {
    const text = (d: Partial<AbrechnungsKontextDaten>) => alsLesetext(rendereVorlage(BKA_STARTVORLAGE, abrechnungsKontext({ ...ABRECHNUNG, ...d }), BKA_KATALOG));
    expect(text({ nachzahlungGefordert: 120, nachzahlungHinweis: 'Abrechnungsfrist versäumt' }))
      .toContain('Wir fordern davon nur 120,00 € (Abrechnungsfrist versäumt) und bitten um Ausgleich');
    const nichts = text({ nachzahlungGefordert: 0 });
    expect(nichts).toContain('Diese machen wir nicht geltend.');
    expect(nichts).not.toContain('bitten um Ausgleich');
    expect(text({ saldo: -84.2 })).toContain('Das Guthaben von 84,20 € überweisen wir Ihnen umgehend.');
    expect(text({ saldo: 0 })).toContain('es ergibt sich kein Saldo');
    expect(text({ nutzungVon: '01.07.2025' })).toContain('Ihre Nutzung 01.07.2025 bis 31.12.2025');
    expect(text({ zusatztext: 'Grundlage ist die WEG-Jahresabrechnung 2025.' })).toContain('Grundlage ist die WEG-Jahresabrechnung 2025.');
  });

  it('die Kostenübersicht ist nach BetrKV-Nummer geordnet', () => {
    const zeilen = nachBetrkvNummer([{ betrkvNummer: '2.10' }, { betrkvNummer: '2.2' }, { betrkvNummer: '2.17' }, { betrkvNummer: '2.1' }, {}]);
    expect(zeilen.map((z) => z.betrkvNummer)).toEqual(['2.1', '2.2', '2.10', '2.17', undefined]);
  });

  it('abrechnungsSchreiben füllt aus den PDF-Daten', () => {
    const daten = {
      ...ABRECHNUNG, empfaengerName: 'Anna Beispiel', empfaengerAdresse: ['Musterweg 1', '30159 Hannover'], gesamtFlaeche: 100, anzahlWohneinheiten: 2,
      gesamtPersonentage: null, immobilieKosten: [], immobilieGesamtkosten: 2500, qm: 60, anzahlPersonen: 2, personentageEinheit: null, kostenDetails: [],
    } as NebenkostenAbrechnungPdfData;
    expect(abrechnungsSchreiben(daten, BKA_STARTVORLAGE).betreff).toContain('Einheit 1');
  });
});

describe('Prüfung', () => {
  it('meldet unbekannte Platzhalter, Bedingungen, Blöcke und Felder mit Stelle', () => {
    const v = {
      ...BKA_STARTVORLAGE,
      abschnitte: [
        { id: 'a', text: '{{gibtsnicht}}' },
        { id: 'b', block: 'tabelle_x' },
        { id: 'c', text: 'x', wenn: 'unbekannt' },
        { id: 'a', text: 'doppelt' },
      ],
      felder: [{ name: 'x', beschreibung: 'y' }],
    };
    const fehler = pruefeVorlage(v, BKA_KATALOG).fehler.join(' ');
    expect(fehler).toContain('gibtsnicht');
    expect(fehler).toContain('tabelle_x');
    expect(fehler).toContain('unbekannt');
    expect(fehler).toContain('keine eigenen Felder');
    expect(fehler).toMatch(/„a“/);
  });

  it('art muss zum Katalog passen, Kategorie nur bei eigenen Vorlagen', () => {
    expect(pruefeVorlage({ ...BKA_STARTVORLAGE, art: 'eigen' }, BKA_KATALOG).fehler.join(' ')).toContain('art muss');
    expect(pruefeVorlage({ ...BKA_STARTVORLAGE, kategorie: 'Sonstiges' }, BKA_KATALOG).fehler.join(' ')).toContain('kategorie');
    expect(pruefeVorlage({ ...BESCHEINIGUNG, kategorie: 'Mahnung' }, EIGEN_KATALOG).fehler.join(' ')).toContain('kategorie ist eine von');
  });

  it('ein Platzhalter mit nur_wenn außerhalb seiner Bedingung fällt im Probelauf auf', () => {
    const v = { ...BKA_STARTVORLAGE, abschnitte: [...BKA_STARTVORLAGE.abschnitte, { id: 'g', text: 'Guthaben: {{guthaben}}' }] };
    expect(() => pruefeVorSpeichern(v, BKA_KATALOG)).toThrow(/guthaben/);
    const richtig = { ...BKA_STARTVORLAGE, abschnitte: [...BKA_STARTVORLAGE.abschnitte, { id: 'g', text: '{{#guthaben}}Guthaben: {{guthaben}}{{/guthaben}}' }] };
    expect(() => pruefeVorSpeichern(richtig, BKA_KATALOG)).not.toThrow();
  });

  it('fehlender Wert nennt den Grund', () => {
    expect(() => fuelleText('{{nachzahlung}}', { werte: {}, bedingungen: { nachzahlung: false } }, BKA_KATALOG)).toThrow(/nur bei „nachzahlung“/);
    expect(() => fuelleText('{{nachzahlung}}', { werte: {}, bedingungen: { nachzahlung: true } }, BKA_KATALOG)).toThrow(/nicht eingetragen/);
  });
});

describe('Ändern und Vergleichen', () => {
  it('wendet Aktionen der Reihe nach an und lässt das Original unverändert', () => {
    const vorher = JSON.stringify(BKA_STARTVORLAGE);
    const { vorlage, ersetzungen } = aendereVorlage(BKA_STARTVORLAGE, [
      { aktion: 'setzen', feld: 'anrede', wert: 'Guten Tag,' },
      { aktion: 'abschnitt_einfuegen', nach: 'kosten', abschnitt: { id: 'grundlage', text: 'Grundlage: WEG-Jahresabrechnung {{jahr}}.' } },
      { aktion: 'abschnitt_verschieben', id: 'zusatz', vor: 'kosten' },
      { aktion: 'einstellung_setzen', name: 'alle_kostenarten', wert: true },
      { aktion: 'ersetzen', suche: 'Mietkonto', durch: 'Konto' },
    ]);
    expect(JSON.stringify(BKA_STARTVORLAGE)).toBe(vorher);
    expect(vorlage.anrede).toBe('Guten Tag,');
    expect(vorlage.abschnitte.map((a) => a.id)).toEqual(['einleitung', 'zusatz', 'kosten', 'grundlage', 'zahlung']);
    expect(ersetzungen).toBe(2);
    expect(() => pruefeVorSpeichern(vorlage, BKA_KATALOG)).not.toThrow();
    const u = vergleicheVorlagen(BKA_STARTVORLAGE, vorlage).map((x) => `${x.art}:${x.wo}`);
    expect(u).toEqual(expect.arrayContaining(['geaendert:anrede', 'neu:Abschnitt grundlage', 'geaendert:Reihenfolge', 'geaendert:einstellungen', 'geaendert:Abschnitt zahlung']));
  });

  it('meldet unbekannte Abschnitte und Aktionen', () => {
    expect(() => aendereVorlage(BKA_STARTVORLAGE, [{ aktion: 'abschnitt_entfernen', id: 'nix' }])).toThrow(VorlagenFehler);
    expect(() => aendereVorlage(BKA_STARTVORLAGE, [{ aktion: 'zaubern' } as never])).toThrow(/Unbekannte Aktion/);
    expect(() => aendereVorlage(BKA_STARTVORLAGE, [{ aktion: 'setzen', feld: 'betreff', wert: null }])).toThrow(/kann nicht entfernt/);
  });

  it('benutzte Bausteine und Schlüssel aus dem Namen', () => {
    const b = benutzteBausteine(BKA_STARTVORLAGE);
    expect(b.bloecke).toEqual(['kostenuebersicht']);
    expect(b.platzhalter).toContain('zahlungsfrist');
    expect(b.bedingungen).toContain('gewerbe');
    expect(schluesselAusName('Vermieterbescheinigung')).toBe('vermieterbescheinigung');
    expect(schluesselAusName('Bestätigung über Größe')).toBe('bestaetigung_ueber_groesse');
    expect(schluesselAusName('2. Mahnung')).toBe('vorlage_2_mahnung');
  });
});

describe('Eigene Vorlage (Vermieterbescheinigung)', () => {
  it('besteht die Prüfung und füllt Vertrag und eigene Felder', () => {
    expect(() => pruefeVorSpeichern(BESCHEINIGUNG, EIGEN_KATALOG)).not.toThrow();
    const s = eigenesSchreiben(BESCHEINIGUNG, BRIEF, UNTERZEICHNER);
    const text = alsLesetext(s);
    expect(text).toContain('dass Anna Beispiel seit dem 01.10.2024 die Wohnung Musterweg 1, 30159 Hannover gemietet hat.');
    expect(text).toContain('• Gesamt: 830,00 €');
    expect(text).toContain('zur Vorlage bei dem Jobcenter Hannover');
    expect(text).toContain('Mietrückstände bestehen nicht.');
  });

  it('ein optionales Feld ohne Wert lässt seinen Absatz weg; ein Pflichtfeld ohne Wert sperrt', () => {
    const ohne = alsLesetext(eigenesSchreiben(BESCHEINIGUNG, { ...BRIEF, felder: { stelle: 'der Wohngeldstelle' } }, UNTERZEICHNER));
    expect(ohne).not.toContain('Mietrückstände');
    expect(() => eigenerKontext(BESCHEINIGUNG, { ...BRIEF, felder: {} }, UNTERZEICHNER)).toThrow(/Pflichtfeld „stelle“/);
    expect(feldwerte(BESCHEINIGUNG, { fremd: 'x', stelle: 'y' }).fehlt.join(' ')).toContain('„fremd“');
  });

  it('mehrere Mieter werden mit „und“ verbunden und das Verb passt', () => {
    const zwei = { ...BRIEF, vertrag: { ...VERTRAG!, mieterNamen: ['Anna Beispiel', 'Max Beispiel'] } };
    expect(alsLesetext(eigenesSchreiben(BESCHEINIGUNG, zwei, UNTERZEICHNER))).toContain('dass Anna Beispiel und Max Beispiel seit dem 01.10.2024 die Wohnung Musterweg 1, 30159 Hannover gemietet haben.');
  });

  it('eine Vorlage, die immer einen Vertrag braucht, darf Vertragswerte frei verwenden; ohne Vertrag nicht', () => {
    const ohneVertrag = { ...BESCHEINIGUNG, einstellungen: { vertrag_noetig: false } };
    expect(() => pruefeVorSpeichern(ohneVertrag, EIGEN_KATALOG)).toThrow(/mieter_namen|mietbeginn|objekt_adresse/);
    const frei: Schreibvorlage = {
      ...BESCHEINIGUNG,
      betreff: 'Bescheinigung',
      abschnitte: [{ id: 'a', text: '{{#mit_vertrag}}Mieter: {{mieter_namen}}. {{/mit_vertrag}}Ausgestellt für {{empfaenger_name}}.' }],
      felder: undefined,
      einstellungen: { vertrag_noetig: false },
    };
    expect(() => pruefeVorSpeichern(frei, EIGEN_KATALOG)).not.toThrow();
    const s = eigenesSchreiben(frei, { ...BRIEF, vertrag: null, felder: undefined, empfaenger: { ...BRIEF.empfaenger, name: 'Firma Beispiel GmbH' } }, UNTERZEICHNER);
    expect(alsLesetext(s)).toContain('Ausgestellt für Firma Beispiel GmbH.');
  });

  it('Beispielkontext schaltet eigene Felder ein und aus', () => {
    expect(beispielKontext(BESCHEINIGUNG, EIGEN_KATALOG, { rueckstandsfrei: false }).bedingungen.rueckstandsfrei).toBe(false);
    expect(beispielKontext(BESCHEINIGUNG, EIGEN_KATALOG).werte.stelle).toBe('dem Jobcenter Hannover');
  });

  it('setzt das Schreiben auf den Briefbogen mit Unterzeichner und Anlagen', () => {
    const blob = eigenesSchreibenSetzen(BRIEF, { neuesPdf: () => new jsPDF('p', 'mm', 'a4'), bilder: { logo: null, ihk: null, creditreform: null } }, {
      vorlage: { ...BESCHEINIGUNG, anlagen: ['Kopie des Mietvertrags'] },
      unterzeichner: UNTERZEICHNER,
      weitereAnlagen: ['Mietkontoauszug'],
    });
    expect(blob.size).toBeGreaterThan(1000);
  });
});

describe('Befunde der QA vom 16.12.2026', () => {
  it('Aufzählung streicht nur Zeichen mit Leerzeichen danach; eine leere Liste entfällt', () => {
    const v: Schreibvorlage = { ...BESCHEINIGUNG, abschnitte: [{ id: 'l', aufzaehlung: true, text: '- erster Punkt\n-5 °C Außentemperatur\n• dritter' }, { id: 'leer', aufzaehlung: true, text: '-\n•' }], felder: undefined };
    const s = rendereVorlage(v, eigenerKontext(v, { ...BRIEF, felder: undefined }, UNTERZEICHNER), EIGEN_KATALOG);
    expect(s.teile).toEqual([{ art: 'liste', id: 'l', punkte: ['erster Punkt', '-5 °C Außentemperatur', 'dritter'] }]);
  });

  it('Bedingungsnamen dürfen so lang sein wie Feldnamen', () => {
    const name = `f${'x'.repeat(55)}`;
    const v = { ...BESCHEINIGUNG, felder: [...BESCHEINIGUNG.felder!, { name, beschreibung: 'lang' }], abschnitte: [...BESCHEINIGUNG.abschnitte, { id: 'lang', text: `{{${name}}}`, wenn: name }] };
    expect(pruefeVorlage(v, EIGEN_KATALOG).fehler).toEqual([]);
  });

  it('abschnitt_ersetzen ohne Abschnitt meldet fachlich', () => {
    expect(() => aendereVorlage(BKA_STARTVORLAGE, [{ aktion: 'abschnitt_ersetzen', id: 'zahlung' } as never])).toThrow(VorlagenFehler);
  });

  it('Schlüssel ohne Unterstrich am Ende, Akzente umgeschrieben', () => {
    expect(schluesselAusName('!!!')).toBe('vorlage');
    expect(schluesselAusName('Café Übergabe')).toBe('cafe_uebergabe');
    expect(schluesselAusName(`${'a'.repeat(49)} b`)).toBe('a'.repeat(49));
  });

  it('NaN und Unendlich zählen nicht als Feldwert', () => {
    expect(feldwerte(BESCHEINIGUNG, { stelle: Number.NaN }).fehlt.join(' ')).toContain('Pflichtfeld „stelle“');
    expect(feldwerte(BESCHEINIGUNG, { stelle: Infinity }).werte.stelle).toBeUndefined();
  });

  it('eine fehlende Miete sperrt, statt „0,00 €“ zu bescheinigen', () => {
    const v: Schreibvorlage = { ...BESCHEINIGUNG, abschnitte: [{ id: 'm', text: 'Kaltmiete {{kaltmiete}}, gesamt {{gesamtmiete}}.' }], felder: undefined };
    const ohne = { ...BRIEF, felder: undefined, vertrag: { ...VERTRAG!, kaltmiete: null } };
    expect(() => eigenesSchreiben(v, ohne, UNTERZEICHNER)).toThrow(/kaltmiete.*nicht eingetragen/);
    expect(alsLesetext(eigenesSchreiben(v, { ...BRIEF, felder: undefined }, UNTERZEICHNER))).toContain('Kaltmiete 650,00 €, gesamt 830,00 €.');
  });

  it('einander ausschließende Bedingungen fallen schon beim Speichern auf', () => {
    const falsch = { ...BKA_STARTVORLAGE, abschnitte: [...BKA_STARTVORLAGE.abschnitte, { id: 'x', text: '{{#guthaben}}Bisher offen: {{nachzahlung}}{{/guthaben}}' }] };
    expect(() => pruefeVorSpeichern(falsch, BKA_KATALOG)).toThrow(/\{\{nachzahlung\}\} hat nur einen Wert/);
    const eine = { ...BKA_STARTVORLAGE, abschnitte: [...BKA_STARTVORLAGE.abschnitte, { id: 'y', text: '{{nachzahlung}}', wenn: { eine: ['nachzahlung', 'guthaben'] } }] };
    expect(() => pruefeVorSpeichern(eine, BKA_KATALOG)).toThrow(/nachzahlung/);
    expect(() => pruefeVorSpeichern(BKA_STARTVORLAGE, BKA_KATALOG)).not.toThrow();
  });
});

describe('Befunde des Reviews vom 16.12.2026', () => {
  it('ein Platzhalter mit nur_wenn muss unter seiner Bedingung stehen (statisch, mit Folgerungen)', () => {
    const flaeche = { ...BESCHEINIGUNG, abschnitte: [...BESCHEINIGUNG.abschnitte, { id: 'f', text: '{{#wohnraum}}Fläche {{wohnflaeche}}{{/wohnraum}}' }] };
    expect(pruefeVorlage(flaeche, EIGEN_KATALOG).fehler.join(' ')).toContain('{{wohnflaeche}} hat nur einen Wert, wenn „wohnflaeche“ gilt');
    const richtig = { ...BESCHEINIGUNG, abschnitte: [...BESCHEINIGUNG.abschnitte, { id: 'f', text: 'Fläche {{wohnflaeche}}', wenn: { alle: ['wohnraum', 'wohnflaeche'] } }] };
    expect(pruefeVorlage(richtig, EIGEN_KATALOG).fehler).toEqual([]);
    // nachzahlung_voll impliziert nachzahlung; die Startvorlage nutzt das
    expect(pruefeVorlage(BKA_STARTVORLAGE, BKA_KATALOG).fehler).toEqual([]);
    const guthaben = { ...BKA_STARTVORLAGE, schlusssatz: '{{#guthaben}}Statt {{nachzahlung}}{{/guthaben}}' };
    expect(pruefeVorlage(guthaben, BKA_KATALOG).fehler.join(' ')).toContain('{{nachzahlung}} hat nur einen Wert');
    // Ohne vertrag_noetig gilt mit_vertrag nicht immer; „etage“ impliziert ihn
    const frei = { ...BESCHEINIGUNG, einstellungen: { vertrag_noetig: false } };
    expect(pruefeVorlage(frei, EIGEN_KATALOG).fehler.join(' ')).toContain('{{mieter_namen}} hat nur einen Wert, wenn „mit_vertrag“');
    const lage = { ...frei, betreff: 'B', abschnitte: [{ id: 'e', text: '{{#etage}}{{objekt_adresse}}, {{etage}}{{/etage}}' }], felder: undefined };
    expect(pruefeVorlage(lage, EIGEN_KATALOG).fehler).toEqual([]);
  });

  it('ein freiwilliges eigenes Feld nur unter seiner eigenen Bedingung', () => {
    const v = { ...BESCHEINIGUNG, abschnitte: [...BESCHEINIGUNG.abschnitte, { id: 'r', text: 'Hinweis: {{rueckstandsfrei}}' }], felder: [...BESCHEINIGUNG.felder!, { name: 'rueckstandsfrei', beschreibung: 'x' }] };
    expect(pruefeVorlage(v, EIGEN_KATALOG).fehler.join(' ')).toContain('{{rueckstandsfrei}}');
  });

  it('fehlt die Kostenübersicht, gibt es einen Hinweis', () => {
    const ohne = { ...BKA_STARTVORLAGE, abschnitte: BKA_STARTVORLAGE.abschnitte.filter((a) => a.id !== 'kosten') };
    expect(pruefeVorlage(ohne, BKA_KATALOG).hinweise.join(' ')).toContain('kostenuebersicht');
    expect(pruefeVorlage(BKA_STARTVORLAGE, BKA_KATALOG).hinweise).toEqual([]);
  });
});
