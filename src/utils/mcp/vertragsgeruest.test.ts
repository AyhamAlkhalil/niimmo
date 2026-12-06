import { describe, expect, it } from 'vitest';

import { pruefeEingabe } from '../../../supabase/functions/mcp/eingabe.ts';
import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { PLATZHALTER } from '../../../supabase/functions/_shared/mietvertragGeruest.ts';
import { STARTGERUEST } from '../../../supabase/functions/_shared/mietvertragStartgeruest.ts';

// Vertragsgerüst über Claude (06.12.2026). Die Attrappe hält mietvertrag_gerueste und ki_rechte im Speicher und
// bildet die Regeln nach, auf die sich die Werkzeuge verlassen: Filter, updated_at als Schutz vor parallelem Ändern,
// die RPC zum Aktivieren.

type Zeile = Record<string, unknown>;
interface Vorgang {
  art: 'insert' | 'update' | 'delete' | 'rpc';
  tabelle: string;
  daten?: unknown;
  filter?: [string, unknown][];
}

const ZEIT = '2026-12-06T08:00:00.000000+00:00';

function fassung(version: number, status: string, inhalt: unknown = structuredClone(STARTGERUEST)): Zeile {
  return {
    id: `g${version}`, version, status, notiz: null, basis_version: null, kanal: 'app',
    created_at: ZEIT, updated_at: ZEIT, aktiviert_am: status === 'entwurf' ? null : ZEIT, inhalt,
  };
}

function attrappe(optionen: { entwurf?: Zeile | null; ohneRecht?: boolean; updateTrifftNichts?: boolean } = {}) {
  const daten: Record<string, Zeile[]> = {
    ki_rechte: optionen.ohneRecht ? [] : [{ user_id: 'u1', recht: 'vorlagen_pflegen' }],
    mietvertrag_gerueste: [fassung(1, 'abgeloest'), fassung(2, 'aktiv'), ...(optionen.entwurf ? [optionen.entwurf] : [])],
  };
  const vorgaenge: Vorgang[] = [];
  const from = (tabelle: string) => {
    const filter: [string, unknown][] = [];
    let art: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let werte: Zeile = {};
    let einzeln = false;
    const passend = () => (daten[tabelle] ?? []).filter((z) => filter.every(([k, v]) => z[k] === v));
    const ausfuehren = () => {
      if (art === 'select') {
        const zeilen = passend().sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0));
        return { data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null };
      }
      vorgaenge.push({ art, tabelle, daten: werte, filter: [...filter] });
      if (art === 'insert') {
        const version = Math.max(...daten[tabelle].map((z) => Number(z.version))) + 1;
        const neu = { ...fassung(version, 'entwurf'), ...werte, id: `g${version}` };
        daten[tabelle].push(neu);
        return { data: einzeln ? neu : [neu], error: null };
      }
      const ziel = optionen.updateTrifftNichts ? [] : passend();
      if (art === 'update') ziel.forEach((z) => Object.assign(z, werte, { updated_at: '2026-12-06T09:00:00+00:00' }));
      if (art === 'delete') daten[tabelle] = daten[tabelle].filter((z) => !ziel.includes(z));
      return { data: ziel.map((z) => ({ id: z.id, updated_at: z.updated_at })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (w: Zeile) => ((art = 'insert'), (werte = w), b),
      update: (w: Zeile) => ((art = 'update'), (werte = w), b),
      delete: () => ((art = 'delete'), b),
      eq: (k: string, v: unknown) => (filter.push([k, v]), b),
      order: () => b,
      range: () => b,
      maybeSingle: () => ((einzeln = true), b),
      single: () => ((einzeln = true), b),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => Promise.resolve(ausfuehren()).then(ok, fehler),
    };
    return b;
  };
  const rpc = (name: string, args: Zeile) => {
    vorgaenge.push({ art: 'rpc', tabelle: name, daten: args });
    return Promise.resolve({ data: { version: args.p_version, abgeloest: 2 }, error: null });
  };
  const ctx: Kontext = { db: { from, rpc }, benutzerId: 'u1', rollen: new Set(['admin']), heute: '2026-12-06', stichtag: new Date(2026, 11, 6, 12) };
  return { ctx, daten, vorgaenge };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};

