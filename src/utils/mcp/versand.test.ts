import { describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { readFileSync } from 'node:fs';

import { WERKZEUGE, SERVER } from '../../../supabase/functions/mcp/server.ts';
import { verarbeite } from '../../../supabase/functions/mcp/protokoll.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { STARTVORLAGEN } from '../../../supabase/functions/_shared/vorlagenKataloge.ts';
import type { BriefMittel } from '../../../supabase/functions/_shared/briefbogen.ts';
import { mahnungMail, mailDatenAusVormerkung } from '../../../supabase/functions/_shared/mahnungMail.ts';
import { ohneKiRechtMeldung, kiTokenAusKopf } from '../../../supabase/functions/_shared/kiRechte.ts';

// Versand über Claude (06.12.2026): Mahnung und Kündigungsbestätigung erstellen, ablegen und — nur mit dem Freigabe-Code
// der Versand-Vorschau — über send-mahnung bzw. send-kuendigungsbestaetigung versenden. Die Attrappe hält die Tabellen im
// Speicher und zeichnet Schreibvorgänge, Speicher und Aufrufe der Functions auf.

type Zeile = Record<string, unknown>;
interface Vorgang { art: string; tabelle: string; daten?: unknown }
interface Aufruf { name: string; body: Record<string, unknown> }
type FunctionAntwort = { data: unknown; error: unknown };

const VERTRAG = 'a0000000-0000-4000-8000-000000000001';
const bild = (datei: string, typ: string) => `data:${typ};base64,${readFileSync(`public/brief/${datei}`).toString('base64')}`;
const BILDER = {
  logo: bild('niimmo-logo.png', 'image/png'),
  ihk: bild('ihk-hannover.png', 'image/png'),
  creditreform: bild('creditreform.jpg', 'image/jpeg'),
};
const MITTEL: () => Promise<BriefMittel> = async () => ({ neuesPdf: () => new jsPDF('p', 'mm', 'a4'), bilder: BILDER });

const miete = (monat: string) => ({
  mietvertrag_id: VERTRAG, sollmonat: `${monat}-01`, sollbetrag: 620, faelligkeitsdatum: `${monat}-08`, typ: 'Miete', ruecklastschrift_am: null,
});
const PFAD_MAHNUNG = `mahnungen/${VERTRAG}/Mahnung_Stufe1_2026-12-06_101010.pdf`;
const PFAD_BESTAETIGUNG = `kuendigungen/${VERTRAG}/Kuendigungsbestaetigung_2026-12-06_101010.pdf`;

function attrappe(o: {
  vertrag?: Zeile;
  forderungen?: Zeile[];
  zahlungen?: Zeile[];
  versand?: Zeile[];
  dokumente?: Zeile[];
  rechte?: string[];
  mieter?: Zeile[];
  logs?: Zeile[];
  antwort?: (name: string, body: Record<string, unknown>, nr: number) => FunctionAntwort;
} = {}) {
  const daten: Record<string, Zeile[]> = {
    mietvertrag: [{
      id: VERTRAG, einheit_id: 'e1', status: 'aktiv', start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
      kaltmiete: 500, betriebskosten: 120, letzte_mieterhoehung_am: null, mietanpassung_art: null, raeumungsfrist_bis: null,
      mahnstufe: 0, letzte_mahnung_am: null, vertragsart: 'wohnraum', kuendigungsverzicht_bis: null, kaution_betrag: 1500,
      kaution_ist: 1500, neue_anschrift: null,
      einheiten: { bezeichnung: null, zaehler: 3, einheitentyp: 'Wohnung', immobilien: { name: 'Haus A', adresse: 'Musterstraße 1, 31319 Sehnde' } },
      ...o.vertrag,
    }],
    einheiten: [{ id: 'e1', immobilie_id: 'i1', einheitentyp: 'Wohnung', etage: '1. OG', qm: 62.5, anzahl_zimmer: 2, bezeichnung: null }],
    immobilien: [{ id: 'i1', name: 'Haus A', adresse: 'Musterstraße 1, 31319 Sehnde', strasse: null, hausnummer: null, plz: null, ort: null, objekttyp: null }],
    mietvertrag_mieter: (o.mieter ?? [{ id: 'm1', vorname: 'Erika', nachname: 'Beispiel', firmenname: null, anrede: 'Frau', hauptmail: 'Erika@Beispiel.de', weitere_mails: 'zweit@beispiel.de' }])
      .map((m, i) => ({ mietvertrag_id: VERTRAG, position: i + 1, mieter: m })),
    mietforderungen: o.forderungen ?? [miete('2026-10'), miete('2026-11')],
    zahlungen: o.zahlungen ?? [],
    mahnung_versand: (o.versand ?? []).map((z) => ({ mietvertrag_id: VERTRAG, ...z })),
    marktdaten: [],
    briefunterzeichner: [
      { id: 'b1', email: 'muster@niimmo.de', kontaktname: 'Frau Maria Muster, M. A.', unterschrift: 'Maria Muster (M. A.)', funktion: 'Hausverwaltung', telefon: '05138 - 600 72 70' },
    ],
    schreibvorlagen: Object.entries(STARTVORLAGEN).map(([schluessel, inhalt]) => ({
      id: `sv-${schluessel}`, schluessel, art: schluessel, version: 1, status: 'aktiv', notiz: null, kanal: 'app',
      created_at: '2026-12-19T10:00:00Z', updated_at: '2026-12-19T10:00:00Z', aktiviert_am: '2026-12-19T10:00:00Z', inhalt,
    })),
    ki_rechte: (o.rechte ?? ['dokumente_ablegen', 'schreiben_versenden']).map((recht) => ({ user_id: 'u1', recht })),
    dokumente: (o.dokumente ?? []).map((z) => ({ mietvertrag_id: VERTRAG, geloescht: false, ...z })),
    activity_logs: o.logs ?? [],
  };
  const vorgaenge: Vorgang[] = [];
  const speicher: Vorgang[] = [];
  const aufrufe: Aufruf[] = [];
  let nummer = 0;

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
      vorgaenge.push({ art, tabelle, daten: werte });
      if (art === 'insert') {
        // Vorgaben der DB: dokumente.geloescht = false, activity_logs.created_at = now()
        const vorgabe = tabelle === 'dokumente' ? { geloescht: false } : tabelle === 'activity_logs' ? { created_at: '2026-12-06T09:30:00Z' } : {};
        const neu = { id: `${tabelle}-${++nummer}`, ...vorgabe, ...werte };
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
      limit: () => b,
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
  const functions = {
    invoke: async (name: string, opt: { body: Record<string, unknown> }) => {
      aufrufe.push({ name, body: opt.body });
      return o.antwort ? o.antwort(name, opt.body, aufrufe.length) : { data: { success: true }, error: null };
    },
  };
  const ctx: Kontext = {
    db: { from, storage, functions },
    benutzerId: 'u1',
    rollen: new Set(['admin']),
    heute: '2026-12-06',
    stichtag: new Date(2026, 11, 6, 12),
    email: 'muster@niimmo.de',
    briefMittel: MITTEL,
  };
  return { ctx, daten, vorgaenge, speicher, aufrufe };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};
const text = (seiten: unknown) => (seiten as string[][]).flat().join('\n');
const abgelehnt = (status: number, meldung: string): FunctionAntwort => ({
  data: null,
  error: { message: 'non-2xx', context: { status, json: async () => ({ error: meldung }) } },
});

/** Eine vorgemerkte Mahnung der Stufe 1, wie send-mahnung sie beim Ablegen speichert */
const VORMERKUNG = {
  id: 'v1', stufe: 1, status: 'vorgemerkt', dokument_pfad: PFAD_MAHNUNG, zahlungsfrist: '2026-12-13', kuendigung: null,
  betraege: { gesamtRueckstand: 1240, mahnkostenGesamt: 11, verzugszinsenGesamt: 7.5, zahlungsfristTage: 7 },
  erstellt_am: '2026-12-06T09:10:10Z',
};
const VORGEMERKT = { versand: [VORMERKUNG], dokumente: [{ pfad: PFAD_MAHNUNG }] };

describe('Katalog', () => {
  it('Vorschauen lesen nur; Ablegen schreibt; Versenden schreibt und meldet destructiveHint', async () => {
    for (const name of ['mahnung_vorschau', 'mahnung_versand_vorschau', 'kuendigungsbestaetigung_vorschau', 'kuendigungsbestaetigung_versand_vorschau']) {
      expect(werkzeug(name).schreibt, name).toBe(false);
    }
    for (const name of ['mahnung_ablegen', 'kuendigungsbestaetigung_ablegen']) {
      expect(werkzeug(name).schreibt, name).toBe(true);
      expect(werkzeug(name).zerstoerend, name).toBeFalsy();
    }
    for (const name of ['mahnung_versenden', 'kuendigungsbestaetigung_versenden']) {
      expect(werkzeug(name).zerstoerend, name).toBe(true);
      expect(werkzeug(name).eingabe.required, name).toContain('freigabe_code');
      expect(werkzeug(name).rollen).toEqual(['admin']);
    }
    const { ctx } = attrappe();
    const liste = await verarbeite({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, WERKZEUGE, ctx, SERVER) as { result: { tools: { name: string; annotations: Record<string, unknown> }[] } };
    expect(liste.result.tools.find((t) => t.name === 'mahnung_versenden')?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(SERVER.hinweise).toContain('freigabe_code');
    expect(SERVER.version).toBe('1.13.0');
  });
});

describe('mahnung_vorschau', () => {
  it('rechnet Rückstand, Posten, Zinsen und Frist wie der Dialog und schreibt nichts', async () => {
    const { ctx, vorgaenge, speicher, aufrufe } = attrappe();
    const r = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG }, ctx) as Record<string, unknown>;
    expect(r.mahnstufe_neu).toBe(1);
    expect(r.art).toBe('1. Zahlungserinnerung');
    expect(r.rueckstand).toBe(1240);
    expect(r.offene_posten).toEqual([{ monat: 'Oktober 2026', betrag: 620 }, { monat: 'November 2026', betrag: 620 }]);
    expect(r.verzugszinsen).toBeGreaterThan(0);
    expect(r.mahnkosten).toEqual({ je_schreiben: 11, schreiben: 1, gesamt: 11 });
    // Mailadresse hinterlegt: Vorgabe E-Mail, Frist 7 Tage
    expect(r.versandweg).toBe('email');
    expect(r.zahlungsfrist).toBe('13.12.2026');
    expect(r.mailadressen).toEqual(['erika@beispiel.de', 'zweit@beispiel.de']);
    expect(r.gesperrt).toBe(false);
    const brief = text(r.brieftext);
    expect(brief).toContain('Oktober 2026');
    expect(brief).toContain('13.12.2026');
    expect(brief).toContain('Maria Muster (M. A.)');
    expect(vorgaenge).toEqual([]);
    expect(speicher).toEqual([]);
    expect(aufrufe).toEqual([]);
  });

  it('nimmt per Post die längere Frist und rechnet ohne Zinsen, wenn gewünscht', async () => {
    const { ctx } = attrappe();
    const r = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandweg: 'post', verzugszinsen_berechnen: false }, ctx) as Record<string, unknown>;
    expect(r.zahlungsfrist).toBe('16.12.2026');
    expect(r.verzugszinsen).toBe(0);
    expect(r.gesamtbetrag).toBe(1251);
  });

  it('sperrt ohne Rückstand, bei unklarem Versand und eine Stufe 3 ohne Kündigungsgrund', async () => {
    const ohne = attrappe({ forderungen: [] });
    const r1 = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG }, ohne.ctx) as Record<string, unknown>;
    expect(r1.sperren).toContain('Es ist kein fälliger Rückstand offen — es gibt nichts zu mahnen.');

    const unklar = attrappe({ versand: [{ id: 'x', stufe: 1, status: 'wird_versendet', dokument_pfad: PFAD_MAHNUNG, versandart: 'email', erstellt_am: '2026-12-06T08:00:00Z', aktualisiert_am: '2026-12-06T08:00:00Z' }] });
    const r2 = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG }, unklar.ctx) as Record<string, unknown>;
    expect((r2.sperren as string[]).join(' ')).toContain('unklar');
    await expect(werkzeug('mahnung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG }, unklar.ctx)).rejects.toThrow(/unklar/);
    expect(unklar.speicher).toEqual([]);

    // Stufe 3 mit nur einer offenen Monatsmiete: keine fristlose Kündigung (§ 543 Abs. 2 Satz 1 Nr. 3 BGB)
    const stufe3 = attrappe({ vertrag: { mahnstufe: 2, letzte_mahnung_am: '2026-11-20T10:00:00Z' }, forderungen: [miete('2026-11')] });
    const r3 = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, folge_fortsetzen: true }, stufe3.ctx) as Record<string, unknown>;
    expect(r3.mahnstufe_neu).toBe(3);
    expect(r3.gesperrt).toBe(true);
    // Stufe 3 geht nie per Mail: Vorgabe Post, Mail ausdrücklich gesperrt
    expect(r3.versandweg).toBe('post');
    const mail = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandweg: 'email', folge_fortsetzen: true }, stufe3.ctx) as Record<string, unknown>;
    expect((mail.sperren as string[]).join(' ')).toContain('Schriftform');
  });

  it('verlangt bei ausgeglichener Mahnfolge eine Entscheidung', async () => {
    // Stufe 1 seit August, August bezahlt; der neue Rückstand ist November
    const { ctx } = attrappe({
      vertrag: { mahnstufe: 1, letzte_mahnung_am: '2026-08-20T10:00:00Z' },
      forderungen: [miete('2026-08'), miete('2026-11')],
      zahlungen: [{ mietvertrag_id: VERTRAG, betrag: 620, buchungsdatum: '2026-09-01', kategorie: 'Miete', zugeordneter_monat: '2026-08' }],
    });
    const r = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG }, ctx) as Record<string, unknown>;
    expect((r.sperren as string[]).join(' ')).toContain('mahnstufe_zuruecksetzen');
    const weiter = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, folge_fortsetzen: true }, ctx) as Record<string, unknown>;
    expect((weiter.sperren as string[]).join(' ')).not.toContain('mahnstufe_zuruecksetzen');
    expect(weiter.mahnstufe_neu).toBe(2);
  });
});

