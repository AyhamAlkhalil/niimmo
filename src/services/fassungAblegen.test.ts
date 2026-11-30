/**
 * Vertragsdokumente ablegen (seit 30.11.2026 über die gemeinsame Datenbankfunktion `vertragsdokument_ablegen`, dieselbe
 * wie bei Claude): Datei mit eigenem Pfad hochladen, Hash mitgeben, bei einer Dublette die Kopie entfernen, bei einem
 * Fehler ohne liegengebliebene Datei — außer die Zeile steht doch. Den Merker hebt die Datenbank auf, nicht die App.
 * Der Supabase-Client ist ersetzt.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { z } = vi.hoisted(() => ({
  z: {
    rpcAufrufe: [] as { name: string; args: Record<string, unknown> }[],
    rpcAntwort: null as Record<string, unknown> | null,
    rpcFehler: null as { message: string } | null,
    hochgeladen: [] as { pfad: string; optionen: unknown }[],
    uploadFehler: null as { message: string } | null,
    entfernt: [] as string[][],
    eingefuegt: [] as Record<string, unknown>[],
    vorhanden: [] as { id: string }[],
  },
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (name: string, args: Record<string, unknown>) => {
      z.rpcAufrufe.push({ name, args });
      return Promise.resolve({ data: z.rpcFehler ? null : z.rpcAntwort, error: z.rpcFehler });
    },
    from: (tabelle: string) => ({
      insert: (zeile: Record<string, unknown>) => {
        z.eingefuegt.push(zeile);
        return Promise.resolve({ error: null });
      },
      select: () => {
        const kette = {
          eq: () => kette,
          limit: () => Promise.resolve({ data: z.vorhanden, error: null }),
          // Kennung für den Titel: ein Mieter, Anschrift und Lage
          maybeSingle: () =>
            Promise.resolve(
              tabelle === 'mietvertrag'
                ? {
                    data: {
                      einheit: { etage: 'EG', bezeichnung: null, immobilie: { strasse: 'Weg', hausnummer: '1' } },
                      mietvertrag_mieter: [{ position: 1, mieter: { nachname: 'Probe', firmenname: null, ist_unternehmen: false } }],
                    },
                    error: null,
                  }
                : { data: null, error: null }
            ),
        };
        return kette;
      },
    }),
    storage: {
      from: () => ({
        upload: (pfad: string, _datei: unknown, optionen: unknown) => {
          z.hochgeladen.push({ pfad, optionen });
          return Promise.resolve({ error: z.uploadFehler });
        },
        remove: (pfade: string[]) => {
          z.entfernt.push(pfade);
          return Promise.resolve({ error: null });
        },
      }),
    },
  },
}));

import { legeUnterschriebeneFassungAb } from './mietvertragEntwurfService';
import { ablageMeldung, legeVertragsdokumentAb } from './vertragsdokumentAblage';

const V = '3c000000-0000-4000-8000-000000000001';
const datei = new File(['%PDF-1.4 Scan'], 'Scan vom Vertrag.pdf', { type: 'application/pdf' });

beforeEach(() => {
  z.rpcAufrufe = [];
  z.rpcAntwort = { dokument_id: 'd1', neu: true, version: 1, merker_aufgehoben: true };
  z.rpcFehler = null;
  z.hochgeladen = [];
  z.uploadFehler = null;
  z.entfernt = [];
  z.eingefuegt = [];
  z.vorhanden = [];
});

describe('legeUnterschriebeneFassungAb', () => {
  it('lädt unter eigenem Pfad hoch und legt über vertragsdokument_ablegen ab — mit Hash, ohne direkten Eintrag', async () => {
    const e = await legeUnterschriebeneFassungAb(V, datei);
    expect(z.hochgeladen[0].pfad).toMatch(new RegExp(`^mietvertraege/${V}/Mietvertrag_unterschrieben_\\d{4}-\\d{2}-\\d{2}_\\d{6}_[a-z0-9]{12}\\.pdf$`));
    expect(z.hochgeladen[0].optionen).toEqual({ contentType: 'application/pdf', upsert: false });
    expect(z.rpcAufrufe.map(a => a.name)).toEqual(['vertragsdokument_ablegen']);
    expect(z.rpcAufrufe[0].args).toMatchObject({
      p_dokumentart: 'unterschrieben',
      p_pfad: z.hochgeladen[0].pfad,
      p_mietvertrag_id: V,
      p_kanal: 'app',
      p_groesse_bytes: datei.size,
      p_titel: expect.stringMatching(/^Mietvertrag \(unterschrieben\) – Probe – Weg 1, EG – hochgeladen \d{2}\.\d{2}\.\d{4} \d{2}\.\d{2} Uhr$/),
      p_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(z.eingefuegt).toEqual([]);
    expect(e).toMatchObject({ dokumentId: 'd1', neu: true, merkerAufgehoben: true });
    expect(ablageMeldung(e, 'unterschrieben')).toMatch(/gilt jetzt als unterschrieben/);
  });

  it('entfernt die Kopie, wenn dieselbe Datei schon vorliegt', async () => {
    z.rpcAntwort = { dokument_id: 'alt', neu: false, version: 1, pfad: `mietvertraege/${V}/Mietvertrag_unterschrieben_alt.pdf` };
    const e = await legeUnterschriebeneFassungAb(V, datei);
    expect(z.entfernt).toEqual([[z.hochgeladen[0].pfad]]);
    expect(e).toMatchObject({ dokumentId: 'alt', neu: false });
    expect(ablageMeldung(e, 'unterschrieben')).toMatch(/schon als Version 1 .* nichts doppelt/);
  });

  it('räumt die Datei weg und nennt den Grund, wenn die Datenbank ablehnt', async () => {
    z.rpcFehler = { message: 'Der gewählte Mieter ist keine Vertragspartei dieses Mietvertrags.' };
    await expect(legeUnterschriebeneFassungAb(V, datei)).rejects.toThrow(/keine Vertragspartei.*Die Datei wurde nicht gespeichert/);
    expect(z.entfernt).toEqual([[z.hochgeladen[0].pfad]]);
  });

  it('lässt die Datei liegen, wenn der Eintrag trotz Fehlermeldung schon steht', async () => {
    z.rpcFehler = { message: 'Zeitüberschreitung' };
    z.vorhanden = [{ id: 'd1' }];
    const e = await legeUnterschriebeneFassungAb(V, datei);
    expect(z.entfernt).toEqual([]);
    expect(e.dokumentId).toBe('d1');
  });

  it('legt nichts ab, wenn schon das Hochladen scheitert', async () => {
    z.uploadFehler = { message: 'The resource already exists' };
    await expect(legeUnterschriebeneFassungAb(V, datei)).rejects.toThrow('Die Datei konnte nicht abgelegt werden');
    expect(z.rpcAufrufe).toEqual([]);
  });
});

describe('legeVertragsdokumentAb', () => {
  it('gibt einem Entwurf den Generator-Pfad ohne Zufallsteil und nimmt einen festen Titel', async () => {
    const jetzt = new Date('2026-11-30T10:00:00Z');
    await legeVertragsdokumentAb({ vertragId: V, art: 'entwurf', datei, dateiname: 'Mietvertrag.pdf', titel: 'Mietvertrag – erstellt', jetzt });
    expect(z.hochgeladen[0].pfad).toBe(`mietvertraege/${V}/Mietvertrag_2026-11-30_110000.pdf`);
    expect(z.rpcAufrufe[0].args).toMatchObject({ p_dokumentart: 'entwurf', p_titel: 'Mietvertrag – erstellt' });
  });

  it('setzt die Bezeichnung einer Anlage in den Titel und gibt die Zuordnung weiter', async () => {
    await legeVertragsdokumentAb({ vertragId: V, art: 'anlage', datei, dateiname: 'h.pdf', mieterId: 'm1', bezeichnung: 'Hausordnung' });
    expect(z.hochgeladen[0].pfad).toMatch(/\/Anlage_\d{4}-\d{2}-\d{2}_\d{6}_[a-z0-9]{12}\.pdf$/);
    expect(z.rpcAufrufe[0].args).toMatchObject({ p_mieter_id: 'm1', p_titel: expect.stringMatching(/^Anlage zum Mietvertrag – Hausordnung – Probe/) });
  });
});
