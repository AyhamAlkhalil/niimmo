import { fett, ohneAuszeichnung } from './vertragsLayout';
import { describe, expect, it } from 'vitest';
import { betragInWorten, istIbanGueltig, formatIban } from '../pdf/briefLayout';
import { pruefeVertragsdaten, hatBlocker } from './pflichtpruefung';
import { wohnraumParagraphen } from './wohnraumKlauseln';
import { widerrufsrechtBesteht } from './anlagen';
import type { MietvertragDaten } from './typen';
import { STARTGERUEST } from '../../../supabase/functions/_shared/mietvertragStartgeruest.ts';

function basisVertrag(ueberschreibungen: Partial<MietvertragDaten> = {}): MietvertragDaten {
  return {
    vertragsart: 'wohnraum',
    vermieter: {
      firmenname: 'NiImmo Wohnungsbaugesellschaft mbH',
      rechtsform: 'GmbH',
      strasse: 'Egestorffstraße',
      hausnummer: '11',
      plz: '31319',
      ort: 'Sehnde',
      vertretenDurch: ['Ayhan Yeyrek', 'Dennis Mikyas'],
      vertretungArt: 'gesamt',
      registergericht: 'Amtsgericht Hildesheim',
      handelsregister: 'HRB 208111',
      steuernummer: '16/204/50884',
      ustId: null,
      telefon: '05138 - 600 72 72',
      fax: null,
      email: 'mikyas@niimmo.de',
      mietIban: 'DE76255914133155410541',
      mietBic: 'GENODEF1BCK',
      kautionIban: 'DE89255914133155410501',
      kautionBic: 'GENODEF1BCK',
      stammdatenGeprueft: true,
    },
    mieter: [
      {
        anrede: 'Herr',
        vorname: 'Max',
        nachname: 'Mustermann',
        istUnternehmen: false,
        firmenname: null,
        vertretenDurch: null,
        strasse: 'Alte Straße',
        hausnummer: '3',
        plz: '30159',
        ort: 'Hannover',
        geburtsdatum: '1990-06-11',
        telefon: null,
        email: null,
      },
    ],
    objekt: {
      strasse: 'Levester Straße',
      hausnummer: '6',
      plz: '30989',
      ort: 'Gehrden',
      ortsteil: null,
      istAngespannt: false,
      heizungsart: 'zentral',
      warmwasser: 'zentral',
      gesamtwohnflaecheQm: null,
      heizkostenSchluessel: '70/30',
      energieausweisTyp: 'verbrauch',
      energieKennwert: 120,
      energietraeger: 'Erdgas',
      energieausweisGueltigBis: '2030-01-01',
      energieeffizienzklasse: 'D',
    },
    einheit: {
      bezeichnung: 'WE 12',
      lage: 'Haus rechts, Dachgeschoss rechts',
      wohnflaecheQm: 63,
      anzahlZimmer: 3.5,
      raumaufstellung: '3,5 Zimmer, 1 Küche, 1 Badezimmer, 1 Gäste-WC',
      nebenraeume: 'Kellerraum',
      einbaukueche: false,
    },
    nebenobjekte: [],
    mietbeginn: '2026-09-01',
    vertragsende: null,
    befristungsgrund: null,
    befristungsgrundText: null,
    kuendigungsverzichtBis: null,
    uebergabeDatum: '2026-08-30',
    kaltmiete: 429,
    betriebskostenModus: 'vorauszahlung',
    betriebskostenVorauszahlung: 90,
    heizkostenVorauszahlung: null,
    betriebskostenPositionen: [
      { nummer: '2.1', bezeichnung: 'Grundsteuer', umgelegt: true, schluessel: 'qm', betrag: null },
      { nummer: '2.2', bezeichnung: 'Wasserversorgung', umgelegt: true, schluessel: 'verbrauch', betrag: null },
    ],
    abrechnungszeitraum: 'das Kalenderjahr',
    kautionBetrag: 1287,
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
    schluessel: [{ art: 'Wohnungsschlüssel', anzahl: 2 }],
    schliessanlageArt: 'einzel',
    mitbenutzungEinrichtungen: 'Waschkeller, Trockenraum, Fahrradkeller',
    uebergabezustand: 'renoviert',
    schoenheitsreparaturen: true,
    kleinreparaturEinzelgrenze: 100,
    kleinreparaturJahresgrenzeProzent: 8,
    vormieteNetto: null,
    vormieteBis: null,
    mietpreisbremseAuskunftAm: null,
    besichtigtAm: '2026-07-15',
    zusatzvereinbarungen: null,
    vertragsdatum: '2026-08-20',
    unterschriftOrt: 'Sehnde',
    anlagen: {
      hausordnung: true,
      betrkvKatalog: true,
      widerrufsbelehrung: true,
      datenschutzhinweis: true,
      mietspiegelEinwilligung: false,
    },
    ...ueberschreibungen,
  };
}

