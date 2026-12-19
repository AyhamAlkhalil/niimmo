import { describe, expect, it } from 'vitest';

import { WERKZEUGE } from '../../../supabase/functions/mcp/server.ts';
import { Fachfehler, type Kontext } from '../../../supabase/functions/mcp/werkzeug.ts';
import { ohneKiRechtMeldung } from '../../../supabase/functions/_shared/kiRechte.ts';
import { festeKennung } from '../../../supabase/functions/mcp/werkzeuge/zahlungAufteilen.ts';

// Zahlung aufteilen über Claude (17.12.2026). Die Attrappe bildet die DB-Funktionen zahlung_aufteilung_lesen/_pruefen/
// _speichern/_aufheben nach (deren Regeln prüft der Integrationstest der Migration gegen die Live-DB) und zeichnet ihre
// Aufrufe auf: Geprüft wird hier, was der Server daraus macht — Teile bauen, Freigabe-Code, Recht, Bestätigung.

type Zeile = Record<string, unknown>;

const ZAHLUNG = 'b0000000-0000-4000-8000-000000000001';
const OBJ_A = 'c0000000-0000-4000-8000-00000000000a';
const OBJ_B = 'c0000000-0000-4000-8000-00000000000b';
const VERTRAG = 'd0000000-0000-4000-8000-000000000001';
const ART_WASSER = 'e0000000-0000-4000-8000-000000000001';

interface Gelesen {
  modus: 'neu' | 'bearbeiten';
  aufteilung_id: string | null;
  version: number | null;
  original: Zeile;
  teile: Zeile[];
}

const UNGETEILT: Gelesen = {
  modus: 'neu',
  aufteilung_id: null,
  version: null,
  original: {
    zahlung_id: ZAHLUNG, betrag: -300, buchungsdatum: '2026-01-15', empfaengername: 'Stadtwerke',
    verwendungszweck: 'Rechnung 4711 DE12500105170648489890', iban: 'DE02120300000000202051', kategorie: null,
    mietvertrag_id: null, immobilie_id: null, zugeordneter_monat: '2026-01',
  },
  teile: [{ id: ZAHLUNG, betrag: -300, mietvertrag_id: null, immobilie_id: null, kategorie: null, zugeordneter_monat: '2026-01', notiz: null, beleg_dokument_id: null, kostenpositionen: [] }],
};

