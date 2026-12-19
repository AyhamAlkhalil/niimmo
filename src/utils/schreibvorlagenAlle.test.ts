import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

import { KATALOGE, STARTVORLAGEN } from '../../supabase/functions/_shared/vorlagenKataloge.ts';
import { pruefeVorSpeichern, rendereVorlage, type Schreibvorlage } from '../../supabase/functions/_shared/schreibvorlage.ts';
import { ladeAktiveVorlageVon, mailNachVorlage, mailvorlageFuerVersand, type VorlagenLeser } from '../../supabase/functions/_shared/vorlageLaden.ts';
import { MAHNUNG_MAIL_KATALOG, MAHNUNG_MAIL_STARTVORLAGE, mahnungMail } from '../../supabase/functions/_shared/mahnungMail.ts';
import { bedingungenFuerVorschau } from '../../supabase/functions/mcp/werkzeuge/schreibvorlagen.ts';

// Seit 19.12.2026 (Kunde: „Mahnung, Kündigung etc. — soll auch alles von Claude manipuliert werden können“) steht der
// Wortlaut jedes Schreibens und jeder Mail in schreibvorlagen. Hier: Startfassungen, Pflichtangaben, Laden, Mails.

const ARTEN = Object.keys(STARTVORLAGEN) as Array<keyof typeof STARTVORLAGEN>;
const migration = readFileSync('supabase/migrations/20261219100000_schreibvorlagen_alle_schreiben.sql', 'utf8');

/** Nimmt jede Fundstelle aus der Vorlage heraus, die eine Pflichtangabe erfüllt */
function ohne(v: Schreibvorlage, treffer: (text: string) => boolean): Schreibvorlage {
  return { ...v, abschnitte: v.abschnitte.filter((a) => !treffer(JSON.stringify(a))) };
}

describe('Startfassungen aller Schreiben', () => {
  it.each(ARTEN)('%s ist gültig, auch in allen Probeläufen', (art) => {
    expect(STARTVORLAGEN[art].art).toBe(art);
    expect(pruefeVorSpeichern(STARTVORLAGEN[art], KATALOGE[art]).hinweise).toEqual([]);
  });

  it('stehen unverändert als Version 1 in der Migration, je Schlüssel einmal', () => {
    const zeilen = [...migration.matchAll(/select '([a-z_]+)', '([a-z_]+)', 'aktiv', \$vorlage\$([\s\S]*?)\$vorlage\$::jsonb/g)];
    expect(zeilen.map((z) => z[1]).sort()).toEqual(ARTEN.filter((a) => a !== 'betriebskostenabrechnung').sort());
    for (const [, schluessel, art, inhalt] of zeilen) {
      expect(art).toBe(schluessel);
      expect(JSON.parse(inhalt), schluessel).toEqual(STARTVORLAGEN[schluessel as keyof typeof STARTVORLAGEN]);
    }
  });

  it('die Datenbank kennt jede Art und hält ihre Schlüssel für eigene Vorlagen gesperrt', () => {
    const [artRegel, schluesselRegel] = [...migration.matchAll(/add constraint \w+ check \(([\s\S]*?)\n\);/g)].map((m) => m[1]);
    for (const art of ARTEN) {
      expect(artRegel).toContain(`'${art}'`);
      expect(schluesselRegel).toContain(`'${art}'`);
    }
    expect(artRegel).toContain("'eigen'");
    expect(schluesselRegel).toContain("'mietvertrag'");
  });
});

