/**
 * Vertragsdokumente mit fachlicher Art (30.11.2026): Art vor Pfad, Anlagen nie als Fassung, Ablageorte, Titel,
 * Versionsnummern, Inhalts-Hash — und dieselben Muster wie die Migration 20261130170000.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { KI_RECHTE, noetigesKiRecht, ohneKiRechtMeldung, rechteMatrix } from '../../../supabase/functions/_shared/kiRechte.ts';
import {
  dokumentartAusPfad,
  fassungenStand,
  kurzHash,
  DOKUMENTARTEN,
  PFAD_MUSTER,
  sha256Hex,
  stempel,
  vertragsdokumentPfad,
  vertragsdokumenteUebersicht,
  vertragsKennungAus,
  vertragsTitel,
  vorlagePfad,
  wirksameArt,
  type VertragsDokument,
} from '../../../supabase/functions/_shared/vertragsdokumente.ts';

const MIGRATION = readFileSync('supabase/migrations/20261130170000_vertragsdokumente_vorlagen_ki_rechte.sql', 'utf-8');
const V = '3c000000-0000-4000-8000-000000000001';
const O = '3c000000-0000-4000-8000-000000000002';
const E = '3c000000-0000-4000-8000-000000000003';

const dok = (id: string, pfad: string, am: string, dokumentart: string | null = null): VertragsDokument => ({
  id, titel: id, pfad, hochgeladen_am: am, kategorie: 'Mietvertrag', geloescht: false, dokumentart,
});

describe('Muster und Rückfüllung', () => {
  /** Muster und Art aus public.dokumentart_aus_pfad der Migration, in ihrer Reihenfolge */
  const sqlMuster = () => {
    const funktion = MIGRATION.slice(MIGRATION.indexOf('function public.dokumentart_aus_pfad'));
    return [...funktion.slice(0, funktion.indexOf('$function$;')).matchAll(/p_pfad ~ '([^']+)' then '([a-z]+)'/g)]
      .map((m) => ({ muster: m[1], art: m[2] }));
  };
  const sqlArt = (pfad: string) => sqlMuster().find((m) => new RegExp(m.muster).test(pfad))?.art ?? null;

  it('nutzt in App, MCP und Datenbank dieselben Ausdrücke in derselben Reihenfolge', () => {
    expect(sqlMuster()).toEqual(PFAD_MUSTER.map((m) => ({ muster: m.muster, art: m.art })));
  });

  it('erkennt jeden Pfad, den vertragsdokumentPfad erzeugt — in App und Datenbank gleich (Review 30.11.2026)', () => {
    const jetzt = new Date('2026-11-30T10:00:00Z');
    for (const art of DOKUMENTARTEN) {
      for (const endung of ['pdf', 'docx', 'jpg', 'png', 'xlsx']) {
        for (const zufall of [undefined, 'abcd1234abcd']) {
          const pfade = [vertragsdokumentPfad({ art, vertragId: V, endung, jetzt, zufall })];
          if (art === 'entwurf') pfade.push(vertragsdokumentPfad({ art, objektId: O, einheitId: E, endung, jetzt, zufall }));
          for (const pfad of pfade) {
            expect(dokumentartAusPfad(pfad), pfad).toBe(art);
            expect(sqlArt(pfad), pfad).toBe(art);
          }
        }
      }
    }
  });

  it('ordnet Pfade wie die Rückfüllung ein und lässt Scans ohne Art', () => {
    expect(dokumentartAusPfad(`mietvertraege/${V}/Mietvertrag_unterschrieben_2026-11-12_101500.jpg`)).toBe('unterschrieben');
    expect(dokumentartAusPfad(`mietvertraege/${V}/Mietvertrag_2026-11-12_101500.pdf`)).toBe('entwurf');
    expect(dokumentartAusPfad('mietvertrag-entwuerfe/abc/Mietvertrag_Entwurf_2026-11-10_090000.pdf')).toBe('entwurf');
    expect(dokumentartAusPfad(`${V}/1793805667613_xyprp.pdf`)).toBeNull();
    // Anlagen des Generators (Kategorie Sonstiges) — kommen sie in die Kategorie Mietvertrag, sind sie Anlagen
    expect(dokumentartAusPfad(`mietvertraege/${V}/Anlage1_2026-11-12_101500.pdf`)).toBe('anlage');
    expect(dokumentartAusPfad(`mietvertraege/${V}/Mietvertrag_Anlage.pdf`)).toBeNull();
    expect(dokumentartAusPfad(null)).toBeNull();
  });
});

