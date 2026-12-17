/**
 * Vertragsdokumente, Vorlagen und Rechte über den MCP-Server (30.11.2026): Upload mit Dokumentart und Zuordnung, Dedupe
 * über den Inhalts-Hash, Stand des Vertrags, Vorlagen, Rechte für Claude. Der supabase-js-Client ist nachgebildet.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KI_RECHTE, ohneKiRechtMeldung } from '../../../supabase/functions/_shared/kiRechte.ts';
import { MUSTER_GENERATOR, sha256Hex } from '../../../supabase/functions/_shared/vertragsdokumente.ts';
import { verarbeite } from '../../../supabase/functions/mcp/protokoll.ts';
import { SERVER, WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { planeUpload, raeumeAuf } from '../../../supabase/functions/mcp/werkzeuge/hochladen.ts';
import { dokumentAenderbar, loeschRecht } from '../../../supabase/functions/mcp/werkzeuge/verwaltung.ts';

const V1 = '11111111-1111-4111-8111-111111111111';
const O1 = '55555555-5555-4555-8555-555555555555';
const E1 = '44444444-4444-4444-8444-444444444444';
const M1 = '88888888-8888-4888-8888-888888888888';
const U1 = '66666666-6666-4666-8666-666666666666';
const D1 = '77777777-7777-4777-8777-777777777777';
const D0 = '70000000-7777-4777-8777-777777777777';
const T1 = '99999999-9999-4999-8999-999999999999';
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const SIGNIERT = 'https://kmtgzrnpitlslivdvlyq.supabase.co/storage/v1/object/upload/sign/dokumente/x?token=abc';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.4\n% Vertrag\n');
const MIGRATION = readFileSync('supabase/migrations/20261130170000_vertragsdokumente_vorlagen_ki_rechte.sql', 'utf-8');

// ---------- Attrappe des supabase-js-Clients samt Speicher ----------

interface Aufruf {
  ziel: string;
  art: string;
  daten?: unknown;
  spalten?: string;
  filter: [string, string, unknown][];
}
type Antwort = { data: unknown; error: { message: string; code?: string; hint?: string | null } | null };

function attrappe(antworten: (a: Aufruf) => Antwort | undefined) {
  const aufrufe: Aufruf[] = [];
  const melde = (a: Aufruf) => {
    aufrufe.push(a);
    return Promise.resolve(antworten(a) ?? { data: null, error: null });
  };
  const from = (tabelle: string) => {
    const a: Aufruf = { ziel: tabelle, art: 'select', filter: [] };
    const filter = (op: string) => (k: string, v?: unknown) => {
      a.filter.push([op, k, v]);
      return b;
    };
    const b: Record<string, unknown> = {
      select: (sp?: string) => ((a.spalten = sp), b),
      insert: (d: unknown) => ((a.art = 'insert'), (a.daten = d), b),
      update: (d: unknown) => ((a.art = 'update'), (a.daten = d), b),
      delete: () => ((a.art = 'delete'), b),
      eq: filter('eq'), is: filter('is'), lt: filter('lt'), in: filter('in'), neq: filter('neq'),
      order: () => b, limit: () => b, range: () => b, maybeSingle: () => b, single: () => b,
      then: (ok: (x: Antwort) => unknown, fehler: (e: unknown) => unknown) => melde(a).then(ok, fehler),
    };
    return b;
  };
  const speicher = (art: string, daten: unknown) => melde({ ziel: 'speicher', art, daten, filter: [] });
  const db = {
    from,
    rpc: (fn: string, daten: unknown) => melde({ ziel: fn, art: 'rpc', daten, filter: [] }),
    storage: {
      from: () => ({
        createSignedUploadUrl: (pfad: string) => speicher('signieren', pfad),
        list: (ordner: string, optionen: unknown) => speicher('auflisten', { ordner, optionen }),
        download: (pfad: string) => speicher('laden', pfad),
        remove: (pfade: string[]) => speicher('entfernen', pfade),
        update: (pfad: string, _b: unknown, optionen: unknown) => speicher('ersetzen', { pfad, optionen }),
        createSignedUrl: (pfad: string) => speicher('link', pfad),
        copy: (von: string, nach: string) => speicher('kopieren', [von, nach]),
      }),
    },
  };
  return { db, aufrufe };
}

const ok = (data: unknown): Antwort => ({ data, error: null });
const ctx = (db: unknown): Kontext => ({
  db, benutzerId: 'u1', rollen: new Set(['admin']), heute: '2026-11-30', stichtag: new Date(2026, 10, 30, 12),
});
const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(`Werkzeug ${name} fehlt`);
  return w;
};
const vorbereiten = werkzeug('dokument_upload_vorbereiten');
const abschliessen = werkzeug('dokument_upload_abschliessen');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

/** Regel für die Pfade von Claude-Uploads aus der Migration (mcp_dokument_uploads_pfad_check) */
const pfadRegeln = (): RegExp[] => {
  const teil = MIGRATION.slice(MIGRATION.indexOf('add constraint mcp_dokument_uploads_pfad_check'));
  return [...teil.slice(0, teil.indexOf(');')).matchAll(/pfad ~ '([^']+)'/g)].map((m) => new RegExp(m[1]));
};

// ---------- reine Planung ----------

