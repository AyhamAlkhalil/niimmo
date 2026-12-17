import { describe, expect, it } from 'vitest';

import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { anschriftAngaben, waehleAnschrift } from '../../../supabase/functions/mcp/anschriften.ts';
import { briefempfaenger, type Vertragsakte } from '../../../supabase/functions/mcp/werkzeuge/schreiben.ts';
import type { Korrespondenzanschrift } from '../../../supabase/functions/_shared/korrespondenzanschrift.ts';

// Korrespondenzanschriften über Claude (17.12.2026): anzeigen, hinterlegen, korrigieren, entfernen — und die Auswahl der
// Anschrift in Schreiben (Mietsache aus den Einzelfeldern, nach dem Auszug die neue Anschrift oder ein Hinweis).

type Zeile = Record<string, unknown>;
const VERTRAG = 'a0000000-0000-4000-8000-000000000001';
const M1 = 'b0000000-0000-4000-8000-000000000001';
const M2 = 'b0000000-0000-4000-8000-000000000002';
const HEUTE = '2026-12-17';

function attrappe(o: { anschriften?: Zeile[]; vertrag?: Zeile } = {}) {
  const daten: Record<string, Zeile[]> = {
    mietvertrag: [{ id: VERTRAG, einheit_id: 'e1', ende_datum: '2026-10-31', kuendigungsdatum: null, neue_anschrift: null, ...o.vertrag }],
    einheiten: [{ id: 'e1', immobilie_id: 'i1' }],
    immobilien: [{ id: 'i1', adresse: '31319 Sehnde, Musterstraße 1', strasse: 'Musterstraße', hausnummer: '1', plz: '31319', ort: 'Sehnde' }],
    mieter: [
      { id: M1, vorname: 'Erika', nachname: 'Beispiel', firmenname: null, strasse: 'Altweg', hausnummer: '3', plz: '30159', ort: 'Hannover' },
      { id: M2, vorname: 'Max', nachname: 'Beispiel', firmenname: null, strasse: null, hausnummer: null, plz: null, ort: null },
    ],
    mietvertrag_mieter: [],
    mieter_korrespondenzanschriften: o.anschriften ?? [],
  };
  daten.mietvertrag_mieter = [
    { mietvertrag_id: VERTRAG, position: 1, mieter: daten.mieter[0] },
    { mietvertrag_id: VERTRAG, position: 2, mieter: daten.mieter[1] },
  ];
  const schreib: Array<{ art: string; tabelle: string; werte?: unknown }> = [];
  let nummer = 0;
  const from = (tabelle: string) => {
    const filter: Array<[string, unknown]> = [];
    let art = 'select';
    let werte: Zeile | Zeile[] = {};
    let einzeln = false;
    const passend = () => (daten[tabelle] ?? []).filter((z) => filter.every(([k, v]) => (v instanceof Set ? v.has(z[k]) : z[k] === v)));
    const ausfuehren = () => {
      if (art === 'select') {
        const zeilen = passend();
        return { data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null };
      }
      schreib.push({ art, tabelle, werte });
      if (art === 'insert') {
        const neue: Zeile[] = (Array.isArray(werte) ? werte : [werte]).map((w) => ({ id: `k${++nummer}`, kanal: 'claude', ...w }));
        const doppelt = neue.some((n) => daten[tabelle].some((z) => z.mieter_id === n.mieter_id && z.gueltig_ab === n.gueltig_ab));
        if (doppelt) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        daten[tabelle].push(...neue);
        return { data: neue, error: null };
      }
      const ziel = passend();
      if (art === 'update') ziel.forEach((z) => Object.assign(z, werte));
      if (art === 'delete') daten[tabelle] = daten[tabelle].filter((z) => !ziel.includes(z));
      return { data: ziel.map((z) => ({ id: z.id })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (w: Zeile | Zeile[]) => ((art = 'insert'), (werte = w), b),
      update: (w: Zeile) => ((art = 'update'), (werte = w), b),
      delete: () => ((art = 'delete'), b),
      eq: (k: string, v: unknown) => (filter.push([k, v]), b),
      in: (k: string, v: unknown[]) => (filter.push([k, new Set(v)]), b),
      order: () => b,
      range: () => b,
      maybeSingle: () => ((einzeln = true), b),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => Promise.resolve(ausfuehren()).then(ok, fehler),
    };
    return b;
  };
  const ctx: Kontext = { db: { from }, benutzerId: 'u1', rollen: new Set(['admin']), heute: HEUTE, stichtag: new Date(2026, 11, 17, 12) };
  return { ctx, daten, schreib };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};

const NEU: Korrespondenzanschrift = {
  id: 'k-alt', mieter_id: M1, gueltig_ab: '2026-11-01', strasse: 'Neue Straße 5', plz: '30159', ort: 'Hannover', land: 'DE', anlass: 'auszug',
};

describe('Katalog', () => {
  it('vier Werkzeuge, nur für Admins; Entfernen ist zerstörend', () => {
    for (const name of ['mieter_anschriften_anzeigen', 'korrespondenzanschrift_hinterlegen', 'korrespondenzanschrift_korrigieren', 'korrespondenzanschrift_entfernen']) {
      expect(werkzeug(name).rollen).toEqual(['admin']);
    }
    expect(werkzeug('mieter_anschriften_anzeigen').schreibt).toBe(false);
    expect(werkzeug('korrespondenzanschrift_entfernen').zerstoerend).toBe(true);
    // mieter_aendern ändert die Anschrift bei Vertragsschluss und verweist für Post nach dem Auszug weiter
    expect(werkzeug('mieter_aendern').beschreibung).toContain('korrespondenzanschrift_hinterlegen');
  });
});

describe('mieter_anschriften_anzeigen', () => {
  it('ohne neue Anschrift nach dem Auszug: Mietsache aus den Einzelfeldern und deutlicher Hinweis', async () => {
    const { ctx } = attrappe();
    const r = (await werkzeug('mieter_anschriften_anzeigen').ausfuehren({ mietvertrag_id: VERTRAG }, ctx)) as Zeile;
    expect(r.mietsache).toBe('Musterstraße 1, 31319 Sehnde');
    expect(r.vertragsende).toBe('2026-10-31');
    const s = r.schreiben_gehen_an as Zeile;
    expect(s.anschrift).toBe('Musterstraße 1, 31319 Sehnde');
    expect(s.neue_anschrift_fehlt).toBe(true);
    const mieter = r.mieter as Zeile[];
    expect(mieter[0].anschrift_bei_vertragsschluss).toBe('Altweg 3, 30159 Hannover');
    expect(mieter[1].anschrift_bei_vertragsschluss).toBeNull();
  });

  it('mit Korrespondenzanschrift: Schreiben gehen dorthin, Stand je Eintrag', async () => {
    const { ctx } = attrappe({
      anschriften: [
        { ...NEU },
        { ...NEU, id: 'k-zukunft', gueltig_ab: '2027-02-01', strasse: 'Ulica Długa 7', plz: '80-831', ort: 'Gdańsk', land: 'PL', anlass: 'nachtrag' },
        { ...NEU, id: 'k-m2', mieter_id: M2 },
      ],
    });
    const r = (await werkzeug('mieter_anschriften_anzeigen').ausfuehren({ mietvertrag_id: VERTRAG }, ctx)) as Zeile;
    const s = r.schreiben_gehen_an as Zeile;
    expect(s.anschrift).toBe('Neue Straße 5, 30159 Hannover');
    expect(s.neue_anschrift_fehlt).toBe(false);
    const liste = (r.mieter as Array<{ korrespondenzanschriften: Zeile[] }>)[0].korrespondenzanschriften;
    expect(liste.map((a) => a.stand)).toEqual(['gilt künftig', 'gilt jetzt']);
    expect(liste[0].anschrift).toBe('Ulica Długa 7, 80-831 Gdańsk, POLEN');
  });

  it('verlangt genau eines von mieter_id und mietvertrag_id', async () => {
    const { ctx } = attrappe();
    await expect(werkzeug('mieter_anschriften_anzeigen').ausfuehren({}, ctx)).rejects.toThrow(Fachfehler);
    await expect(werkzeug('mieter_anschriften_anzeigen').ausfuehren({ mieter_id: M1, mietvertrag_id: VERTRAG }, ctx)).rejects.toThrow(/genau eines/);
  });
});

describe('korrespondenzanschrift_hinterlegen', () => {
  it('legt je Mieter eine Zeile an, normalisiert, Standard heute und nachtrag', async () => {
    const { ctx, daten } = attrappe();
    const r = (await werkzeug('korrespondenzanschrift_hinterlegen').ausfuehren(
      { mieter_ids: [M1, M2], strasse: ' 350 Fifth Avenue ', plz: '10118', ort: 'New York', region: 'NY', land: 'us' },
      ctx,
    )) as Zeile;
    expect(r.ok).toBe(true);
    expect(r.anschrift).toBe('350 Fifth Avenue, NEW YORK NY 10118, VEREINIGTE STAATEN');
    const zeilen = daten.mieter_korrespondenzanschriften;
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]).toMatchObject({ land: 'US', strasse: '350 Fifth Avenue', gueltig_ab: HEUTE, anlass: 'nachtrag', mietvertrag_id: null });
  });

  it('prüft die Anschrift vor dem Schreiben (Postleitzahl, Region)', async () => {
    const { ctx, schreib } = attrappe();
    await expect(werkzeug('korrespondenzanschrift_hinterlegen').ausfuehren({ mieter_ids: [M1], strasse: 'Weg 1', plz: '123', ort: 'Celle' }, ctx))
      .rejects.toThrow(/Postleitzahl passt nicht/);
    await expect(werkzeug('korrespondenzanschrift_hinterlegen').ausfuehren({ mieter_ids: [M1], strasse: 'Main St 1', plz: '10001', ort: 'NYC', land: 'US' }, ctx))
      .rejects.toThrow(/Bundesstaat/);
    expect(schreib).toHaveLength(0);
  });

  it('am selben Tag schon eine Anschrift: verständliche Meldung', async () => {
    const { ctx } = attrappe({ anschriften: [{ ...NEU }] });
    await expect(werkzeug('korrespondenzanschrift_hinterlegen').ausfuehren(
      { mieter_ids: [M1], strasse: 'Weg 1', plz: '29221', ort: 'Celle', gueltig_ab: '2026-11-01' },
      ctx,
    )).rejects.toThrow(/schon eine Anschrift hinterlegt/);
  });
});