describe('Vertragsgerüst: Katalog', () => {
  it('hat neun Werkzeuge, nur für Admins; schreibend nur Anlegen, Bearbeiten, Aktivieren, Verwerfen', () => {
    const namen = WERKZEUGE.filter((w) => w.name.startsWith('vertragsgeruest_'));
    expect(namen).toHaveLength(9);
    for (const w of namen) expect(w.rollen, w.name).toEqual(['admin']);
    expect(namen.filter((w) => w.schreibt).map((w) => w.name).sort()).toEqual([
      'vertragsgeruest_aktivieren', 'vertragsgeruest_bearbeiten', 'vertragsgeruest_entwurf_anlegen', 'vertragsgeruest_entwurf_verwerfen',
    ]);
    expect(werkzeug('vertragsgeruest_entwurf_verwerfen').zerstoerend).toBe(true);
  });

  it('nennt alle Platzhalter und lässt nur bekannte Bedingungen in der Vorschau zu', async () => {
    const { ctx } = attrappe();
    const b = (await werkzeug('vertragsgeruest_bausteine').ausfuehren({}, ctx)) as { platzhalter: { name: string }[] };
    expect(b.platzhalter.map((p) => p.name).sort()).toEqual(Object.keys(PLATZHALTER).sort());
    expect(pruefeEingabe({ bedingungen_an: ['haustiere'] }, werkzeug('vertragsgeruest_vorschau').eingabe).join()).toMatch(/erlaubt sind/);
    expect(pruefeEingabe({ bedingungen_an: ['lastschrift'] }, werkzeug('vertragsgeruest_vorschau').eingabe)).toEqual([]);
    expect(pruefeEingabe({}, werkzeug('vertragsgeruest_aktivieren').eingabe).join()).toMatch(/version: fehlt/);
  });
});

describe('Vertragsgerüst: lesen', () => {
  it('zeigt die aktive Fassung, einen Paragraphen und die Versionen', async () => {
    const { ctx } = attrappe();
    const ganz = (await werkzeug('vertragsgeruest_anzeigen').ausfuehren({}, ctx)) as { fassung: Zeile; pruefung: { fehler: string[] } };
    expect(ganz.fassung).toMatchObject({ version: 2, status: 'aktiv' });
    expect(ganz.fassung).not.toHaveProperty('inhalt');
    expect(ganz.pruefung.fehler).toEqual([]);
    const teil = (await werkzeug('vertragsgeruest_anzeigen').ausfuehren({ paragraph: 'kaution' }, ctx)) as { paragraph: { id: string } };
    expect(teil.paragraph.id).toBe('kaution');
    await expect(werkzeug('vertragsgeruest_anzeigen').ausfuehren({ entwurf: true }, ctx)).rejects.toThrow(/keinen offenen Entwurf/);
    const v = (await werkzeug('vertragsgeruest_versionen').ausfuehren({}, ctx)) as { aktive_version: number; entwurf_version: number | null };
    expect(v).toMatchObject({ aktive_version: 2, entwurf_version: null });
  });

  it('zeigt den Wortlaut mit Beispielwerten; Bedingungen schalten Teile an und aus', async () => {
    const { ctx } = attrappe();
    const vorschau = werkzeug('vertragsgeruest_vorschau');
    const ohne = (await vorschau.ausfuehren({ bedingungen_aus: ['befristet'] }, ctx)) as { text: string; version: number };
    const mit = (await vorschau.ausfuehren({ bedingungen_an: ['befristet'] }, ctx)) as { text: string };
    expect(ohne.version).toBe(2);
    expect(ohne.text.startsWith('Mietvertrag')).toBe(true);
    expect(mit.text.length).toBeGreaterThan(ohne.text.length);
    const teil = (await vorschau.ausfuehren({ paragraph: 'kaution' }, ctx)) as { text: string };
    expect(teil.text).toMatch(/^§ \d+ /);
    expect(teil.text).not.toContain('[Vertragsparteien]');
    await expect(vorschau.ausfuehren({ bedingungen_an: ['lastschrift'], bedingungen_aus: ['lastschrift'] }, ctx)).rejects.toThrow(/Gleichzeitig/);
  });
});

