import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { readFileSync } from 'node:fs';

import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { STARTVORLAGEN } from '../../../supabase/functions/_shared/vorlagenKataloge.ts';
import { mitTextaufnahme, type BriefMittel } from '../../../supabase/functions/_shared/briefbogen.ts';
import { mieterhoehungSetzen, type MieterhoehungPdfData } from '../../../supabase/functions/_shared/mieterhoehungSchreiben.ts';

// Schreiben über Claude (06.12.2026), zuerst das Mieterhöhungsverlangen. Die Attrappe hält die Tabellen im Speicher,
// bildet Filter (eq, in) nach und zeichnet Speicher- und Schreibvorgänge auf. jsPDF ist das echte Paket der App.

type Zeile = Record<string, unknown>;
interface Vorgang {
  art: string;
  tabelle: string;
  daten?: unknown;
  filter?: Array<[string, unknown]>;
}

const VERTRAG = 'a0000000-0000-4000-8000-000000000001';
const bild = (datei: string, typ: string) => `data:${typ};base64,${readFileSync(`public/brief/${datei}`).toString('base64')}`;
const BILDER = {
  logo: bild('niimmo-logo.png', 'image/png'),
  ihk: bild('ihk-hannover.png', 'image/png'),
  creditreform: bild('creditreform.jpg', 'image/jpeg'),
};
const MITTEL: () => Promise<BriefMittel> = async () => ({ neuesPdf: () => new jsPDF('p', 'mm', 'a4'), bilder: BILDER });
const OHNE_BILDER: () => Promise<BriefMittel> = async () => ({
  neuesPdf: () => new jsPDF('p', 'mm', 'a4'),
  bilder: { ...BILDER, logo: null },
});

