/**
 * QA-Gegenprobe zum Bankabgleich (nur erfundene Daten): Idempotenz, keine Verschmelzung verschiedener
 * Buchungen, kein stilles Verschwinden, Einmalvergabe, Teilzahlungen.
 */
import { describe, expect, it } from 'vitest';
import {
  gleicheAb,
  importSchluessel,
  type AbgleichBuchung,
  type BestandsBuchung,
} from '../../supabase/functions/_shared/bankabgleich.ts';
import { kontoauszugLesen } from './kontoauszugCsv';
import { planeUebernahme, type UebernahmeZeile } from './bankimportUebernahme';

const KOPF = 'Buchungstag;Wertstellung;Betrag;IBAN;Verwendungszweck;Empfaenger;IBAN Auftragskonto';
const KONTO = 'DE00000000000000000001';
const IBAN_A = 'DE00000000000000000011';
const IBAN_B = 'DE00000000000000000022';

const csv = (...zeilen: string[]) => [KOPF, ...zeilen].join('\n');

type Zeile = UebernahmeZeile & { betrag: number };

function lesen(text: string): Zeile[] {
  const { zahlungen } = kontoauszugLesen(text);
  return zahlungen.map((z, i) => ({ ...z, zeile: i }));
}

let zaehlerId = 0;
/** Geplante Einfügungen als Bestandszeilen (wie die Datenbank sie später liefert). */
function alsBestand(plan: Awaited<ReturnType<typeof planeUebernahme<Zeile>>>): BestandsBuchung[] {
  return plan.einfuegen.map(({ zeile }) => ({
    id: `b-${++zaehlerId}`,
    buchungsdatum: zeile.buchungsdatum,
    wertstellungsdatum: zeile.wertstellungsdatum,
    betrag: zeile.betrag,
    iban: zeile.iban,
    verwendungszweck: zeile.verwendungszweck,
    empfaengername: zeile.empfaengername,
    auftragskonto: zeile.auftragskonto,
  }));
}

const b = (id: string, o: Partial<BestandsBuchung> = {}): BestandsBuchung => ({
  id,
  buchungsdatum: '2026-03-02',
  betrag: 500,
  iban: IBAN_A,
  verwendungszweck: 'Miete Maerz Wohnung Nord',
  empfaengername: 'Muster Person',
  ...o,
});
const z = (o: Partial<AbgleichBuchung> = {}): AbgleichBuchung => ({
  buchungsdatum: '2026-03-02',
  betrag: 500,
  iban: IBAN_A,
  verwendungszweck: 'Miete Maerz Wohnung Nord',
  empfaengername: 'Muster Person',
  ...o,
});

