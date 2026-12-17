import { describe, expect, it } from 'vitest';

import {
  anschriftZeilen,
  ermittleEmpfaengeranschrift,
  geltendeAnschrift,
  gueltigAbVorschlag,
  istKalendertag,
  istLandCode,
  kuenftigeAnschrift,
  landName,
  neueAnschriftBekannt,
  normalisiereAnschrift,
  pruefeAnschrift,
  quelleText,
  type Korrespondenzanschrift,
} from './korrespondenzanschrift';

// Korrespondenzanschrift ausgezogener Mieter (17.12.2026): Formatierung im In- und Ausland, Prüfung, und welche
// Anschrift ein Schreiben trägt.

const MIETSACHE = ['Musterstraße 1', '31319 Sehnde'];
const MIETER = [{ id: 'm1', name: 'Erika Beispiel' }, { id: 'm2', name: 'Max Beispiel' }];
const k = (x: Partial<Korrespondenzanschrift>): Korrespondenzanschrift => ({
  mieter_id: 'm1', gueltig_ab: '2026-11-01', strasse: 'Neue Straße 5', plz: '30159', ort: 'Hannover', land: 'DE', ...x,
});

describe('Formatierung', () => {
  it('Inland: Straße, PLZ Ort, ohne Länderzeile', () => {
    expect(anschriftZeilen({ strasse: 'Neue Straße 5', plz: '30159', ort: 'Hannover', land: 'DE' })).toEqual(['Neue Straße 5', '30159 Hannover']);
    expect(anschriftZeilen({ zusatz: 'c/o Müller', strasse: 'Weg 1', plz: '29221', ort: 'Celle', land: 'DE' })).toEqual(['c/o Müller', 'Weg 1', '29221 Celle']);
  });

  it('Österreich: PLZ Ort und das Land in Großbuchstaben', () => {
    expect(anschriftZeilen({ strasse: 'Ringstraße 1', plz: '1010', ort: 'Wien', land: 'AT' })).toEqual(['Ringstraße 1', '1010 Wien', 'ÖSTERREICH']);
  });

  it('USA: Ort, Staat und ZIP in einer Zeile', () => {
    expect(anschriftZeilen({ strasse: '350 Fifth Avenue', plz: '10118', ort: 'New York', region: 'NY', land: 'US' }))
      .toEqual(['350 Fifth Avenue', 'NEW YORK NY 10118', 'VEREINIGTE STAATEN']);
  });

  it('Vereinigtes Königreich: Ort und Postcode in eigenen Zeilen, Postcode groß', () => {
    expect(anschriftZeilen({ strasse: '10 Downing Street', plz: 'sw1a 2aa', ort: 'London', land: 'GB' }))
      .toEqual(['10 Downing Street', 'LONDON', 'SW1A 2AA', 'VEREINIGTES KÖNIGREICH']);
  });

  it('normalisiert Leerraum, Zeilenumbrüche und den Ländercode', () => {
    const a = normalisiereAnschrift({ strasse: '  Weg\n 1 ', plz: ' 29221 ', ort: 'Celle ', land: 'de', zusatz: '  ' });
    expect(a).toMatchObject({ strasse: 'Weg 1', plz: '29221', ort: 'Celle', land: 'DE', zusatz: null });
  });

  it('Ländercodes und deutsche Namen', () => {
    expect(istLandCode('PL')).toBe(true);
    expect(istLandCode('XK')).toBe(true);
    expect(istLandCode('XX')).toBe(false);
    expect(landName('CH')).toBe('Schweiz');
  });
});

