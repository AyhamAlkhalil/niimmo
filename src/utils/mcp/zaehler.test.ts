// Zählerwerkzeuge des MCP-Servers (23.12.2026): richtiger Zähler, Berichtigen und Wechseln getrennt, nichts geraten.
import { describe, expect, it } from 'vitest';
import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import type { Kontext, Rolle } from '../../../supabase/functions/mcp/werkzeug.ts';
import { vertragszaehler } from '../../../supabase/functions/mcp/werkzeuge/zaehler.ts';

const E1 = '44444444-4444-4444-8444-444444444444';
const O1 = '55555555-5555-4555-8555-555555555555';
const V1 = '11111111-1111-4111-8111-111111111111';
const ALT = '66666666-6666-4666-8666-666666666666';
const NEU = '77777777-7777-4777-8777-777777777777';

type Zeile = Record<string, unknown>;
interface Schreiben { art: 'insert' | 'update' | 'rpc'; ziel: string; daten: Zeile }

const zaehler = (id: string, teil: Zeile = {}): Zeile => ({
  id, einheit_id: E1, immobilie_id: null, zaehler_typ: 'kaltwasser', nummer: '8 DEL23 4716', status: 'eingebaut', eingebaut_am: null, ausgebaut_am: null, ...teil,
});
const ablesung = (id: string, zaehlerId: string, datum: string, stand: number, teil: Zeile = {}): Zeile => ({
  id, einheit_id: E1, immobilie_id: null, zaehler_id: zaehlerId, zaehler_typ: 'kaltwasser', zaehler_nummer: null, stand, datum, quelle: 'manuell', mietvertrag_id: null, erstellt_am: `${datum}T10:00:00Z`, protokoll_pfad: null, ...teil,
});
/** Bennigsen, Einheit 5: Übergabe 17.04., Wechsel 18.04.2026 */
const GEWECHSELT = [zaehler(ALT, { status: 'ausgebaut', ausgebaut_am: '2026-04-18' }), zaehler(NEU, { nummer: '07 DWZ03 3147', eingebaut_am: '2026-04-18' })];

/** Kleine Datenbank im Speicher: filtert Lesezugriffe, merkt sich Schreibzugriffe */
function datenbank(tabellen: Record<string, Zeile[]>, antwort: (s: Schreiben) => { data?: unknown; error?: { message: string; code?: string; hint?: string } } = () => ({ data: null })) {
  const geschrieben: Schreiben[] = [];
  const schreibe = (s: Schreiben) => {
    geschrieben.push(s);
    const r = antwort(s);
    return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
  };
  const from = (ziel: string) => {
    const filter: ((z: Zeile) => boolean)[] = [];
    let einzeln = false;
    let schreiben: Schreiben | null = null;
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (daten: Zeile) => ((schreiben = { art: 'insert', ziel, daten }), b),
      update: (daten: Zeile) => ((schreiben = { art: 'update', ziel, daten }), b),
      eq: (k: string, v: unknown) => (filter.push((z) => z[k] === v), b),
      is: (k: string, v: unknown) => (filter.push((z) => (z[k] ?? null) === v), b),
      order: () => b, range: () => b, limit: () => b,
      maybeSingle: () => ((einzeln = true), b),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => {
        const p = schreiben ? schreibe(schreiben) : Promise.resolve().then(() => {
          const zeilen = (tabellen[ziel] ?? []).filter((z) => filter.every((f) => f(z)));
          return { data: einzeln ? zeilen[0] ?? null : zeilen, error: null };
        });
        return p.then(ok, fehler);
      },
    };
    return b;
  };
  return { db: { from, rpc: (ziel: string, daten: Zeile) => schreibe({ art: 'rpc', ziel, daten }) }, geschrieben };
}
const basis = (z: Zeile[], a: Zeile[] = []) => ({
  einheiten: [{ id: E1, immobilie_id: O1, kaltwasser_zaehler: '07 DWZ03 3147', kaltwasser_stand_aktuell: 34.2, kaltwasser_stand_datum: '2026-12-22' }],
  immobilien: [{ id: O1, zaehlerarten_einheiten: ['kaltwasser', 'strom'], hausanschluss_zweiter_zaehler: [] }],
  zaehler: z, zaehlerstand_historie: a, mietvertrag: [{ id: V1, einheit_id: E1, kaltwasser_einzug: null }],
});
const ctx = (db: unknown, rollen: Rolle[] = ['admin']): Kontext => ({ db, benutzerId: 'u1', rollen: new Set(rollen), heute: '2026-12-23', stichtag: new Date(2026, 11, 23, 12) });
const rufe = (name: string, eingabe: Zeile, db: unknown) => WERKZEUGE.find((w) => w.name === name)!.ausfuehren(eingabe, ctx(db)) as Promise<Zeile>;

