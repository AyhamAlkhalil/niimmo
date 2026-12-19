import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ZAHLUNGS_WERKZEUGE } from '../../supabase/functions/mcp/werkzeuge/zahlungen.ts';
import { offenePosten } from './rueckstandSeit';
import { berechneMietkontostand, istMonatsmiete, nurFaelligeForderungen } from './rueckstandsberechnung';
import { mahnungStandardtext, type MahnungPdfData } from './mahnungPdfGenerator';
import { MAHNUNG_KATALOG, MAHNUNG_STARTVORLAGE, mahnungKontext } from '../../supabase/functions/_shared/mahnungVorlage';
import { alsLesetext, rendereVorlage } from '../../supabase/functions/_shared/schreibvorlage';

// Seit 19.12.2026 kommt der Wortlaut aus der Schreibvorlage; geprüft wird die Startfassung
const VORGABEN = {
  anrede: '', mieterName: 'Erika Muster', mieterNachname: 'Muster', mieterAdresse: 'Musterweg 1', mieterPlzOrt: '31319 Sehnde',
  einheitBezeichnung: 'WE 1', immobilieAdresse: 'Musterweg 1, 31319 Sehnde', datum: '20.11.2026', verzugszinsenDetails: [],
  verzugszinsenGesamt: 0, mahnkostenProSchreiben: 0, anzahlMahnschreiben: 0, mahnkostenGesamt: 0, zahlungsfristDatum: '27.11.2026',
  zahlungsfristTage: 7, raeumungsfristDatum: '04.12.2026',
};
type Angaben = Omit<MahnungPdfData, 'unterzeichner' | keyof typeof VORGABEN> & Partial<typeof VORGABEN>;
const mahnungAbsaetze = (d: Angaben) => mahnungStandardtext({ ...VORGABEN, ...d }, MAHNUNG_STARTVORLAGE).split('\n');
const brief = (d: Angaben) => alsLesetext(rendereVorlage(MAHNUNG_STARTVORLAGE, mahnungKontext({ ...VORGABEN, ...d }), MAHNUNG_KATALOG));

/**
 * Abnahmeprüfung 30.11.2026 (1.4): Forderungen gab es nur als „Miete“ oder „BKA“. Eine Schadensersatz- oder
 * Reparaturforderung zählte damit als Mietrückstand — für Mahnung und fristlose Kündigung. Neu ist der Typ „Sonstige“.
 */
