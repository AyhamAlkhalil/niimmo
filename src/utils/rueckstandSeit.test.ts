import { describe, expect, it } from 'vitest';
import {
  kuendigungsrechtEntstanden,
  kuendigungsrueckstandErreicht,
  kuendigungsSperrgrund,
  kuendigungsVariante,
  mietanteilAmStichtag,
  mietrueckstand,
  monatText,
  offeneMietenJeMonat,
  offenePosten,
  pruefeKuendigungsrueckstand,
  rueckstandInMonatsmieten,
  rueckstandSeit,
} from './rueckstandSeit';
import { berechneMietkontostand, istMonatsmiete, nurFaelligeForderungen } from './rueckstandsberechnung';

const miete = (monat: string, betrag = 500, typ = 'Miete') => ({
  sollmonat: `${monat}-01`, sollbetrag: betrag, faelligkeitsdatum: `${monat}-08`, typ,
});
const zahlung = (tag: string, betrag = 500, kategorie = 'Miete') => ({ buchungsdatum: tag, betrag, kategorie });
const vierMonate = [miete('2026-07'), miete('2026-08'), miete('2026-09'), miete('2026-10')];

describe('rueckstandSeit — seit wann das Konto nicht ausgeglichen ist', () => {
  it('nennt den ausgelassenen Monat, auch wenn seitdem jeden Monat gezahlt wurde (Review)', () => {
    const z = [zahlung('2026-08-03'), zahlung('2026-09-03'), zahlung('2026-10-03')];
    expect(rueckstandSeit(vierMonate, z, 500)).toBe('2026-07');
  });

  it('beginnt neu, sobald das Konto einmal ausgeglichen war', () => {
    const z = [zahlung('2026-07-03'), zahlung('2026-08-03')];
    expect(rueckstandSeit(vierMonate, z, 1000)).toBe('2026-09');
    // Zahlt immer erst am 15.: zwischendurch im Rückstand, danach wieder ausgeglichen; offen ist nur Oktober
    const spaet = [zahlung('2026-07-15'), zahlung('2026-08-15'), zahlung('2026-09-15')];
    expect(rueckstandSeit(vierMonate, spaet, 500)).toBe('2026-10');
  });

  it('rechnet eine Nachzahlung auf den ältesten offenen Monat und folgt dem zugeordneten Monat', () => {
    // Juli ausgelassen, im September doppelt gezahlt: Juli ist nachgezahlt, offen bleibt nur Oktober
    const nachgezahlt = [zahlung('2026-08-03'), zahlung('2026-09-03', 1000)];
    expect(rueckstandSeit(vierMonate, nachgezahlt, 500)).toBe('2026-10');
    // Am 29.09. gezahlt, von der DB dem Oktober zugeordnet: September ist offen, nicht Oktober
    const vorgezogen = [zahlung('2026-07-03'), zahlung('2026-08-03'), { ...zahlung('2026-09-29'), zugeordneter_monat: '2026-10' }];
    expect(rueckstandSeit(vierMonate, vorgezogen, 500)).toBe('2026-09');
  });

  it('lässt Cent-Reste und Kautionen außen vor', () => {
    const z = [zahlung('2026-07-03', 499.5), zahlung('2026-08-03'), zahlung('2026-09-03'), zahlung('2026-07-01', 1500, 'Kaution')];
    expect(rueckstandSeit(vierMonate, z, 500.5)).toBe('2026-10');
  });

  it('nennt ohne Rückstand nichts und fällt sonst auf den ältesten offenen Monat zurück', () => {
    expect(rueckstandSeit(vierMonate, [], 0)).toBeNull();
    expect(rueckstandSeit(vierMonate, [], -50)).toBeNull();
    expect(rueckstandSeit([], [], 100)).toBeNull();
    // Kontoführung sieht einen Rückstand, die Tagesrechnung nicht (z. B. BKA-Zahlung ohne BKA-Forderung)
    const z = [zahlung('2026-07-03'), zahlung('2026-08-03'), zahlung('2026-09-03'), zahlung('2026-10-03', 500, 'Betriebskostenabrechnung')];
    expect(rueckstandSeit(vierMonate, z, 500)).toBe('2026-10');
  });

  it('nennt bei einer BKA-Nachzahlung den Monat, in dem sie fällig wurde', () => {
    const bka = { sollmonat: '2026-08-01', sollbetrag: 300, faelligkeitsdatum: '2026-09-20', typ: 'BKA' };
    const z = [zahlung('2026-07-03'), zahlung('2026-08-03'), zahlung('2026-09-03'), zahlung('2026-10-03')];
    expect(rueckstandSeit([...vierMonate, bka], z, 300)).toBe('2026-09');
  });
});