describe('zaehlerstand_erfassen', () => {
  it('schreibt nur die Ablesung am eingebauten Zähler — Stand und Nummer der Einheit zieht die Datenbank nach', async () => {
    const { db, geschrieben } = datenbank(basis(GEWECHSELT));
    const r = await rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 40 }, db);
    expect(geschrieben).toEqual([{ art: 'insert', ziel: 'zaehlerstand_historie', daten: {
      einheit_id: E1, zaehler_typ: 'kaltwasser', zaehler_id: NEU, stand: 40, datum: '2026-12-23', quelle: 'manuell', erstellt_von: 'u1',
    } }]);
    expect(r).toMatchObject({ neu: true, zaehler_id: NEU, aktuell: { stand: 34.2 } });
  });

  it('ordnet eine nachgetragene Ablesung dem damals eingebauten Zähler zu', async () => {
    const { db, geschrieben } = datenbank(basis(GEWECHSELT));
    await rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 198.01, datum: '2026-04-17' }, db);
    expect(geschrieben[0].daten).toMatchObject({ zaehler_id: ALT, datum: '2026-04-17' });
  });

  it('fragt am Wechseltag nach dem Zähler, statt zu raten', async () => {
    const { db, geschrieben } = datenbank(basis(GEWECHSELT));
    await expect(rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 1, datum: '2026-04-18' }, db)).rejects.toThrow(new RegExp(`${ALT}.*${NEU}`));
    expect(geschrieben).toEqual([]);
  });

  it('lehnt einen Zähler von einem anderen Platz ab', async () => {
    const { db } = datenbank(basis(GEWECHSELT));
    await expect(rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 1, zaehler_id: V1 }, db)).rejects.toThrow(/gehört nicht zu diesem Platz/);
  });

  it('meldet einen kleineren Stand nur gegen denselben Zähler, nicht gegen den alten', async () => {
    const a = [ablesung('a1', ALT, '2026-04-17', 198.01), ablesung('a2', NEU, '2026-12-01', 30)];
    const { db } = datenbank(basis(GEWECHSELT, a));
    expect((await rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 40 }, db)).hinweis).toBeUndefined();
    expect((await rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 20 }, db)).hinweis).toMatch(/kleiner als der vom 01\.12\.2026/);
  });

  it('ein zweiter gleicher Aufruf ist kein Fehler und legt nichts doppelt an', async () => {
    const { db } = datenbank(basis(GEWECHSELT), () => ({ error: { message: 'zaehlerstand_historie_ohne_dubletten', code: '23505' } }));
    expect(await rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 40 }, db)).toMatchObject({ ok: true, neu: false });
  });
});

