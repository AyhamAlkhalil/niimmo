import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ablesungAktion, ablesungHinweis, entwurfNachfuehren } from "./zaehlerAblesung";

const HEUTE = "2026-11-26";
const aktuell = { stand: 21936.049, datum: "2026-11-07" };

describe("ablesungAktion", () => {
  it("neuer Stand wird eine Ablesung, ohne Datum zu heute", () => {
    expect(ablesungAktion({ stand: "22000,5", datum: "" }, aktuell, HEUTE)).toEqual({
      art: "neu", stand: 22000.5, datum: HEUTE, wirdAktuell: true,
    });
  });

  it("ein älterer Stand landet nur in der Historie und wird gemeldet", () => {
    const aktion = ablesungAktion({ stand: "21000", datum: "2026-01-01" }, aktuell, HEUTE);
    expect(aktion).toEqual({ art: "neu", stand: 21000, datum: "2026-01-01", wirdAktuell: false });
    expect(ablesungHinweis(aktion, aktuell)).toBe("Nur in der Historie gespeichert: Der aktuelle Stand vom 07.11.2026 ist neuer.");
  });

  it("gleicher Stand mit anderem Datum korrigiert das Datum, auch zurück (Meldung 07.11.2026)", () => {
    expect(ablesungAktion({ stand: "21936.049", datum: "2026-10-29" }, aktuell, HEUTE)).toEqual({
      art: "datum_korrigieren", stand: 21936.049, vonDatum: "2026-11-07", aufDatum: "2026-10-29",
    });
    expect(ablesungAktion({ stand: "21936,049", datum: "2026-11-20" }, aktuell, HEUTE)).toMatchObject({ art: "datum_korrigieren" });
  });

  it("nichts geändert → keine Aktion", () => {
    expect(ablesungAktion({ stand: "21936.049", datum: "2026-11-07" }, aktuell, HEUTE)).toEqual({ art: "keine" });
    expect(ablesungAktion({ stand: "", datum: "" }, { stand: null, datum: null }, HEUTE)).toEqual({ art: "keine" });
  });

  it("gleicher Stand mit geleertem Datumsfeld verschiebt nichts", () => {
    expect(ablesungAktion({ stand: "21936.049", datum: "" }, aktuell, HEUTE)).toEqual({ art: "keine" });
  });

  it("ein vorhandener Stand lässt sich nicht leeren", () => {
    expect(ablesungAktion({ stand: "  ", datum: "2026-11-07" }, aktuell, HEUTE)).toMatchObject({ art: "ungueltig" });
  });

  it("Zukunft, Unlesbares und Minus sind ungültig", () => {
    expect(ablesungAktion({ stand: "100", datum: "2026-11-27" }, aktuell, HEUTE)).toMatchObject({ art: "ungueltig" });
    expect(ablesungAktion({ stand: "12.345.678", datum: "" }, aktuell, HEUTE)).toMatchObject({ art: "ungueltig" });
    expect(ablesungAktion({ stand: "-5", datum: "" }, aktuell, HEUTE)).toMatchObject({ art: "ungueltig" });
    expect(ablesungAktion({ stand: "5", datum: "11/26/2026" }, aktuell, HEUTE)).toMatchObject({ art: "ungueltig" });
  });

  it("ohne bisherigen Stand wird jede Ablesung aktuell", () => {
    expect(ablesungAktion({ stand: "4275", datum: "2020-01-01" }, { stand: null, datum: null }, HEUTE)).toEqual({
      art: "neu", stand: 4275, datum: "2020-01-01", wirdAktuell: true,
    });
  });

  it("Stand aus der Datenbank als Text und Datum mit Uhrzeit", () => {
    expect(ablesungAktion({ stand: "40.71", datum: "2026-01-23" }, { stand: "40.71", datum: "2026-01-23T00:00:00" }, HEUTE)).toEqual({ art: "keine" });
  });

  it("kein Hinweis, wenn die Ablesung aktuell wird oder nur das Datum korrigiert wird", () => {
    expect(ablesungHinweis({ art: "neu", stand: 22000, datum: HEUTE, wirdAktuell: true }, aktuell)).toBeNull();
    expect(ablesungHinweis({ art: "neu", stand: 1, datum: HEUTE, wirdAktuell: true }, { stand: null, datum: null })).toBeNull();
    expect(ablesungHinweis({ art: "datum_korrigieren", stand: 1, vonDatum: "2026-11-07", aufDatum: "2026-10-29" }, aktuell)).toBeNull();
  });
});

describe("Hinweise auf auffällige Stände (23.12.2026)", () => {
  it("kleinerer Stand: Zählerwechsel oder Tippfehler", () => {
    // Kundenfall Bennigsen: 198,066 m³, danach 0,05 m³ am vermeintlich selben Zähler
    const vorher = { stand: 198.066, datum: "2026-04-17" };
    const hinweis = ablesungHinweis(ablesungAktion({ stand: "0,05", datum: "2026-04-18" }, vorher, HEUTE), vorher);
    expect(hinweis).toContain("kleiner als der vom 17.04.2026 (198,066)");
    expect(hinweis).toContain("gewechselt");
  });

  it("zweiter Stand am selben Tag", () => {
    const vorher = { stand: 0.75, datum: HEUTE };
    expect(ablesungHinweis(ablesungAktion({ stand: "0,9", datum: "" }, vorher, HEUTE), vorher)).toBe(
      "Am 26.11.2026 stehen jetzt zwei Stände: 0,75 und 0,9. Den falschen bitte in der Historie löschen."
    );
  });
});