describe('planeUpload', () => {
  const basis = { dateiname: 'v.pdf', mime_type: PDF, groesse_bytes: 10 };

  it('leitet Kategorie und Recht aus der Dokumentart ab', () => {
    expect(planeUpload({ ...basis, mietvertrag_id: V1, dokumentart: 'unterschrieben' }, PDF)).toMatchObject({
      ziel: 'dokument', kategorie: 'Mietvertrag', dokumentart: 'unterschrieben', recht: 'unterschriebene_vertraege_ablegen',
    });
    expect(planeUpload({ ...basis, mietvertrag_id: V1, dokumentart: 'anlage', kategorie: 'Mietvertrag' }, PDF).recht).toBe('vertragsentwuerfe_ablegen');
    expect(planeUpload({ ...basis, objekt_id: O1, kategorie: 'Rechnung' }, PDF)).toMatchObject({ kategorie: 'Rechnung', dokumentart: null, recht: 'dokumente_ablegen' });
    expect(planeUpload({ ...basis, ziel: 'vorlage', beschreibung: 'neu', als_aktiv: true }, DOCX)).toMatchObject({ ziel: 'vorlage', kategorie: null, recht: 'vorlagen_pflegen' });
    expect(planeUpload({ ...basis, objekt_id: O1, einheit_id: E1, dokumentart: 'entwurf' }, PDF)).toMatchObject({ objektId: O1, einheitId: E1 });
  });

  it('weist jede falsche Kombination mit Hinweis auf die richtige ab', () => {
    const faelle: [Record<string, unknown>, string, RegExp][] = [
      [{ mietvertrag_id: V1, kategorie: 'Mietvertrag' }, PDF, /bitte die dokumentart angeben: entwurf \(Vertragsentwurf\), unterschrieben/],
      [{ mietvertrag_id: V1, kategorie: 'Kündigung', dokumentart: 'entwurf' }, PDF, /nur in der Kategorie Mietvertrag\. Bitte kategorie weglassen/],
      [{ mietvertrag_id: V1 }, PDF, /^Bitte eine kategorie angeben .* stattdessen die dokumentart/],
      [{ objekt_id: O1, dokumentart: 'unterschrieben' }, PDF, /bitte mietvertrag_id statt objekt_id angeben/],
      [{ objekt_id: O1, dokumentart: 'entwurf' }, PDF, /braucht einheit_id/],
      [{ mietvertrag_id: V1, objekt_id: O1, dokumentart: 'entwurf' }, PDF, /^Genau eines von mietvertrag_id oder objekt_id angeben\.$/],
      [{ mietvertrag_id: V1, dokumentart: 'fassung' }, PDF, /Die dokumentart „fassung“ gibt es nicht\. Erlaubt sind: entwurf, unterschrieben, anlage, ergaenzend\./],
      [{ ziel: 'vorlage', mietvertrag_id: V1 }, DOCX, /hängt an keinem Vertrag, Objekt oder Mieter/],
      [{ ziel: 'vorlage' }, 'image/png', /DOCX- oder PDF-Dokument; PNG geht dafür nicht/],
      [{ mietvertrag_id: V1, kategorie: 'Sonstiges', als_aktiv: true }, PDF, /nur für ziel „vorlage“/],
    ];
    for (const [e, typ, meldung] of faelle) {
      expect(() => planeUpload({ ...basis, ...e }, typ as never), JSON.stringify(e)).toThrow(meldung);
    }
  });
});

// ---------- dokument_upload_vorbereiten ----------