describe('Prüfung', () => {
  it('vollständige Anschriften sind in Ordnung', () => {
    expect(pruefeAnschrift({ strasse: 'Weg 1', plz: '29221', ort: 'Celle', land: 'DE' })).toEqual([]);
    expect(pruefeAnschrift({ strasse: 'Ulica Długa 7', plz: '80-831', ort: 'Gdańsk', land: 'PL' })).toEqual([]);
    expect(pruefeAnschrift({ strasse: 'Main St 1', plz: '10001', ort: 'New York', region: 'NY', land: 'US' })).toEqual([]);
  });

  it('meldet fehlende Teile und falsche Postleitzahlen auf Deutsch', () => {
    expect(pruefeAnschrift({ strasse: '', plz: '29221', ort: '', land: 'DE' }).join(' ')).toMatch(/Straße.*fehlen.*Ort fehlt/);
    expect(pruefeAnschrift({ strasse: 'Weg 1', plz: '2922', ort: 'Celle', land: 'DE' }).join(' ')).toMatch(/passt nicht zu Deutschland/);
    expect(pruefeAnschrift({ strasse: 'Weg 1', plz: '', ort: 'Celle', land: 'DE' }).join(' ')).toMatch(/Postleitzahl fehlt/);
    expect(pruefeAnschrift({ strasse: 'Main St 1', plz: '10001', ort: 'NYC', land: 'US' }).join(' ')).toMatch(/Bundesstaat/);
    expect(pruefeAnschrift({ strasse: 'Weg 1', plz: '1', ort: 'X', land: 'ZZ' }).join(' ')).toMatch(/Land aus der Liste/);
  });
});

describe('geltende und künftige Anschrift', () => {
  const liste = [k({ id: 'a', gueltig_ab: '2026-11-01' }), k({ id: 'b', gueltig_ab: '2027-02-01' }), k({ id: 'c', mieter_id: 'm2', gueltig_ab: '2026-01-01' })];
  it('gilt die jüngste mit gueltig_ab ≤ Stichtag, je Mieter', () => {
    expect(geltendeAnschrift(liste, 'm1', '2026-10-31')).toBeNull();
    expect(geltendeAnschrift(liste, 'm1', '2026-11-01')?.id).toBe('a');
    expect(geltendeAnschrift(liste, 'm1', '2027-03-01')?.id).toBe('b');
    expect(kuenftigeAnschrift(liste, 'm1', '2026-12-17')?.id).toBe('b');
    expect(kuenftigeAnschrift(liste, 'm1', '2027-02-01')).toBeNull();
  });
});