describe('IBAN-Prüfung', () => {
  it('erkennt die ungültige Miet-IBAN aus der Word-Vorlage', () => {
    // In der Bestandsvorlage steht DE89…410500 als Mietkonto. Die Prüfziffer
    // stammt von der Kautions-IBAN — Überweisungen dorthin schlagen fehl.
    expect(istIbanGueltig('DE89255914133155410500')).toBe(false);
  });

  it('akzeptiert die gültige Kautions-IBAN', () => {
    expect(istIbanGueltig('DE89255914133155410501')).toBe(true);
  });

  it('ignoriert Leerzeichen', () => {
    expect(istIbanGueltig('DE89 2559 1413 3155 4105 01')).toBe(true);
  });

  it('weist Unsinn ab', () => {
    expect(istIbanGueltig('')).toBe(false);
    expect(istIbanGueltig('DE00')).toBe(false);
    expect(istIbanGueltig(null)).toBe(false);
  });

  it('formatiert in Vierergruppen', () => {
    expect(formatIban('DE89255914133155410501')).toBe('DE89 2559 1413 3155 4105 01');
  });
});

describe('Betrag in Worten', () => {
  it('schreibt die Miete aus dem Referenzvertrag korrekt aus', () => {
    expect(betragInWorten(429)).toBe('vierhundertneunundzwanzig Euro');
  });

  it('behandelt Cent', () => {
    expect(betragInWorten(1287.5)).toBe(
      'eintausendzweihundertsiebenundachtzig Euro fünfzig Cent'
    );
  });

  it('behandelt runde Tausender', () => {
    expect(betragInWorten(1000)).toBe('eintausend Euro');
  });
});

