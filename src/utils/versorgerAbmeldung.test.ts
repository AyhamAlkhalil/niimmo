import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  auswahlUmschalten,
  sendenText,
  versandAdressen,
  versorgerAusgang,
  versorgerAusObjekt,
  versorgerMail,
  versorgerZeilen,
  vollZugestellt,
  zustellungenZusammenfuehren,
  type VersorgerEintrag,
} from "./versorgerAbmeldung";
import { versorgerVorauswahl } from "./uebergabeMail";

const STROM: VersorgerEintrag = { typ: "strom", label: "Strom", name: "Stadtwerke Muster", email: "strom@example.org" };
const GAS: VersorgerEintrag = { typ: "gas", label: "Gas", name: "Gaswerk Muster", email: "gas1@example.org, gas2@example.org" };
const WASSER_OHNE: VersorgerEintrag = { typ: "wasser", label: "Wasser", name: "Wasserverband", email: "" };

describe("versorgerAusObjekt", () => {
  it("nimmt jeden Versorger mit Name oder Adresse, in fester Reihenfolge", () => {
    const liste = versorgerAusObjekt({
      versorger_wasser_name: "Avacon Wasser GmbH ",
      versorger_wasser_email: "direkt@example.org",
      versorger_strom_name: null,
      versorger_strom_email: "strom@example.org",
      versorger_gas_name: null,
      versorger_gas_email: null,
    });
    expect(liste.map((v) => v.typ)).toEqual(["strom", "wasser"]);
    expect(liste[0]).toEqual({ typ: "strom", label: "Strom", name: "", email: "strom@example.org" });
  });

  it("liefert ohne Objekt eine leere Liste statt eines Fehlers", () => {
    expect(versorgerAusObjekt(null)).toEqual([]);
    expect(versorgerAusObjekt(undefined)).toEqual([]);
  });
});

describe("versorgerZeilen und auswahlUmschalten (iPad, Übergabe 15.12.2026)", () => {
  it("alle mit gültiger Adresse sind nach der Vorauswahl angehakt", () => {
    const liste = [STROM, GAS, WASSER_OHNE];
    const auswahl = versorgerVorauswahl(liste, {});
    const zeilen = versorgerZeilen(liste, auswahl, {});
    expect(zeilen.map((z) => [z.typ, z.ausgewaehlt, z.gueltig])).toEqual([
      ["strom", true, true],
      ["gas", true, true],
      ["wasser", false, false],
    ]);
    expect(zeilen[2].adressArt).toBe("fehlt");
    expect(zeilen[2].adressText).toMatch(/Keine Mailadresse hinterlegt/);
  });

  it("ein Tipp wählt ab, der nächste wieder an — beliebig oft", () => {
    let auswahl: Set<string> = new Set(["strom", "gas"]);
    const strom = versorgerZeilen([STROM], auswahl, {})[0];
    auswahl = auswahlUmschalten(auswahl, strom);
    expect([...auswahl]).toEqual(["gas"]);
    auswahl = auswahlUmschalten(auswahl, strom);
    expect(auswahl.has("strom")).toBe(true);
    auswahl = auswahlUmschalten(auswahlUmschalten(auswahl, strom), strom);
    expect(auswahl.has("strom")).toBe(true);
  });

  it("verändert die bisherige Auswahl nicht (neuer Zustand für React)", () => {
    const vorher = new Set(["strom"]);
    const nachher = auswahlUmschalten(vorher, { typ: "strom", gueltig: true });
    expect(vorher.has("strom")).toBe(true);
    expect(nachher).not.toBe(vorher);
  });

  it("ein Versorger ohne gültige Adresse lässt sich nicht anwählen, aber abwählen", () => {
    const ohne = versorgerZeilen([WASSER_OHNE], new Set(), {})[0];
    expect(auswahlUmschalten(new Set(), ohne).has("wasser")).toBe(false);
    // Aus einem alten Entwurf angehakt: Die Zeile zeigt ihn nicht als gewählt, und ein Tipp räumt ihn weg
    expect(versorgerZeilen([WASSER_OHNE], new Set(["wasser"]), {})[0].ausgewaehlt).toBe(false);
    expect(auswahlUmschalten(new Set(["wasser"]), ohne).has("wasser")).toBe(false);
  });

  it("ungültige Adresse wird benannt", () => {
    const z = versorgerZeilen([{ ...STROM, email: "stadtwerke at example" }], new Set(["strom"]), {})[0];
    expect(z.gueltig).toBe(false);
    expect(z.ausgewaehlt).toBe(false);
    expect(z.adressArt).toBe("ungueltig");
    expect(z.adressText).toContain("bitte beim Objekt korrigieren");
  });

  it("zeigt den Grund eines gescheiterten Versuchs an der Zeile, bis der Versorger die Mail hat", () => {
    const fehler = { gas: "nicht zugestellt an gas2@example.org (vom Empfänger abgelehnt)" };
    const offen = versorgerZeilen([GAS], new Set(["gas"]), { gas: ["gas1@example.org"] }, fehler)[0];
    expect(offen.erledigt).toBe(false);
    expect(offen.fehler).toBe(fehler.gas);
    const erledigt = versorgerZeilen([GAS], new Set(), { gas: ["GAS1@example.org", "gas2@example.org"] }, fehler)[0];
    expect(erledigt.erledigt).toBe(true);
    expect(erledigt.fehler).toBeNull();
  });

  it("liest Fehler und Zustellungen nur aus eigenen Einträgen", () => {
    const v: VersorgerEintrag = { ...STROM, typ: "strom" };
    const z = versorgerZeilen([v], new Set(), Object.create({ strom: ["strom@example.org"] }), Object.create({ strom: "x" }))[0];
    expect(z.erledigt).toBe(false);
    expect(z.fehler).toBeNull();
  });
});