describe('ermittleEmpfaengeranschrift', () => {
  const basis = { mieter: MIETER.slice(0, 1), anschriften: [] as Korrespondenzanschrift[], mietsache: MIETSACHE, vertragsende: null, stichtag: '2026-12-17' };

  it('laufender Vertrag ohne Korrespondenzanschrift: die Mietsache, ohne Hinweis', () => {
    const r = ermittleEmpfaengeranschrift(basis);
    expect(r).toMatchObject({ zeilen: MIETSACHE, quelle: 'mietsache', ausgezogen: false, fehlt: false, hinweise: [] });
  });

  it('am letzten Vertragstag ist der Mieter noch nicht ausgezogen', () => {
    expect(ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-12-17' }).fehlt).toBe(false);
  });

  it('ausgezogen ohne neue Anschrift: Mietsache als letzte bekannte, deutlich markiert', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-10-31' });
    expect(r).toMatchObject({ zeilen: MIETSACHE, quelle: 'mietsache', ausgezogen: true, fehlt: true });
    expect(r.hinweise[0]).toMatch(/endete am 31\.10\.2026.*nicht hinterlegt/);
    expect(quelleText(r)).toMatch(/Neue Anschrift fehlt/);
  });

  it('ausgezogen mit Korrespondenzanschrift: diese, mit Datum der Gültigkeit', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-10-31', anschriften: [k({ id: 'a' })] });
    expect(r).toMatchObject({ zeilen: ['Neue Straße 5', '30159 Hannover'], quelle: 'korrespondenz', fehlt: false, gueltigAb: '2026-11-01' });
    expect(r.jeMieter[0].anschriftId).toBe('a');
    expect(quelleText(r)).toBe('Korrespondenzanschrift (gilt ab 01.11.2026)');
  });

  it('ein Schreiben vor dem Gültigkeitstag geht noch an die Mietsache — mit Hinweis auf die künftige', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2027-01-31', anschriften: [k({ gueltig_ab: '2027-02-01' })] });
    expect(r.zeilen).toEqual(MIETSACHE);
    expect(r.hinweise.join(' ')).toMatch(/Ab 01\.02\.2027 gilt für Erika Beispiel eine neue Anschrift: Neue Straße 5, 30159 Hannover/);
  });

  it('Altbestand: der Freitext „Neue Anschrift“ am Vertrag, bis eine Korrespondenzanschrift hinterlegt ist', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-10-31', altAnschrift: 'Alter Weg 2\n30159 Hannover' });
    expect(r).toMatchObject({ zeilen: ['Alter Weg 2', '30159 Hannover'], quelle: 'altbestand', fehlt: false });
    expect(r.hinweise.join(' ')).toMatch(/alten Freitextfeld/);
    const neu = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-10-31', altAnschrift: 'Alter Weg 2\n30159 Hannover', anschriften: [k({})] });
    expect(neu.quelle).toBe('korrespondenz');
  });

  it('Mitmieter: die erste hinterlegte Anschrift ins Feld, abweichende oder fehlende als Hinweis', () => {
    const beide = ermittleEmpfaengeranschrift({
      ...basis,
      mieter: MIETER,
      vertragsende: '2026-10-31',
      anschriften: [k({ mieter_id: 'm2' })],
    });
    expect(beide.zeilen).toEqual(['Neue Straße 5', '30159 Hannover']);
    expect(beide.hinweise).toContain('Für Erika Beispiel ist keine neue Anschrift hinterlegt.');

    const getrennt = ermittleEmpfaengeranschrift({
      ...basis,
      mieter: MIETER,
      vertragsende: '2026-10-31',
      anschriften: [k({}), k({ mieter_id: 'm2', strasse: 'Ringstraße 1', plz: '1010', ort: 'Wien', land: 'AT' })],
    });
    expect(getrennt.zeilen).toEqual(['Neue Straße 5', '30159 Hannover']);
    expect(getrennt.hinweise.join(' ')).toMatch(/Max Beispiel hat eine abweichende Anschrift \(Ringstraße 1, 1010 Wien, ÖSTERREICH\)/);

    const gleich = ermittleEmpfaengeranschrift({ ...basis, mieter: MIETER, vertragsende: '2026-10-31', anschriften: [k({}), k({ mieter_id: 'm2' })] });
    expect(gleich.hinweise).toEqual([]);
  });

  it('ohne jede Anschrift (Objekt ohne Adresse) ein Hinweis statt eines leeren Feldes ohne Erklärung', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, mietsache: [] });
    expect(r.zeilen).toEqual([]);
    expect(r.hinweise.join(' ')).toMatch(/keine Anschrift bekannt/);
  });

  it('Anschriften fremder Mieter zählen nicht', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-10-31', anschriften: [k({ mieter_id: 'fremd' })] });
    expect(r.fehlt).toBe(true);
  });
});