describe('1. Idempotenz', () => {
  const datei = csv(
    `02.03.2026;02.03.2026;500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`,
    `03.03.2026;03.03.2026;-12,50;${IBAN_B};Kontofuehrung Maerz;Bank Beispiel;${KONTO}`,
    `04.03.2026;04.03.2026;750,00;${IBAN_B};Kaution Haus Sued;Beispiel Kunde;${KONTO}`
  );

  it('zweiter Lauf derselben CSV legt nichts mehr an', async () => {
    const zeilen = lesen(datei);
    expect(zeilen).toHaveLength(3);
    const erster = await planeUebernahme(zeilen, zeilen, [], new Set());
    expect(erster.einfuegen).toHaveLength(3);
    const bestand = alsBestand(erster);
    const zweiter = await planeUebernahme(lesen(datei), lesen(datei), bestand, new Set());
    expect(zweiter.einfuegen).toHaveLength(0);
    expect(zweiter.schonVorhanden).toHaveLength(3);
    // jede Bestandsbuchung genau einmal
    expect(new Set(zweiter.schonVorhanden.map((s) => s.bestandId)).size).toBe(3);
  });

  it('drei gleiche Zeilen, eine schon im Bestand: erst 2 Einfügungen, dann 0; Schlüssel stabil', async () => {
    const zeile = `05.03.2026;05.03.2026;100,00;${IBAN_A};Sammelumbuchung Test;Muster Person;${KONTO}`;
    const text = csv(zeile, zeile, zeile);
    const zeilen = lesen(text);
    expect(zeilen).toHaveLength(3);
    const vorhanden: BestandsBuchung = {
      id: 'alt-1',
      buchungsdatum: '2026-03-05',
      betrag: 100,
      iban: IBAN_A,
      verwendungszweck: 'Sammelumbuchung Test',
      empfaengername: 'Muster Person',
      auftragskonto: KONTO,
    };
    const voll = await planeUebernahme(zeilen, zeilen, [], new Set());
    const teil = await planeUebernahme(zeilen, zeilen, [vorhanden], new Set());
    expect(teil.einfuegen).toHaveLength(2);
    expect(teil.schonVorhanden).toHaveLength(1);
    // Die Schlüssel der zwei neuen Zeilen sind Teil der Schlüssel eines Volllaufs (kein Verschieben der Nummern)
    const vollSchluessel = voll.einfuegen.map((e) => e.schluessel);
    expect(new Set(vollSchluessel).size).toBe(3);
    for (const e of teil.einfuegen) expect(vollSchluessel).toContain(e.schluessel);
    // Wiederholung liefert dieselben Schlüssel
    const teil2 = await planeUebernahme(lesen(text), lesen(text), [vorhanden], new Set());
    expect(teil2.einfuegen.map((e) => e.schluessel)).toEqual(teil.einfuegen.map((e) => e.schluessel));

    // Zweiter Lauf nach dem Einfügen: nichts mehr
    const bestand = [vorhanden, ...alsBestand(teil)];
    const danach = await planeUebernahme(zeilen, zeilen, bestand, new Set());
    expect(danach.einfuegen).toHaveLength(0);
    expect(danach.schonVorhanden).toHaveLength(3);
    expect(new Set(danach.schonVorhanden.map((s) => s.bestandId)).size).toBe(3);
  });

  it('Teilmenge der Datei (nur Zeile 3 speichern) trägt dieselbe Nummer wie im Volllauf', async () => {
    const zeile = `05.03.2026;05.03.2026;100,00;${IBAN_A};Sammelumbuchung Test;Muster Person;${KONTO}`;
    const zeilen = lesen(csv(zeile, zeile, zeile));
    const voll = await planeUebernahme(zeilen, zeilen, [], new Set());
    const nurLetzte = await planeUebernahme(zeilen, [zeilen[2]], [], new Set());
    expect(nurLetzte.einfuegen[0].schluessel).toBe(voll.einfuegen[2].schluessel);
  });
});

describe('2. Verschiedene Buchungen werden nie verschmolzen', () => {
  const nichtZugeordnet = (r: ReturnType<typeof gleicheAb>) =>
    r.zeilen.every((e) => (e.status === 'neu' || e.status === 'unsicher') && e.bestandId === null);

  it('gleicher Tag und Betrag, andere Rechnungsnummer', () => {
    const r = gleicheAb(
      [z({ verwendungszweck: 'Rechnung RE-1065 Handwerker Dachrinne Nord' })],
      [b('x', { verwendungszweck: 'Rechnung RE-1069 Handwerker Dachrinne Nord' })]
    );
    expect(nichtZugeordnet(r)).toBe(true);
  });

  it('gleiche IBAN und Text, 6 Tage Abstand: neu, nicht einmal unsicher', () => {
    const r = gleicheAb([z({ buchungsdatum: '2026-03-08' })], [b('x')]);
    expect(r.zeilen[0].status).toBe('neu');
  });

  it('5 Tage Abstand ist höchstens unsicher, nie vorhanden', () => {
    const r = gleicheAb([z({ buchungsdatum: '2026-03-07' })], [b('x')]);
    expect(r.zeilen[0].status).toBe('unsicher');
    expect(r.zeilen[0].bestandId).toBeNull();
  });

  it('gleiche Buchung mit umgekehrtem Vorzeichen', () => {
    const r = gleicheAb([z({ betrag: -500 })], [b('x')]);
    expect(r.zeilen[0].status).toBe('neu');
    const r2 = gleicheAb([z()], [b('x', { betrag: -500 })]);
    expect(r2.zeilen[0].status).toBe('neu');
  });

  it('Betrag um 1 Cent verschieden, auch als Text im Bestand', () => {
    expect(gleicheAb([z({ betrag: 500.01 })], [b('x')]).zeilen[0].status).toBe('neu');
    expect(gleicheAb([z({ betrag: 499.99 })], [b('x', { betrag: '500.00' })]).zeilen[0].status).toBe('neu');
    expect(gleicheAb([z({ betrag: 0.1 + 0.2 })], [b('x', { betrag: '0.30' })]).zeilen[0].status).toBe('vorhanden');
  });

  it('Auftragskonto verschieden: nie dieselbe Buchung', () => {
    const r = gleicheAb([z({ auftragskonto: KONTO })], [b('x', { auftragskonto: 'DE00000000000000000099' })]);
    expect(r.zeilen[0].status).toBe('neu');
  });

  it('planeUebernahme: nahe, aber verschiedene Buchungen werden alle angelegt', async () => {
    const zeilen = lesen(
      csv(
        `02.03.2026;;500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`,
        `02.03.2026;;500,01;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`,
        `02.03.2026;;-500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`,
        `08.03.2026;;500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`
      )
    );
    const plan = await planeUebernahme(zeilen, zeilen, [b('x', { auftragskonto: KONTO })], new Set());
    // Zeile 0 ist die Bestandsbuchung, die drei anderen sind neu
    expect(plan.schonVorhanden).toHaveLength(1);
    expect(plan.einfuegen).toHaveLength(3);
    expect(new Set(plan.einfuegen.map((e) => e.schluessel)).size).toBe(3);
  });
});

