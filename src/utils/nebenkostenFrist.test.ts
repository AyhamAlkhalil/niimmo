import { describe, expect, it } from 'vitest';
import {
  ausschlussText,
  eintragbareNachzahlung,
  forderbareNachzahlung,
  istLetzterFristtag,
  mitteilungsstand,
  planeBkaForderungen,
  uebersprungZeile,
  type BkaKandidat,
  type Mitteilungsstand,
} from './nebenkostenFrist';

// Abnahmeprüfung 30.11.2026, Befund 2.1: Ausschluss nach § 556 Abs. 3 S. 3 BGB am Zeitpunkt der Mitteilung
const VOR_FRISTENDE = new Date('2026-12-31T23:30:00+01:00');
const NACH_FRISTENDE = new Date('2027-01-04T10:00:00+01:00');

const ANZEIGE = { perMailAm: null, pdfErstelltAm: null, perPostAm: null };
const rechtzeitig = (saldo: number): Mitteilungsstand => ({
  erstmalsAm: new Date('2026-12-15T10:00:00+01:00'),
  fristgerecht: true,
  fristgerechterSaldo: saldo,
  ...ANZEIGE,
});
const nie: Mitteilungsstand = { erstmalsAm: null, fristgerecht: false, fristgerechterSaldo: null, ...ANZEIGE };

describe('mitteilungsstand', () => {
  it('nimmt die Spalten des Triggers, wenn es sie gibt', () => {
    const stand = mitteilungsstand(2025, {
      versandt_am: '2027-01-04T09:00:00Z', // erneuter Versand nach Fristende überschreibt versandt_am
      erstmals_mitgeteilt_am: '2026-12-15T09:00:00Z',
      fristgerechter_saldo: '120.50',
    });
    expect(stand.fristgerecht).toBe(true);
    expect(stand.fristgerechterSaldo).toBe(120.5);
    expect(stand.erstmalsAm?.toISOString()).toBe('2026-12-15T09:00:00.000Z');
  });

  it('wertet eine Mitteilung nach Fristende nicht als rechtzeitig', () => {
    const stand = mitteilungsstand(2025, { erstmals_mitgeteilt_am: '2027-01-02T09:00:00Z', fristgerechter_saldo: null });
    expect(stand.fristgerecht).toBe(false);
  });

  it('zählt vor der Migration nur den E-Mail-Versand, nie ein bloß erstelltes PDF (Review 30.11.2026)', () => {
    const nurPdf = mitteilungsstand(2025, { pdf_erstellt_am: '2026-12-10T09:00:00Z', saldo: 80 });
    expect(nurPdf.erstmalsAm).toBeNull();
    expect(nurPdf.fristgerecht).toBe(false);
    expect(nurPdf.pdfErstelltAm?.toISOString()).toBe('2026-12-10T09:00:00.000Z');
    const mail = mitteilungsstand(2025, { versandt_am: '2026-12-31T22:00:00Z', saldo: 80 }); // 23:00 Uhr am 31.12.
    expect(mail.fristgerecht).toBe(true);
    expect(mail.fristgerechterSaldo).toBe(80);
    expect(mitteilungsstand(2025, { versandt_am: '2026-12-31T23:00:01Z', saldo: 80 }).fristgerecht).toBe(false);
    expect(mitteilungsstand(2025, null)).toEqual(nie);
  });

  it('zeigt den bestätigten Zugang per Post', () => {
    const stand = mitteilungsstand(2025, {
      pdf_erstellt_am: '2026-12-10T09:00:00Z',
      post_zugestellt_am: '2026-12-12',
      erstmals_mitgeteilt_am: '2026-12-11T23:00:00Z',
      fristgerechter_saldo: 80,
    });
    expect(stand.perPostAm).toBe('2026-12-12');
    expect(stand.fristgerecht).toBe(true);
  });
});

describe('forderbareNachzahlung', () => {
  it('fordert vor Fristende immer den ganzen Saldo', () => {
    expect(forderbareNachzahlung(2025, 300, nie, VOR_FRISTENDE)).toEqual({ betrag: 300, grund: null });
  });

  it('fordert nach Fristende, wenn am 15.12. rechtzeitig versandt wurde — Klick am 04.01. (Befund 2.1)', () => {
    expect(forderbareNachzahlung(2025, 300, rechtzeitig(300), NACH_FRISTENDE)).toEqual({ betrag: 300, grund: null });
  });

  it('schließt die Nachforderung ohne rechtzeitige Mitteilung aus', () => {
    expect(forderbareNachzahlung(2025, 300, nie, NACH_FRISTENDE)).toEqual({ betrag: 0, grund: 'frist_abgelaufen' });
  });

  it('begrenzt eine spätere Erhöhung auf den rechtzeitig mitgeteilten Saldo', () => {
    expect(forderbareNachzahlung(2025, 450, rechtzeitig(300), NACH_FRISTENDE)).toEqual({
      betrag: 300,
      grund: 'begrenzt_auf_mitteilung',
    });
    // Rechtzeitig war es ein Guthaben: nach Fristende keine Nachzahlung
    expect(forderbareNachzahlung(2025, 50, rechtzeitig(-20), NACH_FRISTENDE)).toEqual({
      betrag: 0,
      grund: 'begrenzt_auf_mitteilung',
    });
  });

  it('lässt eine Korrektur zugunsten des Mieters zu', () => {
    expect(forderbareNachzahlung(2025, 250, rechtzeitig(300), NACH_FRISTENDE)).toEqual({ betrag: 250, grund: null });
  });

  it('betrifft kein Guthaben', () => {
    expect(forderbareNachzahlung(2025, -80, nie, NACH_FRISTENDE)).toEqual({ betrag: 0, grund: null });
  });

  it('nennt den Grund', () => {
    expect(ausschlussText(2025, { betrag: 0, grund: 'frist_abgelaufen' })).toContain('31.12.2026');
    expect(ausschlussText(2025, { betrag: 300, grund: 'begrenzt_auf_mitteilung' })).toContain('300,00 €');
    expect(ausschlussText(2025, { betrag: 300, grund: null })).toBeNull();
  });
});

