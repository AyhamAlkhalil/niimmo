import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Datumskorrektur einer Ablesung (ablesungSpeichern, Aktion datum_korrigieren). Seit der Abnahmeprüfung 30.11.2026
 * (Befund 4.2) darf der Hausmeister nur das Datum seiner eigenen Ablesungen ändern; RLS lässt das UPDATE einer
 * fremden still ins Leere laufen. Dann eine eigene Meldung — für Admins bleibt alles wie bisher.
 */
const db = vi.hoisted(() => ({
  /** Zeilen, die das UPDATE zurückgibt (RLS: leer) */
  updateTreffer: [] as { id: string }[],
  /** Ob die Zeile beim Nachsehen nach dem leeren UPDATE noch da ist */
  nochDa: true,
  aufrufe: [] as string[],
}));

vi.mock("@/integrations/supabase/client", () => {
  const abfrage = (tabelle: string) => {
    const ops: string[] = [];
    const kette: Record<string, unknown> = {};
    const weiter = (op: string) => (...args: unknown[]) => {
      ops.push(`${op}:${args.map(String).join(",")}`);
      return kette;
    };
    for (const op of ["select", "eq", "is", "order", "update", "insert"]) kette[op] = weiter(op);
    const ergebnis = () => {
      db.aufrufe.push(`${tabelle} ${ops.join(" ")}`);
      const istUpdate = ops.some((o) => o.startsWith("update"));
      if (tabelle === "zaehlerstand_historie" && istUpdate) return { data: db.updateTreffer, error: null };
      if (tabelle === "zaehlerstand_historie" && ops.includes("select:id")) return { data: db.nochDa ? { id: "z1" } : null, error: null };
      if (tabelle === "zaehlerstand_historie") return { data: [{ id: "z1", stand: 120 }], error: null };
      return { data: { kaltwasser_stand_aktuell: 120, kaltwasser_stand_datum: "2026-11-02" }, error: null };
    };
    kette.maybeSingle = () => Promise.resolve(ergebnis());
    kette.then = (ok: (wert: unknown) => unknown, fehler?: (grund: unknown) => unknown) => Promise.resolve(ergebnis()).then(ok, fehler);
    return kette;
  };
  return { supabase: { from: (tabelle: string) => abfrage(tabelle) } };
});

import { AblesungNichtAenderbarFehler, ablesungSpeichern, zaehlerSpeicherFehler } from "./zaehlerAblesung";

const KORREKTUR = { art: "datum_korrigieren", stand: 120, vonDatum: "2026-11-01", aufDatum: "2026-11-02" } as const;

describe("ablesungSpeichern: Datum korrigieren", () => {
  beforeEach(() => {
    db.updateTreffer = [];
    db.nochDa = true;
    db.aufrufe = [];
  });

  it("verschiebt die Ablesung, wenn die Datenbank es zulässt (Admin, eigene Ablesung)", async () => {
    db.updateTreffer = [{ id: "z1" }];
    await expect(ablesungSpeichern({ einheitId: "e1" }, "kaltwasser", KORREKTUR, null)).resolves.toBeNull();
    // Kein zusätzliches Nachsehen, ob die Zeile noch da ist
    expect(db.aufrufe.some((a) => a.startsWith("zaehlerstand_historie select:id eq:id"))).toBe(false);
  });

  it("meldet eine fremde Ablesung mit eigener Meldung statt eines allgemeinen Fehlers", async () => {
    const versuch = ablesungSpeichern({ einheitId: "e1" }, "kaltwasser", KORREKTUR, null);
    await expect(versuch).rejects.toBeInstanceOf(AblesungNichtAenderbarFehler);
    await expect(ablesungSpeichern({ einheitId: "e1" }, "kaltwasser", KORREKTUR, null)).rejects.toThrow(
      "Diese Ablesung hat die Verwaltung erfasst – das Datum bitte dort korrigieren lassen.",
    );
  });

  it("bleibt beim bisherigen Fehler, wenn die Ablesung inzwischen gelöscht wurde", async () => {
    db.nochDa = false;
    const versuch = ablesungSpeichern({ einheitId: "e1" }, "kaltwasser", KORREKTUR, null);
    await expect(versuch).rejects.toThrow("Ablesung wurde nicht geändert");
    await expect(ablesungSpeichern({ einheitId: "e1" }, "kaltwasser", KORREKTUR, null)).rejects.not.toBeInstanceOf(
      AblesungNichtAenderbarFehler,
    );
  });
});

describe("zaehlerSpeicherFehler", () => {
  it("nennt den Zähler, die Ursache und was schon gespeichert ist", () => {
    expect(zaehlerSpeicherFehler(new AblesungNichtAenderbarFehler(), "KW", ["Zählernummer KW"])).toEqual({
      titel: "KW: Diese Ablesung hat die Verwaltung erfasst – das Datum bitte dort korrigieren lassen.",
      beschreibung: "Bereits gespeichert: Zählernummer KW.",
    });
  });

  it("bleibt bei anderen Fehlern allgemein und ohne Beschreibung, wenn nichts gespeichert wurde", () => {
    expect(zaehlerSpeicherFehler(new Error("Netz"), "Zählernummer", [])).toEqual({
      titel: "Fehler beim Speichern (Zählernummer)",
      beschreibung: undefined,
    });
    expect(zaehlerSpeicherFehler(new Error("Netz"), null, []).titel).toBe("Fehler beim Speichern");
  });
});