describe('Pflichtangaben lassen sich nicht wegkürzen', () => {
  it('ohne Kündigungstermin, Gründe oder Begründung der Erhöhung lässt sich keine Fassung speichern', () => {
    for (const [art, muster] of [
      ['kuendigung', /\{\{kuendigungsdatum\}\}/],
      ['mieterhoehung', /"block":"begruendung"/],
      ['kuendigungsbestaetigung', /\{\{vertragsende\}\}/],
      ['kuendigungsbestaetigung_mail', /\{\{vertragsende\}\}/],
    ] as const) {
      const gekuerzt = ohne(STARTVORLAGEN[art], (t) => muster.test(t));
      expect(gekuerzt.abschnitte.length, art).toBeLessThan(STARTVORLAGEN[art].abschnitte.length);
      expect(() => pruefeVorSpeichern(gekuerzt, KATALOGE[art]), art).toThrow(/Pflichtangabe/);
    }
  });

  it('die Erklärung selbst bleibt: fristlose Kündigung, Verlangen nach Zustimmung, Beträge (Review und QA 19.12.2026)', () => {
    const text = (art: keyof typeof STARTVORLAGEN, id: string, neu: (t: string) => string): Schreibvorlage => {
      const v = STARTVORLAGEN[art];
      const abschnitte = v.abschnitte.map((a) => (a.id !== id ? a : a.block ? { ...a, titel: neu(a.titel ?? '') } : { ...a, text: neu(a.text ?? '') }));
      expect(JSON.stringify(abschnitte), `${art}/${id}`).not.toBe(JSON.stringify(v.abschnitte));
      return { ...v, abschnitte };
    };
    const faelle: Array<[keyof typeof STARTVORLAGEN, Schreibvorlage, RegExp]> = [
      // Nur noch die Räumungsaufforderung: keine Kündigung mehr
      ['mahnung', text('mahnung', 'kuendigung', (t) => t.replace(/^Hiermit kündige.*?fristlos\. /, '')), /fristlosen Kündigung.*„kündige“ und „fristlos“/],
      ['mahnung', text('mahnung', 'kuendigungsgrund', () => 'Der Mietrückstand beläuft sich inzwischen auf {{rueckstand_umfang}}.'), /§ 569 Abs\. 4/],
      // Das Datum steht noch da, gekündigt wird nicht; „kündigen“ bei den Versorgungsverträgen zählt nicht
      ['kuendigung', text('kuendigung', 'erklaerung', () => 'das Mietverhältnis endet {{#mit_frist}}zum {{kuendigungsdatum}}{{/mit_frist}}{{#fristlos}}sofort{{/fristlos}}.'), /Erklärung der Kündigung/],
      ['kuendigung', text('kuendigung', 'erklaerung', (t) => t.replace('außerordentlich fristlos', 'sofort')), /Erklärung der fristlosen Kündigung/],
      ['kuendigungsbestaetigung', text('kuendigungsbestaetigung', 'ende', (t) => t.replace('frühestens zum {{fruehestes_ende}}', 'später')), /fruehestes_ende/],
      ['mieterhoehung', text('mieterhoehung', 'verlangen', () => 'ab dem {{wirksam_ab}} gilt eine neue Miete.'), /Verlangen nach Zustimmung/],
      ['mieterhoehung', ohne(STARTVORLAGEN.mieterhoehung, (t) => /begruendungsmittel\}/.test(t)), /Begründungsmittel/],
      ['betriebskostenabrechnung_mail', text('betriebskostenabrechnung_mail', 'ergebnis', (t) => t.replace('**Guthaben: {{guthaben}}**', 'Sie haben ein Guthaben.')), /Guthabens/],
      ['betriebskostenabrechnung_mail', text('betriebskostenabrechnung_mail', 'ergebnis', (t) => t.replace('Nachzahlungsbetrag: {{nachzahlung}}', 'Es ergibt sich eine Nachzahlung')), /Betrag der Nachzahlung/],
      // Im Betreff allein genügt der Betrag nicht
      ['mahnung_mail', { ...ohne(STARTVORLAGEN.mahnung_mail, (t) => /"betraege"|gesamtbetrag/.test(t)), betreff: 'Mahnung über {{gesamtbetrag}} bis {{zahlungsfrist}}' }, /Betrag, der zu zahlen ist/],
    ];
    for (const [art, v, grund] of faelle) expect(() => pruefeVorSpeichern(v, KATALOGE[art]), `${art} ${grund}`).toThrow(grund);
  });

  it('ein Umbruch in der Anschrift macht den Betreff nicht mehrzeilig', () => {
    const k = KATALOGE.mahnung.probeKontexte!()[0];
    const s = rendereVorlage(STARTVORLAGEN.mahnung, { ...k, werte: { ...k.werte, objekt_adresse: 'Weg 1\nHinterhaus' }, bedingungen: { ...k.bedingungen, objekt_adresse: true } }, KATALOGE.mahnung);
    expect(s.betreff).toMatch(/– Weg 1 Hinterhaus$/);
  });

  it('jede feste Art nennt ihre Pflichtangaben mit Bedingungen und Platzhaltern, die es gibt', () => {
    for (const art of ARTEN) {
      const k = KATALOGE[art];
      for (const p of k.pflicht ?? []) {
        expect((p.bloecke?.length ?? 0) + (p.platzhalter?.length ?? 0) + (p.woerter?.length ?? 0), `${art}: ${p.was}`).toBeGreaterThan(0);
        for (const b of p.bloecke ?? []) expect(k.bloecke, `${art}: ${p.was}`).toHaveProperty(b);
        for (const x of p.platzhalter ?? []) expect(k.platzhalter, `${art}: ${p.was}`).toHaveProperty(x);
      }
    }
  });

  it('jeder mögliche Fall eines Schreibens lässt sich nach der Startfassung setzen', () => {
    for (const art of ARTEN) {
      for (const kontext of KATALOGE[art].probeKontexte?.() ?? []) {
        expect(() => rendereVorlage(STARTVORLAGEN[art], kontext, KATALOGE[art]), art).not.toThrow();
      }
    }
  });
});

