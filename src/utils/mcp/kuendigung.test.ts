import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { readFileSync } from 'node:fs';

import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { STARTVORLAGEN } from '../../../supabase/functions/_shared/vorlagenKataloge.ts';
import type { BriefMittel } from '../../../supabase/functions/_shared/briefbogen.ts';
import { fruehestesVertragsende } from '../../../supabase/functions/_shared/kuendigungsfristen.ts';
import { zugangBeiPost } from '../../../supabase/functions/_shared/mahnungVersand.ts';

// Kündigung durch den Vermieter über Claude (11.12.2026): Vorschau mit Freigabe-Code, Aussprechen nur mit diesem Code —
// Schreiben unter Dokumente, Vertrag auf „gekündigt“ wie der TerminationDialog. Die Attrappe hält die Tabellen im
// Speicher und zeichnet Schreibvorgänge und den Speicher auf.

type Zeile = Record<string, unknown>;
interface Vorgang { art: string; tabelle: string; daten?: unknown }

const VERTRAG = 'a0000000-0000-4000-8000-000000000001';
const HEUTE = '2026-12-06';
const bild = (datei: string, typ: string) => `data:${typ};base64,${readFileSync(`public/brief/${datei}`).toString('base64')}`;
const BILDER = {
  logo: bild('niimmo-logo.png', 'image/png'),
  ihk: bild('ihk-hannover.png', 'image/png'),
  creditreform: bild('creditreform.jpg', 'image/jpeg'),
};
const MITTEL: () => Promise<BriefMittel> = async () => ({ neuesPdf: () => new jsPDF('p', 'mm', 'a4'), bilder: BILDER });
const GRUENDE = 'Der Geschäftsführer benötigt die Wohnung ab Sommer 2027 für seine Mutter, die aus Hamburg nach Sehnde zieht.';