describe("vollZugestellt und versandAdressen", () => {
  it("ein Feld mit zwei Adressen ist erst erledigt, wenn beide die Mail haben", () => {
    expect(vollZugestellt(GAS, ["gas1@example.org"])).toBe(false);
    expect(vollZugestellt(GAS, ["gas1@example.org", "GAS2@example.org"])).toBe(true);
    expect(vollZugestellt(WASSER_OHNE, [])).toBe(false);
  });

  it("ein neuer Versuch geht nur an die übrigen, ein ausdrücklicher zweiter an alle", () => {
    expect(versandAdressen(GAS, ["gas1@example.org"])).toEqual(["gas2@example.org"]);
    expect(versandAdressen(GAS, ["gas1@example.org", "gas2@example.org"])).toEqual(["gas1@example.org", "gas2@example.org"]);
    expect(versandAdressen(GAS, undefined)).toEqual(["gas1@example.org", "gas2@example.org"]);
  });
});

describe("sendenText", () => {
  it("zählt mit und sagt, wenn nichts gewählt ist", () => {
    expect(sendenText(0, false)).toBe("Keinen Versorger ausgewählt");
    expect(sendenText(1, false)).toBe("1 E-Mail senden");
    expect(sendenText(3, false)).toBe("3 E-Mails senden");
    expect(sendenText(1, true)).toBe("1 E-Mail erneut senden");
  });
});

describe("versorgerMail", () => {
  it("nennt Art, Adresse, Mieter, Datum und den Zählerstand des Versorgers", () => {
    const { betreff, text } = versorgerMail(STROM, {
      isEinzug: false,
      datum: "15.12.2026",
      adresse: "Musterstraße 12, 31319 Musterstadt",
      einheitBezeichnung: "Wohnung, 1. OG links",
      mieterName: "Anna Muster",
      zaehlerstand: "4711,5",
    });
    expect(betreff).toBe("Auszugsmeldung - Musterstraße 12, 31319 Musterstadt, Anna Muster");
    expect(text).toContain("am 15.12.2026 ein Auszug in folgender Wohnung");
    expect(text).toContain("Adresse: Musterstraße 12, 31319 Musterstadt, Wohnung, 1. OG links");
    expect(text).toContain("Zählerstand Strom: 4711,5");
    expect(text).toContain("Bitte nehmen Sie die Abmeldung entsprechend vor.");
  });

  it("schreibt beim Einzug Anmeldung und ohne Stand „nicht erfasst“", () => {
    const { betreff, text } = versorgerMail(GAS, { isEinzug: true, datum: "01.01.2027", adresse: "A", mieterName: "", zaehlerstand: undefined });
    expect(betreff).toBe("Einzugsmeldung - A");
    expect(text).toContain("Zählerstand Gas: nicht erfasst");
    expect(text).toContain("die Anmeldung entsprechend");
  });
});

