import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { readFileSync } from 'node:fs';

import { WERKZEUGE, SERVER } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import type { BriefMittel } from '../../../supabase/functions/_shared/briefbogen.ts';
import { ABRECHNUNG_MAIL_STARTVORLAGE } from '../../../supabase/functions/_shared/nebenkostenabrechnungMail.ts';
import { BKA_STARTVORLAGE } from '../../../supabase/functions/_shared/bkaVorlage.ts';

// Betriebskostenabrechnung als Schreiben und Versand über Claude (11.12.2026). Gerechnet wird wie Schritt 3 (die Rechnung
// prüft nebenkostenAbrechnung.test.ts); hier geht es um Sperren, Ablage, Freigabe-Code, den Aufruf von
// send-nebenkostenabrechnung und den Versandnachweis. Seit 16.12.2026 nach der Schreibvorlage auf dem Briefbogen.

type Zeile = Record<string, unknown>;
interface Vorgang { art: string; tabelle: string; daten?: unknown }
interface Aufruf { name: string; body: Record<string, unknown> }

const O1 = '11111111-1111-4111-8111-111111111111';
const V1 = 'b0000000-0000-4000-8000-000000000001';
const STICHTAG = new Date(2026, 11, 11, 12);
const bild = (datei: string, typ: string) => `data:${typ};base64,${readFileSync(`public/brief/${datei}`).toString('base64')}`;
const BILDER = {
  logo: bild('niimmo-logo.png', 'image/png'),
  ihk: bild('ihk-hannover.png', 'image/png'),
  creditreform: bild('creditreform.jpg', 'image/jpeg'),
};
const mittel = (ohneBilder = false): (() => Promise<BriefMittel>) =>
  async () => ({ neuesPdf: () => new jsPDF('p', 'mm', 'a4'), bilder: ohneBilder ? { ...BILDER, ihk: null } : BILDER });
const STAND = '2026-12-16T10:00:00.000000+00:00';
const vorlageZeile = (version: number, status: string, inhalt: unknown = BKA_STARTVORLAGE) => ({
  id: `sv${version}`, schluessel: 'betriebskostenabrechnung', art: 'betriebskostenabrechnung', version, status, name: 'Betriebskostenabrechnung',
  notiz: null, basis_version: null, kanal: 'app', created_at: STAND, updated_at: STAND, aktiviert_am: status === 'entwurf' ? null : STAND, inhalt,
});

const art = (id: string, name: string) => ({ id, name, verteilerschluessel_art: null, ist_umlagefaehig: true });
const position = (id: string, von: string, bis: string, betrag: number, nk: ReturnType<typeof art>) => ({
  id, immobilie_id: O1, zahlung_id: null, nebenkostenart_id: nk.id, bezeichnung: null, quelle: 'manuell', gesamtbetrag: String(betrag),
  zeitraum_von: von, zeitraum_bis: bis, ist_umlagefaehig: true, nebenkostenart: nk,
});
const monatsmieten = (vertrag: string, betrag: number) =>
  Array.from({ length: 12 }, (_, i) => ({
    id: `f${i}`, mietvertrag_id: vertrag, sollmonat: `2025-${String(i + 1).padStart(2, '0')}-01`, sollbetrag: betrag, typ: 'Miete', ruecklastschrift_am: null,
  }));

