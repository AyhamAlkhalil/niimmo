/**
 * Vorhandenes Dokument als Vertragsdokument einordnen (01.12.2026): Regeln für die Quelle, Reihenfolge Prüfen → Laden →
 * Kopieren → Ablegen, Rückbau der Kopie bei Fehler und Dublette. Gemeinsamer Ablauf für App und Claude.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  bezeichnungAus,
  EinordnenFehler,
  endungFuer,
  istAltbestand,
  ordneAlsVertragsdokumentEin,
  pruefeQuelle,
  type QuellDokument,
  quellenRecht,
} from '../../../supabase/functions/_shared/vertragsdokumentEinordnen.ts';
import { sha256Hex } from '../../../supabase/functions/_shared/vertragsdokumente.ts';

const V = '3c000000-0000-4000-8000-000000000001';
const O = '3c000000-0000-4000-8000-000000000002';
const Q = '3c000000-0000-4000-8000-000000000009';
const NEU = '3c000000-0000-4000-8000-00000000000a';
const MIGRATION = readFileSync('supabase/migrations/20261201090000_vertragsdokument_einordnen.sql', 'utf-8');

const quelle = (mehr: Partial<QuellDokument> = {}): QuellDokument => ({
  id: Q,
  pfad: `${V}/1764500000000_abcd1234.pdf`,
  titel: 'Mietvertrag Probe.pdf',
  kategorie: 'Mieterunterlagen',
  dokumentart: null,
  mietvertrag_id: V,
  immobilie_id: null,
  geloescht: false,
  dateityp: 'application/pdf',
  eingeordnet_als: null,
  ...mehr,
});
const ziel = { id: V, objektId: O };

describe('Regeln für die Quelle', () => {
  it('nimmt Dokumente am Vertrag oder am Objekt des Vertrags, auch Mieterunterlagen und Altbestand', () => {
    expect(pruefeQuelle(quelle(), ziel, 'unterschrieben')).toBeNull();
    expect(pruefeQuelle(quelle({ mietvertrag_id: null, immobilie_id: O }), ziel, 'anlage')).toBeNull();
    // Altbestand (Mietvertrag ohne Art) nur als unterschriebene Fassung — er gilt als hinterlegter Vertrag
    expect(pruefeQuelle(quelle({ kategorie: 'Mietvertrag' }), ziel, 'unterschrieben')).toBeNull();
    // Ein Entwurf, der in Wahrheit unterschrieben ist
    expect(pruefeQuelle(quelle({ kategorie: 'Mietvertrag', dokumentart: 'entwurf' }), ziel, 'unterschrieben')).toBeNull();
  });

  it('nennt bei einer schon eingeordneten Quelle das neue Dokument, statt noch einmal einzuordnen', () => {
    expect(pruefeQuelle(quelle({ geloescht: true, eingeordnet_als: NEU }), ziel, 'anlage')).toEqual({ bereitsEingeordnet: NEU });
  });

  it('weist alles andere mit Grund ab', () => {
    const faelle: [Partial<QuellDokument>, string, RegExp][] = [
      [{ geloescht: true }, 'anlage', /ausgeblendet \(gelöscht\)/],
      [{ kategorie: 'Mietvertrag', dokumentart: 'unterschrieben' }, 'anlage', /schon eine unterschriebene Fassung/],
      [{ pfad: null }, 'anlage', /keine Datei/],
      [{ mietvertrag_id: '3c000000-0000-4000-8000-0000000000ff' }, 'anlage', /anderen Mietvertrag/],
      [{ mietvertrag_id: null, immobilie_id: '3c000000-0000-4000-8000-0000000000ee' }, 'anlage', /anderen Objekt/],
      [{ kategorie: 'Mietvertrag', dokumentart: 'anlage' }, 'anlage', /schon als anlage abgelegt/],
      [{}, 'fassung', /Dokumentart „fassung“ gibt es nicht/],
      [{ kategorie: 'Mietvertrag' }, 'anlage', /ohne Art .* nur als unterschriebene Fassung einordnen/],
      [{ kategorie: 'Mietvertrag' }, 'entwurf', /ohne Art .* nur als unterschriebene Fassung einordnen/],
    ];
    for (const [mehr, art, meldung] of faelle) {
      expect(() => pruefeQuelle(quelle(mehr), ziel, art), JSON.stringify(mehr)).toThrow(meldung);
    }
  });

  it('verlangt fürs Ausblenden der Quelle das Recht ihrer Art — Altbestand wie eine unterschriebene Fassung (Review 01.12.2026)', () => {
    expect(istAltbestand({ kategorie: 'Mietvertrag', dokumentart: null })).toBe(true);
    expect(istAltbestand({ kategorie: 'Mieterunterlagen', dokumentart: null })).toBe(false);
    expect(quellenRecht({ kategorie: 'Mietvertrag', dokumentart: null })).toBe('unterschriebene_vertraege_ablegen');
    expect(quellenRecht({ kategorie: 'Mietvertrag', dokumentart: 'entwurf' })).toBe('vertragsentwuerfe_ablegen');
    expect(quellenRecht({ kategorie: 'Mieterunterlagen', dokumentart: null })).toBe('dokumente_ablegen');
  });

  it('nimmt die Endung aus dem Pfad, sonst aus dem Typ, und den Titel ohne Endung als Bezeichnung', () => {
    expect(endungFuer({ pfad: 'x/1_a.PDF', dateityp: null })).toBe('pdf');
    expect(endungFuer({ pfad: 'x/ohne', dateityp: 'image/jpeg' })).toBe('jpg');
    expect(endungFuer({ pfad: 'x/ohne', dateityp: 'pdf' })).toBe('pdf');
    expect(bezeichnungAus('Mietvertrag Probe.pdf')).toBe('Mietvertrag Probe');
    expect(bezeichnungAus('  ')).toBeNull();
  });
});

// ---------- Ablauf mit nachgebildetem Client ----------

interface Aufruf {
  was: string;
  daten?: unknown;
}
type Antwort = { data: unknown; error: { message: string; code?: string; hint?: string | null } | null };

function client(antworten: Partial<Record<string, Antwort>> = {}) {
  const aufrufe: Aufruf[] = [];
  const antwort = (was: string, standard: Antwort) => Promise.resolve(antworten[was] ?? standard);
  const db = {
    rpc: (fn: string, daten: unknown) => {
      aufrufe.push({ was: fn, daten });
      return antwort(fn, fn === 'vertragsdokument_einordnen'
        ? { data: { dokument_id: NEU, neu: true, version: 2, merker_aufgehoben: true, pfad: 'WIRD_ERSETZT' }, error: null }
        : { data: null, error: null });
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => { aufrufe.push({ was: 'steht' }); return antwort('steht', { data: null, error: null }); } }) }),
    }),
    storage: {
      from: () => ({
        download: (p: string) => { aufrufe.push({ was: 'laden', daten: p }); return antwort('laden', { data: new Blob(['%PDF-1.4 x'], { type: 'application/pdf' }), error: null }); },
        copy: (von: string, nach: string) => { aufrufe.push({ was: 'kopieren', daten: [von, nach] }); return antwort('kopieren', { data: { path: nach }, error: null }); },
        remove: (p: string[]) => { aufrufe.push({ was: 'entfernen', daten: p }); return antwort('entfernen', { data: [], error: null }); },
      }),
    },
  };
  return { db, aufrufe };
}

const auftrag = (mehr: Record<string, unknown> = {}) => ({
  quelle: quelle(),
  ziel,
  art: 'unterschrieben' as const,
  kennung: { mieter: ['Probe'], adresse: 'Weg 1', lage: 'EG' },
  kanal: 'claude' as const,
  zufall: () => 'abcd1234abcd',
  jetzt: new Date('2026-12-01T09:00:00Z'),
  ...mehr,
});
const ZIEL_PFAD = `mietvertraege/${V}/Mietvertrag_unterschrieben_2026-12-01_100000_abcd1234abcd.pdf`;

describe('ordneAlsVertragsdokumentEin', () => {
  it('prüft die Zuordnung, lädt, kopiert an den Ablageort der Art und legt über die Datenbank ab', async () => {
    const { db, aufrufe } = client({
      vertragsdokument_einordnen: { data: { dokument_id: NEU, neu: true, version: 2, merker_aufgehoben: true, pfad: ZIEL_PFAD }, error: null },
    });
    const r = await ordneAlsVertragsdokumentEin(db, auftrag({ mieterId: 'm1' }));
    expect(aufrufe.map((a) => a.was)).toEqual(['dokument_zuordnung_pruefen', 'laden', 'kopieren', 'vertragsdokument_einordnen']);
    expect(aufrufe[0].daten).toMatchObject({ p_dokumentart: 'unterschrieben', p_mietvertrag_id: V, p_mieter_id: 'm1', p_pfad: ZIEL_PFAD });
    expect(aufrufe[2].daten).toEqual([`${V}/1764500000000_abcd1234.pdf`, ZIEL_PFAD]);
    expect(aufrufe[3].daten).toMatchObject({
      p_quelle_id: Q, p_dokumentart: 'unterschrieben', p_pfad: ZIEL_PFAD, p_mietvertrag_id: V, p_kanal: 'claude',
      p_dateityp: 'application/pdf', p_groesse_bytes: 10, p_sha256: await sha256Hex(new TextEncoder().encode('%PDF-1.4 x')),
      p_titel: 'Mietvertrag (unterschrieben) – Probe – Weg 1, EG – hochgeladen 01.12.2026 10.00 Uhr',
    });
    expect(r).toMatchObject({ dokumentId: NEU, neu: true, version: 2, merkerAufgehoben: true, kopieLiegtNoch: false });
  });

  it('entfernt die Kopie bei einer Dublette — das vorhandene Dokument liegt woanders', async () => {
    const { db, aufrufe } = client({
      vertragsdokument_einordnen: { data: { dokument_id: NEU, neu: false, bereits_vorhanden: true, pfad: `mietvertraege/${V}/alt.pdf` }, error: null },
    });
    const r = await ordneAlsVertragsdokumentEin(db, auftrag({ art: 'anlage' }));
    expect(aufrufe.find((a) => a.was === 'entfernen')?.daten).toEqual([expect.stringMatching(new RegExp(`^mietvertraege/${V}/Anlage_`))]);
    expect(r).toMatchObject({ neu: false, dokumentId: NEU });
  });

  it('rollt bei einem Fehler der Datenbank die Kopie zurück und reicht die Regel im Wortlaut durch', async () => {
    const meldung = 'Der gewählte Mieter ist keine Vertragspartei dieses Mietvertrags.';
    const { db, aufrufe } = client({ vertragsdokument_einordnen: { data: null, error: { message: meldung, code: 'P0001', hint: null } } });
    await expect(ordneAlsVertragsdokumentEin(db, auftrag())).rejects.toThrow(`${meldung} Es wurde nichts geändert.`);
    expect(aufrufe.find((a) => a.was === 'entfernen')?.daten).toEqual([ZIEL_PFAD]);
  });

  it('lässt die Kopie liegen, wenn das neue Dokument trotz Fehlermeldung steht', async () => {
    const { db, aufrufe } = client({
      vertragsdokument_einordnen: { data: null, error: { message: 'Zeitüberschreitung', code: '57014' } },
      steht: { data: { id: NEU }, error: null },
    });
    const r = await ordneAlsVertragsdokumentEin(db, auftrag());
    expect(r.dokumentId).toBe(NEU);
    expect(aufrufe.some((a) => a.was === 'entfernen')).toBe(false);
  });

  it('löscht die Kopie nicht, wenn sich nach verlorener Antwort nicht prüfen lässt, ob das Dokument steht (Review 01.12.2026)', async () => {
    const { db, aufrufe } = client({
      vertragsdokument_einordnen: { data: null, error: { message: 'Zeitüberschreitung', code: '57014' } },
      steht: { data: null, error: { message: 'Verbindung weg' } },
    });
    await expect(ordneAlsVertragsdokumentEin(db, auftrag())).rejects.toThrow(/ist unklar .* Vertragsdokumente neu laden/);
    expect(aufrufe.some((a) => a.was === 'entfernen')).toBe(false);
  });

  it('kopiert nichts bei falscher Zuordnung und legt nichts ab, wenn das Kopieren scheitert', async () => {
    const zuordnung = client({ dokument_zuordnung_pruefen: { data: null, error: { message: 'Die gewählte Einheit gehört nicht zu diesem Mietvertrag.', code: 'P0001' } } });
    await expect(ordneAlsVertragsdokumentEin(zuordnung.db, auftrag())).rejects.toThrow(EinordnenFehler);
    expect(zuordnung.aufrufe.map((a) => a.was)).toEqual(['dokument_zuordnung_pruefen']);

    const kopie = client({ kopieren: { data: null, error: { message: 'exists' } } });
    await expect(ordneAlsVertragsdokumentEin(kopie.db, auftrag())).rejects.toThrow(/nicht an den Ablageort des Vertrags kopieren.*nichts/);
    expect(kopie.aufrufe.some((a) => a.was === 'vertragsdokument_einordnen')).toBe(false);
  });

  it('tut bei einer schon eingeordneten Quelle nichts und nennt das Vertragsdokument', async () => {
    const { db, aufrufe } = client();
    const r = await ordneAlsVertragsdokumentEin(db, auftrag({ quelle: quelle({ geloescht: true, eingeordnet_als: NEU }) }));
    expect(r).toMatchObject({ bereitsEingeordnet: true, dokumentId: NEU });
    expect(aufrufe).toEqual([]);
  });
});

describe('Migration 20261201090000', () => {
  it('legt über vertragsdokument_ablegen ab — keine zweite Kopie der Regeln — und blendet die Quelle aus', () => {
    const fn = MIGRATION.slice(MIGRATION.indexOf('function public.vertragsdokument_einordnen'));
    expect(fn).toContain('public.vertragsdokument_ablegen(p_dokumentart, p_pfad, p_titel');
    expect(fn).toContain('set geloescht = true, eingeordnet_als = v_neu');
    expect(fn).not.toContain('insert into public.dokumente');
  });

  it('setzt für Claude Altbestand, eigene Fehlablagen und den Verweis beim Einordnen durch (Review 01.12.2026)', () => {
    const trigger = MIGRATION.slice(MIGRATION.indexOf('function public.dokumente_ki_recht'));
    expect(trigger).toContain("v_altbestand := tg_op = 'UPDATE' and old.kategorie = 'Mietvertrag' and old.dokumentart is null");
    expect(trigger).toContain("when v_art = 'unterschrieben' or v_altbestand");
    expect(trigger).toContain("old.kanal is distinct from 'claude'");
    expect(trigger).toContain('v_ziel.geloescht or v_ziel.dokumentart is null');
    expect(trigger).toContain("v_altbestand and v_ziel.dokumentart is distinct from 'unterschrieben'");
    const fn = MIGRATION.slice(MIGRATION.indexOf('function public.vertragsdokument_einordnen'));
    expect(fn).toContain("p_dokumentart is distinct from 'unterschrieben'");
    expect(fn).toContain("public.hat_ki_recht('unterschriebene_vertraege_ablegen')");
    // pdf_anlagen ohne Doppel, Reihenfolge bleibt
    expect(fn).toContain('group by u.x');
    expect(fn).toContain('order by t.erste');
    // Neue Dokumente tragen ihren Kanal
    expect(MIGRATION).toContain("check (kanal is null or kanal in ('app', 'claude'))");
    expect(MIGRATION.slice(MIGRATION.indexOf('function public.vertragsdokument_ablegen'))).toMatch(/clock_timestamp\(\),\s+p_kanal\)/);
  });

  it('formuliert die Sperre der unterschriebenen Fassung für App und Claude', () => {
    expect(MIGRATION).toContain('in der App im Reiter Dokumente ausblenden');
    expect(MIGRATION).toContain('über Claude lässt sich eine unterschriebene Fassung nicht ausblenden');
    expect(MIGRATION).not.toContain('Ist es die falsche Datei, bitte löschen und die richtige zusätzlich hochladen.');
  });
});
