import { describe, expect, it } from 'vitest';
import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { pruefeEingabe } from '../../../supabase/functions/mcp/eingabe.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { hausangabenNeu } from '../../../supabase/functions/mcp/werkzeuge/stammdaten.ts';

// Stammdaten über Claude (04.12.2026): Hausangaben, Einheit, Darlehen, Marktdaten, Indexmiete und der Zugang der
// Betriebskostenabrechnung. Die Attrappe hält die Tabellen im Speicher; jeder Schreibvorgang landet in `schreib`.

type Zeile = Record<string, unknown>;
interface Schreibvorgang {
  art: 'insert' | 'upsert' | 'update' | 'delete' | 'rpc';
  tabelle: string;
  zeilen: Zeile[];
  optionen?: unknown;
}

const STICHTAG = new Date(2026, 11, 4, 12);
const HEUTE = '2026-12-04';

const HAUS = {
  id: 'o1', name: 'Objekt Test', heizungsart: 'zentral', warmwasser: 'zentral', heizkosten_schluessel: '70/30', schliessanlage_art: 'zentral',
  gemeinschaftseinrichtungen: ['Waschkeller'], gesamtwohnflaeche: 300, energieausweis_typ: 'verbrauch', energie_kennwert: 120,
  energietraeger: 'Erdgas', energieausweis_gueltig_bis: '2030-01-01', energieeffizienzklasse: 'D',
};

function grunddaten(): Record<string, Zeile[]> {
  return structuredClone({
    immobilien: [HAUS, { id: 'o2', name: 'Zweites Objekt' }],
    einheiten: [{ id: 'e1', immobilie_id: 'o1', bezeichnung: 'Whg. 1', etage: 'EG', qm: 60, nebenraeume: null, einbaukueche: false, soll_miete: 600 }],
    darlehen: [{ id: 'd1', bezeichnung: 'KfW Altbau', bank: 'KfW', darlehensbetrag: 100000, restschuld: 50000, restschuld_stichtag: '2026-01-01' }],
    darlehen_immobilien: [{ darlehen_id: 'd1', immobilie_id: 'o1' }],
    darlehen_zahlungen: [{ id: 'dz1', darlehen_id: 'd1' }, { id: 'dz2', darlehen_id: 'd1' }],
    marktdaten: [
      { typ: 'vpi', stichtag: '2023-01-01', wert: 100, quelle: 'Destatis (2020=100)' },
      { typ: 'vpi', stichtag: '2025-06-01', wert: 105, quelle: 'Destatis (2020=100)' },
      { typ: 'vpi', stichtag: '2026-09-01', wert: 110, quelle: 'Destatis (2020=100)' },
      { typ: 'basiszinssatz', stichtag: '2026-07-01', wert: 1.27, quelle: 'Bundesbank' },
    ],
    aktuelle_marktdaten: [
      { typ: 'vpi', stichtag: '2026-09-01', wert: '110', quelle: 'Destatis (2020=100)' },
      { typ: 'basiszinssatz', stichtag: '2026-12-01', wert: '1.27', quelle: 'Bundesbank' },
    ],
    mietvertrag: [
      {
        id: 'v1', kaltmiete: 1000, betriebskosten: 200, start_datum: '2023-01-01', ende_datum: null, kuendigungsdatum: null,
        letzte_mieterhoehung_am: null, mietanpassung_art: 'index', index_basis_monat: null,
      },
      {
        id: 'v2', kaltmiete: 800, betriebskosten: 150, start_datum: '2023-01-01', ende_datum: null, kuendigungsdatum: null,
        letzte_mieterhoehung_am: null, mietanpassung_art: 'staffel', index_basis_monat: null,
      },
    ],
    mieterhoehungen: [],
    nebenkosten_abrechnungen: [
      { id: 'n1', mietvertrag_id: 'v1', abrechnungsjahr: 2025, saldo: 120.5, pdf_erstellt_am: '2026-11-20T10:00:00Z', post_zugestellt_am: null, erstmals_mitgeteilt_am: null, fristgerechter_saldo: null },
      { id: 'n2', mietvertrag_id: 'v2', abrechnungsjahr: 2025, saldo: -30, pdf_erstellt_am: null, post_zugestellt_am: null, erstmals_mitgeteilt_am: null, fristgerechter_saldo: null },
    ],
  });
}