describe('3. Kein stilles Verschwinden', () => {
  it('jede Zeile bekommt genau ein Ergebnis, zaehler summiert sich', () => {
    const zeilen = [
      z(),
      z(),
      z({ buchungsdatum: '2026-03-09' }),
      z({ betrag: 'kaputt' }),
      z({ buchungsdatum: 'kein datum' }),
      z({ betrag: 7, iban: null, verwendungszweck: null, empfaengername: null }),
    ];
    const r = gleicheAb(zeilen, [b('x'), b('y', { buchungsdatum: '2026-03-04' })]);
    expect(r.zeilen).toHaveLength(zeilen.length);
    expect(r.zeilen.map((e) => e.index)).toEqual(zeilen.map((_, i) => i));
    const summe = Object.values(r.zaehler).reduce((a, n) => a + n, 0);
    expect(summe).toBe(zeilen.length);
    // unlesbarer Betrag (NaN) wird nie zugeordnet
    expect(r.zeilen[3].status).toBe('neu');
  });

  it('leere Eingabe', () => {
    const r = gleicheAb([], [b('x')]);
    expect(r.zeilen).toEqual([]);
    expect(r.zeitraum).toBeNull();
    expect(Object.values(r.zaehler).reduce((a, n) => a + n, 0)).toBe(0);
  });

  it('nicht lesbare CSV-Zeilen stehen mit 1-basierter Datenzeile in uebersprungeneZeilen', () => {
    const text = csv(
      `02.03.2026;;10,00;${IBAN_A};ok eins;Name;${KONTO}`, // 1
      `32.13.2026;;10,00;${IBAN_A};schlechtes Datum;Name;${KONTO}`, // 2
      `03.03.2026;;zehn;${IBAN_A};schlechter Betrag;Name;${KONTO}`, // 3
      `04.03.2026;;10,00`, // 4 zu wenige Spalten
      `05.03.2026;;10,00;${IBAN_A};ok zwei;Name;${KONTO}`, // 5
      `06.03.2026;;10,00;${IBAN_A};zu viele;Name;${KONTO};ueberzaehlig` // 6 verschoben
    );
    const r = kontoauszugLesen(text);
    expect(r.zahlungen).toHaveLength(2);
    expect(r.uebersprungen).toBe(4);
    expect(r.uebersprungeneZeilen.map((u) => u.zeile)).toEqual([2, 3, 4, 6]);
    expect(r.zahlungen.length + r.uebersprungeneZeilen.length).toBe(6);
    for (const u of r.uebersprungeneZeilen) expect(u.grund).toBeTruthy();
  });

  it('Leerzeilen in der Datei verschieben die Zeilennummern nicht', () => {
    const text = csv(`02.03.2026;;10,00;${IBAN_A};ok;N;${KONTO}`, '', '   ;;;;;;', `xx;;10,00;${IBAN_A};schlecht;N;${KONTO}`);
    expect(kontoauszugLesen(text).uebersprungeneZeilen.map((u) => u.zeile)).toEqual([2]);
  });

  it('planeUebernahme: Einfügungen + schonVorhanden = Eingabezeilen', async () => {
    const zeilen = lesen(
      csv(
        `02.03.2026;;500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`,
        `02.03.2026;;500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`,
        `03.03.2026;;20,00;${IBAN_B};Sonstiges;Anderer;${KONTO}`
      )
    );
    const plan = await planeUebernahme(zeilen, zeilen, [b('x', { auftragskonto: KONTO })], new Set());
    expect(plan.einfuegen.length + plan.schonVorhanden.length).toBe(3);
  });
});