function attrappe(o: { versand?: Zeile[]; rechte?: string[]; ohneBilder?: boolean; vorlagen?: Zeile[]; mieterOhneMail?: boolean; ohneMietkonto?: boolean; antwort?: (body: Record<string, unknown>) => { data: unknown; error: unknown } } = {}) {
  const daten: Record<string, Zeile[]> = {
    immobilien: [{ id: O1, name: 'Objekt Test', adresse: null, strasse: 'Hauptstraße', hausnummer: '1', plz: '30159', ort: 'Hannover' }],
    einheiten: [
      { id: 'e1', immobilie_id: O1, zaehler: '1', qm: 60, einheitentyp: 'Wohnung' },
      { id: 'e2', immobilie_id: O1, zaehler: '2', qm: 40, einheitentyp: 'Wohnung' },
    ],
    mietvertrag: [
      {
        id: V1, einheit_id: 'e1', kaltmiete: 500, betriebskosten: 100, start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
        anzahl_personen: 2, neue_anschrift: null, betriebskosten_modus: null, betriebskosten_positionen: null,
        mietvertrag_mieter: [{ mieter: { vorname: 'Anna', nachname: 'Muster', hauptmail: o.mieterOhneMail ? null : 'Anna@example.org', weitere_mails: o.mieterOhneMail ? null : 'zweit@example.org' } }],
      },
      {
        id: 'v2', einheit_id: 'e2', kaltmiete: 400, betriebskosten: 50, start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
        anzahl_personen: 1, neue_anschrift: null, betriebskosten_modus: null, betriebskosten_positionen: null, mietvertrag_mieter: [],
      },
    ],
    kostenpositionen: [
      position('k1', '2025-01-01', '2025-12-31', 1000, art('a1', 'Gartenpflege')),
      position('k2', '2025-01-01', '2025-12-31', 1500, art('a2', 'Müllbeseitigung')),
    ],
    mietforderungen: o.ohneMietkonto ? [] : [...monatsmieten(V1, 600), ...monatsmieten('v2', 450)],
    nebenkosten_abrechnungen: (o.versand ?? []).map((z) => ({ mietvertrag_id: V1, abrechnungsjahr: 2025, ...z })),
    ki_rechte: (o.rechte ?? ['dokumente_ablegen', 'schreiben_versenden']).map((recht) => ({ user_id: 'u1', recht })),
    dokumente: [],
    briefunterzeichner: [
      { id: 'b1', email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster', unterschrift: 'Maria Muster', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' },
      { id: 'b2', email: 'chef@niimmo.de', kontaktname: 'Herr Max Chef', unterschrift: 'Max Chef', funktion: 'Geschäftsführer', telefon: '05138 - 600 72 71' },
    ],
    schreibvorlagen: [
      ...(o.vorlagen ?? [vorlageZeile(1, 'aktiv')]),
      { ...vorlageZeile(1, 'aktiv', ABRECHNUNG_MAIL_STARTVORLAGE), id: 'svm', schluessel: 'betriebskostenabrechnung_mail', art: 'betriebskostenabrechnung_mail' },
    ],
  };
  const vorgaenge: Vorgang[] = [];
  const speicher: Vorgang[] = [];
  const aufrufe: Aufruf[] = [];
  let nummer = 0;

  const from = (tabelle: string) => {
    const filter: Array<[string, unknown]> = [];
    const inFilter: Array<[string, unknown[]]> = [];
    let art: 'select' | 'insert' | 'upsert' | 'delete' = 'select';
    let werte: Zeile = {};
    let einzeln = false;
    // Gefiltert wird nur nach Spalten, die die Zeile hat (die Attrappe kennt nicht jede Spalte)
    const passend = () => (daten[tabelle] ?? []).filter((z) =>
      filter.every(([k, v]) => !(k in z) || z[k] === v) && inFilter.every(([k, vs]) => !(k in z) || vs.includes(z[k])));
    const ausfuehren = () => {
      if (art === 'select') {
        const zeilen = passend();
        return { data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null };
      }
      vorgaenge.push({ art, tabelle, daten: werte });
      if (art === 'insert' || art === 'upsert') {
        const neu = { id: `${tabelle}-${++nummer}`, ...werte };
        (daten[tabelle] ??= []).push(neu);
        return { data: einzeln ? neu : [neu], error: null };
      }
      const ziel = passend();
      daten[tabelle] = daten[tabelle].filter((z) => !ziel.includes(z));
      return { data: ziel.map((z) => ({ id: z.id })), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (w: Zeile) => ((art = 'insert'), (werte = w), b),
      upsert: (w: Zeile) => ((art = 'upsert'), (werte = w), b),
      delete: () => ((art = 'delete'), b),
      eq: (k: string, v: unknown) => (filter.push([k, v]), b),
      in: (k: string, v: unknown[]) => (inFilter.push([k, v]), b),
      gte: () => b, lte: () => b, is: () => b, order: () => b, range: () => b, limit: () => b,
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
  const rpc = async (name: string, args: unknown) => {
    vorgaenge.push({ art: 'rpc', tabelle: name, daten: args });
    return { data: null, error: null };
  };
  const functions = {
    invoke: async (name: string, opt: { body: Record<string, unknown> }) => {
      aufrufe.push({ name, body: opt.body });
      return o.antwort ? o.antwort(opt.body) : { data: { success: true, recipients: opt.body.recipientEmails, rejected: [] }, error: null };
    },
  };
  const ctx: Kontext = {
    db: { from, storage, rpc, functions },
    benutzerId: 'u1',
    rollen: new Set(['admin']),
    heute: '2026-12-11',
    stichtag: STICHTAG,
    email: 'muster@niimmo.de',
    briefMittel: mittel(o.ohneBilder),
  };
  return { ctx, daten, vorgaenge, speicher, aufrufe };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};
const EINGABE = { immobilie_id: O1, jahr: 2025, mietvertrag_id: V1 };

describe('Katalog', () => {
  it('Vorschauen lesen nur; Versenden ist zerstörend und braucht den Freigabe-Code', () => {
    for (const name of ['bka_abrechnung_vorschau', 'bka_abrechnung_versand_vorschau']) expect(werkzeug(name).schreibt, name).toBe(false);
    expect(werkzeug('bka_abrechnung_ablegen').schreibt).toBe(true);
    expect(werkzeug('bka_abrechnung_ablegen').zerstoerend).toBeFalsy();
    expect(werkzeug('bka_abrechnung_versenden').zerstoerend).toBe(true);
    expect(werkzeug('bka_abrechnung_versenden').eingabe.required).toContain('freigabe_code');
    for (const name of ['bka_abrechnung_vorschau', 'bka_abrechnung_ablegen', 'bka_abrechnung_versand_vorschau', 'bka_abrechnung_versenden']) {
      expect(werkzeug(name).rollen, name).toEqual(['admin']);
    }
    expect(SERVER.version).toBe('1.13.0');
    expect(SERVER.hinweise).toContain('bka_abrechnung_versand_vorschau');
    expect(SERVER.hinweise).not.toContain('Betriebskostenabrechnung als Schreiben');
  });
});

describe('bka_abrechnung_vorschau', () => {
  it('zeigt das Schreiben wie Schritt 3, ohne Mailadressen, und schreibt nichts', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = await werkzeug('bka_abrechnung_vorschau').ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    expect(r.gesperrt).toBe(false);
    expect(r.empfaenger).toBe('Anna Muster');
    expect(r.anschrift).toEqual(['Hauptstraße 1', '30159 Hannover']);
    expect(r.briefdatum).toBe('11.12.2026');
    // 2500 € nach Wohnfläche, 60 von 100 m² = 1500 €; Vorauszahlung 12 × 100 € → 300 € Nachzahlung
    expect(r.kostenanteil).toBe(1500);
    expect(r.vorauszahlungen).toBe(1200);
    expect(r.saldo).toBe(300);
    expect(r.ergebnis).toBe('Nachzahlung');
    expect(r.gefordert).toBe(300);
    // Das Anschreiben im Wortlaut der aktiven Vorlage, mit Kostenübersicht und Zahlungsfrist (Briefdatum + 30 Tage)
    const brief = String(r.brief);
    expect(brief).toContain('Betreff: Betriebskostenabrechnung 2025 – Hauptstraße 1, 30159 Hannover, Einheit 1');
    expect(brief).toContain('Gartenpflege | 600,00 €');
    expect(brief).toContain('Nachzahlung | 300,00 €');
    expect(brief).toContain('Bitte überweisen Sie die Nachzahlung von 300,00 € bis spätestens 10. Januar 2027');
    expect(brief).toContain('Gesamtaufstellung der Betriebskosten 2025');
    expect(r.vorlage).toMatchObject({ schluessel: 'betriebskostenabrechnung', version: 1, status: 'aktiv' });
    expect(r.unterzeichner).toBe('Maria Muster');
    expect(JSON.stringify(r)).not.toContain('@');
    expect(vorgaenge).toEqual([]);
    expect(speicher).toEqual([]);
  });

  it('sperrt bei ungeklärter Vorauszahlung', async () => {
    const { ctx } = attrappe({ ohneMietkonto: true });
    const r = await werkzeug('bka_abrechnung_vorschau').ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    expect(r.gesperrt).toBe(true);
    expect((r.sperren as string[]).join(' ')).toMatch(/Vorauszahlung/);
    await expect(werkzeug('bka_abrechnung_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx)).rejects.toThrow(/vorauszahlung_feststellen/);
  });

  it('lehnt einen Vertrag aus einem anderen Objekt ab', async () => {
    const { ctx } = attrappe();
    await expect(werkzeug('bka_abrechnung_vorschau').ausfuehren({ ...EINGABE, mietvertrag_id: 'c0000000-0000-4000-8000-000000000009' }, ctx))
      .rejects.toThrow(/keiner Einheit des Objekts/);
  });
});

describe('bka_abrechnung_ablegen', () => {
  it('legt das PDF unter Dokumente ab, vermerkt „PDF erstellt“ und schreibt die Anteile fort', async () => {
    const { ctx, vorgaenge, speicher } = attrappe();
    const r = await werkzeug('bka_abrechnung_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ctx) as Record<string, unknown>;
    expect(r.ok).toBe(true);
    expect(String(r.dokument_pfad)).toMatch(new RegExp(`^betriebskostenabrechnungen/${V1}/Betriebskostenabrechnung_2025_2026-12-11_\\d{6}\\.pdf$`));
    expect(r.dateiname).toBe('Betriebskostenabrechnung_2025_Anna_Muster.pdf');
    expect(speicher.map((s) => s.art)).toEqual(['upload']);
    const dokument = vorgaenge.find((x) => x.tabelle === 'dokumente')?.daten as Zeile;
    expect(dokument).toMatchObject({ kategorie: 'Betriebskostenabrechnung', kanal: 'claude', mietvertrag_id: V1, titel: 'Betriebskostenabrechnung 2025 (11.12.2026)' });
    const nachweis = vorgaenge.find((x) => x.tabelle === 'nebenkosten_abrechnungen')?.daten as Zeile;
    expect(nachweis).toMatchObject({ mietvertrag_id: V1, abrechnungsjahr: 2025, saldo: 300, kosten_gesamt: 1500, vorauszahlungen: 1200 });
    expect(nachweis.pdf_erstellt_am).toBeTruthy();
    expect(nachweis.versandt_am).toBeUndefined();
    const anteile = vorgaenge.find((x) => x.tabelle === 'replace_kostenposition_anteile')?.daten as { p_kostenposition_ids: string[] };
    expect(anteile.p_kostenposition_ids).toEqual(['k1', 'k2']);
  });

  it('ohne Briefbilder und ohne Recht wird nichts abgelegt', async () => {
    const ohneBilder = attrappe({ ohneBilder: true });
    await expect(werkzeug('bka_abrechnung_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ohneBilder.ctx)).rejects.toThrow(/Briefbogens/);
    expect(ohneBilder.speicher).toEqual([]);
    const ohneRecht = attrappe({ rechte: [] });
    await expect(werkzeug('bka_abrechnung_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ohneRecht.ctx)).rejects.toThrow(/Recht/);
    expect(ohneRecht.speicher).toEqual([]);
  });
});

describe('Versand', () => {
  it('zeigt die Mail mit allen hinterlegten Adressen und gibt einen Code', async () => {
    const { ctx, aufrufe, vorgaenge } = attrappe();
    const r = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    const mail = r.mail as { an: string[]; betreff: string; text: string; anhang: string };
    expect(mail.an).toEqual(['anna@example.org', 'zweit@example.org']);
    expect(mail.betreff).toBe('Betriebskostenabrechnung 2025 – Einheit 1');
    expect(mail.text).toContain('Nachzahlungsbetrag: 300,00 €');
    expect(mail.anhang).toBe('Betriebskostenabrechnung_2025_Anna_Muster.pdf');
    expect(r.freigabe_code).toMatch(/^[0-9A-F]{8}$/);
    expect(aufrufe).toEqual([]);
    expect(vorgaenge).toEqual([]);
  });

  it('versendet nur mit Code über send-nebenkostenabrechnung und vermerkt danach den Versand', async () => {
    const { ctx, aufrufe, vorgaenge } = attrappe();
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string };
    await expect(werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: 'DEADBEEF' }, ctx)).rejects.toBeInstanceOf(Fachfehler);
    expect(aufrufe).toEqual([]);

    const r = await werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code }, ctx) as Record<string, unknown>;
    expect(r.ok).toBe(true);
    expect(aufrufe).toHaveLength(1);
    const { name, body } = aufrufe[0];
    expect(name).toBe('send-nebenkostenabrechnung');
    expect(body).toMatchObject({
      mietvertragId: V1, recipientEmails: ['anna@example.org', 'zweit@example.org'], recipientName: 'Anna Muster',
      immobilieAdresse: 'Hauptstraße 1, 30159 Hannover', einheitBezeichnung: 'Einheit 1', abrechnungsjahr: 2025, geforderteNachzahlung: 300, nachzahlungHinweis: null,
    });
    const pdf = Buffer.from(String(body.pdfBase64), 'base64').toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('Betriebskostenabrechnung');
    const nachweis = vorgaenge.find((x) => x.tabelle === 'nebenkosten_abrechnungen')?.daten as Zeile;
    expect(nachweis).toMatchObject({ versandt_an: 'anna@example.org, zweit@example.org', saldo: 300 });
    expect(nachweis.versandt_am).toBeTruthy();
    expect(vorgaenge.some((x) => x.tabelle === 'replace_kostenposition_anteile')).toBe(true);
  });

  it('nur an Adressen der Mieter', async () => {
    const { ctx, aufrufe } = attrappe();
    await expect(werkzeug('bka_abrechnung_versand_vorschau').ausfuehren({ ...EINGABE, empfaenger: ['fremd@example.org'] }, ctx))
      .rejects.toThrow(/nicht hinterlegt/);
    const ohne = attrappe({ mieterOhneMail: true });
    await expect(werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ohne.ctx)).rejects.toThrow(/Mailadresse/);
    expect(aufrufe).toEqual([]);
  });

  it('braucht das Recht schreiben_versenden', async () => {
    const { ctx, aufrufe } = attrappe({ rechte: ['dokumente_ablegen'] });
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string };
    await expect(werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/Recht/);
    expect(aufrufe).toEqual([]);
  });

  it('ein zweiter Versand nur mit erneut_senden', async () => {
    const { ctx, aufrufe } = attrappe({ versand: [{ saldo: 300, versandt_am: '2026-12-10T09:00:00Z', erstmals_mitgeteilt_am: '2026-12-10T09:00:00Z', fristgerechter_saldo: 300 }] });
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string; hinweise: string[] };
    expect(v.hinweise[0]).toContain('10.12.2026');
    await expect(werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/erneut_senden/);
    expect(aufrufe).toEqual([]);
    await werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code, erneut_senden: true }, ctx);
    expect(aufrufe).toHaveLength(1);
  });

  it('meldet abgelehnte Empfänger und vermerkt nur die angenommenen', async () => {
    const { ctx, vorgaenge } = attrappe({ antwort: () => ({ data: { success: true, recipients: ['anna@example.org'], rejected: ['zweit@example.org'] }, error: null }) });
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string };
    const r = await werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code }, ctx) as Record<string, unknown>;
    expect(r.abgelehnt).toEqual(['zweit@example.org']);
    expect((vorgaenge.find((x) => x.tabelle === 'nebenkosten_abrechnungen')?.daten as Zeile).versandt_an).toBe('anna@example.org');
  });

  it('nimmt niemand an, gibt es keinen Versandnachweis', async () => {
    const { ctx, vorgaenge } = attrappe({ antwort: () => ({ data: { success: true, recipients: [], rejected: ['anna@example.org'] }, error: null }) });
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string };
    await expect(werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/nicht als mitgeteilt/);
    expect(vorgaenge.some((x) => x.tabelle === 'nebenkosten_abrechnungen')).toBe(false);
  });

  it('ohne Antwort der Function: unklar, kein Nachweis', async () => {
    const { ctx, vorgaenge } = attrappe({ antwort: () => { throw new Error('Netz weg'); } });
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string };
    await expect(werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, freigabe_code: v.freigabe_code }, ctx)).rejects.toThrow(/unklar/);
    expect(vorgaenge.some((x) => x.tabelle === 'nebenkosten_abrechnungen')).toBe(false);
  });
});