describe('Ablageorte', () => {
  const jetzt = new Date('2026-11-30T10:00:00Z');

  it('stempelt in deutscher Zeit, auch wenn der Server in UTC läuft', () => {
    expect(stempel(jetzt)).toBe('2026-11-30_110000');
    expect(stempel(new Date('2026-07-01T22:30:05Z'))).toBe('2026-07-02_003005');
  });

  it('legt jede Art im Ordner des Vertrags ab; die unterschriebene Fassung behält ihr Muster', () => {
    const u = vertragsdokumentPfad({ art: 'unterschrieben', vertragId: V, endung: 'pdf', jetzt, zufall: 'abcd1234' });
    expect(u).toBe(`mietvertraege/${V}/Mietvertrag_unterschrieben_2026-11-30_110000_abcd1234.pdf`);
    expect(dokumentartAusPfad(u)).toBe('unterschrieben');
    // Ohne Zufallsteil genau das Generator-Muster — so erkennt die App vor dem 30.11.2026 den Entwurf
    const e = vertragsdokumentPfad({ art: 'entwurf', vertragId: V, endung: 'pdf', jetzt });
    expect(e).toBe(`mietvertraege/${V}/Mietvertrag_2026-11-30_110000.pdf`);
    expect(dokumentartAusPfad(e)).toBe('entwurf');
    expect(vertragsdokumentPfad({ art: 'anlage', vertragId: V, endung: 'pdf', jetzt, zufall: 'abcd1234' })).toMatch(/\/Anlage_2026-11-30_110000_abcd1234\.pdf$/);
    expect(vertragsdokumentPfad({ art: 'ergaenzend', vertragId: V, endung: 'docx', jetzt, zufall: 'abcd1234' })).toMatch(/\/Ergaenzung_.*\.docx$/);
    // Anlagen und Ergänzungen behalten ihre Art am Pfad — nie das Muster einer Fassung
    expect(dokumentartAusPfad(vertragsdokumentPfad({ art: 'anlage', vertragId: V, endung: 'pdf', jetzt, zufall: 'abcd1234' }))).toBe('anlage');
    expect(dokumentartAusPfad(vertragsdokumentPfad({ art: 'ergaenzend', vertragId: V, endung: 'pdf', jetzt, zufall: 'abcd1234' }))).toBe('ergaenzend');
  });

  it('legt einen Entwurf ohne Vertrag nur bei Objekt und Einheit ab', () => {
    expect(vertragsdokumentPfad({ art: 'entwurf', objektId: O, einheitId: E, endung: 'docx', jetzt, zufall: 'abcd1234' }))
      .toBe(`objekte/${O}/einheiten/${E}/Mietvertrag_Entwurf_2026-11-30_110000_abcd1234.docx`);
    expect(() => vertragsdokumentPfad({ art: 'unterschrieben', objektId: O, einheitId: E, endung: 'pdf', jetzt })).toThrow(/nur ein Entwurf/);
    expect(() => vertragsdokumentPfad({ art: 'entwurf', objektId: O, endung: 'pdf', jetzt })).toThrow(/nur ein Entwurf/);
    expect(() => vertragsdokumentPfad({ art: 'entwurf', vertragId: 'x/../y', endung: 'pdf', jetzt })).toThrow(/Vertrags-ID/);
    expect(() => vertragsdokumentPfad({ art: 'entwurf', vertragId: V, endung: 'p df', jetzt })).toThrow(/Dateiendung/);
  });

  it('legt Vorlagen unter vorlagen/mietvertrag ab, passend zur Prüfregel der Tabelle', () => {
    const p = vorlagePfad(jetzt, 'abcd1234', 'docx');
    expect(p).toBe('vorlagen/mietvertrag/Mietvertragsvorlage_2026-11-30_110000_abcd1234.docx');
    expect(p).toMatch(/^vorlagen\/mietvertrag\/[A-Za-z0-9_.-]+$/);
    expect(MIGRATION).toContain("check (pfad ~ '^vorlagen/mietvertrag/[A-Za-z0-9_.-]+$')");
  });
});

