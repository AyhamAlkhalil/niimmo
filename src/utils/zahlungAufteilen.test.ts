import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  abrechnungsHinweis,
  erlaubteKategorien,
  istDatum,
  kostenartenMoeglich,
  kostenartFuerObjekt,
  kostenVorzeichen,
  kostenRest,
  mitKategorie,
  mitZiel,
  neueKostenposition,
  pruefeTeile,
  restBetrag,
  restTeil,
  summeTeile,
  teilAusZahlung,
  teileFuerDatenbank,
  teileKopie,
  type Teil,
} from './zahlungAufteilen';

/**
 * Zahlung aufteilen (17.12.2026): Regeln für Dialog und Claude. Die DB-Funktionen prüfen dasselbe noch einmal (der
 * Integrationstest gegen die Live-DB lief vor dem Einspielen in einer zurückgerollten Transaktion); hier die Regeln der
 * Oberfläche und der Abgleich mit dem SQL-Wortlaut.
 */

const teil = (t: Partial<Teil> = {}): Teil => ({
  id: 't1',
  betrag: -100,
  mietvertrag_id: null,
  immobilie_id: 'o1',
  kategorie: 'Nebenkosten',
  zugeordneter_monat: null,
  notiz: null,
  beleg_dokument_id: null,
  kostenpositionen: [],
  ...t,
});

const kp = (k: Partial<Teil['kostenpositionen'][number]> = {}) => ({
  id: 'k1',
  nebenkostenart_id: 'a1',
  neue_kostenart: null,
  betrag: 40,
  zeitraum_von: '2025-01-01',
  zeitraum_bis: '2025-12-31',
  bezeichnung: null,
  ...k,
});

describe('Beträge', () => {
  it('rechnet in Cent, ohne Gleitkommareste', () => {
    expect(summeTeile([{ betrag: 0.1 }, { betrag: 0.2 }])).toBe(0.3);
    expect(restBetrag(-1418.32, [{ betrag: -709.16 }, { betrag: -10 }])).toBe(-699.16);
    expect(restBetrag(100, [{ betrag: 33.33 }, { betrag: 33.33 }, { betrag: 33.34 }])).toBe(0);
  });

  it('kennt den noch nicht verteilten Rest eines Teils und das Vorzeichen der Kosten', () => {
    expect(kostenRest(teil({ kostenpositionen: [kp({ betrag: 40 }), kp({ id: 'k2', betrag: 35.5 })] }))).toBe(24.5);
    // Ausgabe (Buchung negativ) = positive Kosten, Gutschrift = negative Kosten (wie Schritt 1 der Abrechnung)
    expect(kostenVorzeichen(-100)).toBe(1);
    expect(kostenVorzeichen(100)).toBe(-1);
  });
});

describe('Ziel und Kategorie', () => {
  it('lässt am Vertrag nur Vertragskategorien, am Objekt nur Objektkategorien und Ignorieren zu', () => {
    expect(erlaubteKategorien('vertrag')).toEqual(['Miete', 'Mietkaution', 'Rücklastschrift', 'Betriebskostenabrechnung']);
    expect(erlaubteKategorien('objekt')).toEqual(['Nebenkosten', 'Nichtmiete', 'Ignorieren']);
    expect(erlaubteKategorien('ohne')).toContain('Ignorieren');
  });

  it('erlaubt Kostenarten nur mit Objekt: Ausgabe unter Nebenkosten oder Nichtmiete, Gutschrift nur unter Nebenkosten', () => {
    expect(kostenartenMoeglich(teil())).toBe(true);
    expect(kostenartenMoeglich(teil({ kategorie: 'Nichtmiete' }))).toBe(true);
    expect(kostenartenMoeglich(teil({ kategorie: 'Nichtmiete', betrag: 50 }))).toBe(false);
    expect(kostenartenMoeglich(teil({ betrag: 50 }))).toBe(true);
    expect(kostenartenMoeglich(teil({ immobilie_id: null }))).toBe(false);
    expect(kostenartenMoeglich(teil({ kategorie: 'Ignorieren' }))).toBe(false);
  });

  it('passt beim Zielwechsel die Kategorie an und verwirft Kostenarten eines anderen Objekts', () => {
    const mitKosten = teil({ kostenpositionen: [kp()] });
    const amVertrag = mitZiel(mitKosten, 'vertrag', 'v1');
    expect(amVertrag).toMatchObject({ mietvertrag_id: 'v1', immobilie_id: null, kategorie: 'Miete', kostenpositionen: [] });
    expect(mitZiel(mitKosten, 'objekt', 'o1').kostenpositionen).toHaveLength(1);
    expect(mitZiel(mitKosten, 'objekt', 'o2').kostenpositionen).toHaveLength(0);
    expect(mitZiel(teil({ mietvertrag_id: 'v1', immobilie_id: null, kategorie: 'Miete', betrag: 50 }), 'objekt', 'o1').kategorie).toBe('Nebenkosten');
  });

  it('hängt beim Wechsel auf eine Objektkategorie den Teil an das Objekt des Vertrags (wie der Kategorie-Editor)', () => {
    const t = teil({ mietvertrag_id: 'v1', immobilie_id: null, kategorie: 'Miete' });
    expect(mitKategorie(t, 'Nichtmiete', 'o9')).toMatchObject({ mietvertrag_id: null, immobilie_id: 'o9', kategorie: 'Nichtmiete' });
    expect(mitKategorie(t, 'Ignorieren')).toMatchObject({ mietvertrag_id: null, kategorie: 'Ignorieren' });
    expect(mitKategorie(teil(), 'Miete')).toMatchObject({ immobilie_id: null, kategorie: 'Miete' });
  });
});