describe('ermittleEmpfaengeranschrift — Review 17.12.2026', () => {
  const basis = { mieter: MIETER.slice(0, 1), anschriften: [] as Korrespondenzanschrift[], mietsache: MIETSACHE, stichtag: '2026-12-17' };

  it('der alte Freitext gilt erst nach dem Auszug — eine Mahnung vor dem Vertragsende geht an die Wohnung', () => {
    const vorher = ermittleEmpfaengeranschrift({ ...basis, vertragsende: '2026-12-31', altAnschrift: 'Alter Weg 2\n30159 Hannover' });
    expect(vorher).toMatchObject({ zeilen: MIETSACHE, quelle: 'mietsache', fehlt: false });
  });

  it('eine Anschrift zum Auszug aus einem anderen Vertrag, älter als dieser Vertrag, ist überholt', () => {
    // 2024 aus Wohnung A ausgezogen (neue Anschrift), 2025 Wohnung B gemietet: Post für B geht an B
    const alteWohnung = k({ mietvertrag_id: 'v-alt', anlass: 'auszug', gueltig_ab: '2024-07-01' });
    const neu = { ...basis, vertragId: 'v-neu', vertragStart: '2025-03-01', anschriften: [alteWohnung] };
    expect(ermittleEmpfaengeranschrift({ ...neu, vertragsende: null })).toMatchObject({ zeilen: MIETSACHE, quelle: 'mietsache' });
    // Auch nach dem Auszug aus B: die alte Anschrift ist nicht „die neue“ — fehlt wird gemeldet
    expect(ermittleEmpfaengeranschrift({ ...neu, vertragsende: '2026-11-30' })).toMatchObject({ quelle: 'mietsache', fehlt: true });
    // Ohne Vertragsbezug (z. B. über Claude ohne mietvertrag_id) gilt sie für alle Verträge des Mieters
    expect(ermittleEmpfaengeranschrift({ ...neu, vertragsende: null, anschriften: [k({ mietvertrag_id: null, gueltig_ab: '2024-07-01' })] }).quelle)
      .toBe('korrespondenz');
  });

  it('Wohnung gekündigt, Garage läuft weiter: die neue Anschrift gilt auch für die Garage', () => {
    const r = ermittleEmpfaengeranschrift({
      ...basis,
      vertragId: 'v-garage',
      vertragStart: '2021-01-01',
      vertragsende: null,
      anschriften: [k({ mietvertrag_id: 'v-wohnung', anlass: 'auszug', gueltig_ab: '2026-11-01' })],
    });
    expect(r).toMatchObject({ zeilen: ['Neue Straße 5', '30159 Hannover'], quelle: 'korrespondenz' });
  });

  it('eine Anschrift zu diesem Vertrag gilt schon vor dem Vertragsende (Übergabe vor dem Monatsende)', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, vertragId: 'v1', vertragsende: '2026-12-31', anschriften: [k({ mietvertrag_id: 'v1', gueltig_ab: '2026-12-15' })] });
    expect(r.zeilen).toEqual(['Neue Straße 5', '30159 Hannover']);
  });

  it('zieht bei laufendem Vertrag ein Mitmieter aus, geht die Post weiter an die Wohnung', () => {
    const r = ermittleEmpfaengeranschrift({ ...basis, mieter: MIETER, vertragsende: null, anschriften: [k({})] });
    expect(r.zeilen).toEqual(MIETSACHE);
    expect(r.hinweise.join(' ')).toMatch(/Erika Beispiel hat eine abweichende Anschrift \(Neue Straße 5, 30159 Hannover\)/);
  });
});

describe('neueAnschriftBekannt (Kündigungsbestätigung)', () => {
  it('nur eine Anschrift nach Mietbeginn oder der alte Freitext zählt', () => {
    const e = { mieterIds: ['m1'], vertragStart: '2020-01-01' };
    expect(neueAnschriftBekannt({ ...e, anschriften: [] })).toBe(false);
    expect(neueAnschriftBekannt({ ...e, anschriften: [k({ gueltig_ab: '2019-06-01' })] })).toBe(false);
    expect(neueAnschriftBekannt({ ...e, anschriften: [k({})] })).toBe(true);
    expect(neueAnschriftBekannt({ ...e, anschriften: [k({ mieter_id: 'm9' })] })).toBe(false);
    expect(neueAnschriftBekannt({ ...e, anschriften: [], altAnschrift: 'Weg 1, 29221 Celle' })).toBe(true);
  });
});

describe('Hilfen der Eingabe', () => {
  it('„gilt ab“: Tag nach dem Vertragsende, wenn es noch bevorsteht, sonst heute', () => {
    const heute = new Date(2026, 11, 17, 12);
    expect(gueltigAbVorschlag('2026-12-31', heute)).toBe('2027-01-01');
    expect(gueltigAbVorschlag('2026-12-17', heute)).toBe('2026-12-18');
    expect(gueltigAbVorschlag('2026-10-31', heute)).toBe('2026-12-17');
    expect(gueltigAbVorschlag(null, heute)).toBe('2026-12-17');
  });

  it('istKalendertag lehnt unmögliche Tage ab', () => {
    expect(istKalendertag('2026-02-28')).toBe(true);
    expect(istKalendertag('2026-02-30')).toBe(false);
    expect(istKalendertag('17.12.2026')).toBe(false);
  });
});
