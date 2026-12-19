import { describe, expect, it } from 'vitest';
import {
  betragCent,
  bestandsZeitraum,
  gleicheAb,
  importSchluessel,
  laufendeNummern,
  nummernWiderspruch,
  textAehnlichkeit,
  textLocker,
  type AbgleichBuchung,
  type BestandsBuchung,
} from '../../supabase/functions/_shared/bankabgleich.ts';

// Muster aus dem Bestand vom 17.12.2026 (Namen und Konten verfremdet)
const MIETER_IBAN = 'DE00 1001 0010 0000 0000 01';
const EIGENES_KONTO = 'DE00255914130000000500';
const GEGENKONTO = 'DE00255914130000000515';

function buchung(teil: Partial<AbgleichBuchung> = {}): AbgleichBuchung {
  return {
    buchungsdatum: '2026-03-02',
    betrag: 650,
    iban: MIETER_IBAN,
    verwendungszweck: 'Miete März Wohnung 3',
    empfaengername: 'Anna Beispiel',
    ...teil,
  };
}

let laufend = 0;
function bestand(teil: Partial<AbgleichBuchung> = {}, id?: string): BestandsBuchung {
  return { id: id ?? `b${++laufend}`, ...buchung(teil) };
}

describe('Normalisierung', () => {
  it('vergleicht Beträge auf den Cent, egal ob Zahl oder Text aus der Datenbank', () => {
    expect(betragCent('1250.5')).toBe(betragCent(1250.5));
    expect(betragCent('-0.10')).toBe(-10);
    expect(Number.isNaN(betragCent('abc'))).toBe(true);
  });

  it('schreibt Text locker: Umlaute, Groß/klein, Satzzeichen und Leerraum zählen nicht', () => {
    expect(textLocker(' Rückzahlung  Kaution, Straße 5')).toBe(textLocker('Rueckzahlung Kaution Strasse 5'));
    expect(textLocker('miete November+miete')).toBe(textLocker('miete November miete'));
    expect(textLocker('"Miete"')).toBe(textLocker('Miete'));
  });

  it('hält einen Kurztext, der Anfang des Langtextes ist, für denselben Text', () => {
    expect(textAehnlichkeit('ABSCHLUSS PER 30.09.2026', 'Abschluss per 30.09.2026  Saldo Rechnungsabschluss per 30.09.2026')).toBe(1);
  });

  it('erkennt abweichende Nummern im Text (zwei Rechnungen, sonst gleicher Text)', () => {
    expect(nummernWiderspruch('Rechnung RE-1065-2026, Re.-Da.: 30.01.2026', 'Rechnung RE-1069-2026, Re.-Da.: 30.01.2026')).toBe(true);
    expect(nummernWiderspruch('ABSCHLUSS PER 30.03.2019', 'ABSCHLUSS PER 30.03.2026')).toBe(true);
    expect(nummernWiderspruch('ABSCHLUSS PER 30.09.2026', 'Abschluss per 30.09.2026 Saldo Rechnungsabschluss')).toBe(false);
    expect(nummernWiderspruch('', 'Miete August 2025')).toBe(false);
  });
});

