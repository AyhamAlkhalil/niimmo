import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { aufteilungEntfaellt, aufteilungsEintrag } from './zahlungsAufteilung';

/**
 * Abnahmeprüfung 30.11.2026 (3.5, befundliste.md:151): Eine aufgeteilte Zahlung kam beim überlappenden Import ein
 * zweites Mal herein — die Originalbuchung ist gelöscht, die Teilzahlungen haben andere Beträge, und alle
 * Duplikatstufen suchten nach gleichem Betrag. Jetzt steht ihr Fingerabdruck in zahlungen_aufteilungen (die Felder;
 * den Hash bildet process-payments daraus wie für jede Bestandsbuchung).
 *
 * Wie processPaymentsIban.test.ts: Die Funktionen werden aus der Edge Function geschnitten und hier ausgeführt.
 */
const quelle = readFileSync('supabase/functions/process-payments/index.ts', 'utf-8');

function ausschnitt(kopf: string): string {
  const start = quelle.indexOf(kopf);
  expect(start, `${kopf} nicht gefunden`).toBeGreaterThanOrEqual(0);
  const ende = quelle.indexOf('\n}\n', start);
  return quelle.slice(start, ende + 3);
}

const code = [
  ausschnitt('async function computePaymentHash('),
  ausschnitt('function tagVerschieben('),
  ausschnitt('function aufteilungenFehlen('),
  ausschnitt('async function ladeAufteilungen('),
  ausschnitt('async function aufgeteilteTreffer('),
].join('\n');

const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fn: any = new Function(
  'console',
  `${js}\nreturn { computePaymentHash, ladeAufteilungen, aufgeteilteTreffer, aufteilungenFehlen };`
)({ log: () => {}, error: () => {}, warn: () => {} });

const ORIGINAL = {
  buchungsdatum: '2026-10-01',
  betrag: 1150,
  iban: 'DE00111122223333444455',
  verwendungszweck: 'Miete Oktober Whg und Garage',
  empfaengername: 'Anna Beispiel',
};

async function aufteilung(aenderung: Record<string, unknown> = {}) {
  const eintrag = aufteilungsEintrag('1730000000000', ORIGINAL, ['teil-1', 'teil-2']);
  return { id: 'auf-1', ...eintrag, ...aenderung };
}

/** Nachgebauter Client für ladeAufteilungen; merkt sich Filter und Seiten. */
function client(seiten: unknown[][], fehler: { code?: string; message: string } | null = null) {
  const aufrufe: string[] = [];
  let seite = 0;
  const kette: Record<string, unknown> = {};
  for (const methode of ['select', 'gte', 'lte', 'order']) {
    kette[methode] = (...args: unknown[]) => {
      aufrufe.push(`${methode}:${args.filter((a) => typeof a === 'string').join(',')}`);
      return kette;
    };
  }
  kette.range = (von: number, bis: number) => {
    aufrufe.push(`range:${von}-${bis}`);
    return Promise.resolve(fehler ? { data: null, error: fehler } : { data: seiten[seite++] ?? [], error: null });
  };
  return { from: (tabelle: string) => (aufrufe.push(`from:${tabelle}`), kette), aufrufe };
}

describe('Fingerabdruck der aufgeteilten Originalbuchung', () => {
  it('beschreibt eine Aufteilung nur mit Kennung, Buchungstag und Betrag', () => {
    const e = aufteilungsEintrag('1730000000000', { ...ORIGINAL, iban: null }, ['t1']);
    expect(e).toEqual({
      split_gruppe: '1730000000000', buchungsdatum: '2026-10-01', betrag: 1150, iban: '',
      verwendungszweck: ORIGINAL.verwendungszweck, empfaengername: ORIGINAL.empfaengername, teilzahlung_ids: ['t1'],
    });
    // Kein Hash-Feld mehr: process-payments rechnet aus den Feldern (Review 30.11.2026)
    expect(e).not.toHaveProperty('hash');
    expect(aufteilungsEintrag(null, ORIGINAL, [])).toBeNull();
    expect(aufteilungsEintrag('abc', ORIGINAL, [])).toBeNull();
    expect(aufteilungsEintrag('1', { ...ORIGINAL, buchungsdatum: '' }, [])).toBeNull();
    expect(aufteilungsEintrag('1', { ...ORIGINAL, betrag: undefined }, [])).toBeNull();
  });

  it('entfällt beim Aufheben nur, wenn die Summe die Originalbuchung ist (Review 30.11.2026, S2)', () => {
    expect(aufteilungEntfaellt(1150, 1150)).toBe(true);
    expect(aufteilungEntfaellt(1150.004, '1150.00')).toBe(true);
    // Beim Aufteilen sind 2 Cent Rundung zugelassen; eine gelöschte Teilzahlung fehlt ganz
    expect(aufteilungEntfaellt(1150.01, 1150)).toBe(false);
    expect(aufteilungEntfaellt(650, 1150)).toBe(false);
    expect(aufteilungEntfaellt(1150, null)).toBe(false);
    expect(aufteilungEntfaellt(1150, 'x')).toBe(false);
  });

  it('legt die Tabelle ohne Hash-Spalte und wiederholbar an', () => {
    const migration = readFileSync('supabase/migrations/20261130130100_zahlungen_aufteilungen.sql', 'utf-8');
    expect(migration).not.toMatch(/^\s+hash\s/m);
    expect(migration).toMatch(/create table if not exists public\.zahlungen_aufteilungen/);
    expect(migration).toMatch(/create index if not exists/);
    expect(migration.match(/drop policy if exists/g)).toHaveLength(4);
    expect(migration).toMatch(/drop trigger if exists zahlungen_aufteilungen_updated_at/);
  });
});