describe('Prüfungen aus dem Review (17.12.2026)', () => {
  it('lehnt ein gueltig_ab außerhalb 1990–2100 ab', async () => {
    const { ctx, schreib } = attrappe();
    await expect(werkzeug('korrespondenzanschrift_hinterlegen').ausfuehren(
      { mieter_ids: [M1], strasse: 'Weg 1', plz: '29221', ort: 'Celle', gueltig_ab: '2206-01-01' },
      ctx,
    )).rejects.toThrow(/zwischen 1990 und 2100/);
    expect(schreib).toHaveLength(0);
  });

  it('beim Wechsel des Landes fällt die alte Region weg', async () => {
    const { ctx, daten } = attrappe({ anschriften: [{ ...NEU, strasse: 'Main St 1', plz: '10001', ort: 'New York', region: 'NY', land: 'US' }] });
    await werkzeug('korrespondenzanschrift_korrigieren').ausfuehren({ anschrift_id: 'k-alt', land: 'AT', strasse: 'Ringstraße 1', plz: '1010', ort: 'Wien' }, ctx);
    expect(daten.mieter_korrespondenzanschriften[0]).toMatchObject({ land: 'AT', region: null });
  });
});

describe('korrigieren und entfernen', () => {
  it('korrigiert nur die genannten Felder und zeigt vorher/nachher', async () => {
    const { ctx, daten } = attrappe({ anschriften: [{ ...NEU }] });
    const r = (await werkzeug('korrespondenzanschrift_korrigieren').ausfuehren({ anschrift_id: 'k-alt', strasse: 'Neue Straße 7' }, ctx)) as Zeile;
    expect(r.vorher).toEqual({ anschrift: 'Neue Straße 5, 30159 Hannover', gueltig_ab: '2026-11-01' });
    expect(r.nachher).toEqual({ anschrift: 'Neue Straße 7, 30159 Hannover', gueltig_ab: '2026-11-01' });
    expect(daten.mieter_korrespondenzanschriften[0]).toMatchObject({ strasse: 'Neue Straße 7', plz: '30159', mieter_id: M1 });
  });

  it('entfernt eine Anschrift; eine unbekannte ID ist ein Fachfehler', async () => {
    const { ctx, daten } = attrappe({ anschriften: [{ ...NEU }] });
    await werkzeug('korrespondenzanschrift_entfernen').ausfuehren({ anschrift_id: 'k-alt' }, ctx);
    expect(daten.mieter_korrespondenzanschriften).toHaveLength(0);
    await expect(werkzeug('korrespondenzanschrift_entfernen').ausfuehren({ anschrift_id: 'k-alt' }, ctx)).rejects.toThrow(Fachfehler);
  });
});