describe('Vertragsgerüst: schreiben', () => {
  it('legt einen Entwurf aus der aktiven Fassung an — nur einen und nur mit Recht', async () => {
    const { ctx, vorgaenge } = attrappe();
    const e = (await werkzeug('vertragsgeruest_entwurf_anlegen').ausfuehren({ notiz: ' Tierhaltung ' }, ctx)) as { grundlage: number; entwurf: Zeile };
    expect(e.grundlage).toBe(2);
    expect(vorgaenge[0]).toMatchObject({ art: 'insert', daten: { basis_version: 2, kanal: 'claude', notiz: 'Tierhaltung' } });
    expect(vorgaenge[0].daten).not.toHaveProperty('version');
    await expect(werkzeug('vertragsgeruest_entwurf_anlegen').ausfuehren({}, ctx)).rejects.toThrow(/schon einen Entwurf \(Version 3/);

    const ohne = attrappe({ ohneRecht: true });
    await expect(werkzeug('vertragsgeruest_entwurf_anlegen').ausfuehren({}, ohne.ctx)).rejects.toThrow(/kein Recht/);
    expect(ohne.vorgaenge).toEqual([]);
  });

  it('kehrt auf Wunsch zu einer abgelösten Fassung zurück', async () => {
    const { ctx, vorgaenge } = attrappe();
    await werkzeug('vertragsgeruest_entwurf_anlegen').ausfuehren({ von_version: 1 }, ctx);
    expect(vorgaenge[0].daten).toMatchObject({ basis_version: 1 });
  });

  it('bearbeitet den Entwurf mit Änderungen, nur wenn ihn niemand inzwischen geändert hat', async () => {
    const { ctx, vorgaenge, daten } = attrappe({ entwurf: fassung(3, 'entwurf') });
    const r = (await werkzeug('vertragsgeruest_bearbeiten').ausfuehren(
      { aenderungen: [{ aktion: 'kopf_setzen', titel: 'Wohnungsmietvertrag' }], notiz: 'Titel' },
      ctx,
    )) as { version: number; geaendert: { id: string }[]; vorher: Record<string, unknown> };
    expect(r.version).toBe(3);
    expect(r.geaendert.map((g) => g.id)).toEqual(['kopf']);
    expect(r.vorher).toEqual({ kopf: { titel: 'Mietvertrag', einleitung: 'wird folgender Mietvertrag vereinbart:' } });
    expect(vorgaenge[0].filter).toEqual([['id', 'g3'], ['updated_at', ZEIT]]);
    expect(daten.mietvertrag_gerueste.find((z) => z.version === 3)).toMatchObject({ notiz: 'Titel', inhalt: { titel: 'Wohnungsmietvertrag' } });
    // die aktive Fassung bleibt
    expect((daten.mietvertrag_gerueste.find((z) => z.version === 2)?.inhalt as { titel: string }).titel).toBe('Mietvertrag');
  });

  it('speichert nichts, was die Prüfung nicht besteht, und nennt Stelle und Grund', async () => {
    const { ctx, vorgaenge } = attrappe({ entwurf: fassung(3, 'entwurf') });
    const bearbeiten = werkzeug('vertragsgeruest_bearbeiten');
    await expect(bearbeiten.ausfuehren({ aenderungen: [{ aktion: 'absatz_aendern', id: 'gibtsnicht', text: 'x' }] }, ctx)).rejects.toThrow(/Änderung 1.*gibtsnicht/);
    const kaputt = { ...structuredClone(STARTGERUEST), titel: '' };
    await expect(bearbeiten.ausfuehren({ inhalt: kaputt }, ctx)).rejects.toThrow(/Nicht gespeichert.*titel/);
    const fremd = structuredClone(STARTGERUEST);
    fremd.paragraphen[0].absaetze[0].text = 'Ende am {{vertragsende}}';
    await expect(bearbeiten.ausfuehren({ inhalt: fremd }, ctx)).rejects.toThrow(/nur einen Wert, wenn „befristet“/);
    await expect(bearbeiten.ausfuehren({}, ctx)).rejects.toThrow(/entweder aenderungen oder inhalt/);
    await expect(bearbeiten.ausfuehren({ aenderungen: [{ aktion: 'kopf_setzen' }], inhalt: STARTGERUEST }, ctx)).rejects.toThrow(Fachfehler);
    expect(vorgaenge).toEqual([]);
  });

  it('meldet ein paralleles Ändern statt es zu überschreiben', async () => {
    const { ctx } = attrappe({ entwurf: fassung(3, 'entwurf'), updateTrifftNichts: true });
    await expect(
      werkzeug('vertragsgeruest_bearbeiten').ausfuehren({ aenderungen: [{ aktion: 'kopf_setzen', titel: 'Neu' }] }, ctx),
    ).rejects.toThrow(/inzwischen geändert/);
  });

  it('aktiviert nur den Entwurf mit der genannten Version und dem gesehenen Stand, über die RPC', async () => {
    const { ctx, vorgaenge } = attrappe({ entwurf: fassung(3, 'entwurf') });
    const aktivieren = werkzeug('vertragsgeruest_aktivieren');
    await expect(aktivieren.ausfuehren({ version: 2, stand: ZEIT }, ctx)).rejects.toThrow(/Version 3, nicht 2/);
    await expect(aktivieren.ausfuehren({ version: 3, stand: '2026-12-05T08:00:00+00:00' }, ctx)).rejects.toThrow(/nach der Vorschau noch geändert/);
    expect(vorgaenge).toEqual([]);
    const v = (await werkzeug('vertragsgeruest_vorschau').ausfuehren({}, ctx)) as { version: number; stand: string };
    const r = await aktivieren.ausfuehren({ version: v.version, stand: v.stand }, ctx);
    expect(r).toMatchObject({ aktiv: 3, abgeloest: 2, vorher: { aktive_version: 2 } });
    expect(vorgaenge).toEqual([{ art: 'rpc', tabelle: 'mietvertrag_geruest_aktivieren', daten: { p_version: 3, p_stand: ZEIT } }]);
  });

  it('ersetzt einen Entwurf, der die Prüfung nicht mehr besteht, mit vollständigem Inhalt', async () => {
    const { ctx, daten } = attrappe({ entwurf: fassung(3, 'entwurf', { format: 1, titel: 'alt', einleitung: '', paragraphen: [] }) });
    await expect(werkzeug('vertragsgeruest_bearbeiten').ausfuehren({ aenderungen: [{ aktion: 'kopf_setzen', titel: 'x' }] }, ctx)).rejects.toThrow(/besteht die Prüfung nicht/);
    const r = (await werkzeug('vertragsgeruest_bearbeiten').ausfuehren({ inhalt: structuredClone(STARTGERUEST) }, ctx)) as { stand: string; vorher: unknown };
    expect(r.vorher).toEqual({ ersetzt_fehlerhaft: true });
    expect(r.stand).toBe('2026-12-06T09:00:00+00:00');
    expect((daten.mietvertrag_gerueste.find((z) => z.version === 3)?.inhalt as { titel: string }).titel).toBe('Mietvertrag');
  });

  it('weist auf feste Verweise hin, wenn Paragraphen umgestellt werden', async () => {
    const { ctx } = attrappe({ entwurf: fassung(3, 'entwurf') });
    const r = (await werkzeug('vertragsgeruest_bearbeiten').ausfuehren({ aenderungen: [{ aktion: 'paragraph_verschieben', id: 'kaution', nach: null }] }, ctx)) as { hinweise: string[] };
    expect(r.hinweise.join(' ')).toMatch(/Feste Verweise/);
  });

  it('aktiviert keinen fehlerhaften Entwurf', async () => {
    const { ctx, vorgaenge } = attrappe({ entwurf: fassung(3, 'entwurf', { format: 1, titel: 'X', einleitung: '', paragraphen: [] }) });
    await expect(werkzeug('vertragsgeruest_aktivieren').ausfuehren({ version: 3, stand: ZEIT }, ctx)).rejects.toThrow(/Nicht gespeichert/);
    expect(vorgaenge).toEqual([]);
  });

  it('verwirft den Entwurf und gibt ihn fürs Protokoll zurück', async () => {
    const { ctx, daten } = attrappe({ entwurf: fassung(3, 'entwurf') });
    await expect(werkzeug('vertragsgeruest_entwurf_verwerfen').ausfuehren({ version: 2 }, ctx)).rejects.toThrow(/Version 3, nicht 2/);
    const r = (await werkzeug('vertragsgeruest_entwurf_verwerfen').ausfuehren({ version: 3 }, ctx)) as { geloescht: Zeile };
    expect(r.geloescht).toMatchObject({ version: 3 });
    expect(daten.mietvertrag_gerueste.map((z) => z.version)).toEqual([1, 2]);
  });
});
