import { describe, expect, it } from "vitest";
import { nummernlage, nummernschritt, vergleichbareAblesungen, zaehlerplatz, LEERE_KLAERUNG, type Nummernklaerung } from "./uebergabeZaehler";
import type { Zaehler, Zaehlerablesung } from "./zaehler";

const HEUTE = "2026-12-23";
const z = (id: string, teil: Partial<Zaehler> = {}): Zaehler => ({
  id, einheit_id: "e1", immobilie_id: null, zaehler_typ: "strom", nummer: "1 DZG00 6108 5852", status: "eingebaut", eingebaut_am: null, ausgebaut_am: null, ...teil,
});
const a = (zaehlerId: string, datum: string, stand: number, teil: Partial<Zaehlerablesung> = {}): Zaehlerablesung => ({
  id: `${zaehlerId}-${datum}-${stand}`, zaehler_id: zaehlerId, zaehler_typ: "strom", stand, datum, quelle: "manuell", mietvertrag_id: null, ...teil,
});
const lage = (zaehler: Zaehler[], ablesungen: Zaehlerablesung[], teil: { eingabe?: string; klaerung?: Nummernklaerung; mitStand?: boolean; tag?: string | null }) => {
  const tag = teil.tag === undefined ? "2026-04-17" : teil.tag;
  const platz = zaehlerplatz("e1", "strom", zaehler, ablesungen, tag);
  return { platz, l: nummernlage({ eingabe: teil.eingabe, klaerung: teil.klaerung, platz, mitStand: teil.mitStand ?? true, uebergabeDatum: tag, heute: HEUTE }) };
};
const wechsel = (teil: Partial<Nummernklaerung> = {}): Nummernklaerung => ({ ...LEERE_KLAERUNG, art: "wechsel", datum: "2026-04-17", ausbaustand: "198,01", einbaustand: "0,05", ...teil });

describe("zaehlerplatz", () => {
  const alt = z("alt", { nummer: "ALT-1", status: "ausgebaut", ausgebaut_am: "2026-04-18" });
  const neu = z("neu", { nummer: "NEU-1", eingebaut_am: "2026-04-18" });

  it("nimmt den am Übergabetag eingebauten Zähler, nicht den heutigen", () => {
    expect(zaehlerplatz("e1", "strom", [alt, neu], [], "2026-04-17").amTag?.id).toBe("alt");
    expect(zaehlerplatz("e1", "strom", [alt, neu], [], "2026-06-01").amTag?.id).toBe("neu");
  });
  it("am Wechseltag den neuen, ohne Datum den eingebauten", () => {
    expect(zaehlerplatz("e1", "strom", [alt, neu], [], "2026-04-18").amTag?.id).toBe("neu");
    expect(zaehlerplatz("e1", "strom", [alt, neu], [], null).amTag?.id).toBe("neu");
  });
  it("mischt weder Zählerarten noch Einheiten", () => {
    const fremd = [z("gas", { zaehler_typ: "gas" }), z("e2", { einheit_id: "e2" })];
    expect(zaehlerplatz("e1", "strom", fremd, [], "2026-04-17").amPlatz).toEqual([]);
  });
});

