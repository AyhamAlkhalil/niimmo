import { describe, expect, it } from 'vitest';
import {
  abweichendeFristMoeglich,
  dritterWerktag,
  feiertageNiedersachsen,
  folgtVorgabe,
  fruehestesVertragsende,
  istKuendigungstermin,
  istWerktag,
  karenzEnde,
  mietartFuerFrist,
  naechsterKuendigungstermin,
  ostersonntag,
  pruefeVertragsende,
  ueberlassungsbeginn,
  abweichungTraegt,
  fristArtDerMieterkuendigung,
} from './kuendigungsfristen';

describe('Werktage und Feiertage in Niedersachsen', () => {
  it('berechnet Ostern und die beweglichen Feiertage', () => {
    expect(ostersonntag(2024)).toBe('2024-03-31');
    expect(ostersonntag(2025)).toBe('2025-04-20');
    expect(ostersonntag(2026)).toBe('2026-04-05');
    expect(ostersonntag(2027)).toBe('2027-03-28');
    const f = feiertageNiedersachsen(2026);
    expect([...f].sort()).toEqual([
      '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25',
      '2026-10-03', '2026-10-31', '2026-12-25', '2026-12-26',
    ]);
  });

  it('zählt den Samstag als Werktag (BGH VIII ZR 206/04), Sonntag und Feiertag nicht', () => {
    expect(istWerktag('2026-08-01')).toBe(true); // Samstag
    expect(istWerktag('2026-08-02')).toBe(false); // Sonntag
    expect(istWerktag('2026-10-03')).toBe(false); // Samstag, aber Tag der Deutschen Einheit
    expect(istWerktag('2026-10-31')).toBe(false); // Reformationstag
  });

  it('findet den dritten Werktag', () => {
    expect(dritterWerktag(2026, 11)).toBe('2026-11-04'); // 1.11. Sonntag
    expect(dritterWerktag(2026, 1)).toBe('2026-01-05'); // Neujahr, Fr, Sa (zählt), So → Mo
    expect(dritterWerktag(2026, 8)).toBe('2026-08-04'); // Sa 1.8. zählt
    expect(dritterWerktag(2026, 10)).toBe('2026-10-05'); // Sa 3.10. ist Feiertag
    expect(dritterWerktag(2026, 4)).toBe('2026-04-04'); // Karfreitag 3.4.
    expect(dritterWerktag(2026, 5)).toBe('2026-05-05'); // 1. Mai
  });

  it('kennt die Kündigungstermine', () => {
    expect(istKuendigungstermin('2027-02-28', 'wohnraum')).toBe(true);
    expect(istKuendigungstermin('2027-03-15', 'wohnraum')).toBe(false);
    expect(istKuendigungstermin('2027-02-28', 'geschaeftsraum')).toBe(false);
    expect(istKuendigungstermin('2027-03-31', 'geschaeftsraum')).toBe(true);
    expect(naechsterKuendigungstermin('2027-11-14', 'wohnraum')).toBe('2027-11-30');
    expect(naechsterKuendigungstermin('2027-07-31', 'geschaeftsraum')).toBe('2027-09-30');
    expect(naechsterKuendigungstermin('2027-12-01', 'geschaeftsraum')).toBe('2027-12-31');
  });
});