describe('Erneuter Import derselben Datei', () => {
  it('erkennt jede Zeile als vorhanden und legt nichts neu an', () => {
    const datei = [
      buchung(),
      buchung({ betrag: -435, iban: 'DE00250703700000000001', verwendungszweck: 'Rechnung RE-1074-2026', empfaengername: 'Gebäudeservice' }),
      buchung({ betrag: -6.99, iban: '', verwendungszweck: 'ABSCHLUSS PER 31.08.2026', empfaengername: '' }),
    ];
    const ergebnis = gleicheAb(datei, datei.map((z, i) => ({ id: `id${i}`, ...z })));
    expect(ergebnis.zaehler).toEqual({ vorhanden: 3, vorhanden_abweichend: 0, unsicher: 0, neu: 0 });
    expect(ergebnis.bestand).toEqual([]);
  });

  it('trifft Bestandszeilen mit führendem Leerzeichen und anderem Leerraum (Importe bis Januar 2026)', () => {
    const ergebnis = gleicheAb([buchung()], [bestand({ verwendungszweck: ' Miete  März Wohnung 3', iban: 'DE00100100100000000001' })]);
    expect(ergebnis.zeilen[0]).toMatchObject({ status: 'vorhanden', stufe: 'gleich' });
  });

  it('lässt zwei gleiche Überweisungen am selben Tag zwei Buchungen bleiben', () => {
    const ergebnis = gleicheAb([buchung(), buchung()], [bestand({}, 'einzige')]);
    expect(ergebnis.zeilen.map((z) => z.status)).toEqual(['vorhanden', 'neu']);
    expect(ergebnis.zeilen[0].bestandId).toBe('einzige');
  });

  it('vergibt jede Bestandsbuchung nur einmal, auch über mehrere gleiche Zeilen', () => {
    const ergebnis = gleicheAb([buchung(), buchung(), buchung()], [bestand(), bestand()]);
    expect(ergebnis.zaehler.vorhanden).toBe(2);
    expect(ergebnis.zaehler.neu).toBe(1);
    expect(new Set(ergebnis.zeilen.map((z) => z.bestandId).filter(Boolean)).size).toBe(2);
  });
});

describe('Unterschiedliche Buchungen gelten nicht als Duplikat', () => {
  it('meldet eine gleiche Miete fünf Tage neben einer Bestandsbuchung als unsicher statt still als vorhanden', () => {
    // Bis 17.12.2026 Stufe 3 in process-payments: Die Miete vom 02.03. galt als Duplikat der vom 26.02. und fehlte
    const ergebnis = gleicheAb([buchung({ buchungsdatum: '2026-03-02' })], [bestand({ buchungsdatum: '2026-02-26' }, 'februar')]);
    expect(ergebnis.zeilen[0]).toMatchObject({ status: 'unsicher', stufe: 'datum_abweichend', bestandId: null, kandidaten: ['februar'] });
  });

  it('hält zwei Rechnungen mit gleichem Betrag am selben Tag auseinander', () => {
    const re = (nr: string) => buchung({ betrag: -420, iban: 'DE00250703700000000001', verwendungszweck: `Rechnung RE-${nr}-2026, Re.-Da.: 30.01.2026`, empfaengername: 'Gebäudeservice' });
    const beide = gleicheAb([re('1065'), re('1069')], [bestand(re('1065'), 'r1065')]);
    expect(beide.zeilen.map((z) => z.status)).toEqual(['vorhanden', 'neu']);
    // Liegt nur die andere Rechnung im Bestand, wird nicht still zugeordnet
    const allein = gleicheAb([re('1069')], [bestand(re('1065'), 'r1065')]);
    expect(allein.zeilen[0].status).toBe('unsicher');
  });

  it('ordnet bei gleichem Tag und Betrag, aber anderem Text und Konto nichts zu', () => {
    const datei = buchung({ betrag: 1500, iban: GEGENKONTO, verwendungszweck: 'ZU LASTEN IBAN DE00255914130000000501', empfaengername: 'Teilzahlung Darlehen' });
    const ergebnis = gleicheAb([datei], [bestand({ betrag: 1500, verwendungszweck: 'Saarstrasse 37 Kaution' })]);
    expect(ergebnis.zeilen[0].status).toBe('neu');
  });

  it('vergleicht nie über verschiedene Beträge', () => {
    const ergebnis = gleicheAb([buchung({ betrag: 650.01 })], [bestand({ betrag: 650 })]);
    expect(ergebnis.zeilen[0].status).toBe('neu');
  });

  it('nimmt eine kurze, gleiche Miete von anderem Konto nicht als dieselbe Buchung', () => {
    const ergebnis = gleicheAb([buchung({ verwendungszweck: 'Miete', iban: 'DE00999999990000000002' })], [bestand({ verwendungszweck: 'Miete' })]);
    expect(ergebnis.zeilen[0].status).toBe('unsicher');
  });

  it('trennt gleiche Buchungen auf verschiedenen eigenen Konten, wenn beide Seiten das Auftragskonto kennen', () => {
    const abschluss = (konto: string) => buchung({ betrag: -7.69, iban: '', empfaengername: '', verwendungszweck: 'ABSCHLUSS PER 30.09.2026', auftragskonto: konto });
    const ergebnis = gleicheAb([abschluss('DE00000000000000000551')], [bestand(abschluss('DE00000000000000000552'))]);
    expect(ergebnis.zeilen[0].status).toBe('neu');
  });
});

