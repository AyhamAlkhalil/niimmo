import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  getVertragsende,
  getCurrentContract,
  istGekuendigt,
  mietendeFelder,
  fristloseKuendigungFelder,
  raeumungsfristInTagen,
  vertragsendeDerKuendigung,
  statusNachMietende,
  istVergangenerTag,
  istLaufenderVertrag,
  getLaufenderVertrag,
  summiereLaufendeMieten,
  raeumungsfristAbgelaufen,
  felderKuendigungErledigt,
} from "./contractUtils";

const STICHTAG = new Date(2026, 8, 3); // 03.09.2026

describe("getVertragsende", () => {
  it("nimmt ende_datum als fuehrende Quelle", () => {
    expect(getVertragsende({ ende_datum: "2026-09-30", kuendigungsdatum: "2026-11-30" }))
      .toBe("2026-09-30");
  });

  it("faellt auf kuendigungsdatum zurueck, wenn ende_datum fehlt", () => {
    // Altbestand und Importe koennen weiterhin ohne ende_datum ankommen.
    expect(getVertragsende({ ende_datum: null, kuendigungsdatum: "2026-09-30" }))
      .toBe("2026-09-30");
  });

  it("liefert null fuer unbefristete Vertraege", () => {
    expect(getVertragsende({ ende_datum: null, kuendigungsdatum: null })).toBeNull();
    expect(getVertragsende(null)).toBeNull();
  });
});

describe("istGekuendigt", () => {
  it("unterscheidet Kuendigung von blosser Befristung", () => {
    expect(istGekuendigt({ kuendigungsdatum: "2026-09-30" })).toBe(true);
    // Befristet bis 2030, aber niemand hat gekuendigt.
    expect(istGekuendigt({ kuendigungsdatum: null })).toBe(false);
  });
});

describe("istLaufenderVertrag", () => {
  it("zaehlt aktive und gekuendigte Vertraege, die heute laufen", () => {
    expect(istLaufenderVertrag(
      { status: "aktiv", start_datum: "2024-01-01", ende_datum: null }, STICHTAG)).toBe(true);
    expect(istLaufenderVertrag(
      { status: "gekuendigt", start_datum: "2023-02-01", ende_datum: "2026-11-30" }, STICHTAG)).toBe(true);
  });

  it("schliesst beendete Vertraege aus", () => {
    expect(istLaufenderVertrag(
      { status: "beendet", start_datum: "2020-01-01", ende_datum: "2025-06-30" }, STICHTAG)).toBe(false);
  });

  it("schliesst noch nicht begonnene Vertraege aus", () => {
    // Objekt 2 Celle, Reihenhaus 18a: Status aktiv, Beginn erst 15.10.2026.
    // Ohne diese Pruefung standen 1.400 EUR Kaltmiete als heutiger Ertrag in
    // der Mietaufstellung, das Dashboard wies sie nicht aus.
    expect(istLaufenderVertrag(
      { status: "aktiv", start_datum: "2026-10-15", ende_datum: null }, STICHTAG)).toBe(false);
  });

  it("schliesst abgelaufene Vertraege aus, auch wenn der Status noch aktiv ist", () => {
    expect(istLaufenderVertrag(
      { status: "aktiv", start_datum: "2020-01-01", ende_datum: "2026-08-31" }, STICHTAG)).toBe(false);
  });

  it("laesst den letzten Tag des Mietverhaeltnisses noch gelten", () => {
    expect(istLaufenderVertrag(
      { status: "gekuendigt", start_datum: "2020-01-01", ende_datum: "2026-09-03" }, STICHTAG)).toBe(true);
  });

  it("beruecksichtigt kuendigungsdatum, wenn ende_datum fehlt", () => {
    expect(istLaufenderVertrag(
      { status: "gekuendigt", start_datum: "2020-01-01", ende_datum: null, kuendigungsdatum: "2025-12-31" },
      STICHTAG)).toBe(false);
  });
});

