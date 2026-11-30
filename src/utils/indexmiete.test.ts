import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  berechneIndexmiete,
  fruehesteIndexanpassung,
  fruehesterZugang,
  indexBasisVorschlag,
  indexBegruendungText,
  indexWirksamAb,
  istKalendertag,
  monatText,
  plusMonate,
  prozentText,
  pruefeIndexanpassung,
  vpiImMonat,
  vpiReiheAusMarktdaten,
} from './indexmiete';
import { leseVpiReihe, vpiQuelle } from '../../supabase/functions/_shared/vpiReihe';

describe('berechneIndexmiete', () => {
  it('rechnet die Schreiben des Kunden vom 20.04.2026 nach, auf den Cent abgerundet', () => {
    // 575 × 124,5 ÷ 113,2 = 632,398… (geschrieben: 632,00 €)
    expect(berechneIndexmiete(575, 113.2, 124.5)).toMatchObject({ neueKaltmiete: 632.39, veraenderungEuro: 57.39, richtung: 'erhoehung' });
    // 1.400 × 124,5 ÷ 116,6 = 1.494,854… (geschrieben: 1.495,00 € – 15 Cent über dem Index)
    expect(berechneIndexmiete(1400, 116.6, 124.5)?.neueKaltmiete).toBe(1494.85);
  });

  it('nennt die Veränderung des Index in Prozent und Punkten', () => {
    const e = berechneIndexmiete(800, 123.5, 126.2)!;
    expect(e.neueKaltmiete).toBe(817.48); // 817,489… abgerundet
    expect(prozentText(e.veraenderungProzent)).toBe('+2,19 %');
    expect(e.veraenderungPunkte).toBeCloseTo(2.7, 10);
    expect(prozentText(berechneIndexmiete(1400, 116.6, 124.5)!.veraenderungProzent)).toBe('+6,78 %');
  });

  it('bleibt bei glatten Verhältnissen exakt', () => {
    expect(berechneIndexmiete(1000, 100, 110)?.neueKaltmiete).toBe(1100);
    expect(berechneIndexmiete(0.07, 100, 300)?.neueKaltmiete).toBe(0.21);
    expect(berechneIndexmiete(1234.56, 125.6, 125.6)).toMatchObject({ neueKaltmiete: 1234.56, veraenderungEuro: 0, richtung: 'gleich' });
  });

  it('erkennt eine Senkung', () => {
    const e = berechneIndexmiete(500, 125.0, 124.6)!;
    expect(e.richtung).toBe('senkung');
    expect(e.neueKaltmiete).toBe(498.4);
    expect(prozentText(e.veraenderungProzent)).toBe('−0,32 %');
  });

  it('lehnt fehlende oder nicht positive Werte ab', () => {
    expect(berechneIndexmiete(0, 100, 110)).toBeNull();
    expect(berechneIndexmiete(500, 0, 110)).toBeNull();
    expect(berechneIndexmiete(500, 100, Number.NaN)).toBeNull();
  });
});

describe('Fristen nach § 557b BGB', () => {
  it('gilt ab Beginn des übernächsten Monats nach Zugang', () => {
    expect(indexWirksamAb('2026-04-20')).toBe('2026-06-01');
    // Die Septemberschreiben nannten den 01.10.2026
    expect(indexWirksamAb('2026-09-21')).toBe('2026-11-01');
    expect(indexWirksamAb('2026-11-30')).toBe('2027-01-01');
    expect(indexWirksamAb('2026-12-01')).toBe('2027-02-01');
  });

  it('wartet ein Jahr seit der letzten Änderung, bis zum nächsten Monatsersten', () => {
    expect(fruehesteIndexanpassung('2022-12-01', null)).toBe('2023-12-01');
    expect(fruehesteIndexanpassung('2023-04-01', '2026-05-12')).toBe('2027-06-01');
    expect(fruehesteIndexanpassung('2026-11-15')).toBe('2027-12-01');
    expect(fruehesteIndexanpassung('2025-12-31', undefined, '2026-06-01')).toBe('2027-06-01');
    expect(fruehesteIndexanpassung(null, undefined, 'kaputt')).toBeNull();
    expect(fruehesterZugang('2027-06-01')).toBe('2027-04-01');
    expect(fruehesterZugang('2027-01-01')).toBe('2026-11-01');
  });

  it('rechnet Monate über den Jahreswechsel', () => {
    expect(plusMonate('2026-11', 2)).toBe('2027-01');
    expect(plusMonate('2027-01', -2)).toBe('2026-11');
    expect(plusMonate('2026-12', 12)).toBe('2027-12');
    expect(istKalendertag('2024-02-29')).toBe(true);
    expect(istKalendertag('2025-02-29')).toBe(false);
    expect(istKalendertag('2026-02-31')).toBe(false);
    expect(fruehesteIndexanpassung('2025-02-30')).toBeNull();
    expect(monatText('2022-12-01')).toBe('Dezember 2022');
  });
});