function attrappe(o: {
  vertrag?: Zeile;
  erhoehungen?: Zeile[];
  ohneRecht?: boolean;
  mieter?: Zeile[];
  vorgangFehler?: { message: string; code?: string; hint?: string | null };
  email?: string | null;
  angespannt?: boolean | null;
  dateiBleibt?: boolean;
  briefMittel?: () => Promise<BriefMittel>;
} = {}) {
  const daten: Record<string, Zeile[]> = {
    mietvertrag: [{
      id: VERTRAG, einheit_id: 'e1', status: 'aktiv', start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
      kaltmiete: 500, betriebskosten: 120, letzte_mieterhoehung_am: null, mietanpassung_art: null, raeumungsfrist_bis: null, ...o.vertrag,
    }],
    einheiten: [{ id: 'e1', immobilie_id: 'i1', einheitentyp: 'Wohnung', etage: '1. OG', qm: 62.5, anzahl_zimmer: 2, bezeichnung: null }],
    immobilien: [{
      id: 'i1', name: 'Haus A', adresse: null, strasse: 'Musterstraße', hausnummer: '1', plz: '31319', ort: 'Sehnde', objekttyp: null,
      ist_angespannt: o.angespannt ?? false,
    }],
    mietvertrag_mieter: (o.mieter ?? [{ vorname: 'Erika', nachname: 'Beispiel', firmenname: null, anrede: 'Frau' }])
      .map((m, i) => ({ mietvertrag_id: VERTRAG, position: i + 1, mieter: m })),
    mieterhoehungen: (o.erhoehungen ?? []).map((z) => ({ mietvertrag_id: VERTRAG, ...z })),
    briefunterzeichner: [
      { id: 'b1', email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster, M. A.', unterschrift: 'Maria Muster (M. A.)', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' },
      { id: 'b2', email: 'vogel@niimmo.de', kontaktname: 'Herr Bernd Vogel', unterschrift: 'Bernd Vogel', funktion: 'Prokurist', telefon: '05138 - 600 72 77' },
    ],
    schreibvorlagen: Object.entries(STARTVORLAGEN).map(([schluessel, inhalt]) => ({
      id: `sv-${schluessel}`, schluessel, art: schluessel, version: 1, status: 'aktiv', notiz: null, kanal: 'app',
      created_at: '2026-12-19T10:00:00Z', updated_at: '2026-12-19T10:00:00Z', aktiviert_am: '2026-12-19T10:00:00Z', inhalt,
    })),
    ki_rechte: o.ohneRecht ? [] : [{ user_id: 'u1', recht: 'dokumente_ablegen' }],
    dokumente: [],
  };
  const vorgaenge: Vorgang[] = [];
  const speicher: Vorgang[] = [];
  let laufendeNummer = 0;

  const from = (tabelle: string) => {
    const filter: Array<[string, unknown]> = [];
    const inFilter: Array<[string, unknown[]]> = [];
    let art: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let werte: Zeile = {};
    let einzeln = false;
    const passend = () => (daten[tabelle] ?? []).filter((z) =>
      filter.every(([k, v]) => z[k] === v) && inFilter.every(([k, vs]) => vs.includes(z[k])));
    const ausfuehren = () => {
      if (art === 'select') {
        const zeilen = passend();
        return { data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null };
      }
      vorgaenge.push({ art, tabelle, daten: werte, filter: [...filter, ...inFilter.map(([k, v]) => [k, v] as [string, unknown])] });
      if (art === 'insert') {
        if (tabelle === 'mieterhoehungen' && o.vorgangFehler) return { data: null, error: o.vorgangFehler };
        const neu = { id: `${tabelle}-${++laufendeNummer}`, ...werte };
        (daten[tabelle] ??= []).push(neu);
        return { data: einzeln ? neu : [neu], error: null };
      }
      const ziel = passend();
      if (art === 'update') ziel.forEach((z) => Object.assign(z, werte));
      if (art === 'delete') daten[tabelle] = daten[tabelle].filter((z) => !ziel.includes(z));
      return { data: ziel.map((z) => ({ id: z.id })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (w: Zeile) => ((art = 'insert'), (werte = w), b),
      update: (w: Zeile) => ((art = 'update'), (werte = w), b),
      delete: () => ((art = 'delete'), b),
      eq: (k: string, v: unknown) => (filter.push([k, v]), b),
      in: (k: string, v: unknown[]) => (inFilter.push([k, v]), b),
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
      upload: async (pfad: string, bytes: Uint8Array, opt: unknown) => {
        speicher.push({ art: 'upload', tabelle: bucket, daten: { pfad, laenge: bytes.length, opt } });
        return { data: { path: pfad }, error: null };
      },
      remove: async (pfade: string[]) => {
        speicher.push({ art: 'remove', tabelle: bucket, daten: pfade });
        return o.dateiBleibt ? { data: null, error: { message: 'gesperrt' } } : { data: pfade.map((name) => ({ name })), error: null };
      },
      createSignedUrl: async (pfad: string) => ({ data: { signedUrl: `https://speicher.test/${pfad}?token=x` }, error: null }),
    }),
  };
  const ctx: Kontext = {
    db: { from, storage },
    benutzerId: 'u1',
    rollen: new Set(['admin']),
    heute: '2026-12-06',
    stichtag: new Date(2026, 11, 6, 12),
    email: o.email === undefined ? 'Muster@niimmo.de' : o.email,
    briefMittel: o.briefMittel ?? MITTEL,
  };
  return { ctx, daten, vorgaenge, speicher };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};
const vorschau = werkzeug('mieterhoehungsverlangen_vorschau');
const ablegen = werkzeug('mieterhoehungsverlangen_ablegen');

const EINGABE = {
  mietvertrag_id: VERTRAG,
  neue_kaltmiete: 560,
  begruendungsart: 'mietspiegel',
  begruendung: 'Mietspiegel Sehnde 2025, Feld C3: 8,10–9,40 €/m².',
};

const text = (seiten: unknown) => (seiten as string[][]).flat().join('\n');

describe('Katalog', () => {
  it('Vorschau liest nur, Ablegen schreibt; beide nur für Admins', () => {
    expect(vorschau.schreibt).toBe(false);
    expect(ablegen.schreibt).toBe(true);
    expect(vorschau.rollen).toEqual(['admin']);
    expect(ablegen.rollen).toEqual(['admin']);
    expect(ablegen.eingabe.properties).toHaveProperty('trotz_kappungsgrenze');
    expect(vorschau.eingabe.properties).not.toHaveProperty('trotz_kappungsgrenze');
  });
});

describe('Textaufnahme der Vorschau', () => {
  it('ändert das PDF nicht und liefert die gedruckten Zeilen', async () => {
    const daten: MieterhoehungPdfData = {
      anrede: 'Frau', mieterName: 'Erika Beispiel', mieterNachname: 'Beispiel', mieterAdresse: 'Musterweg 1', mieterPlzOrt: '31319 Sehnde',
      immobilieName: 'Haus A', immobilieAdresse: 'Musterstraße 1, 31319 Sehnde', einheitBezeichnung: 'WE 3',
      aktuelleKaltmiete: 500, aktuelleBetriebskosten: 120, neueKaltmiete: 560, neueBetriebskosten: 120,
      datum: '06.12.2026', wirksamDatum: '01.03.2027', begruendungsart: 'mietspiegel', begruendungText: 'Mietspiegel 2025.',
      unterzeichner: { email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster', unterschrift: 'Maria Muster', funktion: 'Hausverwaltung', telefon: '0' },
    };
    const norm = async (b: Blob) => Buffer.from(await b.arrayBuffer()).toString('latin1')
      .replace(/\/CreationDate \(D:[^)]*\)/g, '').replace(/\/ID \[ <[0-9A-F]+> <[0-9A-F]+> \]/g, '');
    const mittel = await MITTEL();
    const aufnahme = mitTextaufnahme(mittel.neuesPdf);
    const mit = await norm(mieterhoehungSetzen(daten, { ...mittel, neuesPdf: aufnahme.neuesPdf }, { vorlage: STARTVORLAGEN.mieterhoehung }));
    const ohne = await norm(mieterhoehungSetzen(daten, mittel, { vorlage: STARTVORLAGEN.mieterhoehung }));
    expect(mit).toBe(ohne);
    const zeilen = aufnahme.seiten().flat();
    expect(zeilen).toContain('Sehr geehrte Frau Beispiel,');
    expect(zeilen.some((z) => z.startsWith('für die von Ihnen gemietete Wohnung in Haus A'))).toBe(true);
    // Blocksatz setzt Wort für Wort; die Aufnahme fügt die Zeile wieder zusammen
    expect(zeilen.every((z) => !/^\S+$/.test(z) || z.length > 3 || /^\d/.test(z))).toBe(true);
    // Fußzeile (Register, Geschäftsführer) gehört nicht in die Vorschau
    expect(zeilen.join(' ')).not.toContain('Registergericht');
  });
});

describe('mieterhoehungsverlangen_vorschau', () => {
  it('rechnet den Wirksamkeitstag aus dem Zugang, zeigt den Text und schreibt nichts', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = await vorschau.ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    // Brief vom 06.12., Zugang +3 Tage am 09.12. → Beginn des dritten Kalendermonats danach (§ 558b Abs. 1 BGB)
    expect(r.zugang_am).toBe('2026-12-09');
    expect(r.wirksam_ab).toBe('2027-03-01');
    expect(r.unterzeichner).toBe('Maria Muster (M. A.)');
    expect(r.anschrift).toBe('Musterstraße 1, 31319 Sehnde');
    expect(r.kappungsgrenze).toMatchObject({ prozent: 20, ausgangsmiete: 500, hoechstens_kaltmiete: 600, ueberschritten: false });
    expect(r.erhoehung_kaltmiete_prozent).toBe(12);
    const brief = text(r.brieftext);
    expect(brief).toContain('Zustimmung zur Mieterhöhung nach § 558 BGB');
    expect(brief).toContain('Sehr geehrte Frau Beispiel,');
    expect(brief).toContain('01.03.2027');
    expect(brief).toContain('Haus A, Musterstraße 1, 31319 Sehnde, Wohnung, 1. OG,');
    expect(brief).toContain('2 Zimmer, 62,5 m²');
    // Kopf in Lesereihenfolge: erst die Anschrift, dann der Rückfragenblock
    const zeilen = (r.brieftext as string[][])[0];
    expect(zeilen.slice(1, 5)).toEqual(['Frau', 'Erika Beispiel', 'Musterstraße 1', '31319 Sehnde']);
    expect(zeilen[5]).toBe('Rückfragen richten Sie bitte an:');
    expect(brief).toContain('Mietspiegel Sehnde 2025, Feld C3');
    expect(brief).toContain('Maria Muster (M. A.)');
    expect(vorgaenge).toEqual([]);
    expect(speicher).toEqual([]);
  });

  it('nimmt Zugang, Anschrift, Anrede und Unterzeichner aus der Eingabe', async () => {
    const { ctx } = attrappe();
    const r = await vorschau.ausfuehren({
      ...EINGABE, zugang_am: '2027-01-02', anschrift_strasse: 'Postweg 5', anschrift_plz_ort: '30159 Hannover', anrede: '',
      unterzeichner_email: 'vogel@niimmo.de',
    }, ctx) as Record<string, unknown>;
    expect(r.wirksam_ab).toBe('2027-04-01');
    expect(r.anschrift).toBe('Postweg 5, 30159 Hannover');
    const brief = text(r.brieftext);
    expect(brief).toContain('Guten Tag Erika Beispiel,');
    expect(brief).toContain('Bernd Vogel');
  });

  it('spricht eine Firma nie mit Herr/Frau an und findet den Unterzeichner unabhängig von der Schreibweise', async () => {
    const { ctx, daten } = attrappe({ mieter: [{ vorname: null, nachname: null, firmenname: 'Muster GmbH', anrede: 'Herr' }], email: 'vogel@niimmo.de' });
    daten.briefunterzeichner[1].email = 'Vogel@NiImmo.de';
    const r = await vorschau.ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    const brief = text(r.brieftext);
    expect(brief).toContain('Guten Tag Muster GmbH,');
    expect(brief).not.toContain('Herrn');
    expect(r.unterzeichner).toBe('Bernd Vogel');
  });

  it('spricht mehrere Mieter neutral an', async () => {
    const { ctx } = attrappe({ mieter: [
      { vorname: 'Max', nachname: 'Muster', firmenname: null, anrede: 'Herr' },
      { vorname: 'Erika', nachname: 'Muster', firmenname: null, anrede: 'Frau' },
    ] });
    const r = await vorschau.ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    expect(r.empfaenger).toBe('Max Muster & Erika Muster');
    expect(text(r.brieftext)).toContain('Guten Tag Max Muster und Erika Muster,');
  });

  it('warnt über der Kappungsgrenze und rechnet am angespannten Markt mit 15 %', async () => {
    const { ctx } = attrappe({ angespannt: true });
    const r = await vorschau.ausfuehren({ ...EINGABE, neue_kaltmiete: 580 }, ctx) as Record<string, unknown>;
    expect(r.kappungsgrenze).toMatchObject({ prozent: 15, hoechstens_kaltmiete: 575, ueberschritten: true });
    expect((r.hinweise as string[])[0]).toContain('Kappungsgrenze von 15 %');
  });

  it('weist auf die Sperrfrist des § 558 Abs. 1 BGB hin', async () => {
    const { ctx } = attrappe({ vertrag: { letzte_mieterhoehung_am: '2026-06-01' } });
    const r = await vorschau.ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    expect((r.hinweise as string[]).join(' ')).toContain('erst seit 9 Monaten unverändert');
  });

  it('lehnt ab, was der Dialog sperrt', async () => {
    const fall = async (o: Parameters<typeof attrappe>[0], eingabe: Record<string, unknown> = EINGABE) =>
      vorschau.ausfuehren(eingabe, attrappe(o).ctx).then(() => null, (e: unknown) => e);
    const vereinbart = await fall({ erhoehungen: [{ id: 'm1', status: 'zugestimmt', wirksam_ab: '2027-02-01', alte_kaltmiete: 480, neue_kaltmiete: 500, neue_betriebskosten: 120, verlangt_am: '2026-10-01' }] });
    expect(vereinbart).toBeInstanceOf(Fachfehler);
    expect((vereinbart as Error).message).toContain('bereits vereinbart');
    expect(((await fall({ vertrag: { mietanpassung_art: 'staffel' } })) as Error).message).toContain('Staffelmiete');
    expect(((await fall({ vertrag: { mietanpassung_art: 'index' } })) as Error).message).toContain('indexanpassung_erfassen');
    expect(((await fall({ vertrag: { ende_datum: '2026-11-30' } })) as Error).message).toContain('beendet');
    expect(((await fall({ vertrag: { ende_datum: '2027-01-31' } })) as Error).message).toContain('vor dem Wirksamwerden');
    expect(((await fall({}, { ...EINGABE, neue_kaltmiete: 500 })) as Error).message).toContain('nicht über der bisherigen');
    expect(((await fall({}, { ...EINGABE, begruendung: '   ' })) as Error).message).toContain('Begründung ist leer');
    expect(((await fall({}, { ...EINGABE, zugang_am: '2026-12-01' })) as Error).message).toContain('nicht vor dem Schreiben');
    expect(((await fall({ email: 'buchhaltung@niimmo.de' })) as Error).message).toContain('unterzeichner_email');
    expect(((await fall({}, { ...EINGABE, unterzeichner_email: 'fremd@niimmo.de' })) as Error).message).toContain('nicht als Unterzeichner eingetragen');
    expect(((await fall({ mieter: [] })) as Error).message).toContain('kein Mieter');
    // Fristlos gekündigt (Stufe 3) steht ohne ende_datum bis zur Rückgabe — trotzdem kein Verlangen mehr
    expect(((await fall({ vertrag: { status: 'gekuendigt', raeumungsfrist_bis: '2026-12-20' } })) as Error).message).toContain('fristlos gekündigt');
    expect(((await fall({ vertrag: { start_datum: '2027-01-01' } })) as Error).message).toContain('läuft derzeit nicht');
    expect(((await fall({ vertrag: { status: 'entwurf' } })) as Error).message).toContain('läuft derzeit nicht');
    expect(((await fall({ vertrag: { einheit_id: null } })) as Error).message).toContain('Objekt des Vertrags');
  });
});