describe('mahnung_ablegen', () => {
  it('legt das Schreiben ab und merkt es bei send-mahnung vor, ohne die Mahnstufe zu ändern', async () => {
    const { ctx, daten, speicher, aufrufe, vorgaenge } = attrappe();
    const r = await werkzeug('mahnung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG }, ctx) as Record<string, unknown>;
    const pfad = r.dokument_pfad as string;
    expect(pfad).toMatch(new RegExp(`^mahnungen/${VERTRAG}/Mahnung_Stufe1_2026-12-06_\\d{6}\\.pdf$`));
    expect(speicher[0]).toMatchObject({ art: 'upload', daten: { pfad } });
    expect(daten.dokumente[0]).toMatchObject({ pfad, kategorie: 'Schriftverkehr', kanal: 'claude', titel: '1. Zahlungserinnerung 6.12.2026', mietvertrag_id: VERTRAG });
    expect(aufrufe).toHaveLength(1);
    expect(aufrufe[0].name).toBe('send-mahnung');
    expect(aufrufe[0].body).toMatchObject({ versandart: 'vormerken', mietvertragId: VERTRAG, mahnstufe: 1, pdfPath: pfad, fristDatum: '2026-12-13' });
    expect(aufrufe[0].body.betraege).toMatchObject({ gesamtRueckstand: 1240, mahnkostenGesamt: 11, zahlungsfristTage: 7 });
    // ohne Kündigung (Stufe 1): das Feld bleibt leer und fällt beim Versand als JSON weg
    expect(aufrufe[0].body.kuendigung).toBeUndefined();
    expect(vorgaenge.some((v) => v.tabelle === 'mietvertrag')).toBe(false);
    expect(r.link).toContain(pfad);
  });

  it('nimmt das Schreiben wieder heraus, wenn send-mahnung das Vormerken ablehnt', async () => {
    const { ctx, daten, speicher, aufrufe } = attrappe({ antwort: () => abgelehnt(409, 'Dieses Schreiben ist bereits mit anderen Werten vorgemerkt.') });
    await expect(werkzeug('mahnung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG }, ctx)).rejects.toThrow('bereits mit anderen Werten vorgemerkt. Das Schreiben wurde wieder entfernt.');
    expect(aufrufe).toHaveLength(1);
    expect(daten.dokumente).toEqual([]);
    expect(speicher.map((s) => s.art)).toEqual(['upload', 'remove']);
  });

  it('wiederholt bei unklarem Ausgang einmal (Vormerken ist idempotent)', async () => {
    const { ctx, aufrufe, daten } = attrappe({ antwort: (_n, _b, nr) => (nr === 1 ? abgelehnt(503, 'kurz weg') : { data: { success: true }, error: null }) });
    await werkzeug('mahnung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG }, ctx);
    expect(aufrufe).toHaveLength(2);
    expect(daten.dokumente).toHaveLength(1);
  });

  it('legt nur nach der Fassung ab, die der Nutzer in der Vorschau gesehen hat (Review 19.12.2026)', async () => {
    const { ctx, speicher, aufrufe } = attrappe({ vertrag: { ende_datum: '2027-02-28', kuendigungsdatum: '2027-02-28' } });
    const gezeigt = await werkzeug('mahnung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG }, ctx) as { vorlage: { version: number } };
    expect(gezeigt.vorlage.version).toBe(1);
    for (const [name, eingabe] of [['mahnung_ablegen', {}], ['kuendigungsbestaetigung_ablegen', { eingang_am: '2026-11-25' }]] as const) {
      expect(werkzeug(name).eingabe.required, name).toContain('freigegebene_vorlage_version');
      for (const version of [2, undefined]) {
        await expect(werkzeug(name).ausfuehren({ mietvertrag_id: VERTRAG, ...eingabe, freigegebene_vorlage_version: version }, ctx), name).rejects.toThrow(/Aktiv ist Version 1.*nichts abgelegt/);
      }
    }
    expect(speicher).toEqual([]);
    expect(aufrufe).toEqual([]);
  });

  it('legt ohne Recht für Dokumente nichts ab', async () => {
    const { ctx, speicher, aufrufe } = attrappe({ rechte: ['schreiben_versenden'] });
    await expect(werkzeug('mahnung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG }, ctx)).rejects.toThrow(ohneKiRechtMeldung('dokumente_ablegen'));
    expect(speicher).toEqual([]);
    expect(aufrufe).toEqual([]);
  });
});

describe('mahnung_versand_vorschau und mahnung_versenden', () => {
  it('zeigt genau die Mail, die send-mahnung aus der Vormerkung baut, und sendet nichts', async () => {
    const { ctx, aufrufe, vorgaenge } = attrappe(VORGEMERKT);
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email' }, ctx) as Record<string, unknown>;
    const mail = r.mail as { an: string[]; kopie: string[]; betreff: string; text: string; anhang: string };
    // Vorgabe: die Hauptadresse, klein geschrieben (wie die Vorauswahl im Dialog)
    expect(mail.an).toEqual(['erika@beispiel.de']);
    expect(mail.betreff).toBe('1. Mahnung — Mietrückstand | Haus A');
    expect(mail.text).toContain('Erika Beispiel');
    expect(mail.text).toContain('1.258,50 €');
    expect(mail.text).toContain('13.12.2026');
    expect(mail.anhang).toBe('Mahnung_Stufe1_2026-12-06_101010.pdf');
    expect(r.freigabe_code).toMatch(/^[0-9A-F]{8}$/);
    expect(aufrufe).toEqual([]);
    expect(vorgaenge).toEqual([]);

    // So setzt send-mahnung die Mail aus der Anfrage zusammen (mailDatenAusVormerkung, mahnungMail mit der aktiven Vorlage)
    await werkzeug('mahnung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', freigabe_code: r.freigabe_code }, ctx);
    const body = aufrufe[0].body as Record<string, unknown> & Parameters<typeof mailDatenAusVormerkung>[0];
    const inhalt = mailDatenAusVormerkung(body, 1, VORMERKUNG.betraege);
    expect(mahnungMail(inhalt, body.fristDatum as string, STARTVORLAGEN.mahnung_mail).text).toBe(mail.text);
    // Die Function versendet nur nach der Fassung, die der Nutzer gesehen hat
    expect(body.mailVorlageVersion).toBe(1);
  });

  it('versendet nur mit passendem Code und mit dem Recht schreiben_versenden', async () => {
    const { ctx, aufrufe } = attrappe(VORGEMERKT);
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email' }, ctx) as Record<string, unknown>;
    await expect(werkzeug('mahnung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', freigabe_code: '00000000' }, ctx))
      .rejects.toThrow(/Freigabe-Code passt nicht/);
    // Andere Empfänger als in der Vorschau: anderer Code
    await expect(werkzeug('mahnung_versenden').ausfuehren({
      mietvertrag_id: VERTRAG, versandart: 'email', empfaenger: ['zweit@beispiel.de'], freigabe_code: r.freigabe_code,
    }, ctx)).rejects.toThrow(/Freigabe-Code passt nicht/);
    expect(aufrufe).toEqual([]);

    const ohne = attrappe({ ...VORGEMERKT, rechte: ['dokumente_ablegen'] });
    await expect(werkzeug('mahnung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', freigabe_code: r.freigabe_code }, ohne.ctx))
      .rejects.toThrow(ohneKiRechtMeldung('schreiben_versenden'));
    expect(ohne.aufrufe).toEqual([]);

    const ok = await werkzeug('mahnung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', freigabe_code: (r.freigabe_code as string).toLowerCase() }, ctx) as Record<string, unknown>;
    expect(ok.ok).toBe(true);
    expect(aufrufe[0].body).toMatchObject({
      versandart: 'email', mietvertragId: VERTRAG, pdfPath: PFAD_MAHNUNG, recipientEmails: ['erika@beispiel.de'], ccEmails: [],
      mahnstufe: 1, fristDatum: '2026-12-13', recipientName: 'Erika Beispiel', immobilieName: 'Haus A',
    });
  });

  it('nimmt nur hinterlegte Empfänger und gültige Kopien', async () => {
    const { ctx } = attrappe(VORGEMERKT);
    await expect(werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', empfaenger: ['fremd@x.de'] }, ctx))
      .rejects.toThrow(/nicht hinterlegt/);
    await expect(werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', kopie: ['kein-mail'] }, ctx))
      .rejects.toThrow(/Kopie-Adressen sind ungültig/);
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({
      mietvertrag_id: VERTRAG, versandart: 'email', empfaenger: ['ERIKA@beispiel.de', 'zweit@beispiel.de'], kopie: ['buero@niimmo.de'],
    }, ctx) as Record<string, unknown>;
    expect(r.mail).toMatchObject({ an: ['erika@beispiel.de', 'zweit@beispiel.de'], kopie: ['buero@niimmo.de'] });
  });

  it('meldet die Ablehnung von send-mahnung unverändert', async () => {
    const { ctx } = attrappe({ ...VORGEMERKT, antwort: () => abgelehnt(409, 'Der Vertrag steht inzwischen auf Mahnstufe 1. Es wurde nichts versendet.') });
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email' }, ctx) as Record<string, unknown>;
    await expect(werkzeug('mahnung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', freigabe_code: r.freigabe_code }, ctx))
      .rejects.toThrow('Der Vertrag steht inzwischen auf Mahnstufe 1. Es wurde nichts versendet.');
  });

  it('meldet einen unklaren Ausgang, ohne zum erneuten Versand aufzufordern', async () => {
    const { ctx } = attrappe({ ...VORGEMERKT, antwort: () => abgelehnt(504, '') });
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email' }, ctx) as Record<string, unknown>;
    await expect(werkzeug('mahnung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', freigabe_code: r.freigabe_code }, ctx))
      .rejects.toThrow(/unklar\. Nicht erneut versenden/);
  });

  it('findet ohne Pfad nur ein gültiges Schreiben mit dem heutigen Rückstand', async () => {
    const { ctx } = attrappe({ versand: [{ ...VORMERKUNG, betraege: { ...VORMERKUNG.betraege, gesamtRueckstand: 620 } }], dokumente: [{ pfad: PFAD_MAHNUNG }] });
    await expect(werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email' }, ctx))
      .rejects.toThrow(/kein gültiges, noch nicht versendetes Schreiben/);
    // Mit Pfad geht es, aber mit Hinweis auf den abweichenden Betrag
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', dokument_pfad: PFAD_MAHNUNG }, ctx) as Record<string, unknown>;
    expect((r.hinweise as string[])[0]).toContain('laut Mietkonto sind heute 1240.00 € fällig');
  });

  it('bucht die Post nur mit Aufgabetag, nicht in der Zukunft, und schickt dann versendetAm', async () => {
    const { ctx, aufrufe } = attrappe({ ...VORGEMERKT, antwort: () => ({ data: { success: true, zugangAm: '2026-12-09' }, error: null }) });
    await expect(werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'post' }, ctx)).rejects.toThrow(/versendet_am/);
    await expect(werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'post', versendet_am: '2026-12-07' }, ctx))
      .rejects.toThrow(/in der Zukunft/);
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'post', versendet_am: '2026-12-06', sendungsnummer: 'RR 1234' }, ctx) as Record<string, unknown>;
    expect(r.post).toEqual({ zur_post_gegeben_am: '06.12.2026', zugang_voraussichtlich: '09.12.2026', sendungsnummer: 'RR 1234' });
    expect(r.folgen).toContain('Mahnstufe 1');
    const ok = await werkzeug('mahnung_versenden').ausfuehren({
      mietvertrag_id: VERTRAG, versandart: 'post', versendet_am: '2026-12-06', sendungsnummer: 'RR 1234', freigabe_code: r.freigabe_code,
    }, ctx) as Record<string, unknown>;
    expect(aufrufe[0].body).toEqual({
      versandart: 'post', mietvertragId: VERTRAG, mahnstufe: 1, pdfPath: PFAD_MAHNUNG, versendetAm: '2026-12-06', sendungsnummer: 'RR 1234',
    });
    expect(ok.zugang_am).toBe('09.12.2026');
  });

  it('schickt Stufe 3 nie per Mail', async () => {
    const pfad = `mahnungen/${VERTRAG}/Mahnung_Stufe3_2026-12-06_101010.pdf`;
    const { ctx } = attrappe({
      vertrag: { mahnstufe: 2 },
      versand: [{ ...VORMERKUNG, stufe: 3, dokument_pfad: pfad, kuendigung: { status: 'gekuendigt', kuendigungsdatum: '2026-12-23', ende_datum: '2026-12-23' } }],
      dokumente: [{ pfad }],
    });
    await expect(werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'email', dokument_pfad: pfad }, ctx))
      .rejects.toThrow(/Schriftform/);
    const r = await werkzeug('mahnung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, versandart: 'post', dokument_pfad: pfad, versendet_am: '2026-12-06' }, ctx) as Record<string, unknown>;
    expect(r.folgen).toContain('Räumungsfrist bis 23.12.2026');
  });
});