describe('pruefeTeile', () => {
  it('nimmt eine stimmige Aufteilung auf zwei Objekte und eine Kostenart an', () => {
    const teile = [
      teil({ id: 'a', betrag: -60, kostenpositionen: [kp({ betrag: 60 })] }),
      teil({ id: 'b', betrag: -40, immobilie_id: 'o2', kategorie: 'Nichtmiete' }),
    ];
    expect(pruefeTeile(-100, teile, { bearbeiten: false })).toEqual([]);
  });

  it('meldet eine falsche Summe mit fehlendem bzw. zu viel Betrag, aber erst wenn sonst alles stimmt', () => {
    expect(pruefeTeile(-100, [teil({ betrag: -90 })], { bearbeiten: false })).toEqual([
      'Die Teile ergeben -90.00 €, die Zahlung lautet auf -100.00 € (fehlen: 10.00 €).',
    ]);
    expect(pruefeTeile(-100, [teil({ betrag: -110 })], { bearbeiten: false })[0]).toMatch(/zu viel: 10\.00 €/);
    expect(pruefeTeile(-100, [teil({ betrag: -90, kategorie: 'Miete' })], { bearbeiten: false })).not.toContainEqual(
      expect.stringMatching(/Die Teile ergeben/),
    );
  });

  it('prüft Vorzeichen, Cent, Ziel, Kategorie, Monat, Kennungen und Größen wie die Datenbank', () => {
    const fehler = pruefeTeile(-100, [
      teil({ id: 'a', betrag: 5 }),
      teil({ id: 'a', betrag: -1.005, mietvertrag_id: 'v1', kategorie: 'Nebenkosten' }),
      teil({ id: 'c', betrag: -2e9, immobilie_id: 'o1', kategorie: 'Miete', zugeordneter_monat: '2025-13' }),
      teil({ id: 'd', betrag: -1, notiz: 'x'.repeat(501) }),
    ], { bearbeiten: false });
    expect(fehler).toEqual(expect.arrayContaining([
      'Teil 1: Der Betrag muss wie die Zahlung negativ (Ausgang) sein.',
      'Teil 2: doppelte Kennung.',
      'Teil 2: Betrag mit mehr als zwei Nachkommastellen.',
      'Teil 2: entweder Vertrag oder Objekt, nicht beides.',
      'Teil 3: Betrag zu groß.',
      'Teil 3: „Miete“ gehört an einen Mietvertrag, nicht an ein Objekt.',
      'Teil 3: Monat im Format JJJJ-MM angeben.',
      'Teil 4: Notiz höchstens 500 Zeichen.',
    ]));
  });

  it('prüft Kostenarten: Betrag, Art, gültiger Zeitraum, nicht mehr als der Teil', () => {
    const fehler = pruefeTeile(-100, [
      teil({
        betrag: -100,
        kostenpositionen: [
          kp({ betrag: 0 }),
          kp({ id: 'k2', nebenkostenart_id: null, neue_kostenart: null }),
          kp({ id: 'k3', zeitraum_von: '2025-02-30' }),
          kp({ id: 'k4', zeitraum_von: '2025-12-31', zeitraum_bis: '2025-01-01', betrag: 90 }),
        ],
      }),
    ], { bearbeiten: false });
    expect(fehler).toEqual(expect.arrayContaining([
      'Teil 1, Kostenart 1: Betrag ohne Vorzeichen und größer 0 angeben.',
      'Teil 1, Kostenart 2: Kostenart fehlt.',
      'Teil 1, Kostenart 3: Leistungszeitraum fehlt oder ist kein gültiges Datum.',
      'Teil 1, Kostenart 4: Der Zeitraum endet vor seinem Beginn.',
      'Teil 1: Den Kostenarten ist mehr zugeordnet als der Teilbetrag (70.00 € zu viel).',
    ]));
    expect(pruefeTeile(-100, [teil({ immobilie_id: null, kategorie: 'Ignorieren', kostenpositionen: [kp()] })], { bearbeiten: false })[0])
      .toMatch(/Kostenarten nur für eine Ausgabe/);
  });

  it('verlangt beim Bearbeiten mindestens zwei Teile (zusammenführen heißt aufheben)', () => {
    expect(pruefeTeile(-100, [teil()], { bearbeiten: true })[0]).toMatch(/mindestens zwei Teile/);
    expect(pruefeTeile(-100, [teil()], { bearbeiten: false })).toEqual([]);
  });

  it('erkennt echte Kalendertage', () => {
    expect(istDatum('2024-02-29')).toBe(true);
    expect(istDatum('2025-02-29')).toBe(false);
    expect(istDatum('2025-1-01')).toBe(false);
    expect(istDatum(null)).toBe(false);
  });

  it('hat dieselben Meldungen wie die DB-Funktion', () => {
    const sql = readFileSync('supabase/migrations/20261217100000_zahlung_aufteilen.sql', 'utf-8');
    for (const text of [
      ': Betrag fehlt oder ist 0.',
      ': Betrag zu groß.',
      ': Betrag mit mehr als zwei Nachkommastellen.',
      ': entweder Vertrag oder Objekt, nicht beides.',
      ': Kategorie fehlt oder ist unbekannt.',
      ': Monat im Format JJJJ-MM angeben.',
      ': Notiz höchstens 500 Zeichen.',
      ': höchstens 20 Kostenarten.',
      ': ohne Kennung.',
      ': doppelte Kennung.',
      ': Betrag ohne Vorzeichen und größer 0 angeben.',
      ': Kostenart fehlt.',
      ': Bezeichnung höchstens 200 Zeichen.',
      ': Leistungszeitraum fehlt oder ist kein gültiges Datum.',
      ': Der Zeitraum endet vor seinem Beginn.',
      'Eine Aufteilung hat mindestens zwei Teile. Zum Zusammenführen die Aufteilung aufheben.',
      'Kostenarten nur für eine Ausgabe (Nebenkosten oder Nichtmiete) oder eine Gutschrift (Nebenkosten) mit Objekt.',
    ]) {
      expect(sql, text).toContain(text);
    }
  });
});

