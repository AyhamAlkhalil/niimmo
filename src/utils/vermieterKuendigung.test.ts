import { describe, expect, it } from 'vitest';
import {
  MIN_BEGRUENDUNG,
  vermieterFristSperre,
  vermieterKuendigungPruefen,
  vertragsendeDerKuendigung,
  vertragsfelderDerKuendigung,
  ZAHLUNGSVERZUG_NUR_MAHNUNG,
  type FristVertrag,
  type VermieterKuendigungEingabe,
} from '../../supabase/functions/_shared/vermieterKuendigung';
import { fruehestesVertragsende } from '../../supabase/functions/_shared/kuendigungsfristen';

// Kündigung durch den Vermieter (11.12.2026 aus TerminationDialog.tsx nach _shared gezogen; der MCP-Server prüft mit
// denselben Funktionen). Die Fristen selbst prüft kuendigungsfristen.test.ts.

const HEUTE = '2026-12-11';
const WOHNUNG: FristVertrag = { mietart: 'wohnraum', ueberlassenAm: '2020-01-01', verzichtBis: null };
const GARAGE: FristVertrag = { mietart: 'garage_stellplatz', ueberlassenAm: '2020-01-01', verzichtBis: null };
const GRUENDE = 'Die Tochter des Geschäftsführers zieht im Frühjahr mit ihrer Familie in die Wohnung ein.';

const eingabe = (teil: Partial<VermieterKuendigungEingabe> = {}): VermieterKuendigungEingabe => ({
  typ: 'ordentlich',
  grund: 'Eigenbedarf',
  begruendung: GRUENDE,
  kuendigungsdatum: '',
  auszugsdatum: '',
  zugang: '2026-12-14',
  abweichendeFrist: false,
  ...teil,
});

const fruehestes = (v: FristVertrag, zugang = '2026-12-14') =>
  fruehestesVertragsende({ mietart: v.mietart, kuendigender: 'vermieter', zugang, art: 'ordentlich', ueberlassenAm: v.ueberlassenAm, verzichtBis: v.verzichtBis }).fruehestesEnde;

describe('vermieterKuendigungPruefen', () => {
  it('lässt eine ordentliche Kündigung zum frühesten Ende mit ausgeführten Gründen zu', () => {
    const ende = fruehestes(WOHNUNG);
    const p = vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: ende }), WOHNUNG, HEUTE);
    expect(p.sperre).toBeNull();
    expect(p.frist?.fruehestesEnde).toBe(ende);
    // Überlassung seit sechs Jahren: Frist mit Verlängerung (§ 573c Abs. 1 S. 2 BGB)
    expect(p.frist?.verlaengerungMonate).toBe(3);
  });

  it('sperrt ein Ende vor Ablauf der Frist und nennt das früheste', () => {
    const p = vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: '2027-01-31' }), WOHNUNG, HEUTE);
    expect(p.sperre).toMatch(/frühestens den/);
  });

  it('verlangt bei Wohnraum ausgeführte Gründe (§ 573 Abs. 3 BGB)', () => {
    const ende = fruehestes(WOHNUNG);
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: ende, begruendung: 'Eigenbedarf' }), WOHNUNG, HEUTE).sperre)
      .toMatch(/Gründe im Schreiben/);
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: ende, begruendung: 'x'.repeat(MIN_BEGRUENDUNG) }), WOHNUNG, HEUTE).sperre).toBeNull();
    // Garage ohne Grund: die ordentliche Kündigung braucht keinen
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: fruehestes(GARAGE), begruendung: '' }), GARAGE, HEUTE).sperre).toBeNull();
  });

  it('schickt fristlos wegen Zahlungsverzug zur Mahnung', () => {
    const p = vermieterKuendigungPruefen(eingabe({ typ: 'ausserordentlich_fristlos', grund: 'Zahlungsverzug', kuendigungsdatum: HEUTE }), WOHNUNG, HEUTE);
    expect(p.sperre).toBe(ZAHLUNGSVERZUG_NUR_MAHNUNG);
  });

  it('prüft Datum, Räumungsfrist und Zugang', () => {
    expect(vermieterKuendigungPruefen(eingabe(), WOHNUNG, HEUTE).sperre).toBe('Bitte Kündigungsdatum angeben.');
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: '31.03.2027' }), WOHNUNG, HEUTE).sperre).toMatch(/kein gültiges Datum/);
    expect(vermieterKuendigungPruefen(eingabe({ typ: 'ausserordentlich_fristlos', grund: 'Vertragsverletzung', kuendigungsdatum: HEUTE, auszugsdatum: '2026-12-01' }), WOHNUNG, HEUTE).sperre)
      .toMatch(/Räumungsfrist endet vor dem Kündigungsdatum/);
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: '2027-09-30', zugang: '2026-12-01' }), WOHNUNG, HEUTE).sperre)
      .toMatch(/vor dem heutigen Tag/);
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: '2027-09-30' }), null, HEUTE).sperre).toMatch(/nicht geladen/);
  });

  it('lässt bei Garage und Gewerbe eine ausdrücklich bestätigte abweichende Frist zu, beim Wohnraum nie', () => {
    const zuFrueh = '2026-12-31';
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: zuFrueh }), GARAGE, HEUTE).sperre).not.toBeNull();
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: zuFrueh, abweichendeFrist: true }), GARAGE, HEUTE).sperre).toBeNull();
    expect(vermieterKuendigungPruefen(eingabe({ kuendigungsdatum: zuFrueh, abweichendeFrist: true }), WOHNUNG, HEUTE).sperre).not.toBeNull();
  });

  it('vermieterFristSperre ist die Sperre des Dialogs ohne Datum, Räumung und Zahlungsverzug', () => {
    // Der Dialog zeigt diese drei an ihren Feldern; manuellSperre darf sie nicht doppelt melden
    expect(vermieterFristSperre(eingabe(), WOHNUNG, HEUTE).sperre).toBeNull();
    expect(vermieterFristSperre(eingabe({ typ: 'ausserordentlich_fristlos', grund: 'Zahlungsverzug' }), WOHNUNG, HEUTE).sperre).toBeNull();
  });
});

describe('Vertragsfelder der Kündigung', () => {
  it('fristlos: Status und Räumungsfrist, das Vertragsende folgt mit der Rückgabe (§ 546a BGB)', () => {
    const jetzt = new Date('2026-12-11T09:00:00Z');
    const ende = vertragsendeDerKuendigung('ausserordentlich_fristlos', '2026-12-11', '2026-12-31');
    expect(ende).toBe('2026-12-31');
    expect(vertragsfelderDerKuendigung('ausserordentlich_fristlos', ende, jetzt)).toEqual({
      status: 'gekuendigt', raeumungsfrist_bis: '2026-12-31', aktualisiert_am: jetzt.toISOString(),
    });
  });

  it('mit Frist: ende_datum und kuendigungsdatum zum Kündigungstag', () => {
    const jetzt = new Date('2026-12-11T09:00:00Z');
    expect(vertragsfelderDerKuendigung('ausserordentlich_mit_frist', '2027-03-31', jetzt)).toEqual({
      status: 'gekuendigt', kuendigungsdatum: '2027-03-31', ende_datum: '2027-03-31', aktualisiert_am: jetzt.toISOString(),
    });
  });
});
