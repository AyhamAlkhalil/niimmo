import { describe, expect, it } from 'vitest';
import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { kategorieAusEingabe } from '../../../supabase/functions/mcp/werkzeuge/nebenkostenSchreiben.ts';

// Betriebskosten pflegen über Claude (04.12.2026). Die Attrappe hält die Tabellen im Speicher und wertet die Filter
// aus, die die Werkzeuge nutzen; jeder Schreibvorgang landet in `schreib`, damit die Tests sehen, was rausginge.

type Zeile = Record<string, unknown>;
interface Schreibvorgang {
  art: 'insert' | 'upsert' | 'update' | 'delete' | 'rpc';
  tabelle: string;
  zeilen: Zeile[];
  optionen?: unknown;
}

const O1 = 'o1';
const STICHTAG = new Date(2026, 11, 4, 12);

const art = (id: string, name: string, schluessel: string | null = null, umlagefaehig = true) => ({
  id, immobilie_id: O1, name, verteilerschluessel_art: schluessel, ist_umlagefaehig: umlagefaehig,
});
const GARTEN = art('a1', 'Gartenpflege', 'qm');
const WASSER = art('a2', 'Wasserversorgung', 'personen');
// Zweite Art derselben Kostenart (Altbestand: Name in Kleinschreibung)
const WASSER_ALT = art('a3', 'wasserversorgung', 'qm');

function position(id: string, von: string, bis: string, betrag: number, nk: ReturnType<typeof art> | null, teil: Zeile = {}): Zeile {
  return {
    id, immobilie_id: O1, zahlung_id: null, nebenkostenart_id: nk?.id ?? null, bezeichnung: null, quelle: 'manuell', erstellt_von: 'u0',
    gesamtbetrag: betrag, zeitraum_von: von, zeitraum_bis: bis, ist_umlagefaehig: nk?.ist_umlagefaehig ?? true,
    nebenkostenart: nk, ...teil,
  };
}

function grunddaten(): Record<string, Zeile[]> {
  // Tief kopiert: Die Attrappe ändert Zeilen an Ort und Stelle, die Arten stecken auch in den Positionen
  return structuredClone({
    immobilien: [{ id: O1, name: 'Objekt Test', adresse: null, strasse: 'Hauptstraße', hausnummer: '1', plz: '30159', ort: 'Hannover' }],
    einheiten: [
      { id: 'e1', immobilie_id: O1, zaehler: '1', qm: 60, einheitentyp: 'Wohnung' },
      { id: 'e2', immobilie_id: O1, zaehler: '2', qm: 40, einheitentyp: 'Wohnung' },
    ],
    mietvertrag: [
      {
        id: 'v1', einheit_id: 'e1', kaltmiete: 500, betriebskosten: 100, start_datum: '2020-01-01', ende_datum: null, kuendigungsdatum: null,
        anzahl_personen: 2, betriebskosten_modus: null, betriebskosten_positionen: null,
        mietvertrag_mieter: [{ mieter: { vorname: 'Anna', nachname: 'Muster' } }],
      },
      {
        id: 'v2', einheit_id: 'e2', kaltmiete: 400, betriebskosten: 50, start_datum: '2025-07-01', ende_datum: null, kuendigungsdatum: null,
        anzahl_personen: 1, betriebskosten_modus: null, betriebskosten_positionen: null,
        mietvertrag_mieter: [{ mieter: { vorname: 'Ben', nachname: 'Beispiel' } }],
      },
    ],
    nebenkostenarten: [GARTEN, WASSER, WASSER_ALT],
    kostenpositionen: [
      position('k1', '2025-01-01', '2025-12-31', 3000, GARTEN),
      position('k2', '2025-01-01', '2025-06-30', 600, WASSER, { zahlung_id: 'z9', quelle: 'zahlung' }),
      position('k3', '2025-07-01', '2025-12-31', 400, WASSER_ALT),
      position('k4', '2024-01-01', '2024-12-31', 999, WASSER),
      position('k5', '2025-03-01', '2025-03-01', -40, GARTEN, { zahlung_id: 'z3', quelle: 'zahlung' }),
    ],
    zahlungen: [
      { id: 'z1', betrag: -500, immobilie_id: O1, kategorie: 'Nichtmiete' },
      { id: 'z2', betrag: 80, immobilie_id: O1, kategorie: 'Nebenkosten' },
      { id: 'z3', betrag: 100, immobilie_id: O1, kategorie: 'Nebenkosten' },
      { id: 'z4', betrag: -200, immobilie_id: 'o2', kategorie: 'Nichtmiete' },
      { id: 'z9', betrag: -600, immobilie_id: O1, kategorie: 'Nichtmiete' },
    ],
    nebenkosten_verbrauch: [],
    betriebskosten_verlauf: [],
    mietforderungen: [],
    betriebskosten_vorauszahlung_monate: [],
    mieterhoehungen: [],
    nebenkosten_abrechnungen: [],
  });
}