describe('mietrueckstand', () => {
  it('zählt nur Monatsmieten, keine BKA-Nachzahlung und keine Gebühr', () => {
    const bka = { sollmonat: '2026-09-01', sollbetrag: 600, faelligkeitsdatum: '2026-10-10', typ: 'BKA' };
    expect(mietrueckstand([...vierMonate, bka], 600)).toBe(0);
    expect(mietrueckstand([...vierMonate, bka], 1100)).toBe(500);
    const gebuehr = { sollmonat: '2026-10-01', sollbetrag: 7.5, faelligkeitsdatum: '2026-10-20', typ: 'Miete', ruecklastschrift_am: '2026-10-20' };
    expect(mietrueckstand([...vierMonate, gebuehr], 507.5)).toBe(500);
  });
});

describe('rueckstandInMonatsmieten', () => {
  it('rundet ab: 1,95 sind noch keine zwei Monatsmieten (Review)', () => {
    expect(rueckstandInMonatsmieten(975, 500)).toBe(1.9);
    expect(rueckstandInMonatsmieten(1050, 500)).toBe(2.1);
    expect(rueckstandInMonatsmieten(1150, 500)).toBe(2.3);
    expect(rueckstandInMonatsmieten(500, 500)).toBe(1);
  });

  it('nennt unter 0,1 und ohne Miete nichts', () => {
    expect(rueckstandInMonatsmieten(10, 500)).toBeNull();
    expect(rueckstandInMonatsmieten(100, 0)).toBeNull();
    expect(rueckstandInMonatsmieten(0, 500)).toBeNull();
  });
});

describe('monatText', () => {
  it('schreibt den Monat aus', () => {
    expect(monatText('2026-09')).toBe('September 2026');
    expect(monatText('2027-01')).toBe('Januar 2027');
    expect(monatText('2026-03')).toBe('März 2026');
  });
});

describe('Stufe 3: Mietanteil und Schwelle (30.10.2026, gleich in Dialog und send-mahnung)', () => {
  const vertrag = { status: 'aktiv', start_datum: '2026-01-01', kaltmiete: 500, betriebskosten: 100 };
  const miete = (monat: string) => ({ sollmonat: `${monat}-01`, sollbetrag: 600, faelligkeitsdatum: `${monat}-08`, typ: 'Miete' });
  const forderungen = [
    miete('2026-08'), miete('2026-09'), miete('2026-10'),
    { sollmonat: '2026-09-01', sollbetrag: 450, faelligkeitsdatum: '2026-09-20', typ: 'BKA' },
  ];
  const stichtag = new Date(2026, 9, 30, 12);

  it('mietanteilAmStichtag ist genau, was die Vertragsansicht dem Dialog gibt', () => {
    const zahlungen = [
      { betrag: 600, buchungsdatum: '2026-08-05', kategorie: 'Miete', zugeordneter_monat: '2026-08' },
      { betrag: 200, buchungsdatum: '2026-10-05', kategorie: 'Miete', zugeordneter_monat: '2026-10' },
    ];
    const rueckstand = Math.max(0, berechneMietkontostand(vertrag, forderungen, zahlungen, stichtag).rueckstand);
    const posten = offenePosten(nurFaelligeForderungen(forderungen, stichtag), rueckstand);
    const imDialog = posten.filter((p) => p.art === 'Miete').reduce((s, p) => s + p.betrag, 0);
    // 2.250 € fällig, 800 € gezahlt: 1.450 € offen, davon 450 € BKA-Nachzahlung
    expect(rueckstand).toBe(1450);
    expect(mietanteilAmStichtag(vertrag, forderungen, zahlungen, stichtag)).toBe(1000);
    expect(mietanteilAmStichtag(vertrag, forderungen, zahlungen, stichtag)).toBe(Math.round(imDialog * 100) / 100);
  });

  it('kündigt erst, wenn zwei aufeinanderfolgende Monate zusammen eine Monatsmiete übersteigen (Buchst. a)', () => {
    const zwei = (a: number, b: number) => [{ monat: '2026-09', betrag: a }, { monat: '2026-10', betrag: b }];
    expect(kuendigungsrueckstandErreicht(zwei(300, 300), 600)).toBe(false);
    // Auf Cent gerundet: Gleitkommareste machen keine Kündigung
    expect(kuendigungsrueckstandErreicht(zwei(300, 300.004), 600)).toBe(false);
    expect(kuendigungsrueckstandErreicht(zwei(300, 300.01), 600)).toBe(true);
    expect(kuendigungsVariante(zwei(400, 600), 600)).toBe('a');
    // Ein einzelner Monat trägt nie, auch nicht mit mehr als einer Monatsmiete
    expect(kuendigungsVariante([{ monat: '2026-10', betrag: 1300 }], 600)).toBeNull();
  });

  it('BKA-Nachzahlung und Gebühren heben den Mietanteil nicht über die Schwelle', () => {
    const zahlungen = [
      { betrag: 600, buchungsdatum: '2026-08-05', kategorie: 'Miete', zugeordneter_monat: '2026-08' },
      { betrag: 600, buchungsdatum: '2026-09-05', kategorie: 'Miete', zugeordneter_monat: '2026-09' },
    ];
    // Offen: Oktobermiete 600 € und BKA 450 € — 1.050 € Rückstand, aber nur eine Monatsmiete
    const anteil = mietanteilAmStichtag(vertrag, forderungen, zahlungen, stichtag);
    expect(anteil).toBe(600);
    const pruefung = pruefeKuendigungsrueckstand(vertrag, forderungen, zahlungen, stichtag);
    expect(pruefung.offeneMieten).toEqual([{ monat: '2026-10', betrag: 600 }]);
    expect(pruefung.erreicht).toBe(false);
  });

  it('bei gleicher Fälligkeit bleibt die Gebühr offen, nicht die Monatsmiete — unabhängig von der Reihenfolge', () => {
    const okt = miete('2026-10');
    const gebuehr = { sollmonat: '2026-10-01', sollbetrag: 7.5, faelligkeitsdatum: '2026-10-08', typ: 'Miete', ruecklastschrift_am: '2026-10-06' };
    for (const reihe of [[okt, gebuehr], [gebuehr, okt]]) {
      expect(offenePosten(reihe, 7.5)).toEqual([{ monat: '2026-10', betrag: 7.5, art: 'Rücklastschriftgebühr' }]);
    }
  });
});