describe('Stand der Fassungen mit Dokumentart', () => {
  it('lässt die gesetzte Art vor dem Pfad gelten', () => {
    // Ein hochgeladener Entwurf (DOCX) ist kein hinterlegter Vertrag, auch ohne unterschriebene Fassung
    const entwurf = dok('d', `mietvertraege/${V}/Mietvertrag_2026-11-30_110000.docx`, '2026-11-30T10:00:00Z', 'entwurf');
    expect(wirksameArt(entwurf)).toBe('erstellt');
    const stand = fassungenStand([entwurf], false);
    expect(stand.unterschrieben).toBeNull();
    expect(stand.offenesPdf?.id).toBe('d');
    // Ohne Art gilt der Pfad wie bisher
    expect(wirksameArt(dok('s', `${V}/1_x.pdf`, '2026-01-01T00:00:00Z'))).toBe('hochgeladen');
  });

  it('lässt eine Anlage ohne gesetzte Art (aus- und wieder einsortiert) keine Fassung werden', () => {
    const anlage = dok('a', `mietvertraege/${V}/Anlage_2026-11-30_110000_abcd1234.pdf`, '2026-11-30T10:00:00Z', null);
    expect(wirksameArt(anlage)).toBe('anlage');
    expect(fassungenStand([anlage], false)).toEqual({ unterschrieben: null, erstellt: null, offenesPdf: null, anzahl: 0 });
    // Ein hochgeladener DOCX-Entwurf ohne Art bleibt Entwurf
    expect(wirksameArt(dok('e', `mietvertraege/${V}/Mietvertrag_2026-11-30_110000.docx`, '2026-11-30T10:00:00Z', null))).toBe('erstellt');
  });

  it('zählt Anlagen und ergänzende Dokumente nie als Fassung — auch nicht als Altbestand-Ersatz', () => {
    const anlage = dok('a', `mietvertraege/${V}/Anlage_2026-11-30_110000_abcd.pdf`, '2026-11-30T10:00:00Z', 'anlage');
    const ergaenzung = dok('n', `mietvertraege/${V}/Ergaenzung_2026-11-30_110000_abcd.pdf`, '2026-11-30T11:00:00Z', 'ergaenzend');
    expect(fassungenStand([anlage, ergaenzung], false)).toEqual({ unterschrieben: null, erstellt: null, offenesPdf: null, anzahl: 0 });
    const scan = dok('s', `${V}/1_x.pdf`, '2025-01-01T00:00:00Z');
    const stand = fassungenStand([anlage, scan, ergaenzung], false);
    expect(stand.unterschrieben?.id).toBe('s');
    expect(stand.anzahl).toBe(1);
  });

  it('nummeriert je Art nach Ablagezeit und kennt maßgebliche Fassung und offenen Entwurf', () => {
    const liste = [
      dok('u2', `mietvertraege/${V}/Mietvertrag_unterschrieben_b.pdf`, '2026-11-20T10:00:00Z', 'unterschrieben'),
      dok('e1', `mietvertraege/${V}/Mietvertrag_2026-11-25_110000.pdf`, '2026-11-25T10:00:00Z', 'entwurf'),
      dok('u1', `mietvertraege/${V}/Mietvertrag_unterschrieben_a.pdf`, '2026-11-01T10:00:00Z', 'unterschrieben'),
      dok('a1', `mietvertraege/${V}/Anlage_x.pdf`, '2026-11-26T10:00:00Z', 'anlage'),
      { ...dok('weg', `mietvertraege/${V}/Mietvertrag_unterschrieben_c.pdf`, '2026-11-28T10:00:00Z', 'unterschrieben'), geloescht: true },
    ];
    const ue = vertragsdokumenteUebersicht(liste, false);
    expect(ue.verlauf.unterschrieben.map((x) => [x.dokument.id, x.version])).toEqual([['u1', 1], ['u2', 2]]);
    expect(ue.verlauf.anlage.map((x) => x.version)).toEqual([1]);
    expect(ue.massgeblich_unterschrieben).toMatchObject({ art: 'unterschrieben', version: 2 });
    expect(ue.offener_entwurf).toMatchObject({ art: 'entwurf', version: 1 });
    // Steht der Merker, gilt nichts als unterschrieben
    expect(vertragsdokumenteUebersicht(liste, true).massgeblich_unterschrieben).toBeNull();
  });
});

