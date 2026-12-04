import { describe, expect, it } from 'vitest';
import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import type { Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { jahreAus, kostenJeArtImJahr, offeneAusgaben, veraenderung } from '../../../supabase/functions/mcp/werkzeuge/nebenkosten.ts';

// Betriebskosten für Claude (04.12.2026). Die Rechnung selbst prüft nebenkostenAbrechnung.test.ts; hier geht es um
// Laden, Ausgabe, Auswertung und darum, dass keine Kontaktdaten herausgehen.

const O1 = '11111111-1111-4111-8111-111111111111';
const STICHTAG = new Date(2026, 11, 4, 12);

const art = (id: string, name: string, schluessel: string | null = null, umlagefaehig = true) => ({
  id, name, verteilerschluessel_art: schluessel, ist_umlagefaehig: umlagefaehig,
});
const position = (id: string, von: string, bis: string, betrag: number, nk: ReturnType<typeof art> | null, teil: Record<string, unknown> = {}) => ({
  id, zahlung_id: null, nebenkostenart_id: nk?.id ?? null, bezeichnung: null, quelle: 'manuell', gesamtbetrag: String(betrag),
  zeitraum_von: von, zeitraum_bis: bis, ist_umlagefaehig: nk?.ist_umlagefaehig ?? true, nebenkostenart: nk, ...teil,
});

const GARTEN = art('a1', 'Gartenpflege');
const GRUND = art('a2', 'Grundsteuer');
const REPARATUR = art('a3', 'Reparaturen', null, false);

const TABELLEN: Record<string, unknown[]> = {
  immobilien: [{ id: O1, name: 'Objekt Test', adresse: null, strasse: 'Hauptstraße', hausnummer: '1', plz: '30159', ort: 'Hannover' }],
  einheiten: [
    { id: 'e1', zaehler: '1', qm: 60, einheitentyp: 'Wohnung' },
    { id: 'e2', zaehler: '2', qm: 40, einheitentyp: 'Wohnung' },
  ],
  mietvertrag: [
    {
      id: 'v1', einheit_id: 'e1', kaltmiete: 500, betriebskosten: 100, start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
      anzahl_personen: 2, betriebskosten_modus: null, betriebskosten_positionen: null,
      mietvertrag_mieter: [{ mieter: { vorname: 'Anna', nachname: 'Muster', hauptmail: 'anna@example.org' } }],
    },
    {
      id: 'v2', einheit_id: 'e2', kaltmiete: 400, betriebskosten: 50, start_datum: '2025-07-01', ende_datum: null, kuendigungsdatum: null,
      anzahl_personen: 1, betriebskosten_modus: null, betriebskosten_positionen: null, mietvertrag_mieter: [],
    },
  ],
  kostenpositionen: [
    position('k1', '2024-01-01', '2024-12-31', 800, GARTEN),
    position('k2', '2025-01-01', '2025-12-31', 1000, GARTEN),
    position('k3', '2024-01-01', '2024-12-31', 300, GRUND),
    position('k4', '2025-07-01', '2026-06-30', 730, art('a4', 'Heizkosten')),
    position('k5', '2025-03-01', '2025-03-01', 450, REPARATUR),
  ],
};

/** Attrappe: liefert je Tabelle die Zeilen; Filter wertet sie nur für die Abfragen aus, auf die es hier ankommt */
function db(zusatz: Record<string, unknown[]> = {}) {
  const daten = { ...TABELLEN, ...zusatz };
  const from = (tabelle: string) => {
    const filter: [string, string, unknown][] = [];
    const b: Record<string, unknown> = {};
    const f = (op: string) => (k: string, v?: unknown) => (filter.push([op, k, v]), b);
    Object.assign(b, {
      select: () => b, eq: f('eq'), in: f('in'), is: f('is'), gte: f('gte'), lte: f('lte'), or: f('or'), not: f('not'),
      order: () => b, limit: () => b, range: () => b,
      maybeSingle: () => ({ then: (ok: (x: unknown) => unknown) => Promise.resolve({ data: (daten[tabelle] ?? [])[0] ?? null, error: null }).then(ok) }),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => {
        let zeilen = daten[tabelle] ?? [];
        for (const [op, k, v] of filter) {
          if (op === 'in' && k === 'zahlung_id') zeilen = zeilen.filter((z) => (v as string[]).includes((z as { zahlung_id: string }).zahlung_id));
        }
        return Promise.resolve({ data: zeilen, error: null }).then(ok, fehler);
      },
    });
    return b;
  };
  return { from };
}

const ctx = (d: unknown): Kontext => ({ db: d, benutzerId: 'u1', rollen: new Set(['admin']), heute: '2026-12-04', stichtag: STICHTAG });
const werkzeug = (name: string) => WERKZEUGE.find((w) => w.name === name)!;

describe('Betriebskosten-Werkzeuge', () => {
  it('sind nur für Admins und schreiben nicht', () => {
    for (const name of ['nebenkostenarten_auflisten', 'nebenkosten_kostenpositionen', 'nebenkosten_ausgaben_offen', 'nebenkostenabrechnung_berechnen', 'nebenkosten_auswertung']) {
      expect(werkzeug(name).rollen).toEqual(['admin']);
      expect(werkzeug(name).schreibt).toBe(false);
    }
  });

  it('berechnet die Abrechnung wie Schritt 3 und gibt keine Mailadressen oder Anschriften heraus', async () => {
    const r = (await werkzeug('nebenkostenabrechnung_berechnen').ausfuehren({ immobilie_id: O1, jahr: 2025 }, ctx(db()))) as {
      kosten_umlagefaehig: number;
      abrechenbar: boolean;
      zeilen: { art: string; mietvertrag_id: string | null; kostenanteil: number; vorauszahlungen: number; saldo: number | null; mieter: string[] | null }[];
      summen: { leerstand_traegt_vermieter: number };
    };
    // Garten 1000 + Heizung 730 × 184/365 (Juli–Dezember)
    expect(r.kosten_umlagefaehig).toBe(1368);
    expect(r.abrechenbar).toBe(true);
    const v1 = r.zeilen.find((z) => z.mietvertrag_id === 'v1')!;
    expect(v1.mieter).toEqual(['Anna Muster']);
    expect(v1.vorauszahlungen).toBe(1200);
    expect(v1.saldo).toBe(Math.round((v1.kostenanteil - 1200) * 100) / 100);
    const summe = r.zeilen.reduce((s, z) => s + z.kostenanteil, 0);
    expect(Math.round(summe * 100) / 100).toBe(1368);
    expect(r.summen.leerstand_traegt_vermieter).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toContain('@');
    expect(JSON.stringify(r)).not.toContain('Hauptstraße');
  });

  it('wertet Jahre aus: € je m², Vorjahresvergleich, weggefallene Kostenart, nicht umlagefähige Kosten', async () => {
    const r = (await werkzeug('nebenkosten_auswertung').ausfuehren({ immobilie_id: O1, jahr_von: 2025, jahr_bis: 2025 }, ctx(db()))) as {
      objekte: { jahre: { kosten_umlagefaehig: number; kosten_nicht_umlagefaehig: number; kosten_umlagefaehig_je_qm: number; auffaellig: string[]; kostenarten: { kategorie: string; je_qm: number | null; veraenderung: { prozent: number | null } | null }[] }[] }[];
    };
    const j = r.objekte[0].jahre[0];
    expect(j.kosten_umlagefaehig).toBe(1368);
    expect(j.kosten_nicht_umlagefaehig).toBe(450);
    expect(j.kosten_umlagefaehig_je_qm).toBe(13.68);
    const garten = j.kostenarten.find((k) => k.kategorie === 'gartenpflege')!;
    expect(garten.je_qm).toBe(10);
    expect(garten.veraenderung?.prozent).toBe(25);
    expect(j.auffaellig).toContain('2.10 Gartenpflege: +25 % zum Vorjahr (+200 €)');
    expect(j.auffaellig).toContain('2.1 Grundsteuer: im Vorjahr 300 €, in diesem Jahr keine Kosten erfasst');
  });

  it('nennt ohne Kosten oder bei gesperrter Abrechnung keine Salden — live wären es 115.835 € „Guthaben“ gewesen', async () => {
    const r = (await werkzeug('nebenkosten_auswertung').ausfuehren({ immobilie_id: O1, jahr_von: 2023, jahr_bis: 2026 }, ctx(db()))) as {
      objekte: { jahre: { jahr: number; guthaben: number | null; nachzahlungen: number | null; deckung_prozent: number | null; salden_hinweis: string | null }[] }[];
    };
    const [j2023, j2024, , j2026] = r.objekte[0].jahre;
    expect(j2023).toMatchObject({ guthaben: null, nachzahlungen: null, deckung_prozent: null });
    expect(j2023.salden_hinweis).toContain('Keine umlagefähigen Kosten');
    // 2024: Kosten erfasst, Jahr abgelaufen, nichts gesperrt — Salden belastbar
    expect(j2024.guthaben).not.toBeNull();
    expect(j2024.salden_hinweis).toBeNull();
    // 2026 läuft noch
    expect(j2026.guthaben).toBeNull();
    expect(j2026.salden_hinweis).toContain('gesperrt');
  });

  it('listet Kostenpositionen eines Jahres mit dem zeitanteiligen Betrag', async () => {
    const r = (await werkzeug('nebenkosten_kostenpositionen').ausfuehren({ immobilie_id: O1, jahr: 2026 }, ctx(db()))) as {
      kostenpositionen: { id: string; betrag: number; anteil_im_jahr: number }[];
      summe_im_jahr: number;
    };
    expect(r.kostenpositionen.map((k) => k.id)).toEqual(['k4']);
    expect(r.summe_im_jahr).toBe(Math.round((730 * 181) / 365 * 100) / 100);
  });

  it('zeigt offene Ausgaben mit Rest und KI-Vorschlag, ohne IBAN im Text', async () => {
    const zahlungen = [
      { id: 'z1', betrag: -500, buchungsdatum: '2025-04-01', verwendungszweck: 'Abschlag DE89370400440532013000', empfaengername: 'Stadtwerke', kategorie: 'Nebenkosten' },
      { id: 'z2', betrag: -200, buchungsdatum: '2025-05-01', verwendungszweck: 'Rechnung', empfaengername: 'Gärtner', kategorie: null },
      { id: 'z3', betrag: 80, buchungsdatum: '2025-06-01', verwendungszweck: 'Erstattung', empfaengername: 'Wasserverband', kategorie: 'Nebenkosten' },
      { id: 'z4', betrag: -900, buchungsdatum: '2025-06-01', verwendungszweck: 'Miete', empfaengername: 'x', kategorie: 'Miete' },
    ];
    const r = (await werkzeug('nebenkosten_ausgaben_offen').ausfuehren({ immobilie_id: O1 }, ctx(db({
      zahlungen,
      kostenpositionen: [{ zahlung_id: 'z1', gesamtbetrag: 300 }, { zahlung_id: 'z2', gesamtbetrag: 200 }],
      nebenkosten_klassifizierungen: [{ zahlung_id: 'z1', category: 'wasser', confidence: 'hoch', reasoning: 'Stadtwerke', is_betriebskosten: true }],
    })))) as { ausgaben: { zahlung_id: string; offen_als_kosten: number; verwendungszweck: string; art: string; ki_vorschlag: { kostenart: string } | null }[] };
    expect(r.ausgaben.map((a) => a.zahlung_id)).toEqual(['z1', 'z3']);
    expect(r.ausgaben[0]).toMatchObject({ offen_als_kosten: 200, verwendungszweck: 'Abschlag [IBAN]', ki_vorschlag: { kostenart: 'wasserversorgung' } });
    expect(r.ausgaben[1]).toMatchObject({ art: 'gutschrift', offen_als_kosten: -80 });
  });
});

describe('Hilfen der Auswertung', () => {
  it('rechnet jahresübergreifende Positionen anteilig und trennt nicht umlagefähige', () => {
    const arten = kostenJeArtImJahr(TABELLEN.kostenpositionen.map((p) => ({ ...(p as object), gesamtbetrag: Number((p as { gesamtbetrag: string }).gesamtbetrag) })) as never, 2025);
    expect(arten.find((a) => a.kategorie === 'heizkosten')?.kosten).toBe(368);
    expect(arten.find((a) => a.kategorie === 'reparaturen')).toMatchObject({ umlagefaehig: false, kosten: 450 });
    expect(arten.at(-1)?.umlagefaehig).toBe(false);
  });

  it('Veränderung ohne Vorjahr ist null, gegen 0 € ohne Prozent', () => {
    expect(veraenderung(100, undefined)).toBeNull();
    expect(veraenderung(100, 0)).toEqual({ euro: 100, prozent: null });
    expect(veraenderung(75, 100)).toEqual({ euro: -25, prozent: -25 });
  });

  it('nimmt standardmäßig das laufende und die zwei Jahre davor, höchstens zehn', () => {
    expect(jahreAus({}, '2026-12-04')).toEqual([2024, 2025, 2026]);
    expect(jahreAus({ jahr_bis: 2025 }, '2026-12-04')).toEqual([2023, 2024, 2025]);
    expect(() => jahreAus({ jahr_von: 2010, jahr_bis: 2025 }, '2026-12-04')).toThrow('zehn');
    expect(() => jahreAus({ jahr_von: 2026, jahr_bis: 2025 }, '2026-12-04')).toThrow('nach');
  });

  it('zählt eine voll verteilte Ausgabe nicht als offen', () => {
    const z = { id: 'z', betrag: -100, buchungsdatum: '2025-01-01', verwendungszweck: null, empfaengername: null, kategorie: null };
    expect(offeneAusgaben([z], new Map([['z', 100]]))).toEqual([]);
    expect(offeneAusgaben([z], new Map([['z', 99.99]]))).toEqual([]);
    expect(offeneAusgaben([z], new Map([['z', 60]]))[0].offen).toBe(40);
  });
});