// Review 30.11.2026: Fällt der dritte Werktag auf einen Samstag, verschiebt § 193 BGB ihn für den Mieter
describe('Samstag als letzter Tag der Karenzfrist', () => {
  it('verschiebt ihn für den Mieter auf den nächsten Werktag, nicht für den Vermieter', () => {
    // Juli 2027: Do 1., Fr 2., Sa 3.
    expect(dritterWerktag(2027, 7)).toBe('2027-07-03');
    expect(karenzEnde(2027, 7, 'mieter')).toEqual({ tag: '2027-07-05', verschoben: true });
    expect(karenzEnde(2027, 7, 'vermieter')).toEqual({ tag: '2027-07-03', verschoben: false });
    // April 2026: Sa 4. ist der dritte Werktag, So 5., Ostermontag 6. → Di 7.
    expect(karenzEnde(2026, 4, 'mieter')).toEqual({ tag: '2026-04-07', verschoben: true });
    // Kein Samstag: nichts verschoben
    expect(karenzEnde(2026, 11, 'mieter')).toEqual({ tag: '2026-11-04', verschoben: false });
  });

  it('Zugang Montag 05.07.2027: Mieter zum 30.09.2027, Vermieter erst zum 31.10.2027', () => {
    const mieter = fruehestesVertragsende({ mietart: 'wohnraum', kuendigender: 'mieter', zugang: '2027-07-05' });
    expect(mieter).toMatchObject({ fruehestesEnde: '2027-09-30', rechtzeitig: true, karenzVerschoben: true });
    expect(mieter.erlaeuterung).toContain('§ 193 BGB');
    expect(fruehestesVertragsende({ mietart: 'wohnraum', kuendigender: 'vermieter', zugang: '2027-07-05', ueberlassenAm: '2025-01-01' }))
      .toMatchObject({ fruehestesEnde: '2027-10-31', rechtzeitig: false, karenzVerschoben: false });
    // Auch beim Geschäftsraum (Quartalsbeginn Juli)
    expect(fruehestesVertragsende({ mietart: 'geschaeftsraum', kuendigender: 'mieter', zugang: '2027-07-05' }).fruehestesEnde).toBe('2027-12-31');
  });
});

describe('Abweichende Frist nur, wo sie möglich ist', () => {
  it('bei Gewerbe, Garage, Stellplatz und bei der Sonderkündigung, nicht beim Wohnraum ordentlich', () => {
    expect(abweichendeFristMoeglich('wohnraum')).toBe(false);
    expect(abweichendeFristMoeglich('wohnraum', 'ausserordentlich_mit_frist')).toBe(true);
    expect(abweichendeFristMoeglich('geschaeftsraum')).toBe(true);
    expect(abweichendeFristMoeglich('garage_stellplatz')).toBe(true);
  });

  it('die Bestätigung trägt nur, wo sie möglich ist; Einvernehmen immer', () => {
    expect(abweichungTraegt('einvernehmlich', 'wohnraum', 'ordentlich')).toBe(true);
    expect(abweichungTraegt('frist', 'wohnraum', 'ordentlich')).toBe(false);
    expect(abweichungTraegt('frist', 'wohnraum', fristArtDerMieterkuendigung('sonderkuendigung'))).toBe(true);
    expect(abweichungTraegt('frist', 'geschaeftsraum', 'ordentlich')).toBe(true);
    expect(abweichungTraegt(null, 'geschaeftsraum', 'ordentlich')).toBe(false);
    expect(fristArtDerMieterkuendigung('ordentlich')).toBe('ordentlich');
    expect(fristArtDerMieterkuendigung(undefined)).toBe('ordentlich');
  });

  it('die Sonderkündigung des Mieters gilt trotz Kündigungsverzicht mit der Grundfrist', () => {
    const f = fruehestesVertragsende({
      mietart: 'wohnraum', kuendigender: 'mieter', zugang: '2026-11-10', art: fristArtDerMieterkuendigung('sonderkuendigung'), verzichtBis: '2027-10-31',
    });
    expect(f).toMatchObject({ fruehestesEnde: '2027-02-28', verzicht: null, rechtsgrundlage: '§ 573d Abs. 2 BGB' });
  });
});