describe('process-payments erkennt aufgeteilte Buchungen als vorhanden', () => {
  it('findet die Originalbuchung am selben Tag über den Fingerabdruck', async () => {
    const hash = await fn.computePaymentHash(ORIGINAL);
    expect(await fn.aufgeteilteTreffer(ORIGINAL, hash, [await aufteilung()])).toEqual({ treffer: ['teil-1'], stufe: 1 });
  });

  it('findet sie auch mit anderem Empfängernamen (Stufe 2) und um Tage verschoben (Stufe 3)', async () => {
    const anderer = { ...ORIGINAL, empfaengername: 'BEISPIEL, ANNA' };
    expect(await fn.aufgeteilteTreffer(anderer, await fn.computePaymentHash(anderer), [await aufteilung()])).toEqual({ treffer: ['teil-1'], stufe: 2 });
    const spaeter = { ...ORIGINAL, buchungsdatum: '2026-10-04' };
    expect(await fn.aufgeteilteTreffer(spaeter, await fn.computePaymentHash(spaeter), [await aufteilung()])).toEqual({ treffer: ['teil-1'], stufe: 3 });
  });

  it('meldet nichts bei anderem Betrag, anderem Text oder mehr als 5 Tagen Abstand', async () => {
    const liste = [await aufteilung()];
    for (const z of [
      { ...ORIGINAL, betrag: 1150.01 },
      { ...ORIGINAL, verwendungszweck: 'Miete November' },
      { ...ORIGINAL, iban: 'DE00999999999999999999' },
      { ...ORIGINAL, buchungsdatum: '2026-10-07' },
    ]) {
      expect((await fn.aufgeteilteTreffer(z, await fn.computePaymentHash(z), liste)).treffer).toEqual([]);
    }
    // Ohne Teilzahlungen: die Aufteilung selbst als Kennung
    const ohneTeile = await aufteilung({ teilzahlung_ids: [] });
    expect((await fn.aufgeteilteTreffer(ORIGINAL, await fn.computePaymentHash(ORIGINAL), [ohneTeile])).treffer).toEqual(['auf-1']);
  });

  it('lädt die Aufteilungen einmal für den Zeitraum des Uploads ±5 Tage, seitenweise', async () => {
    const voll = Array.from({ length: 1000 }, (_, i) => ({ id: `a${i}` }));
    const db = client([voll, [{ id: 'letzte' }]]);
    const zeilen = await fn.ladeAufteilungen(db, [
      { ...ORIGINAL, buchungsdatum: '2026-10-03', wertstellungsdatum: '2026-10-02' },
      { ...ORIGINAL, buchungsdatum: '2026-10-20' },
      { ...ORIGINAL, buchungsdatum: 'kein Datum' },
    ]);
    expect(zeilen).toHaveLength(1001);
    expect(db.aufrufe).toEqual(expect.arrayContaining([
      'from:zahlungen_aufteilungen', 'gte:buchungsdatum,2026-09-27', 'lte:buchungsdatum,2026-10-25', 'order:id', 'range:0-999', 'range:1000-1999',
    ]));
  });

  it('läuft ohne die Tabelle wie bisher weiter, bricht bei anderen Fehlern aber ab', async () => {
    expect(await fn.ladeAufteilungen(client([], { code: 'PGRST205', message: "Could not find the table 'public.zahlungen_aufteilungen' in the schema cache" }), [ORIGINAL])).toBeNull();
    expect(await fn.ladeAufteilungen(client([], { code: '42P01', message: 'relation does not exist' }), [ORIGINAL])).toBeNull();
    await expect(fn.ladeAufteilungen(client([], { code: '57014', message: 'timeout' }), [ORIGINAL])).rejects.toThrow(/Duplikatprüfung/);
    expect(await fn.ladeAufteilungen(client([]), [])).toEqual([]);
  });

  it('prüft die Aufteilungen im Handler nach dem Bestand und meldet einen fehlenden Abgleich', () => {
    const handler = quelle.slice(quelle.indexOf('serve(async'));
    expect(handler).toMatch(/const aufteilungen = await ladeAufteilungen\(supabase, payments\);/);
    expect(handler).toMatch(/const geteilt = await aufgeteilteTreffer\(payment, hash, aufteilungen\);/);
    expect(handler).toMatch(/geteilt\.treffer\.length > 0 && \(treffer\.length === 0 \|\| geteilt\.stufe < stufe\)/);
    expect(handler).toMatch(/if \(aufteilungen === null\) \{\s*warnungen\.push\(/);
  });
});