describe('dokument_upload_vorbereiten mit Dokumentart', () => {
  const normal = (merker = true) => (a: Aufruf): Antwort | undefined => {
    if (a.ziel === 'ki_rechte') return ok({ recht: 'ja' });
    if (a.ziel === 'mietvertrag' && a.spalten?.includes('unterschrift_ausstehend')) return ok({ id: V1, unterschrift_ausstehend: merker });
    if (a.ziel === 'mietvertrag') return ok({ einheit_id: E1 });
    if (a.ziel === 'immobilien' && a.spalten === 'id') return ok({ id: O1 });
    if (a.ziel === 'immobilien') return ok({ strasse: 'Mühlenweg', hausnummer: '5' });
    if (a.ziel === 'einheiten') return ok({ etage: 'EG links', bezeichnung: null, immobilie_id: O1 });
    if (a.ziel === 'mietvertrag_mieter') return ok([{ position: 1, mieter: { nachname: 'Probe', firmenname: null, ist_unternehmen: false } }]);
    if (a.ziel === 'mcp_dokument_uploads' && a.art === 'select') return ok([]);
    if (a.ziel === 'mcp_dokument_uploads' && a.art === 'insert') return ok({ id: U1 });
    if (a.art === 'signieren') return ok({ signedUrl: SIGNIERT });
    return undefined;
  };
  const eingabe = { mietvertrag_id: V1, dateiname: 'Scan.pdf', mime_type: PDF, groesse_bytes: 20, dokumentart: 'unterschrieben', mieter_id: M1 };

  it('legt eine unterschriebene Fassung unter dem Vertrag an, mit eigenem Namen, Titel und Prüfung der Zuordnung', async () => {
    const { db, aufrufe } = attrappe(normal());
    const r = await vorbereiten.ausfuehren(eingabe, ctx(db)) as Record<string, unknown>;
    const pfad = aufrufe.find((a) => a.art === 'signieren')?.daten as string;
    expect(pfad).toMatch(new RegExp(`^mietvertraege/${V1}/Mietvertrag_unterschrieben_2026-11-30_110000_[a-z0-9]{12}\\.pdf$`));
    expect(pfadRegeln().some((r) => r.test(pfad))).toBe(true);
    expect(aufrufe.find((a) => a.ziel === 'dokument_zuordnung_pruefen')?.daten).toEqual({
      p_kategorie: 'Mietvertrag', p_dokumentart: 'unterschrieben', p_mietvertrag_id: V1, p_immobilie_id: null,
      p_einheit_id: null, p_mieter_id: M1, p_pfad: pfad,
    });
    expect(aufrufe.find((a) => a.art === 'insert')?.daten).toMatchObject({
      pfad, kategorie: 'Mietvertrag', dokumentart: 'unterschrieben', mieter_id: M1, mietvertrag_id: V1, immobilie_id: null,
      titel: 'Mietvertrag (unterschrieben) – Probe – Mühlenweg 5, EG links – hochgeladen 30.11.2026 11.00 Uhr',
    });
    expect(r).toMatchObject({ upload_id: U1, dokumentart: 'unterschrieben', dokumentart_text: 'Unterschriebene Fassung' });
    expect(r.hinweis).toMatch(/Unterschrift ausstehend.*gilt er als unterschrieben/);
    // Reihenfolge: Recht, Ziel, Zuordnung — erst dann wird signiert
    const reihe = aufrufe.map((a) => a.ziel === 'speicher' ? a.art : a.ziel);
    expect(reihe.indexOf('ki_rechte')).toBeLessThan(reihe.indexOf('dokument_zuordnung_pruefen'));
    expect(reihe.indexOf('dokument_zuordnung_pruefen')).toBeLessThan(reihe.indexOf('signieren'));
  });

  it('sagt bei einem schon unterschriebenen Vertrag, dass eine weitere Fassung hinzukommt', async () => {
    const { db } = attrappe(normal(false));
    const r = await vorbereiten.ausfuehren(eingabe, ctx(db)) as Record<string, unknown>;
    expect(r.hinweis).toMatch(/weitere unterschriebene Fassung hinzu \(nichts wird überschrieben\)/);
  });

  it('gibt einem Entwurf am Vertrag das Muster des Generators (ohne Zufallsteil), am Objekt den Ordner der Einheit', async () => {
    const vertrag = attrappe(normal());
    await vorbereiten.ausfuehren({ ...eingabe, dokumentart: 'entwurf', mieter_id: undefined, titel: 'Stand Besprechung' }, ctx(vertrag.db));
    const pfad = vertrag.aufrufe.find((a) => a.art === 'signieren')?.daten as string;
    expect(pfad).toBe(`mietvertraege/${V1}/Mietvertrag_2026-11-30_110000.pdf`);
    expect(pfad).toMatch(new RegExp(MUSTER_GENERATOR));
    expect(pfadRegeln().some((r) => r.test(pfad))).toBe(true);
    expect(vertrag.aufrufe.find((a) => a.art === 'insert')?.daten).toMatchObject({
      titel: 'Mietvertrag (Entwurf) – Stand Besprechung – Probe – Mühlenweg 5, EG links – hochgeladen 30.11.2026 11.00 Uhr',
    });

    const obj = attrappe(normal());
    await vorbereiten.ausfuehren({ objekt_id: O1, einheit_id: E1, dateiname: 'E.docx', mime_type: DOCX, groesse_bytes: 30, dokumentart: 'entwurf' }, ctx(obj.db));
    const objPfad = obj.aufrufe.find((a) => a.art === 'signieren')?.daten as string;
    expect(objPfad).toMatch(new RegExp(`^objekte/${O1}/einheiten/${E1}/Mietvertrag_Entwurf_2026-11-30_110000_[a-z0-9]{12}\\.docx$`));
    expect(pfadRegeln().some((r) => r.test(objPfad))).toBe(true);
    expect(obj.aufrufe.find((a) => a.art === 'insert')?.daten).toMatchObject({ immobilie_id: O1, einheit_id: E1, dokumentart: 'entwurf' });
  });

  it('reicht eine falsche Zuordnung der Datenbank im Wortlaut durch und signiert nichts', async () => {
    const meldung = 'Der gewählte Mieter ist keine Vertragspartei dieses Mietvertrags. Bitte einen der Mieter des Vertrags wählen oder die Zuordnung zum Mieter weglassen.';
    expect(MIGRATION).toContain(meldung);
    const { db, aufrufe } = attrappe((a) => (a.ziel === 'dokument_zuordnung_pruefen'
      ? { data: null, error: { message: meldung, code: 'P0001', hint: null } }
      : normal()(a)));
    await expect(vorbereiten.ausfuehren(eingabe, ctx(db))).rejects.toThrow(meldung);
    expect(aufrufe.some((a) => a.art === 'signieren' || a.art === 'insert')).toBe(false);
  });

  it('lehnt ohne Recht für Claude mit klarer Meldung ab, bevor etwas anderes gelesen wird', async () => {
    const { db, aufrufe } = attrappe((a) => (a.ziel === 'ki_rechte' ? ok(null) : normal()(a)));
    await expect(vorbereiten.ausfuehren(eingabe, ctx(db))).rejects.toThrow(
      'Dieses Konto hat für Claude kein Recht, unterschriebene Mietverträge abzulegen. Ein Admin kann es in der App unter System → Claude-Zugang erteilen.',
    );
    expect(aufrufe.map((a) => a.ziel)).toEqual(['ki_rechte']);
    expect(aufrufe[0].filter).toEqual([['eq', 'user_id', 'u1'], ['eq', 'recht', 'unterschriebene_vertraege_ablegen']]);
  });

  it('legt eine neue Vorlagen-Version ohne Anker unter vorlagen/mietvertrag an', async () => {
    const { db, aufrufe } = attrappe(normal());
    const r = await vorbereiten.ausfuehren(
      { ziel: 'vorlage', dateiname: 'Mietvertrag 2027.docx', mime_type: DOCX, groesse_bytes: 5000, beschreibung: 'Indexklausel neu', als_aktiv: true },
      ctx(db),
    ) as Record<string, unknown>;
    const pfad = aufrufe.find((a) => a.art === 'signieren')?.daten as string;
    expect(pfad).toMatch(/^vorlagen\/mietvertrag\/Mietvertragsvorlage_2026-11-30_110000_[a-z0-9]{12}\.docx$/);
    expect(pfadRegeln().some((r) => r.test(pfad))).toBe(true);
    expect(aufrufe.find((a) => a.art === 'insert')?.daten).toMatchObject({
      pfad, ziel: 'vorlage', kategorie: null, mietvertrag_id: null, immobilie_id: null, titel: 'Mietvertrag 2027.docx',
      beschreibung: 'Indexklausel neu', als_aktiv: true,
    });
    expect(aufrufe.find((a) => a.ziel === 'ki_rechte')?.filter).toContainEqual(['eq', 'recht', 'vorlagen_pflegen']);
    expect(aufrufe.some((a) => a.ziel === 'dokument_zuordnung_pruefen' || a.ziel === 'mietvertrag')).toBe(false);
    expect(r).toMatchObject({ ziel: 'vorlage', titel: 'Mietvertrag 2027.docx' });
  });
});

// ---------- dokument_upload_abschliessen ----------