describe('eintragbareNachzahlung (Review 30.11.2026)', () => {
  it('trägt ohne Mitteilung nichts ein — auch vor Fristende', () => {
    expect(eintragbareNachzahlung(2025, 300, nie, VOR_FRISTENDE)).toEqual({ betrag: 0, grund: 'noch_nicht_mitgeteilt' });
    expect(eintragbareNachzahlung(2025, 300, nie, NACH_FRISTENDE)).toEqual({ betrag: 0, grund: 'frist_abgelaufen' });
  });

  it('trägt höchstens den mitgeteilten Saldo ein, auch vor Fristende', () => {
    expect(eintragbareNachzahlung(2025, 450, rechtzeitig(300), VOR_FRISTENDE)).toEqual({
      betrag: 300,
      grund: 'begrenzt_auf_mitteilung',
    });
    expect(eintragbareNachzahlung(2025, 300, rechtzeitig(300), VOR_FRISTENDE)).toEqual({ betrag: 300, grund: null });
    expect(ausschlussText(2025, { betrag: 0, grund: 'noch_nicht_mitgeteilt' })).toContain('noch nicht mitgeteilt');
  });

  it('erkennt den letzten Tag der Frist in deutscher Zeit', () => {
    expect(istLetzterFristtag(2025, new Date('2026-12-31T00:30:00+01:00'))).toBe(true);
    expect(istLetzterFristtag(2025, new Date('2026-12-30T23:30:00+01:00'))).toBe(false);
    expect(istLetzterFristtag(2025, new Date('2027-01-01T00:00:01+01:00'))).toBe(false);
  });
});

describe('planeBkaForderungen', () => {
  const kandidat = (id: string, saldo: number, mitteilung: Mitteilungsstand, ungeklaert = false): BkaKandidat => ({
    id,
    mietvertragId: `mv-${id}`,
    name: `Mieter ${id}`,
    saldo,
    mitteilung,
    vorauszahlungUngeklaert: ungeklaert,
  });

  it('trägt nach Fristende rechtzeitig mitgeteilte Nachzahlungen ein und nennt die übersprungenen mit Grund', () => {
    const plan = planeBkaForderungen(
      [
        kandidat('a', 300, rechtzeitig(300)),
        kandidat('b', 200, nie),
        kandidat('c', -50, nie),
        kandidat('d', 450, rechtzeitig(300)),
        kandidat('e', 100, rechtzeitig(100)),
        kandidat('f', 80, rechtzeitig(80), true),
        kandidat('g', 0.005, nie),
      ],
      2025,
      new Set(['mv-e']),
      NACH_FRISTENDE
    );
    expect(plan.eintragen.map((e) => [e.kandidat.id, e.betrag, e.begrenzt])).toEqual([
      ['a', 300, false],
      ['c', -50, false],
      ['d', 300, true],
    ]);
    expect(plan.uebersprungen.map((u) => [u.kandidat.id, u.grund])).toEqual([
      ['b', 'frist_abgelaufen'],
      ['e', 'schon_eingetragen'],
      ['f', 'vorauszahlung_ungeklaert'],
    ]);
    expect(uebersprungZeile(plan.uebersprungen[0], 2025)).toBe(
      'Mieter b: Nachzahlung 200,00 € (Frist am 31.12.2026 abgelaufen, nicht rechtzeitig mitgeteilt)'
    );
  });

  it('trägt vor Fristende nur Mitgeteiltes ein, Guthaben immer', () => {
    const plan = planeBkaForderungen(
      [kandidat('a', 200, rechtzeitig(200)), kandidat('b', 200, nie), kandidat('c', -40, nie)],
      2025,
      new Set(),
      VOR_FRISTENDE
    );
    expect(plan.eintragen.map((e) => e.kandidat.id)).toEqual(['a', 'c']);
    expect(plan.uebersprungen.map((u) => [u.kandidat.id, u.grund])).toEqual([['b', 'noch_nicht_mitgeteilt']]);
    expect(uebersprungZeile(plan.uebersprungen[0], 2025)).toContain('noch nicht mitgeteilt');
  });
});