describe('Mietart für die Frist', () => {
  it('folgt dem Einheitentyp, eine gesetzte Vertragsart geht vor', () => {
    expect(mietartFuerFrist('wohnraum', 'Wohnung')).toBe('wohnraum');
    expect(mietartFuerFrist('wohnraum', 'Gewerbe')).toBe('geschaeftsraum');
    expect(mietartFuerFrist('wohnraum', 'Lager')).toBe('geschaeftsraum');
    expect(mietartFuerFrist('wohnraum', 'Garage')).toBe('garage_stellplatz');
    expect(mietartFuerFrist('wohnraum', 'Stellplatz')).toBe('garage_stellplatz');
    expect(mietartFuerFrist('gewerbe', 'Wohnung')).toBe('geschaeftsraum');
    expect(mietartFuerFrist('stellplatz', null)).toBe('garage_stellplatz');
    expect(mietartFuerFrist(null, 'Sonstiges')).toBe('wohnraum');
    expect(mietartFuerFrist(undefined, undefined)).toBe('wohnraum');
  });
});

describe('Frühestes Ende bei Kündigung durch den Mieter', () => {
  const mieter = (zugang: string, extra: Partial<Parameters<typeof fruehestesVertragsende>[0]> = {}) =>
    fruehestesVertragsende({ mietart: 'wohnraum', kuendigender: 'mieter', zugang, ...extra });

  it('Befund der Abnahmeprüfung: Zugang 10.11.2026 → frühestens 28.02.2027, nicht 31.12.2026', () => {
    const f = mieter('2026-11-10');
    expect(f.fruehestesEnde).toBe('2027-02-28');
    expect(f.rechtzeitig).toBe(false);
    expect(f.erlaeuterung).toContain('nach dem dritten Werktag des Monats (04.11.2026)');
    const p = pruefeVertragsende('2026-12-31', { mietart: 'wohnraum', kuendigender: 'mieter', zugang: '2026-11-10' });
    expect(p.vorzeitig).toBe(true);
    expect(p.wirksamesEnde).toBe('2027-02-28');
    expect(p.meldung).toContain('frühestens zum 28.02.2027');
  });

  it('am dritten Werktag rechtzeitig, am Tag danach nicht', () => {
    expect(mieter('2026-11-04').fruehestesEnde).toBe('2027-01-31');
    expect(mieter('2026-11-05').fruehestesEnde).toBe('2027-02-28');
    // Vor Monatsbeginn zugegangen: zählt für den Folgemonat
    expect(mieter('2026-11-30').fruehestesEnde).toBe('2027-02-28');
  });

  it('der Samstag verkürzt das Zeitfenster', () => {
    // Januar 2026: 2.1. Fr, 3.1. Sa, 5.1. Mo — ohne Samstag wäre der 6.1. noch rechtzeitig
    expect(mieter('2026-01-05').fruehestesEnde).toBe('2026-03-31');
    expect(mieter('2026-01-06').fruehestesEnde).toBe('2026-04-30');
  });

  it('über den Jahreswechsel und im Schaltjahr', () => {
    expect(mieter('2026-12-03').fruehestesEnde).toBe('2027-02-28');
    expect(mieter('2026-12-04').fruehestesEnde).toBe('2027-03-31');
    expect(mieter('2027-12-01').fruehestesEnde).toBe('2028-02-29');
  });

  it('ein späteres Ende ist zulässig, aber nur zum Monatsende', () => {
    const e = { mietart: 'wohnraum' as const, kuendigender: 'mieter' as const, zugang: '2026-11-10' };
    expect(pruefeVertragsende('2027-03-31', e)).toMatchObject({ vorzeitig: false, meldung: null, wirksamesEnde: '2027-03-31' });
    expect(pruefeVertragsende('2027-02-28', e)).toMatchObject({ vorzeitig: false, meldung: null });
    const mitte = pruefeVertragsende('2027-03-15', e);
    expect(mitte).toMatchObject({ vorzeitig: true, wirksamesEnde: '2027-03-31' });
    expect(mitte.meldung).toContain('kein Kündigungstermin');
  });

  it('der Kündigungsverzicht verschiebt das Ende auf den ersten Termin ab Verzichtsende', () => {
    const f = mieter('2026-11-10', { verzichtBis: '2027-10-31' });
    expect(f.fruehestesEnde).toBe('2027-10-31');
    expect(f.verzicht).toEqual({ bis: '2027-10-31', wirkung: 'ende_verschoben' });
    expect(f.erlaeuterung).toContain('Kündigungsverzicht bis 31.10.2027');
    // Live steht ein Verzicht bis 14.11.2027 — ordentlich endet das Verhältnis nur zum Monatsende
    expect(mieter('2026-11-10', { verzichtBis: '2027-11-14' }).fruehestesEnde).toBe('2027-11-30');
    // Abgelaufener Verzicht ändert nichts
    expect(mieter('2026-11-10', { verzichtBis: '2026-05-31' })).toMatchObject({ fruehestesEnde: '2027-02-28', verzicht: null });
  });

  it('Geschäftsräume: drei Werktage des Quartals, Ablauf des nächsten Quartals (§ 580a Abs. 2 BGB)', () => {
    const g = (zugang: string) => fruehestesVertragsende({ mietart: 'geschaeftsraum', kuendigender: 'mieter', zugang }).fruehestesEnde;
    expect(g('2026-11-10')).toBe('2027-06-30');
    expect(g('2027-01-05')).toBe('2027-06-30'); // Neujahr Fr, Sa zählt, Mo, Di = 3. Werktag
    expect(g('2027-01-06')).toBe('2027-09-30');
    expect(g('2026-10-05')).toBe('2027-03-31'); // 3.10. Feiertag → 5.10. ist der dritte Werktag
    const p = pruefeVertragsende('2027-07-31', { mietart: 'geschaeftsraum', kuendigender: 'mieter', zugang: '2026-11-10' });
    expect(p).toMatchObject({ vorzeitig: true, wirksamesEnde: '2027-09-30' });
    expect(p.meldung).toContain('Kalendervierteljahres');
  });

  it('Garage und Stellplatz wie Wohnraum (§ 580a Abs. 1 Nr. 3 BGB)', () => {
    const f = fruehestesVertragsende({ mietart: 'garage_stellplatz', kuendigender: 'mieter', zugang: '2026-11-10' });
    expect(f).toMatchObject({ fruehestesEnde: '2027-02-28', rechtsgrundlage: '§ 580a Abs. 1 Nr. 3 BGB' });
  });
});

