import { describe, expect, it } from 'vitest';
import { berechneVorauszahlungen } from './nebenkostenBerechnung';
import {
  einheitlicheVorauszahlung,
  festgestellteJeVertrag,
  istPlausibleFruehereKaltmiete,
  monateMitSpaetererErhoehung,
  spaetesteKaltmieteErhoehung,
  monatText,
  monatsmietenJeVertrag,
  pruefeVorauszahlungsMonate,
  ungeklaerteMonate,
  vorauszahlungImMonat,
} from './nebenkostenVorauszahlungPruefung';

// Abnahmeprüfung 30.11.2026, Befund 2.3: Vorauszahlung gegen das Mietkonto prüfen
const VON = new Date(2025, 0, 1);
const BIS = new Date(2025, 11, 31);
const monate = (betrag: number, ausnahmen: Record<string, number> = {}) =>
  new Map(Array.from({ length: 12 }, (_, i) => {
    const m = `2025-${String(i + 1).padStart(2, '0')}`;
    return [m, ausnahmen[m] ?? betrag] as const;
  }));

describe('monatsmietenJeVertrag', () => {
  it('summiert nur Monatsmieten, ohne Rücklastschriftgebühr und BKA', () => {
    const je = monatsmietenJeVertrag([
      { mietvertrag_id: 'v1', sollmonat: '2025-03-01', sollbetrag: '600', typ: 'Miete', ruecklastschrift_am: null },
      { mietvertrag_id: 'v1', sollmonat: '2025-03-01', sollbetrag: 50, typ: null, ruecklastschrift_am: null },
      { mietvertrag_id: 'v1', sollmonat: '2025-03-01', sollbetrag: 4.5, typ: 'Miete', ruecklastschrift_am: '2025-03-10' },
      { mietvertrag_id: 'v1', sollmonat: '2025-12-01', sollbetrag: 120, typ: 'BKA', ruecklastschrift_am: null },
    ]);
    expect(je.get('v1')?.get('2025-03')).toBe(650);
    expect(je.get('v1')?.has('2025-12')).toBe(false);
  });
});

