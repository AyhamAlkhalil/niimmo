/**
 * Abnahmeprüfung 30.11.2026, Befund 3.7: Speichern eines Vermietungsentwurfs nach verlorener Serverantwort. Steht die
 * Zeile mit den neuen Dateien doch, bleiben die Dateien und das Speichern gilt; ein neuer Entwurf scheitert danach
 * nicht dauerhaft am doppelten Schlüssel. Der Supabase-Client ist ersetzt und hält eine einzige Entwurfszeile.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Zeile = { erstellt_am: string; aktualisiert_am: string; dateien: unknown };

const { z } = vi.hoisted(() => ({
  z: {
    zeile: null as Zeile | null,
    einfuegen: 'ok' as 'ok' | 'antwortVerloren' | 'fehler',
    aendern: 'ok' as 'ok' | 'antwortVerloren',
    leseFehler: false,
    aenderungen: 0,
    hochgeladen: [] as string[],
    entfernt: [] as string[][],
  },
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'nutzer-1' } } }) },
    from: () => ({
      insert: (neu: { dateien: unknown }) => ({
        select: () => ({
          single: async () => {
            if (z.zeile) {
              return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "mietvertrag_entwuerfe_pkey"' } };
            }
            if (z.einfuegen === 'fehler') return { data: null, error: { code: '42501', message: 'keine Berechtigung' } };
            z.zeile = { erstellt_am: 'T0', aktualisiert_am: 'T0', dateien: neu.dateien };
            if (z.einfuegen === 'antwortVerloren') return { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
            return { data: { aktualisiert_am: 'T0' }, error: null };
          },
        }),
      }),
      update: (neu: { dateien: unknown }) => {
        const filter: Record<string, unknown> = {};
        const kette = {
          eq: (spalte: string, wert: unknown) => {
            filter[spalte] = wert;
            return kette;
          },
          select: async () => {
            if (!z.zeile || (filter.aktualisiert_am !== undefined && filter.aktualisiert_am !== z.zeile.aktualisiert_am)) {
              return { data: [], error: null };
            }
            z.aenderungen += 1;
            z.zeile = { ...z.zeile, aktualisiert_am: `T${z.aenderungen}`, dateien: neu.dateien };
            if (z.aendern === 'antwortVerloren') return { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
            return { data: [{ id: 'e1', aktualisiert_am: z.zeile.aktualisiert_am }], error: null };
          },
        };
        return kette;
      },
      select: () => {
        const kette = {
          eq: () => kette,
          maybeSingle: async () =>
            z.leseFehler ? { data: null, error: { message: 'TypeError: Failed to fetch' } } : { data: z.zeile ? { ...z.zeile } : null, error: null },
        };
        return kette;
      },
    }),
    storage: {
      from: () => ({
        upload: (pfad: string) => {
          z.hochgeladen.push(pfad);
          return Promise.resolve({ error: null });
        },
        remove: (pfade: string[]) => {
          z.entfernt.push(pfade);
          return Promise.resolve({ error: null });
        },
      }),
    },
  },
}));

import { speichereEntwurf, type SpeichernArgs } from './mietvertragEntwurfService';
import type { MietvertragDaten } from '@/utils/mietvertrag/typen';

const auskunft = () => new File(['%PDF'], 'Selbstauskunft.pdf', { type: 'application/pdf' });

function args(teil: Partial<SpeichernArgs> = {}): SpeichernArgs {
  return {
    id: 'e1',
    istNeu: true,
    aktualisiertAm: null,
    einheitId: 'einheit-1',
    vorvertragId: null,
    daten: {} as MietvertragDaten,
    personen: [],
    herkunft: {} as SpeichernArgs['herkunft'],
    bisherigeDateien: [],
    pdf: null,
    pdfBehalten: true,
    selbstauskuenfte: [],
    schritt: 'mieter',
    weitesterSchritt: 'mieter',
    ...teil,
  };
}

beforeEach(() => {
  z.zeile = null;
  z.einfuegen = 'ok';
  z.aendern = 'ok';
  z.leseFehler = false;
  z.aenderungen = 0;
  z.hochgeladen = [];
  z.entfernt = [];
});

describe('speichereEntwurf nach verlorener Antwort', () => {
  it('neuer Entwurf mit Datei: die Zeile steht — Datei bleibt, Speichern gilt', async () => {
    z.einfuegen = 'antwortVerloren';
    const r = await speichereEntwurf(args({ selbstauskuenfte: [auskunft()] }));
    expect(z.entfernt).toEqual([]);
    expect(r.aktualisiertAm).toBe('T0');
    expect(r.dateien.map(d => d.pfad)).toEqual(z.hochgeladen);
  });

  it('neuer Entwurf ohne Datei: der zweite Versuch schreibt die eigene Zeile fort statt „doppelter Schlüssel“', async () => {
    z.einfuegen = 'antwortVerloren';
    await expect(speichereEntwurf(args())).rejects.toThrow('Failed to fetch');
    // Der Dialog hält den Entwurf weiter für neu
    const r = await speichereEntwurf(args({ istNeu: true }));
    expect(r.aktualisiertAm).toBe('T1');
    expect(z.aenderungen).toBe(1);
  });

  it('überschreibt nach „doppelter Schlüssel“ nichts, was inzwischen jemand geändert hat', async () => {
    z.zeile = { erstellt_am: 'T0', aktualisiert_am: 'T9', dateien: [] };
    await expect(speichereEntwurf(args({ selbstauskuenfte: [auskunft()] }))).rejects.toThrow('an anderer Stelle geändert');
    expect(z.aenderungen).toBe(0);
    // Die neue Datei steht in keiner Zeile — sie wird wieder entfernt
    expect(z.entfernt).toEqual([z.hochgeladen]);
  });

  it('echter Fehler: die neue Datei wird entfernt', async () => {
    z.einfuegen = 'fehler';
    await expect(speichereEntwurf(args({ selbstauskuenfte: [auskunft()] }))).rejects.toThrow('keine Berechtigung');
    expect(z.entfernt).toEqual([z.hochgeladen]);
  });

  it('lässt sich die Zeile nicht prüfen, bleibt die Datei liegen', async () => {
    z.einfuegen = 'antwortVerloren';
    z.leseFehler = true;
    await expect(speichereEntwurf(args({ selbstauskuenfte: [auskunft()] }))).rejects.toThrow('ließ sich nicht prüfen');
    expect(z.entfernt).toEqual([]);
  });

  it('bestehender Entwurf: verlorene Antwort mit Datei gilt als gespeichert, mit dem neuen Stand', async () => {
    z.zeile = { erstellt_am: 'T0', aktualisiert_am: 'T0', dateien: [] };
    z.aendern = 'antwortVerloren';
    const r = await speichereEntwurf(args({ istNeu: false, aktualisiertAm: 'T0', selbstauskuenfte: [auskunft()] }));
    expect(z.entfernt).toEqual([]);
    expect(r.aktualisiertAm).toBe('T1');
  });

  it('bestehender Entwurf, inzwischen geändert: nichts überschrieben, Datei entfernt', async () => {
    z.zeile = { erstellt_am: 'T0', aktualisiert_am: 'T5', dateien: [] };
    await expect(speichereEntwurf(args({ istNeu: false, aktualisiertAm: 'T0', selbstauskuenfte: [auskunft()] }))).rejects.toThrow(
      'inzwischen geändert'
    );
    expect(z.entfernt).toEqual([z.hochgeladen]);
  });
});
