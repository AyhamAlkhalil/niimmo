import { describe, it, expect } from "vitest";
import { funktionsFehlertext, istMailadresse, mailadressen, versandAuswerten, versorgerVorauswahl, zustellungLautProtokoll } from "./uebergabeMail";

describe("versandAuswerten", () => {
  it("trennt angenommene von abgelehnten Adressen", () => {
    const antwort = { success: true, sentEmails: ["a@x.de"], failedEmails: [{ email: "b@x.de", error: "nicht zugestellt" }] };
    expect(versandAuswerten(antwort, ["a@x.de", "b@x.de"])).toEqual({ gesendet: ["a@x.de"], fehlgeschlagen: ["b@x.de"], gruende: { "b@x.de": "nicht zugestellt" } });
  });

  it("meldet einen vollständigen Versand ohne Fehlschläge", () => {
    expect(versandAuswerten({ sentEmails: ["a@x.de", "b@x.de"], failedEmails: [] }, ["a@x.de", "b@x.de"])).toEqual({
      gesendet: ["a@x.de", "b@x.de"],
      fehlgeschlagen: [],
      gruende: {},
    });
  });

  it("nimmt bei einer Antwort ohne Liste alle nicht gescheiterten Adressen als versendet", () => {
    expect(versandAuswerten(null, ["a@x.de"])).toEqual({ gesendet: ["a@x.de"], fehlgeschlagen: [], gruende: {} });
    expect(versandAuswerten({ failedEmails: ["b@x.de"] }, ["a@x.de", "b@x.de"])).toEqual({
      gesendet: ["a@x.de"],
      fehlgeschlagen: ["b@x.de"],
      gruende: {},
    });
  });

  it("überspringt unbrauchbare Einträge", () => {
    expect(versandAuswerten({ sentEmails: ["a@x.de", 3, null], failedEmails: [{}, 7, { email: "b@x.de" }] }, [])).toEqual({
      gesendet: ["a@x.de"],
      fehlgeschlagen: ["b@x.de"],
      gruende: {},
    });
  });

  it("übernimmt den Grund je Adresse", () => {
    const antwort = { sentEmails: [], failedEmails: [{ email: "a@x.de", error: "Mailserver nicht erreichbar" }] };
    expect(versandAuswerten(antwort, ["a@x.de"]).gruende).toEqual({ "a@x.de": "Mailserver nicht erreichbar" });
  });
});

describe("istMailadresse", () => {
  it.each(["a@b.de", " mieter.name@web.de ", "x+y@sub.firma.de"])("nimmt %s an", (a) => {
    expect(istMailadresse(a)).toBe(true);
  });

  it.each(["", "   ", "a@b", "@b.de", "a b@c.de", "a@b.de, c@d.de", "a@b.de\r\nBcc: x@y.de", "bcc:b@y.de", "a@b.de(kommentar)", "a\u0000@x.de", null, undefined])(
    "lehnt %j ab",
    (a) => {
      expect(istMailadresse(a)).toBe(false);
    }
  );
});

describe("mailadressen", () => {
  it("teilt ein Feld mit mehreren Adressen auf", () => {
    expect(mailadressen("a@x.de, b@y.de")).toEqual(["a@x.de", "b@y.de"]);
    expect(mailadressen("a@x.de;b@y.de")).toEqual(["a@x.de", "b@y.de"]);
    expect(mailadressen(" a@x.de ")).toEqual(["a@x.de"]);
  });

  it("nimmt doppelte Adressen nur einmal", () => {
    expect(mailadressen("a@x.de, A@X.de")).toEqual(["a@x.de"]);
  });

  it.each(["", "  , ", "a@x.de, kaputt", "a@b.de\r\nBcc: x@y.de", "<a@x.de>", null, undefined])("lehnt %j ab", (feld) => {
    expect(mailadressen(feld)).toBeNull();
  });
});

describe("funktionsFehlertext", () => {
  it("liest die Meldung aus dem Body der Antwort", async () => {
    const fehler = { message: "non-2xx", context: { json: async () => ({ error: "Protokoll zu groß" }) } };
    expect(await funktionsFehlertext(fehler, "Ersatz")).toBe("Protokoll zu groß");
  });

  it("fällt ohne lesbaren Body auf den Ersatztext zurück", async () => {
    expect(await funktionsFehlertext({ context: { json: async () => { throw new Error("kein JSON"); } } }, "Ersatz")).toBe("Ersatz");
    expect(await funktionsFehlertext(null, "Ersatz")).toBe("Ersatz");
    expect(await funktionsFehlertext({ context: { json: async () => ({}) } }, "Ersatz")).toBe("Ersatz");
  });
});