describe('pruefeVorauszahlungsMonate', () => {
  it('lässt passende Monate durch', () => {
    const m = pruefeVorauszahlungsMonate({ von: VON, bis: BIS, kaltmiete: 500, betriebskosten: 150, mietkonto: monate(650) });
    expect(m).toHaveLength(12);
    expect(ungeklaerteMonate(m)).toHaveLength(0);
  });

  it('meldet Monate, in denen das Mietkonto eine andere Miete verlangt hat (live 24 von 92 Verträgen)', () => {
    // Bis Juni verlangte das Mietkonto 620 € — die Vorauszahlung war 120 €, heute 150 €
    const ausnahmen = Object.fromEntries(['01', '02', '03', '04', '05', '06'].map((m) => [`2025-${m}`, 620]));
    const m = pruefeVorauszahlungsMonate({ von: VON, bis: BIS, kaltmiete: 500, betriebskosten: 150, mietkonto: monate(650, ausnahmen) });
    const offen = ungeklaerteMonate(m);
    expect(offen.map((x) => x.monat)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06']);
    expect(offen[0]).toMatchObject({ status: 'abweichung', mietkonto: 620, vorauszahlung: 150, vertraglich: 150 });
    expect(offen[0]).not.toHaveProperty('vorschlag');
  });

  it('meldet volle Monate ohne Monatsmiete, nicht aber angebrochene', () => {
    const konto = monate(650);
    konto.delete('2025-02');
    konto.delete('2025-12');
    const m = pruefeVorauszahlungsMonate({ von: VON, bis: new Date(2025, 11, 15), kaltmiete: 500, betriebskosten: 150, mietkonto: konto });
    expect(ungeklaerteMonate(m).map((x) => [x.monat, x.status])).toEqual([['2025-02', 'fehlt']]);
    expect(m[11]).toMatchObject({ monat: '2025-12', voll: false, status: 'anteilig' });
  });

  it('gibt einen Monat frei, sobald die Vorauszahlung festgestellt ist — und rechnet mit ihr', () => {
    const festgestellt = festgestellteJeVertrag(
      ['01', '02', '03', '04', '05', '06'].map((m) => ({ mietvertrag_id: 'v1', monat: `2025-${m}-01`, betrag: '120.00' }))
    ).get('v1');
    const ausnahmen = Object.fromEntries(['01', '02', '03', '04', '05', '06'].map((m) => [`2025-${m}`, 620]));
    const m = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 500, betriebskosten: 150, festgestellt, mietkonto: monate(650, ausnahmen),
    });
    expect(ungeklaerteMonate(m)).toHaveLength(0);
    expect(m[0]).toMatchObject({ status: 'festgestellt', vorauszahlung: 120 });
    const r = berechneVorauszahlungen((monat) => vorauszahlungImMonat(150, [], festgestellt, monat), VON, BIS);
    expect(r.betrag).toBe(6 * 120 + 6 * 150);
  });

  it('gilt einen Monat ab einer erfassten Änderung im Verlauf als gedeckt', () => {
    const verlauf = [{ gueltig_ab: '2025-07-01', betriebskosten_alt: 120, betriebskosten_neu: 150, created_at: '2025-06-20T10:00:00Z' }];
    const ausnahmen = Object.fromEntries([
      ...['01', '02', '03', '04', '05', '06'].map((m) => [`2025-${m}`, 620]),
      ...['07', '08'].map((m) => [`2025-${m}`, 600]),
    ]);
    const m = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 500, betriebskosten: 150, verlauf, mietkonto: monate(650, ausnahmen),
    });
    // Januar bis Juni: Verlauf kennt 120 € (alter Betrag), Mietkonto 620 € — passt
    expect(m[0]).toMatchObject({ status: 'passt', vorauszahlung: 120 });
    // Juli/August: ab der Änderung gedeckt, auch wenn das Mietkonto (Minderung) abweicht
    expect(m[6].status).toBe('verlauf');
    expect(ungeklaerteMonate(m)).toHaveLength(0);
  });

  it('schreibt Monate deutsch', () => {
    expect(monatText('2025-03')).toBe('03/2025');
  });
});

