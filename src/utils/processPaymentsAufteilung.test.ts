import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { gleicheAb } from '../../supabase/functions/_shared/bankabgleich.ts';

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

// Seit 17.12.2026 erkennt _shared/bankabgleich.ts (gleicheAb) die Aufteilung; aus der Function nur noch das Laden
const code = [
  ausschnitt('function aufteilungenFehlen('),
  ausschnitt('async function alleSeitenLaden<T>('),
  ausschnitt('async function ladeAufteilungen('),
].join('\n');

const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fn: any = new Function(
  'console',
  `${js}\nreturn { ladeAufteilungen, aufteilungenFehlen };`
)({ log: () => {}, error: () => {}, warn: () => {} });

const ORIGINAL = {
  buchungsdatum: '2026-10-01',
  betrag: 1150,
  iban: 'DE00111122223333444455',
  verwendungszweck: 'Miete Oktober Whg und Garage',
  empfaengername: 'Anna Beispiel',
};

async function aufteilung(aenderung: Record<string, unknown> = {}) {
  // Fingerabdruck wie in zahlungen_aufteilungen (seit 17.12.2026 aus den DB-Funktionen zahlung_aufteilung_*)
  return { id: 'auf-1', split_gruppe: '1730000000000', ...ORIGINAL, teilzahlung_ids: ['teil-1', 'teil-2'], ...aenderung };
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
  const pruefe = async (zeile: typeof ORIGINAL & { wertstellungsdatum?: string }, liste?: unknown[]) =>
    gleicheAb([zeile], [], (liste ?? [await aufteilung()]) as never).zeilen[0];

  it('findet die Originalbuchung am selben Tag über den Fingerabdruck, auch mit anderem Empfängernamen', async () => {
    expect(await pruefe(ORIGINAL)).toMatchObject({ status: 'vorhanden', bestandId: 'teil-1', stufe: 'aufteilung' });
    expect(await pruefe({ ...ORIGINAL, empfaengername: 'BEISPIEL, ANNA' })).toMatchObject({ status: 'vorhanden', stufe: 'aufteilung' });
    // Bestand trägt den Wertstellungstag
    expect(await pruefe({ ...ORIGINAL, buchungsdatum: '2026-10-02', wertstellungsdatum: '2026-10-01' })).toMatchObject({ stufe: 'aufteilung' });
  });

  it('meldet nichts bei anderem Betrag, anderem Text, anderer IBAN oder anderem Tag', async () => {
    for (const z of [
      { ...ORIGINAL, betrag: 1150.01 },
      { ...ORIGINAL, verwendungszweck: 'Miete November' },
      { ...ORIGINAL, iban: 'DE00999999999999999999' },
      // 17.12.2026: Verschobene Tage galten still als Duplikat (frühere Stufe 3) — derselbe Umsatz hat denselben Tag
      { ...ORIGINAL, buchungsdatum: '2026-10-04' },
    ]) {
      expect((await pruefe(z)).status).toBe('neu');
    }
    // Ohne Teilzahlungen: die Aufteilung selbst als Kennung
    expect((await pruefe(ORIGINAL, [await aufteilung({ teilzahlung_ids: [] })])).bestandId).toBe('auf-1');
  });

  it('vergibt eine Aufteilung nur einmal', async () => {
    const e = gleicheAb([ORIGINAL, ORIGINAL], [], [await aufteilung()] as never);
    expect(e.zeilen.map((z) => z.status)).toEqual(['vorhanden', 'neu']);
  });

  it('lädt die Aufteilungen einmal für den Zeitraum, seitenweise', async () => {
    const voll = Array.from({ length: 1000 }, (_, i) => ({ id: `a${i}` }));
    const db = client([voll, [{ id: 'letzte' }]]);
    const zeilen = await fn.ladeAufteilungen(db, { von: '2026-09-27', bis: '2026-10-25' });
    expect(zeilen).toHaveLength(1001);
    expect(db.aufrufe).toEqual(expect.arrayContaining([
      'from:zahlungen_aufteilungen', 'gte:buchungsdatum,2026-09-27', 'lte:buchungsdatum,2026-10-25', 'order:id', 'range:0-999', 'range:1000-1999',
    ]));
  });

  it('läuft ohne die Tabelle wie bisher weiter, bricht bei anderen Fehlern aber ab', async () => {
    const z = { von: '2026-09-27', bis: '2026-10-25' };
    expect(await fn.ladeAufteilungen(client([], { code: 'PGRST205', message: "Could not find the table 'public.zahlungen_aufteilungen' in the schema cache" }), z)).toBeNull();
    expect(await fn.ladeAufteilungen(client([], { code: '42P01', message: 'relation does not exist' }), z)).toBeNull();
    await expect(fn.ladeAufteilungen(client([], { code: '57014', message: 'timeout' }), z)).rejects.toThrow(/Duplikatprüfung/);
    expect(await fn.ladeAufteilungen(client([]), null)).toEqual([]);
  });

  it('gleicht im Handler Bestand und Aufteilungen gemeinsam ab und meldet einen fehlenden Abgleich', () => {
    const handler = quelle.slice(quelle.indexOf('serve(async'));
    expect(handler).toMatch(/Promise\.all\(\[ladeBestand\(supabase, zeitraum\), ladeAufteilungen\(supabase, zeitraum\)\]\)/);
    expect(handler).toMatch(/if \(aufteilungen === null\) \{\s*warnungen\.push\(/);
    expect(handler).toMatch(/gleicheAb\(payments, bestand, aufteilungen \?\? \[\]\)/);
  });
});