describe('Anschrift in Schreiben', () => {
  const objekt = { adresse: '31319 Sehnde, Musterstraße 1', strasse: 'Musterstraße', hausnummer: '1', plz: '31319', ort: 'Sehnde' };
  const mieter = [{ id: M1, name: 'Erika Beispiel' }];

  it('Mietsache aus den Einzelfeldern — nicht mehr der am Komma zerlegte Freitext', () => {
    const w = waehleAnschrift({ mieter, anschriften: [], objekt, vertrag: {}, stichtag: HEUTE }, {});
    expect(w.zeilen).toEqual(['Musterstraße 1', '31319 Sehnde']);
    expect(anschriftAngaben(w).neue_anschrift_fehlt).toBe(false);
  });

  it('nach dem Auszug die neue Anschrift am Briefdatum; vorher noch die Mietsache', () => {
    const vertrag = { ende_datum: '2026-10-31' };
    expect(waehleAnschrift({ mieter, anschriften: [NEU], objekt, vertrag, stichtag: HEUTE }, {}).zeilen).toEqual(['Neue Straße 5', '30159 Hannover']);
    expect(waehleAnschrift({ mieter, anschriften: [NEU], objekt, vertrag, stichtag: '2026-10-15' }, {}).zeilen).toEqual(['Musterstraße 1', '31319 Sehnde']);
  });

  it('eine angegebene Anschrift braucht beide Teile und hebt „fehlt“ auf', () => {
    const vertrag = { ende_datum: '2026-10-31' };
    expect(() => waehleAnschrift({ mieter, anschriften: [], objekt, vertrag, stichtag: HEUTE }, { anschrift_strasse: 'Weg 1' })).toThrow(/beides/);
    const w = waehleAnschrift({ mieter, anschriften: [], objekt, vertrag, stichtag: HEUTE }, { anschrift_strasse: 'Weg 1', anschrift_plz_ort: '29221 Celle' });
    expect(anschriftAngaben(w)).toMatchObject({ anschrift: 'Weg 1, 29221 Celle', neue_anschrift_fehlt: false, anschrift_herkunft: 'für dieses Schreiben angegeben' });
    const ohne = anschriftAngaben(waehleAnschrift({ mieter, anschriften: [], objekt, vertrag, stichtag: HEUTE }, {}));
    expect(ohne.neue_anschrift_fehlt).toBe(true);
    expect(ohne.anschrift_hinweise.join(' ')).toMatch(/endete am 31\.10\.2026/);
  });

  it('briefempfaenger nimmt die Korrespondenzanschrift der Vertragsakte', () => {
    const akte = {
      vertrag: { id: VERTRAG, ende_datum: '2026-10-31', kuendigungsdatum: null, neue_anschrift: null },
      einheit: null,
      immobilie: objekt,
      mieter: [{ id: M1, vorname: 'Erika', nachname: 'Beispiel', firmenname: null, anrede: 'Frau', hauptmail: null, weitere_mails: null }],
      anschriften: [NEU],
    } as unknown as Vertragsakte;
    const e = briefempfaenger(akte, {}, HEUTE);
    expect(e.zeilen).toEqual(['Neue Straße 5', '30159 Hannover']);
  });
});