describe('Dieselbe Buchung in anderer Darstellung (Reimport 14.12.2026)', () => {
  it('erkennt Umlaute, die 2025 als Steuerzeichen gespeichert wurden', () => {
    const datei = buchung({ betrag: -685.42, verwendungszweck: 'Miete 07/25, Saarstrasse 37, 38440 Wolfsburg, Gewerbe EG' });
    const alt = bestand({ betrag: -685.42, verwendungszweck: 'Miete 07/25, Saarstra\x1fe 37, 38440 Wolfsburg, Gewerbe EG' });
    expect(gleicheAb([datei], [alt]).zeilen[0]).toMatchObject({ status: 'vorhanden_abweichend', stufe: 'darstellung', bestandId: alt.id });
  });

  it('erkennt den Abschluss im Kurz- und im Langtext (ohne IBAN)', () => {
    const datei = buchung({ betrag: -734.43, iban: '', empfaengername: '', verwendungszweck: 'Abschluss per 30.09.2026  Saldo Rechnungsabschluss  per 30.09.2026' });
    const alt = bestand({ betrag: -734.43, iban: null, empfaengername: null, verwendungszweck: 'ABSCHLUSS PER 30.09.2026' });
    expect(gleicheAb([datei], [alt]).zeilen[0]).toMatchObject({ status: 'vorhanden_abweichend', bestandId: alt.id });
  });

  it('legt einen Abschluss mit falscher Jahreszahl im Bestand nicht neu an, sondern fragt nach', () => {
    const datei = buchung({ betrag: -406.85, iban: '', empfaengername: '', verwendungszweck: 'ABSCHLUSS PER 30.03.2026' });
    const alt = bestand({ betrag: -406.85, iban: '', empfaengername: '', verwendungszweck: 'ABSCHLUSS PER 30.03.2019' });
    expect(gleicheAb([datei], [alt]).zeilen[0]).toMatchObject({ status: 'unsicher', kandidaten: [alt.id] });
  });

  it('hält zwei genannte, verschiedene IBANs nie still für dieselbe Buchung (Durchlauf über zwei eigene Konten)', () => {
    // Korrektur 18.12.2026: Die Miete lief am selben Tag …515 → …500 → …501; beide Zugänge tragen Tag, Betrag und Text
    const text = 'Mietzinszahlung Beispiel, Peiner Strasse 25, Hildesheim';
    const datei = buchung({ betrag: 600, iban: GEGENKONTO, verwendungszweck: text });
    const alt = bestand({ betrag: 600, iban: EIGENES_KONTO, verwendungszweck: ` ${text}` });
    expect(gleicheAb([datei], [alt]).zeilen[0]).toMatchObject({ status: 'unsicher', stufe: 'iban_abweichend', kandidaten: [alt.id] });
  });

  it('erkennt die Buchung am langen Text, wenn nur eine Seite die IBAN nennt', () => {
    const text = 'Mietzinszahlung Beispiel, Peiner Strasse 25, Hildesheim';
    const alt = bestand({ betrag: 600, iban: '', verwendungszweck: ` ${text}` });
    expect(gleicheAb([buchung({ betrag: 600, verwendungszweck: text })], [alt]).zeilen[0]).toMatchObject({ status: 'vorhanden_abweichend', stufe: 'iban_abweichend' });
  });

  it('erkennt eine Zahlung, deren Verwendungszweck in einer Fassung leer ist', () => {
    const datei = buchung({ verwendungszweck: '' });
    const alt = bestand({ verwendungszweck: ' Anna Beispiel Miete August' });
    expect(gleicheAb([datei], [alt]).zeilen[0].status).toBe('vorhanden_abweichend');
  });

  it('erkennt eine Buchung, die im Bestand mit dem Wertstellungstag steht', () => {
    const datei = buchung({ buchungsdatum: '2026-03-02', wertstellungsdatum: '2026-03-03' });
    const ergebnis = gleicheAb([datei], [bestand({ buchungsdatum: '2026-03-03' })]);
    expect(ergebnis.zeilen[0]).toMatchObject({ status: 'vorhanden', stufe: 'wertstellung' });
  });

  it('erkennt eine schon aufgeteilte Originalbuchung und nennt die erste Teilzahlung', () => {
    const ergebnis = gleicheAb([buchung()], [], [{ id: 'auft', teilzahlung_ids: ['teil1', 'teil2'], ...buchung() }]);
    expect(ergebnis.zeilen[0]).toMatchObject({ status: 'vorhanden', stufe: 'aufteilung', bestandId: 'teil1' });
  });
});