describe('Pflichtprüfung', () => {
  it('lässt einen vollständigen Vertrag durch', () => {
    const befunde = pruefeVertragsdaten(basisVertrag());
    expect(hatBlocker(befunde)).toBe(false);
  });

  it('blockiert, wenn die Personenzahl bei Personenschlüssel fehlt', () => {
    const d = basisVertrag({
      anzahlPersonen: 0,
      betriebskostenPositionen: [
        { nummer: '2.8', bezeichnung: 'Müllbeseitigung', umgelegt: true, schluessel: 'personen', betrag: null },
      ],
    });
    const befunde = pruefeVertragsdaten(d);
    expect(hatBlocker(befunde)).toBe(true);
    expect(befunde.some(f => f.feld === 'anzahlPersonen')).toBe(true);
  });

  it('blockiert eine Kaution über drei Nettokaltmieten', () => {
    const befunde = pruefeVertragsdaten(basisVertrag({ kautionBetrag: 1400 }));
    expect(befunde.some(f => f.feld === 'kautionBetrag' && f.schwere === 'blocker')).toBe(true);
  });

  it('erlaubt exakt drei Nettokaltmieten', () => {
    const befunde = pruefeVertragsdaten(basisVertrag({ kautionBetrag: 429 * 3 }));
    expect(befunde.some(f => f.feld === 'kautionBetrag')).toBe(false);
  });

  it('blockiert Schönheitsreparaturen bei unrenovierter Übergabe', () => {
    const d = basisVertrag({ uebergabezustand: 'unrenoviert', schoenheitsreparaturen: true });
    const befunde = pruefeVertragsdaten(d);
    expect(befunde.some(f => f.feld === 'schoenheitsreparaturen' && f.schwere === 'blocker')).toBe(true);
  });

  it('blockiert eine Befristung ohne Grund', () => {
    const befunde = pruefeVertragsdaten(basisVertrag({ vertragsende: '2027-08-31' }));
    expect(befunde.some(f => f.feld === 'befristungsgrund' && f.schwere === 'blocker')).toBe(true);
  });

  it('blockiert eine ungültige Vermieter-IBAN', () => {
    const d = basisVertrag();
    d.vermieter.mietIban = 'DE89255914133155410500';
    const befunde = pruefeVertragsdaten(d);
    expect(befunde.some(f => f.feld === 'vermieter.mietIban' && f.schwere === 'blocker')).toBe(true);
  });

  it('verlangt in angespannten Märkten die Auskunft nach § 556g BGB', () => {
    const d = basisVertrag();
    d.objekt.istAngespannt = true;
    d.objekt.ort = 'Seelze';
    const befunde = pruefeVertragsdaten(d);
    expect(befunde.some(f => f.feld === 'mietpreisbremseAuskunftAm' && f.schwere === 'blocker')).toBe(true);
  });

  it('blockiert Staffelstufen mit weniger als zwölf Monaten Abstand', () => {
    const d = basisVertrag({
      mietanpassungArt: 'staffel',
      staffelplan: [
        { gueltigAb: '2027-01-01', kaltmiete: 450 },
        { gueltigAb: '2027-06-01', kaltmiete: 470 },
      ],
    });
    const befunde = pruefeVertragsdaten(d);
    expect(befunde.some(f => f.feld === 'staffelplan' && f.schwere === 'blocker')).toBe(true);
  });

  it('akzeptiert Staffelstufen im Jahresabstand', () => {
    const d = basisVertrag({
      mietanpassungArt: 'staffel',
      staffelplan: [
        { gueltigAb: '2027-09-01', kaltmiete: 450 },
        { gueltigAb: '2028-09-01', kaltmiete: 470 },
      ],
    });
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'staffelplan')).toBe(false);
  });

  it('zählt den Staffelabstand in vollen Monaten, nicht in Kalendermonaten', () => {
    // 27.10.2026: Beginn 15.11. und Stufe 01.11. des Folgejahres galten als 12 Monate (§ 557a Abs. 2 BGB)
    const knapp = basisVertrag({ mietbeginn: '2026-11-15', mietanpassungArt: 'staffel', staffelplan: [{ gueltigAb: '2027-11-01', kaltmiete: 450 }] });
    expect(pruefeVertragsdaten(knapp).some(f => f.feld === 'staffelplan' && f.schwere === 'blocker')).toBe(true);
    const genau = basisVertrag({ mietbeginn: '2026-11-15', mietanpassungArt: 'staffel', staffelplan: [{ gueltigAb: '2027-11-15', kaltmiete: 450 }] });
    expect(pruefeVertragsdaten(genau).some(f => f.feld === 'staffelplan')).toBe(false);
  });

  it('sperrt einen nicht erfassten Übergabezustand und erzeugt keinen „renoviert übergeben“-Vertrag', () => {
    // 27.10.2026: datenAusDb belegte fehlenden Zustand mit 'renoviert' vor
    const d = basisVertrag({ uebergabezustand: null as unknown as MietvertragDaten['uebergabezustand'] });
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'uebergabezustand' && f.schwere === 'blocker')).toBe(true);
  });

  it('warnt bei ungeprüften Vermieterstammdaten, blockiert aber nicht', () => {
    const d = basisVertrag();
    d.vermieter.stammdatenGeprueft = false;
    const befunde = pruefeVertragsdaten(d);
    const treffer = befunde.find(f => f.feld === 'vermieter.stammdatenGeprueft');
    expect(treffer?.schwere).toBe('warnung');
  });
});

