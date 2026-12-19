import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { readFileSync } from 'node:fs';

import { pruefeEingabe } from '../../../supabase/functions/mcp/eingabe.ts';
import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import type { BriefMittel } from '../../../supabase/functions/_shared/briefbogen.ts';
import { BKA_STARTVORLAGE } from '../../../supabase/functions/_shared/bkaVorlage.ts';
import type { Schreibvorlage } from '../../../supabase/functions/_shared/schreibvorlage.ts';

// Schreibvorlagen über Claude (16.12.2026). Die Attrappe hält schreibvorlagen, ki_rechte, Vertrag und Dokumente im
// Speicher und bildet die Regeln nach, auf die sich die Werkzeuge verlassen: Filter, updated_at als Schutz vor parallelem
// Ändern, die RPCs zum Aktivieren und Stilllegen.

type Zeile = Record<string, unknown>;
interface Vorgang { art: string; tabelle: string; daten?: unknown; filter?: [string, unknown][] }

const ZEIT = '2026-12-16T08:00:00.000000+00:00';
const VERTRAG = 'a0000000-0000-4000-8000-000000000001';
const OBJEKT = '11111111-1111-4111-8111-111111111111';
const bild = (datei: string, typ: string) => `data:${typ};base64,${readFileSync(`public/brief/${datei}`).toString('base64')}`;
const MITTEL: () => Promise<BriefMittel> = async () => ({
  neuesPdf: () => new jsPDF('p', 'mm', 'a4'),
  bilder: { logo: bild('niimmo-logo.png', 'image/png'), ihk: bild('ihk-hannover.png', 'image/png'), creditreform: bild('creditreform.jpg', 'image/jpeg') },
});

const BESCHEINIGUNG: Schreibvorlage = {
  format: 1,
  art: 'eigen',
  name: 'Vermieterbescheinigung',
  betreff: 'Vermieterbescheinigung – {{objekt_adresse}}',
  anrede: 'Sehr geehrte Damen und Herren,',
  abschnitte: [
    { id: 'kern', text: 'hiermit bestätigen wir, dass {{mieter_namen}} seit dem {{mietbeginn}} {{mietobjekt}} {{objekt_adresse}} gemietet hat.' },
    { id: 'zweck', text: 'Die Bescheinigung wird zur Vorlage bei {{stelle}} ausgestellt.' },
  ],
  felder: [{ name: 'stelle', beschreibung: 'Stelle, die die Bescheinigung verlangt', pflicht: true, beispiel: 'dem Jobcenter' }],
  kategorie: 'Mieterunterlagen',
};

function fassung(schluessel: string, version: number, status: string, inhalt: unknown): Zeile {
  const art = (inhalt as { art: string }).art;
  return {
    id: `${schluessel}-${version}`, schluessel, art, version, status, name: (inhalt as { name: string }).name, notiz: null, basis_version: null,
    kanal: 'app', created_at: ZEIT, updated_at: ZEIT, aktiviert_am: status === 'entwurf' ? null : ZEIT, inhalt: structuredClone(inhalt),
  };
}