describe('Vorbelegung und Eingabe der Datenbank', () => {
  it('liest eine Zahlung samt Kostenpositionen als Teil, Beträge ohne Vorzeichen', () => {
    const t = teilAusZahlung(
      { id: 'z1', betrag: -120, mietvertrag_id: null, immobilie_id: 'o1', kategorie: 'Nebenkosten', zugeordneter_monat: '2025-06', buchungsdatum: '2025-06-03' },
      [
        { id: 'k1', zahlung_id: 'z1', nebenkostenart_id: 'a1', gesamtbetrag: 120, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', bezeichnung: 'Wasser' },
        { id: 'k9', zahlung_id: 'andere', nebenkostenart_id: 'a1', gesamtbetrag: 5, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', bezeichnung: null },
      ],
    );
    expect(t.kostenpositionen).toEqual([expect.objectContaining({ id: 'k1', betrag: 120, bezeichnung: 'Wasser' })]);
    expect(t.zugeordneter_monat).toBe('2025-06');
  });

  it('löst „Ignorieren“ am Vertrag aus alten Aufteilungen vom Vertrag und hält Vertrag oder Objekt, nie beides', () => {
    expect(teilAusZahlung({ id: 'z', betrag: 5, mietvertrag_id: 'v1', immobilie_id: null, kategorie: 'Ignorieren', zugeordneter_monat: null, buchungsdatum: '2025-01-02' }, []))
      .toMatchObject({ mietvertrag_id: null, immobilie_id: null, kategorie: 'Ignorieren' });
    expect(teilAusZahlung({ id: 'z', betrag: 5, mietvertrag_id: 'v1', immobilie_id: 'o1', kategorie: 'Miete', zugeordneter_monat: null, buchungsdatum: '2025-01-02' }, []))
      .toMatchObject({ mietvertrag_id: 'v1', immobilie_id: null });
  });

  it('legt den Rest wie den letzten Teil an und eine neue Kostenposition mit dem offenen Betrag im Jahr der Buchung', () => {
    const r = restTeil('neu', 500, [teil({ id: 'a', betrag: 380, mietvertrag_id: 'v1', immobilie_id: null, kategorie: 'Miete', zugeordneter_monat: '2025-05' })]);
    expect(r).toMatchObject({ id: 'neu', betrag: 120, mietvertrag_id: 'v1', kategorie: 'Miete', zugeordneter_monat: '2025-05' });
    const k = neueKostenposition(teil({ kostenpositionen: [kp({ betrag: 40 })] }), '2025-03-01');
    expect(k).toMatchObject({ betrag: 60, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', nebenkostenart_id: null });
    const kopie = teileKopie([teil({ kostenpositionen: [kp()] })]);
    kopie[0].kostenpositionen[0].betrag = 1;
    expect(kp().betrag).toBe(40);
  });

  it('findet die Art des Objekts über die BetrKV-Zuordnung oder legt sie mit dem Schlüssel der Kundenvorgabe an', () => {
    const arten = [{ id: 'a-w', name: 'Wasserversorgung' }, { id: 'a-x', name: 'Hausreinigung Firma X' }];
    expect(kostenartFuerObjekt('wasserversorgung', arten)).toEqual({ nebenkostenart_id: 'a-w', neue_kostenart: null, name: 'Wasserversorgung' });
    expect(kostenartFuerObjekt('a-x', arten)).toMatchObject({ nebenkostenart_id: 'a-x' });
    expect(kostenartFuerObjekt('hausreinigung firma x', arten)).toMatchObject({ nebenkostenart_id: 'a-x' });
    expect(kostenartFuerObjekt('Grundsteuer', arten)).toEqual({
      nebenkostenart_id: null,
      neue_kostenart: { name: 'Grundsteuer', ist_umlagefaehig: true, verteilerschluessel_art: 'gleich' },
      name: 'Grundsteuer',
    });
    expect(kostenartFuerObjekt('reparaturen', [])?.neue_kostenart).toMatchObject({ ist_umlagefaehig: false });
    expect(kostenartFuerObjekt('Fantasie', arten)).toBeNull();
  });

  it('gibt der Datenbank Cent-Beträge, leere Texte als null und eine neue Art nur ohne vorhandene', () => {
    const [t] = teileFuerDatenbank([
      teil({
        betrag: -100.004 as number,
        notiz: '  ',
        kostenpositionen: [kp({ nebenkostenart_id: 'a1', neue_kostenart: { name: 'X', ist_umlagefaehig: true, verteilerschluessel_art: 'qm' }, bezeichnung: ' ' })],
      }),
    ]);
    expect(t).toMatchObject({ betrag: -100, notiz: null, beleg_dokument_id: null });
    expect((t.kostenpositionen as Record<string, unknown>[])[0]).toMatchObject({ neue_kostenart: null, bezeichnung: null });
  });

  it('nennt berührte Abrechnungen mit Jahren und sagt, dass sie nicht von selbst geändert werden', () => {
    expect(abrechnungsHinweis([])).toBeNull();
    const h = abrechnungsHinweis([
      { abrechnung_id: 'b1', mietvertrag_id: 'v1', objekt_id: 'o1', abrechnungsjahr: 2025, stand: 'erstellt' },
      { abrechnung_id: 'b2', mietvertrag_id: 'v2', objekt_id: 'o1', abrechnungsjahr: 2024, stand: 'versandt' },
    ]);
    expect(h).toMatch(/2 Betriebskostenabrechnungen \(2024, 2025\)/);
    expect(h).toMatch(/nicht automatisch geändert/);
  });
});