describe("versorgerVorauswahl", () => {
  const drei = [
    { typ: "strom", email: "strom@example.org" },
    { typ: "gas", email: "gas@example.org" },
    { typ: "wasser", email: "wasser@example.org" },
  ];

  it("hakt alle Versorger mit gültiger Adresse an — kein Tippen auf einen Haken nötig", () => {
    expect([...versorgerVorauswahl(drei)]).toEqual(["strom", "gas", "wasser"]);
  });

  it("ohne oder mit ungültiger Adresse nicht", () => {
    const r = versorgerVorauswahl([
      { typ: "strom", email: "" },
      { typ: "gas", email: "gas@example" },
      { typ: "wasser", email: null },
    ]);
    expect(r.size).toBe(0);
  });

  it("schon benachrichtigte nicht noch einmal", () => {
    const r = versorgerVorauswahl(drei, { strom: ["STROM@example.org"] });
    expect([...r]).toEqual(["gas", "wasser"]);
  });

  it("zwei Adressen in einem Feld: erst benachrichtigt, wenn beide die Mail haben", () => {
    const zwei = [{ typ: "strom", email: "a@example.org, b@example.org" }];
    expect(versorgerVorauswahl(zwei, { strom: ["a@example.org"] }).has("strom")).toBe(true);
    expect(versorgerVorauswahl(zwei, { strom: ["a@example.org", "b@example.org"] }).has("strom")).toBe(false);
  });

  it("Typnamen wie „constructor“ treffen nicht Object.prototype", () => {
    expect([...versorgerVorauswahl([{ typ: "constructor", email: "a@example.org" }, { typ: "__proto__", email: "b@example.org" }])]).toEqual(["constructor", "__proto__"]);
  });

  it("Auswahl aus einem alten Entwurf geht vor, soweit die Adresse taugt", () => {
    expect([...versorgerVorauswahl(drei, {}, ["gas"])]).toEqual(["gas"]);
    expect(versorgerVorauswahl([{ typ: "gas", email: "" }], {}, ["gas"]).size).toBe(0);
  });
});

describe("zustellungLautProtokoll", () => {
  it("nimmt die angenommenen Adressen aus der Nutzlast", () => {
    const r = zustellungLautProtokoll(
      [{ status: "gesendet", empfaenger: ["gas@example.org"], fehler: null, nutzlast: { zugestellt: ["gas@example.org"] } }],
      ["Gas@example.org"]
    );
    expect(r).toEqual({ zugestellt: ["Gas@example.org"], laeuftNoch: false });
  });

  it("ein Versand auf `entwurf` heißt: läuft noch oder brach ab", () => {
    const r = zustellungLautProtokoll([{ status: "entwurf", empfaenger: ["gas@example.org"], fehler: null, nutzlast: {} }], ["gas@example.org"]);
    expect(r).toEqual({ zugestellt: [], laeuftNoch: true });
  });

  it("nur ein jüngerer Lauf auf `entwurf` läuft noch — ein alter brach ab", () => {
    const alt = { status: "entwurf", empfaenger: ["gas@example.org"], fehler: null, nutzlast: {}, erstellt_am: "2026-11-30T09:00:00.000Z" };
    expect(zustellungLautProtokoll([alt], ["gas@example.org"], "2026-11-30T11:45:00.000Z").laeuftNoch).toBe(false);
    expect(zustellungLautProtokoll([{ ...alt, erstellt_am: "2026-11-30T11:50:00.000Z" }], ["gas@example.org"], "2026-11-30T11:45:00.000Z").laeuftNoch).toBe(true);
  });

  it("zugestellt zählt ohne Zeitgrenze — die Adresse hat das Protokoll", () => {
    const r = zustellungLautProtokoll(
      [{ status: "gesendet", empfaenger: ["gas@example.org"], fehler: null, nutzlast: { zugestellt: ["gas@example.org"] }, erstellt_am: "2026-11-01T08:00:00.000Z" }],
      ["gas@example.org"],
      "2026-11-30T11:45:00.000Z"
    );
    expect(r.zugestellt).toEqual(["gas@example.org"]);
  });

  it("abgelehnte Adressen zählen nicht", () => {
    const r = zustellungLautProtokoll(
      [{ status: "gesendet", empfaenger: ["a@example.org", "b@example.org"], fehler: "b@example.org: Postfach voll", nutzlast: {} }],
      ["a@example.org", "b@example.org"]
    );
    expect(r.zugestellt).toEqual(["a@example.org"]);
  });

  it("eine abgelehnte längere Adresse macht die kürzere nicht zur abgelehnten", () => {
    const r = zustellungLautProtokoll(
      [{ status: "gesendet", empfaenger: ["mueller@x.de", "hans.mueller@x.de"], fehler: "hans.mueller@x.de: unbekannt", nutzlast: {} }],
      ["mueller@x.de", "hans.mueller@x.de"]
    );
    expect(r.zugestellt).toEqual(["mueller@x.de"]);
  });

  it("Zeilen an andere Empfänger und gescheiterte Läufe zählen nicht", () => {
    const r = zustellungLautProtokoll(
      [
        { status: "gesendet", empfaenger: ["mieter@example.org"], fehler: null, nutzlast: { zugestellt: ["mieter@example.org"] } },
        { status: "fehler", empfaenger: ["gas@example.org"], fehler: "SMTP", nutzlast: {} },
      ],
      ["gas@example.org"]
    );
    expect(r).toEqual({ zugestellt: [], laeuftNoch: false });
  });
});