let laufendeId = 0;

function attrappe(zusatz: Partial<Record<string, Zeile[]>> = {}) {
  const daten: Record<string, Zeile[]> = { ...grunddaten(), ...(zusatz as Record<string, Zeile[]>) };
  const schreib: Schreibvorgang[] = [];

  const from = (tabelle: string) => {
    const filter: ((z: Zeile) => boolean)[] = [];
    let aktion: { art: 'select' | 'insert' | 'upsert' | 'update' | 'delete'; werte?: Zeile | Zeile[]; optionen?: { onConflict?: string } } = { art: 'select' };
    const tab = () => (daten[tabelle] ??= []);

    const ausfuehren = (): Zeile[] => {
      const passt = (z: Zeile) => filter.every((f) => f(z));
      switch (aktion.art) {
        case 'select':
          // Kopien wie aus einer echten Datenbank: Ein späterer Schreibvorgang darf schon Gelesenes nicht ändern
          return tab()
            .filter(passt)
            .map((z) => structuredClone(z))
            // Eingebettete Nebenkostenart wie der Join von PostgREST — auch für neu geschriebene Positionen
            .map((z) => (tabelle === 'kostenpositionen' ? { ...z, nebenkostenart: daten.nebenkostenarten.find((x) => x.id === z.nebenkostenart_id) ?? null } : z));
        case 'insert': {
          const neu = (aktion.werte as Zeile[]).map((z) => ({ id: `neu${++laufendeId}`, ...z }));
          tab().push(...neu);
          schreib.push({ art: 'insert', tabelle, zeilen: neu });
          return neu;
        }
        case 'upsert': {
          const spalten = (aktion.optionen?.onConflict ?? 'id').split(',');
          const ergebnis = (aktion.werte as Zeile[]).map((z) => {
            const vorhanden = tab().find((x) => spalten.every((s) => x[s] === z[s]));
            if (vorhanden) return Object.assign(vorhanden, z);
            const neu = { id: `neu${++laufendeId}`, ...z };
            tab().push(neu);
            return neu;
          });
          schreib.push({ art: 'upsert', tabelle, zeilen: aktion.werte as Zeile[], optionen: aktion.optionen });
          return ergebnis;
        }
        case 'update': {
          const treffer = tab().filter(passt);
          for (const z of treffer) Object.assign(z, aktion.werte);
          schreib.push({ art: 'update', tabelle, zeilen: treffer.map((z) => ({ id: z.id, ...(aktion.werte as Zeile) })) });
          return treffer;
        }
        case 'delete': {
          const treffer = tab().filter(passt);
          daten[tabelle] = tab().filter((z) => !passt(z));
          schreib.push({ art: 'delete', tabelle, zeilen: treffer });
          return treffer;
        }
      }
    };

    const b: Record<string, unknown> = {};
    const kette = (fn: () => void) => () => (fn(), b);
    Object.assign(b, {
      select: () => b,
      order: () => b,
      limit: () => b,
      // Eine Seite reicht: Die Attrappe hat weniger als 1000 Zeilen, alleZeilen hört danach auf
      range: () => b,
      eq: (k: string, v: unknown) => (filter.push((z) => z[k] === v), b),
      neq: (k: string, v: unknown) => (filter.push((z) => z[k] !== v), b),
      in: (k: string, v: unknown[]) => (filter.push((z) => v.includes(z[k])), b),
      gte: (k: string, v: string) => (filter.push((z) => String(z[k]) >= v), b),
      lte: (k: string, v: string) => (filter.push((z) => String(z[k]) <= v), b),
      is: (k: string, v: unknown) => (filter.push((z) => (z[k] ?? null) === v), b),
      not: () => b,
      or: () => b,
      insert: (werte: Zeile | Zeile[]) => ((aktion = { art: 'insert', werte: Array.isArray(werte) ? werte : [werte] }), b),
      upsert: (werte: Zeile[], optionen?: { onConflict?: string }) => ((aktion = { art: 'upsert', werte, optionen }), b),
      update: (werte: Zeile) => ((aktion = { art: 'update', werte }), b),
      delete: kette(() => (aktion = { art: 'delete' })),
      maybeSingle: () => Promise.resolve({ data: ausfuehren()[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: ausfuehren()[0] ?? null, error: null }),
      then: (ok: (x: unknown) => unknown, fehler: (e: unknown) => unknown) => Promise.resolve({ data: ausfuehren(), error: null }).then(ok, fehler),
    });
    return b;
  };

  // RPC kostenpositionen_zahlung_speichern: Einfügen bzw. Ändern per id, wie ON CONFLICT (id) in der Datenbank
  const rpc = (name: string, args: { p_immobilie_id: string; p_zahlung_id: string | null; p_positionen: Zeile[] }) => {
    schreib.push({ art: 'rpc', tabelle: name, zeilen: args.p_positionen, optionen: { immobilie: args.p_immobilie_id, zahlung: args.p_zahlung_id } });
    for (const p of args.p_positionen) {
      const vorhanden = daten.kostenpositionen.find((k) => k.id === p.id);
      if (vorhanden) Object.assign(vorhanden, p);
      else daten.kostenpositionen.push({ ...p, immobilie_id: args.p_immobilie_id, zahlung_id: args.p_zahlung_id });
    }
    return Promise.resolve({ data: args.p_positionen.length, error: null });
  };

  return { db: { from, rpc }, daten, schreib };
}

const ctx = (db: unknown): Kontext => ({ db, benutzerId: 'u1', rollen: new Set(['admin']), heute: '2026-12-04', stichtag: STICHTAG });
const werkzeug = (name: string) => WERKZEUGE.find((w) => w.name === name)!;
const rufe = (name: string, e: Record<string, unknown>, a = attrappe()) => werkzeug(name).ausfuehren(e, ctx(a.db)) as Promise<Record<string, unknown>>;

describe('Betriebskosten pflegen: Katalog', () => {
  const namen = [
    'kostenposition_anlegen', 'kostenposition_aendern', 'kostenposition_loeschen', 'kostenart_aufteilen',
    'verteilerschluessel_setzen', 'verbrauch_erfassen', 'vorauszahlung_feststellen', 'bka_forderungen_eintragen',
  ];
  it('sind nur für Admins, schreiben, und nur Löschen und Feststellung (entfernen) sind zerstörend', () => {
    for (const name of namen) {
      const w = werkzeug(name);
      expect(w, name).toBeDefined();
      expect(w.rollen).toEqual(['admin']);
      expect(w.schreibt).toBe(true);
      expect(!!w.zerstoerend, name).toBe(name === 'kostenposition_loeschen' || name === 'vorauszahlung_feststellen');
    }
  });

  it('erkennt Kostenarten an ID und Namen und nennt bei Unbekanntem die erlaubten', () => {
    expect(kategorieAusEingabe('wasserversorgung').id).toBe('wasserversorgung');
    expect(kategorieAusEingabe('Grundsteuer').id).toBe('grundsteuer');
    expect(() => kategorieAusEingabe('Kaffeekasse')).toThrow(/Erlaubt: .*grundsteuer/);
  });
});

describe('kostenposition_anlegen', () => {
  it('teilt eine Ausgabe auf, legt die fehlende Nebenkostenart mit Kundenschlüssel an und schreibt über die RPC', async () => {
    const a = attrappe();
    const r = await rufe('kostenposition_anlegen', {
      immobilie_id: O1,
      zahlung_id: 'z1',
      positionen: [
        { kostenart: 'Grundsteuer', betrag: 300, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' },
        { kostenart: 'gartenpflege', betrag: 150, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', bezeichnung: 'Hecke' },
      ],
    }, a);
    const artAnlage = a.schreib.find((s) => s.tabelle === 'nebenkostenarten')!;
    expect(artAnlage.art).toBe('insert');
    expect(artAnlage.zeilen[0]).toMatchObject({ immobilie_id: O1, name: 'Grundsteuer', ist_umlagefaehig: true });
    const rpc = a.schreib.find((s) => s.art === 'rpc')!;
    expect(rpc.tabelle).toBe('kostenpositionen_zahlung_speichern');
    expect(rpc.optionen).toEqual({ immobilie: O1, zahlung: 'z1' });
    expect(rpc.zeilen).toMatchObject([
      { nebenkostenart_id: artAnlage.zeilen[0].id, gesamtbetrag: 300, bezeichnung: 'Grundsteuer', quelle: 'zahlung', ist_umlagefaehig: true },
      { nebenkostenart_id: 'a1', gesamtbetrag: 150, bezeichnung: 'Hecke', quelle: 'zahlung' },
    ]);
    expect(r.rest_der_zahlung).toBe(50);
    expect(r.neue_nebenkostenarten).toEqual(['Grundsteuer']);
  });

  it('speichert die Gutschrift eines Versorgers negativ und eine manuelle Position positiv', async () => {
    const a = attrappe();
    await rufe('kostenposition_anlegen', {
      immobilie_id: O1, zahlung_id: 'z2', positionen: [{ kostenart: 'gartenpflege', betrag: 80, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }],
    }, a);
    await rufe('kostenposition_anlegen', {
      immobilie_id: O1, positionen: [{ kostenart: 'gartenpflege', betrag: 25.5, zeitraum_von: '2025-05-01', zeitraum_bis: '2025-05-01' }],
    }, a);
    const [gutschrift, manuell] = a.schreib.filter((s) => s.art === 'rpc');
    expect(gutschrift.zeilen[0]).toMatchObject({ gesamtbetrag: -80, quelle: 'zahlung' });
    expect(manuell.optionen).toEqual({ immobilie: O1, zahlung: null });
    expect(manuell.zeilen[0]).toMatchObject({ gesamtbetrag: 25.5, quelle: 'manuell' });
  });

  it('verteilt nicht mehr als die Zahlung, nur Zahlungen des Objekts und nur Ausgaben oder Versorger-Gutschriften', async () => {
    const a = attrappe();
    const pos = (betrag: number) => [{ kostenart: 'gartenpflege', betrag, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }];
    // z3 (100 €) trägt schon eine Position über 40 €
    await expect(rufe('kostenposition_anlegen', { immobilie_id: O1, zahlung_id: 'z3', positionen: pos(60.02) }, a)).rejects.toThrow(/höchstens 60 €/);
    await expect(rufe('kostenposition_anlegen', { immobilie_id: O1, zahlung_id: 'z4', positionen: pos(10) }, a)).rejects.toThrow(/nicht diesem Objekt/);
    const b = attrappe({ zahlungen: [{ id: 'z5', betrag: 900, immobilie_id: O1, kategorie: 'Miete' }] });
    await expect(rufe('kostenposition_anlegen', { immobilie_id: O1, zahlung_id: 'z5', positionen: pos(10) }, b)).rejects.toBeInstanceOf(Fachfehler);
    await expect(
      rufe('kostenposition_anlegen', { immobilie_id: O1, positionen: [{ kostenart: 'gartenpflege', betrag: 1, zeitraum_von: '2025-02-01', zeitraum_bis: '2025-01-01' }] }, a),
    ).rejects.toThrow(/vor seinem Beginn/);
    expect(a.schreib).toEqual([]);
    expect(b.schreib).toEqual([]);
  });
});

describe('kostenposition_anlegen bei Wiederholung', () => {
  const eingabe = {
    immobilie_id: O1,
    zahlung_id: 'z1',
    positionen: [{ kostenart: 'gartenpflege', betrag: 150, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }],
  };

  it('legt eine gleiche Position kein zweites Mal an, außer ausdrücklich gewünscht', async () => {
    const a = attrappe();
    await rufe('kostenposition_anlegen', eingabe, a);
    await expect(rufe('kostenposition_anlegen', eingabe, a)).rejects.toThrow(/besteht schon/);
    expect(a.schreib.filter((s) => s.art === 'rpc')).toHaveLength(1);
    await rufe('kostenposition_anlegen', { ...eingabe, auch_wenn_vorhanden: true }, a);
    expect(a.schreib.filter((s) => s.art === 'rpc')).toHaveLength(2);
  });

  it('prüft manuelle Positionen gegen die manuellen des Objekts, nicht gegen Zahlungen', async () => {
    const a = attrappe();
    const manuell = { immobilie_id: O1, positionen: [{ kostenart: 'gartenpflege', betrag: 3000, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }] };
    // k1 ist manuell, Gartenpflege, 2025, 3000 €
    await expect(rufe('kostenposition_anlegen', manuell, a)).rejects.toThrow(/k1/);
    // Eine Zahlung mit denselben Werten ist etwas anderes
    const b = attrappe({ zahlungen: [{ id: 'z7', betrag: -3000, immobilie_id: O1, kategorie: 'Nichtmiete' }] });
    await rufe('kostenposition_anlegen', { ...manuell, zahlung_id: 'z7' }, b);
    expect(b.schreib.filter((s) => s.art === 'rpc')).toHaveLength(1);
  });
});

describe('kostenposition_aendern und _loeschen', () => {
  it('behält das Vorzeichen einer Gutschrift und rechnet den Rahmen ohne die Position selbst', async () => {
    const a = attrappe();
    const r = await rufe('kostenposition_aendern', { kostenposition_id: 'k5', betrag: 100 }, a);
    const rpc = a.schreib.find((s) => s.art === 'rpc')!;
    expect(rpc.optionen).toEqual({ immobilie: O1, zahlung: 'z3' });
    expect(rpc.zeilen[0]).toMatchObject({ id: 'k5', gesamtbetrag: -100, nebenkostenart_id: 'a1', quelle: 'zahlung' });
    expect(r.vorher).toMatchObject({ gesamtbetrag: -40 });
    await expect(rufe('kostenposition_aendern', { kostenposition_id: 'k5', betrag: 100.02 }, a)).rejects.toThrow(/höchstens 100 €/);
  });

  it('wechselt die Kostenart samt Umlagefähigkeit und verlangt eine Änderung', async () => {
    const a = attrappe();
    await rufe('kostenposition_aendern', { kostenposition_id: 'k1', kostenart: 'reparaturen' }, a);
    const rpc = a.schreib.find((s) => s.art === 'rpc')!;
    expect(rpc.zeilen[0]).toMatchObject({ id: 'k1', gesamtbetrag: 3000, ist_umlagefaehig: false, quelle: 'manuell' });
    expect(a.schreib.find((s) => s.tabelle === 'nebenkostenarten')?.zeilen[0]).toMatchObject({ name: 'Reparaturen', ist_umlagefaehig: false });
    // Ohne eigene Bezeichnung trägt die Position den Namen der neuen Kostenart, eine eigene bleibt
    expect(rpc.zeilen[0].bezeichnung).toBe('Reparaturen');
    const b = attrappe({ kostenpositionen: [position('k9', '2025-01-01', '2025-12-31', 100, GARTEN, { bezeichnung: 'Gartenpflege' }), position('k8', '2025-01-01', '2025-12-31', 100, GARTEN, { bezeichnung: 'Hecke Nord' })] });
    await rufe('kostenposition_aendern', { kostenposition_id: 'k9', kostenart: 'hauswart' }, b);
    await rufe('kostenposition_aendern', { kostenposition_id: 'k8', kostenart: 'hauswart' }, b);
    expect(b.schreib.filter((s) => s.art === 'rpc').map((s) => s.zeilen[0].bezeichnung)).toEqual(['Hauswart', 'Hecke Nord']);
    await expect(rufe('kostenposition_aendern', { kostenposition_id: 'k1' }, a)).rejects.toThrow(/Nichts zu ändern/);
  });

  it('löscht genau die Position und gibt sie fürs Protokoll zurück', async () => {
    const a = attrappe();
    const r = await rufe('kostenposition_loeschen', { kostenposition_id: 'k5' }, a);
    expect(a.schreib).toMatchObject([{ art: 'delete', tabelle: 'kostenpositionen', zeilen: [{ id: 'k5' }] }]);
    expect(r.geloescht).toMatchObject({ id: 'k5', gesamtbetrag: -40, zahlung_id: 'z3' });
  });
});

describe('kostenart_aufteilen', () => {
  it('bucht anteilig aus allen Positionen der Kostenart im Jahr um, Vorjahre bleiben unberührt', async () => {
    const a = attrappe();
    // Wasserversorgung 2025: k2 (600, Art a2) und k3 (400, Art a3 — dieselbe Kostenart)
    const r = await rufe('kostenart_aufteilen', { immobilie_id: O1, jahr: 2025, von_kostenart: 'wasserversorgung', nach_kostenart: 'Entwässerung', betrag: 250 }, a);
    const upsert = a.schreib.find((s) => s.art === 'upsert' && s.tabelle === 'kostenpositionen')!;
    const zielArt = a.schreib.find((s) => s.tabelle === 'nebenkostenarten')!.zeilen[0];
    expect(zielArt).toMatchObject({ name: 'Entwässerung' });
    const neu = upsert.zeilen.filter((z) => z.nebenkostenart_id === zielArt.id);
    expect(neu.map((z) => z.gesamtbetrag)).toEqual([150, 100]);
    expect(neu.every((z) => z.erstellt_von === 'u1')).toBe(true);
    expect(neu.find((z) => z.gesamtbetrag === 150)).toMatchObject({ zahlung_id: 'z9', quelle: 'zahlung' });
    expect(upsert.zeilen.filter((z) => z.id === 'k2' || z.id === 'k3').map((z) => z.gesamtbetrag)).toEqual([450, 300]);
    expect(upsert.zeilen.some((z) => z.id === 'k4')).toBe(false);
    expect(r).toMatchObject({ verschoben: 250, summe_vorher: 1000, rest_in_quelle: 750 });
  });

  it('bucht bei einem wiederholten Aufruf nicht noch einmal um und nennt die neuen Positionen', async () => {
    const a = attrappe();
    const eingabe = { immobilie_id: O1, jahr: 2025, von_kostenart: 'wasserversorgung', nach_kostenart: 'entwaesserung', betrag: 250 };
    const r = await rufe('kostenart_aufteilen', eingabe, a);
    expect((r.neue_positionen as { betrag: number }[]).map((p) => p.betrag)).toEqual([150, 100]);
    await expect(rufe('kostenart_aufteilen', eingabe, a)).rejects.toThrow(/schon einmal nach Entwässerung/);
    expect(a.schreib.filter((s) => s.tabelle === 'kostenpositionen')).toHaveLength(1);
    const zweiter = await rufe('kostenart_aufteilen', { ...eingabe, erneut: true }, a);
    expect(zweiter).toMatchObject({ verschoben: 250, summe_vorher: 750 });
  });

  it('lehnt eine Kostenart mit Gutschrift, zu hohe Beträge und doppelte Angaben ab', async () => {
    const a = attrappe();
    await expect(rufe('kostenart_aufteilen', { immobilie_id: O1, jahr: 2025, von_kostenart: 'gartenpflege', nach_kostenart: 'hauswart', prozent: 10 }, a)).rejects.toThrow(/negativem Betrag/);
    await expect(rufe('kostenart_aufteilen', { immobilie_id: O1, jahr: 2025, von_kostenart: 'wasserversorgung', nach_kostenart: 'entwaesserung', betrag: 1000.01 }, a)).rejects.toThrow(/Höchstens 1000.00/);
    await expect(rufe('kostenart_aufteilen', { immobilie_id: O1, jahr: 2025, von_kostenart: 'wasserversorgung', nach_kostenart: 'entwaesserung', betrag: 1, prozent: 1 }, a)).rejects.toThrow(/Entweder/);
    await expect(rufe('kostenart_aufteilen', { immobilie_id: O1, jahr: 2025, von_kostenart: 'Wasserversorgung', nach_kostenart: 'wasserversorgung', betrag: 1 }, a)).rejects.toThrow(/dieselbe/);
    expect(a.schreib).toEqual([]);
  });
});

describe('verteilerschluessel_setzen', () => {
  it('setzt den Schlüssel an allen Arten derselben Kostenart und nennt den nächsten Schritt', async () => {
    const a = attrappe();
    const r = await rufe('verteilerschluessel_setzen', { immobilie_id: O1, kostenart: 'Wasserversorgung', schluessel: 'verbrauch' }, a);
    // Eine Anfrage für beide Arten, damit kein Teilstand entsteht
    expect(a.schreib).toHaveLength(1);
    expect(a.schreib[0].zeilen).toEqual([
      { id: 'a2', verteilerschluessel_art: 'verbrauch' },
      { id: 'a3', verteilerschluessel_art: 'verbrauch' },
    ]);
    expect(r.vorher).toEqual([
      { nebenkostenart_id: 'a2', verteilerschluessel_art: 'personen' },
      { nebenkostenart_id: 'a3', verteilerschluessel_art: 'qm' },
    ]);
    expect(String(r.hinweis)).toMatch(/verbrauch_erfassen/);
    await expect(rufe('verteilerschluessel_setzen', { immobilie_id: O1, kostenart: 'aufzug', schluessel: 'qm' }, a)).rejects.toThrow(/keine Nebenkostenart/);
  });
});

describe('verbrauch_erfassen', () => {
  it('schreibt je Nutzungsperiode mit Vertrag und Periodenende und meldet, was noch fehlt', async () => {
    const a = attrappe();
    const r = await rufe('verbrauch_erfassen', {
      immobilie_id: O1, jahr: 2025, kostenart: 'wasserversorgung',
      werte: [{ einheit_id: 'e1', zeitraum_von: '2025-01-01', verbrauch: 60 }, { einheit_id: 'e2', zeitraum_von: '2025-07-01', verbrauch: 20.5 }],
    }, a);
    const upsert = a.schreib.find((s) => s.tabelle === 'nebenkosten_verbrauch')!;
    expect(upsert.optionen).toEqual({ onConflict: 'abrechnungsjahr,kategorie,einheit_id,zeitraum_von' });
    expect(upsert.zeilen).toEqual([
      { immobilie_id: O1, abrechnungsjahr: 2025, kategorie: 'wasserversorgung', einheit_id: 'e1', mietvertrag_id: 'v1', zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', verbrauch: 60 },
      { immobilie_id: O1, abrechnungsjahr: 2025, kategorie: 'wasserversorgung', einheit_id: 'e2', mietvertrag_id: 'v2', zeitraum_von: '2025-07-01', zeitraum_bis: '2025-12-31', verbrauch: 20.5 },
    ]);
    // Leerstand e2 bis 30.06. fehlt noch
    expect(r.noch_offen).toEqual([{ einheit_id: 'e2', von: '2025-01-01', bis: '2025-06-30', leerstand: true }]);
    expect(String(r.hinweis)).toMatch(/„personen“/);
  });

  it('lehnt unbekannte und doppelte Perioden ab und nennt die gültigen', async () => {
    const a = attrappe();
    await expect(
      rufe('verbrauch_erfassen', { immobilie_id: O1, jahr: 2025, kostenart: 'wasserversorgung', werte: [{ einheit_id: 'e2', zeitraum_von: '2025-03-01', verbrauch: 1 }] }, a),
    ).rejects.toThrow(/e2 2025-01-01–2025-06-30 \(Leerstand\)/);
    await expect(
      rufe('verbrauch_erfassen', {
        immobilie_id: O1, jahr: 2025, kostenart: 'wasserversorgung',
        werte: [{ einheit_id: 'e1', zeitraum_von: '2025-01-01', verbrauch: 1 }, { einheit_id: 'e1', zeitraum_von: '2025-01-01', verbrauch: 2 }],
      }, a),
    ).rejects.toThrow(/doppelt/);
    expect(a.schreib).toEqual([]);
  });
});

describe('vorauszahlung_feststellen', () => {
  it('übernimmt die Vorauszahlung laut Vertrag für jeden Monat der Nutzung', async () => {
    const a = attrappe();
    const r = await rufe('vorauszahlung_feststellen', { mietvertrag_id: 'v2', jahr: 2025, aktion: 'wie_im_vertrag' }, a);
    const upsert = a.schreib.find((s) => s.tabelle === 'betriebskosten_vorauszahlung_monate')!;
    expect(upsert.optionen).toEqual({ onConflict: 'mietvertrag_id,monat' });
    expect(upsert.zeilen.map((z) => z.monat)).toEqual(['2025-07-01', '2025-08-01', '2025-09-01', '2025-10-01', '2025-11-01', '2025-12-01']);
    expect(upsert.zeilen.every((z) => z.betrag === 50 && z.mietvertrag_id === 'v2')).toBe(true);
    expect(r.summe).toBe(300);
  });

  it('verlangt bei einzelnen Monaten genau die Monate der Nutzung', async () => {
    const a = attrappe();
    const monate = ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11'].map((monat) => ({ monat, betrag: 40 }));
    await expect(rufe('vorauszahlung_feststellen', { mietvertrag_id: 'v2', jahr: 2025, aktion: 'monate', monate }, a)).rejects.toThrow(/Es fehlen 2025-12/);
    await expect(
      rufe('vorauszahlung_feststellen', { mietvertrag_id: 'v2', jahr: 2025, aktion: 'monate', monate: [...monate, { monat: '2025-12', betrag: 40 }, { monat: '2025-06', betrag: 40 }] }, a),
    ).rejects.toThrow(/Nicht im Zeitraum: 2025-06/);
    expect(a.schreib).toEqual([]);
    await rufe('vorauszahlung_feststellen', { mietvertrag_id: 'v2', jahr: 2025, aktion: 'monate', monate: [...monate, { monat: '2025-12', betrag: 40.004 }] }, a);
    expect(a.schreib[0].zeilen.at(-1)).toEqual({ mietvertrag_id: 'v2', monat: '2025-12-01', betrag: 40 });
  });

  it('meldet beim Entfernen, wenn nichts festgestellt ist', async () => {
    const a = attrappe();
    await expect(rufe('vorauszahlung_feststellen', { mietvertrag_id: 'v1', jahr: 2025, aktion: 'entfernen' }, a)).rejects.toThrow(/keine Vorauszahlung festgestellt/);
    expect(a.schreib).toEqual([]);
  });

  it('entfernt die Feststellung nur im Jahr des Vertrags', async () => {
    const a = attrappe({
      betriebskosten_vorauszahlung_monate: [
        { id: 'f1', mietvertrag_id: 'v1', monat: '2025-03-01', betrag: 90 },
        { id: 'f2', mietvertrag_id: 'v1', monat: '2024-03-01', betrag: 90 },
        { id: 'f3', mietvertrag_id: 'v2', monat: '2025-08-01', betrag: 50 },
      ],
    });
    const r = await rufe('vorauszahlung_feststellen', { mietvertrag_id: 'v1', jahr: 2025, aktion: 'entfernen' }, a);
    expect(r).toMatchObject({ entfernt: 1, geloescht: [{ monat: '2025-03', betrag: 90 }] });
    expect(a.daten.betriebskosten_vorauszahlung_monate.map((z) => z.id)).toEqual(['f2', 'f3']);
  });
});

describe('bka_forderungen_eintragen', () => {
  // Gartenpflege 3000 € (abzüglich 40 € Gutschrift) und Wasser 1000 € 2025; v1 hat die Abrechnung rechtzeitig mitgeteilt bekommen
  // Monatsmieten im Mietkonto passend zum Vertrag, sonst ist die Vorauszahlung ungeklärt
  const monatsmieten = [
    ...Array.from({ length: 12 }, (_, i) => ({ id: `m1-${i}`, mietvertrag_id: 'v1', sollmonat: `2025-${String(i + 1).padStart(2, '0')}-01`, sollbetrag: 600, typ: 'Miete', ruecklastschrift_am: null })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: `m2-${i}`, mietvertrag_id: 'v2', sollmonat: `2025-${String(i + 7).padStart(2, '0')}-01`, sollbetrag: 450, typ: 'Miete', ruecklastschrift_am: null })),
  ];
  const versand = [{ id: 'n1', mietvertrag_id: 'v1', abrechnungsjahr: 2025, saldo: 900, versandt_am: '2026-03-01T10:00:00Z', pdf_erstellt_am: null, post_zugestellt_am: null, erstmals_mitgeteilt_am: '2026-03-01T10:00:00Z', fristgerechter_saldo: 900 }];

  it('zeigt mit nur_vorschau den Plan und schreibt nichts', async () => {
    const a = attrappe({ nebenkosten_abrechnungen: versand, mietforderungen: monatsmieten });
    const r = await rufe('bka_forderungen_eintragen', { immobilie_id: O1, jahr: 2025, nur_vorschau: true }, a);
    expect(a.schreib).toEqual([]);
    expect(r).toMatchObject({ eingetragen: 0, vorschau: true });
    expect((r.eintragen as { mietvertrag_id: string }[]).map((x) => x.mietvertrag_id)).toEqual(['v1']);
    expect(r.uebersprungen).toMatchObject([{ mietvertrag_id: 'v2', grund: 'noch_nicht_mitgeteilt' }]);
  });

  it('trägt mitgeteilte Nachzahlungen als BKA-Forderung im Dezember ein und keine zweite', async () => {
    const a = attrappe({ nebenkosten_abrechnungen: versand, mietforderungen: monatsmieten });
    const r = await rufe('bka_forderungen_eintragen', { immobilie_id: O1, jahr: 2025 }, a);
    const insert = a.schreib.find((s) => s.tabelle === 'mietforderungen')!;
    expect(insert.zeilen).toHaveLength(1);
    expect(insert.zeilen[0]).toMatchObject({ mietvertrag_id: 'v1', sollmonat: '2025-12-01', typ: 'BKA' });
    // Saldo laut Abrechnung höher als mitgeteilt: höchstens der rechtzeitig mitgeteilte Betrag (§ 556 Abs. 3 BGB)
    expect(insert.zeilen[0].sollbetrag).toBe(900);
    expect(r.eintragen).toMatchObject([{ mietvertrag_id: 'v1', art: 'Nachzahlung', begrenzt_auf_mitteilung: true }]);
    expect(r.eingetragen).toBe(1);

    const zweiter = await rufe('bka_forderungen_eintragen', { immobilie_id: O1, jahr: 2025 }, a);
    expect(zweiter.eingetragen).toBe(0);
    expect(zweiter.uebersprungen).toContainEqual(expect.objectContaining({ mietvertrag_id: 'v1', grund: 'schon_eingetragen' }));
  });

  it('trägt bei gesperrter Abrechnung nichts ein', async () => {
    const a = attrappe();
    await expect(rufe('bka_forderungen_eintragen', { immobilie_id: O1, jahr: 2026 }, a)).rejects.toThrow(/gesperrt: .*läuft noch/);
    expect(a.schreib).toEqual([]);
  });

  it('trägt ohne erfasste Kosten keine Guthaben in Höhe der Vorauszahlung ein', async () => {
    const a = attrappe({ nebenkosten_abrechnungen: versand, mietforderungen: monatsmieten, kostenpositionen: [] });
    await expect(rufe('bka_forderungen_eintragen', { immobilie_id: O1, jahr: 2025 }, a)).rejects.toThrow(/keine umlagefähigen Kosten/);
    expect(a.schreib).toEqual([]);
  });
});