/**
 * Abnahmeprüfung 30.11.2026 (1.3, 1.4): Die offenen Posten folgen der Monatszuordnung wie rueckstandSeit, und
 * die fristlose Kündigung verlangt Variante a oder b des § 543 Abs. 2 Satz 1 Nr. 3 BGB. Dialog und send-mahnung
 * rufen dafür beide pruefeKuendigungsrueckstand auf.
 */
describe('Stufe 3 nach § 543 Abs. 2 Satz 1 Nr. 3 BGB und offene Posten nach Monatszuordnung (30.11.2026)', () => {
  const vertrag = { status: 'aktiv', start_datum: '2026-01-01', kaltmiete: 700, betriebskosten: 100 };
  const miete = (monat: string, betrag = 800, typ = 'Miete') =>
    ({ sollmonat: `${monat}-01`, sollbetrag: betrag, faelligkeitsdatum: `${monat}-08`, typ });
  const zahlung = (monat: string, betrag = 800, kategorie = 'Miete', tag = '05') =>
    ({ betrag, buchungsdatum: `${monat}-${tag}`, kategorie, zugeordneter_monat: monat });
  const stichtag = new Date(2026, 10, 30, 12);

  it('Fall aus der Prüfung: Juli offen, Oktober zur Hälfte, November bezahlt — keine Kündigung, November nicht offen', () => {
    const forderungen = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m) => miete(m));
    const zahlungen = [zahlung('2026-08'), zahlung('2026-09'), zahlung('2026-10', 400), zahlung('2026-11')];
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, zahlungen, stichtag);
    expect(p.rueckstand).toBe(1200);
    expect(p.posten).toEqual([
      { monat: '2026-07', betrag: 800, art: 'Miete' },
      { monat: '2026-10', betrag: 400, art: 'Miete' },
    ]);
    // Juli und Oktober folgen nicht aufeinander, 1.200 € erreichen zwei Monatsmieten (1.600 €) nicht
    expect(p.variante).toBeNull();
    expect(p.erreicht).toBe(false);
    expect(kuendigungsSperrgrund(p)).toMatch(/^Keine fristlose Kündigung möglich: Offen sind 1\.200,00 € Miete\./);
    // Die alte Zuordnung (jüngste Forderungen offen) nannte den bezahlten November
    const alt = offenePosten(nurFaelligeForderungen(forderungen, stichtag), 1200);
    expect(alt.map((x) => x.monat)).toEqual(['2026-10', '2026-11']);
  });

  it('Buchst. a: zwei aufeinanderfolgende Monate mit zusammen mehr als einer Monatsmiete', () => {
    const forderungen = ['2026-09', '2026-10', '2026-11'].map((m) => miete(m));
    const zahlungen = [zahlung('2026-09', 300), zahlung('2026-10', 300), zahlung('2026-11')];
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, zahlungen, stichtag);
    expect(p.offeneMieten).toEqual([{ monat: '2026-09', betrag: 500 }, { monat: '2026-10', betrag: 500 }]);
    expect(p.variante).toBe('a');
    expect(kuendigungsSperrgrund(p)).toBeNull();
  });

  it('Buchst. b: zwei Monatsmieten über mehr als zwei Termine, auch mit bezahlten Monaten dazwischen', () => {
    const forderungen = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
      .map((m) => miete(m));
    const bezahlt = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) => zahlung(m));
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, bezahlt, stichtag);
    expect(p.offeneMieten).toEqual([{ monat: '2026-03', betrag: 800 }, { monat: '2026-11', betrag: 800 }]);
    expect(p.variante).toBe('b');
    // Ein Cent weniger als zwei Monatsmieten trägt nicht
    expect(kuendigungsVariante([{ monat: '2026-03', betrag: 800 }, { monat: '2026-11', betrag: 799.99 }], 800)).toBeNull();
    // Nur zwei Termine: nicht b; aufeinanderfolgend ist es a
    expect(kuendigungsVariante([{ monat: '2026-10', betrag: 800 }, { monat: '2026-11', betrag: 800 }], 800)).toBe('a');
  });

  it('eine sonstige Forderung zählt zum Rückstand, aber nicht als Miete (Fall Dezember 2025 aus der Prüfung)', () => {
    const v = { status: 'aktiv', start_datum: '2025-01-01', kaltmiete: 450, betriebskosten: 100 };
    const forderungen = [
      miete('2025-12', 550),
      { sollmonat: '2025-12-01', sollbetrag: 698.26, faelligkeitsdatum: '2025-12-08', typ: 'Sonstige' },
      miete('2026-01', 550),
    ];
    const zahlungen = [zahlung('2025-12', 550), zahlung('2026-01', 550)];
    const p = pruefeKuendigungsrueckstand(v, forderungen, zahlungen, new Date(2026, 1, 10, 12));
    expect(p.rueckstand).toBe(698.26);
    expect(p.posten).toEqual([{ monat: '2025-12', betrag: 698.26, art: 'Sonstige Forderung' }]);
    expect(p.mietrueckstand).toBe(0);
    expect(p.erreicht).toBe(false);
    expect(istMonatsmiete({ sollbetrag: 698.26, typ: 'Sonstige' })).toBe(false);
    expect(istMonatsmiete({ sollbetrag: 550, typ: 'Miete' })).toBe(true);
    expect(istMonatsmiete({ sollbetrag: 550 })).toBe(true);
  });

  it('BKA-Zahlungen decken nur BKA-Nachzahlungen; eine BKA-Zahlung ohne Forderung tilgt keine Miete', () => {
    const forderungen = [miete('2026-09'), miete('2026-10'), { sollmonat: '2026-10-01', sollbetrag: 300, faelligkeitsdatum: '2026-10-20', typ: 'BKA' }];
    const mitBka = [zahlung('2026-09'), zahlung('2026-10', 300, 'Betriebskostenabrechnung', '25')];
    expect(offenePosten(nurFaelligeForderungen(forderungen, stichtag), 800, mitBka)).toEqual([{ monat: '2026-10', betrag: 800, art: 'Miete' }]);
    // Ohne BKA-Forderung: Das Mietkonto rechnet die Zahlung nicht an, die Posten ebenso nicht
    const ohneBka = forderungen.slice(0, 2);
    const p = pruefeKuendigungsrueckstand(vertrag, ohneBka, [zahlung('2026-10', 300, 'Betriebskostenabrechnung', '25')], stichtag);
    expect(p.rueckstand).toBe(1600);
    expect(p.offeneMieten).toEqual([{ monat: '2026-09', betrag: 800 }, { monat: '2026-10', betrag: 800 }]);
    expect(p.variante).toBe('a');
  });

  it('gleicht an einen kleineren Betrag im Schreiben an (älteste zuerst getilgt) und nennt einen Rest ohne Monat', () => {
    const forderungen = ['2026-09', '2026-10', '2026-11'].map((m) => miete(m));
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, [], stichtag, 1000);
    expect(p.posten).toEqual([{ monat: '2026-10', betrag: 200, art: 'Miete' }, { monat: '2026-11', betrag: 800, art: 'Miete' }]);
    expect(p.variante).toBe('a');
    // Das Recht entstand am 08.10. (September und Oktober offen) und besteht, solange Miete offen ist (§ 543 Abs. 2 S. 2)
    expect(pruefeKuendigungsrueckstand(vertrag, forderungen, [], stichtag, 800)).toMatchObject({ variante: 'a', entstandenAm: '2026-10-08' });
    expect(pruefeKuendigungsrueckstand(vertrag, forderungen, [], stichtag, 0).erreicht).toBe(false);
    // Ein ungültiger Betrag im Schreiben ist keine Obergrenze
    expect(pruefeKuendigungsrueckstand(vertrag, forderungen, [], stichtag, Number.NaN).rueckstand).toBe(2400);
    // Mehr Rückstand als Forderungen (z. B. Rücklastschrift ohne Monat mit Forderung): Rest ohne Monat
    const posten = offenePosten(nurFaelligeForderungen([miete('2026-11')], stichtag), 900, []);
    expect(posten).toEqual([{ monat: '2026-11', betrag: 800, art: 'Miete' }, { monat: '', betrag: 100, art: 'Sonstige Forderung' }]);
  });

  it('eine Rücklastschrift öffnet die bezahlte Miete wieder; eine Minderung zählt wie eine Zahlung im Monat', () => {
    const forderungen = [miete('2026-10'), miete('2026-11'), { sollmonat: '2026-11-01', sollbetrag: -200, faelligkeitsdatum: '2026-11-08', typ: 'Miete' }];
    const zahlungen = [zahlung('2026-10'), zahlung('2026-10', -800, 'Rücklastschrift', '12'), zahlung('2026-11', 600)];
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, zahlungen, stichtag);
    expect(p.offeneMieten).toEqual([{ monat: '2026-10', betrag: 800 }]);
    expect(offeneMietenJeMonat([{ monat: '', betrag: 5, art: 'Miete' }])).toEqual([]);
  });

  it('ohne Monatsmiete keine Kündigung', () => {
    expect(kuendigungsVariante([{ monat: '2026-10', betrag: 10 }, { monat: '2026-11', betrag: 10 }], 0)).toBeNull();
    const p = pruefeKuendigungsrueckstand({ status: 'aktiv', start_datum: '2026-01-01', kaltmiete: 0, betriebskosten: 0 }, [], [], stichtag);
    expect(kuendigungsSperrgrund(p)).toBe('Keine fristlose Kündigung möglich: Am Vertrag ist keine Monatsmiete hinterlegt.');
  });

  it('mietrueckstand mit Zahlungen nach der Monatszuordnung, ohne wie bisher', () => {
    const forderungen = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m) => miete(m));
    const zahlungen = [zahlung('2026-08'), zahlung('2026-09'), zahlung('2026-10', 400), zahlung('2026-11')];
    const faellige = nurFaelligeForderungen(forderungen, stichtag);
    expect(mietrueckstand(faellige, 1200, zahlungen)).toBe(1200);
    expect(mietrueckstand(faellige, 1200)).toBe(1200);
    expect(offenePosten(faellige, 1200, zahlungen).map((x) => x.monat)).toEqual(['2026-07', '2026-10']);
  });
});