function attrappe(o: { vorlagen?: Zeile[]; rechte?: string[]; updateTrifftNichts?: boolean } = {}) {
  const daten: Record<string, Zeile[]> = {
    ki_rechte: (o.rechte ?? ['vorlagen_pflegen', 'dokumente_ablegen']).map((recht) => ({ user_id: 'u1', recht })),
    schreibvorlagen: o.vorlagen ?? [
      fassung('betriebskostenabrechnung', 1, 'aktiv', BKA_STARTVORLAGE),
      fassung('vermieterbescheinigung', 1, 'aktiv', BESCHEINIGUNG),
    ],
    briefunterzeichner: [
      { id: 'b1', email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster', unterschrift: 'Maria Muster', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' },
    ],
    mietvertrag: [{
      id: VERTRAG, einheit_id: 'e1', status: 'aktiv', start_datum: '2024-10-01', ende_datum: null, kuendigungsdatum: null, kaltmiete: 650,
      betriebskosten: 180, letzte_mieterhoehung_am: null, mietanpassung_art: null, raeumungsfrist_bis: null,
    }],
    einheiten: [{ id: 'e1', immobilie_id: OBJEKT, einheitentyp: 'Wohnung', etage: '1. OG links', qm: 74, anzahl_zimmer: 3, bezeichnung: null }],
    immobilien: [{ id: OBJEKT, name: 'Objekt Test', adresse: null, strasse: 'Musterweg', hausnummer: '1', plz: '30159', ort: 'Hannover', objekttyp: null, ist_angespannt: false }],
    mietvertrag_mieter: [{ mietvertrag_id: VERTRAG, position: 1, mieter: { id: 'm1', vorname: 'Anna', nachname: 'Beispiel', firmenname: null, anrede: 'Frau' } }],
    dokumente: [],
  };
  const vorgaenge: Vorgang[] = [];
  const speicher: string[] = [];
  const from = (tabelle: string) => {
    const filter: [string, unknown][] = [];
    let art: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let werte: Zeile = {};
    let einzeln = false;
    const passend = () => (daten[tabelle] ?? []).filter((z) => filter.every(([k, v]) => (v instanceof Set ? v.has(z[k]) : z[k] === v)));
    const ausfuehren = () => {
      if (art === 'select') {
        const zeilen = passend().sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0));
        return { data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null };
      }
      vorgaenge.push({ art, tabelle, daten: werte, filter: [...filter] });
      if (art === 'insert') {
        if (tabelle === 'schreibvorlagen') {
          const gleiche = daten[tabelle].filter((z) => z.schluessel === werte.schluessel);
          const version = Math.max(0, ...gleiche.map((z) => Number(z.version))) + 1;
          const neu = { ...fassung(String(werte.schluessel), version, 'entwurf', werte.inhalt), ...werte, kanal: 'claude' };
          daten[tabelle].push(neu);
          return { data: einzeln ? neu : [neu], error: null };
        }
        const neu = { id: `${tabelle}-${daten[tabelle].length + 1}`, ...werte };
        daten[tabelle].push(neu);
        return { data: einzeln ? neu : [neu], error: null };
      }
      const ziel = o.updateTrifftNichts ? [] : passend();
      if (art === 'update') ziel.forEach((z) => Object.assign(z, werte, { updated_at: '2026-12-16T09:00:00+00:00' }));
      if (art === 'delete') daten[tabelle] = daten[tabelle].filter((z) => !ziel.includes(z));
      return { data: ziel.map((z) => ({ id: z.id, updated_at: z.updated_at })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (w: Zeile) => ((art = 'insert'), (werte = w), b),
      update: (w: Zeile) => ((art = 'update'), (werte = w), b),
      delete: () => ((art = 'delete'), b),
      eq: (k: string, v: unknown) => (filter.push([k, v]), b),
      in: (k: string, v: unknown[]) => (filter.push([k, new Set(v)]), b),
      order: () => b,
      range: () => b,
      limit: () => b,
      maybeSingle: () => ((einzeln = true), b),
      single: () => ((einzeln = true), b),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => Promise.resolve(ausfuehren()).then(ok, fehler),
    };
    return b;
  };
  const rpc = (name: string, args: Zeile) => {
    vorgaenge.push({ art: 'rpc', tabelle: name, daten: args });
    return Promise.resolve({ data: name === 'schreibvorlage_stilllegen' ? { version: args.p_version } : { version: args.p_version, abgeloest: 1 }, error: null });
  };
  const storage = {
    from: () => ({
      upload: async (pfad: string) => (speicher.push(pfad), { data: { path: pfad }, error: null }),
      remove: async (pfade: string[]) => ({ data: pfade.map((name) => ({ name })), error: null }),
      createSignedUrl: async (pfad: string) => ({ data: { signedUrl: `https://speicher.test/${pfad}` }, error: null }),
    }),
  };
  const ctx: Kontext = {
    db: { from, rpc, storage },
    benutzerId: 'u1',
    rollen: new Set(['admin']),
    heute: '2026-12-16',
    stichtag: new Date(2026, 11, 16, 12),
    email: 'muster@niimmo.de',
    briefMittel: MITTEL,
  };
  return { ctx, daten, vorgaenge, speicher };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};