describe("nummernlage", () => {
  it("unverändert gilt der eingebaute Zähler, ohne Frage und Hinweis", () => {
    const { l } = lage([z("z1")], [], {});
    expect(l).toMatchObject({ art: "unveraendert", hinweis: null, fehler: null });
    expect(l.zaehler?.id).toBe("z1");
  });

  it("andere Leerzeichen sind derselbe Zähler — keine Frage, aber die Schreibweise wird überall übernommen", () => {
    const { l, platz } = lage([z("z1")], [], { eingabe: "1DZG00 61085852" });
    expect(l).toMatchObject({ art: "schreibweise", fehler: null });
    expect(nummernschritt(l, platz, "1DZG00 61085852", undefined)).toEqual({ art: "korrigieren", zaehlerId: "z1", nummer: "1DZG00 61085852" });
  });

  it("eine neue Nummer sperrt, bis geklärt ist, was sie bedeutet", () => {
    const { l, platz } = lage([z("z1")], [], { eingabe: "7 XYZ 999" });
    expect(l.art).toBe("offen");
    expect(l.fehler).toContain("neu");
    expect(nummernschritt(l, platz, "7 XYZ 999", undefined)).toBeNull();
  });

  it("weist darauf hin, wenn nur der Anfang der Nummer abweicht", () => {
    expect(lage([z("z1")], [], { eingabe: "9 DZG00 6108 5852" }).l.aehnlich).toBe(true);
    expect(lage([z("z1")], [], { eingabe: "7 XYZ 12345678" }).l.aehnlich).toBe(false);
  });

  it("Berichtigung behält den Zähler", () => {
    const klaerung = { ...LEERE_KLAERUNG, art: "berichtigung" as const };
    const { l, platz } = lage([z("z1")], [], { eingabe: "NEU-9", klaerung });
    expect(l).toMatchObject({ art: "berichtigung", fehler: null });
    expect(nummernschritt(l, platz, "NEU-9", klaerung)).toEqual({ art: "korrigieren", zaehlerId: "z1", nummer: "NEU-9" });
  });

  it("Wechsel trägt Tag und beide Stände, das Komma richtig gelesen", () => {
    const { l, platz } = lage([z("z1")], [], { eingabe: "NEU-9", klaerung: wechsel() });
    expect(l).toMatchObject({ art: "wechsel", fehler: null, zaehler: null });
    expect(nummernschritt(l, platz, " NEU-9 ", wechsel())).toEqual({ art: "wechseln", zaehlerId: "z1", nummer: "NEU-9", datum: "2026-04-17", ausbaustand: 198.01, einbaustand: 0.05 });
  });

  it.each([
    ["ohne Tag", wechsel({ datum: "" }), "Tag des Zählerwechsels fehlt"],
    ["nach der Übergabe", wechsel({ datum: "2026-04-18" }), "nach der Übergabe"],
    ["in der Zukunft", wechsel({ datum: "2027-01-01" }), "Zukunft"],
    ["mit unlesbarem Stand", wechsel({ ausbaustand: "1,2,3" }), "nicht als Zahl lesbar"],
  ])("Wechsel %s sperrt", (_, klaerung, text) => {
    expect(lage([z("z1")], [], { eingabe: "NEU-9", klaerung }).l.fehler).toContain(text);
  });

  it("Wechsel ohne Endstand geht, sagt aber, was fehlt", () => {
    const { l, platz } = lage([z("z1")], [], { eingabe: "NEU-9", klaerung: wechsel({ ausbaustand: "" }) });
    expect(l.fehler).toBeNull();
    expect(l.hinweis).toContain("Ohne Ausbaustand");
    expect(nummernschritt(l, platz, "NEU-9", wechsel({ ausbaustand: "" }))).toMatchObject({ ausbaustand: null, einbaustand: 0.05 });
  });

  it("hängt nie still Ablesungen um: eine spätere am alten Zähler sperrt den Wechsel", () => {
    const { l } = lage([z("z1")], [a("z1", "2026-06-30", 8100)], { eingabe: "NEU-9", klaerung: wechsel() });
    expect(l.fehler).toContain("30.06.2026");
  });

  it("die Nummer eines früheren Zählers ordnet den Stand diesem zu, ohne die Einheit umzubenennen", () => {
    const alt = z("alt", { nummer: "ALT-1", status: "ausgebaut", ausgebaut_am: "2026-04-18" });
    const neu = z("neu", { nummer: "NEU-1", eingebaut_am: "2026-04-18" });
    const { l, platz } = lage([alt, neu], [], { eingabe: "alt-1", tag: "2026-04-18" });
    expect(l).toMatchObject({ art: "bekannt", fehler: null });
    expect(l.zaehler?.id).toBe("alt");
    expect(nummernschritt(l, platz, "alt-1", undefined)).toBeNull();
    expect(lage([alt, neu], [], { eingabe: "ALT-1", tag: "2026-06-01" }).l.fehler).toContain("ausgebaut");
  });

  it("erste Nummer am Platz: anlegen, bei einem Zähler ohne Nummer nachtragen", () => {
    const leer = lage([], [], { eingabe: "N-1" });
    expect(nummernschritt(leer.l, leer.platz, "N-1", undefined)).toEqual({ art: "anlegen", nummer: "N-1" });
    const ohne = lage([z("z1", { nummer: null })], [], { eingabe: "N-1" });
    expect(nummernschritt(ohne.l, ohne.platz, "N-1", undefined)).toEqual({ art: "korrigieren", zaehlerId: "z1", nummer: "N-1" });
  });

  it("geleerte Nummer ändert am Zähler nichts", () => {
    const { l, platz } = lage([z("z1")], [], { eingabe: " " });
    expect(l.art).toBe("ohne_nummer");
    expect(l.zaehler?.id).toBe("z1");
    expect(nummernschritt(l, platz, " ", undefined)).toBeNull();
  });

  it("rät in einer unbelegten Lücke nicht, sperrt aber nur, wenn ein Stand dazu eingetragen ist", () => {
    const alt = z("alt", { nummer: "ALT-1", status: "ausgebaut", ausgebaut_am: "2026-01-10" });
    const neu = z("neu", { nummer: "NEU-1", eingebaut_am: "2026-06-01" });
    expect(lage([alt, neu], [], {}).l.fehler).toContain("nicht bekannt");
    expect(lage([alt, neu], [], { mitStand: false }).l.fehler).toBeNull();
  });
});

describe("vergleichbareAblesungen", () => {
  const alt = z("alt", { nummer: "ALT-1", status: "ausgebaut", ausgebaut_am: "2026-04-18" });
  const neu = z("neu", { nummer: "NEU-1", eingebaut_am: "2026-04-18" });
  const staende = [a("alt", "2026-04-17", 198.01), a("neu", "2026-04-18", 0.05), a("neu", "2026-12-22", 34.2)];

  it("vergleicht den neuen Zähler nie mit dem Endstand des alten", () => {
    const { l } = lage([alt, neu], staende, { tag: "2026-12-23" });
    expect(vergleichbareAblesungen(l, undefined, staende).map((x) => x.stand)).toEqual([0.05, 34.2]);
  });
  it("nach einem gerade erfassten Wechsel zählt der Anfangsstand", () => {
    const { l } = lage([z("z1")], [a("z1", "2026-01-01", 190)], { eingabe: "NEU-9", klaerung: wechsel() });
    expect(vergleichbareAblesungen(l, wechsel(), [a("z1", "2026-01-01", 190)])).toEqual([{ stand: 0.05, datum: "2026-04-17" }]);
    expect(vergleichbareAblesungen(l, wechsel({ einbaustand: "" }), [])).toEqual([]);
  });
  it("solange die Nummer offen ist, gibt es keinen Vergleich", () => {
    const { l } = lage([z("z1")], [a("z1", "2026-01-01", 190)], { eingabe: "NEU-9" });
    expect(vergleichbareAblesungen(l, undefined, [a("z1", "2026-01-01", 190)])).toEqual([]);
  });
});