/**
 * Review 30.11.2026: § 543 Abs. 2 Satz 2 BGB — ein entstandenes Kündigungsrecht entfällt nur bei vollständiger
 * Befriedigung. Eine Teilzahlung unter die Schwelle sperrt nicht; geprüft wird je Fälligkeitstermin seit dem letzten
 * vollständigen Ausgleich. Ein im Schreiben gesenkter Betrag gilt zuerst bei Nebenforderungen als erlassen.
 */
describe('Kündigungsrecht seit dem Termin, an dem es entstand (30.11.2026)', () => {
  const vertrag = { status: 'aktiv', start_datum: '2025-01-01', kaltmiete: 600, betriebskosten: 200 };
  const miete = (monat: string) => ({ sollmonat: `${monat}-01`, sollbetrag: 800, faelligkeitsdatum: `${monat}-08`, typ: 'Miete' });
  const zahlung = (tag: string, betrag = 800, zugeordneter_monat = tag.slice(0, 7), kategorie = 'Miete') =>
    ({ betrag, buchungsdatum: tag, kategorie, zugeordneter_monat });
  const forderungen = ['2026-09', '2026-10', '2026-11'].map(miete);

  it('Teilzahlung nach dem 08.11. lässt das Recht bestehen; das Schreiben nennt den Termin', () => {
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, [zahlung('2026-09-02'), zahlung('2026-11-20', 850)], new Date(2026, 10, 25, 12));
    expect(p).toMatchObject({ erreicht: true, variante: 'a', entstandenAm: '2026-11-08', mietrueckstand: 750 });
    expect(kuendigungsVariante(p.offeneMieten, p.monatsmiete)).toBeNull(); // heute allein unter der Schwelle
    expect(kuendigungsSperrgrund(p)).toBeNull();
  });

  it('vollständige Zahlung beseitigt es', () => {
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, [zahlung('2026-09-02'), zahlung('2026-11-20', 1600)], new Date(2026, 10, 25, 12));
    expect(p).toMatchObject({ erreicht: false, variante: null, entstandenAm: null, mietrueckstand: 0 });
    expect(kuendigungsSperrgrund(p)).toBe('Keine fristlose Kündigung möglich: Es ist keine Miete offen.');
  });

  it('Zahlung ab dem 28. (dem Folgemonat zugeordnet): voll beseitigt, teilweise nicht', () => {
    const stichtag = new Date(2026, 10, 29, 12);
    const voll = pruefeKuendigungsrueckstand(vertrag, forderungen, [zahlung('2026-09-02'), zahlung('2026-11-28', 1600, '2026-12')], stichtag);
    expect(voll.erreicht).toBe(false);
    const teil = pruefeKuendigungsrueckstand(vertrag, forderungen, [zahlung('2026-09-02'), zahlung('2026-11-28', 800, '2026-12')], stichtag);
    expect(teil).toMatchObject({ erreicht: true, variante: 'a', entstandenAm: '2026-11-08', mietrueckstand: 800 });
  });

  it('ein früherer vollständiger Ausgleich beendet ein älteres Recht; danach beginnt die Prüfung neu', () => {
    const lang = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map(miete);
    // Juni+Juli offen (Recht am 08.07.), am 20.07. alles bezahlt, danach nur der November offen
    const zahlungen = [zahlung('2026-07-20', 1600), zahlung('2026-08-03'), zahlung('2026-09-03'), zahlung('2026-10-03')];
    const p = pruefeKuendigungsrueckstand(vertrag, lang, zahlungen, new Date(2026, 10, 20, 12));
    expect(kuendigungsrechtEntstanden(vertrag, lang, zahlungen, '2026-07-10', 800)).toEqual({ am: '2026-07-08', variante: 'a' });
    expect(p).toMatchObject({ erreicht: false, entstandenAm: null, mietrueckstand: 800 });
  });

  it('eine geplatzte Lastschrift ist kein Ausgleich', () => {
    const zahlungen = [zahlung('2026-09-02'), zahlung('2026-11-20', 1600), zahlung('2026-11-24', -1600, '2026-11', 'Rücklastschrift')];
    const p = pruefeKuendigungsrueckstand(vertrag, forderungen, zahlungen, new Date(2026, 10, 25, 12));
    expect(p).toMatchObject({ erreicht: true, entstandenAm: '2026-11-08' });
  });

  it('ein gesenkter Betrag im Schreiben erlässt zuerst Gebühren und Sonstiges, dann Miete', () => {
    const gebuehr = (monat: string) => ({ sollmonat: `${monat}-01`, sollbetrag: 7.5, faelligkeitsdatum: `${monat}-10`, typ: 'Sonstige', ruecklastschrift_am: `${monat}-10` });
    const f = [miete('2026-10'), gebuehr('2026-10'), miete('2026-11'), gebuehr('2026-11')];
    const z = [zahlung('2026-10-03', 400), zahlung('2026-11-03', 399)];
    const p = pruefeKuendigungsrueckstand(vertrag, f, z, new Date(2026, 10, 20, 12), 801);
    expect(p.posten).toEqual([{ monat: '2026-10', betrag: 400, art: 'Miete' }, { monat: '2026-11', betrag: 401, art: 'Miete' }]);
    expect(p.rueckstand).toBe(801);
  });
});