describe("versorgerAusgang (Review 17.12.2026: unklar ist kein Fehlschlag)", () => {
  const zwei = ["gas1@example.org", "gas2@example.org"];

  it("Antwort mit allen Adressen versendet: ok, Anhanghinweis wird weitergereicht", () => {
    const a = versorgerAusgang({ art: "antwort", daten: { success: true, sentEmails: zwei, anhangWeggelassen: true, hinweis: "zu groß" } }, zwei);
    expect(a).toEqual({ status: "ok", gesendet: zwei, text: null, ohneAnhang: true, anhangHinweis: "zu groß" });
  });

  it("Antwort ohne sentEmails: Was nicht als gescheitert gemeldet ist, gilt als versendet", () => {
    expect(versorgerAusgang({ art: "antwort", daten: { success: true } }, zwei).status).toBe("ok");
  });

  it("Adresse abgelehnt: fehler mit Grund, die andere zählt als zugestellt", () => {
    const a = versorgerAusgang(
      { art: "antwort", daten: { sentEmails: ["gas1@example.org"], failedEmails: [{ email: "gas2@example.org", error: "Postfach voll" }] } },
      zwei
    );
    expect(a.status).toBe("fehler");
    expect(a.gesendet).toEqual(["gas1@example.org"]);
    expect(a.text).toContain("nicht zugestellt an gas2@example.org");
    expect(a.text).toContain("an gas1@example.org zugestellt");
  });

  it("Antwort nennt eine Adresse weder als versendet noch als gescheitert: unklar, nicht ok", () => {
    const a = versorgerAusgang({ art: "antwort", daten: { sentEmails: ["gas1@example.org"], failedEmails: [] } }, zwei);
    expect(a.status).toBe("unklar");
    expect(a.gesendet).toEqual(["gas1@example.org"]);
    expect(a.text).toContain("keine Rückmeldung zu gas2@example.org");
  });

  it("Function lehnt ab: fehler mit ihrem Text, nichts zugestellt", () => {
    expect(versorgerAusgang({ art: "fehler", text: "Kein Postfach eingerichtet" }, zwei)).toMatchObject({ status: "fehler", gesendet: [], text: "Kein Postfach eingerichtet" });
  });

  it("ohne Antwort, laut Protokoll alles zugestellt: ok", () => {
    const a = versorgerAusgang({ art: "offen", zugestellt: ["GAS1@example.org", "gas2@example.org"], geprueft: true, laeuftNoch: false }, zwei);
    expect(a.status).toBe("ok");
  });

  it("ohne Antwort und nicht prüfbar oder läuft noch: unklar — nie „bitte erneut senden“", () => {
    for (const offen of [
      { art: "offen" as const, zugestellt: [], geprueft: false, laeuftNoch: false },
      { art: "offen" as const, zugestellt: ["gas1@example.org"], geprueft: true, laeuftNoch: true },
    ]) {
      const a = versorgerAusgang(offen, zwei, "im Mail-Protokoll nachsehen");
      expect(a.status).toBe("unklar");
      expect(a.text).toMatch(/^Ausgang offen für/);
      expect(a.text).toContain("im Mail-Protokoll nachsehen");
    }
  });

  it("ohne Antwort, geprüft und nichts läuft mehr: sicher nicht zugestellt (fehler)", () => {
    const a = versorgerAusgang({ art: "offen", zugestellt: [], geprueft: true, laeuftNoch: false }, zwei, "Bitte erneut senden.");
    expect(a.status).toBe("fehler");
    expect(a.text).toMatch(/^nicht zugestellt an gas1@example.org, gas2@example.org/);
  });

  it("eine unklare Zeile zeigt das als eigenen Zustand und verschwindet, sobald alles zugestellt ist", () => {
    const fehler = { gas: "Ausgang offen" };
    const [offen] = versorgerZeilen([GAS], new Set(), {}, fehler, new Set(["gas"]));
    expect(offen).toMatchObject({ fehler: "Ausgang offen", unklar: true, ausgewaehlt: false });
    const [fertig] = versorgerZeilen([GAS], new Set(), { gas: zwei }, fehler, new Set(["gas"]));
    expect(fertig).toMatchObject({ fehler: null, unklar: false, erledigt: true });
  });
});