describe('4. Jede Bestandsbuchung höchstens einmal vergeben', () => {
  const zugeordnet = (r: ReturnType<typeof gleicheAb>) =>
    r.zeilen
      .filter((e) => (e.status === 'vorhanden' || e.status === 'vorhanden_abweichend') && e.bestandId)
      .map((e) => e.bestandId as string);

  it('zwei gleiche Zeilen, ein Bestand: eine vorhanden, eine neu', () => {
    const r = gleicheAb([z(), z()], [b('x')]);
    expect(zugeordnet(r)).toEqual(['x']);
    expect(r.zaehler.neu + r.zaehler.unsicher).toBe(1);
  });

  it('Zeile mit Wertstellung auf Tag der zweiten Zeile: Bestand nur einmal', () => {
    const r = gleicheAb(
      [z({ buchungsdatum: '2026-03-01', wertstellungsdatum: '2026-03-02' }), z({ buchungsdatum: '2026-03-02' })],
      [b('x')]
    );
    const ids = zugeordnet(r);
    expect(ids).toEqual(['x']);
  });

  it('abweichende Darstellung: zwei Zeilen mit gleichem Tag/Betrag teilen sich einen Bestand nicht', () => {
    const r = gleicheAb(
      [z({ verwendungszweck: 'Miete Maerz Wohnung Nord' }), z({ verwendungszweck: 'Miete Maerz Wohnung Nord Rest' })],
      [b('x', { verwendungszweck: 'Miete Maerz Wohnung Nord Anteil' })]
    );
    const ids = zugeordnet(r);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('eine Aufteilung deckt nur eine Zeile ab', () => {
    const r = gleicheAb([z(), z()], [], [{ ...z(), id: 'a1', teilzahlung_ids: ['t1', 't2'] }]);
    const ids = zugeordnet(r);
    expect(ids).toEqual(['t1']);
    expect(r.zaehler.neu).toBe(1);
  });

  it('Fuzz: nie zwei Zeilen mit derselben Bestandsbuchung (deterministisch)', () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const tage = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-05', '2026-03-09'];
    const betraege = [100, 100.01, -100];
    const ibans = [IBAN_A, IBAN_B, '', KONTO];
    const texte = ['Miete Maerz Wohnung Nord', 'Miete Maerz Wohnung Nord Anteil', 'RE-1065 Dachrinne Nord Haus', 'RE-1069 Dachrinne Nord Haus', ''];
    const konten = [undefined, KONTO, IBAN_B];
    const zufall = (): AbgleichBuchung => ({
      buchungsdatum: tage[rnd(tage.length)],
      wertstellungsdatum: rnd(3) === 0 ? tage[rnd(tage.length)] : null,
      betrag: betraege[rnd(betraege.length)],
      iban: ibans[rnd(ibans.length)],
      verwendungszweck: texte[rnd(texte.length)],
      empfaengername: rnd(2) ? 'Muster Person' : 'Andere Person',
      auftragskonto: konten[rnd(konten.length)],
    });
    for (let lauf = 0; lauf < 300; lauf++) {
      const zeilen = Array.from({ length: 1 + rnd(8) }, zufall);
      const bestand: BestandsBuchung[] = Array.from({ length: rnd(8) }, (_, i) => ({ ...zufall(), id: `b${i}` }));
      const r = gleicheAb(zeilen, bestand);
      const ids = zugeordnet(r);
      expect(new Set(ids).size, JSON.stringify({ zeilen, bestand })).toBe(ids.length);
      expect(r.zeilen).toHaveLength(zeilen.length);
      expect(Object.values(r.zaehler).reduce((a, n) => a + n, 0)).toBe(zeilen.length);
      for (const e of r.zeilen) {
        if (e.status === 'vorhanden' || e.status === 'vorhanden_abweichend') expect(bestand.some((x) => x.id === e.bestandId)).toBe(true);
        if (e.status === 'neu' || e.status === 'unsicher') expect(e.bestandId).toBeNull();
      }
    }
  });
});

describe('5. Teilzahlungen sind nie ein Bankumsatz', () => {
  it('aufteilung_id: gleiche Daten treffen nicht', () => {
    const r = gleicheAb([z()], [b('t1', { aufteilung_id: 'auf-1' })]);
    expect(r.zeilen[0].status).toBe('neu');
    expect(r.bestand).toEqual([]);
  });

  it('SPLIT_GROUP_123_ im Text: gleiche Daten treffen nicht', () => {
    const r = gleicheAb([z({ verwendungszweck: 'Miete Maerz Wohnung Nord' })], [b('t1', { verwendungszweck: 'SPLIT_GROUP_123_ Miete Maerz Wohnung Nord' })]);
    expect(r.zeilen[0].status).toBe('neu');
  });

  it('SPLIT_GROUP mitten im Text und mit langer Nummer', () => {
    const r = gleicheAb([z()], [b('t1', { verwendungszweck: 'Miete Maerz Wohnung Nord SPLIT_GROUP_9876543210_' })]);
    expect(r.zeilen[0].status).toBe('neu');
  });

  it('auch nicht in den Stufen 4 und 5 (anderer Tag, abweichender Text) und nicht als Kandidat', () => {
    const r = gleicheAb(
      [z({ buchungsdatum: '2026-03-04' }), z({ verwendungszweck: 'Miete Maerz Wohnung' })],
      [b('t1', { aufteilung_id: 'auf-1' }), b('t2', { verwendungszweck: 'SPLIT_GROUP_5_ Miete Maerz Wohnung Nord' })]
    );
    for (const e of r.zeilen) {
      expect(e.status).toBe('neu');
      expect(e.kandidaten).toEqual([]);
    }
  });

  it('echte Bestandsbuchung wird getroffen, auch wenn Teilzahlungen mit gleichen Daten daneben stehen', () => {
    const r = gleicheAb([z()], [b('t1', { aufteilung_id: 'auf-1' }), b('echt')]);
    expect(r.zeilen[0].bestandId).toBe('echt');
  });

  it('Text, der nur ähnlich wie die Marke aussieht, ist keine Teilzahlung', () => {
    const r = gleicheAb([z({ verwendungszweck: 'SPLIT_GROUP_ABC_ Test' })], [b('x', { verwendungszweck: 'SPLIT_GROUP_ABC_ Test' })]);
    expect(r.zeilen[0].status).toBe('vorhanden');
  });

  it('planeUebernahme legt eine Zeile an, obwohl nur eine Teilzahlung mit gleichen Daten im Bestand steht', async () => {
    const zeilen = lesen(csv(`02.03.2026;;500,00;${IBAN_A};Miete Maerz Wohnung Nord;Muster Person;${KONTO}`));
    const plan = await planeUebernahme(zeilen, zeilen, [b('t1', { aufteilung_id: 'auf-1', auftragskonto: KONTO })], new Set());
    expect(plan.einfuegen).toHaveLength(1);
    expect(plan.schonVorhanden).toHaveLength(0);
  });

  it('Importschlüssel ist deterministisch und hängt an der Nummer', async () => {
    expect(await importSchluessel(z(), 1)).toBe(await importSchluessel(z(), 1));
    expect(await importSchluessel(z(), 1)).not.toBe(await importSchluessel(z(), 2));
  });
});