describe('dokument_upload_abschliessen mit Dokumentart', () => {
  const PFAD = `mietvertraege/${V1}/Mietvertrag_unterschrieben_2026-11-30_110000_abcd1234abcd.pdf`;
  const vorgang = (mehr: Record<string, unknown> = {}) => ({
    id: U1, pfad: PFAD, titel: 'Mietvertrag (unterschrieben) – Probe', kategorie: 'Mietvertrag', mime_type: PDF,
    groesse_bytes: PDF_BYTES.length, gueltig_bis: '2026-11-30T10:15:00.000Z', dokument_id: null, abgeschlossen_am: null,
    ziel: 'dokument', dokumentart: 'unterschrieben', mietvertrag_id: V1, immobilie_id: null, mieter_id: M1, einheit_id: null,
    vorlage_id: null, sha256: null, bereits_vorhanden: false, ...mehr,
  });
  const NAME = PFAD.split('/').pop();
  const mit = (zeile: Record<string, unknown>, rpc: Antwort, weiter: (a: Aufruf) => Antwort | undefined = () => undefined) =>
    attrappe((a) => {
      const sonder = weiter(a);
      if (sonder) return sonder;
      if (a.ziel === 'mcp_dokument_uploads') return ok(zeile);
      if (a.art === 'auflisten') return ok([{ name: NAME, metadata: { size: PDF_BYTES.length, mimetype: PDF } }]);
      if (a.art === 'laden') return ok(new Blob([PDF_BYTES], { type: PDF }));
      if (a.art === 'rpc') return rpc;
      if (a.art === 'link') return ok({ signedUrl: `https://example.invalid/${String(a.daten).split('/').pop()}` });
      return undefined;
    });

  it('meldet Art, Version, Zuordnung und das Aufheben des Merkers', async () => {
    const { db, aufrufe } = mit(vorgang(), ok({
      dokument_id: D1, neu: true, bereits_vorhanden: false, pfad: PFAD, titel: 'Mietvertrag (unterschrieben) – Probe',
      version: 2, merker_aufgehoben: true, mieter_id: M1, einheit_id: null, dokumentart: 'unterschrieben',
    }));
    const r = await abschliessen.ausfuehren({ upload_id: U1 }, ctx(db)) as Record<string, unknown>;
    expect(aufrufe.find((a) => a.art === 'rpc')?.daten).toMatchObject({ p_sha256: await sha256Hex(PDF_BYTES) });
    expect(r).toMatchObject({
      ok: true, bereits_abgeschlossen: false, bereits_vorhanden: false, dokument_id: D1, dokumentart: 'unterschrieben',
      dokumentart_text: 'Unterschriebene Fassung', version: 2, merker_aufgehoben: true,
      zuordnung: { mietvertrag_id: V1, objekt_id: null, mieter_id: M1, einheit_id: null },
      link: `https://example.invalid/${NAME}`,
    });
    expect(r.unterschrift).toMatch(/gilt jetzt als unterschrieben/);
    expect(aufrufe.some((a) => a.art === 'entfernen')).toBe(false);
  });

  it('legt dieselbe Datei kein zweites Mal ab: verweist auf das vorhandene Dokument und verwirft die Kopie', async () => {
    const ALT = `mietvertraege/${V1}/Mietvertrag_unterschrieben_2026-11-12_101500.pdf`;
    const { db, aufrufe } = mit(vorgang(), ok({ dokument_id: D0, neu: false, bereits_vorhanden: true, pfad: ALT, merker_aufgehoben: false }), (a) =>
      a.ziel === 'dokumente' && a.spalten?.startsWith('pfad')
        ? ok({ pfad: ALT, titel: 'Mietvertrag (unterschrieben) – alt', dokumentart: 'unterschrieben', mietvertrag_id: V1, immobilie_id: null, mieter_id: null, einheit_id: null, sha256: 'a'.repeat(64), hochgeladen_am: '2026-11-12T09:15:00Z' })
        : a.ziel === 'dokumente'
          ? ok([{ id: D0, hochgeladen_am: '2026-11-12T09:15:00Z' }])
          : undefined);
    const r = await abschliessen.ausfuehren({ upload_id: U1 }, ctx(db)) as Record<string, unknown>;
    expect(aufrufe.find((a) => a.art === 'entfernen')?.daten).toEqual([PFAD]);
    // Erst nach dem Entfernen fällt die Markierung der Datenbank weg
    const markierung = aufrufe.find((a) => a.ziel === 'mcp_dokument_uploads' && a.art === 'update');
    expect(markierung).toMatchObject({ daten: { kopie_verwerfen: false }, filter: [['eq', 'id', U1]] });
    expect(aufrufe.indexOf(markierung as Aufruf)).toBeGreaterThan(aufrufe.findIndex((a) => a.art === 'entfernen'));
    expect(r).toMatchObject({ bereits_vorhanden: true, bereits_abgeschlossen: false, dokument_id: D0, version: 1, titel: 'Mietvertrag (unterschrieben) – alt', sha256: 'aaaaaaaaaaaa' });
    expect(r.hinweis).toMatch(/lag hier schon.*kein zweites Dokument/);
    expect(r.link).toBe('https://example.invalid/Mietvertrag_unterschrieben_2026-11-12_101500.pdf');
  });

  it('lässt die Markierung stehen, wenn die Kopie nicht entfernt werden kann — der Aufräumlauf holt sie nach', async () => {
    const ALT = `mietvertraege/${V1}/Mietvertrag_unterschrieben_2026-11-12_101500.pdf`;
    const { db, aufrufe } = mit(vorgang(), ok({ dokument_id: D0, neu: false, bereits_vorhanden: true, pfad: ALT }), (a) =>
      a.art === 'entfernen' ? { data: null, error: { message: '503' } } : undefined);
    const r = await abschliessen.ausfuehren({ upload_id: U1 }, ctx(db)) as Record<string, unknown>;
    expect(r).toMatchObject({ bereits_vorhanden: true, dokument_id: D0 });
    expect(aufrufe.some((a) => a.ziel === 'mcp_dokument_uploads' && a.art === 'update')).toBe(false);

    // raeumeAuf: erst abgelaufene offene Vorgänge, dann markierte Kopien — Datei weg, Markierung zurück, Vorgang bleibt
    const kopie = { id: U1, pfad: PFAD };
    const lauf = attrappe((a) => (a.ziel === 'mcp_dokument_uploads' && a.art === 'select'
      ? ok(a.filter.some(([, k]) => k === 'kopie_verwerfen') ? [kopie] : [])
      : undefined));
    await raeumeAuf(ctx(lauf.db));
    expect(lauf.aufrufe.find((a) => a.art === 'select' && a.filter.some(([, k]) => k === 'kopie_verwerfen'))?.filter).toEqual([['eq', 'kopie_verwerfen', true]]);
    expect(lauf.aufrufe.find((a) => a.art === 'entfernen')?.daten).toEqual([PFAD]);
    expect(lauf.aufrufe.find((a) => a.art === 'update')).toMatchObject({ daten: { kopie_verwerfen: false }, filter: [['in', 'id', [U1]]] });
    expect(lauf.aufrufe.some((a) => a.art === 'delete')).toBe(false);
  });

  it('liefert beim zweiten Aufruf mit derselben upload_id dasselbe, ohne Speicher oder RPC', async () => {
    const { db, aufrufe } = mit(vorgang({ dokument_id: D1, abgeschlossen_am: '2026-11-30T10:05:00Z', sha256: 'b'.repeat(64) }), ok(null), (a) =>
      a.ziel === 'dokumente' && a.spalten?.startsWith('pfad')
        ? ok({ pfad: PFAD, titel: 'T', dokumentart: 'unterschrieben', mietvertrag_id: V1, immobilie_id: null, mieter_id: M1, einheit_id: null, sha256: 'b'.repeat(64), hochgeladen_am: '2026-11-30T10:05:00Z' })
        : a.ziel === 'dokumente'
          ? ok([{ id: D0 }, { id: D1 }])
          : undefined);
    const r = await abschliessen.ausfuehren({ upload_id: U1 }, ctx(db)) as Record<string, unknown>;
    expect(r).toMatchObject({ bereits_abgeschlossen: true, dokument_id: D1, version: 2, dokumentart: 'unterschrieben' });
    expect(r).not.toHaveProperty('merker_aufgehoben');
    expect(aufrufe.some((a) => ['rpc', 'laden', 'auflisten', 'entfernen'].includes(a.art))).toBe(false);
  });

  it('reicht das fehlende Recht aus der Datenbank im Wortlaut durch', async () => {
    const meldung = ohneKiRechtMeldung('unterschriebene_vertraege_ablegen');
    const { db } = mit(vorgang(), { data: null, error: { message: meldung, code: 'P0001', hint: null } });
    await expect(abschliessen.ausfuehren({ upload_id: U1 }, ctx(db))).rejects.toThrow(meldung);
  });

  it('meldet eine neue Vorlagen-Version mit Link und Hinweis, dass der Generator sie nicht füllt', async () => {
    const VPFAD = 'vorlagen/mietvertrag/Mietvertragsvorlage_2026-11-30_110000_abcd1234abcd.pdf';
    const { db } = mit(
      vorgang({ ziel: 'vorlage', pfad: VPFAD, kategorie: null, dokumentart: null, mietvertrag_id: null, mieter_id: null, titel: 'Vorlage 2027' }),
      ok({ vorlage_id: T1, version: 3, neu: true, bereits_vorhanden: false, aktiv: true, pfad: VPFAD, titel: 'Vorlage 2027' }),
      (a) => (a.art === 'auflisten' ? ok([{ name: VPFAD.split('/').pop(), metadata: { size: PDF_BYTES.length, mimetype: PDF } }]) : undefined),
    );
    const r = await abschliessen.ausfuehren({ upload_id: U1 }, ctx(db)) as Record<string, unknown>;
    expect(r).toMatchObject({ ok: true, ziel: 'vorlage', vorlage_id: T1, version: 3, aktiv: true, bereits_vorhanden: false });
    expect(r.hinweis).toMatch(/Generator im Dashboard füllt diese Datei nicht aus; er druckt das Vertragsgerüst/);
  });
});