describe('Kündigungsbestätigung', () => {
  const ENDE = { ende_datum: '2027-02-28', kuendigungsdatum: '2027-02-28', status: 'gekuendigt' };

  it('prüft die Frist ab dem Eingang und zeigt den Brief', async () => {
    const { ctx, vorgaenge } = attrappe({ vertrag: ENDE });
    const r = await werkzeug('kuendigungsbestaetigung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, eingang_am: '2026-11-25' }, ctx) as Record<string, unknown>;
    expect(r.gesperrt).toBe(false);
    expect(r.vertragsende).toBe('28.02.2027');
    const brief = text(r.brieftext);
    expect(brief).toContain('28.02.2027');
    expect(brief).toContain('Sehr geehrte Frau Beispiel,');
    expect(vorgaenge).toEqual([]);
  });

  it('sperrt ein Ende vor Ablauf der Frist, außer der Nutzer bestätigt das Einvernehmen', async () => {
    const { ctx } = attrappe({ vertrag: { ...ENDE, ende_datum: '2027-01-31', kuendigungsdatum: '2027-01-31' } });
    const r = await werkzeug('kuendigungsbestaetigung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, eingang_am: '2026-11-25' }, ctx) as Record<string, unknown>;
    expect((r.sperren as string[])[0]).toContain('frühestens 28.02.2027');
    await expect(werkzeug('kuendigungsbestaetigung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG, eingang_am: '2026-11-25' }, ctx)).rejects.toThrow(/Kündigungsfrist/);
    const ok = await werkzeug('kuendigungsbestaetigung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, eingang_am: '2026-11-25', abweichung: 'einvernehmlich' }, ctx) as Record<string, unknown>;
    expect(ok.gesperrt).toBe(false);
  });

  it('verlangt ein Vertragsende und einen Eingang, der nicht in der Zukunft liegt', async () => {
    const { ctx } = attrappe();
    await expect(werkzeug('kuendigungsbestaetigung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, eingang_am: '2026-11-25' }, ctx)).rejects.toThrow(/kein Vertragsende/);
    const mitEnde = attrappe({ vertrag: ENDE });
    const r = await werkzeug('kuendigungsbestaetigung_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, eingang_am: '2026-12-10' }, mitEnde.ctx) as Record<string, unknown>;
    expect(r.sperren).toContain('Das Eingangsdatum liegt in der Zukunft.');
  });

  it('legt unter Kündigung ab, zeigt die Mail und versendet einmal mit Code', async () => {
    const a = attrappe({ vertrag: ENDE });
    const abgelegt = await werkzeug('kuendigungsbestaetigung_ablegen').ausfuehren({ freigegebene_vorlage_version: 1, mietvertrag_id: VERTRAG, eingang_am: '2026-11-25' }, a.ctx) as Record<string, unknown>;
    const pfad = abgelegt.dokument_pfad as string;
    expect(pfad).toMatch(new RegExp(`^kuendigungen/${VERTRAG}/Kuendigungsbestaetigung_2026-12-06_\\d{6}\\.pdf$`));
    expect(a.daten.dokumente[0]).toMatchObject({ kategorie: 'Kündigung', titel: 'Kündigungsbestätigung 06.12.2026', kanal: 'claude' });
    expect(a.aufrufe).toEqual([]);

    const v = await werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: pfad }, a.ctx) as Record<string, unknown>;
    const mail = v.mail as { an: string[]; betreff: string; text: string; anhang: string };
    expect(mail.an).toEqual(['erika@beispiel.de']);
    expect(mail.betreff).toBe('Bestätigung Ihrer Kündigung – Musterstraße 1, 31319 Sehnde');
    expect(mail.text.startsWith('Sehr geehrte Frau Beispiel,\n\n')).toBe(true);
    expect(mail.text).toContain('endet zum 28.02.2027');
    expect(mail.anhang).toBe('Kuendigungsbestaetigung_28-02-2027.pdf');

    await werkzeug('kuendigungsbestaetigung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: pfad, freigabe_code: v.freigabe_code }, a.ctx);
    expect(a.aufrufe[0]).toEqual({
      name: 'send-kuendigungsbestaetigung',
      body: { mietvertragId: VERTRAG, pdfPath: pfad, empfaenger: ['erika@beispiel.de'], briefanrede: 'Sehr geehrte Frau Beispiel,', mailVorlageVersion: 1 },
    });
    expect(a.daten.activity_logs[0]).toMatchObject({ action: 'kuendigungsbestaetigung_versendet', entity_id: VERTRAG, details: { dokument_pfad: pfad, empfaenger: 1 } });

    // Dieselbe Datei ein zweites Mal nur ausdrücklich
    const nochmal = await werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: pfad }, a.ctx) as Record<string, unknown>;
    expect(nochmal.hinweis).toContain('schon am 06.12.2026');
    await expect(werkzeug('kuendigungsbestaetigung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: pfad, freigabe_code: nochmal.freigabe_code }, a.ctx))
      .rejects.toThrow(/erneut_senden=true/);
    expect(a.aufrufe).toHaveLength(1);
  });

  it('versendet nur Bestätigungen dieses Vertrags, die unter Dokumente liegen', async () => {
    const { ctx } = attrappe({ vertrag: ENDE, dokumente: [{ pfad: PFAD_BESTAETIGUNG }] });
    await expect(werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: `mahnungen/${VERTRAG}/x.pdf` }, ctx))
      .rejects.toThrow(/gehört nicht zu einer Kündigungsbestätigung/);
    await expect(werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: `kuendigungen/${VERTRAG}/%2e%2e/x.pdf` }, ctx))
      .rejects.toThrow(/gehört nicht/);
    await expect(werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: `kuendigungen/${VERTRAG}/Andere.pdf` }, ctx))
      .rejects.toThrow(/liegt nicht/);
    const r = await werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: PFAD_BESTAETIGUNG }, ctx) as Record<string, unknown>;
    expect(r.freigabe_code).toMatch(/^[0-9A-F]{8}$/);
  });

  it('versendet ohne Recht schreiben_versenden nichts', async () => {
    const { ctx, aufrufe } = attrappe({ vertrag: ENDE, dokumente: [{ pfad: PFAD_BESTAETIGUNG }], rechte: ['dokumente_ablegen'] });
    const r = await werkzeug('kuendigungsbestaetigung_versand_vorschau').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: PFAD_BESTAETIGUNG }, ctx) as Record<string, unknown>;
    await expect(werkzeug('kuendigungsbestaetigung_versenden').ausfuehren({ mietvertrag_id: VERTRAG, dokument_pfad: PFAD_BESTAETIGUNG, freigabe_code: r.freigabe_code }, ctx))
      .rejects.toThrow(Fachfehler);
    expect(aufrufe).toEqual([]);
  });
});