describe('Aktive Fassung laden', () => {
  afterEach(() => vi.restoreAllMocks());
  const db = (data: unknown, error: { message: string } | null = null): VorlagenLeser => {
    const abfrage = { eq: () => abfrage, maybeSingle: async () => ({ data, error }) };
    return { from: () => ({ select: () => abfrage }) };
  };
  const ZEILE = { version: 3, inhalt: MAHNUNG_MAIL_STARTVORLAGE };

  it('gibt Version und Inhalt; ohne aktive, mit fehlerhafter Fassung oder bei Lesefehler wirft sie', async () => {
    expect(await ladeAktiveVorlageVon(db(ZEILE), 'mahnung_mail', MAHNUNG_MAIL_KATALOG)).toEqual({ version: 3, vorlage: MAHNUNG_MAIL_STARTVORLAGE });
    await expect(ladeAktiveVorlageVon(db(null), 'mahnung_mail', MAHNUNG_MAIL_KATALOG)).rejects.toThrow(/keine Vorlage aktiv/);
    await expect(ladeAktiveVorlageVon(db(null, { message: 'weg' }), 'mahnung_mail', MAHNUNG_MAIL_KATALOG)).rejects.toThrow('weg');
    await expect(ladeAktiveVorlageVon(db({ version: 4, inhalt: { ...MAHNUNG_MAIL_STARTVORLAGE, abschnitte: [{ id: 'a', text: '{{gibtsnicht}}' }] } }), 'mahnung_mail', MAHNUNG_MAIL_KATALOG))
      .rejects.toThrow(/Version 4.*fehlerhaft/);
  });

  it('die Versand-Function bricht ab, wenn die freigegebene Version nicht mehr aktiv ist', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const laden = (zeile: unknown, erwartet: unknown) => mailvorlageFuerVersand(db(zeile), 'mahnung_mail', MAHNUNG_MAIL_KATALOG, erwartet);
    expect(await laden(ZEILE, 3)).toMatchObject({ version: 3 });
    // Die App schickt keine Version mit
    expect(await laden(ZEILE, undefined)).toMatchObject({ version: 3 });
    expect(await laden(ZEILE, 2)).toMatchObject({ status: 409 });
    expect(await laden(ZEILE, '3')).toMatchObject({ status: 409 });
    expect(await laden(null, 3)).toMatchObject({ status: 500, fehler: expect.stringContaining('nichts versendet') });
  });

  it('jede Versand-Function lädt die Vorlage, bevor sie sendet', () => {
    for (const fn of ['send-mahnung', 'send-kuendigungsbestaetigung', 'send-nebenkostenabrechnung']) {
      const quelle = readFileSync(`supabase/functions/${fn}/index.ts`, 'utf8');
      const laden = quelle.indexOf('await mailvorlageFuerVersand(');
      expect(laden, fn).toBeGreaterThan(0);
      expect(laden, fn).toBeLessThan(quelle.indexOf('.sendMail('));
      // Fehler der Vorlage als 422 mit Grund, nicht als allgemeiner Serverfehler
      expect(quelle, fn).toContain("if ('fehler' in mail) return");
    }
  });
});