describe('Titel und Kennung', () => {
  const k = { mieter: ['Probe'], adresse: 'Mühlenweg 5', lage: 'EG links' };
  const zeit = new Date(2026, 10, 30, 11, 0);

  it('benennt jede Art und setzt eine Bezeichnung hinter den Kopf', () => {
    expect(vertragsTitel(k, { art: 'entwurf', zeitpunkt: zeit })).toBe('Mietvertrag (Entwurf) – Probe – Mühlenweg 5, EG links – hochgeladen 30.11.2026 11.00 Uhr');
    expect(vertragsTitel(k, { art: 'anlage', zeitpunkt: zeit, bezeichnung: 'Hausordnung' })).toBe(
      'Anlage zum Mietvertrag – Hausordnung – Probe – Mühlenweg 5, EG links – hochgeladen 30.11.2026 11.00 Uhr',
    );
    expect(vertragsTitel(k, { art: 'ergaenzend', zeitpunkt: zeit, bezeichnung: 'Nachtrag: Stellplatz/Garage' })).toMatch(
      /^Ergänzung zum Mietvertrag – Nachtrag Stellplatz Garage – /,
    );
  });

  it('bildet die Kennung aus Parteien in Vertragsreihenfolge, Firma vor Nachname', () => {
    expect(vertragsKennungAus({
      einheit: { etage: null, bezeichnung: 'Laden' },
      immobilie: { strasse: 'Weg', hausnummer: '1' },
      parteien: [
        { position: 2, mieter: { nachname: 'Zweit', firmenname: null, ist_unternehmen: false } },
        { position: 1, mieter: { nachname: 'Inhaber', firmenname: 'Bäckerei GmbH', ist_unternehmen: true } },
        { position: 3, mieter: null },
      ],
    })).toEqual({ mieter: ['Bäckerei GmbH', 'Zweit'], adresse: 'Weg 1', lage: 'Laden' });
    expect(vertragsKennungAus({ einheit: null, immobilie: null, parteien: [] })).toEqual({ mieter: [], adresse: '', lage: '' });
  });
});

describe('Inhalts-Hash', () => {
  it('rechnet SHA-256 als Hex wie die Datenbank es erwartet', async () => {
    // Prüfwert aus FIPS 180-2 („abc“)
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(new ArrayBuffer(0))).toMatch(/^[0-9a-f]{64}$/);
    expect(kurzHash('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')).toBe('ba7816bf8f01');
    expect(kurzHash(null)).toBeNull();
  });
});