describe('Schreibvorlage der Abrechnung (16.12.2026)', () => {
  it('Zusatztext, weitere Anlagen und Unterzeichner gelten nur für dieses Schreiben und gehen in den Freigabe-Code ein', async () => {
    const { ctx } = attrappe();
    const zusatz = { zusatztext: 'Grundlage ist die WEG-Jahresabrechnung 2025.', weitere_anlagen: ['WEG-Jahresabrechnung 2025'], unterzeichner_email: 'chef@niimmo.de' };
    const r = await werkzeug('bka_abrechnung_vorschau').ausfuehren({ ...EINGABE, ...zusatz }, ctx) as Record<string, unknown>;
    expect(String(r.brief)).toContain('Grundlage ist die WEG-Jahresabrechnung 2025.');
    expect(String(r.brief)).toContain('3. WEG-Jahresabrechnung 2025');
    expect(r.unterzeichner).toBe('Max Chef');
    const ohne = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(EINGABE, ctx) as { freigabe_code: string };
    const mit = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren({ ...EINGABE, ...zusatz }, ctx) as { freigabe_code: string };
    expect(mit.freigabe_code).not.toBe(ohne.freigabe_code);
    // Der Code der Vorschau ohne Zusatz gilt nicht für ein Schreiben mit Zusatz
    await expect(werkzeug('bka_abrechnung_versenden').ausfuehren({ ...EINGABE, ...zusatz, freigabe_code: ohne.freigabe_code }, ctx)).rejects.toBeInstanceOf(Fachfehler);
  });

  it('das PDF steht auf dem Briefbogen mit Unterzeichner, Anlagenvermerk und den Anlagen', async () => {
    const { ctx, aufrufe } = attrappe();
    const e = { ...EINGABE, zusatztext: 'Grundlage ist die WEG-Jahresabrechnung.' };
    const v = await werkzeug('bka_abrechnung_versand_vorschau').ausfuehren(e, ctx) as { freigabe_code: string };
    await werkzeug('bka_abrechnung_versenden').ausfuehren({ ...e, freigabe_code: v.freigabe_code }, ctx);
    const pdf = Buffer.from(String(aufrufe[0].body.pdfBase64), 'base64').toString('latin1');
    expect(pdf).toContain('Maria Muster');
    expect(pdf).toContain('Anlagen');
    expect(pdf).toContain('Gesamtaufstellung der Betriebskosten 2025');
    expect(pdf).toContain('Einzelabrechnung 2025');
    expect(pdf).toContain('WEG-Jahresabrechnung');
    // Fehler bis 16.12.2026: eigener Kopf mit „— Gruppe —“, fester Unterzeichner (der Name der Geschäftsführung steht zu Recht in der Fußzeile)
    expect(pdf).not.toContain('Gruppe \\u2014');
  });

  it('ohne aktive Vorlage entsteht nichts; ein Entwurf nur in der Vorschau', async () => {
    const ohne = attrappe({ vorlagen: [vorlageZeile(1, 'abgeloest')] });
    await expect(werkzeug('bka_abrechnung_vorschau').ausfuehren(EINGABE, ohne.ctx)).rejects.toThrow(/keine aktive Fassung/);
    await expect(werkzeug('bka_abrechnung_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, ohne.ctx)).rejects.toThrow(/keine aktive Fassung/);
    expect(ohne.speicher).toEqual([]);

    const entwurf = { ...BKA_STARTVORLAGE, schlusssatz: 'Mit Dank für die gute Zusammenarbeit.' };
    const { ctx } = attrappe({ vorlagen: [vorlageZeile(1, 'aktiv'), vorlageZeile(2, 'entwurf', entwurf)] });
    const r = await werkzeug('bka_abrechnung_vorschau').ausfuehren({ ...EINGABE, vorlage_version: 2 }, ctx) as Record<string, unknown>;
    expect(String(r.brief)).toContain('Mit Dank für die gute Zusammenarbeit.');
    expect(String(r.hinweis_vorlage)).toContain('nicht aktiv');
    const aktiv = await werkzeug('bka_abrechnung_vorschau').ausfuehren(EINGABE, ctx) as Record<string, unknown>;
    expect(String(aktiv.brief)).not.toContain('Mit Dank');
    expect(werkzeug('bka_abrechnung_ablegen').eingabe.properties).not.toHaveProperty('vorlage_version');

    // Abgelegt wird nur die Fassung, die der Nutzer gesehen hat (Review 19.12.2026)
    expect(aktiv.vorlage).toMatchObject({ version: 1 });
    expect(werkzeug('bka_abrechnung_ablegen').eingabe.required).toContain('freigegebene_vorlage_version');
    const spaeter = attrappe({ vorlagen: [vorlageZeile(1, 'abgeloest'), vorlageZeile(2, 'aktiv', entwurf)] });
    await expect(werkzeug('bka_abrechnung_ablegen').ausfuehren({ ...EINGABE, freigegebene_vorlage_version: 1 }, spaeter.ctx)).rejects.toThrow(/Aktiv ist Version 2.*nichts abgelegt/);
    expect(spaeter.speicher).toEqual([]);
    expect(spaeter.vorgaenge).toEqual([]);
  });

  it('ein unbekannter Unterzeichner sperrt', async () => {
    const { ctx } = attrappe();
    await expect(werkzeug('bka_abrechnung_vorschau').ausfuehren({ ...EINGABE, unterzeichner_email: 'fremd@example.org' }, ctx))
      .rejects.toThrow(/nicht als Unterzeichner eingetragen/);
  });
});