describe('Schreibvorlagen: Katalog', () => {
  it('zwölf Werkzeuge nur für Admins; Verwerfen und Stilllegen sind zerstörend', () => {
    const namen = WERKZEUGE.filter((w) => w.name.startsWith('schreibvorlage') || w.name.startsWith('brief_'));
    expect(namen).toHaveLength(12);
    for (const w of namen) expect(w.rollen, w.name).toEqual(['admin']);
    expect(namen.filter((w) => w.schreibt).map((w) => w.name).sort()).toEqual([
      'brief_ablegen', 'schreibvorlage_aktivieren', 'schreibvorlage_bearbeiten', 'schreibvorlage_entwurf_anlegen',
      'schreibvorlage_entwurf_verwerfen', 'schreibvorlage_stilllegen',
    ]);
    expect(werkzeug('schreibvorlage_entwurf_verwerfen').zerstoerend).toBe(true);
    expect(werkzeug('schreibvorlage_stilllegen').zerstoerend).toBe(true);
    expect(pruefeEingabe({ schluessel: 'x' }, werkzeug('schreibvorlage_aktivieren').eingabe).join()).toMatch(/version: fehlt/);
    expect(pruefeEingabe({ schluessel: 'Groß' }, werkzeug('schreibvorlage_anzeigen').eingabe).join()).not.toBe('');
  });
});

describe('Schreibvorlagen: lesen', () => {
  it('listet je Schlüssel aktive Version und Entwurf, mit Schlüssel alle Versionen', async () => {
    const { ctx } = attrappe();
    const r = (await werkzeug('schreibvorlagen_auflisten').ausfuehren({}, ctx)) as { vorlagen: Zeile[] };
    expect(r.vorlagen.map((v) => [v.schluessel, v.art, v.aktive_version, v.entwurf_version])).toEqual(expect.arrayContaining([
      ['betriebskostenabrechnung', 'betriebskostenabrechnung', 1, null],
      ['vermieterbescheinigung', 'eigen', 1, null],
    ]));
    const v = (await werkzeug('schreibvorlagen_auflisten').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, ctx)) as { aktive_version: number };
    expect(v.aktive_version).toBe(1);
    await expect(werkzeug('schreibvorlagen_auflisten').ausfuehren({ schluessel: 'gibtsnicht' }, ctx)).rejects.toThrow(/gibt es nicht/);
  });

  it('Bausteine je Art; die Vorschau schaltet Bedingungen und kennt nur bekannte', async () => {
    const { ctx } = attrappe();
    const b = (await werkzeug('schreibvorlage_bausteine').ausfuehren({ art: 'eigen' }, ctx)) as { aufbau: Zeile; platzhalter: { name: string }[] };
    expect(b.aufbau).toHaveProperty('felder');
    expect(b.platzhalter.map((p) => p.name)).toContain('mieter_namen');

    const vorschau = werkzeug('schreibvorlage_vorschau');
    const gewerbe = (await vorschau.ausfuehren({ schluessel: 'betriebskostenabrechnung', bedingungen_an: ['gewerbe'], bedingungen_aus: ['wohnraum'] }, ctx)) as { text: string; stand: string };
    expect(gewerbe.text).toContain('Vereinbarungen des Mietvertrags');
    expect(gewerbe.text).not.toContain('556');
    expect(gewerbe.text).toContain('Kostenart | Ihr Anteil');
    expect(gewerbe.stand).toBe(ZEIT);
    await expect(vorschau.ausfuehren({ schluessel: 'betriebskostenabrechnung', bedingungen_an: ['zauber'] }, ctx)).rejects.toThrow(/Unbekannte Bedingung/);
    const ohneFeld = (await vorschau.ausfuehren({ schluessel: 'vermieterbescheinigung' }, ctx)) as { text: string };
    expect(ohneFeld.text).toContain('zur Vorlage bei dem Jobcenter');
  });
});