describe("getLaufenderVertrag", () => {
  it("liefert null statt eines beendeten Vertrags", () => {
    // getCurrentContract faellt hier auf den beendeten Vertrag zurueck --
    // fuer Mietsummen ist die Einheit aber Leerstand.
    const contracts = [{ status: "beendet", start_datum: "2020-01-01", ende_datum: "2025-06-30" }];
    expect(getLaufenderVertrag(contracts, STICHTAG)).toBeNull();
  });

  it("waehlt aus Vor- und Nachmieter den heute laufenden", () => {
    const contracts = [
      { id: "alt", status: "beendet", start_datum: "2019-01-01", ende_datum: "2025-12-31" },
      { id: "neu", status: "aktiv", start_datum: "2026-01-01", ende_datum: null },
    ];
    expect(getLaufenderVertrag(contracts, STICHTAG)?.id).toBe("neu");
  });

  it("zaehlt bei doppelt erfassten Vertraegen nur einen", () => {
    const contracts = [
      { id: "a", status: "aktiv", start_datum: "2024-01-01", ende_datum: null },
      { id: "b", status: "aktiv", start_datum: "2025-06-01", ende_datum: null },
    ];
    expect(getLaufenderVertrag(contracts, STICHTAG)?.id).toBe("b");
  });

  it("gibt null bei leerer Einheit", () => {
    expect(getLaufenderVertrag([], STICHTAG)).toBeNull();
    expect(getLaufenderVertrag(undefined, STICHTAG)).toBeNull();
  });
});

describe("mietendeFelder", () => {
  it("befristeter Vertrag: nur ende_datum, auch leer", () => {
    expect(mietendeFelder("2027-01-31", { kuendigungsdatum: null })).toEqual({ ende_datum: "2027-01-31" });
    expect(mietendeFelder(null, {})).toEqual({ ende_datum: null });
  });

  it("gekündigter Vertrag: kuendigungsdatum wird mitgeführt", () => {
    expect(mietendeFelder("2026-10-31", { kuendigungsdatum: "2026-11-30" }))
      .toEqual({ ende_datum: "2026-10-31", kuendigungsdatum: "2026-10-31" });
  });

  it("gekündigter Vertrag: Mietende darf nicht leer werden", () => {
    expect(mietendeFelder(null, { kuendigungsdatum: "2026-11-30" })).toHaveProperty("fehler");
  });
});

describe("summiereLaufendeMieten", () => {
  // Nachgebildet nach Objekt 5 am 02.10.2026 (Kundenmeldung): Wohnung und Stellplatz
  // sind gekuendigt zum 31.10., die Nachmieter ziehen am 01.11. ein.
  const bestand = [
    { einheit_id: "e01", status: "aktiv", start_datum: "2021-01-01", ende_datum: null, kaltmiete: 550, betriebskosten: 100 },
    { einheit_id: "e06", status: "aktiv", start_datum: "2026-10-01", ende_datum: null, kaltmiete: 1150, betriebskosten: 180 },
    { einheit_id: "e07", status: "gekuendigt", start_datum: "2025-06-01", ende_datum: "2026-10-31", kuendigungsdatum: "2026-11-30", kaltmiete: 1200, betriebskosten: 200 },
    { einheit_id: "e07", status: "aktiv", start_datum: "2026-11-01", ende_datum: null, kaltmiete: 1260, betriebskosten: 200 },
    { einheit_id: "e10", status: "gekuendigt", start_datum: "2025-06-01", ende_datum: "2026-10-31", kuendigungsdatum: "2026-11-30", kaltmiete: 50, betriebskosten: 0 },
    { einheit_id: "e10", status: "aktiv", start_datum: "2026-11-01", ende_datum: null, kaltmiete: 50, betriebskosten: 0 },
  ];

  it("zaehlt bei einem Mieterwechsel nur den Vormieter, solange er noch wohnt", () => {
    // Vorher: 4.260 EUR Kaltmiete, weil Vor- und Nachmieter gleichzeitig zaehlten.
    expect(summiereLaufendeMieten(bestand, new Date(2026, 9, 2))).toEqual({ kaltmiete: 2950, betriebskosten: 480 });
  });

  it("zaehlt nach dem Auszug nur den Nachmieter", () => {
    expect(summiereLaufendeMieten(bestand, new Date(2026, 10, 15))).toEqual({ kaltmiete: 3010, betriebskosten: 480 });
  });

  it("laesst noch nicht begonnene und beendete Vertraege weg", () => {
    const vertraege = [
      { einheit_id: "a", status: "aktiv", start_datum: "2026-12-01", ende_datum: null, kaltmiete: 900, betriebskosten: 90 },
      { einheit_id: "b", status: "beendet", start_datum: "2020-01-01", ende_datum: "2025-12-31", kaltmiete: 700, betriebskosten: 70 },
    ];
    expect(summiereLaufendeMieten(vertraege, STICHTAG)).toEqual({ kaltmiete: 0, betriebskosten: 0 });
  });

  it("zaehlt Vertraege ohne Einheit einzeln", () => {
    const vertraege = [
      { einheit_id: null, status: "aktiv", start_datum: "2024-01-01", ende_datum: null, kaltmiete: 400, betriebskosten: 40 },
      { einheit_id: null, status: "aktiv", start_datum: "2024-01-01", ende_datum: null, kaltmiete: 300, betriebskosten: 30 },
    ];
    expect(summiereLaufendeMieten(vertraege, STICHTAG)).toEqual({ kaltmiete: 700, betriebskosten: 70 });
  });

  it("liefert 0 ohne Vertraege", () => {
    expect(summiereLaufendeMieten(undefined)).toEqual({ kaltmiete: 0, betriebskosten: 0 });
  });
});