describe("zustellungenZusammenfuehren (veralteter Versandstand)", () => {
  it("nimmt neue Zustellungen hinzu, nie weg, ohne Dubletten (Groß-/Kleinschreibung egal)", () => {
    const vorher = { strom: ["strom@example.org"] };
    expect(zustellungenZusammenfuehren(vorher, { strom: ["STROM@example.org"], gas: ["gas1@example.org", "gas1@example.org"] })).toEqual({
      strom: ["strom@example.org"],
      gas: ["gas1@example.org"],
    });
  });

  it("ohne Neues: null — der Zustand bleibt unangetastet", () => {
    expect(zustellungenZusammenfuehren({ strom: ["a@example.org"] }, { strom: ["a@example.org"] })).toBeNull();
    expect(zustellungenZusammenfuehren({ strom: ["a@example.org"] }, {})).toBeNull();
    expect(zustellungenZusammenfuehren({}, undefined)).toBeNull();
  });
});

describe("Versorger-Auswahl im Abschluss (Regression 17.12.2026)", () => {
  const abschluss = readFileSync("src/components/dashboard/handover/UebergabeAbschluss.tsx", "utf-8");
  const uebergabe = readFileSync("src/components/dashboard/handover/UebergabeDialog.tsx", "utf-8");
  const versand = readFileSync("src/components/dashboard/handover/UebergabeProtokollVersand.tsx", "utf-8");
  const bereich = readFileSync("src/components/dashboard/handover/VersorgerAbmeldung.tsx", "utf-8");

  it("der Abschluss zeigt keine leeren Kreise mehr, die wie Auswahlfelder aussehen", () => {
    expect(abschluss).not.toMatch(/\bCircle\b/);
    expect(abschluss).toMatch(/\{versorgerBereich\}/);
  });

  it("die Auswahl steht in beiden Wegen direkt im Abschluss, nicht in einem zweiten Dialog", () => {
    for (const quelle of [uebergabe, versand]) {
      expect(quelle).toMatch(/<VersorgerAbmeldung\b/);
      expect(quelle).not.toMatch(/VersorgerBenachrichtigungDialog/);
      expect(quelle).toMatch(/versorgerBereich=\{/);
    }
    expect(bereich).not.toMatch(/@\/components\/ui\/dialog/);
  });

  it("eine Zeile ist ein einziger Knopf mit role=checkbox — kein Label um einen zweiten Knopf", () => {
    expect(bereich).toMatch(/role="checkbox"/);
    expect(bereich).not.toMatch(/<label[\s>]|htmlFor=\{`versorger-auswahl/);
    expect(bereich).not.toMatch(/@\/components\/ui\/checkbox/);
    expect(bereich).toMatch(/touch-manipulation/);
  });

  it("der nachträgliche Versand fragt bei unklarem früherem Versand vor dem Senden", () => {
    expect(versand).toMatch(/vorVersand=\{vorVersorgerVersand\}/);
    expect(bereich).toMatch(/if \(vorVersand && !\(await vorVersand\(\)\)\) return;/);
  });

  it("Schließen ist gesperrt, solange Versorger-Mails laufen (früher sperrte das der eigene Dialog)", () => {
    expect(uebergabe).toMatch(/onSendetAenderung=\{setVersorgerSendet\}/);
    expect(uebergabe).toMatch(/if \(versorgerSendet\) \{/);
    expect(versand).toMatch(/onSendetAenderung=\{onVersorgerSendet\}/);
    expect(versand).toMatch(/onOpenChange=\{\(offen\) => !offen && schliessen\(\)\}/);
  });

  it("Versand an Versorger wartet auf einen frischen Stand und übernimmt ihn", () => {
    expect(versand).toMatch(/gesperrt=\{gesperrt \|\| laedtNeu\}/);
    expect(bereich).toMatch(/zustellungenZusammenfuehren\(vorher, bereitsZugestellt\)/);
    expect(uebergabe).toMatch(/bereitsZugestellt=\{versorgerZugestellt\}/);
  });

  it("nach der Rückfrage wird mit dem aktuellen Stand gesendet, und ein Abbruch meldet kein Versandende (zweites Review 17.12.2026)", () => {
    expect(bereich).toMatch(/const auswahlJetzt = zeilenJetzt\.current\.filter/);
    expect(bereich).toMatch(/versandAdressen\(v, zugestelltJetzt\.current\[v\.typ\]\)/);
    expect(bereich).toMatch(/if \(gemeldet\) rueckmeldung\.current\.onSendetAenderung\?\.\(false\)/);
  });
});