describe('Nachprüfung unmittelbar vor dem Schreiben', () => {
  it('kennt nur sichere Stufen — was der Mensch freigegeben hat, wird nicht wieder verworfen', () => {
    const ergebnis = gleicheAb(
      [buchung({ buchungsdatum: '2026-03-02' }), buchung({ verwendungszweck: 'Miete März Wohnung 3 Anna Beispiel', iban: 'DE00999999990000000003' })],
      [bestand({ buchungsdatum: '2026-02-26' }), bestand({ verwendungszweck: 'Miete März Wohnung 3 Anna Beispiel' })],
      [],
      { nurSicher: true }
    );
    expect(ergebnis.zeilen.map((z) => z.status)).toEqual(['neu', 'neu']);
  });
});

describe('Bestand ohne Gegenüber in der Datei', () => {
  it('meldet doppelte Bestandsbuchungen und solche, die in der Datei fehlen', () => {
    const datei = [buchung({ buchungsdatum: '2026-03-01' }), buchung({ buchungsdatum: '2026-03-05', betrag: 10, verwendungszweck: 'x' })];
    const ergebnis = gleicheAb(datei, [
      bestand({ buchungsdatum: '2026-03-01' }, 'eins'),
      bestand({ buchungsdatum: '2026-03-01' }, 'zwei'),
      bestand({ buchungsdatum: '2026-03-03', betrag: 99, verwendungszweck: 'Bar' }, 'fremd'),
      bestand({ buchungsdatum: '2026-03-03', betrag: 5, verwendungszweck: 'Teil | SPLIT_GROUP_123_ORIGINAL_%7B%7D' }, 'teil'),
      bestand({ buchungsdatum: '2026-02-01', betrag: 7 }, 'ausserhalb'),
      bestand({ buchungsdatum: '2026-03-05', betrag: 8, verwendungszweck: 'Rand' }, 'rand'),
    ]);
    expect(ergebnis.zeilen[0].bestandId).toBe('eins');
    expect(ergebnis.bestand).toEqual([
      { id: 'zwei', buchungsdatum: '2026-03-01', betrag: 650, art: 'doppelt', randtag: true },
      { id: 'fremd', buchungsdatum: '2026-03-03', betrag: 99, art: 'nur_im_bestand', randtag: false },
      { id: 'rand', buchungsdatum: '2026-03-05', betrag: 8, art: 'nur_im_bestand', randtag: true },
    ]);
  });

  it('nennt den Bestandszeitraum, den ein Abgleich laden muss', () => {
    expect(bestandsZeitraum([buchung({ buchungsdatum: '2026-03-02', wertstellungsdatum: '2026-03-04' })])).toEqual({ von: '2026-02-25', bis: '2026-03-09' });
    expect(bestandsZeitraum([])).toBeNull();
  });
});