let laufendeId = 0;

function attrappe(
  aendern: (daten: Record<string, Zeile[]>) => void = () => {},
  rpcAntwort: (name: string, args: Zeile) => { data: unknown; error: unknown } = () => ({ data: { status: 'zugestimmt', nachberechnete_monate: 0 }, error: null }),
  // Tabellen, in denen RLS jeden Schreibvorgang still verweigert: 0 Zeilen, kein Fehler
  gesperrt: readonly string[] = [],
) {
  const daten = grunddaten();
  aendern(daten);
  const schreib: Schreibvorgang[] = [];

  const from = (tabelle: string) => {
    const filter: ((z: Zeile) => boolean)[] = [];
    let aktion: { art: 'select' | 'insert' | 'upsert' | 'update' | 'delete'; werte?: Zeile | Zeile[]; optionen?: { onConflict?: string } } = { art: 'select' };
    const tab = () => (daten[tabelle] ??= []);

    const ausfuehren = (): Zeile[] => {
      const passt = (z: Zeile) => filter.every((f) => f(z));
      if (aktion.art !== 'select' && gesperrt.includes(tabelle)) return [];
      switch (aktion.art) {
        case 'select':
          return tab().filter(passt).map((z) => structuredClone(z));
        case 'insert': {
          const neu = (aktion.werte as Zeile[]).map((z) => ({ id: `neu${++laufendeId}`, ...z }));
          tab().push(...neu);
          schreib.push({ art: 'insert', tabelle, zeilen: neu });
          return neu;
        }
        case 'upsert': {
          const spalten = (aktion.optionen?.onConflict ?? 'id').split(',');
          const ergebnis = (aktion.werte as Zeile[]).map((z) => {
            const vorhanden = tab().find((x) => spalten.every((s) => x[s] === z[s]));
            if (vorhanden) return Object.assign(vorhanden, z);
            tab().push({ ...z });
            return z;
          });
          schreib.push({ art: 'upsert', tabelle, zeilen: aktion.werte as Zeile[], optionen: aktion.optionen });
          return ergebnis;
        }
        case 'update': {
          const treffer = tab().filter(passt);
          for (const z of treffer) Object.assign(z, aktion.werte);
          schreib.push({ art: 'update', tabelle, zeilen: treffer.map((z) => ({ id: z.id, ...(aktion.werte as Zeile) })) });
          return treffer;
        }
        case 'delete': {
          const treffer = tab().filter(passt);
          daten[tabelle] = tab().filter((z) => !passt(z));
          schreib.push({ art: 'delete', tabelle, zeilen: treffer });
          return treffer;
        }
      }
    };

    const b: Record<string, unknown> = {};
    Object.assign(b, {
      select: () => b,
      order: () => b,
      range: () => b,
      eq: (k: string, v: unknown) => (filter.push((z) => z[k] === v), b),
      in: (k: string, v: unknown[]) => (filter.push((z) => v.includes(z[k])), b),
      insert: (werte: Zeile | Zeile[]) => ((aktion = { art: 'insert', werte: Array.isArray(werte) ? werte : [werte] }), b),
      upsert: (werte: Zeile[], optionen?: { onConflict?: string }) => ((aktion = { art: 'upsert', werte, optionen }), b),
      update: (werte: Zeile) => ((aktion = { art: 'update', werte }), b),
      delete: () => ((aktion = { art: 'delete' }), b),
      maybeSingle: () => Promise.resolve({ data: ausfuehren()[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: ausfuehren()[0] ?? null, error: null }),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => Promise.resolve({ data: ausfuehren(), error: null }).then(ok, fehler),
    });
    return b;
  };

  const rpc = (name: string, args: Zeile) => {
    schreib.push({ art: 'rpc', tabelle: name, zeilen: [args] });
    return Promise.resolve(rpcAntwort(name, args));
  };

  return { db: { from, rpc }, daten, schreib };
}

const ctx = (db: unknown): Kontext => ({ db, benutzerId: 'u1', rollen: new Set(['admin']), heute: HEUTE, stichtag: STICHTAG });
const werkzeug = (name: string) => WERKZEUGE.find((w) => w.name === name)!;
const rufe = (name: string, e: Record<string, unknown>, a = attrappe()) => werkzeug(name).ausfuehren(e, ctx(a.db)) as Promise<Record<string, unknown>>;

describe('Stammdaten: Katalog', () => {
  it('sind nur für Admins; lesend nur Anzeige und Rechner, zerstörend nur Darlehen löschen', () => {
    const lesend = ['marktdaten_anzeigen', 'indexmiete_berechnen'];
    const namen = [
      'objekt_aendern', 'einheit_aendern', 'darlehen_anlegen', 'darlehen_objekte_setzen', 'darlehen_loeschen', 'marktdaten_korrigieren',
      'indexanpassung_erfassen', 'bka_zugang_bestaetigen', ...lesend,
    ];
    for (const name of namen) {
      const w = werkzeug(name);
      expect(w, name).toBeDefined();
      expect(w.rollen).toEqual(['admin']);
      expect(w.schreibt, name).toBe(!lesend.includes(name));
      expect(!!w.zerstoerend, name).toBe(name === 'darlehen_loeschen');
    }
  });

  it('nimmt keine Kontonummer an', () => {
    const felder = Object.keys(werkzeug('darlehen_anlegen').eingabe.properties ?? {});
    expect(felder).not.toContain('kontonummer');
  });
});

describe('Hausangaben', () => {
  const alt = { ...HAUS, gemeinschaftseinrichtungen: ['Waschkeller'] };

  it('leert Warmwasser ohne Zentralheizung und die Ausweiswerte ohne Ausweis, wie die App', () => {
    expect(hausangabenNeu(alt, { heizungsart: 'etage' })).toMatchObject({ heizungsart: 'etage', warmwasser: null });
    expect(hausangabenNeu(alt, { energieausweis_typ: 'keiner' })).toMatchObject({
      energieausweis_typ: null, energie_kennwert: null, energietraeger: null, energieeffizienzklasse: null,
      // bleibt wie in der App stehen
      energieausweis_gueltig_bis: '2030-01-01',
    });
  });

  it('übernimmt nicht genannte Felder, entdoppelt Einrichtungen und leert eine leere Liste', () => {
    const neu = hausangabenNeu(alt, { gemeinschaftseinrichtungen: [' Hof ', 'Hof', 'Trockenraum'] });
    expect(neu).toMatchObject({ heizungsart: 'zentral', warmwasser: 'zentral', gemeinschaftseinrichtungen: ['Hof', 'Trockenraum'], energie_kennwert: 120 });
    expect(hausangabenNeu(alt, { gemeinschaftseinrichtungen: [] }).gemeinschaftseinrichtungen).toBeNull();
    expect(hausangabenNeu({ ...alt, heizkosten_schluessel: null }, {}).heizkosten_schluessel).toBe('70/30');
  });

  it('objekt_aendern schreibt alle Angaben in einem Update, meldet den alten Stand und warum ein Feld leer bleibt', async () => {
    const a = attrappe();
    const r = await rufe('objekt_aendern', { immobilie_id: 'o1', heizungsart: 'etage', warmwasser: 'zentral' }, a);
    expect(a.schreib).toHaveLength(1);
    expect(a.schreib[0]).toMatchObject({ art: 'update', tabelle: 'immobilien', zeilen: [{ id: 'o1', heizungsart: 'etage', warmwasser: null }] });
    expect(r.vorher).toMatchObject({ heizungsart: 'zentral', warmwasser: 'zentral' });
    expect(r.hinweise).toEqual([expect.stringContaining('Warmwasser gilt nur')]);
    await expect(rufe('objekt_aendern', { immobilie_id: 'o1' })).rejects.toThrow('Keine Änderung');
  });
});

describe('einheit_aendern', () => {
  it('schreibt Lage nach etage, leeren Text als null, Beträge auf den Cent, und meldet nur die geänderten Felder vorher', async () => {
    const a = attrappe();
    const r = await rufe('einheit_aendern', { einheit_id: 'e1', lage: '1. OG links', nebenraeume: '  ', soll_miete: 612.345 }, a);
    expect(a.schreib[0].zeilen[0]).toEqual({ id: 'e1', etage: '1. OG links', nebenraeume: null, soll_miete: 612.35 });
    expect(r.vorher).toEqual({ etage: 'EG', nebenraeume: null, soll_miete: 600 });
  });

  it('lehnt einen Aufruf ohne Änderung ab', async () => {
    await expect(rufe('einheit_aendern', { einheit_id: 'e1' })).rejects.toThrow(Fachfehler);
  });
});

describe('Darlehen', () => {
  it('legt an wie die App (Betrag 0 als Vorgabe) und ordnet die Objekte zu', async () => {
    const a = attrappe();
    const r = await rufe('darlehen_anlegen', { bezeichnung: ' Sparkasse Neubau ', restschuld: 80000, restschuld_stichtag: '2026-11-30', immobilie_ids: ['o1', 'o2'] }, a);
    expect(a.schreib[0]).toMatchObject({ art: 'insert', tabelle: 'darlehen', zeilen: [{ bezeichnung: 'Sparkasse Neubau', darlehensbetrag: 0, restschuld: 80000 }] });
    expect(a.schreib[0].zeilen[0]).not.toHaveProperty('kontonummer');
    expect(a.schreib[1]).toMatchObject({ art: 'insert', tabelle: 'darlehen_immobilien', zeilen: [{ immobilie_id: 'o1' }, { immobilie_id: 'o2' }] });
    expect(r.objekte).toEqual(['o1', 'o2']);
  });

  it('verlangt Restschuld und Stichtag zusammen, kennt jedes Objekt und legt eine Bezeichnung nicht doppelt an', async () => {
    await expect(rufe('darlehen_anlegen', { bezeichnung: 'X', restschuld: 1000 })).rejects.toThrow('Restschuld und Stichtag');
    await expect(rufe('darlehen_anlegen', { bezeichnung: 'X', immobilie_ids: ['o9'] })).rejects.toThrow('Unbekannte Objekte: o9');
    await expect(rufe('darlehen_anlegen', { bezeichnung: 'KfW Altbau' })).rejects.toThrow('besteht schon');
    await expect(rufe('darlehen_anlegen', { bezeichnung: 'X', start_datum: '2026-01-01', ende_datum: '2025-01-01' })).rejects.toThrow('vor dem Beginn');
  });

  it('setzt die Objekte als Unterschied: erst einfügen, dann entfernen', async () => {
    const a = attrappe();
    const r = await rufe('darlehen_objekte_setzen', { darlehen_id: 'd1', immobilie_ids: ['o2'] }, a);
    expect(a.schreib.map((s) => `${s.art}:${s.zeilen.map((z) => z.immobilie_id).join()}`)).toEqual(['insert:o2', 'delete:o1']);
    expect(r).toMatchObject({ objekte: ['o2'], vorher: { objekte: ['o1'] } });
  });

  it('löscht ein Darlehen mit Zahlungen nur mit ausdrücklicher Zusage und nennt die Anzahl', async () => {
    await expect(rufe('darlehen_loeschen', { darlehen_id: 'd1' })).rejects.toThrow('2 Zahlungen');
    const a = attrappe();
    const r = await rufe('darlehen_loeschen', { darlehen_id: 'd1', auch_mit_zahlungen: true }, a);
    expect(a.schreib).toEqual([expect.objectContaining({ art: 'delete', tabelle: 'darlehen' })]);
    expect(r.geloescht).toMatchObject({ bezeichnung: 'KfW Altbau', objekte: ['o1'], zahlungen_mitgeloescht: 2 });
  });
});

describe('Marktdaten', () => {
  it('zeigt Basiszins und VPI als Zahl und auf Wunsch die VPI-Reihe mit Basisjahr', async () => {
    const r = await rufe('marktdaten_anzeigen', { vpi_von: '2025-01' });
    expect(r.basiszinssatz_prozent).toEqual({ wert: 1.27, stichtag: '2026-12-01', quelle: 'Bundesbank' });
    expect(r.vpi_reihe).toEqual([{ monat: '2025-06', wert: 105 }, { monat: '2026-09', wert: 110 }]);
    expect(r.vpi_basisjahr).toBe(2020);
  });

  it('schreibt den Basiszins für jeden Monatsersten des laufenden Halbjahrs als manuelle Korrektur', async () => {
    const a = attrappe();
    const r = await rufe('marktdaten_korrigieren', { typ: 'basiszinssatz', wert: 1.52 }, a);
    expect(r.stichtage).toEqual(['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
    expect(a.schreib[0]).toMatchObject({ art: 'upsert', tabelle: 'marktdaten', optionen: { onConflict: 'typ,stichtag' } });
    expect(a.schreib[0].zeilen.every((z) => z.quelle === 'Manuelle Korrektur' && z.wert === 1.52)).toBe(true);
    expect(r.vorher).toMatchObject([{ stichtag: '2026-07-01', wert: 1.27, quelle: 'Bundesbank' }]);
  });

  it('verlangt beim VPI den Bezugsmonat, nicht in der Zukunft, und im Bereich', async () => {
    await expect(rufe('marktdaten_korrigieren', { typ: 'vpi', wert: 126.6 })).rejects.toThrow('Bezugsmonat');
    await expect(rufe('marktdaten_korrigieren', { typ: 'vpi', wert: 126.6, vpi_monat: '2027-01' })).rejects.toThrow('Zukunft');
    await expect(rufe('marktdaten_korrigieren', { typ: 'vpi', wert: 20, vpi_monat: '2026-10' })).rejects.toThrow('zwischen 50 und 300');
    await expect(rufe('marktdaten_korrigieren', { typ: 'basiszinssatz', wert: 1, vpi_monat: '2026-10' })).rejects.toThrow('nur beim VPI');
    const a = attrappe();
    await rufe('marktdaten_korrigieren', { typ: 'vpi', wert: 126.6, vpi_monat: '2026-10' }, a);
    expect(a.schreib[0].zeilen).toEqual([expect.objectContaining({ typ: 'vpi', stichtag: '2026-10-01', wert: 126.6 })]);
  });
});

describe('Indexmiete', () => {
  it('rechnet vom Mietbeginn bis zum jüngsten Index und nennt frühesten und tatsächlichen Wirksamkeitstag', async () => {
    const r = await rufe('indexmiete_berechnen', { mietvertrag_id: 'v1' });
    expect(r).toMatchObject({
      basis: { monat: '2023-01', vpi: 100, herkunft: 'mietbeginn' },
      neu: { monat: '2026-09', vpi: 110 },
      hoechste_neue_kaltmiete: 1100,
      erhoehung_euro: 100,
      fruehestens_wirksam: '2024-01-01',
      wirksam_ab: '2027-02-01',
      erfassbar: true,
      hinderungsgrund: null,
    });
  });

  it('nimmt den neuen Stand der letzten wirksamen Indexanpassung als Basis und rechnet die Sperrfrist von ihr', async () => {
    const a = attrappe((d) => {
      d.mieterhoehungen.push({ mietvertrag_id: 'v1', begruendungsart: 'index', status: 'wirksam', wirksam_ab: '2026-01-01', index_neu_monat: '2025-06-01' });
    });
    const r = await rufe('indexmiete_berechnen', { mietvertrag_id: 'v1' }, a);
    expect(r).toMatchObject({ basis: { monat: '2025-06', herkunft: 'vorgang' }, fruehestens_wirksam: '2027-01-01', erfassbar: true });
  });

  it('meldet Staffelmiete und eine schon vereinbarte Erhöhung als Hinderungsgrund', async () => {
    expect((await rufe('indexmiete_berechnen', { mietvertrag_id: 'v2' })).hinderungsgrund).toMatch(/Staffelmiete/);
    const a = attrappe((d) => {
      d.mieterhoehungen.push({ mietvertrag_id: 'v1', begruendungsart: 'vereinbarung', status: 'zugestimmt', wirksam_ab: '2027-01-01', index_neu_monat: null });
    });
    expect((await rufe('indexmiete_berechnen', { mietvertrag_id: 'v1' }, a)).hinderungsgrund).toMatch(/schon eine Erhöhung vereinbart/);
    await expect(rufe('indexanpassung_erfassen', { mietvertrag_id: 'v1', zugang_am: HEUTE }, a)).rejects.toThrow('schon eine Erhöhung vereinbart');
  });

  it('verlangt einen Basismonat, wenn die Miete ohne Indexanpassung geändert wurde', async () => {
    const a = attrappe((d) => {
      d.mietvertrag[0].letzte_mieterhoehung_am = '2024-05-01';
    });
    await expect(rufe('indexmiete_berechnen', { mietvertrag_id: 'v1' }, a)).rejects.toThrow('basis_monat');
    const r = await rufe('indexmiete_berechnen', { mietvertrag_id: 'v1', basis_monat: '2025-06' }, a);
    expect(r).toMatchObject({ basis: { monat: '2025-06', herkunft: 'angegeben' }, hoechste_neue_kaltmiete: 1047.61 });
  });

  it('erfasst den Vorgang wie der Rechner der App und lässt ihn über die RPC zustimmen', async () => {
    const a = attrappe();
    const r = await rufe('indexanpassung_erfassen', { mietvertrag_id: 'v1', zugang_am: '2026-12-01', neue_kaltmiete: 1090 }, a);
    expect(a.schreib[0]).toMatchObject({
      art: 'insert', tabelle: 'mieterhoehungen',
      zeilen: [{
        mietvertrag_id: 'v1', verlangt_am: '2026-12-01', wirksam_ab: '2027-02-01', alte_kaltmiete: 1000, neue_kaltmiete: 1090,
        alte_betriebskosten: 200, neue_betriebskosten: 200, begruendungsart: 'index', status: 'verlangt',
        index_alt_monat: '2023-01-01', index_alt_wert: 100, index_neu_monat: '2026-09-01', index_neu_wert: 110,
      }],
    });
    expect(String(a.schreib[0].zeilen[0].begruendung_text)).toMatch(/§ 557b BGB.*2020 = 100/);
    expect(a.schreib[1]).toMatchObject({ art: 'rpc', tabelle: 'mieterhoehung_zustimmen', zeilen: [{ p_mieterhoehung_id: a.schreib[0].zeilen[0].id }] });
    expect(r).toMatchObject({ ok: true, wirksam_ab: '2027-02-01', sofort_uebernommen: false });
  });

  it('lehnt mehr als das Indexverhältnis ab und nimmt den Vorgang zurück, wenn die Zustimmung scheitert', async () => {
    await expect(rufe('indexanpassung_erfassen', { mietvertrag_id: 'v1', zugang_am: HEUTE, neue_kaltmiete: 1100.01 })).rejects.toThrow('Höchstens');
    const a = attrappe(() => {}, () => ({ data: null, error: { message: 'x', code: 'P0001', hint: null } }));
    await expect(rufe('indexanpassung_erfassen', { mietvertrag_id: 'v1', zugang_am: HEUTE }, a)).rejects.toThrow(Fachfehler);
    expect(a.schreib.map((s) => s.art)).toEqual(['insert', 'rpc', 'delete']);
    expect(a.daten.mieterhoehungen).toEqual([]);
  });
});

describe('bka_zugang_bestaetigen', () => {
  it('trägt den Zugang an der zuletzt erstellten Abrechnung ein und meldet die Frist', async () => {
    const a = attrappe();
    const r = await rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2026-12-02' }, a);
    expect(a.schreib).toEqual([expect.objectContaining({ art: 'update', tabelle: 'nebenkosten_abrechnungen', zeilen: [{ id: 'n1', post_zugestellt_am: '2026-12-02' }] })]);
    expect(r).toMatchObject({ ok: true, saldo: 120.5, dieser_zugang_rechtzeitig: true, vorher: { post_zugestellt_am: null } });
  });

  it('prüft wie der Trigger: nicht in der Zukunft, nach dem Abrechnungsjahr, nur mit PDF, nicht vorverlegen', async () => {
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2026-12-05' })).rejects.toThrow('Zukunft');
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2025-12-31' })).rejects.toThrow('nach dem Ende');
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v2', jahr: 2025, zugestellt_am: HEUTE })).rejects.toThrow('Ohne erstelltes PDF');
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2024, zugestellt_am: HEUTE })).rejects.toThrow('noch keine Abrechnung');
    const a = attrappe((d) => {
      d.nebenkosten_abrechnungen[0].post_zugestellt_am = '2026-12-01';
    });
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2026-11-30' }, a)).rejects.toThrow('nicht vorverlegen');
    expect(await rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2026-12-01' }, a)).toMatchObject({ unveraendert: true });
    expect(a.schreib).toEqual([]);
  });
});

describe('Schreibvorgänge, die RLS verweigert, und Teilerfolge', () => {
  it('meldet „keine Berechtigung“, wenn ein Update oder Upsert still 0 Zeilen trifft', async () => {
    const leer = (t: string) => attrappe(undefined, undefined, [t]);
    await expect(rufe('einheit_aendern', { einheit_id: 'e1', qm: 61 }, leer('einheiten'))).rejects.toThrow(/keine Berechtigung/i);
    await expect(rufe('objekt_aendern', { immobilie_id: 'o1', heizungsart: 'keine' }, leer('immobilien'))).rejects.toThrow(/keine Berechtigung/i);
    await expect(rufe('marktdaten_korrigieren', { typ: 'basiszinssatz', wert: 1.5 }, leer('marktdaten'))).rejects.toThrow('Keine Berechtigung');
    await expect(rufe('darlehen_loeschen', { darlehen_id: 'd1', auch_mit_zahlungen: true }, leer('darlehen'))).rejects.toThrow(/keine Berechtigung/i);
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: HEUTE }, leer('nebenkosten_abrechnungen'))).rejects.toThrow('Keine Berechtigung');
  });

  it('meldet ein angelegtes Darlehen mit gescheiterter Objektzuordnung als Ergebnis mit ID (fürs Protokoll)', async () => {
    const a = attrappe(undefined, undefined, ['darlehen_immobilien']);
    const r = await rufe('darlehen_anlegen', { bezeichnung: 'Neu', immobilie_ids: ['o1'] }, a);
    expect(r).toMatchObject({ ok: true, objekte: [], objekte_fehler: expect.stringContaining('darlehen_objekte_setzen') });
    expect(a.daten.darlehen.some((d) => d.id === r.darlehen_id)).toBe(true);
  });

  it('nennt die alte Kaltmiete als vorher, wenn eine Indexanpassung sofort übernommen wird', async () => {
    const a = attrappe(undefined, () => ({ data: { status: 'wirksam', nachberechnete_monate: 1 }, error: null }));
    const r = await rufe('indexanpassung_erfassen', { mietvertrag_id: 'v1', zugang_am: '2026-10-30' }, a);
    expect(r).toMatchObject({ sofort_uebernommen: true, nachberechnete_monate: 1, vorher: { kaltmiete: 1000 } });
  });
});