describe('Klauseltexte', () => {
  it('enthält keinen Ausschluss der Minderung', () => {
    const text = alleAbsaetze(basisVertrag());
    expect(text).toMatch(/Recht zur Mietminderung nach § 536 BGB, bleiben unberührt/);
    expect(text).not.toMatch(/keine Minderungsrechte/i);
  });

  it('übernimmt § 14 aus der Vorlage, aber ohne Quotenabgeltung (04.11.2026)', () => {
    const text = alleAbsaetze(basisVertrag());
    expect(text).toMatch(/Der Mieter führt auf eigene Kosten die Schönheitsreparaturen fachgerecht durch/);
    expect(text).toMatch(/im Allgemeinen und nach Notwendigkeit/);
    expect(text).toMatch(/alle 5 Jahre: Küchen, Bäder, Duschen und Toiletten/);
    expect(text).not.toMatch(/Kostenbeteiligungsquote/i);
    expect(text).not.toMatch(/Malerfachgeschäft/i);
    expect(text).not.toMatch(/Kostenvoranschlag/i);
  });

  it('lässt § 14 bei unrenovierter Übergabe zum Vermieter zurückfallen', () => {
    const d = basisVertrag({ uebergabezustand: 'unrenoviert', schoenheitsreparaturen: false });
    const p14 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 14');
    const text = p14!.absaetze.map(a => a.text).join(' ');
    expect(text).toMatch(/verbleiben deshalb beim Vermieter/);
    expect(text).not.toMatch(/Der Mieter führt die Schönheitsreparaturen/);
  });

  it('nennt keine Mahnkostenpauschale in Euro', () => {
    const text = alleAbsaetze(basisVertrag());
    expect(text).toMatch(/tatsächlich angefallenen Porto- und Materialkosten/);
    expect(text).not.toMatch(/11,00 €/);
    expect(text).not.toMatch(/Buchungspauschale/i);
  });

  it('nennt bei angespanntem Markt die Kappungsgrenze von 15 Prozent', () => {
    const d = basisVertrag();
    d.objekt.istAngespannt = true;
    d.objekt.ort = 'Seelze';
    const p5 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 5');
    expect(p5!.absaetze.map(a => a.text).join(' ')).toMatch(/höchstens 15 %/);
  });

  it('nennt sonst 20 Prozent', () => {
    const p5 = wohnraumParagraphen(basisVertrag(), STARTGERUEST).find(p => p.nummer === '§ 5');
    expect(p5!.absaetze.map(a => a.text).join(' ')).toMatch(/höchstens 20 %/);
  });

  it('erwähnt die Wohnungsgeberbestätigung', () => {
    expect(alleAbsaetze(basisVertrag())).toMatch(/Wohnungsgeberbestätigung nach § 19 Abs. 3/);
  });

  it('regelt die Gesamtschuld nur bei mehreren Mietern, behält § 23 aber immer', () => {
    // § 23 darf nicht entfallen — sonst spränge die Zählung von § 22 auf § 24
    // und der Vertrag sähe aus, als fehle eine Seite. Bei einem einzelnen
    // Mieter bleibt der Eintritt nach §§ 563, 563a BGB stehen.
    const einer = wohnraumParagraphen(basisVertrag(), STARTGERUEST).find(p => p.nummer === '§ 23');
    expect(einer).toBeDefined();
    const textEiner = einer!.absaetze.map(a => a.text).join(' ');
    expect(textEiner).not.toContain('Gesamtschuldner');
    expect(textEiner).toContain('563');

    const d = basisVertrag();
    d.mieter = [d.mieter[0], { ...d.mieter[0], vorname: 'Erika' }];
    const mehrere = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 23');
    expect(mehrere!.absaetze.map(a => a.text).join(' ')).toContain('Gesamtschuldner');
  });

  it('gibt bei Indexmiete den Basisindex 2020 aus, nicht 2000', () => {
    const d = basisVertrag({
      mietanpassungArt: 'index',
      indexBasisWert: 119.4,
      indexBasisMonat: '2026-08-01',
    });
    const p5 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 5');
    const text = p5!.absaetze.map(a => a.text).join(' ');
    expect(text).toMatch(/Basis 2020=100/);
    expect(text).not.toMatch(/2000\s*=\s*100/);
    expect(text).not.toMatch(/Industrie und Handelskammer|Sachverständiger/i);
    // Der Platzhalter meint einen Monat — „des Monats 01.08.2026" las sich wie ein Stichtag (20.10.2026)
    expect(text).toContain('Stand bei Vertragsabschluss: August 2026, 119,4 Punkte.');
  });

  it('bietet bei Etagenheizung keine Heizkostenumlage an', () => {
    const d = basisVertrag();
    d.objekt.heizungsart = 'etage';

    // § 4 schließt die Umlage aus …
    const p4 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 4');
    expect(p4!.absaetze.map(a => a.text).join(' ')).toMatch(
      /Eine Umlage von Heiz- und Warmwasserkosten findet nicht statt/
    );

    // § 24 „besondere Einrichtungen“ ist seit 04.11.2026 entfallen — nirgends ein Schlüssel nach HeizkostenV
    expect(alleAbsaetze(d)).not.toMatch(/Heizkostenverordnung abgerechnet/);
  });

  it('beschreibt dezentrales Warmwasser als Sache des Mieters', () => {
    const d = basisVertrag({ heizkostenVorauszahlung: 50 });
    d.objekt.warmwasser = 'dezentral';

    const text4 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 4')!.absaetze.map(a => a.text).join(' ');
    expect(text4).toMatch(/Versorgung mit Wärme leistet der Mieter/);
    expect(text4).not.toMatch(/Wärme und Warmwasser/);
  });

  it('druckt keine besonderen Einrichtungen mehr und nummeriert lückenlos (04.11.2026)', () => {
    const p = wohnraumParagraphen(basisVertrag(), STARTGERUEST);
    expect(p.map(x => x.titel)).not.toContain('Vereinbarungen über besondere Einrichtungen');
    expect(p.map(x => x.nummer)).toEqual(p.map((_, i) => `§ ${i + 1}`));
    expect(p.find(x => x.nummer === '§ 24')?.titel).toBe('Zustand der Mieträume bei Übergabe');
  });

  it('nennt keine Wohnfläche mehr, auch keine Gesamtwohnfläche (Besprechung 12.11.2026)', () => {
    const d = basisVertrag();
    d.objekt.gesamtwohnflaecheQm = 612.5;
    const p1 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.nummer === '§ 1')!;
    const text = p1.absaetze.map(a => a.text).join(' ');
    expect(text).not.toMatch(/Wohnfläche|m²/);
    expect(alleAbsaetze(d)).not.toMatch(/612,5|Die Wohnfläche beträgt/);
  });
});

