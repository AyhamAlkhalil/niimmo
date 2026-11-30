/**
 * Abnahmeprüfung 30.11.2026, Befund 3.7: Nach einem gescheiterten Eintrag in `dokumente` wird die hochgeladene Datei
 * erst entfernt, wenn die Zeile wirklich fehlt. Der Supabase-Client ist ersetzt.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { z } = vi.hoisted(() => ({
  z: {
    vorhanden: [] as Record<string, unknown>[],
    leseFehler: null as { message: string } | null,
    entfernFehler: null as { message: string } | null,
    entfernt: [] as string[][],
    gefiltert: [] as [string, unknown][],
  },
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => {
        const kette = {
          eq: (spalte: string, wert: unknown) => {
            z.gefiltert.push([spalte, wert]);
            return kette;
          },
          limit: () => Promise.resolve({ data: z.leseFehler ? null : z.vorhanden, error: z.leseFehler }),
        };
        return kette;
      },
    }),
    storage: {
      from: () => ({
        remove: (pfade: string[]) => {
          z.entfernt.push(pfade);
          return Promise.resolve({ error: z.entfernFehler });
        },
      }),
    },
  },
}));

import { nachDokumentFehlerText, raeumeNachDokumentFehlerAuf } from './dokumentZeile';

beforeEach(() => {
  z.vorhanden = [];
  z.leseFehler = null;
  z.entfernFehler = null;
  z.entfernt = [];
  z.gefiltert = [];
});

describe('raeumeNachDokumentFehlerAuf', () => {
  it('lässt die Datei liegen, wenn die Zeile trotz Fehlermeldung steht', async () => {
    z.vorhanden = [{ id: 'd1', pfad: 'v1/a.pdf' }];
    const r = await raeumeNachDokumentFehlerAuf('v1/a.pdf');
    expect(r).toEqual({ art: 'steht', zeile: { id: 'd1', pfad: 'v1/a.pdf' } });
    expect(z.entfernt).toEqual([]);
    expect(z.gefiltert).toEqual([['pfad', 'v1/a.pdf']]);
  });

  it('entfernt die Datei, wenn keine Zeile steht', async () => {
    expect(await raeumeNachDokumentFehlerAuf('v1/a.pdf')).toEqual({ art: 'entfernt' });
    expect(z.entfernt).toEqual([['v1/a.pdf']]);
  });

  it('meldet eine nicht entfernbare Datei', async () => {
    z.entfernFehler = { message: 'kaputt' };
    expect(await raeumeNachDokumentFehlerAuf('v1/a.pdf')).toEqual({ art: 'datei_liegt_noch' });
  });

  it('entfernt nichts, wenn sich die Zeile nicht prüfen lässt', async () => {
    z.leseFehler = { message: 'Failed to fetch' };
    expect(await raeumeNachDokumentFehlerAuf('v1/a.pdf')).toEqual({ art: 'unklar' });
    expect(z.entfernt).toEqual([]);
  });

  it('nennt je Ausgang den nächsten Schritt', () => {
    expect(nachDokumentFehlerText({ art: 'unklar' })).toMatch(/nachsehen/);
    expect(nachDokumentFehlerText({ art: 'datei_liegt_noch' })).toMatch(/Entwicklung melden/);
    expect(nachDokumentFehlerText({ art: 'entfernt' })).toMatch(/erneut versuchen/);
  });
});

describe('Dokument-Upload', () => {
  it('räumt nach einem Fehler über die Prüfung auf, nicht direkt', () => {
    const hook = readFileSync('src/hooks/useDocumentUpload.ts', 'utf-8');
    expect(hook).toMatch(/raeumeNachDokumentFehlerAuf\(filePath\)/);
    expect(hook).not.toMatch(/storage\.from\('dokumente'\)\.remove/);
  });
});