describe('bka_zugang_bestaetigen: erneuter Versand', () => {
  const bestaetigt = () => attrappe((d) => {
    d.nebenkosten_abrechnungen[0].post_zugestellt_am = '2026-12-01';
  });
  it('nimmt ein späteres Datum nur als ausdrücklich erneuten Versand an', async () => {
    await expect(rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2026-12-03' }, bestaetigt())).rejects.toThrow('erneuter_versand');
    const a = bestaetigt();
    const r = await rufe('bka_zugang_bestaetigen', { mietvertrag_id: 'v1', jahr: 2025, zugestellt_am: '2026-12-03', erneuter_versand: true }, a);
    expect(a.schreib[0].zeilen[0]).toEqual({ id: 'n1', post_zugestellt_am: '2026-12-03' });
    expect(r.vorher).toMatchObject({ post_zugestellt_am: '2026-12-01' });
  });
});

describe('Eingabeschemas', () => {
  const pruefe = (name: string, e: Record<string, unknown>) => pruefeEingabe(e, werkzeug(name).eingabe);
  const ID1 = '00000000-0000-4000-8000-000000000001';
  it('lehnen unbekannte Felder ab, auch eine Kontonummer, und verlangen die Pflichtfelder', () => {
    expect(pruefe('darlehen_anlegen', { bezeichnung: 'X' })).toEqual([]);
    expect(pruefe('darlehen_anlegen', { bezeichnung: 'X', kontonummer: '123' }).length).toBeGreaterThan(0);
    expect(pruefe('einheit_aendern', { qm: 50 }).length).toBeGreaterThan(0);
    expect(pruefe('objekt_aendern', { immobilie_id: ID1, heizungsart: 'kamin' }).length).toBeGreaterThan(0);
    expect(pruefe('marktdaten_korrigieren', { typ: 'vpi', wert: 120, vpi_monat: '2026-13' }).length).toBeGreaterThan(0);
    expect(pruefe('bka_zugang_bestaetigen', { mietvertrag_id: ID1, jahr: 2025, zugestellt_am: '2026-02-30' }).length).toBeGreaterThan(0);
  });

  it('objekt_aendern lehnt ein unplausibles Jahr beim Energieausweis ab wie die App', async () => {
    await expect(rufe('objekt_aendern', { immobilie_id: 'o1', energieausweis_gueltig_bis: '0002-01-01' })).rejects.toThrow('gültiges Datum');
  });
});