describe('zaehlernummer_aendern und zaehler_wechseln', () => {
  it('eine andere Schreibweise geht ohne Rückfrage, eine neue Nummer nicht', async () => {
    const { db, geschrieben } = datenbank(basis([zaehler(ALT)]), () => ({ data: { geaendert: true, nummer: '8DEL234716' } }));
    await rufe('zaehlernummer_aendern', { einheit_id: E1, zaehler: 'kaltwasser', nummer: '8DEL234716' }, db);
    expect(geschrieben).toEqual([{ art: 'rpc', ziel: 'zaehlernummer_korrigieren', daten: { p_zaehler_id: ALT, p_nummer: '8DEL234716', p_zusammenfuehren: false } }]);
    await expect(rufe('zaehlernummer_aendern', { einheit_id: E1, zaehler: 'kaltwasser', nummer: 'NEU-1' }, db)).rejects.toThrow(/zaehler_wechseln/);
    expect(geschrieben).toHaveLength(1);
    await rufe('zaehlernummer_aendern', { einheit_id: E1, zaehler: 'kaltwasser', nummer: 'NEU-1', derselbe_zaehler: true }, db);
    expect(geschrieben).toHaveLength(2);
  });

  it('eine Nummer lässt sich nicht löschen', async () => {
    const { db } = datenbank(basis([zaehler(ALT)]));
    await expect(rufe('zaehlernummer_aendern', { einheit_id: E1, zaehler: 'kaltwasser', nummer: '  ' }, db)).rejects.toThrow(/nicht löschen/);
  });

  it('führt zwei Zähler nie selbst zusammen', async () => {
    const { db } = datenbank(basis([zaehler(ALT)]), () => ({ data: { konflikt: 'nummer_vorhanden', nummer: 'NEU-1', ablesungen: 3 } }));
    await expect(rufe('zaehlernummer_aendern', { einheit_id: E1, zaehler: 'kaltwasser', nummer: 'NEU-1', derselbe_zaehler: true }, db)).rejects.toThrow(/entscheidet ein Admin/);
  });

  it('Wechsel gibt Tag und Stände weiter und sagt, wenn einer fehlt', async () => {
    const { db, geschrieben } = datenbank(basis([zaehler(ALT)]), () => ({ data: { zaehler_id: NEU, alter_zaehler_id: ALT } }));
    const r = await rufe('zaehler_wechseln', { einheit_id: E1, zaehler: 'kaltwasser', neue_nummer: 'NEU-1', gewechselt_am: '2026-04-18', anfangsstand_neu: 0.05 }, db);
    expect(geschrieben[0]).toEqual({ art: 'rpc', ziel: 'zaehler_wechseln', daten: {
      p_zaehler_id: ALT, p_neue_nummer: 'NEU-1', p_datum: '2026-04-18', p_ausbaustand: null, p_einbaustand: 0.05, p_spaetere_umhaengen: false,
    } });
    expect(r.hinweis).toMatch(/Endstand des alten Zählers fehlt/);
  });

  it('derselbe Wechsel ein zweites Mal ändert nichts, spätere Ablesungen am alten Zähler sperren', async () => {
    const schon = datenbank(basis(GEWECHSELT));
    expect(await rufe('zaehler_wechseln', { einheit_id: E1, zaehler: 'kaltwasser', neue_nummer: '07DWZ033147', gewechselt_am: '2026-04-18' }, schon.db)).toMatchObject({ geaendert: false });
    expect(schon.geschrieben).toEqual([]);
    const spaeter = datenbank(basis([zaehler(ALT)]), () => ({ data: { konflikt: 'spaetere_ablesungen', ablesungen: [{ datum: '2026-12-22', stand: 64.056 }] } }));
    await expect(rufe('zaehler_wechseln', { einheit_id: E1, zaehler: 'kaltwasser', neue_nummer: 'NEU-1', gewechselt_am: '2026-05-08' }, spaeter.db)).rejects.toThrow(/22\.12\.2026 64\.056/);
  });

  it('reicht Stände zu einem schon erfassten Wechsel am alten Zähler nach', async () => {
    const { db, geschrieben } = datenbank(basis(GEWECHSELT), () => ({ data: { zaehler_id: NEU, alter_zaehler_id: ALT } }));
    const r = await rufe('zaehler_wechseln', { einheit_id: E1, zaehler: 'kaltwasser', neue_nummer: '07DWZ033147', gewechselt_am: '2026-04-18', endstand_alt: 198.02 }, db);
    expect(geschrieben).toHaveLength(1);
    expect(geschrieben[0]).toMatchObject({ ziel: 'zaehler_wechseln', daten: { p_zaehler_id: ALT, p_ausbaustand: 198.02, p_einbaustand: null } });
    expect(r).toMatchObject({ geaendert: true, zaehler_id: NEU, alter_zaehler_id: ALT });
  });

  it('gibt die Meldung der Datenbank weiter, auch mit Hinweiscode', async () => {
    const { db } = datenbank(basis([zaehler(ALT)]), () => ({ error: { message: 'Zähler 8 DEL23 wurde am 18.04.2026 ausgebaut.', code: 'P0001', hint: 'ZAEHLER_ZEITRAUM' } }));
    await expect(rufe('zaehlerstand_erfassen', { einheit_id: E1, zaehler: 'kaltwasser', stand: 1 }, db)).rejects.toThrow(/ausgebaut/);
  });
});