function attrappe(o: { vertrag?: Zeile; rechte?: string[]; updateLeer?: boolean } = {}) {
  const daten: Record<string, Zeile[]> = {
    mietvertrag: [{
      id: VERTRAG, einheit_id: 'e1', status: 'aktiv', start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
      kaltmiete: 500, betriebskosten: 120, letzte_mieterhoehung_am: null, mietanpassung_art: null, raeumungsfrist_bis: null,
      mahnstufe: 0, letzte_mahnung_am: null, vertragsart: 'wohnraum', kuendigungsverzicht_bis: null, vertrag_datum: '2019-11-15',
      uebergabe_datum: '2020-01-01',
      ...o.vertrag,
    }],
    einheiten: [{ id: 'e1', immobilie_id: 'i1', einheitentyp: 'Wohnung', etage: '1. OG', qm: 62.5, anzahl_zimmer: 2, bezeichnung: null }],
    immobilien: [{ id: 'i1', name: 'Haus A', adresse: 'Musterstraße 1, 31319 Sehnde', strasse: null, hausnummer: null, plz: null, ort: null, objekttyp: null }],
    mietvertrag_mieter: [{ mietvertrag_id: VERTRAG, position: 1, mieter: { id: 'm1', vorname: 'Erika', nachname: 'Beispiel', firmenname: null, anrede: 'Frau', hauptmail: 'erika@beispiel.de', weitere_mails: null } }],
    briefunterzeichner: [
      { id: 'b1', email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster', unterschrift: 'Maria Muster', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' },
    ],
    schreibvorlagen: Object.entries(STARTVORLAGEN).map(([schluessel, inhalt]) => ({
      id: `sv-${schluessel}`, schluessel, art: schluessel, version: 1, status: 'aktiv', notiz: null, kanal: 'app',
      created_at: '2026-12-19T10:00:00Z', updated_at: '2026-12-19T10:00:00Z', aktiviert_am: '2026-12-19T10:00:00Z', inhalt,
    })),
    ki_rechte: (o.rechte ?? ['dokumente_ablegen']).map((recht) => ({ user_id: 'u1', recht })),
    dokumente: [],
  };
  const vorgaenge: Vorgang[] = [];
  const speicher: Vorgang[] = [];
  let nummer = 0;

  const from = (tabelle: string) => {
    const filter: Array<[string, unknown]> = [];
    let art: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let werte: Zeile = {};
    let einzeln = false;
    const passend = () => (daten[tabelle] ?? []).filter((z) => filter.every(([k, v]) => (v instanceof Set ? v.has(z[k]) : z[k] === v)));
    const ausfuehren = () => {
      if (art === 'select') {
        const zeilen = passend();
        return { data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null };
      }
      vorgaenge.push({ art, tabelle, daten: werte });
      if (art === 'insert') {
        const neu = { id: `${tabelle}-${++nummer}`, ...werte };
        (daten[tabelle] ??= []).push(neu);
        return { data: einzeln ? neu : [neu], error: null };
      }
      if (art === 'update' && tabelle === 'mietvertrag' && o.updateLeer) return { data: [], error: null };
      const ziel = passend();
      if (art === 'update') ziel.forEach((z) => Object.assign(z, werte));
      if (art === 'delete') daten[tabelle] = daten[tabelle].filter((z) => !ziel.includes(z));
      return { data: ziel.map((z) => ({ id: z.id, status: z.status })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (w: Zeile) => ((art = 'insert'), (werte = w), b),
      update: (w: Zeile) => ((art = 'update'), (werte = w), b),
      delete: () => ((art = 'delete'), b),
      eq: (k: string, v: unknown) => (filter.push([k, v]), b),
      in: (k: string, v: unknown[]) => (filter.push([k, new Set(v)]), b),
      is: (k: string, v: unknown) => (filter.push([k, v]), b),
      order: () => b,
      range: () => b,
      maybeSingle: () => ((einzeln = true), b),
      single: () => ((einzeln = true), b),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => Promise.resolve(ausfuehren()).then(ok, fehler),
    };
    return b;
  };
  const storage = {
    from: (bucket: string) => ({
      upload: async (pfad: string, bytes: Uint8Array) => {
        speicher.push({ art: 'upload', tabelle: bucket, daten: { pfad, laenge: bytes.length } });
        return { data: { path: pfad }, error: null };
      },
      remove: async (pfade: string[]) => {
        speicher.push({ art: 'remove', tabelle: bucket, daten: pfade });
        return { data: pfade.map((name) => ({ name })), error: null };
      },
      createSignedUrl: async (pfad: string) => ({ data: { signedUrl: `https://speicher.test/${pfad}?token=x` }, error: null }),
    }),
  };
  const ctx: Kontext = {
    db: { from, storage },
    benutzerId: 'u1',
    rollen: new Set(['admin']),
    heute: HEUTE,
    stichtag: new Date(2026, 11, 6, 12),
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
const text = (seiten: unknown) => (seiten as string[][]).flat().join('\n');
const ORDENTLICH = { mietvertrag_id: VERTRAG, kuendigungstyp: 'ordentlich', kuendigungsgrund: 'Eigenbedarf', begruendung: GRUENDE };
// Zugang wie bei der Post (Briefdatum + 3 Tage), Überlassung 2020: Frist mit Verlängerung um drei Monate
const FRUEHESTES = fruehestesVertragsende({
  mietart: 'wohnraum', kuendigender: 'vermieter', zugang: zugangBeiPost(HEUTE), art: 'ordentlich', ueberlassenAm: '2020-01-01', verzichtBis: null,
}).fruehestesEnde;
const deutsch = (iso: string) => iso.split('-').reverse().join('.');

describe('Katalog', () => {
  it('Vorschau liest nur; Aussprechen ist zerstörend und braucht den Freigabe-Code', () => {
    expect(werkzeug('kuendigung_vorschau').schreibt).toBe(false);
    const a = werkzeug('kuendigung_aussprechen');
    expect(a.schreibt).toBe(true);
    expect(a.zerstoerend).toBe(true);
    expect(a.eingabe.required).toContain('freigabe_code');
    expect(a.rollen).toEqual(['admin']);
    // Der Hinweis „entsteht in der App“ ist überholt
    expect(werkzeug('kuendigung_erfassen').beschreibung).toContain('kuendigung_vorschau');
  });
});

describe('kuendigung_vorschau', () => {
  it('entwirft die ordentliche Kündigung zum frühesten Ende mit Gründen, Frist und Code und schreibt nichts', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = await werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx) as Record<string, unknown>;
    expect(r.gesperrt).toBe(false);
    expect(r.freigabe_code).toMatch(/^[0-9A-F]{8}$/);
    expect(r.kuendigungsdatum).toBe(deutsch(FRUEHESTES));
    expect((r.fristpruefung as { fruehestes_ende: string }).fruehestes_ende).toBe(deutsch(FRUEHESTES));
    expect(r.folgen_am_vertrag).toContain(`Vertragsende ${deutsch(FRUEHESTES)}`);
    const brief = text(r.brieftext);
    expect(brief).toContain('hiermit kündigen wir das bestehende Mietverhältnis');
    expect(brief).toContain('Mietvertrag vom 15.11.2019');
    expect(brief).toContain('§ 573 Abs. 3 BGB');
    expect(brief).toContain('für seine Mutter');
    expect(r.zustellung).toMatch(/§ 568/);
    expect(vorgaenge).toEqual([]);
    expect(speicher).toEqual([]);
  });

  it('sperrt bei Wohnraum ohne ausgeführte Gründe und gibt dann keinen Code', async () => {
    const { ctx } = attrappe();
    const r = await werkzeug('kuendigung_vorschau').ausfuehren({ ...ORDENTLICH, begruendung: 'Eigenbedarf' }, ctx) as Record<string, unknown>;
    expect(r.gesperrt).toBe(true);
    expect(r.sperre).toMatch(/Gründe im Schreiben/);
    expect(r.freigabe_code).toBeUndefined();
  });

  it('schickt fristlos wegen Zahlungsverzug zur Mahnung', async () => {
    const { ctx } = attrappe();
    const r = await werkzeug('kuendigung_vorschau').ausfuehren(
      { ...ORDENTLICH, kuendigungstyp: 'ausserordentlich_fristlos', kuendigungsgrund: 'Zahlungsverzug' }, ctx) as Record<string, unknown>;
    expect(r.sperre).toMatch(/Mahnung \(Stufe 3\)/);
  });

  it('lehnt einen schon gekündigten Vertrag ab', async () => {
    const { ctx } = attrappe({ vertrag: { status: 'gekuendigt', ende_datum: '2027-03-31' } });
    await expect(werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx)).rejects.toThrow(/schon gekündigt \(Ende 31\.03\.2027\)/);
  });
});

describe('kuendigung_aussprechen', () => {
  it('ohne passenden Code geschieht nichts', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    await expect(werkzeug('kuendigung_aussprechen').ausfuehren({ ...ORDENTLICH, freigabe_code: 'DEADBEEF' }, ctx)).rejects.toBeInstanceOf(Fachfehler);
    expect(vorgaenge).toEqual([]);
    expect(speicher).toEqual([]);
  });

  it('legt das Schreiben ab und kündigt mit Frist: ende_datum und kuendigungsdatum', async () => {
    const { ctx, daten, vorgaenge, speicher } = attrappe();
    const v = await werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx) as { freigabe_code: string };
    const r = await werkzeug('kuendigung_aussprechen').ausfuehren({ ...ORDENTLICH, freigabe_code: v.freigabe_code }, ctx) as Record<string, unknown>;
    expect(r.ok).toBe(true);
    expect(r.vertragsende).toBe(FRUEHESTES);
    expect(String(r.dokument_pfad)).toMatch(new RegExp(`^kuendigungen/${VERTRAG}/Kuendigung_${HEUTE}_\\d{6}\\.pdf$`));
    expect(speicher.map((s) => s.art)).toEqual(['upload']);
    const dokument = vorgaenge.find((x) => x.tabelle === 'dokumente' && x.art === 'insert')?.daten as Zeile;
    expect(dokument).toMatchObject({ kategorie: 'Kündigung', kanal: 'claude', mietvertrag_id: VERTRAG });
    expect(dokument.titel).toBe(`Kündigungsschreiben ${FRUEHESTES.split('-').map(Number).reverse().join('.')}`);
    expect(dokument.hochgeladen_am).toBe(`${FRUEHESTES}T12:00:00.000Z`);
    expect(daten.mietvertrag[0]).toMatchObject({ status: 'gekuendigt', ende_datum: FRUEHESTES, kuendigungsdatum: FRUEHESTES });
  });

  it('fristlos: Status und Räumungsfrist, kein Vertragsende', async () => {
    const { ctx, daten } = attrappe();
    const e = { ...ORDENTLICH, kuendigungstyp: 'ausserordentlich_fristlos', kuendigungsgrund: 'Vertragsverletzung', auszugsdatum: '2026-12-31' };
    const v = await werkzeug('kuendigung_vorschau').ausfuehren(e, ctx) as { freigabe_code: string; raeumung_bis: string };
    expect(v.raeumung_bis).toBe('31.12.2026');
    const r = await werkzeug('kuendigung_aussprechen').ausfuehren({ ...e, freigabe_code: v.freigabe_code }, ctx) as Record<string, unknown>;
    expect(r.raeumungsfrist_bis).toBe('2026-12-31');
    expect(daten.mietvertrag[0]).toMatchObject({ status: 'gekuendigt', raeumungsfrist_bis: '2026-12-31', ende_datum: null, kuendigungsdatum: null });
  });

  it('nimmt das Schreiben zurück, wenn der Vertrag nicht geändert wird', async () => {
    const { ctx, vorgaenge, speicher } = attrappe({ updateLeer: true });
    const v = await werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx) as { freigabe_code: string };
    await expect(werkzeug('kuendigung_aussprechen').ausfuehren({ ...ORDENTLICH, freigabe_code: v.freigabe_code }, ctx))
      .rejects.toThrow(/nichts gekündigt/);
    expect(vorgaenge.some((x) => x.tabelle === 'dokumente' && x.art === 'delete')).toBe(true);
    expect(speicher.map((s) => s.art)).toEqual(['upload', 'remove']);
  });

  it('kündigt nicht, wenn der Vertrag inzwischen eine Räumungsfrist hat', async () => {
    const { ctx, daten, speicher } = attrappe();
    const v = await werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx) as { freigabe_code: string };
    // Zwischen Entwurf und Update setzt Mahnstufe 3 die Räumungsfrist (das Update filtert auf den Stand des Entwurfs)
    const update = ctx.db.from;
    ctx.db.from = (tabelle: string) => {
      const b = update(tabelle) as Record<string, unknown>;
      if (tabelle === 'mietvertrag') {
        const ursprung = b.update as (w: Zeile) => unknown;
        b.update = (w: Zeile) => ((daten.mietvertrag[0].raeumungsfrist_bis = '2026-12-20'), ursprung(w));
      }
      return b;
    };
    await expect(werkzeug('kuendigung_aussprechen').ausfuehren({ ...ORDENTLICH, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/nichts gekündigt/);
    expect(daten.mietvertrag[0]).toMatchObject({ status: 'aktiv', ende_datum: null, raeumungsfrist_bis: '2026-12-20' });
    expect(speicher.map((s) => s.art)).toEqual(['upload', 'remove']);
  });

  it('braucht das Recht dokumente_ablegen', async () => {
    const { ctx, speicher } = attrappe({ rechte: [] });
    const v = await werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx) as { freigabe_code: string };
    await expect(werkzeug('kuendigung_aussprechen').ausfuehren({ ...ORDENTLICH, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/Recht/);
    expect(speicher).toEqual([]);
  });

  it('ein geänderter Grund passt nicht mehr zum Code', async () => {
    const { ctx, vorgaenge } = attrappe();
    const v = await werkzeug('kuendigung_vorschau').ausfuehren(ORDENTLICH, ctx) as { freigabe_code: string };
    await expect(werkzeug('kuendigung_aussprechen').ausfuehren(
      { ...ORDENTLICH, begruendung: `${GRUENDE} Zusatz.`, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/Freigabe-Code/);
    expect(vorgaenge).toEqual([]);
  });
});