describe('Forderungstyp „Sonstige“', () => {
  const migration = readFileSync('supabase/migrations/20261130120000_forderung_sonstige_und_raeumungsfrist.sql', 'utf-8');

  it('ist in der Prüfregel erlaubt, und die Rücklastschriftgebühr entsteht als Sonstige', () => {
    expect(migration).toContain("check (typ = any (array['Miete'::text, 'BKA'::text, 'Sonstige'::text]))");
    expect(migration).toMatch(/insert into mietforderungen \(mietvertrag_id, sollmonat, sollbetrag, typ, [^)]*\)\s*values \(NEW\.mietvertrag_id, v_monat, v_gebuehr, 'Sonstige',/);
    expect(migration).toContain('add column if not exists raeumungsfrist_bis date');
    expect(migration).toContain('and new.raeumungsfrist_bis is null then');
  });

  it('wird im Dialog und im MCP-Werkzeug angeboten', () => {
    const dialog = readFileSync('src/components/dashboard/CreateForderungModal.tsx', 'utf-8');
    expect(dialog).toContain('{ wert: "Sonstige", text: "Sonstige"');
    const werkzeug = ZAHLUNGS_WERKZEUGE.find((w) => w.name === 'forderung_anlegen');
    expect(werkzeug?.eingabe.properties?.typ.enum).toEqual(['Miete', 'BKA', 'Sonstige']);
    expect(werkzeug?.beschreibung).not.toContain('Nachforderung (typ Miete)');
    expect(werkzeug?.beschreibung).toContain('typ Sonstige');
  });

  it('zählt zum Rückstand, nie als Monatsmiete, und steht im Schreiben als eigene Zeile', () => {
    const vertrag = { status: 'aktiv', start_datum: '2026-01-01', kaltmiete: 500, betriebskosten: 100 };
    const forderungen = [
      { sollmonat: '2026-11-01', sollbetrag: 600, faelligkeitsdatum: '2026-11-08', typ: 'Miete' },
      { sollmonat: '2026-11-01', sollbetrag: 250, faelligkeitsdatum: '2026-11-08', typ: 'Sonstige' },
    ];
    const stichtag = new Date(2026, 10, 20, 12);
    const konto = berechneMietkontostand(vertrag, forderungen, [], stichtag);
    expect(konto.rueckstand).toBe(850);
    expect(forderungen.filter(istMonatsmiete)).toHaveLength(1);
    expect(offenePosten(nurFaelligeForderungen(forderungen, stichtag), 850, [])).toEqual([
      { monat: '2026-11', betrag: 600, art: 'Miete' },
      { monat: '2026-11', betrag: 250, art: 'Sonstige Forderung' },
    ]);
    // Das Schreiben nennt die Summe „Rückstand“ und den Mietanteil eigens
    const absaetze = mahnungAbsaetze({ mahnstufe: 1, vertragStart: '01.01.2026', offeneForderungen: [], gesamtRueckstand: 850, anzahlMonatsmieten: 1, mietrueckstand: 600 });
    expect(absaetze.at(-1)).toBe('Der Rückstand beläuft sich auf insgesamt 850,00 €, davon 600,00 € Miete.');
    expect(brief({ mahnstufe: 1, vertragStart: '01.01.2026', offeneForderungen: [], gesamtRueckstand: 850, anzahlMonatsmieten: 1, mahnkostenGesamt: 11, mietrueckstand: 600 }))
      .toContain('Zu zahlen sind insgesamt 861,00 € (Rückstand 850,00 €, Mahnkosten 11,00 €).');
    // Ohne Angabe bleibt es beim bisherigen Wortlaut
    expect(mahnungAbsaetze({ mahnstufe: 1, vertragStart: '01.01.2026', offeneForderungen: [], gesamtRueckstand: 600, anzahlMonatsmieten: 1 }).at(-1))
      .toBe('Der Mietrückstand beläuft sich auf insgesamt 600,00 €.');
  });

  it('Stufe 3 begründet die Kündigung mit der Variante und nur mit der offenen Miete (§ 569 Abs. 4 BGB)', () => {
    const basis = { mahnstufe: 3, vertragStart: '01.01.2025', offeneForderungen: [], anzahlMonatsmieten: 2 };
    const a = mahnungAbsaetze({ ...basis, gesamtRueckstand: 1450, mietrueckstand: 1200, kuendigungsgrund: 'a' }).at(-1) as string;
    expect(a).toContain('Der Mietrückstand beläuft sich inzwischen auf 2 Monatsmieten in Höhe von insgesamt 1.200,00 €.');
    expect(a).toContain('Hinzu kommen weitere offene Forderungen von 250,00 €.');
    expect(a).toContain('für zwei aufeinanderfolgende Termine');
    expect(a).toContain('§ 543 Abs. 2 Satz 1 Nr. 3 Buchst. a');
    const b = mahnungAbsaetze({ ...basis, gesamtRueckstand: 1200, mietrueckstand: 1200, kuendigungsgrund: 'b' }).at(-1) as string;
    expect(b).toContain('über mehr als zwei Termine');
    expect(b).not.toContain('Hinzu kommen');
    // Mit Termin der Entstehung (§ 543 Abs. 2 Satz 2 BGB, Review 30.11.2026)
    const seit = mahnungAbsaetze({ ...basis, gesamtRueckstand: 750, mietrueckstand: 750, kuendigungsgrund: 'a', kuendigungsgrundAm: '08.11.2026' }).at(-1) as string;
    expect(seit).toContain('Am 08.11.2026 waren Sie für zwei aufeinanderfolgende Termine');
    expect(seit).toContain('dieser Rückstand ist bis heute nicht vollständig ausgeglichen.');
  });
});

describe('Räumungsfrist statt Vertragsende nach fristloser Kündigung (1.5)', () => {
  it('die Vertragsansicht weist auf eine abgelaufene Räumungsfrist ohne Rückgabe hin', () => {
    const ansicht = readFileSync('src/components/dashboard/mietvertrag-details/MietvertragTimelineView.tsx', 'utf-8');
    expect(ansicht).toContain('{raeumungsfristAbgelaufen(vertrag) && (');
    expect(ansicht).toContain('Nutzungsentschädigung');
  });
});