describe('Schreibvorlagen: Entwurf, Bearbeiten, Aktivieren', () => {
  it('legt einen Entwurf aus der aktiven Fassung an — nur einen und nur mit Recht', async () => {
    const ohne = attrappe({ rechte: [] });
    await expect(werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, ohne.ctx)).rejects.toThrow(/Recht/);

    const { ctx, vorgaenge } = attrappe();
    const e = (await werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'betriebskostenabrechnung', notiz: ' WEG ' }, ctx)) as { entwurf: Zeile; grundlage: number };
    expect(e.grundlage).toBe(1);
    expect(e.entwurf).toMatchObject({ version: 2, status: 'entwurf' });
    expect(vorgaenge[0].daten).toMatchObject({ schluessel: 'betriebskostenabrechnung', art: 'betriebskostenabrechnung', basis_version: 1, notiz: 'WEG' });
    // Den Kanal setzt die Datenbank aus dem Token, nicht der Aufrufer
    expect(vorgaenge[0].daten).not.toHaveProperty('kanal');
    await expect(werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, ctx)).rejects.toThrow(/schon einen Entwurf/);
  });

  it('bearbeitet nur, was die Prüfung besteht, und nur den gelesenen Stand', async () => {
    const { ctx, vorgaenge, daten } = attrappe();
    await werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, ctx);
    const bearbeiten = werkzeug('schreibvorlage_bearbeiten');
    await expect(bearbeiten.ausfuehren({ schluessel: 'betriebskostenabrechnung', aenderungen: [{ aktion: 'abschnitt_einfuegen', abschnitt: { id: 'x', text: '{{guthaben}}' } }] }, ctx))
      .rejects.toThrow(/guthaben/);
    expect(vorgaenge.filter((v) => v.art === 'update')).toEqual([]);

    const r = (await bearbeiten.ausfuehren({
      schluessel: 'betriebskostenabrechnung',
      aenderungen: [{ aktion: 'abschnitt_einfuegen', nach: 'kosten', abschnitt: { id: 'grundlage', text: 'Grundlage: WEG-Jahresabrechnung {{jahr}}.' } }],
    }, ctx)) as { stand: string; geaendert: Zeile[] };
    expect(r.geaendert).toEqual([{ art: 'neu', wo: 'Abschnitt grundlage' }]);
    const update = vorgaenge.find((v) => v.art === 'update')!;
    expect(update.filter).toContainEqual(['updated_at', ZEIT]);
    const entwurf = daten.schreibvorlagen.find((z) => z.status === 'entwurf')!;
    expect((entwurf.inhalt as Schreibvorlage).abschnitte.map((a) => a.id)).toContain('grundlage');

    const parallel = attrappe({ updateTrifftNichts: true });
    await werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, parallel.ctx);
    await expect(bearbeiten.ausfuehren({ schluessel: 'betriebskostenabrechnung', aenderungen: [{ aktion: 'setzen', feld: 'anrede', wert: 'Hallo,' }] }, parallel.ctx))
      .rejects.toThrow(/inzwischen geändert/);
  });

  it('aktiviert nur mit Version und Stand der Vorschau, über die RPC', async () => {
    const { ctx, vorgaenge } = attrappe();
    await werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, ctx);
    const v = (await werkzeug('schreibvorlage_vorschau').ausfuehren({ schluessel: 'betriebskostenabrechnung' }, ctx)) as { version: number; stand: string; status: string };
    expect(v).toMatchObject({ version: 2, status: 'entwurf' });
    const aktivieren = werkzeug('schreibvorlage_aktivieren');
    await expect(aktivieren.ausfuehren({ schluessel: 'betriebskostenabrechnung', version: 3, stand: v.stand }, ctx)).rejects.toThrow(/Version 2, nicht 3/);
    await expect(aktivieren.ausfuehren({ schluessel: 'betriebskostenabrechnung', version: 2, stand: '2020-01-01' }, ctx)).rejects.toThrow(/nach der Vorschau/);
    const r = (await aktivieren.ausfuehren({ schluessel: 'betriebskostenabrechnung', version: 2, stand: v.stand }, ctx)) as { aktiv: number; abgeloest: number };
    expect(r).toMatchObject({ aktiv: 2, abgeloest: 1 });
    expect(vorgaenge.find((x) => x.art === 'rpc')?.daten).toEqual({ p_schluessel: 'betriebskostenabrechnung', p_version: 2, p_stand: ZEIT });
  });

  it('verwirft nur den genannten Entwurf; stilllegen nur eigene Vorlagen', async () => {
    const { ctx, daten, vorgaenge } = attrappe();
    await werkzeug('schreibvorlage_entwurf_anlegen').ausfuehren({ schluessel: 'vermieterbescheinigung' }, ctx);
    await expect(werkzeug('schreibvorlage_entwurf_verwerfen').ausfuehren({ schluessel: 'vermieterbescheinigung', version: 5 }, ctx)).rejects.toThrow(/nicht 5/);
    await werkzeug('schreibvorlage_entwurf_verwerfen').ausfuehren({ schluessel: 'vermieterbescheinigung', version: 2 }, ctx);
    expect(daten.schreibvorlagen.filter((z) => z.schluessel === 'vermieterbescheinigung')).toHaveLength(1);

    await expect(werkzeug('schreibvorlage_stilllegen').ausfuehren({ schluessel: 'betriebskostenabrechnung', version: 1 }, ctx)).rejects.toThrow(/nicht stilllegen/);
    await werkzeug('schreibvorlage_stilllegen').ausfuehren({ schluessel: 'vermieterbescheinigung', version: 1 }, ctx);
    expect(vorgaenge.find((x) => x.tabelle === 'schreibvorlage_stilllegen')?.daten).toEqual({ p_schluessel: 'vermieterbescheinigung', p_version: 1 });
  });
});