// Review 30.11.2026: Live kamen die Abweichungen 2025 fast immer von Kaltmieterhöhungen 2026 (Belege review-b/q1.out)
describe('Monate vor einer späteren Kaltmieterhöhung', () => {
  it('sperren nicht, wenn das Mietkonto zur früheren Kaltmiete + Vorauszahlung passt (Indexfaktor 1,0679)', () => {
    // Kaltmiete heute 800,93 €, Vorauszahlung 200 €, 2025 verlangte das Mietkonto 950 € — Erhöhung am 23.09.2026
    const m = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 800.93, betriebskosten: 200, mietkonto: monate(950), kaltmieteErhoehtAm: '2026-09-23',
    });
    expect(ungeklaerteMonate(m)).toHaveLength(0);
    expect(monateMitSpaetererErhoehung(m)).toHaveLength(12);
    expect(m[0]).toMatchObject({ status: 'kaltmiete_erhoeht', fruehereKaltmiete: 750, vorauszahlung: 200 });
    // Angerechnet wird die Vorauszahlung laut Vertrag, nicht Mietkonto − heutige Kaltmiete (149,07 €)
    expect(berechneVorauszahlungen((monat) => m.find((x) => x.monat === monat)!.vorauszahlung, VON, BIS).betrag).toBe(2400);
  });

  it('nimmt die Vorauszahlung aus dem Verlauf und eine bekannte alte Kaltmiete', () => {
    const verlauf = [{ gueltig_ab: '2026-11-01', betriebskosten_alt: 284, betriebskosten_neu: 309, created_at: '2026-10-30T10:00:00Z' }];
    const m = pruefeVorauszahlungsMonate({
      von: new Date(2025, 9, 1), bis: BIS, kaltmiete: 469.8, betriebskosten: 309, verlauf,
      mietkonto: new Map([['2025-10', 700.5], ['2025-11', 700.5], ['2025-12', 700.5]]),
      kaltmieteErhoehtAm: spaetesteKaltmieteErhoehung('2026-11-01', ['2026-11-01']),
      fruehereKaltmieten: [469.3],
    });
    expect(m.map((x) => x.status)).toEqual(['kaltmiete_erhoeht', 'kaltmiete_erhoeht', 'kaltmiete_erhoeht']);
    expect(m[0]).toMatchObject({ vertraglich: 284, fruehereKaltmiete: 416.5 });
  });

  it('bleiben Klärungsfall ohne spätere Erhöhung, bei großem Sprung, fehlender Miete oder Sonderforderung', () => {
    const ohneErhoehung = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 480, betriebskosten: 70, mietkonto: monate(550, { '2025-01': 470 }),
    });
    expect(ungeklaerteMonate(ohneErhoehung).map((x) => x.monat)).toEqual(['2025-01']);

    // 498,20 € → 630 €: Kaltmiete 368,20 → 500 wäre +36 %, nicht plausibel
    const sprung = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 500, betriebskosten: 130, mietkonto: monate(498.2), kaltmieteErhoehtAm: '2026-04-27',
    });
    expect(ungeklaerteMonate(sprung)).toHaveLength(12);

    // Dezember 2025: 550 € Miete + als „Miete“ gebuchte Sonderforderung = 1.248,26 €
    const sonder = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 480, betriebskosten: 70, mietkonto: monate(550, { '2025-12': 1248.26 }),
      kaltmieteErhoehtAm: '2026-06-01',
    });
    expect(ungeklaerteMonate(sonder).map((x) => x.monat)).toEqual(['2025-12']);

    const konto = monate(950);
    konto.delete('2025-05');
    const fehlt = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 800.93, betriebskosten: 200, mietkonto: konto, kaltmieteErhoehtAm: '2026-09-23',
    });
    expect(ungeklaerteMonate(fehlt).map((x) => [x.monat, x.status])).toEqual([['2025-05', 'fehlt']]);
  });

  it('gilt nur für Monate vor dem Monat der Erhöhung', () => {
    const m = pruefeVorauszahlungsMonate({
      von: VON, bis: BIS, kaltmiete: 800.93, betriebskosten: 200, mietkonto: monate(950), kaltmieteErhoehtAm: '2025-07-15',
    });
    expect(monateMitSpaetererErhoehung(m).map((x) => x.monat)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06']);
    expect(ungeklaerteMonate(m)).toHaveLength(6);
  });

  it('prüft die frühere Kaltmiete', () => {
    expect(istPlausibleFruehereKaltmiete(255, 306)).toBe(true); // genau 20 %
    expect(istPlausibleFruehereKaltmiete(750, 800.93)).toBe(true);
    expect(istPlausibleFruehereKaltmiete(368.2, 500)).toBe(false);
    expect(istPlausibleFruehereKaltmiete(900, 800)).toBe(false);
    expect(istPlausibleFruehereKaltmiete(0, 800)).toBe(false);
    expect(istPlausibleFruehereKaltmiete(300, 500, [300])).toBe(true);
    expect(spaetesteKaltmieteErhoehung(null, [])).toBeNull();
    expect(spaetesteKaltmieteErhoehung('2026-05-12', ['2026-11-01'])).toBe('2026-11-01');
  });

  it('nennt die einheitliche vertragliche Vorauszahlung', () => {
    const m = pruefeVorauszahlungsMonate({ von: VON, bis: BIS, kaltmiete: 500, betriebskosten: 150, mietkonto: monate(650) });
    expect(einheitlicheVorauszahlung(m)).toBe(150);
    expect(einheitlicheVorauszahlung([])).toBeNull();
  });
});