describe("Verdrahtung: Masken schreiben nur Ablesungen", () => {
  const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
  // Der aktuelle Stand folgt seit 26.11.2026 in der Datenbank der Historie (Migration 20261126100000)
  const DIREKT_GESCHRIEBEN = /(_stand_aktuell|_stand\$\{suffix\}|_datum\$\{suffix\})`\]\s*=|\[standField\]\s*:|\[datumField\]\s*:/;

  it.each([
    "../components/dashboard/ZaehlerVerwaltung.tsx",
    "../components/dashboard/HausmeisterDashboard.tsx",
    "../components/dashboard/ImmobilienDetail.tsx",
  ])("%s", (datei) => {
    const quelle = lies(datei);
    expect(quelle).toContain("ablesungAktion(");
    expect(quelle).toContain("ablesungSpeichern(");
    expect(quelle).not.toMatch(DIREKT_GESCHRIEBEN);
  });

  it("Korrekturen in Historie, Zählerdialog und Vertragsansicht laden alle Zähleransichten neu", () => {
    for (const datei of ["ZaehlerHistorie.tsx", "zaehler/ZaehlerDialog.tsx", "mietvertrag-details/VertragszaehlerstandDialog.tsx", "NewTenantContractDialog.tsx"]) {
      expect(lies(`../components/dashboard/${datei}`), datei).toContain("zaehlerAnsichtenAktualisieren(");
    }
  });

  it("Vertragsbearbeitung und Neuvertrag schreiben Ein- und Auszugsstände nur über die Datenbankfunktion (23.12.2026)", () => {
    // Bis dahin schrieben beide den Stand an den Vertrag und dazu eine Ablesung mit dem Mietbeginn als Ablesetag
    expect(lies("../hooks/useMietvertragMutations.ts")).not.toMatch(/_einzug|_auszug|zaehlerstand_historie/);
    const neu = lies("../components/dashboard/NewTenantContractDialog.tsx");
    expect(neu).toContain("vertragszaehlerstandSpeichern(");
    expect(neu).not.toMatch(/from\(['"]zaehlerstand_historie/);
    expect(neu).toContain("datum: contractData.einzug_abgelesen_am");
  });

  it("eine vorhandene Nummer ändert nur der Zählerdialog, nie ein freies Textfeld", () => {
    for (const datei of ["ZaehlerVerwaltung.tsx", "HausmeisterDashboard.tsx", "ImmobilienDetail.tsx"]) {
      const quelle = lies(`../components/dashboard/${datei}`);
      expect(quelle, datei).toContain("<ZaehlerNummerFeld");
      expect(quelle, datei).not.toMatch(/<Input\s+placeholder="(Zähler-Nr\.|Nr\.|Zählernr\.)"/);
    }
    expect(lies("../components/dashboard/zaehler/ZaehlerNummerFeld.tsx")).toContain("ZaehlerDialog");
  });

  it("die Migration hält aktuellen Stand und Historie in beide Richtungen zusammen", () => {
    const sql = lies("../../supabase/migrations/20261126100000_aktueller_zaehlerstand_aus_historie.sql");
    expect(sql).toMatch(/create trigger zaehlerstand_historie_nachziehen\s+after insert or delete or update/);
    expect(sql).toMatch(/create trigger zaehlerstand_direkt_als_ablesung\s+after update of kaltwasser_stand_aktuell/);
    expect(sql).toMatch(/on public\.immobilien/);
  });
});

describe("offener Entwurf nach einer Berichtigung in der Historie (Review 24.12.2026)", () => {
  const basis = { strom_zaehler: "1 ABC", strom_stand: "500", strom_datum: "2026-12-01", gas_stand: "20" };
  it("unberührte Felder folgen, Eingetipptes bleibt", () => {
    expect(entwurfNachfuehren({ ...basis, gas_stand: "25" }, basis, { ...basis, strom_zaehler: "1ABC", strom_stand: "450", gas_stand: "21" }))
      .toEqual({ strom_zaehler: "1ABC", strom_stand: "450", strom_datum: "2026-12-01", gas_stand: "25" });
  });
  it("danach schreibt das Speichern den alten Stand nicht mehr zurück", () => {
    const entwurf = entwurfNachfuehren(basis, basis, { ...basis, strom_stand: "450" });
    expect(ablesungAktion({ stand: entwurf.strom_stand, datum: entwurf.strom_datum }, { stand: 450, datum: "2026-12-01" }, "2026-12-24")).toEqual({ art: "keine" });
  });
  it("ohne Änderung bleibt es dasselbe Objekt (kein neues Zeichnen)", () => expect(entwurfNachfuehren(basis, { ...basis }, { ...basis })).toBe(basis));
});