// ---------- Lesen ----------

describe('vertragsdokumente_anzeigen', () => {
  const dok = (id: string, art: string | null, am: string, pfad: string, mehr: Record<string, unknown> = {}) => ({
    id, titel: id, pfad, hochgeladen_am: am, kategorie: 'Mietvertrag', geloescht: false, dokumentart: art,
    mieter_id: null, einheit_id: null, sha256: 'c'.repeat(64), dateityp: PDF, groesse_bytes: 100, ...mehr,
  });
  const dokumente = [
    dok('u2', 'unterschrieben', '2026-11-20T10:00:00Z', `mietvertraege/${V1}/Mietvertrag_unterschrieben_b.pdf`, { mieter_id: M1 }),
    dok('e1', 'entwurf', '2026-11-25T10:00:00Z', `mietvertraege/${V1}/Mietvertrag_2026-11-25_110000.pdf`),
    dok('a1', 'anlage', '2026-11-26T10:00:00Z', `mietvertraege/${V1}/Anlage_x.pdf`, { einheit_id: E1 }),
    dok('u1', 'unterschrieben', '2026-11-01T10:00:00Z', `mietvertraege/${V1}/Mietvertrag_unterschrieben_a.pdf`),
    dok('s1', null, '2025-01-01T10:00:00Z', `${V1}/1700000000000_scan.pdf`),
  ];
  const antwort = (a: Aufruf): Antwort | undefined => {
    if (a.ziel === 'mietvertrag') return ok({ id: V1, einheit_id: E1, unterschrift_ausstehend: false, status: 'aktiv' });
    if (a.ziel === 'dokumente') return ok(dokumente);
    if (a.ziel === 'mcp_dokument_uploads') return ok([{ dokument_id: 'a1' }]);
    if (a.ziel === 'einheiten') return ok([{ id: E1, immobilie_id: O1, einheitentyp: 'Wohnung', etage: 'EG links', qm: 60, anzahl_zimmer: 2, bezeichnung: null }]);
    if (a.ziel === 'mietvertrag_mieter') return ok([{ mietvertrag_id: V1, mieter: { id: M1, vorname: 'Paula', nachname: 'Probe', firmenname: null } }]);
    return undefined;
  };

  it('zeigt maßgebliche Fassung, offenen Entwurf, Verlauf je Art mit Version, Kanal und Zuordnung — ohne Pfad und vollen Hash', async () => {
    const { db, aufrufe } = attrappe(antwort);
    const r = await werkzeug('vertragsdokumente_anzeigen').ausfuehren({ mietvertrag_id: V1 }, ctx(db)) as {
      massgeblich_unterschrieben: unknown;
      offener_entwurf: unknown;
      verlauf: Record<'unterschrieben' | 'entwurf' | 'ohne_art', { dokument_id: string; version: number }[]>;
      anlagen: unknown[];
      hinweis: string | null;
    };
    expect(aufrufe.find((a) => a.ziel === 'dokumente')?.filter).toEqual([['eq', 'mietvertrag_id', V1], ['eq', 'kategorie', 'Mietvertrag'], ['eq', 'geloescht', false]]);
    expect(r.massgeblich_unterschrieben).toMatchObject({ dokument_id: 'u2', version: 2, kanal: 'app', mieter: { id: M1, name: 'Paula Probe' } });
    expect(r.offener_entwurf).toMatchObject({ dokument_id: 'e1', art: 'entwurf', version: 1 });
    expect(r.verlauf.unterschrieben.map((x) => [x.dokument_id, x.version])).toEqual([['u1', 1], ['u2', 2]]);
    expect(r.verlauf.ohne_art.map((x) => x.dokument_id)).toEqual(['s1']);
    expect(r.anlagen).toEqual([expect.objectContaining({ dokument_id: 'a1', kanal: 'claude', einheit: { id: E1, text: 'Wohnung, EG links, 2 Zimmer, 60 m²' }, sha256: 'cccccccccccc' })]);
    const text = JSON.stringify(r);
    expect(text).not.toContain('mietvertraege/');
    expect(text).not.toContain('c'.repeat(13));
    expect(r.hinweis).toBeNull();
  });

  it('weist bei ausstehender Unterschrift auf die unterschriebene Fassung hin', async () => {
    const { db } = attrappe((a) => (a.ziel === 'mietvertrag' ? ok({ id: V1, einheit_id: E1, unterschrift_ausstehend: true, status: 'aktiv' }) : antwort(a)));
    const r = await werkzeug('vertragsdokumente_anzeigen').ausfuehren({ mietvertrag_id: V1 }, ctx(db)) as Record<string, unknown>;
    expect(r.massgeblich_unterschrieben).toBeNull();
    expect(r.hinweis).toMatch(/dokumentart „unterschrieben“ ablegen/);
  });
});