describe('Objektangaben', () => {
  it('blockiert ohne Heizungsart, statt eine Zentralheizung anzunehmen', () => {
    const d = basisVertrag();
    d.objekt.heizungsart = null;
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'objekt.heizungsart' && f.schwere === 'blocker')).toBe(true);
  });

  it('verlangt bei Zentralheizung die Art der Warmwasserbereitung', () => {
    const d = basisVertrag();
    d.objekt.warmwasser = null;
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'objekt.warmwasser' && f.schwere === 'blocker')).toBe(true);
  });

  it('verlangt sie bei Etagenheizung nicht', () => {
    const d = basisVertrag();
    d.objekt.heizungsart = 'etage';
    d.objekt.warmwasser = null;
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'objekt.warmwasser')).toBe(false);
  });

  it('blockiert eine Heizkostenvorauszahlung bei Etagenheizung', () => {
    const d = basisVertrag({ heizkostenVorauszahlung: 50 });
    d.objekt.heizungsart = 'etage';
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'heizkostenVorauszahlung' && f.schwere === 'blocker')).toBe(true);
    d.heizkostenVorauszahlung = null;
    expect(pruefeVertragsdaten(d).some(f => f.feld === 'heizkostenVorauszahlung')).toBe(false);
  });

  it('blockiert Heizkosten über der Gesamtvorauszahlung mit eigenem Hinweis', () => {
    const d = basisVertrag({ betriebskostenVorauszahlung: -20, heizkostenVorauszahlung: 60 });
    const befunde = pruefeVertragsdaten(d);
    expect(befunde.some(f => f.feld === 'heizkostenVorauszahlung' && f.schwere === 'blocker')).toBe(true);
    expect(befunde.some(f => f.feld === 'betriebskostenVorauszahlung')).toBe(false);
  });

  it('sperrt das PDF nicht wegen der Wohnfläche — sie steht nicht mehr im Vertrag (12.11.2026)', () => {
    const d = basisVertrag();
    d.einheit.wohnflaecheQm = 0;
    d.objekt.gesamtwohnflaecheQm = null;
    const felder = pruefeVertragsdaten(d).map(f => f.feld);
    expect(felder).not.toContain('einheit.wohnflaecheQm');
    expect(felder).not.toContain('objekt.gesamtwohnflaecheQm');
  });
});

