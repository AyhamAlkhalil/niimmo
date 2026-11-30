import { describe, expect, it } from "vitest";
import {
  OFFENE_UEBERGABE_SCHLUESSEL,
  WIEDERAUFNAHME_STUNDEN,
  offeneUebergabeLesen,
  offeneUebergabeMerken,
  offeneUebergabeVergessen,
  type UebergabeVertragInfo,
} from "./uebergabeSitzung";

const speicher = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
};

const VERTRAG: UebergabeVertragInfo = {
  id: "11111111-1111-1111-1111-111111111111",
  einheit: {
    id: "e1",
    etage: "1. OG links",
    mietsache: "Wohnung, 1. OG links, 3 Zimmer, 72,5 m²",
    immobilie_id: "i1",
    immobilie: { id: "i1", name: "Musterhaus", adresse: "Musterstraße 12, 31319 Sehnde" },
  },
};
const JETZT = new Date("2026-11-30T12:00:00Z");

describe("offene Übergabe", () => {
  it("merkt sich die Übergabe samt Anzeigedaten und liest sie unverändert zurück", () => {
    const a = speicher();
    expect(offeneUebergabeMerken(a, { art: "einzug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "Anna Bäcker", phase: "erfassen" }, JETZT)).toBe(true);
    const r = offeneUebergabeLesen(a, new Date("2026-11-30T12:05:00Z"));
    expect(r).toEqual({
      version: 1,
      art: "einzug",
      vertragIds: [VERTRAG.id],
      vertraege: [VERTRAG],
      mieterName: "Anna Bäcker",
      phase: "erfassen",
      aktualisiertAm: JETZT.toISOString(),
    });
  });

  it("nach dem Speichern: Versand mit Protokollpfad", () => {
    const a = speicher();
    offeneUebergabeMerken(a, { art: "auszug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "versand", pdfPfad: "uebergabeprotokolle/x.pdf" }, JETZT);
    expect(offeneUebergabeLesen(a, JETZT)).toMatchObject({ phase: "versand", pdfPfad: "uebergabeprotokolle/x.pdf", art: "auszug" });
  });

  it("Versand ohne Protokollpfad taugt nicht", () => {
    const a = speicher();
    offeneUebergabeMerken(a, { art: "auszug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "versand" }, JETZT);
    expect(offeneUebergabeLesen(a, JETZT)).toBeNull();
    expect(a.m.has(OFFENE_UEBERGABE_SCHLUESSEL)).toBe(false);
  });

  it(`nach mehr als ${WIEDERAUFNAHME_STUNDEN} Stunden nicht mehr — und weg`, () => {
    const a = speicher();
    offeneUebergabeMerken(a, { art: "einzug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "erfassen" }, JETZT);
    const spaeter = new Date(JETZT.getTime() + (WIEDERAUFNAHME_STUNDEN * 60 + 1) * 60 * 1000);
    expect(offeneUebergabeLesen(a, spaeter)).toBeNull();
    expect(a.m.has(OFFENE_UEBERGABE_SCHLUESSEL)).toBe(false);
  });

  it("aus der Zukunft (Uhr zurückgestellt): nicht mehr, sonst gälte er unbegrenzt", () => {
    const a = speicher();
    offeneUebergabeMerken(a, { art: "einzug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "erfassen" }, new Date(JETZT.getTime() + 36 * 3600 * 1000));
    expect(offeneUebergabeLesen(a, JETZT)).toBeNull();
    // Wenige Minuten voraus (Abgleich der Uhr) sind in Ordnung
    offeneUebergabeMerken(a, { art: "einzug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "erfassen" }, new Date(JETZT.getTime() + 60 * 1000));
    expect(offeneUebergabeLesen(a, JETZT)).not.toBeNull();
  });

  it("beschädigt, fremd oder unvollständig: null statt eines halben Dialogs", () => {
    for (const wert of [
      "{kaputt",
      JSON.stringify({ version: 2 }),
      JSON.stringify({ version: 1, art: "einzug", phase: "erfassen", aktualisiertAm: JETZT.toISOString(), vertragIds: ["a"], vertraege: [] }),
      // Vertrag ohne Adresse
      JSON.stringify({ version: 1, art: "einzug", phase: "erfassen", aktualisiertAm: JETZT.toISOString(), vertragIds: ["a"], vertraege: [{ id: "a", einheit: { id: "e", immobilie: { name: "x" } } }] }),
      // Reihenfolge der IDs passt nicht zu den Verträgen
      JSON.stringify({ version: 1, art: "einzug", phase: "erfassen", aktualisiertAm: JETZT.toISOString(), vertragIds: ["b"], vertraege: [VERTRAG] }),
      JSON.stringify({ version: 1, art: "umzug", phase: "erfassen", aktualisiertAm: JETZT.toISOString(), vertragIds: [VERTRAG.id], vertraege: [VERTRAG] }),
    ]) {
      const a = speicher();
      a.setItem(OFFENE_UEBERGABE_SCHLUESSEL, wert);
      expect(offeneUebergabeLesen(a, JETZT)).toBeNull();
      expect(a.m.has(OFFENE_UEBERGABE_SCHLUESSEL)).toBe(false);
    }
  });

  it("fremde Felder in den Verträgen werden nicht übernommen", () => {
    const a = speicher();
    a.setItem(
      OFFENE_UEBERGABE_SCHLUESSEL,
      JSON.stringify({
        version: 1, art: "einzug", phase: "erfassen", aktualisiertAm: JETZT.toISOString(), mieterName: 7,
        vertragIds: [VERTRAG.id],
        vertraege: [{ ...VERTRAG, boese: "<script>", einheit: { ...VERTRAG.einheit, nummer: 12 } }],
      })
    );
    const r = offeneUebergabeLesen(a, JETZT)!;
    expect(r.vertraege[0]).toEqual(VERTRAG);
    expect(r.mieterName).toBe("");
  });

  it("Vergessen löscht den Merker; ohne Ablage passiert nichts", () => {
    const a = speicher();
    offeneUebergabeMerken(a, { art: "einzug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "erfassen" }, JETZT);
    offeneUebergabeVergessen(a);
    expect(offeneUebergabeLesen(a, JETZT)).toBeNull();
    expect(offeneUebergabeLesen(null, JETZT)).toBeNull();
    expect(offeneUebergabeMerken(null, { art: "einzug", vertragIds: [], vertraege: [], mieterName: "", phase: "erfassen" })).toBe(false);
  });

  it("voller Speicher: false statt Absturz", () => {
    const a = { getItem: () => null, setItem: () => { throw new Error("QuotaExceeded"); }, removeItem: () => {} };
    expect(offeneUebergabeMerken(a, { art: "einzug", vertragIds: [VERTRAG.id], vertraege: [VERTRAG], mieterName: "", phase: "erfassen" })).toBe(false);
  });
});