describe('Versand-Functions prüfen das Recht selbst', () => {
  const token = (nutzlast: Record<string, unknown>) =>
    `Bearer x.${Buffer.from(JSON.stringify(nutzlast)).toString('base64url')}.y`;

  it('erkennt das Token aus dem OAuth-Ablauf am Claim client_id', () => {
    expect(kiTokenAusKopf(token({ sub: 'u1', client_id: '4e3d' }))).toBe(true);
    expect(kiTokenAusKopf(token({ sub: 'u1' }))).toBe(false);
    expect(kiTokenAusKopf(token({ sub: 'u1', client_id: '' }))).toBe(false);
    expect(kiTokenAusKopf(null)).toBe(false);
    expect(kiTokenAusKopf('Bearer x.%%%.y')).toBe(true);
  });

  it('send-mahnung und send-kuendigungsbestaetigung fragen hat_ki_recht mit dem Token des Nutzers', () => {
    for (const fn of ['send-mahnung', 'send-kuendigungsbestaetigung']) {
      const quelle = readFileSync(`supabase/functions/${fn}/index.ts`, 'utf-8');
      expect(quelle, fn).toContain("kiTokenAusKopf(authHeader)");
      expect(quelle, fn).toContain("authClient.rpc('hat_ki_recht', { p_recht: 'schreiben_versenden' })");
    }
    // Vormerken gehört zum Ablegen; Versenden, Post und Klären brauchen das Recht — vor jedem Versand
    const mahnung = readFileSync('supabase/functions/send-mahnung/index.ts', 'utf-8');
    expect(mahnung).toContain("if (versandart !== 'vormerken' && kiTokenAusKopf(authHeader)) {");
    expect(mahnung.indexOf("rpc('hat_ki_recht'")).toBeLessThan(mahnung.indexOf('transporter.sendMail('));
  });
});

describe('Mailtexte', () => {
  it('hält den Betreff der Bestätigung einzeilig', async () => {
    const { lageDerMietsache } = await import('../../../supabase/functions/_shared/kuendigungsbestaetigungMail.ts');
    expect(lageDerMietsache('WE 3\r\nBcc: x@y.de', ' Musterstraße 1,\n31319 Sehnde ')).toBe('WE 3 Bcc: x@y.de, Musterstraße 1, 31319 Sehnde');
  });
});