describe('Neue eigene Vorlage', () => {
  it('legt sie aus inhalt an, Schlüssel aus dem Namen; doppelt oder reserviert geht nicht', async () => {
    const { ctx, vorgaenge } = attrappe({ vorlagen: [fassung('betriebskostenabrechnung', 1, 'aktiv', BKA_STARTVORLAGE)] });
    const anlegen = werkzeug('schreibvorlage_entwurf_anlegen');
    const r = (await anlegen.ausfuehren({ inhalt: BESCHEINIGUNG }, ctx)) as { entwurf: Zeile; neu: boolean };
    expect(r.neu).toBe(true);
    expect(r.entwurf).toMatchObject({ schluessel: 'vermieterbescheinigung', version: 1, status: 'entwurf', art: 'eigen' });
    expect(vorgaenge[0].daten).toMatchObject({ schluessel: 'vermieterbescheinigung', art: 'eigen' });
    await expect(anlegen.ausfuehren({ inhalt: BESCHEINIGUNG }, ctx)).rejects.toThrow(/gibt es schon/);
    await expect(anlegen.ausfuehren({ inhalt: { ...BESCHEINIGUNG, name: 'Mahnung' } }, ctx)).rejects.toThrow(/Schreiben der App vorgesehen/);
    await expect(anlegen.ausfuehren({ inhalt: { ...BESCHEINIGUNG, name: 'Kaputt', abschnitte: [{ id: 'a', text: '{{gibtsnicht}}' }] } }, ctx)).rejects.toThrow(/gibtsnicht/);
    await expect(anlegen.ausfuehren({ inhalt: { ...BESCHEINIGUNG, art: 'betriebskostenabrechnung', name: 'Andere' } }, ctx)).rejects.toThrow(/art muss/);
  });
});