describe("fristloseKuendigungFelder", () => {
  it("setzt Kündigungsdatum und Mietende gleich auf das Ende der Räumungsfrist", () => {
    // 27.10.2026: kuendigungsdatum stand auf dem Versandtag, der Nachtlauf beendete den Vertrag am Folgetag
    expect(fristloseKuendigungFelder(14, new Date(2026, 9, 27, 15))).toEqual({
      status: "gekuendigt",
      kuendigungsdatum: "2026-11-10",
      ende_datum: "2026-11-10",
    });
  });

  it("rechnet den Kalendertag lokal, auch kurz nach Mitternacht und über den Jahreswechsel", () => {
    expect(fristloseKuendigungFelder(14, new Date(2026, 11, 20, 0, 30)).ende_datum).toBe("2027-01-03");
    expect(fristloseKuendigungFelder(1, new Date(2026, 2, 28, 1, 0)).ende_datum).toBe("2026-03-29");
  });

  it("macht aus einer Bruchteilsfrist nie den Versandtag und begrenzt Tippfehler", () => {
    expect(fristloseKuendigungFelder(0.5, new Date(2026, 9, 1)).ende_datum).toBe("2026-10-15");
    expect(fristloseKuendigungFelder(2.9, new Date(2026, 9, 1)).ende_datum).toBe("2026-10-03");
    expect(fristloseKuendigungFelder(1e12, new Date(2026, 9, 1)).ende_datum).toBe("2026-10-15");
    expect(fristloseKuendigungFelder(14, new Date("x")).ende_datum).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("nimmt 14 Tage, wenn die Frist fehlt oder ungültig ist", () => {
    expect(fristloseKuendigungFelder(Number.NaN, new Date(2026, 9, 27)).ende_datum).toBe("2026-11-10");
    expect(fristloseKuendigungFelder(0, new Date(2026, 9, 27)).ende_datum).toBe("2026-11-10");
  });
});

describe("istVergangenerTag", () => {
  it("wertet den letzten Vertragstag noch nicht als vergangen", () => {
    // 27.10.2026: new Date('2026-10-31') < new Date() galt am 31.10. ab 01:00 Uhr
    expect(istVergangenerTag("2026-10-31", new Date(2026, 9, 31, 1, 30))).toBe(false);
    expect(istVergangenerTag("2026-10-31", new Date(2026, 9, 31, 23, 59))).toBe(false);
    expect(istVergangenerTag("2026-10-31", new Date(2026, 10, 1, 0, 1))).toBe(true);
  });

  it("ist für fehlende Daten false", () => {
    expect(istVergangenerTag(null)).toBe(false);
    expect(istVergangenerTag("")).toBe(false);
    // Ein ungültiges „heute“ darf keinen Vertrag beenden
    expect(istVergangenerTag("2026-10-31", new Date("x"))).toBe(false);
  });

  it("entscheidet auch beim automatischen Beenden in der Objektansicht", () => {
    // 27.10.2026: useAutoExpireContract setzte per `terminationDate > today` am letzten Tag 'beendet'
    const hook = readFileSync("src/hooks/useAutoExpireContracts.ts", "utf-8");
    // 30.10.2026: Der Parameter ist das Vertragsende aus getVertragsende(), nicht das kuendigungsdatum
    expect(hook).toMatch(/if \(!istVergangenerTag\(vertragsende\)\) return;/);
    expect(hook).not.toMatch(/new Date\(vertragsende\)/);
  });
});

describe("raeumungsfristInTagen", () => {
  it("normalisiert wie das Vertragsende: abrunden, 1 bis 365, sonst 14", () => {
    expect(raeumungsfristInTagen(21)).toBe(21);
    expect(raeumungsfristInTagen(10.9)).toBe(10);
    expect(raeumungsfristInTagen(400)).toBe(14);
    expect(raeumungsfristInTagen(-3)).toBe(14);
    expect(raeumungsfristInTagen(Number.NaN)).toBe(14);
  });

  it("gibt dem Schreiben dasselbe Räumungsende wie dem Vertrag", () => {
    // 27.10.2026: Das Schreiben rechnete mit parseInt(...) || 14 und nannte bei „400“ heute + 400
    const modal = readFileSync("src/components/dashboard/MahnungErstellungModal.tsx", "utf-8");
    expect(modal).toMatch(/const raeumungsfristStr = fristloseKuendigungFelder\(parseInt\(raeumungsfristTage\), new Date\(\), contractData\.vertragsende\)\.ende_datum/);
    expect(modal).not.toMatch(/parseInt\(raeumungsfristTage\) \|\| 14/);
  });
});

describe("vertragsendeDerKuendigung", () => {
  it("lässt eine fristlose Kündigung mit der Räumungsfrist enden, nicht am Kündigungstag", () => {
    // 27.10.2026: Der Nachtlauf beendete den Vertrag am Folgetag, die Nutzungsentschädigung fiel weg
    expect(vertragsendeDerKuendigung("ausserordentlich_fristlos", "2026-10-27", "2026-11-10")).toBe("2026-11-10");
    expect(vertragsendeDerKuendigung("ausserordentlich_fristlos", "2026-10-27", "")).toBe("2026-10-27");
    expect(vertragsendeDerKuendigung("ausserordentlich_fristlos", "2026-10-27", "2026-10-01")).toBe("2026-10-27");
  });

  it("nimmt bei ordentlicher Kündigung das Zum-Datum", () => {
    expect(vertragsendeDerKuendigung("ordentlich", "2027-01-31", "2027-02-15")).toBe("2027-01-31");
    expect(vertragsendeDerKuendigung("ausserordentlich_mit_frist", "2026-12-31", null)).toBe("2026-12-31");
  });

  it("wird vom Kündigungsdialog für beide Felder verwendet", () => {
    const dialog = readFileSync("src/components/dashboard/termination/TerminationDialog.tsx", "utf-8");
    expect(dialog).toMatch(/const vertragsende = vertragsendeDerKuendigung\(kuendigungstyp, kuendigungsdatum, auszugsdatum\);/);
    // Seit 11.12.2026 setzt vertragsfelderDerKuendigung (_shared/vermieterKuendigung.ts) beide Felder
    expect(dialog).toContain("const vertragsfelder = vertragsfelderDerKuendigung(kuendigungstyp, vertragsende);");
  });
});

describe("fristloseKuendigungFelder mit bestehendem Ende", () => {
  it("schiebt ein früheres Vertragsende nicht nach hinten", () => {
    // 27.10.2026: Ende 31.10. wurde durch Stufe 3 zum 10.11., die Sollstellung legte November an
    expect(fristloseKuendigungFelder(14, new Date(2026, 9, 27), "2026-10-31").ende_datum).toBe("2026-10-31");
    expect(fristloseKuendigungFelder(14, new Date(2026, 9, 27), "2027-03-31").ende_datum).toBe("2026-11-10");
    expect(fristloseKuendigungFelder(14, new Date(2026, 9, 27), null).kuendigungsdatum).toBe("2026-11-10");
  });

  it("nennt keine schon abgelaufene Räumungsfrist, wenn das bestehende Ende vergangen ist", () => {
    expect(fristloseKuendigungFelder(14, new Date(2026, 9, 27), "2026-09-15").ende_datum).toBe("2026-11-10");
    expect(fristloseKuendigungFelder(14, new Date(2026, 9, 27), "2026-10-27").ende_datum).toBe("2026-10-27");
  });
});

describe("raeumungsfristAbgelaufen (Abnahmeprüfung 30.11.2026, 1.5)", () => {
  // Nach Mahnstufe 3 steht der Vertrag auf „gekündigt“ mit raeumungsfrist_bis und ohne Ende (§ 546a BGB)
  const gekuendigt = { status: "gekuendigt", start_datum: "2025-01-01", ende_datum: null, kuendigungsdatum: null, raeumungsfrist_bis: "2026-11-20" };
  const heute = new Date(2026, 10, 30, 12);

  it("meldet eine abgelaufene Räumungsfrist ohne Rückgabe", () => {
    expect(raeumungsfristAbgelaufen(gekuendigt, heute)).toBe(true);
    // Der Vertrag läuft dabei weiter: kein Leerstand, Sollstellung als Nutzungsentschädigung
    expect(istLaufenderVertrag(gekuendigt, heute)).toBe(true);
  });

  it("nicht vor Ablauf, nicht nach eingetragener Rückgabe, nicht ohne Räumungsfrist", () => {
    expect(raeumungsfristAbgelaufen({ ...gekuendigt, raeumungsfrist_bis: "2026-11-30" }, heute)).toBe(false);
    expect(raeumungsfristAbgelaufen({ ...gekuendigt, ende_datum: "2026-11-25", status: "beendet" }, heute)).toBe(false);
    expect(raeumungsfristAbgelaufen({ ...gekuendigt, ende_datum: "2026-11-29" }, heute)).toBe(false);
    expect(raeumungsfristAbgelaufen({ ...gekuendigt, raeumungsfrist_bis: null }, heute)).toBe(false);
    expect(raeumungsfristAbgelaufen(null, heute)).toBe(false);
    // Nur gekündigt: Ist die Kündigung erledigt und der Vertrag wieder aktiv, gibt es keine Räumung (Review 30.11.2026)
    expect(raeumungsfristAbgelaufen({ ...gekuendigt, status: "aktiv" }, heute)).toBe(false);
  });

  it("Kündigung erledigt: Räumungsfrist leer, wieder aktiv — außer bei einer anderen Kündigung", () => {
    expect(felderKuendigungErledigt(gekuendigt)).toEqual({ raeumungsfrist_bis: null, status: "aktiv" });
    expect(felderKuendigungErledigt({ kuendigungsdatum: "2027-01-31" })).toEqual({ raeumungsfrist_bis: null, status: "gekuendigt" });
  });
});

describe("statusNachMietende", () => {
  const heute = new Date(2026, 9, 27, 10, 0);
  it("lässt einen beendeten Vertrag nach Korrektur des Mietendes wieder laufen", () => {
    // 27.10.2026: Ende versehentlich 2025, korrigiert auf 2026 — der Vertrag blieb beendet
    expect(statusNachMietende("beendet", "2025-12-31", "2026-12-31", "2026-12-31", heute)).toBe("gekuendigt");
    expect(statusNachMietende("beendet", "2025-06-30", "2027-06-30", null, heute)).toBe("aktiv");
    expect(statusNachMietende("beendet", "2025-06-30", null, null, heute)).toBe("aktiv");
  });

  it("beendet bei vergangenem Ende und lässt laufende Verträge sonst unberührt", () => {
    expect(statusNachMietende("aktiv", null, "2026-10-26", null, heute)).toBe("beendet");
    expect(statusNachMietende("aktiv", null, "2026-10-27", null, heute)).toBeUndefined();
    expect(statusNachMietende("gekuendigt", null, "2026-12-31", "2026-12-31", heute)).toBeUndefined();
  });

  it("ändert nichts, wenn das Ende unverändert gespeichert wird", () => {
    // 27.10.2026 (Review): Öffnen und Speichern des Felds holte einen beendeten Vertrag ohne Ende zurück
    expect(statusNachMietende("beendet", null, null, null, heute)).toBeUndefined();
    expect(statusNachMietende("beendet", "2027-06-30", "2027-06-30", null, heute)).toBeUndefined();
    expect(statusNachMietende("beendet", "2027-06-30T00:00:00", "2027-06-30", null, heute)).toBeUndefined();
  });
});

describe("getCurrentContract", () => {
  it("zeigt bei einem Mieterwechsel den noch laufenden Vertrag, nicht den künftigen", () => {
    // 27.10.2026: Der Nachmieter (aktiv, Beginn im Folgemonat) verdrängte den gekündigten Vormieter
    const vormieter = { id: "alt", status: "gekuendigt", start_datum: "2020-01-01", ende_datum: "2099-12-31", kuendigungsdatum: "2099-12-31" };
    const nachmieter = { id: "neu", status: "aktiv", start_datum: "2100-01-01", ende_datum: null, kuendigungsdatum: null };
    expect(getCurrentContract([nachmieter, vormieter]).id).toBe("alt");
  });

  it("nimmt ohne laufenden Vertrag weiter den aktiven bzw. jüngsten", () => {
    const kuenftig = { id: "neu", status: "aktiv", start_datum: "2100-01-01", ende_datum: null, kuendigungsdatum: null };
    const alt = { id: "alt", status: "beendet", start_datum: "2010-01-01", ende_datum: "2011-01-01", kuendigungsdatum: null };
    expect(getCurrentContract([alt, kuenftig]).id).toBe("neu");
    expect(getCurrentContract([alt]).id).toBe("alt");
    expect(getCurrentContract([])).toBeNull();
  });
});
