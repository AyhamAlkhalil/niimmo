import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alsJson, ausfuehrenSql, fuerObjekt, planFehler, planPruefsumme, planSql } from "./reparaturSql.mjs";

const ID = "11111111-1111-4111-8111-111111111111";
const LAUF = "22222222-2222-4222-8222-222222222222";
const nummer = { schritt: "nummer_uebersicht", tabelle: "einheiten", zeile: ID, spalte: "kaltwasser_zaehler", vorher: "ALT", nachher: "NEU", zaehler_id: ID, beleg: "Zähler der jüngsten Ablesung", objekt_id: ID, objekt: "Objekt 9 " };
const protokoll = { schritt: "protokollstand", tabelle: "zaehlerstand_historie", zeile: ID, zaehler_id: ID, beleg: "Übergabeprotokoll", objekt: "Objekt 2", neu: { stand: 198.01, am_vertrag: 198.01, ersetzt: null, protokoll_pfad: "p.pdf", platz_leer: false } };
const mit = (neu, rest = {}) => ({ ...protokoll, ...rest, neu: { ...protokoll.neu, ...neu } });

describe("Zählerreparatur: was ein Plan darf", () => {
  it("nimmt einen gültigen Plan an", () => expect(planFehler([nummer, protokoll])).toEqual([]));

  it("lehnt fremde Tabellen, Spalten und Schritte ab — der Plan ist eine bearbeitbare Datei", () => {
    expect(planFehler([{ ...nummer, spalte: "qm" }])[0]).toMatch(/darf nicht geändert werden/);
    expect(planFehler([{ ...nummer, tabelle: "mietvertrag", spalte: "kaltmiete" }])[0]).toMatch(/darf nicht geändert werden/);
    expect(planFehler([{ ...nummer, tabelle: "zaehlerstand_historie", spalte: "stand" }])[0]).toMatch(/darf nicht geändert werden/);
    expect(planFehler([{ ...nummer, schritt: "loeschen" }])[0]).toMatch(/Unbekannter Schritt/);
    expect(planFehler([{ ...nummer, zeile: "1; drop table x" }])[0]).toMatch(/Zeile fehlt/);
  });

  it("schreibt einen Protokollstand nur, wenn der Vertrag dasselbe sagt; ersetzt wird höchstens eine Null", () => {
    expect(planFehler([mit({ am_vertrag: 694 })])[0]).toMatch(/Vertrag nennt 694/);
    expect(planFehler([mit({ am_vertrag: null })])[0]).toMatch(/keinen Stand/);
    expect(planFehler([mit({ protokoll_pfad: null })])[0]).toMatch(/Protokoll gehört nicht/);
    expect(planFehler([mit({ stand: 3259, am_vertrag: 0, ersetzt: 0 })])).toEqual([]);
    expect(planFehler([mit({ stand: 1301, am_vertrag: 694, ersetzt: 694 })])[0]).toMatch(/nur eine Null/);
  });

  it("nimmt einen neuen Stand nur im dafür vorgesehenen Schritt an", () => {
    expect(planFehler([{ ...nummer, neu: { ersetzt: 1234 } }])[0]).toMatch(/nur zum Schritt protokollstand/);
    expect(planFehler([{ ...protokoll, neu: null }])[0]).toMatch(/nur zum Schritt protokollstand/);
  });

  it("erkennt einen nach dem Probelauf bearbeiteten Plan", () => {
    expect(planPruefsumme(JSON.parse(JSON.stringify([nummer, protokoll])))).toBe(planPruefsumme([nummer, protokoll]));
    expect(planPruefsumme([nummer, mit({ stand: 99999 })])).not.toBe(planPruefsumme([nummer, protokoll]));
  });

  it("rät keinen Zähler: ohne eindeutigen nur an einem Platz ganz ohne Zähler", () => {
    expect(planFehler([mit({}, { zaehler_id: null })])[0]).toMatch(/nicht eindeutig/);
    expect(planFehler([mit({ platz_leer: true }, { zaehler_id: null })])).toEqual([]);
  });

  it("schränkt auf ein Objekt ein", () => {
    expect(fuerObjekt([nummer, protokoll], "objekt 9")).toEqual([nummer]);
    expect(fuerObjekt([nummer, protokoll], ID)).toEqual([nummer]);
    expect(fuerObjekt([nummer, protokoll], undefined)).toHaveLength(2);
  });
});

describe("Zählerreparatur: SQL", () => {
  it("bettet Text sicher ein", () => {
    expect(alsJson([{ a: "'; drop table x; --" }])).toBe(`$plan$[{"a":"'; drop table x; --"}]$plan$::jsonb`);
    expect(() => alsJson("$plan$; drop table x")).toThrow();
  });
  it("der Probelauf liest nur", () => {
    expect(planSql()).not.toMatch(/\b(insert|update|delete|alter|create|drop)\b/i);
  });
  it("die Ausführung ist eine Transaktion und löscht nichts", () => {
    const sql = ausfuehrenSql([nummer], LAUF);
    expect(sql.match(/^begin;$/gm)).toHaveLength(1);
    expect(sql.match(/^commit;$/gm)).toHaveLength(1);
    expect(sql).not.toMatch(/\bdelete\b/i);
  });
  it("die Belege nennen Verträge und Dokumente nur als ID und haben ein plausibles Datum", () => {
    const belege = JSON.parse(readFileSync("scripts/zaehler/belege-2026-12-23.json", "utf-8"));
    for (const b of belege.ablesungen) {
      expect(b.mietvertrag_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(b.dokument_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(b.datum >= "2023-01-01" && b.datum <= "2026-12-23").toBe(true);
      expect(b.stand).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(belege.ablesungen.map((b) => `${b.mietvertrag_id}${b.zaehler_typ}${b.anlass}`)).size).toBe(belege.ablesungen.length);
  });
});