describe('dokumente_auflisten mit Zuordnung und Art', () => {
  it('filtert nach Mieter, Einheit und Art und kürzt den Hash', async () => {
    const { db, aufrufe } = attrappe((a) => (a.ziel === 'dokumente' ? ok([{ id: D1, sha256: 'd'.repeat(64) }]) : undefined));
    const r = await werkzeug('dokumente_auflisten').ausfuehren({ mieter_id: M1, einheit_id: E1, dokumentart: 'anlage' }, ctx(db)) as { dokumente: { sha256: string }[] };
    expect(aufrufe[0].filter).toEqual([['eq', 'geloescht', false], ['eq', 'mieter_id', M1], ['eq', 'einheit_id', E1], ['eq', 'dokumentart', 'anlage']]);
    expect(r.dokumente[0].sha256).toBe('dddddddddddd');
  });

  it('verlangt einen Bezug und höchstens einen Anker', async () => {
    const { db } = attrappe(() => undefined);
    await expect(werkzeug('dokumente_auflisten').ausfuehren({}, ctx(db))).rejects.toThrow(/mietvertrag_id, objekt_id, mieter_id oder einheit_id/);
    await expect(werkzeug('dokumente_auflisten').ausfuehren({ mietvertrag_id: V1, objekt_id: O1 }, ctx(db))).rejects.toThrow('Höchstens eines');
  });
});

describe('Vorlagen', () => {
  it('listet Versionen ohne Pfad und mit gekürztem Hash', async () => {
    const { db } = attrappe(() => ok([
      { id: T1, titel: 'V2', version: 2, pfad: 'vorlagen/mietvertrag/x.docx', dateityp: DOCX, groesse_bytes: 1, sha256: 'e'.repeat(64), aktiv: true, beschreibung: null, created_at: '2026-11-30' },
    ]));
    const r = await werkzeug('vorlagen_auflisten').ausfuehren({}, ctx(db)) as { vorlagen: Record<string, unknown>[]; aktive_version: number };
    expect(r.aktive_version).toBe(2);
    expect(r.vorlagen[0]).not.toHaveProperty('pfad');
    expect(r.vorlagen[0].sha256).toBe('eeeeeeeeeeee');
  });

  it('öffnet die aktive Vorlage und sagt, wenn es keine gibt', async () => {
    const leer = attrappe(() => ok(null));
    await expect(werkzeug('vorlage_link').ausfuehren({}, ctx(leer.db))).rejects.toThrow(/noch keine Mietvertragsvorlage hinterlegt.*ziel „vorlage“/);
    const { db, aufrufe } = attrappe((a) => (a.art === 'link'
      ? ok({ signedUrl: 'https://example.invalid/v' })
      : ok({ id: T1, titel: 'V2', version: 2, pfad: 'vorlagen/mietvertrag/x.docx', dateityp: DOCX, aktiv: true })));
    const r = await werkzeug('vorlage_link').ausfuehren({}, ctx(db));
    expect(aufrufe[0].filter).toEqual([['eq', 'aktiv', true]]);
    expect(r).toMatchObject({ version: 2, link: 'https://example.invalid/v', gueltig_minuten: 10 });
  });
});

// ---------- Katalog, Rechte, Protokoll ----------

