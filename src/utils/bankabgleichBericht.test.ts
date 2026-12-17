import { describe, expect, it } from "vitest";
import { berichtCsv, pruefeDateien, pruefZeitraum, type BerichtBestand, type PruefDatei } from "./bankabgleichBericht";

// Erfundene Testdaten, keine echten Mieter oder Konten
const IBAN_A = "DE02100100100006820101";
const IBAN_B = "DE02200505501015871393";

const buchung = (tag: string, betrag: number, iban: string, vz: string, name = "Zahler GmbH") => ({
  buchungsdatum: tag,
  betrag,
  iban,
  verwendungszweck: vz,
  empfaengername: name,
});

const bestand = (id: string, tag: string, betrag: number, iban: string, vz: string, extra: Partial<BerichtBestand> = {}): BerichtBestand => ({
  id,
  ...buchung(tag, betrag, iban, vz),
  ...extra,
});

describe("pruefeDateien", () => {
  it("ordnet vorhanden, fehlt und nicht lesbar je Datei ein", () => {
    const datei: PruefDatei = {
      name: "maerz.csv",
      zeilen: [
        buchung("2026-03-02", -1200, IBAN_A, "Darlehen 4711 Rate Maerz"),
        buchung("2026-03-03", -89.5, IBAN_B, "Versicherung Police 123456"),
      ],
      nichtLesbar: [{ zeile: 7, grund: "Betrag nicht lesbar" }],
    };
    const b = [bestand("b1", "2026-03-02", -1200, IBAN_A, "Darlehen 4711 Rate Maerz", { kategorie: "Nichtmiete" })];
    const bericht = pruefeDateien([datei], b, null);

    expect(bericht.gesamt.vorhanden).toBe(1);
    expect(bericht.gesamt.fehlt).toBe(1);
    expect(bericht.gesamt.nicht_lesbar).toBe(1);
    expect(bericht.dateien[0].zeilen_datei).toBe(3);
    const fehlt = bericht.zeilen.find((z) => z.art === "fehlt");
    expect(fehlt?.zeile).toBe(2);
    expect(bericht.zeilen.find((z) => z.art === "vorhanden")?.bestand_kategorie).toBe("Nichtmiete");
  });

  it("meldet eine zweite gleichartige Bestandsbuchung als möglicherweise doppelt", () => {
    const datei: PruefDatei = { name: "a.csv", zeilen: [buchung("2026-03-02", -1200, IBAN_A, "Darlehen 4711 Rate Maerz")] };
    const b = [
      bestand("b1", "2026-03-02", -1200, IBAN_A, "Darlehen 4711 Rate Maerz"),
      bestand("b2", "2026-03-02", -1200, IBAN_A, " Darlehen 4711 Rate Maerz", { mietvertrag_id: null, immobilie_id: "o1" }),
    ];
    const bericht = pruefeDateien([datei], b, []);
    expect(bericht.gesamt.vorhanden).toBe(1);
    expect(bericht.gesamt.moeglicherweise_doppelt).toBe(1);
    const doppelt = bericht.zeilen.find((z) => z.art === "moeglicherweise_doppelt");
    expect(doppelt?.bestand_ids).toEqual(["b2"]);
    expect(doppelt?.bestand_bezug).toBe("objekt");
  });

  it("zählt eine Bestandsbuchung, die eine andere Datei abdeckt, nicht als nur im Bestand", () => {
    const konto1: PruefDatei = { name: "konto1.csv", zeilen: [buchung("2026-03-02", -1200, IBAN_A, "Darlehen 4711 Rate Maerz")] };
    const konto2: PruefDatei = { name: "konto2.csv", zeilen: [buchung("2026-03-03", 500, IBAN_B, "Miete Maerz Whg 3")] };
    const b = [
      bestand("b1", "2026-03-02", -1200, IBAN_A, "Darlehen 4711 Rate Maerz"),
      bestand("b2", "2026-03-03", 500, IBAN_B, "Miete Maerz Whg 3"),
    ];
    const bericht = pruefeDateien([konto1, konto2], b, []);
    expect(bericht.gesamt.vorhanden).toBe(2);
    expect(bericht.gesamt.nur_im_bestand).toBe(0);
  });

  it("nennt Bestandsbuchungen ohne Gegenüber genau einmal", () => {
    // Beide Dateien umfassen den 03.03. — die Bestandsbuchung darf trotzdem nur einmal erscheinen
    const d1: PruefDatei = { name: "a.csv", zeilen: [buchung("2026-03-02", -10, IBAN_A, "Gebuehr Kontofuehrung 0001"), buchung("2026-03-04", -11, IBAN_A, "Gebuehr Kontofuehrung 0003")] };
    const d2: PruefDatei = { name: "b.csv", zeilen: [buchung("2026-03-01", -20, IBAN_A, "Gebuehr Kontofuehrung 0002"), buchung("2026-03-05", -21, IBAN_A, "Gebuehr Kontofuehrung 0004")] };
    const b = [bestand("x", "2026-03-03", 77, IBAN_B, "Anderes Konto Gutschrift")];
    const bericht = pruefeDateien([d1, d2], b, []);
    expect(bericht.zeilen.filter((z) => z.art === "nur_im_bestand")).toHaveLength(1);
    expect(bericht.gesamt.nur_im_bestand).toBe(1);
  });

  it("stuft gleichen Betrag an anderem Tag als nicht eindeutig ein, mit Kandidat", () => {
    const datei: PruefDatei = { name: "a.csv", zeilen: [buchung("2026-03-05", -1200, IBAN_A, "Darlehen 4711 Rate Maerz")] };
    const b = [bestand("b1", "2026-03-03", -1200, IBAN_A, "Darlehen 4711 Rate Maerz")];
    const bericht = pruefeDateien([datei], b, []);
    expect(bericht.gesamt.nicht_eindeutig).toBe(1);
    expect(bericht.zeilen[0].bestand_ids).toEqual(["b1"]);
    // Kandidat ist gedeckt, also nicht zusätzlich „nur im Bestand“
    expect(bericht.gesamt.nur_im_bestand).toBe(0);
  });
});

describe("pruefZeitraum", () => {
  it("umfasst alle Dateien samt Toleranz", () => {
    const z = pruefZeitraum([
      { name: "a", zeilen: [buchung("2025-01-10", 1, IBAN_A, "x")] },
      { name: "b", zeilen: [buchung("2025-06-30", 1, IBAN_A, "y")] },
    ]);
    expect(z).toEqual({ von: "2025-01-05", bis: "2025-07-05" });
  });

  it("ist null ohne Zeilen", () => {
    expect(pruefZeitraum([{ name: "leer", zeilen: [] }])).toBeNull();
  });
});

describe("berichtCsv", () => {
  it("schreibt Semikolon, Dezimalkomma, BOM und entschärft Formeln", () => {
    const csv = berichtCsv([
      {
        datei: "a.csv",
        zeile: 1,
        art: "fehlt",
        buchungsdatum: "2026-03-02",
        betrag: -1200.5,
        empfaengername: "=HYPERLINK(\"x\")",
        verwendungszweck: "Rate; Maerz",
        iban: IBAN_A,
        grund: "kein Gegenstück",
        bestand_ids: [],
        bestand_kategorie: "",
        bestand_bezug: "",
        randtag: false,
      },
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const zeile = csv.split("\r\n")[1];
    expect(zeile).toContain("-1200,50");
    expect(zeile).toContain('"Rate; Maerz"');
    expect(zeile).toContain(`"'=HYPERLINK(""x"")"`);
    expect(zeile).toContain("Fehlt im Bestand");
  });
});