describe('pruefeIndexanpassung', () => {
  const basis = {
    alteKaltmiete: 575,
    neueKaltmiete: 632.39,
    ergebnis: berechneIndexmiete(575, 113.2, 124.5)!,
    zugangAm: '2026-04-20',
    heute: '2026-04-20',
    mietbeginn: '2022-12-01',
    fruehesteAnpassung: fruehesteIndexanpassung('2022-12-01'),
    vertragsende: null,
    mietanpassungArt: 'keine',
  };

  it('liefert den Wirksamkeitstag', () => {
    expect(pruefeIndexanpassung(basis)).toEqual({ wirksamAb: '2026-06-01' });
    // Abrunden auf volle Euro wie im Schreiben ist erlaubt
    expect(pruefeIndexanpassung({ ...basis, neueKaltmiete: 632 })).toEqual({ wirksamAb: '2026-06-01' });
    expect(pruefeIndexanpassung({ ...basis, mietanpassungArt: 'index' })).toEqual({ wirksamAb: '2026-06-01' });
  });

  it('lässt nicht mehr zu, als der Index trägt', () => {
    expect(pruefeIndexanpassung({ ...basis, neueKaltmiete: 632.4 })).toEqual({ fehler: expect.stringMatching(/Höchstens 632,39 €/) });
    expect(pruefeIndexanpassung({ ...basis, neueKaltmiete: 575 })).toEqual({ fehler: expect.stringMatching(/über der bisherigen/) });
    expect(pruefeIndexanpassung({ ...basis, neueKaltmiete: null })).toEqual({ fehler: expect.stringMatching(/neue Kaltmiete/) });
  });

  it('sperrt Senkung, Staffelmiete, Jahresfrist und Vertragsende', () => {
    expect(pruefeIndexanpassung({ ...basis, ergebnis: berechneIndexmiete(575, 124.5, 113.2)! })).toEqual({ fehler: expect.stringMatching(/gesunken/) });
    expect(pruefeIndexanpassung({ ...basis, mietanpassungArt: 'staffel' })).toEqual({ fehler: expect.stringMatching(/Staffelmiete/) });
    expect(pruefeIndexanpassung({ ...basis, fruehesteAnpassung: '2026-07-01' })).toEqual({
      fehler: expect.stringMatching(/frühestens ab dem 1\. Juli 2026, also bei Zugang ab dem 1\. Mai 2026/),
    });
    expect(pruefeIndexanpassung({ ...basis, vertragsende: '2026-05-31' })).toEqual({ fehler: expect.stringMatching(/endet am 31\. Mai 2026/) });
  });

  it('erfasst rückwirkend höchstens zum 1. des laufenden Monats (Review 30.11.2026)', () => {
    // Septemberschreiben, erst Ende November erfasst: wirksam 01.11. = laufender Monat, geht
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2026-09-21', heute: '2026-11-30' })).toEqual({ wirksamAb: '2026-11-01' });
    // Tippfehler im Jahr: hätte anderthalb Jahre gebuchter Monatsmieten umgeschrieben
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2025-03-01', heute: '2026-11-30', fruehesteAnpassung: '2023-12-01' }))
      .toEqual({ fehler: expect.stringMatching(/schon ab dem 1\. Mai 2025.*höchstens zum 1\. November 2026/) });
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2026-08-31', heute: '2026-11-01' })).toEqual({ fehler: expect.stringMatching(/gälte schon ab dem 1\. Oktober 2026/) });
  });

  it('prüft den Zugang', () => {
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '' })).toEqual({ fehler: expect.stringMatching(/zugeht/) });
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2026-04-31' })).toEqual({ fehler: expect.stringMatching(/zugeht/) });
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2022-11-30' })).toEqual({ fehler: expect.stringMatching(/vor dem Mietbeginn/) });
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2026-05-21' })).toEqual({ wirksamAb: '2026-07-01' });
    expect(pruefeIndexanpassung({ ...basis, zugangAm: '2026-05-22' })).toEqual({ fehler: expect.stringMatching(/31 Tage in der Zukunft/) });
  });
});

