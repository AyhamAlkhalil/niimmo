import { describe, expect, it } from 'vitest';
import {
  berechneNebenkostenabrechnung,
  type AbrechnungsEingabe,
  type VertragFuerAbrechnung,
} from '../../supabase/functions/_shared/nebenkostenAbrechnung.ts';

// Zusammensetzung der Abrechnung aus Schritt 3 (seit 04.12.2026 in _shared, Claude rechnet damit). Die Bausteine haben
// eigene Tests; hier geht es darum, dass sie richtig zusammenspielen. Am 04.12.2026 gegen die alte Fassung in der
// Komponente über alle 13 Objekte und 2024–2026 nachgerechnet (351 Nutzungsperioden, keine Abweichung).

const art = (id: string, name: string, schluessel: string | null = null) => ({ id, name, verteilerschluessel_art: schluessel });

function vertrag(id: string, einheit: string, teil: Partial<VertragFuerAbrechnung> = {}): VertragFuerAbrechnung {
  return {
    id,
    einheit_id: einheit,
    kaltmiete: 500,
    betriebskosten: 100,
    start_datum: '2020-01-01',
    ende_datum: null,
    kuendigungsdatum: null,
    anzahl_personen: 2,
    mietvertrag_mieter: [{ mieter: { vorname: 'Anna', nachname: 'Muster', hauptmail: 'anna@example.org' } }],
    ...teil,
  };
}