describe('Katalog und Rechte', () => {
  it('neue Werkzeuge nur für Admins und lesend; Dokument-Schreibwerkzeuge prüfen das Recht', async () => {
    for (const name of ['vertragsdokumente_anzeigen', 'vorlagen_auflisten', 'vorlage_link']) {
      expect(werkzeug(name).rollen).toEqual(['admin']);
      expect(werkzeug(name).schreibt).toBe(false);
    }
    {
      const { db, aufrufe } = attrappe((a) => (a.ziel === 'ki_rechte' ? ok(null) : undefined));
      await expect(werkzeug('dokument_kategorie_aendern').ausfuehren({ dokument_id: D1, kategorie: 'Sonstiges' }, ctx(db))).rejects.toThrow(ohneKiRechtMeldung('dokumente_ablegen'));
      expect(aufrufe.map((a) => a.ziel)).toEqual(['ki_rechte']);
    }
    // dokument_loeschen liest erst das Dokument: Das Recht hängt an seiner Art (01.12.2026)
    {
      const { db, aufrufe } = attrappe((a) => (a.ziel === 'ki_rechte' ? ok(null) : a.ziel === 'dokumente' ? ok({ id: D1, kategorie: 'Rechnung', dokumentart: null, titel: 'R' }) : undefined));
      await expect(werkzeug('dokument_loeschen').ausfuehren({ dokument_id: D1 }, ctx(db))).rejects.toThrow(ohneKiRechtMeldung('dokumente_ablegen'));
      expect(aufrufe.some((a) => a.art === 'update')).toBe(false);
    }
    for (const name of ['dokument_kategorie_aendern', 'dokument_loeschen']) expect(werkzeug(name).idempotent).toBe(true);
    expect(SERVER.hinweise).toContain('vertragsdokumente_anzeigen');
    expect(SERVER.hinweise).toContain('dokument_als_vertragsdokument_einordnen');
  });

  it('meldet idempotentHint an den Client', async () => {
    const a = await verarbeite({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, WERKZEUGE, ctx({}), SERVER) as { result: { tools: { name: string; annotations: Record<string, unknown> }[] } };
    const hinweis = (name: string) => a.result.tools.find((t) => t.name === name)?.annotations;
    expect(hinweis('dokument_upload_abschliessen')).toMatchObject({ readOnlyHint: false, idempotentHint: true, destructiveHint: false });
    expect(hinweis('dokument_upload_vorbereiten')).toMatchObject({ readOnlyHint: false, idempotentHint: false });
    expect(hinweis('vertragsdokumente_anzeigen')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
  });

  it('nennt in Datenbank und Server wortgleich, welches Recht fehlt und wo man es erteilt', () => {
    // Die jüngste Fassung von ki_recht_meldung steht seit 17.12.2026 in der Migration des sechsten Rechts
    const neueste = readFileSync('supabase/migrations/20261217100000_zahlung_aufteilen.sql', 'utf-8');
    for (const recht of KI_RECHTE) {
      const meldung = ohneKiRechtMeldung(recht);
      const kern = meldung.slice('Dieses Konto hat für Claude kein Recht, '.length, meldung.indexOf('. Ein Admin'));
      expect(neueste, recht).toContain(`when '${recht}' then '${kern}'`);
      if (recht !== 'schreiben_versenden' && recht !== 'zahlungen_aufteilen') expect(MIGRATION, recht).toContain(`when '${recht}' then '${kern}'`);
    }
    for (const m of [MIGRATION, neueste]) expect(m).toContain("'. Ein Admin kann es in der App unter System → Claude-Zugang erteilen.'");
    expect(() => { throw new Fachfehler(ohneKiRechtMeldung('vorlagen_pflegen')); }).toThrow(/Mietvertragsvorlagen zu pflegen/);
  });
});

// ---------- Fehlablagen zurücknehmen und vorhandene Dokumente einordnen (01.12.2026) ----------

describe('Eigene Fehlablagen ausblenden', () => {
  it('erlaubt Entwurf, Anlage und Ergänzung mit dem Recht für Vertragsentwürfe, sperrt unterschriebene Fassung und Altbestand', () => {
    expect(loeschRecht({ kategorie: 'Rechnung', dokumentart: null })).toBe('dokumente_ablegen');
    for (const art of ['entwurf', 'anlage', 'ergaenzend']) {
      expect(loeschRecht({ kategorie: 'Mietvertrag', dokumentart: art, kanal: 'claude' })).toBe('vertragsentwuerfe_ablegen');
      // Nur eigene Fehlablagen: in der App Abgelegtes bleibt der App vorbehalten (Review 01.12.2026)
      expect(() => loeschRecht({ kategorie: 'Mietvertrag', dokumentart: art, kanal: 'app' })).toThrow(/in der App abgelegt; ausblenden geht nur dort/);
      expect(() => loeschRecht({ kategorie: 'Mietvertrag', dokumentart: art, kanal: null })).toThrow(/nur eigene Fehlablagen/);
    }
    expect(() => loeschRecht({ kategorie: 'Mietvertrag', dokumentart: 'unterschrieben' })).toThrow(/blendet nur die App aus/);
    expect(() => loeschRecht({ kategorie: 'Mietvertrag', dokumentart: null })).toThrow(/Altbestand .* dokument_als_vertragsdokument_einordnen/);
  });

  it('blendet eine eigene Anlage aus und prüft dafür das Recht für Vertragsentwürfe', async () => {
    const { db, aufrufe } = attrappe((a) => {
      if (a.ziel === 'ki_rechte') return ok({ recht: 'vertragsentwuerfe_ablegen' });
      if (a.ziel === 'dokumente' && a.art === 'select') return ok({ id: D1, kategorie: 'Mietvertrag', dokumentart: 'anlage', kanal: 'claude', titel: 'Anlage' });
      if (a.ziel === 'dokumente' && a.art === 'update') return ok([{ id: D1 }]);
      return undefined;
    });
    const r = await werkzeug('dokument_loeschen').ausfuehren({ dokument_id: D1 }, ctx(db));
    expect(aufrufe.find((a) => a.ziel === 'ki_rechte')?.filter).toContainEqual(['eq', 'recht', 'vertragsentwuerfe_ablegen']);
    expect(aufrufe.find((a) => a.art === 'update')?.daten).toEqual({ geloescht: true });
    expect(r).toMatchObject({ ok: true, dokument_id: D1, dokumentart: 'anlage' });
  });

  it('blendet eine in der App abgelegte Anlage nicht aus und liest dafür kein Recht', async () => {
    const { db, aufrufe } = attrappe((a) => (a.ziel === 'dokumente' ? ok({ id: D1, kategorie: 'Mietvertrag', dokumentart: 'anlage', kanal: null, titel: 'A' }) : undefined));
    await expect(werkzeug('dokument_loeschen').ausfuehren({ dokument_id: D1 }, ctx(db))).rejects.toThrow(/Claude blendet nur eigene Fehlablagen aus/);
    expect(aufrufe.find((a) => a.ziel === 'dokumente')?.spalten).toContain('kanal');
    expect(aufrufe.some((a) => a.art === 'update' || a.ziel === 'ki_rechte')).toBe(false);
  });

  it('verweist beim Umsortieren in die Kategorie Mietvertrag auf das Einordnen', () => {
    expect(() => dokumentAenderbar('Mieterunterlagen', 'Mietvertrag')).toThrow(/dokument_als_vertragsdokument_einordnen mit dokument_id und dokumentart/);
    expect(() => dokumentAenderbar('Mietvertrag', 'Sonstiges')).toThrow(/dokument_loeschen aus/);
  });
});

describe('dokument_als_vertragsdokument_einordnen', () => {
  const einordnen = werkzeug('dokument_als_vertragsdokument_einordnen');
  const QUELLE = {
    id: D1, pfad: `${V1}/1764500000000_abcd1234.pdf`, titel: 'Mietvertrag Probe.pdf', kategorie: 'Mieterunterlagen',
    dokumentart: null, mietvertrag_id: V1, immobilie_id: null, geloescht: false, dateityp: PDF, eingeordnet_als: null,
  };
  const ZIEL = `mietvertraege/${V1}/Mietvertrag_unterschrieben_2026-11-30_110000_`;
  const antwort = (quelle: Record<string, unknown>, rechte: string[] = ['unterschriebene_vertraege_ablegen', 'vertragsentwuerfe_ablegen', 'dokumente_ablegen']) =>
    (a: Aufruf): Antwort | undefined => {
      if (a.ziel === 'ki_rechte') {
        const recht = a.filter.find(([, k]) => k === 'recht')?.[2] as string;
        return ok(rechte.includes(recht) ? { recht } : null);
      }
      if (a.ziel === 'dokumente') return ok(quelle);
      if (a.ziel === 'mietvertrag' && a.spalten === 'id, einheit_id') return ok({ id: V1, einheit_id: E1 });
      if (a.ziel === 'mietvertrag') return ok({ einheit_id: E1 });
      if (a.ziel === 'einheiten' && a.spalten === 'immobilie_id') return ok({ immobilie_id: O1 });
      if (a.ziel === 'einheiten') return ok({ etage: 'EG', bezeichnung: null, immobilie_id: O1 });
      if (a.ziel === 'immobilien') return ok({ strasse: 'Weg', hausnummer: '1' });
      if (a.ziel === 'mietvertrag_mieter') return ok([{ position: 1, mieter: { nachname: 'Probe', firmenname: null, ist_unternehmen: false } }]);
      if (a.art === 'laden') return ok(new Blob([PDF_BYTES], { type: PDF }));
      if (a.art === 'link') return ok({ signedUrl: 'https://example.invalid/neu' });
      if (a.ziel === 'vertragsdokument_einordnen') {
        const pfad = (a.daten as { p_pfad: string }).p_pfad;
        return ok({ dokument_id: D0, neu: true, version: 1, merker_aufgehoben: true, pfad, titel: 'Mietvertrag (unterschrieben) – Probe', quelle_id: D1 });
      }
      return undefined;
    };

  it('ist ein Werkzeug für Admins, schreibend, wiederholbar, mit Art als Pflicht', () => {
    expect(einordnen.rollen).toEqual(['admin']);
    expect(einordnen.schreibt).toBe(true);
    expect(einordnen.idempotent).toBe(true);
    expect(einordnen.zerstoerend).toBeFalsy();
    expect(einordnen.eingabe.required).toEqual(['dokument_id', 'dokumentart']);
    expect(einordnen.beschreibung).toMatch(/falsch abgelegt ist, aber zum Mietvertrag gehört/);
  });

  it('ordnet einen Mietvertrag unter „Mieterunterlagen“ als unterschriebene Fassung ein und blendet die Quelle aus', async () => {
    const { db, aufrufe } = attrappe(antwort(QUELLE));
    const r = await einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'unterschrieben' }, ctx(db)) as Record<string, unknown>;
    const rechte = aufrufe.filter((a) => a.ziel === 'ki_rechte').map((a) => a.filter.find(([, k]) => k === 'recht')?.[2]);
    expect(rechte).toEqual(['unterschriebene_vertraege_ablegen', 'dokumente_ablegen', 'dokumente_ablegen']);
    const reihe = aufrufe.map((a) => (a.ziel === 'speicher' ? a.art : a.ziel));
    expect(reihe.indexOf('dokument_zuordnung_pruefen')).toBeLessThan(reihe.indexOf('kopieren'));
    expect(reihe.indexOf('kopieren')).toBeLessThan(reihe.indexOf('vertragsdokument_einordnen'));
    const rpc = aufrufe.find((a) => a.ziel === 'vertragsdokument_einordnen')?.daten as Record<string, unknown>;
    expect(rpc).toMatchObject({ p_quelle_id: D1, p_dokumentart: 'unterschrieben', p_mietvertrag_id: V1, p_kanal: 'claude', p_sha256: await sha256Hex(PDF_BYTES) });
    expect(String(rpc.p_pfad)).toMatch(new RegExp(`^${ZIEL}[a-z0-9]{12}\\.pdf$`));
    expect(r).toMatchObject({
      ok: true, bereits_eingeordnet: false, quelle_id: D1, quelle_ausgeblendet: true, dokument_id: D0, dokumentart: 'unterschrieben',
      version: 1, bereits_vorhanden: false, merker_aufgehoben: true, link: 'https://example.invalid/neu',
    });
    expect(aufrufe.some((a) => a.art === 'entfernen')).toBe(false);
  });

  it('ändert beim zweiten Aufruf nichts und nennt das Vertragsdokument', async () => {
    const { db, aufrufe } = attrappe(antwort({ ...QUELLE, geloescht: true, eingeordnet_als: D0 }));
    const r = await einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'unterschrieben' }, ctx(db));
    expect(r).toMatchObject({ ok: true, bereits_eingeordnet: true, dokument_id: D0 });
    expect(aufrufe.some((a) => ['kopieren', 'laden'].includes(a.art) || a.ziel === 'vertragsdokument_einordnen')).toBe(false);
  });

  it('lehnt ohne Recht ab, bevor etwas gelesen wird', async () => {
    const ohneUnterschrieben = attrappe(antwort(QUELLE, ['dokumente_ablegen']));
    await expect(einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'unterschrieben' }, ctx(ohneUnterschrieben.db)))
      .rejects.toThrow(ohneKiRechtMeldung('unterschriebene_vertraege_ablegen'));
    const ohneAllgemein = attrappe(antwort(QUELLE, ['vertragsentwuerfe_ablegen']));
    await expect(einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'anlage' }, ctx(ohneAllgemein.db)))
      .rejects.toThrow(ohneKiRechtMeldung('dokumente_ablegen'));
    expect([...ohneUnterschrieben.aufrufe, ...ohneAllgemein.aufrufe].every((a) => a.ziel === 'ki_rechte')).toBe(true);
  });

  it('ordnet Altbestand nur als unterschrieben ein und nur mit dem Recht für unterschriebene Verträge (Review 01.12.2026)', async () => {
    const ALT = { ...QUELLE, kategorie: 'Mietvertrag' };
    const alsAnlage = attrappe(antwort(ALT));
    await expect(einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'anlage' }, ctx(alsAnlage.db))).rejects.toThrow(/nur als unterschriebene Fassung einordnen/);
    expect(alsAnlage.aufrufe.some((a) => a.art === 'kopieren' || a.art === 'laden')).toBe(false);
    // Ohne das Recht: abgelehnt, sobald die Quelle als Altbestand erkannt ist — vor Laden und Kopieren
    const ohneRecht = attrappe(antwort(ALT, ['vertragsentwuerfe_ablegen', 'dokumente_ablegen', 'unterschriebene_vertraege_ablegen'].filter((r) => r !== 'unterschriebene_vertraege_ablegen')));
    await expect(einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'unterschrieben' }, ctx(ohneRecht.db))).rejects.toThrow(ohneKiRechtMeldung('unterschriebene_vertraege_ablegen'));
    // Mit Ziel-Art „entwurf“ und einer Mieterunterlage: das Recht der Quelle ist dokumente_ablegen
    const mieterunterlage = attrappe(antwort(QUELLE));
    await einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'entwurf' }, ctx(mieterunterlage.db));
    const geprueft = mieterunterlage.aufrufe.filter((a) => a.ziel === 'ki_rechte').map((a) => a.filter.find(([, k]) => k === 'recht')?.[2]);
    expect(geprueft).toEqual(['vertragsentwuerfe_ablegen', 'dokumente_ablegen', 'dokumente_ablegen']);
  });

  it('nimmt keine unterschriebene Fassung als Quelle und verlangt am Objekt den Vertrag', async () => {
    const unterschrieben = attrappe(antwort({ ...QUELLE, kategorie: 'Mietvertrag', dokumentart: 'unterschrieben' }));
    await expect(einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'anlage' }, ctx(unterschrieben.db))).rejects.toThrow(/schon eine unterschriebene Fassung/);
    expect(unterschrieben.aufrufe.some((a) => a.art === 'kopieren')).toBe(false);
    const amObjekt = attrappe(antwort({ ...QUELLE, mietvertrag_id: null, immobilie_id: O1 }));
    await expect(einordnen.ausfuehren({ dokument_id: D1, dokumentart: 'anlage' }, ctx(amObjekt.db))).rejects.toThrow(/hängt an einem Objekt\. Bitte mietvertrag_id/);
  });
});
