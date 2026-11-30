import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

/**
 * Abnahmeprüfung 30.11.2026 (3.3): Abbuchungen (Betrag < 0) wurden über Name, Stichwort oder IBAN als „Miete“ grün
 * vorausgewählt — „Reparatur Therme Wohnung Schneider −480 €“ erhöhte den Rückstand des Mieters um 480 €, eine
 * Kautionsrückzahlung mit Zinsen (−1.563,40 € bei 1.500 € Kaution) um 1.563,40 €.
 *
 * Deno-Code läuft hier nicht. Wie processPaymentsIban.test.ts: Die beteiligten Funktionen werden aus dem Quelltext
 * geschnitten, übersetzt und mit einem nachgebauten Supabase-Client ausgeführt.
 */
const quelle = readFileSync('supabase/functions/process-payments/index.ts', 'utf-8');

function ausschnitt(kopf: string): string {
  const start = quelle.indexOf(kopf);
  expect(start, `${kopf} nicht gefunden`).toBeGreaterThanOrEqual(0);
  const ende = quelle.indexOf('\n}\n', start);
  return quelle.slice(start, ende + 3);
}

function konstante(name: string): string {
  const zeile = quelle.split('\n').find((z) => z.startsWith(`const ${name} =`));
  expect(zeile, `${name} nicht gefunden`).toBeDefined();
  return zeile as string;
}

const code = [
  konstante('BG_ZAHLUNG_IBAN'),
  konstante('BETRAG_TOLERANZ'),
  ausschnitt('function normalisiereIban('),
  ausschnitt('function levenshteinDistance('),
  ausschnitt('async function getContractContext('),
  ausschnitt('function checkSonderfallRegeln('),
  ausschnitt('function namensVarianten('),
  ausschnitt('function istKautionsbuchung('),
  ausschnitt('function isPaymentInContractPeriod('),
  ausschnitt('function selectBestContractByDate('),
  ausschnitt('function waehleVertrag('),
  ausschnitt('function isBetriebskostenabrechnung('),
  ausschnitt('function kontenVon('),
  ausschnitt('function vertraegeVerbunden('),
  ausschnitt('function nenntAnderenMieter('),
  ausschnitt('function matchPaymentByRules('),
  ausschnitt('function matchBGPaymentByName('),
  ausschnitt('function abbuchungNurAlsVorschlag('),
].join('\n');

const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fn: any = new Function(
  'console',
  `${js}\nreturn { getContractContext, matchPaymentByRules, matchBGPaymentByName, checkSonderfallRegeln, abbuchungNurAlsVorschlag, istKautionsbuchung };`
)({ log: () => {}, error: () => {} });

function vertrag(id: string, kaltmiete: number, bankkonto: string | null, nachname: string, aenderung: Record<string, unknown> = {}) {
  return {
    id, kaltmiete, betriebskosten: 0, kaution_betrag: null, kaution_ist: null,
    bankkonto_mieter: bankkonto, weitere_bankkonten: null, verwendungszweck: null,
    status: 'aktiv', start_datum: '2025-01-01', ende_datum: null, einheit_id: id,
    einheiten: { id, etage: id, immobilie_id: 'o1', immobilien: { id: 'o1', name: 'Objekt', adresse: 'Weg 1' } },
    mietvertrag_mieter: [{ mieter: { id: `m-${id}`, vorname: 'Petra', nachname } }],
    ...aenderung,
  };
}

/** Nachgebauter Supabase-Client für getContractContext. */
function client(zeilen: unknown[]) {
  const antwort = { data: zeilen, error: null };
  const kette: Record<string, unknown> = {
    then: (ok: (w: unknown) => unknown, nein: (e: unknown) => unknown) => Promise.resolve(antwort).then(ok, nein),
  };
  for (const methode of ['select', 'in', 'order']) kette[methode] = () => kette;
  return { from: () => kette };
}

const KONTO = 'DE00111122223333444455';

/** Wie der Handler: erst der Abgleich, dann die Prüfung für alle Pfade. */
const zuordnen = (zahlung: Record<string, unknown>, vertraege: unknown[]) => {
  const roh = fn.matchPaymentByRules(zahlung, vertraege, []);
  return roh ? fn.abbuchungNurAlsVorschlag(roh) : null;
};