describe('indexBasisVorschlag', () => {
  const ohne = { mietbeginn: '2022-12-01', letzteErhoehungAm: null, indexBasisMonat: null, vorgaenge: [] };

  it('nimmt ohne Änderung den Monat des Mietbeginns, mit Vertragsangabe diese', () => {
    expect(indexBasisVorschlag(ohne)).toEqual({ monat: '2022-12', quelle: 'mietbeginn' });
    expect(indexBasisVorschlag({ ...ohne, letzteErhoehungAm: '2022-12-01' })).toEqual({ monat: '2022-12', quelle: 'mietbeginn' });
    expect(indexBasisVorschlag({ ...ohne, indexBasisMonat: '2022-10-01' })).toEqual({ monat: '2022-10', quelle: 'vertrag' });
  });

  it('nimmt den neuen Stand der letzten Indexanpassung', () => {
    const vorgaenge = [
      { begruendungsart: 'index', status: 'wirksam', wirksam_ab: '2024-06-01', index_neu_monat: '2024-03-01' },
      { begruendungsart: 'index', status: 'wirksam', wirksam_ab: '2026-06-01', index_neu_monat: '2026-03-01' },
      { begruendungsart: 'index', status: 'zurueckgezogen', wirksam_ab: '2027-06-01', index_neu_monat: '2027-03-01' },
    ];
    expect(indexBasisVorschlag({ ...ohne, letzteErhoehungAm: '2026-06-01', vorgaenge })).toEqual({ monat: '2026-03', quelle: 'vorgang', seit: '2026-06-01' });
  });

  it('nimmt eine zugestimmte, noch nicht wirksame Anpassung nicht als Basis: Am Vertrag steht noch die alte Miete', () => {
    const vorgaenge = [{ begruendungsart: 'index', status: 'zugestimmt', wirksam_ab: '2027-01-01', index_neu_monat: '2026-09-01' }];
    expect(indexBasisVorschlag({ ...ohne, vorgaenge })).toEqual({ monat: '2022-12', quelle: 'mietbeginn' });
  });

  it('weiß den Stand nicht, wenn die Miete anders oder später geändert wurde', () => {
    expect(indexBasisVorschlag({ ...ohne, letzteErhoehungAm: '2026-05-12' })).toEqual({ monat: null, quelle: 'unbekannt', seit: '2026-05-12' });
    expect(indexBasisVorschlag({ ...ohne, indexBasisMonat: '2022-10-01', letzteErhoehungAm: '2026-05-12' }).quelle).toBe('unbekannt');
    expect(indexBasisVorschlag({
      ...ohne,
      letzteErhoehungAm: '2026-06-01',
      vorgaenge: [{ begruendungsart: 'vereinbarung', status: 'wirksam', wirksam_ab: '2026-06-01' }],
    })).toEqual({ monat: null, quelle: 'unbekannt', seit: '2026-06-01' });
    expect(indexBasisVorschlag({
      ...ohne,
      letzteErhoehungAm: '2026-09-23',
      vorgaenge: [{ begruendungsart: 'index', status: 'wirksam', wirksam_ab: '2025-06-01', index_neu_monat: '2025-03-01' }],
    })).toEqual({ monat: null, quelle: 'unbekannt', seit: '2026-09-23' });
    expect(indexBasisVorschlag({ ...ohne, mietbeginn: null })).toEqual({ monat: null, quelle: 'unbekannt' });
  });
});