describe('Frühestes Ende bei Kündigung durch den Vermieter', () => {
  const vermieter = (zugang: string, ueberlassenAm: string | null, extra: Partial<Parameters<typeof fruehestesVertragsende>[0]> = {}) =>
    fruehestesVertragsende({ mietart: 'wohnraum', kuendigender: 'vermieter', zugang, ueberlassenAm, ...extra });

  it('verlängert die Frist nach fünf und acht Jahren Überlassung (§ 573c Abs. 1 S. 2 BGB)', () => {
    expect(vermieter('2026-11-10', '2023-01-01')).toMatchObject({ fruehestesEnde: '2027-02-28', verlaengerungMonate: 0 });
    expect(vermieter('2026-11-10', '2020-01-15')).toMatchObject({ fruehestesEnde: '2027-05-31', verlaengerungMonate: 3 });
    expect(vermieter('2026-11-02', '2017-06-01')).toMatchObject({ fruehestesEnde: '2027-07-31', verlaengerungMonate: 6 });
    // Genau fünf Jahre am Tag des Zugangs
    expect(vermieter('2026-11-10', '2021-11-10').verlaengerungMonate).toBe(3);
    expect(vermieter('2026-11-10', '2021-11-11').verlaengerungMonate).toBe(0);
    expect(vermieter('2026-11-10', '2020-01-15').erlaeuterung).toContain('um 3 Monate verlängert');
  });

  it('ohne Mietbeginn ist die Frist nicht prüfbar und die Kündigung gesperrt', () => {
    const p = pruefeVertragsende('2027-05-31', { mietart: 'wohnraum', kuendigender: 'vermieter', zugang: '2026-11-10', ueberlassenAm: null });
    expect(p.gesperrt).toBe(true);
    expect(p.meldung).toContain('Mietbeginn');
  });

  it('Gewerbe und Garage ohne Verlängerung', () => {
    expect(fruehestesVertragsende({ mietart: 'geschaeftsraum', kuendigender: 'vermieter', zugang: '2026-11-10', ueberlassenAm: '2010-01-01' }))
      .toMatchObject({ fruehestesEnde: '2027-06-30', verlaengerungMonate: 0, ueberlassungUnbekannt: false });
    expect(fruehestesVertragsende({ mietart: 'garage_stellplatz', kuendigender: 'vermieter', zugang: '2026-11-10', ueberlassenAm: null }))
      .toMatchObject({ fruehestesEnde: '2027-02-28', verlaengerungMonate: 0, ueberlassungUnbekannt: false });
  });

  it('während des Kündigungsverzichts darf der Vermieter nicht kündigen', () => {
    const f = vermieter('2026-11-10', '2025-06-01', { verzichtBis: '2027-10-31' });
    expect(f.verzicht).toEqual({ bis: '2027-10-31', wirkung: 'erklaerung_gesperrt' });
    // Gerechnet mit Zugang am 01.11.2027: rechtzeitig für November → 31.01.2028
    expect(f.fruehestesEnde).toBe('2028-01-31');
    const p = pruefeVertragsende('2028-01-31', { mietart: 'wohnraum', kuendigender: 'vermieter', zugang: '2026-11-10', ueberlassenAm: '2025-06-01', verzichtBis: '2027-10-31' });
    expect(p.gesperrt).toBe(true);
    expect(p.meldung).toContain('Kündigungsverzicht bis 31.10.2027');
    // Nach dem Verzichtsende normal
    expect(vermieter('2027-11-01', '2025-06-01', { verzichtBis: '2027-10-31' })).toMatchObject({ verzicht: null, fruehestesEnde: '2028-01-31' });
  });

  it('außerordentlich mit gesetzlicher Frist: Grundfrist ohne Verlängerung und ohne Verzicht', () => {
    const f = vermieter('2026-11-10', '2010-01-01', { art: 'ausserordentlich_mit_frist', verzichtBis: '2027-10-31' });
    expect(f).toMatchObject({ fruehestesEnde: '2027-02-28', verlaengerungMonate: 0, verzicht: null, rechtsgrundlage: '§ 573d Abs. 2 BGB' });
  });
});