describe('Importschlüssel', () => {
  it('ist für dieselbe Buchung gleich, auch wenn Leerraum und Umlaute anders geschrieben sind', async () => {
    const a = await importSchluessel(buchung({ verwendungszweck: 'Rückzahlung  Kaution' }), 1);
    const b = await importSchluessel(buchung({ verwendungszweck: 'Rueckzahlung Kaution', iban: 'de00100100100000000001' }), 1);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('unterscheidet gleiche Zeilen über die laufende Nummer und verschiedene Auftragskonten', async () => {
    expect(await importSchluessel(buchung(), 1)).not.toBe(await importSchluessel(buchung(), 2));
    expect(await importSchluessel(buchung({ auftragskonto: 'DE01' }), 1)).not.toBe(await importSchluessel(buchung({ auftragskonto: 'DE02' }), 1));
  });

  it('zählt gleiche Zeilen einer Datei durch', () => {
    expect(laufendeNummern([buchung(), buchung({ betrag: 1 }), buchung(), buchung({ verwendungszweck: 'Miete  März Wohnung 3' })])).toEqual([1, 1, 2, 3]);
  });
});

describe('Umbuchungen innerhalb der Gruppe', () => {
  it('erkennt die Gegenseite als eigenes Konto der Datei oder als Gesellschaft der NiImmo Gruppe', async () => {
    const { istGruppenUmbuchung, eigeneKontenVon } = await import('../../supabase/functions/_shared/bankabgleich.ts');
    const eigene = eigeneKontenVon([buchung({ auftragskonto: 'DE00 2559 1413 0000 0005 01' }), buchung({ auftragskonto: '' })]);
    expect([...eigene]).toEqual(['DE00255914130000000501']);
    expect(istGruppenUmbuchung(buchung({ iban: 'de00255914130000000501', empfaengername: 'Teilzahlung Darlehen' }), eigene)).toBe(true);
    expect(istGruppenUmbuchung(buchung({ empfaengername: 'NiImmo Projektentwicklung + Bau GmbH' }), new Set())).toBe(true);
    expect(istGruppenUmbuchung(buchung({ empfaengername: 'Anna Beispiel' }), eigene)).toBe(false);
    expect(istGruppenUmbuchung(buchung({ empfaengername: 'Mieterin Niimmoberg' }), new Set())).toBe(false);
  });

  it('erkennt Kontoabschluss und Darlehensausgleich der Bank auch ohne Auftragskonto in der Datei (19.12.2026)', async () => {
    const { istGruppenUmbuchung } = await import('../../supabase/functions/_shared/bankabgleich.ts');
    const ist = (verwendungszweck: string, empfaengername = '') =>
      istGruppenUmbuchung(buchung({ iban: 'DE00255914130000000501', verwendungszweck, empfaengername }), new Set());
    expect(ist('ZU LASTEN IBAN DE00255914130000000501', 'ABSCHLUSSUMBUCHUNG')).toBe(true);
    expect(ist('ZU LASTEN IBAN DE00255914130000000501', 'Teilzahlung Darlehen')).toBe(true);
    expect(ist('ABSCHLUSS PER 30.09.2026')).toBe(true);
    expect(ist('Abschluss per 30.09.2026  Saldo Rechnungsabschluss')).toBe(true);
    expect(ist('', 'ABSCHLUSSUMBUCHUNG')).toBe(true);
    // Überweisungen von Mietern, die ähnlich klingen
    expect(ist('Miete Oktober zu lasten IBAN DE00', 'Anna Beispiel')).toBe(false);
    expect(ist('Abschluss Mietvertrag, erste Miete', 'Anna Beispiel')).toBe(false);
    expect(ist('Abschlusszahlung Betriebskosten 2025', 'Anna Beispiel')).toBe(false);
    expect(ist('Miete Oktober', 'Anna Beispiel')).toBe(false);
  });
});

describe('Teilzahlungen', () => {
  it('nimmt Teilzahlungen nicht als Bankumsatz und meldet sie nicht als „nur im Bestand“', () => {
    const datei = [buchung({ betrag: 1000 })];
    const ergebnis = gleicheAb(
      datei,
      [
        { id: 'teil-neu', aufteilung_id: 'a1', ...buchung({ betrag: 1000 }) },
        { id: 'teil-alt', ...buchung({ betrag: 400, verwendungszweck: 'Miete | SPLIT_GROUP_1_ORIGINAL_x' }) },
      ],
      [{ id: 'a1', teilzahlung_ids: ['teil-neu'], ...buchung({ betrag: 1000 }) }]
    );
    expect(ergebnis.zeilen[0]).toMatchObject({ status: 'vorhanden', stufe: 'aufteilung', bestandId: 'teil-neu' });
    expect(ergebnis.bestand).toEqual([]);
  });
});

describe('Stufe 4 bei gemeinsamem Zahlerkonto (Review 17.12.2026)', () => {
  it('stuft gleiches Konto mit anderem Zahlernamen nicht als vorhanden ein', () => {
    const datei = buchung({ empfaengername: 'Amt Nord fuer Bewohner A', verwendungszweck: 'Leistung Kosten der Unterkunft Dezember' });
    const alt = bestand({ empfaengername: 'Kasse Sued Mieterin B', verwendungszweck: 'Leistung Kosten der Unterkunft Dezember Teil' });
    expect(gleicheAb([datei], [alt]).zeilen[0].status).toBe('unsicher');
  });

  it('nimmt einen leeren Verwendungszweck ohne genannten Zahler nur als unsicher', () => {
    const datei = buchung({ verwendungszweck: '', empfaengername: '' });
    const alt = bestand({ verwendungszweck: 'Miete August' });
    expect(gleicheAb([datei], [alt]).zeilen[0].status).toBe('unsicher');
  });
});

describe('Früher von Hand aufgeteilte Zahlung ohne Marke (Korrektur 18.12.2026)', () => {
  const teil = (id: string, betrag: number, extra: Partial<AbgleichBuchung> = {}) => bestand({ betrag, verwendungszweck: 'MIETE UND GARAGE', ...extra }, id);
  const original = buchung({ betrag: 695, verwendungszweck: 'MIETE UND GARAGE' });

  it('legt die Originalzahlung nicht still ein zweites Mal an', () => {
    const e = gleicheAb([original], [teil('wohnung', 595), teil('garage1', 80), teil('garage2', 20)]).zeilen[0];
    expect(e).toMatchObject({ status: 'unsicher', stufe: 'teilsumme' });
    expect([...e.kandidaten].sort()).toEqual(['garage1', 'garage2', 'wohnung']);
  });

  it('schlägt nicht an bei anderer Summe, anderem Tag, anderem Konto oder Vorzeichen', () => {
    const faelle = [
      [teil('a', 595), teil('b', 80)],
      [teil('a', 595), teil('b', 100, { buchungsdatum: '2026-03-20' })],
      [teil('a', 595), teil('b', 100, { iban: GEGENKONTO })],
      [teil('a', 795), teil('b', -100)],
    ];
    for (const b of faelle) expect(gleicheAb([original], b).zeilen[0].status).toBe('neu');
  });

  it('zählt Buchungen nicht als Teile, die selbst in der Datei stehen', () => {
    const datei = [original, buchung({ betrag: 595, verwendungszweck: 'MIETE UND GARAGE' }), buchung({ betrag: 100, verwendungszweck: 'MIETE UND GARAGE' })];
    expect(gleicheAb(datei, [teil('a', 595), teil('b', 100)]).zeilen.map((z) => z.status)).toEqual(['neu', 'vorhanden', 'vorhanden']);
  });

  it('erkennt auch Abbuchungen und bleibt bei vielen Buchungen eines Tages schnell', () => {
    const ab = gleicheAb([buchung({ betrag: -30.3 })], [bestand({ betrag: -10.1 }, 'x'), bestand({ betrag: -20.2 }, 'y')]);
    expect(ab.zeilen[0].stufe).toBe('teilsumme');
    const viele = Array.from({ length: 400 }, (_, i) => bestand({ betrag: 1 + i / 100 }, `v${i}`));
    const start = Date.now();
    expect(gleicheAb([original], viele).zeilen[0].status).toBe('neu');
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