describe('Eigenes Schreiben erstellen', () => {
  const EINGABE = { schluessel: 'vermieterbescheinigung', mietvertrag_id: VERTRAG, felder: { stelle: 'dem Jobcenter Hannover' } };

  it('Vorschau mit echten Vertragsdaten, ohne zu schreiben', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = (await werkzeug('brief_vorschau').ausfuehren(EINGABE, ctx)) as { text: string; seiten: number; kategorie: string; unterzeichner: string };
    expect(r.text).toContain('Sehr geehrte Damen und Herren,');
    expect(r.text).toContain('Anna Beispiel');
    expect(r.text).toContain('01.10.2024');
    expect(r.text).toContain('Jobcenter Hannover');
    expect(r.seiten).toBe(1);
    expect(r.kategorie).toBe('Mieterunterlagen');
    expect(r.unterzeichner).toBe('Maria Muster');
    expect(vorgaenge).toEqual([]);
    expect(speicher).toEqual([]);
  });

  it('Pflichtfeld, unbekanntes Feld und fehlender Vertrag sperren', async () => {
    const { ctx } = attrappe();
    await expect(werkzeug('brief_vorschau').ausfuehren({ ...EINGABE, felder: {} }, ctx)).rejects.toThrow(/Pflichtfeld „stelle“/);
    await expect(werkzeug('brief_vorschau').ausfuehren({ ...EINGABE, felder: { stelle: 'x', quatsch: 'y' } }, ctx)).rejects.toThrow(/„quatsch“/);
    await expect(werkzeug('brief_vorschau').ausfuehren({ schluessel: 'vermieterbescheinigung', felder: { stelle: 'x' } }, ctx)).rejects.toThrow(/mietvertrag_id/);
    await expect(werkzeug('brief_vorschau').ausfuehren({ ...EINGABE, schluessel: 'betriebskostenabrechnung' }, ctx)).rejects.toThrow(/keine eigene Vorlage.*bka_abrechnung_/);
  });

  it('legt nach der aktiven Fassung unter Dokumente ab, in der Kategorie der Vorlage', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = (await werkzeug('brief_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx)) as { ok: boolean; dokument_pfad: string };
    expect(r.ok).toBe(true);
    expect(r.dokument_pfad).toMatch(new RegExp(`^schreiben/${VERTRAG}/vermieterbescheinigung_2026-12-16_\\d{6}\\.pdf$`));
    expect(speicher).toHaveLength(1);
    const dokument = vorgaenge.find((v) => v.tabelle === 'dokumente')?.daten as Zeile;
    expect(dokument).toMatchObject({ kategorie: 'Mieterunterlagen', mietvertrag_id: VERTRAG, kanal: 'claude', titel: 'Vermieterbescheinigung (16.12.2026)' });
    expect(dokument).not.toHaveProperty('immobilie_id');
    expect(werkzeug('brief_ablegen').eingabe.properties).not.toHaveProperty('vorlage_version');

    const spaeter = attrappe();
    await expect(werkzeug('brief_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 2 }, spaeter.ctx)).rejects.toThrow(/Aktiv ist Version 1.*freigegeben wurde Version 2/);
    expect(spaeter.speicher).toEqual([]);

    const ohneRecht = attrappe({ rechte: ['vorlagen_pflegen'] });
    await expect(werkzeug('brief_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ohneRecht.ctx)).rejects.toBeInstanceOf(Fachfehler);
    expect(ohneRecht.speicher).toEqual([]);
  });

  it('ohne Vertrag nur, wenn die Vorlage es zulässt — dann am Objekt', async () => {
    const frei: Schreibvorlage = {
      ...BESCHEINIGUNG,
      name: 'Bestätigung',
      abschnitte: [{ id: 'a', text: 'Hiermit bestätigen wir {{empfaenger_name}} den Eingang.' }],
      felder: undefined,
      kategorie: undefined,
      betreff: 'Eingangsbestätigung',
      einstellungen: { vertrag_noetig: false },
    };
    const { ctx, vorgaenge } = attrappe({ vorlagen: [fassung('bestaetigung', 1, 'aktiv', frei)] });
    const eingabe = { schluessel: 'bestaetigung', immobilie_id: OBJEKT, empfaenger_name: 'Max Beispiel', anrede: 'Herr', anschrift_strasse: 'Weg 2', anschrift_plz_ort: '30159 Hannover' };
    const v = (await werkzeug('brief_vorschau').ausfuehren(eingabe, ctx)) as { text: string; ablage: string };
    expect(v.text).toContain('Hiermit bestätigen wir Max Beispiel den Eingang.');
    expect(v.ablage).toBe('am Objekt');
    await werkzeug('brief_ablegen').ausfuehren({ ...eingabe, freigegebene_vorlage_version: 1 }, ctx);
    const dokument = vorgaenge.find((x) => x.tabelle === 'dokumente')?.daten as Zeile;
    expect(dokument).toMatchObject({ immobilie_id: OBJEKT, kategorie: 'Schriftverkehr' });
    expect(dokument).not.toHaveProperty('mietvertrag_id');
    await expect(werkzeug('brief_vorschau').ausfuehren({ ...eingabe, anschrift_strasse: undefined }, ctx)).rejects.toThrow(/anschrift_strasse/);
  });
});

describe('Meldungen (Review 16.12.2026)', () => {
  it('eine nur als Entwurf angelegte Vorlage nennt den Entwurf statt „stillgelegt“', async () => {
    const { ctx } = attrappe({ vorlagen: [fassung('vermieterbescheinigung', 1, 'entwurf', BESCHEINIGUNG)] });
    await expect(werkzeug('brief_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, schluessel: 'vermieterbescheinigung', mietvertrag_id: VERTRAG, felder: { stelle: 'x' } }, ctx))
      .rejects.toThrow(/noch nicht aktiviert — es gibt nur den Entwurf \(Version 1\)/);
    const r = (await werkzeug('brief_vorschau').ausfuehren({ schluessel: 'vermieterbescheinigung', mietvertrag_id: VERTRAG, felder: { stelle: 'x' }, vorlage_version: 1 }, ctx)) as { hinweis: string };
    expect(r.hinweis).toContain('nicht aktiv');
  });
});