describe('Mail nach der Vorlage', () => {
  const daten = {
    mahnstufe: 1, recipientName: 'Erika Muster', immobilieName: 'Haus A\r\nBcc: fremd@example.org', immobilieAdresse: 'Weg 1', rueckstandBetrag: 500,
    mahngebuehren: 0, verzugszinsen: 0, zusaetzlicheKosten: 0, gesamtbetrag: 500, zahlungsfristTage: 7,
  };

  it('druckt den geänderten Text in HTML und Klartext und setzt Auszeichnung der Vorlage nicht als HTML', () => {
    const geaendert: Schreibvorlage = {
      ...MAHNUNG_MAIL_STARTVORLAGE,
      abschnitte: [...MAHNUNG_MAIL_STARTVORLAGE.abschnitte, { id: 'neu', text: 'Rufen Sie uns <script>gern</script> an.' }],
    };
    const m = mahnungMail(daten, '2026-12-29', geaendert);
    expect(m.text).toContain('Rufen Sie uns <script>gern</script> an.');
    expect(m.html).toContain('&lt;script&gt;gern&lt;/script&gt;');
    expect(m.html).not.toContain('<script>');
  });

  it('ein fehlender Betrag bricht ab, statt 0,00 € zu nennen; die Function meldet den Grund (Review 19.12.2026)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ohneBetrag = { ...daten, gesamtbetrag: undefined as unknown as number };
    expect(() => mahnungMail(ohneBetrag, '2026-12-29', MAHNUNG_MAIL_STARTVORLAGE)).toThrow(/Gesamtbetrag/);
    expect(mailNachVorlage(() => mahnungMail(ohneBetrag, '2026-12-29', MAHNUNG_MAIL_STARTVORLAGE)))
      .toEqual({ status: 422, fehler: expect.stringMatching(/Gesamtbetrag.*nichts versendet/) });
    // Ein Programmfehler bleibt ein Programmfehler
    expect(() => mailNachVorlage(() => { throw new TypeError('kaputt'); })).toThrow(TypeError);
    // Zinsen und weitere Kosten dürfen fehlen
    const ohneNeben = { ...daten, verzugszinsen: undefined as unknown as number, zusaetzlicheKosten: undefined as unknown as number };
    expect(mahnungMail(ohneNeben, '2026-12-29', MAHNUNG_MAIL_STARTVORLAGE).text).toContain('500,00 €');
    vi.restoreAllMocks();
  });

  it('hält den Betreff einzeilig', () => {
    expect(mahnungMail(daten, '2026-12-29', MAHNUNG_MAIL_STARTVORLAGE).betreff).not.toMatch(/[\r\n]/);
  });
});

describe('Vorschau mit Bedingungen', () => {
  it('schaltet Folgen mit ein und aus, was sich ausschließt', () => {
    const b = bedingungenFuerVorschau(KATALOGE.mahnung, ['grund_a'], []);
    expect(b).toMatchObject({ grund_a: true, stufe_3: true, stufe_1: false, stufe_2: false, grund_b: false });
    expect(bedingungenFuerVorschau(KATALOGE.mahnung, ['grund_a'], ['stufe_3']).stufe_3).toBe(false);
    expect(bedingungenFuerVorschau(KATALOGE.mahnung, [], [])).toEqual({});
  });
});