describe('Widerrufsrecht', () => {
  it('entfällt nach einer Besichtigung', () => {
    expect(widerrufsrechtBesteht(basisVertrag())).toBe(false);
  });

  it('besteht ohne Besichtigung', () => {
    expect(widerrufsrechtBesteht(basisVertrag({ besichtigtAm: null }))).toBe(true);
  });
});

function alleAbsaetze(d: MietvertragDaten): string {
  return wohnraumParagraphen(d, STARTGERUEST)
    .flatMap(p => p.absaetze.map(a => a.text))
    .join('\n');
}

describe('Kundenvorgaben zum Vertragstext (04.11.2026)', () => {
  const kostenText = (d: MietvertragDaten) =>
    JSON.stringify(wohnraumParagraphen(d, STARTGERUEST).flatMap(p => p.absaetze).find(a => a.kosten)?.kosten);

  it('nennt die längeren Kündigungsfristen des Vermieters nicht mehr', () => {
    expect(alleAbsaetze(basisVertrag())).not.toMatch(/nach fünf Jahren seit Überlassung/);
    expect(alleAbsaetze(basisVertrag())).toMatch(/Für den Mieter beträgt die Kündigungsfrist drei Monate\./);
  });

  it('nennt den Maßstab nur, wenn eine umgelegte Position nach Verbrauch verteilt wird (10.11.2026)', () => {
    const satz = 'Nach Verbrauch verteilte Kosten werden im Verhältnis des durch Messeinrichtungen erfassten Verbrauchs';
    expect(alleAbsaetze(basisVertrag())).toContain(satz);
    expect(kostenText(basisVertrag())).toContain('"verteilung":"Verbrauch"');
    const ohne = basisVertrag();
    ohne.betriebskostenPositionen = ohne.betriebskostenPositionen.map(p => ({ ...p, schluessel: 'qm' }));
    expect(alleAbsaetze(ohne)).not.toContain(satz);
    const nichtUmgelegt = basisVertrag();
    nichtUmgelegt.betriebskostenPositionen = nichtUmgelegt.betriebskostenPositionen.map(p =>
      p.schluessel === 'verbrauch' ? { ...p, umgelegt: false } : p
    );
    expect(alleAbsaetze(nichtUmgelegt)).not.toContain(satz);
  });

  it('führt in § 4 keine Sammelzeilen der Verteilerschlüssel mehr', () => {
    const text = alleAbsaetze(basisVertrag());
    expect(text).not.toMatch(/— Verteilung nach/);
    expect(kostenText(basisVertrag())).toContain('Verteilung');
  });

  it('druckt in § 5 nur die gewählte Klausel, ohne Betriebskostensatz', () => {
    const index = wohnraumParagraphen(basisVertrag({ mietanpassungArt: 'index', indexBasisWert: 121.7, indexBasisMonat: '2026-09-01' }), STARTGERUEST)
      .find(p => p.titel === 'Änderung der Miete')!;
    const text = index.absaetze.map(a => a.text).join(' ');
    expect(text).toMatch(/Wertsicherungsklausel gemäß § 557 b BGB/);
    expect(text).toMatch(/Basis 2020=100/);
    expect(text).toContain('Stand bei Vertragsabschluss: September 2026, 121,7 Punkte.');
    expect(text).not.toMatch(/§ 560/);
    expect(text).not.toMatch(/ortsüblichen Vergleichsmiete nach §§ 558/);

    const ortsueblich = wohnraumParagraphen(basisVertrag({ mietanpassungArt: 'keine' }), STARTGERUEST).find(p => p.titel === 'Änderung der Miete')!;
    const text2 = ortsueblich.absaetze.map(a => a.text).join(' ');
    expect(text2).toMatch(/ortsüblichen Vergleichsmiete/);
    expect(text2).not.toMatch(/§ 560/);
  });

  it('nennt bei der Kaution das Konto mit Kreditinstitut statt Teilzahlung und Anlage', () => {
    const d = basisVertrag({ kautionArt: 'barkaution', kautionBetrag: 1500 });
    d.vermieter = { ...d.vermieter, kautionIban: 'DE08255914133155410504', kautionBic: 'GENODEF1BCK' };
    const p7 = wohnraumParagraphen(d, STARTGERUEST).find(p => p.titel === 'Mietkaution')!;
    const roh = p7.absaetze.map(a => a.text).join('\n');
    const text = ohneAuszeichnung(roh);
    expect(text).toContain(
      'Die Barkaution ist auf ein gesondertes Konto zu überweisen. Kautionskonto: NiImmo Wohnungsbaugesellschaft mbH, IBAN DE08 2559 1413 3155 4105 04, BIC GENODEF1BCK, Volksbank in Schaumburg und Nienburg eG.'
    );
    // Die IBAN steht fett (Besprechung 12.11.2026)
    expect(roh).toContain(fett('IBAN DE08 2559 1413 3155 4105 04'));
    expect(text).not.toMatch(/Teilzahlung/);
    expect(text).not.toMatch(/getrennt von seinem Vermögen/);
    expect(p7.absaetze.map(a => a.nummer)).toEqual(['1.', '2.', '3.', '4.']);
  });

  it('nennt die Zahlung an das Mietkonto aus den Stammdaten mit Kreditinstitut', () => {
    const roh = alleAbsaetze(basisVertrag());
    expect(ohneAuszeichnung(roh)).toMatch(/Die Zahlung erfolgt an: NiImmo Wohnungsbaugesellschaft mbH, IBAN DE76 2559 1413 3155 4105 41, BIC GENODEF1BCK, Volksbank in Schaumburg und Nienburg eG\./);
    expect(roh).toContain(fett('IBAN DE76 2559 1413 3155 4105 41'));
  });

  it('rechnet in § 15 keinen Betrag mehr aus', () => {
    const p15 = wohnraumParagraphen(basisVertrag(), STARTGERUEST).find(p => p.titel === 'Kleinreparaturen')!;
    const text = p15.absaetze.map(a => a.text).join(' ');
    expect(text).toMatch(/% der Jahresnettokaltmiete nach § 4 Ziff\. 1 begrenzt\./);
    expect(text).not.toMatch(/derzeit|€ begrenzt/);
  });
});