function eingabe(teil: Partial<AbrechnungsEingabe> = {}): AbrechnungsEingabe {
  return {
    jahr: 2025,
    objekt: { strasse: 'Hauptstraße', hausnummer: '1', plz: '30159', ort: 'Hannover' },
    einheiten: [
      { id: 'e1', zaehler: '1', qm: 60, einheitentyp: 'Wohnung' },
      { id: 'e2', zaehler: '2', qm: 40, einheitentyp: 'Wohnung' },
      { id: 'g1', zaehler: 'G', qm: null, einheitentyp: 'Garage' },
    ],
    vertraege: [vertrag('v1', 'e1'), vertrag('v2', 'e2', { start_datum: '2025-07-01', anzahl_personen: 1 })],
    kostenpositionen: [
      { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 1000, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Gartenpflege') },
    ],
    verbrauch: [],
    verlauf: [],
    mietkonto: [],
    festgestellt: [],
    erhoehungen: [],
    heute: new Date(2026, 5, 1),
    ...teil,
  };
}

const summe = (werte: number[]) => Math.round(werte.reduce((s, w) => s + w, 0) * 100) / 100;

describe('berechneNebenkostenabrechnung', () => {
  it('führt den Leerstand als eigene Zeile, Garagen tragen nichts, die Anteile ergeben genau die Kosten', () => {
    const r = berechneNebenkostenabrechnung(eingabe());
    // e1 ganzjährig, e2 Leerstand bis 30.06. und Vertrag ab 01.07.; die Garage fehlt
    expect(r.einheiten.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(r.abrechnungen.map((a) => (a.isLeerstand ? `leer:${a.einheitId}` : a.mietvertragId))).toEqual(['v1', 'v2', 'leer:e2']);
    const anteile = r.abrechnungen.map((a) => a.kostenAnteilGesamt);
    expect(summe(anteile)).toBe(1000);
    // Fläche 60 von 100 m² ganzjährig: 600 €; e2 je halbes Jahr 40 % ≈ 200 € (181 von 365 Tagen leer)
    expect(anteile[0]).toBe(600);
    expect(r.abrechnungen[2].kostenAnteilGesamt).toBeCloseTo((400 * 181) / 365, 1);
    expect(r.sperrgruende).toEqual([]);
  });

  it('meldet, ob eine Kostenart nach Personen verteilt wird (Schritt 3 nennt nur dann Personentage im Schriftstück)', () => {
    // Ging beim Herauslösen am 04.12.2026 verloren: Schritt 3 las die Variable weiter, das PDF wäre gescheitert
    expect(berechneNebenkostenabrechnung(eingabe()).personenSchluesselAktiv).toBe(false);
    const r = berechneNebenkostenabrechnung(
      eingabe({
        kostenpositionen: [
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 300, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Wasserversorgung') },
        ],
      })
    );
    expect(r.personenSchluesselAktiv).toBe(true);
  });

  it('rechnet die Vorauszahlung monatsgenau und den Saldo als Kosten minus Vorauszahlung', () => {
    const r = berechneNebenkostenabrechnung(eingabe());
    const v2 = r.abrechnungen.find((a) => a.mietvertragId === 'v2')!;
    expect(v2.vorauszahlungenGesamt).toBe(600);
    expect(v2.anzahlMonate).toBe(6);
    expect(v2.saldo).toBeCloseTo(v2.kostenAnteilGesamt - 600, 2);
    expect(v2.mieterEmails).toEqual(['anna@example.org']);
    expect(v2.empfaengerAdresse).toEqual(['Hauptstraße 1', '30159 Hannover']);
  });

  it('mindert die Kosten um Gutschriften und legt eine Art mit überwiegender Gutschrift nicht um', () => {
    const r = berechneNebenkostenabrechnung(
      eingabe({
        kostenpositionen: [
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 1000, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Gartenpflege') },
          { zeitraum_von: '2025-03-01', zeitraum_bis: '2025-03-01', gesamtbetrag: -200, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Gartenpflege') },
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 50, ist_umlagefaehig: true, nebenkostenart: art('a2', 'Entwässerung') },
          { zeitraum_von: '2025-06-01', zeitraum_bis: '2025-06-01', gesamtbetrag: -80, ist_umlagefaehig: true, nebenkostenart: art('a2', 'Entwässerung') },
        ],
      })
    );
    expect(r.kostenProKategorie.get('gartenpflege')).toMatchObject({ total: 800, gutschriften: -200 });
    expect(r.negativeKostenarten.map((k) => k.kategorieId)).toEqual(['entwaesserung']);
    expect(r.gesamtkostenUmlagefaehig).toBe(800);
  });

  it('lässt den Anteil einer Art, die der Vertrag nicht umlegt, beim Vermieter', () => {
    const r = berechneNebenkostenabrechnung(
      eingabe({
        vertraege: [
          vertrag('v1', 'e1', { betriebskosten_positionen: [{ nummer: '2.10', umgelegt: false }] }),
          vertrag('v2', 'e2', { start_datum: '2025-07-01' }),
        ],
      })
    );
    const v1 = r.abrechnungen.find((a) => a.mietvertragId === 'v1')!;
    expect(v1.kostenAnteilGesamt).toBe(0);
    expect(v1.nichtUmgelegt).toBe(600);
  });

  it('rechnet Pauschalmieten nicht ab und nennt Positionen ohne Kostenart, ohne sie umzulegen', () => {
    const r = berechneNebenkostenabrechnung(
      eingabe({
        vertraege: [vertrag('v1', 'e1', { betriebskosten_modus: 'pauschale' }), vertrag('v2', 'e2')],
        kostenpositionen: [
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 1000, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Gartenpflege') },
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 24, ist_umlagefaehig: true, nebenkostenart: null },
        ],
      })
    );
    const v1 = r.abrechnungen.find((a) => a.mietvertragId === 'v1')!;
    expect(v1.ohneAbrechnung).toBe('pauschale');
    expect(v1.vorauszahlungenGesamt).toBe(0);
    expect(r.ohneKostenartKosten).toBe(24);
    expect(r.gesamtkostenUmlagefaehig).toBe(1000);
  });

  it('sperrt bei laufendem Jahr, fehlender Personenzahl, fehlender Fläche, Überschneidung und Ladefehlern', () => {
    const r = berechneNebenkostenabrechnung(
      eingabe({
        heute: new Date(2025, 10, 1),
        einheiten: [
          { id: 'e1', zaehler: '1', qm: 60, einheitentyp: 'Wohnung' },
          { id: 'e2', zaehler: '2', qm: null, einheitentyp: 'Wohnung' },
        ],
        vertraege: [
          vertrag('v1', 'e1', { anzahl_personen: null }),
          vertrag('v3', 'e1', { start_datum: '2025-06-01' }),
          vertrag('v2', 'e2', { start_datum: '2025-07-01' }),
        ],
        kostenpositionen: [
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 300, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Wasserversorgung') },
          { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 1000, ist_umlagefaehig: true, nebenkostenart: art('a2', 'Gartenpflege') },
        ],
        ladefehler: { mietkonto: true },
      })
    );
    expect(r.sperrgruende.some((g) => g.includes('Monatsmieten im Mietkonto'))).toBe(true);
    expect(r.sperrgruende.some((g) => g.includes('Das Jahr 2025 läuft noch'))).toBe(true);
    expect(r.sperrgruende.some((g) => g.startsWith('Personenzahl fehlt bei 1'))).toBe(true);
    expect(r.sperrgruende.some((g) => g.includes('Überschneidung'))).toBe(true);
    expect(r.sperrgruende.some((g) => g === 'Wohnfläche fehlt bei 1 Einheit(en): Einheit 2')).toBe(true);
  });

  it('sperrt nach Verbrauch, solange eine Periode keinen Wert hat, und verteilt mit allen Werten nach Verbrauch', () => {
    const basis = eingabe({
      kostenpositionen: [
        { zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', gesamtbetrag: 900, ist_umlagefaehig: true, nebenkostenart: art('a1', 'Wasserversorgung', 'verbrauch') },
      ],
    });
    const offen = berechneNebenkostenabrechnung(basis);
    expect(offen.sperrgruende.some((g) => g.includes('Verbrauch fehlt bei 3 von 3'))).toBe(true);

    const z = (einheit: string, vertragId: string | null, von: string, bis: string, verbrauch: number) => ({
      kategorie: 'wasserversorgung', einheit_id: einheit, mietvertrag_id: vertragId, zeitraum_von: von, zeitraum_bis: bis, verbrauch,
    });
    const voll = berechneNebenkostenabrechnung({
      ...basis,
      verbrauch: [z('e1', 'v1', '2025-01-01', '2025-12-31', 60), z('e2', 'v2', '2025-07-01', '2025-12-31', 20), z('e2', null, '2025-01-01', '2025-06-30', 10)],
    });
    expect(voll.sperrgruende).toEqual([]);
    expect(voll.abrechnungen.map((a) => a.kostenAnteilGesamt)).toEqual([600, 200, 100]);
  });

  // 17.12.2026: Die Abrechnung geht an die Korrespondenzanschrift am Briefdatum — ausgezogene Mieter bekamen sie
  // vorher an die Mietsache, sofern niemand den Freitext „Neue Anschrift“ am Vertrag gepflegt hatte
  it('adressiert ausgezogene Mieter an ihre neue Anschrift und markiert eine fehlende', () => {
    const mieter = (id: string) => [{ mieter: { id, vorname: 'Anna', nachname: 'Muster', hauptmail: null } }];
    const vertraege = [
      vertrag('v1', 'e1', { ende_datum: '2025-06-30', mietvertrag_mieter: mieter('m1') }),
      vertrag('v2', 'e2', { ende_datum: '2025-08-31', mietvertrag_mieter: mieter('m2') }),
    ];
    const r = berechneNebenkostenabrechnung(eingabe({
      vertraege,
      briefdatum: '2026-06-01',
      korrespondenzanschriften: [
        { mieter_id: 'm1', gueltig_ab: '2025-07-01', strasse: 'Ringstraße 1', plz: '1010', ort: 'Wien', land: 'AT' },
      ],
    }));
    const v1 = r.abrechnungen.find((a) => a.mietvertragId === 'v1')!;
    const v2 = r.abrechnungen.find((a) => a.mietvertragId === 'v2')!;
    expect(v1.empfaengerAdresse).toEqual(['Ringstraße 1', '1010 Wien', 'ÖSTERREICH']);
    expect(v1.empfaenger).toMatchObject({ quelle: 'korrespondenz', fehlt: false });
    // Ohne neue Anschrift: die Mietsache als letzte bekannte Anschrift, aber deutlich als fehlend markiert
    expect(v2.empfaengerAdresse).toEqual(['Hauptstraße 1', '30159 Hannover']);
    expect(v2.empfaenger).toMatchObject({ quelle: 'mietsache', fehlt: true, ausgezogen: true });
    // Leerstand hat keinen Empfänger
    expect(r.abrechnungen.filter((a) => a.isLeerstand).every((a) => a.empfaenger === null)).toBe(true);
  });

  it('eine Anschrift, die erst nach dem Briefdatum gilt, ändert eine schon erstellte Abrechnung nicht', () => {
    const v = vertrag('v1', 'e1', { ende_datum: '2025-06-30', mietvertrag_mieter: [{ mieter: { id: 'm1', vorname: 'A', nachname: 'B', hauptmail: null } }] });
    const anschriften = [{ mieter_id: 'm1', gueltig_ab: '2026-07-01', strasse: 'Weg 1', plz: '29221', ort: 'Celle', land: 'DE' }];
    const damals = berechneNebenkostenabrechnung(eingabe({ vertraege: [v], briefdatum: '2026-06-01', korrespondenzanschriften: anschriften }));
    expect(damals.abrechnungen[0].empfaengerAdresse).toEqual(['Hauptstraße 1', '30159 Hannover']);
    const spaeter = berechneNebenkostenabrechnung(eingabe({ vertraege: [v], briefdatum: '2026-07-01', korrespondenzanschriften: anschriften }));
    expect(spaeter.abrechnungen[0].empfaengerAdresse).toEqual(['Weg 1', '29221 Celle']);
  });

  it('sperrt, wenn die Korrespondenzanschriften nicht geladen werden konnten', () => {
    const r = berechneNebenkostenabrechnung(eingabe({ ladefehler: { korrespondenz: true } }));
    expect(r.sperrgruende.join(' ')).toMatch(/Korrespondenzanschriften der Mieter konnten nicht geladen werden/);
  });
});