describe('Rechte für Claude', () => {
  it('wählt das Recht nach Ziel und Art', () => {
    expect(noetigesKiRecht({ ziel: 'vorlage' })).toBe('vorlagen_pflegen');
    expect(noetigesKiRecht({ dokumentart: 'unterschrieben' })).toBe('unterschriebene_vertraege_ablegen');
    for (const art of ['entwurf', 'anlage', 'ergaenzend']) expect(noetigesKiRecht({ dokumentart: art })).toBe('vertragsentwuerfe_ablegen');
    expect(noetigesKiRecht({})).toBe('dokumente_ablegen');
  });

  it('baut die Schalter je Admin, mit Namen oder gekürzter Kennung', () => {
    const matrix = rechteMatrix(
      ['b0000000-0000', 'a0000000-0000', 'a0000000-0000'],
      [{ user_id: 'a0000000-0000', recht: 'vorlagen_pflegen' }, { user_id: 'x', recht: 'dokumente_ablegen' }],
      new Map([['a0000000-0000', 'Zora']]),
    );
    expect(matrix.map((m) => m.name)).toEqual(['Konto b0000000', 'Zora']);
    expect(matrix[1].rechte).toEqual({
      dokumente_ablegen: false, vertragsentwuerfe_ablegen: false, unterschriebene_vertraege_ablegen: false, vorlagen_pflegen: true, schreiben_versenden: false,
      zahlungen_aufteilen: false,
    });
  });

  it('erteilt heutigen Admins einmalig und neuen Admins von selbst alle Rechte', () => {
    // Die ersten vier vergab die Migration vom 30.11.2026, das fünfte (schreiben_versenden) die vom 06.12.2026, das
    // sechste (zahlungen_aufteilen) die vom 17.12.2026
    const ersteVier = KI_RECHTE.filter((r) => r !== 'schreiben_versenden' && r !== 'zahlungen_aufteilen');
    const vergabe = MIGRATION.slice(MIGRATION.indexOf('insert into public.ki_rechte'));
    for (const recht of ersteVier) expect(vergabe.slice(0, 600)).toContain(`('${recht}')`);
    expect(vergabe.slice(0, 600)).toContain("where ur.role = 'admin'");
    // Ein zweiter Lauf vergibt entzogene Rechte nicht neu (Review 30.11.2026)
    expect(vergabe.slice(0, 600)).toContain('and not exists (select 1 from public.ki_rechte)');
    const trigger = MIGRATION.slice(MIGRATION.indexOf('function public.ki_rechte_fuer_neuen_admin'));
    for (const recht of ersteVier) expect(trigger.slice(0, 900)).toContain(`('${recht}')`);
    // Seit 06.12.2026: neuer Trigger mit allen fünf, bestehende Admins bekommen das neue Recht einmalig dazu
    const versand = readFileSync('supabase/migrations/20261206120000_ki_recht_schreiben_versenden.sql', 'utf-8');
    const neuerTrigger = versand.slice(versand.indexOf('function public.ki_rechte_fuer_neuen_admin'));
    for (const recht of KI_RECHTE.filter((r) => r !== 'zahlungen_aufteilen')) expect(neuerTrigger.slice(0, 900)).toContain(`('${recht}')`);
    // Seit 17.12.2026: Trigger mit allen sechs (Zahlung aufteilen)
    const aufteilen = readFileSync('supabase/migrations/20261217100000_zahlung_aufteilen.sql', 'utf-8');
    const juengsterTrigger = aufteilen.slice(aufteilen.indexOf('function public.ki_rechte_fuer_neuen_admin'));
    for (const recht of KI_RECHTE) expect(juengsterTrigger.slice(0, 1000)).toContain(`('${recht}')`);
    expect(aufteilen).toContain("where not exists (select 1 from public.ki_rechte x where x.recht = 'zahlungen_aufteilen')");
    expect(versand).toContain("'schreiben_versenden'))");
    expect(versand).toContain("where not exists (select 1 from public.ki_rechte x where x.recht = 'schreiben_versenden')");
    expect(MIGRATION).toContain('create trigger ki_rechte_fuer_neuen_admin after insert or update of role on public.user_roles');
    expect(ohneKiRechtMeldung('dokumente_ablegen')).toMatch(/System → Claude-Zugang/);
  });
});