describe('Ein- und Auszugsstände', () => {
  it('vertragszaehlerstand_setzen ist nur für Admins und verlangt das Ablesedatum', () => {
    const w = WERKZEUGE.find((x) => x.name === 'vertragszaehlerstand_setzen')!;
    expect(w.rollen).toEqual(['admin']);
    expect(w.eingabe.required).toContain('abgelesen_am');
  });

  it('nimmt den am Ablesetag eingebauten Zähler und nennt den bisherigen Wert', async () => {
    const tabellen = basis(GEWECHSELT);
    tabellen.mietvertrag = [{ id: V1, einheit_id: E1, kaltwasser_einzug: 198 as never }];
    const { db, geschrieben } = datenbank(tabellen, () => ({ data: { ablesung_id: 'neu' } }));
    const r = await rufe('vertragszaehlerstand_setzen', { mietvertrag_id: V1, zaehler: 'kaltwasser', anlass: 'einzug', stand: 198.01, abgelesen_am: '2026-04-17' }, db);
    expect(geschrieben[0].daten).toEqual({ p_vertrag_id: V1, p_typ: 'kaltwasser', p_anlass: 'einzug', p_stand: 198.01, p_datum: '2026-04-17', p_zaehler_id: ALT });
    expect(r.vorher).toMatchObject({ stand: 198, abgelesen_am: null });
  });

  it('rechnet den Verbrauch eines Vertrags über den Zählerwechsel und nennt sonst den Grund', () => {
    const einzug = ablesung('a1', ALT, '2026-04-17', 198.01, { quelle: 'Übergabe (Einzug)', mietvertrag_id: V1, protokoll_pfad: 'p.pdf' });
    const lauf = [einzug, ablesung('a2', NEU, '2026-04-18', 0.05), ablesung('a3', NEU, '2026-12-22', 34.2)];
    const v = { id: V1, kaltwasser_einzug: 198.01 };
    const [kw] = vertragszaehler(v, null, GEWECHSELT as never, lauf as never, '2026-12-23');
    expect(kw).toMatchObject({ art: 'kaltwasser', einzug: { stand: 198.01, abgelesen_am: '2026-04-17', herkunft: 'Übergabeprotokoll Einzug' }, verbrauch: 34.15, zaehlerwechsel: 1 });
    // Ohne den Einzugsstand gibt es keinen Verbrauch — kein späterer Stand springt ein
    const [ohne] = vertragszaehler({ id: V1, kaltwasser_einzug: null }, null, GEWECHSELT as never, lauf.slice(1) as never, '2026-12-23');
    expect(ohne).toMatchObject({ einzug: null, verbrauch: null, nicht_berechenbar: ['Einzugsstand nicht erfasst'] });
  });
});

describe('Ablesungen korrigieren und löschen', () => {
  const eine = () => basis(GEWECHSELT, [ablesung(V1, ALT, '2026-07-03', 7912)]);
  it('korrigiert Tag oder Zähler, aber keinen Tag in der Zukunft', async () => {
    const { db, geschrieben } = datenbank(eine(), () => ({ data: [{ id: V1 }] }));
    await expect(rufe('ablesung_korrigieren', { ablesung_id: V1, datum: '2027-01-01' }, db)).rejects.toThrow(/Zukunft/);
    expect(await rufe('ablesung_korrigieren', { ablesung_id: V1, datum: '2026-01-31' }, db)).toMatchObject({ vorher: { datum: '2026-07-03', zaehler_id: ALT } });
    expect(geschrieben).toEqual([{ art: 'update', ziel: 'zaehlerstand_historie', daten: { datum: '2026-01-31' } }]);
  });
  it('löscht über die Datenbankfunktion, nur als Admin und als zerstörend markiert', async () => {
    const w = WERKZEUGE.find((x) => x.name === 'ablesung_loeschen')!;
    expect(w.rollen).toEqual(['admin']);
    expect(w.zerstoerend).toBe(true);
    const { db, geschrieben } = datenbank(eine(), () => ({ data: { geloescht: true } }));
    await rufe('ablesung_loeschen', { ablesung_id: V1 }, db);
    expect(geschrieben).toEqual([{ art: 'rpc', ziel: 'zaehlerablesung_loeschen', daten: { p_ablesung_id: V1 } }]);
  });
});