describe('process-payments wählt Abbuchungen nie als Miete vor', () => {
  it('schlägt die Handwerkerrechnung mit Mieternamen nur vor (Namensabgleich)', async () => {
    const vertraege = await fn.getContractContext(client([vertrag('schneider', 650, KONTO, 'Schneider')]));
    const z = { buchungsdatum: '2026-11-20', betrag: -480, iban: 'DE99000000000000000099', verwendungszweck: 'Reparatur Therme Wohnung Schneider', empfaengername: 'Heizung GmbH' };
    // Ohne die Prüfung war das ein grüner Treffer
    expect(fn.matchPaymentByRules(z, vertraege, [])).toMatchObject({ mietvertrag_id: 'schneider', kategorie: 'Miete', selected: true });
    const e = zuordnen(z, vertraege);
    expect(e).toMatchObject({ mietvertrag_id: 'schneider', kategorie: 'Miete', selected: false });
    expect(e.confidence).toBeLessThanOrEqual(50);
    expect(e.zuordnungsgrund).toMatch(/Abbuchung: als Miete nur vorgeschlagen/);
  });

  it('schlägt eine Abbuchung auf das Konto des Mieters nur vor (IBAN-Abgleich)', async () => {
    const vertraege = await fn.getContractContext(client([vertrag('a', 650, KONTO, 'Beispiel')]));
    const e = zuordnen({ buchungsdatum: '2026-11-20', betrag: -120, iban: KONTO, verwendungszweck: 'Erstattung', empfaengername: 'Petra Beispiel' }, vertraege);
    expect(e).toMatchObject({ mietvertrag_id: 'a', kategorie: 'Miete', selected: false });
  });

  it('schlägt eine Abbuchung mit Vertragsstichwort nur vor (Stichwortabgleich)', async () => {
    const vertraege = await fn.getContractContext(client([vertrag('a', 650, null, 'Beispiel', { verwendungszweck: ['whg 12'] })]));
    const e = zuordnen({ buchungsdatum: '2026-11-20', betrag: -75, iban: '', verwendungszweck: 'Rechnung Schluessel WHG 12', empfaengername: 'Schlüsseldienst' }, vertraege);
    expect(e).toMatchObject({ mietvertrag_id: 'a', kategorie: 'Miete', selected: false });
  });

  it('lässt Eingänge, Rücklastschriften, Kaution und Betriebskosten unverändert', () => {
    const basis = { buchungsdatum: '2026-11-01', iban: KONTO, verwendungszweck: 'x', empfaengername: 'y', mietvertrag_id: 'a', zuordnungsgrund: 'IBAN-Match', confidence: 95, selected: true };
    const eingang = { ...basis, betrag: 650, kategorie: 'Miete' };
    expect(fn.abbuchungNurAlsVorschlag(eingang)).toBe(eingang);
    for (const kategorie of ['Rücklastschrift', 'Mietkaution', 'Betriebskostenabrechnung', 'Nichtmiete']) {
      const r = { ...basis, betrag: -650, kategorie };
      expect(fn.abbuchungNurAlsVorschlag(r)).toBe(r);
    }
    // Schon unsicher und niedrig: kein zweiter Hinweis
    const unsicher = { ...basis, betrag: -650, kategorie: 'Miete', selected: false, confidence: 40 };
    expect(fn.abbuchungNurAlsVorschlag(unsicher)).toBe(unsicher);
  });

  it('wird im Handler auf alle Ergebnisse angewandt, vor Statistik und Antwort', () => {
    const handler = quelle.slice(quelle.indexOf('serve(async'));
    const pruefung = handler.indexOf('results[i] = abbuchungNurAlsVorschlag(results[i])');
    expect(pruefung).toBeGreaterThan(0);
    expect(pruefung).toBeLessThan(handler.indexOf('const stats = {'));
    // Nach der Prüfung kommt kein Ergebnis mehr dazu
    expect(handler.slice(pruefung).includes('results.push(')).toBe(false);
  });
});

describe('process-payments erkennt Kautionsrückzahlungen ohne Obergrenze', () => {
  it('bucht die Rückzahlung mit Zinsen als Mietkaution, nicht als Miete', async () => {
    const vertraege = await fn.getContractContext(client([vertrag('a', 650, KONTO, 'Beispiel', { kaution_betrag: 1500, kaution_ist: 1500 })]));
    const e = zuordnen({ buchungsdatum: '2026-11-20', betrag: -1563.4, iban: KONTO, verwendungszweck: 'Rueckzahlung Kaution inkl. Zinsen', empfaengername: 'Petra Beispiel' }, vertraege);
    expect(e).toMatchObject({ mietvertrag_id: 'a', kategorie: 'Mietkaution', selected: true });
  });

  it('hebt die Obergrenze nur für Rückzahlungen mit „Kaution“ im Text auf', () => {
    expect(fn.istKautionsbuchung('rueckzahlung kaution', -1563.4, 1500, 1500)).toBe(true);
    expect(fn.istKautionsbuchung('rueckzahlung mietkaution', -5000, 1500, 0)).toBe(true);
    // Ohne vereinbarte Kaution weiter nichts, ein Eingang weiter mit Obergrenze
    expect(fn.istKautionsbuchung('rueckzahlung kaution', -1563.4, null, null)).toBe(false);
    expect(fn.istKautionsbuchung('kaution', 1563.4, 1500, 0)).toBe(false);
    // „Depot“/„Sicherheitsleistung“ allein: Obergrenze bleibt
    expect(fn.istKautionsbuchung('rueckzahlung depot', -1563.4, 1500, 1500)).toBe(false);
  });
});