describe('VPI-Reihe', () => {
  const csv = '\uFEFFVerbraucherpreisindex, Gesamtindex\r\n' +
    'Datum;Originalwert, 2020=100;Originalwert, Veränderung gegenüber Vorjahresmonat in %;Trend\r\n' +
    '01/12/1999;74,9;.;74,8\r\n' +
    '01/01/2000;75,1;1,4;75,0\r\n' +
    '01/12/2022;113,2;8,1;112,9\r\n' +
    '01/03/2026;124,5;2,1;124,3\r\n' +
    '01/04/2026;...;.;.\r\n' +
    '15/05/2026;125,0;2,0;124,9\r\n' +
    '01/13/2026;125,0;2,0;124,9\r\n' +
    '01/09/2026;126,6;3,3;126,0\r\n';

  it('liest jeden Monat ab 2000 mit Basisjahr aus der Destatis-Datei', () => {
    const reihe = leseVpiReihe(csv);
    expect(reihe.basisjahr).toBe(2020);
    expect(reihe.werte).toEqual([
      { monat: '2000-01', wert: 75.1 },
      { monat: '2022-12', wert: 113.2 },
      { monat: '2026-03', wert: 124.5 },
      { monat: '2026-09', wert: 126.6 },
    ]);
    expect(vpiQuelle(reihe.basisjahr)).toBe('Destatis Open Data (VPI Gesamtindex, 2020=100)');
    expect(leseVpiReihe(csv.replace('2020=100', '2025=100')).basisjahr).toBe(2025);
    expect(leseVpiReihe('kaputt')).toEqual({ basisjahr: null, werte: [] });
    // Ein Wert außerhalb des Plausiblen heißt: anderes Format (etwa Tausenderpunkt), nicht speichern
    expect(leseVpiReihe(csv.replace('01/03/2026;124,5', '01/03/2026;1245,0').replace('01/12/2022;113,2', '01/12/2022;7,5')).werte.map((w) => w.monat))
      .toEqual(['2000-01', '2026-09']);
  });

  it('nimmt aus marktdaten nur Monatserste und das Basisjahr der jüngsten Quelle', () => {
    const reihe = vpiReiheAusMarktdaten([
      { stichtag: '2026-03-01', wert: '124.5000', quelle: 'Destatis Open Data (VPI Gesamtindex, 2020=100)' },
      { stichtag: '2026-04-15', wert: 123.1, quelle: 'Manuelle Korrektur' },
      { stichtag: '2026-04-01', wert: 125.2, quelle: 'Destatis Open Data (VPI Gesamtindex, 2020=100)' },
      { stichtag: '2026-10-01', wert: 127.0, quelle: 'Manuelle Korrektur' },
      { stichtag: '2026-05-01', wert: null, quelle: null },
    ]);
    expect(reihe).toEqual({
      basisjahr: 2020,
      werte: [
        { monat: '2026-03', wert: 124.5 },
        { monat: '2026-04', wert: 125.2 },
        { monat: '2026-10', wert: 127 },
      ],
    });
    expect(vpiImMonat(reihe.werte, '2026-04-01')).toBe(125.2);
    expect(vpiImMonat(reihe.werte, '2026-05')).toBeNull();
    expect(vpiReiheAusMarktdaten([]).basisjahr).toBe(2020);
  });

  it('schreibt die Begründung des Vorgangs', () => {
    expect(indexBegruendungText({ monat: '2022-12', wert: 113.2 }, { monat: '2026-03', wert: 124.5 }, 2020))
      .toBe('Indexanpassung nach § 557b BGB: VPI (2020 = 100) März 2026 124,5 gegenüber Dezember 2022 113,2 (+9,98 %)');
  });
});

describe('fetch-marktdaten speichert die ganze Reihe', () => {
  const quelle = readFileSync('supabase/functions/fetch-marktdaten/index.ts', 'utf-8');

  it('liest über den geteilten Parser und schreibt je Monat eine Zeile', () => {
    expect(quelle).toContain("from '../_shared/vpiReihe.ts'");
    expect(quelle).toContain('leseVpiReihe(await vpiRes.text())');
    expect(quelle).toMatch(/reihe\.werte\.map\(\(\{ monat, wert \}\) => \(\{[\s\S]*?stichtag: `\$\{monat\}-01`/);
    expect(quelle).toContain("{ onConflict: 'typ,stichtag' }");
    // Ohne Basisjahr in der Kopfzeile wird nichts geschrieben
    expect(quelle).toMatch(/if \(letzter && reihe\.basisjahr === null\) \{\s*results\.errors\.push/);
  });
});