const AUFGETEILT: Gelesen = {
  modus: 'bearbeiten',
  aufteilung_id: 'f0000000-0000-4000-8000-000000000001',
  version: 3,
  original: { ...UNGETEILT.original },
  teile: [
    {
      id: 'aaaaaaaa-0000-4000-8000-000000000001', betrag: -200, mietvertrag_id: null, immobilie_id: OBJ_A, kategorie: 'Nebenkosten',
      zugeordneter_monat: '2026-01', notiz: 'Wasser A', beleg_dokument_id: null,
      kostenpositionen: [{ id: 'kkkkkkkk-0000-4000-8000-000000000001', nebenkostenart_id: ART_WASSER, kostenart: 'Wasserversorgung', betrag: 200, gesamtbetrag: 200, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', bezeichnung: 'Rechnung 4711 Wasser', ist_umlagefaehig: true }],
    },
    { id: 'aaaaaaaa-0000-4000-8000-000000000002', betrag: -100, mietvertrag_id: null, immobilie_id: OBJ_B, kategorie: 'Nichtmiete', zugeordneter_monat: '2026-01', notiz: null, beleg_dokument_id: null, kostenpositionen: [] },
  ],
};

interface Auswertung {
  fehler?: string[];
  sperren?: string[];
  unveraendert?: boolean;
  betroffene_abrechnungen?: Zeile[];
  geaenderte_kostenpositionen?: Zeile[];
}

function attrappe(o: { gelesen?: Gelesen | 'fehlt'; auswertung?: Auswertung; rechte?: string[]; aufheben?: Zeile } = {}) {
  const aufrufe: { name: string; args: Zeile }[] = [];
  const daten: Record<string, Zeile[]> = {
    ki_rechte: (o.rechte ?? ['zahlungen_aufteilen']).map((recht) => ({ user_id: 'u1', recht })),
    nebenkostenarten: [{ id: ART_WASSER, name: 'Wasserversorgung', immobilie_id: OBJ_A }],
    immobilien: [{ id: OBJ_A, name: 'Haus A' }, { id: OBJ_B, name: 'Haus B' }],
    mietvertrag: [{ id: VERTRAG, einheiten: { immobilie_id: OBJ_A } }],
    mietvertrag_mieter: [{ mietvertrag_id: VERTRAG, mieter: { id: 'm1', vorname: 'Erika', nachname: 'Beispiel', firmenname: null } }],
    zahlungen: [{ mietvertrag_id: VERTRAG, empfaengername: 'Stadtwerke' }],
    nebenkosten_klassifizierungen: [],
  };
  const from = (tabelle: string) => {
    const eq: [string, unknown][] = [];
    const inF: [string, unknown[]][] = [];
    let einzeln = false;
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (k: string, v: unknown) => (eq.push([k, v]), b),
      in: (k: string, v: unknown[]) => (inF.push([k, v]), b),
      not: () => b,
      order: () => b,
      range: () => b,
      limit: () => b,
      maybeSingle: () => ((einzeln = true), b),
      then: (ok: (x: unknown) => unknown) => {
        const zeilen = (daten[tabelle] ?? []).filter((z) => eq.every(([k, v]) => z[k] === v) && inF.every(([k, vs]) => vs.includes(z[k])));
        return Promise.resolve({ data: einzeln ? (zeilen[0] ?? null) : zeilen, error: null }).then(ok);
      },
    };
    return b;
  };
  const rpc = async (name: string, args: Zeile) => {
    aufrufe.push({ name, args });
    if (name === 'zahlung_aufteilung_lesen') {
      if (o.gelesen === 'fehlt') return { data: null, error: { code: 'P0001', message: 'Die Zahlung gibt es nicht (mehr), oder es fehlt der Zugriff.' } };
      return { data: structuredClone(o.gelesen ?? UNGETEILT), error: null };
    }
    if (name === 'zahlung_aufteilung_pruefen') {
      return {
        data: {
          modus: 'neu', aufteilung_id: null, version: null, original: {}, bisherige_zahlungen: [], entfallende_zahlungen: [],
          geaenderte_kostenpositionen: [], betroffene_abrechnungen: [], sperren: [], fehler: [], unveraendert: false, ...o.auswertung,
        },
        error: null,
      };
    }
    if (name === 'zahlung_aufteilung_speichern') {
      return { data: { ok: true, unveraendert: false, modus: 'neu', aufteilung_id: 'neu-1', version: 1, zahlung_ids: ['t1', 't2'] }, error: null };
    }
    if (name === 'zahlung_aufteilung_aufheben') return { data: o.aufheben ?? { ok: true, unveraendert: false, zahlung_id: ZAHLUNG }, error: null };
    throw new Error(`unerwartet: ${name}`);
  };
  const ctx = {
    db: { from, rpc },
    benutzerId: 'u1',
    rollen: new Set(['admin']),
    heute: '2026-12-17',
    stichtag: new Date(2026, 11, 17, 12),
  } as unknown as Kontext;
  return { ctx, aufrufe };
}

const werkzeug = (name: string) => {
  const w = WERKZEUGE.find((x) => x.name === name);
  if (!w) throw new Error(name);
  return w;
};

const ZWEI_OBJEKTE = {
  zahlung_id: ZAHLUNG,
  teile: [
    { betrag: 200, objekt_id: OBJ_A, kategorie: 'Nebenkosten', notiz: 'Wasser A',
      kostenarten: [{ kostenart: 'wasserversorgung', betrag: 150, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' },
        { kostenart: 'Grundsteuer', betrag: 50, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-03-31' }] },
    { betrag: 100, objekt_id: OBJ_B, kategorie: 'Nichtmiete' },
  ],
};

describe('Katalog', () => {
  it('bietet Anzeigen, Vorschau, Aufteilen und Aufheben nur Admins; Schreiben nur mit Freigabe-Code', () => {
    for (const name of ['zahlung_aufteilung_anzeigen', 'zahlung_aufteilen_vorschau', 'zahlung_aufteilung_aufheben_vorschau']) {
      expect(werkzeug(name)).toMatchObject({ rollen: ['admin'], schreibt: false });
    }
    for (const name of ['zahlung_aufteilen', 'zahlung_aufteilung_aufheben']) {
      const w = werkzeug(name);
      expect(w).toMatchObject({ rollen: ['admin'], schreibt: true, zerstoerend: true, idempotent: true });
      expect(w.eingabe.required).toContain('freigabe_code');
    }
    // Die Regel „nie selbst aufteilen“ ist ersetzt durch „nur nach Freigabe“
    expect(werkzeug('zahlung_vertrag_zuordnen').beschreibung).toMatch(/zahlung_aufteilen_vorschau/);
  });
});

describe('zahlung_aufteilung_anzeigen', () => {
  it('zeigt Umsatz und Teile mit Namen, ohne IBAN', async () => {
    const { ctx } = attrappe({ gelesen: AUFGETEILT });
    const r = await werkzeug('zahlung_aufteilung_anzeigen').ausfuehren({ zahlung_id: ZAHLUNG }, ctx) as Zeile;
    const text = JSON.stringify(r);
    expect(text).not.toMatch(/DE02120300000000202051|DE12500105170648489890|"iban"/);
    expect((r.umsatz as Zeile).verwendungszweck).toBe('Rechnung 4711 [IBAN]');
    expect(r).toMatchObject({ aufgeteilt: true, version: 3 });
    const teile = r.teile as Zeile[];
    expect(teile[0]).toMatchObject({ betrag: -200, ziel: { art: 'objekt', objekt: 'Haus A' }, notiz: 'Wasser A' });
    expect((teile[0].kostenarten as Zeile[])[0]).toMatchObject({ kostenart: 'Wasserversorgung', betrag: 200, neu_anzulegen: false });
    expect((r.hinweise as Zeile).fruehere_vertraege_gleicher_auftraggeber).toEqual([
      { mietvertrag_id: VERTRAG, mieter: 'Erika Beispiel', objekt: 'Haus A', zahlungen: 1 },
    ]);
  });
});

describe('zahlung_aufteilung_anzeigen (Freitext der Teile)', () => {
  it('sagt, wenn eine gespeicherte Zuordnung nicht zur Kategorie passt und entfiele', async () => {
    const amVertrag = structuredClone(UNGETEILT);
    Object.assign(amVertrag.teile[0], { mietvertrag_id: VERTRAG, kategorie: 'Ignorieren' });
    const r = await werkzeug('zahlung_aufteilung_anzeigen').ausfuehren({ zahlung_id: ZAHLUNG }, attrappe({ gelesen: amVertrag }).ctx) as Zeile;
    expect((r.hinweise as Zeile).entfallende_zuordnung).toEqual([expect.stringMatching(/an den Vertrag passt nicht zur Kategorie „Ignorieren“/)]);
    const ohne = await werkzeug('zahlung_aufteilung_anzeigen').ausfuehren({ zahlung_id: ZAHLUNG }, attrappe({ gelesen: AUFGETEILT }).ctx) as Zeile;
    expect((ohne.hinweise as Zeile).entfallende_zuordnung).toEqual([]);
  });

  it('schwärzt IBANs auch in Notiz und Bezeichnung der Teile', async () => {
    const mitIban = structuredClone(AUFGETEILT);
    mitIban.teile[0].notiz = 'aus Zweck: DE12 5001 0517 0648 4898 90';
    (mitIban.teile[0].kostenpositionen as Zeile[])[0].bezeichnung = 'Rechnung DE12500105170648489890';
    const r = await werkzeug('zahlung_aufteilung_anzeigen').ausfuehren({ zahlung_id: ZAHLUNG }, attrappe({ gelesen: mitIban }).ctx);
    expect(JSON.stringify(r)).not.toMatch(/DE12 ?5001/);
    const vorschau = await werkzeug('zahlung_aufteilung_aufheben_vorschau').ausfuehren({ zahlung_id: ZAHLUNG }, attrappe({ gelesen: mitIban }).ctx);
    expect(JSON.stringify(vorschau)).not.toMatch(/DE12 ?5001/);
  });
});

describe('zahlung_aufteilen_vorschau', () => {
  it('führt bei einer noch nicht aufgeteilten Zahlung ihre Kostenpositionen und Notiz weiter (Review 17.12.2026)', async () => {
    const zugeordnet = structuredClone(UNGETEILT);
    Object.assign(zugeordnet.teile[0], {
      immobilie_id: OBJ_A, kategorie: 'Nebenkosten', notiz: 'Wasser Jahresrechnung',
      kostenpositionen: [{ id: 'kkkkkkkk-0000-4000-8000-000000000009', nebenkostenart_id: ART_WASSER, kostenart: 'Wasserversorgung', betrag: 300, gesamtbetrag: 300, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31', bezeichnung: null, ist_umlagefaehig: true }],
    });
    const { ctx, aufrufe } = attrappe({ gelesen: zugeordnet });
    await werkzeug('zahlung_aufteilen_vorschau').ausfuehren({
      zahlung_id: ZAHLUNG,
      teile: [
        { betrag: 250, objekt_id: OBJ_A, kategorie: 'Nebenkosten', kostenarten: [{ kostenart: 'wasserversorgung', betrag: 250, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }] },
        { betrag: 50, objekt_id: OBJ_B, kategorie: 'Nichtmiete', notiz: 'Anteil B' },
      ],
    }, ctx);
    const teile = aufrufe.find((a) => a.name === 'zahlung_aufteilung_pruefen')!.args.p_teile as Zeile[];
    expect(teile[0]).toMatchObject({ id: ZAHLUNG, notiz: 'Wasser Jahresrechnung' });
    expect((teile[0].kostenpositionen as Zeile[])[0].id).toBe('kkkkkkkk-0000-4000-8000-000000000009');
    expect(teile[1].notiz).toBe('Anteil B');
  });

  it('lehnt bei einer ungeteilten Zahlung eine fremde teil_id ab, ihre eigene nicht', async () => {
    const fremd = { zahlung_id: ZAHLUNG, teile: [{ teil_id: VERTRAG, betrag: 300, objekt_id: OBJ_A, kategorie: 'Nichtmiete' }] };
    await expect(werkzeug('zahlung_aufteilen_vorschau').ausfuehren(fremd, attrappe().ctx)).rejects.toThrow(/teil_id gehört nicht/);
    const eigen = { zahlung_id: ZAHLUNG, teile: [{ teil_id: ZAHLUNG, betrag: 300, objekt_id: OBJ_A, kategorie: 'Nichtmiete' }] };
    await expect(werkzeug('zahlung_aufteilen_vorschau').ausfuehren(eigen, attrappe().ctx)).resolves.toBeTruthy();
  });

  it('baut Teile mit dem Vorzeichen der Zahlung, löst Kostenarten auf und gibt einen stabilen Freigabe-Code', async () => {
    const { ctx, aufrufe } = attrappe();
    const r = await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(ZWEI_OBJEKTE, ctx) as Zeile;
    expect(r.fehler).toEqual([]);
    expect(r.vorgang).toBe('aufteilen');
    expect(r.freigabe_code).toMatch(/^[0-9A-F]{8}$/);
    const geprueft = aufrufe.find((a) => a.name === 'zahlung_aufteilung_pruefen')!.args;
    const teile = geprueft.p_teile as Zeile[];
    expect(teile.map((t) => t.betrag)).toEqual([-200, -100]);
    expect(teile[0].kostenpositionen).toEqual([
      expect.objectContaining({ nebenkostenart_id: ART_WASSER, neue_kostenart: null, betrag: 150 }),
      expect.objectContaining({ nebenkostenart_id: null, neue_kostenart: { name: 'Grundsteuer', ist_umlagefaehig: true, verteilerschluessel_art: 'gleich' }, betrag: 50 }),
    ]);
    // Feste Kennungen: Vorschau und Ausführen bauen dieselbe Eingabe
    expect(teile[0].id).toBe(await festeKennung(ZAHLUNG, 0, 'teil', 0));
    const zweite = await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(ZWEI_OBJEKTE, attrappe().ctx) as Zeile;
    expect(zweite.freigabe_code).toBe(r.freigabe_code);
    // Andere Beträge, anderer Code
    const anders = structuredClone(ZWEI_OBJEKTE);
    anders.teile[1].betrag = 99;
    anders.teile[0].betrag = 201;
    anders.teile[0].kostenarten![0].betrag = 151;
    expect((await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(anders, attrappe().ctx) as Zeile).freigabe_code).not.toBe(r.freigabe_code);
  });

  it('gibt keinen Code bei Fehlern, Sperren oder unverändertem Stand und meldet die Summe', async () => {
    const falsch = structuredClone(ZWEI_OBJEKTE);
    falsch.teile[1].betrag = 90;
    const r = await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(falsch, attrappe().ctx) as Zeile;
    expect(r.freigabe_code).toBeNull();
    expect(r.fehler).toContainEqual(expect.stringMatching(/fehlen: 10\.00 €/));
    const gesperrt = await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(ZWEI_OBJEKTE, attrappe({ auswertung: { sperren: ['Darlehen'] } }).ctx) as Zeile;
    expect(gesperrt.freigabe_code).toBeNull();
    const gleich = await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(ZWEI_OBJEKTE, attrappe({ auswertung: { unveraendert: true } }).ctx) as Zeile;
    expect(gleich.freigabe_code).toBeNull();
  });

  it('lehnt Kostenarten ohne Objekt und unbekannte Kostenarten ab, ehe etwas geprüft wird', async () => {
    const ohneObjekt = { zahlung_id: ZAHLUNG, teile: [{ betrag: 300, kategorie: 'Nebenkosten', kostenarten: [{ kostenart: 'grundsteuer', betrag: 1, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-01-31' }] }] };
    await expect(werkzeug('zahlung_aufteilen_vorschau').ausfuehren(ohneObjekt, attrappe().ctx)).rejects.toThrow(/brauchen ein Objekt/);
    const unbekannt = structuredClone(ZWEI_OBJEKTE);
    unbekannt.teile[0].kostenarten![0].kostenart = 'Fantasiekosten';
    await expect(werkzeug('zahlung_aufteilen_vorschau').ausfuehren(unbekannt, attrappe().ctx)).rejects.toThrow(/Unbekannte Kostenart „Fantasiekosten“/);
    const beides = { zahlung_id: ZAHLUNG, teile: [{ betrag: 300, kategorie: 'Miete', mietvertrag_id: VERTRAG, objekt_id: OBJ_A }] };
    await expect(werkzeug('zahlung_aufteilen_vorschau').ausfuehren(beides, attrappe().ctx)).rejects.toThrow(Fachfehler);
  });

  it('führt beim Bearbeiten vorhandene Teile und Kostenpositionen weiter, damit ihre Abrechnungsanteile bleiben', async () => {
    const { ctx, aufrufe } = attrappe({ gelesen: AUFGETEILT });
    await werkzeug('zahlung_aufteilen_vorschau').ausfuehren({
      zahlung_id: ZAHLUNG,
      teile: [
        { betrag: 180, objekt_id: OBJ_A, kategorie: 'Nebenkosten', kostenarten: [{ kostenart: 'wasserversorgung', betrag: 180, zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }] },
        { betrag: 100, objekt_id: OBJ_B, kategorie: 'Nichtmiete' },
        { betrag: 20, kategorie: 'Ignorieren' },
      ],
    }, ctx);
    const args = aufrufe.find((a) => a.name === 'zahlung_aufteilung_pruefen')!.args;
    const teile = args.p_teile as Zeile[];
    expect(args.p_version).toBe(3);
    expect(teile[0].id).toBe('aaaaaaaa-0000-4000-8000-000000000001');
    expect((teile[0].kostenpositionen as Zeile[])[0].id).toBe('kkkkkkkk-0000-4000-8000-000000000001');
    expect(teile[1].id).toBe('aaaaaaaa-0000-4000-8000-000000000002');
    expect(teile[2].id).toBe(await festeKennung(ZAHLUNG, 3, 'teil', 2));
  });
});

describe('zahlung_aufteilen', () => {
  const mitCode = async (o: Parameters<typeof attrappe>[0] = {}) => {
    const r = await werkzeug('zahlung_aufteilen_vorschau').ausfuehren(ZWEI_OBJEKTE, attrappe(o).ctx) as Zeile;
    return { ...ZWEI_OBJEKTE, freigabe_code: r.freigabe_code as string };
  };

  it('braucht das Recht zahlungen_aufteilen', async () => {
    const { ctx, aufrufe } = attrappe({ rechte: ['dokumente_ablegen'] });
    await expect(werkzeug('zahlung_aufteilen').ausfuehren(await mitCode(), ctx)).rejects.toThrow(ohneKiRechtMeldung('zahlungen_aufteilen'));
    expect(aufrufe.some((a) => a.name === 'zahlung_aufteilung_speichern')).toBe(false);
  });

  it('speichert nur mit passendem Code', async () => {
    const { ctx, aufrufe } = attrappe();
    await expect(werkzeug('zahlung_aufteilen').ausfuehren({ ...ZWEI_OBJEKTE, freigabe_code: '00000000' }, ctx)).rejects.toThrow(/Freigabe-Code passt nicht/);
    expect(aufrufe.some((a) => a.name === 'zahlung_aufteilung_speichern')).toBe(false);

    const gut = attrappe();
    const r = await werkzeug('zahlung_aufteilen').ausfuehren(await mitCode(), gut.ctx) as Zeile;
    expect(r).toMatchObject({ ok: true, aufteilung_id: 'neu-1', version: 1 });
    const speichern = gut.aufrufe.find((a) => a.name === 'zahlung_aufteilung_speichern')!.args;
    expect(speichern).toMatchObject({ p_zahlung_id: ZAHLUNG, p_version: null, p_abrechnungen_bestaetigt: false });
    expect((speichern.p_teile as Zeile[]).map((t) => t.betrag)).toEqual([-200, -100]);
  });

  it('verlangt die Bestätigung, wenn eine erstellte Abrechnung berührt ist', async () => {
    const auswertung = { betroffene_abrechnungen: [{ abrechnung_id: 'ab1', mietvertrag_id: VERTRAG, objekt_id: OBJ_A, abrechnungsjahr: 2025, stand: 'versandt' }] };
    const eingabe = await mitCode({ auswertung });
    const ohne = attrappe({ auswertung });
    await expect(werkzeug('zahlung_aufteilen').ausfuehren(eingabe, ohne.ctx)).rejects.toThrow(/\(2025\).*abrechnungen_bestaetigt/s);
    expect(ohne.aufrufe.some((a) => a.name === 'zahlung_aufteilung_speichern')).toBe(false);
    const mit = attrappe({ auswertung });
    await werkzeug('zahlung_aufteilen').ausfuehren({ ...eingabe, abrechnungen_bestaetigt: true }, mit.ctx);
    expect(mit.aufrufe.find((a) => a.name === 'zahlung_aufteilung_speichern')!.args.p_abrechnungen_bestaetigt).toBe(true);
  });

  it('ändert bei einem wiederholten Aufruf nichts (schon so gespeichert)', async () => {
    const { ctx, aufrufe } = attrappe({ auswertung: { unveraendert: true } });
    const r = await werkzeug('zahlung_aufteilen').ausfuehren({ ...ZWEI_OBJEKTE, freigabe_code: 'ABCDEF12' }, ctx) as Zeile;
    expect(r).toMatchObject({ ok: true, unveraendert: true });
    expect(aufrufe.some((a) => a.name === 'zahlung_aufteilung_speichern')).toBe(false);
  });

  it('speichert nicht, wenn die Datenbank Fehler oder Sperren meldet', async () => {
    const eingabe = await mitCode();
    const { ctx, aufrufe } = attrappe({ auswertung: { sperren: ['Die Zahlung ist einer Darlehensrate zugeordnet.'] } });
    await expect(werkzeug('zahlung_aufteilen').ausfuehren(eingabe, ctx)).rejects.toThrow(/Darlehensrate/);
    expect(aufrufe.some((a) => a.name === 'zahlung_aufteilung_speichern')).toBe(false);
  });
});

describe('zahlung_aufteilung_aufheben', () => {
  it('zeigt, was zurückkommt, und hebt nur mit passendem Code auf', async () => {
    const v = await werkzeug('zahlung_aufteilung_aufheben_vorschau').ausfuehren({ zahlung_id: ZAHLUNG }, attrappe({ gelesen: AUFGETEILT }).ctx) as Zeile;
    expect(v.freigabe_code).toMatch(/^[0-9A-F]{8}$/);
    expect((v.entfallende_teile as Zeile[])).toHaveLength(2);
    expect(JSON.stringify(v)).not.toMatch(/DE02120300000000202051/);

    const falsch = attrappe({ gelesen: AUFGETEILT });
    await expect(werkzeug('zahlung_aufteilung_aufheben').ausfuehren({ zahlung_id: ZAHLUNG, freigabe_code: '00000000' }, falsch.ctx)).rejects.toThrow(/Freigabe-Code/);
    expect(falsch.aufrufe.some((a) => a.name === 'zahlung_aufteilung_aufheben')).toBe(false);

    const gut = attrappe({ gelesen: AUFGETEILT });
    await werkzeug('zahlung_aufteilung_aufheben').ausfuehren({ zahlung_id: ZAHLUNG, freigabe_code: v.freigabe_code }, gut.ctx);
    expect(gut.aufrufe.find((a) => a.name === 'zahlung_aufteilung_aufheben')!.args).toMatchObject({ p_version: 3, p_abrechnungen_bestaetigt: false });
  });

  it('meldet eine nicht aufgeteilte Zahlung in der Vorschau und erkennt ein schon erfolgtes Aufheben', async () => {
    await expect(werkzeug('zahlung_aufteilung_aufheben_vorschau').ausfuehren({ zahlung_id: ZAHLUNG }, attrappe().ctx)).rejects.toThrow(/nicht aufgeteilt/);
    const { ctx, aufrufe } = attrappe({ gelesen: 'fehlt', aufheben: { ok: true, unveraendert: true, zahlung_id: ZAHLUNG } });
    const r = await werkzeug('zahlung_aufteilung_aufheben').ausfuehren({ zahlung_id: 'aaaaaaaa-0000-4000-8000-000000000001', freigabe_code: 'ABCDEF12' }, ctx);
    expect(r).toMatchObject({ ok: true, unveraendert: true });
    // Die DB-Funktion entscheidet anhand des Protokolls; ohne Version kann sie nichts Neues aufheben
    expect(aufrufe.find((a) => a.name === 'zahlung_aufteilung_aufheben')!.args.p_version).toBeNull();
  });

  it('braucht das Recht zahlungen_aufteilen', async () => {
    await expect(werkzeug('zahlung_aufteilung_aufheben').ausfuehren({ zahlung_id: ZAHLUNG, freigabe_code: 'ABCDEF12' }, attrappe({ rechte: [] }).ctx))
      .rejects.toThrow(ohneKiRechtMeldung('zahlungen_aufteilen'));
  });
});