describe('Hilfen für die Dialoge', () => {
  it('Überlassung: Übergabe vor Mietbeginn', () => {
    expect(ueberlassungsbeginn({ uebergabe_datum: '2020-02-01', start_datum: '2020-01-01' })).toBe('2020-02-01');
    expect(ueberlassungsbeginn({ uebergabe_datum: null, start_datum: '2020-01-01' })).toBe('2020-01-01');
    expect(ueberlassungsbeginn({})).toBeNull();
  });

  it('ein Datumsfeld folgt der Vorgabe, bis es von Hand geändert wurde', () => {
    expect(folgtVorgabe('', null, '2027-02-28')).toBe('2027-02-28');
    expect(folgtVorgabe('2027-02-28', '2027-02-28', '2027-03-31')).toBe('2027-03-31');
    expect(folgtVorgabe('2027-06-30', '2027-02-28', '2027-03-31')).toBe('2027-06-30');
    expect(folgtVorgabe('2027-06-30', '2027-02-28', null)).toBe('2027-06-30');
  });

  it('lehnt ungültige Daten ab', () => {
    expect(() => fruehestesVertragsende({ mietart: 'wohnraum', kuendigender: 'mieter', zugang: '2026-02-30' })).toThrow();
    expect(() => pruefeVertragsende('', { mietart: 'wohnraum', kuendigender: 'mieter', zugang: '2026-11-10' })).toThrow();
  });
});