describe('mieterhoehungsverlangen_ablegen', () => {
  it('legt PDF, Dokumentzeile und Vorgang an wie der Dialog', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = await ablegen.ausfuehren({ freigegebene_vorlage_version: 1, ...EINGABE, neue_betriebskosten: 130 }, ctx) as Record<string, unknown>;
    expect(r.ok).toBe(true);
    const upload = speicher.find((s) => s.art === 'upload')?.daten as { pfad: string; laenge: number; opt: unknown };
    expect(upload.pfad).toMatch(new RegExp(`^mieterhoehungen/${VERTRAG}/Mieterhoehung_2026-12-06_\\d{6}\\.pdf$`));
    expect(upload.laenge).toBeGreaterThan(100_000);
    expect(upload.opt).toEqual({ contentType: 'application/pdf', upsert: false });
    const dokument = vorgaenge.find((v) => v.tabelle === 'dokumente')?.daten as Zeile;
    expect(dokument).toMatchObject({
      titel: 'Mieterhöhung 6.12.2026', pfad: upload.pfad, kategorie: 'Schriftverkehr', dateityp: 'application/pdf',
      mietvertrag_id: VERTRAG, kanal: 'claude', erstellt_von: 'u1',
    });
    const vorgang = vorgaenge.find((v) => v.tabelle === 'mieterhoehungen')?.daten as Zeile;
    expect(vorgang).toMatchObject({
      mietvertrag_id: VERTRAG, verlangt_am: '2026-12-06', wirksam_ab: '2027-03-01', alte_kaltmiete: 500, alte_betriebskosten: 120,
      neue_kaltmiete: 560, neue_betriebskosten: 130, begruendungsart: 'mietspiegel', dokument_pfad: upload.pfad, status: 'verlangt',
    });
    // Die Vertragsmiete schreibt das Verlangen nie (§ 558b BGB) — nur die Datenbank zum Wirksamkeitstag
    expect(vorgaenge.some((v) => v.tabelle === 'mietvertrag')).toBe(false);
    expect(r.link).toContain(upload.pfad);
    expect(r.dokument_id).toBe('dokumente-1');
  });

  it('legt ohne Briefbilder nichts ab; die Vorschau sagt es', async () => {
    const { ctx, speicher } = attrappe({ briefMittel: OHNE_BILDER });
    await expect(ablegen.ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx)).rejects.toThrow('nicht abrufbar');
    expect(speicher).toEqual([]);
    const r = await vorschau.ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    expect(r.hinweis_briefbogen).toContain('nicht abrufbar');
  });

  it('meldet eine liegengebliebene Datei mit Pfad, wenn das Aufräumen scheitert', async () => {
    const { ctx, daten } = attrappe({ vorgangFehler: { message: 'nope', code: '23514' }, dateiBleibt: true });
    const fehler = await ablegen.ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx).then(() => null, (e: Error) => e);
    expect(fehler?.message).toContain('Die Werte verletzen eine Regel der Datenbank.');
    expect(fehler?.message).toMatch(/PDF-Datei blieb im Speicher \(mieterhoehungen\//);
    expect(daten.dokumente).toEqual([]);
  });

  it('prüft das Recht für Claude vor dem Hochladen', async () => {
    const { ctx, speicher } = attrappe({ ohneRecht: true });
    await expect(ablegen.ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx)).rejects.toBeInstanceOf(Fachfehler);
    expect(speicher).toEqual([]);
  });

  it('legt über der Kappungsgrenze nur nach ausdrücklicher Bestätigung ab', async () => {
    const ohne = attrappe();
    await expect(ablegen.ausfuehren({ freigegebene_vorlage_version: 1, ...EINGABE, neue_kaltmiete: 620 }, ohne.ctx)).rejects.toThrow('trotz_kappungsgrenze');
    expect(ohne.speicher).toEqual([]);
    const mit = attrappe();
    const r = await ablegen.ausfuehren({ freigegebene_vorlage_version: 1, ...EINGABE, neue_kaltmiete: 620, trotz_kappungsgrenze: true }, mit.ctx) as Record<string, unknown>;
    expect(r.ok).toBe(true);
  });

  it('ersetzt ein offenes Verlangen nur nach Bestätigung und zieht es zurück', async () => {
    const offen = [{ id: 'm1', status: 'verlangt', wirksam_ab: '2027-02-01', alte_kaltmiete: 500, neue_kaltmiete: 540, neue_betriebskosten: 120, verlangt_am: '2026-11-02' }];
    const ohne = attrappe({ erhoehungen: offen });
    await expect(ablegen.ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ohne.ctx)).rejects.toThrow('offene_verlangen_ersetzen');
    expect(ohne.speicher).toEqual([]);
    const mit = attrappe({ erhoehungen: structuredClone(offen) });
    const r = await ablegen.ausfuehren({ freigegebene_vorlage_version: 1, ...EINGABE, offene_verlangen_ersetzen: true }, mit.ctx) as Record<string, unknown>;
    expect(r.zurueckgezogene_verlangen).toBe(1);
    const rueckzug = mit.vorgaenge.find((v) => v.art === 'update' && v.tabelle === 'mieterhoehungen');
    expect(rueckzug?.daten).toMatchObject({ status: 'zurueckgezogen' });
    expect(rueckzug?.filter).toEqual(expect.arrayContaining([['status', 'verlangt'], ['id', ['m1']]]));
    expect(mit.daten.mieterhoehungen.find((z) => z.id === 'm1')?.status).toBe('zurueckgezogen');
  });

  it('nimmt Datei und Dokumentzeile zurück, wenn der Vorgang scheitert', async () => {
    const { ctx, speicher, daten } = attrappe({ vorgangFehler: { message: 'nope', code: 'P0001', hint: 'STAFFEL_ODER_INDEX' } });
    await expect(ablegen.ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx)).rejects.toThrow('Staffel- oder Indexmiete');
    expect(daten.dokumente).toEqual([]);
    const entfernt = speicher.find((s) => s.art === 'remove')?.daten as string[];
    expect(entfernt[0]).toMatch(/^mieterhoehungen\//);
  });
});
