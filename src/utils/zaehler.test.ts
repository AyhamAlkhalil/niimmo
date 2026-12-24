import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ablesungAnlass, deuteZaehlernummer, gleicheZaehlernummer, juengsteAblesung, normalisiereZaehlernummer, pruefeWechsel,
  verbrauchGrundText, verbrauchZwischen, vertragsstand, vertragsverbrauch, zaehlerAmTag, zaehlernummerEnthaelt, zaehlerReihenfolge,
  type Zaehler, type Zaehlerablesung,
} from "./zaehler";

const zaehler = (id: string, nummer: string | null, rest: Partial<Zaehler> = {}): Zaehler => ({
  id, einheit_id: "e", immobilie_id: null, zaehler_typ: "kaltwasser", nummer, status: "eingebaut", eingebaut_am: null, ausgebaut_am: null, ...rest,
});
let lauf = 0;
const ablesung = (zaehler_id: string, datum: string, stand: number | string | null, rest: Partial<Zaehlerablesung> = {}): Zaehlerablesung => ({
  id: `a${String(++lauf).padStart(4, "0")}`, zaehler_id, zaehler_typ: "kaltwasser", stand, datum, quelle: "manuell", mietvertrag_id: null,
  erstellt_am: `2026-12-01T00:00:${String(lauf % 60).padStart(2, "0")}Z`, ...rest,
});

describe("Zählernummern", () => {
  // Weichen App und Datenbank ab, gilt eine Nummer in der Maske als bekannt und legt beim Speichern doch einen zweiten Zähler an
  it("App und Datenbank vergleichen gleich: dieselben Beispiele wie im Integrationstest", () => {
    const sql = readFileSync("supabase/tests/zaehler.sql", "utf-8");
    const beispiele = (name: string) => JSON.parse(sql.split(`$${name}$`)[1]) as [string | null, string | null][];
    expect(beispiele("norm").length).toBeGreaterThan(8);
    for (const [roh, norm] of beispiele("norm")) expect(normalisiereZaehlernummer(roh), String(roh)).toBe(norm);
    for (const [quelle, anlass] of beispiele("anlass")) expect(ablesungAnlass(quelle), String(quelle)).toBe(anlass);
  });
  it("Leerzeichen und Groß-/Kleinschreibung zählen nicht, auch unsichtbare Zeichen nicht", () => {
    expect(normalisiereZaehlernummer(" 07 dwz03\u00a03147\u200b7484 ")).toBe("07DWZ0331477484");
    expect(gleicheZaehlernummer("07DWZ0331477484", "07 DWZ03 3147 7484")).toBe(true);
  });
  it("führende Nullen, Bindestriche und Punkte bleiben Unterschiede", () => {
    expect(gleicheZaehlernummer("0123", "123")).toBe(false);
    expect(gleicheZaehlernummer("8 TLM17 9013 - links", "8 TLM17 9013 links")).toBe(false);
    expect(gleicheZaehlernummer("12.3", "123")).toBe(false);
  });
  it("zwei fehlende Nummern sind nicht dieselbe", () => {
    expect(gleicheZaehlernummer(null, "")).toBe(false);
    expect(normalisiereZaehlernummer(" \u00a0")).toBeNull();
  });
  it("die Suche vergleicht genauso", () => {
    expect(zaehlernummerEnthaelt("07DWZ0331477484", "3147 7484")).toBe(true);
    expect(zaehlernummerEnthaelt(null, "1")).toBe(false);
    expect(zaehlernummerEnthaelt("123", "  ")).toBe(false);
  });
  it("deutet eine Eingabe: Schreibweise, bekannter Zähler, neu und zum Verwechseln ähnlich", () => {
    const neu = zaehler("neu", "07DWZ0331477484");
    const alt = zaehler("alt", "8 DEL23 47164289", { status: "ausgebaut" });
    const deute = (text: string) => deuteZaehlernummer(text, neu, [alt, neu]);
    expect(deute("07DWZ0331477484").art).toBe("gleich");
    expect(deute("").art).toBe("gleich");
    expect(deute("07 DWZ03 3147 7484").art).toBe("schreibweise");
    expect(deute("8DEL2347164289")).toEqual({ art: "bekannt", zaehler: alt });
    expect(deute("08 DWZ03 3147 7484")).toEqual({ art: "neu", aehnlich: true });
    expect(deute("9 XYZ 11112222")).toEqual({ art: "neu", aehnlich: false });
    expect(deuteZaehlernummer("X1", null, [])).toEqual({ art: "neu", aehnlich: false });
  });
});

describe("Verbrauch zwischen zwei Ablesungen", () => {
  const z = zaehler("z", "1");
  it("derselbe Zähler, mit Dezimalstellen ohne Rechenrest", () => {
    const a = ablesung("z", "2026-01-01", 0.05), b = ablesung("z", "2026-02-01", "12.5");
    expect(verbrauchZwischen(a, b, [z], [a, b]).verbrauch).toBe(12.45);
  });
  it("kein Verbrauch ist 0, nicht unbekannt", () => {
    const a = ablesung("z", "2026-01-01", 100), b = ablesung("z", "2026-02-01", 100);
    expect(verbrauchZwischen(a, b, [z], [a, b]).verbrauch).toBe(0);
  });
  it("rückläufig ist unbekannt mit Grund, nie negativ und nie 0", () => {
    const a = ablesung("z", "2026-11-30", 5.34), b = ablesung("z", "2026-12-21", 5.249);
    const r = verbrauchZwischen(a, b, [z], [a, b]);
    expect(r.verbrauch).toBeNull();
    expect(r.mindestens).toBeNull();
    expect(verbrauchGrundText(r.gruende[0])).toBe("Stand vom 21.12.2026 (5,249) ist kleiner als der vom 30.11.2026 (5,34)");
  });
  it("ein Überlauf dazwischen fällt auch auf, wenn der Endstand wieder höher ist", () => {
    const a = ablesung("z", "2026-01-01", 100), m = ablesung("z", "2026-03-01", 99999), n = ablesung("z", "2026-04-01", 5), b = ablesung("z", "2026-06-01", 150);
    expect(verbrauchZwischen(a, b, [z], [a, m, n, b])).toMatchObject({ verbrauch: null, gruende: [{ art: "ruecklaeufig", von: m, bis: n }] });
  });
  it("rückwirkend erfasste Ablesungen ordnet das Ablesedatum ein, nicht die Erfassung", () => {
    const b = ablesung("z", "2026-06-01", 150), a = ablesung("z", "2026-01-01", 100), m = ablesung("z", "2026-03-01", 120);
    expect(verbrauchZwischen(a, b, [z], [b, a, m]).verbrauch).toBe(50);
  });
  it("zwei Stände am selben Tag sind kein Rücklauf", () => {
    const a = ablesung("z", "2026-04-17", 198.01), s = ablesung("z", "2026-04-17", 198.066), t = ablesung("z", "2026-04-17", 198.018), b = ablesung("z", "2026-05-01", 199);
    expect(verbrauchZwischen(a, b, [z], [a, s, t, b]).verbrauch).toBe(0.99);
  });

  const alt = zaehler("alt", "A", { status: "ausgebaut", ausgebaut_am: "2026-04-18" });
  const mitte = zaehler("mitte", "B", { status: "ausgebaut", eingebaut_am: "2026-04-18", ausgebaut_am: "2026-07-01" });
  const neu = zaehler("neu", "C", { eingebaut_am: "2026-07-01" });
  it("über zwei Wechsel: Summe je Zähler", () => {
    const l = [
      ablesung("alt", "2026-01-01", 100), ablesung("alt", "2026-04-18", 130.5), ablesung("mitte", "2026-04-18", 0.05), ablesung("mitte", "2026-07-01", 20.05),
      ablesung("neu", "2026-07-01", 1), ablesung("neu", "2026-12-01", 11),
    ];
    const r = verbrauchZwischen(l[0], l[5], [neu, alt, mitte], l);
    expect(r.verbrauch).toBe(60.5);
    expect(r.abschnitte.map((a) => a.verbrauch)).toEqual([30.5, 20, 10]);
  });
  it("fehlt der Ausbaustand, ist nur ein Mindestwert belegt", () => {
    const l = [ablesung("mitte", "2026-04-18", 5), ablesung("mitte", "2026-05-01", 8), ablesung("neu", "2026-07-01", 1), ablesung("neu", "2026-12-01", 11)];
    const r = verbrauchZwischen(l[0], l[3], [mitte, neu], l);
    expect(r).toMatchObject({ verbrauch: null, mindestens: 13, gruende: [{ art: "wechsel_unvollstaendig" }] });
    expect(verbrauchGrundText(r.gruende[0])).toContain("zwischen 01.05.2026 und 01.07.2026");
  });
  it("ein Tag zwischen Ausbau- und Einbaustand gilt als lückenlos, zwei nicht", () => {
    const lauf = (tag: string) => { const l = [ablesung("mitte", "2026-04-18", 5), ablesung("mitte", tag, 8), ablesung("neu", "2026-07-01", 1)]; return verbrauchZwischen(l[0], l[2], [mitte, neu], l).verbrauch; };
    expect(lauf("2026-06-30")).toBe(3);
    expect(lauf("2026-06-29")).toBeNull();
  });
  it("Zähler ohne jede Ablesung dazwischen: unvollständig", () => {
    const l = [ablesung("alt", "2026-01-01", 100), ablesung("neu", "2026-12-01", 11)];
    expect(verbrauchZwischen(l[0], l[1], [alt, mitte, neu], l).verbrauch).toBeNull();
  });
  it("Ablesung des alten Zählers nach denen des neuen: Widerspruch statt Zahl", () => {
    const l = [ablesung("alt", "2026-01-01", 60), ablesung("alt", "2026-12-22", 64.056), ablesung("neu", "2026-05-08", 0.051), ablesung("neu", "2026-12-23", 3)];
    expect(verbrauchZwischen(l[0], l[3], [zaehler("alt", "A", { status: "ausgebaut" }), zaehler("neu", "C")], l)).toMatchObject({ verbrauch: null, mindestens: null, gruende: [{ art: "widerspruch" }] });
  });
  it("Ende vor Beginn gibt nie einen Wert", () => {
    const a = ablesung("z", "2026-06-01", 100), b = ablesung("z", "2026-01-01", 200);
    expect(verbrauchZwischen(a, b, [z], [a, b]).verbrauch).toBeNull();
  });
});

describe("Zähler an einem Tag", () => {
  const alt = zaehler("alt", "A", { status: "ausgebaut", ausgebaut_am: "2026-04-18" });
  const neu = zaehler("neu", "B", { eingebaut_am: "2026-04-18" });
  const ids = (tag: string, z = [neu, alt], a: Zaehlerablesung[] = []) => zaehlerAmTag(z, a, tag).map((x) => x.id);
  it("davor der alte, danach der neue, am Wechseltag beide", () => {
    expect(ids("2026-04-17")).toEqual(["alt"]);
    expect(ids("2026-04-19")).toEqual(["neu"]);
    expect(ids("2026-04-18")).toEqual(["alt", "neu"]);
  });
  it("in einer unbelegten Lücke keiner", () => {
    const z = [zaehler("alt", "A", { status: "ausgebaut" }), zaehler("neu", "B")];
    const a = [ablesung("alt", "2026-01-07", 3280), ablesung("neu", "2026-12-22", 516)];
    expect(ids("2026-06-01", z, a)).toEqual([]);
    expect(ids("2025-06-01", z, a)).toEqual(["alt"]);
  });
  it("ein einziger Zähler gilt immer", () => expect(ids("1990-01-01", [neu])).toEqual(["neu"]));
  it("Reihenfolge: der eingebaute zuletzt", () => expect(zaehlerReihenfolge([neu, alt], []).map((z) => z.id)).toEqual(["alt", "neu"]));
});

describe("Verbrauch eines Mietverhältnisses", () => {
  const alt = zaehler("alt", "8 DEL23 47164356", { status: "ausgebaut", ausgebaut_am: "2026-04-18" });
  const neu = zaehler("neu", "07 DWZ03 31477352", { eingebaut_am: "2026-04-18" });
  const basis = { vertragId: "v", typ: "kaltwasser", beendet: false, einzugAmVertrag: null, auszugAmVertrag: null, heute: "2026-12-23", mietbeginn: null };
  const einzug = ablesung("alt", "2026-04-17", 198.01, { quelle: "Übergabe (Einzug)", mietvertrag_id: "v", protokoll_pfad: "p.pdf" });
  const ausbau = ablesung("alt", "2026-04-18", 198.066, { quelle: "Zählerwechsel (Ausbau)" });
  const einbau = ablesung("neu", "2026-04-18", 0.05, { quelle: "Zählerwechsel (Einbau)" });

  it("Kundenfall A: Einzug 17.04., Wechsel 18.04. — ab dem Protokollstand, über den Wechsel", () => {
    const spaeter = ablesung("neu", "2026-08-01", 12.05);
    const r = vertragsverbrauch({ ...basis, einzugAmVertrag: 198.01, zaehler: [alt, neu], ablesungen: [einzug, ausbau, einbau, spaeter] });
    expect(r.einzug).toMatchObject({ art: "ablesung", stand: 198.01, ablesung: { datum: "2026-04-17", zaehler_id: "alt" } });
    expect(r).toMatchObject({ verbrauch: 12.056, wechsel: 1, ohneDatum: false });
  });
  it("Kundenfall A, alter Fehler: 210 am neuen Zähler sind nicht 11,99 Verbrauch", () => {
    const r = vertragsverbrauch({ ...basis, zaehler: [alt, neu], ablesungen: [einzug, ausbau, einbau, ablesung("neu", "2027-01-01", 210)], heute: "2027-01-02" });
    expect(r.verbrauch).toBe(210.006);
  });
  it("ein später erfasster Stand am Einzugstag ersetzt den Einzugsstand nicht", () => {
    const nachgetragen = ablesung("alt", "2026-04-17", 190, { erstellt_am: "2026-12-22T10:00:00Z" });
    expect(vertragsverbrauch({ ...basis, zaehler: [alt, neu], ablesungen: [nachgetragen, einzug, ausbau, einbau] }).einzug).toMatchObject({ stand: 198.01 });
  });
  it("Protokollstand geht vor einem von Hand eingetragenen Einzugsstand", () => {
    const hand = ablesung("alt", "2026-03-15", 180, { quelle: "einzug", mietvertrag_id: "v", erstellt_am: "2026-12-22T10:00:00Z" });
    expect(vertragsstand("v", "kaltwasser", "einzug", 180, [hand, einzug])).toMatchObject({ stand: 198.01 });
  });
  it("Einzugsstand nur am Vertrag, Zähler gewechselt: unbekannt statt falsch", () => {
    const r = vertragsverbrauch({ ...basis, einzugAmVertrag: 198.01, zaehler: [alt, neu], ablesungen: [ausbau, einbau] });
    expect(r).toMatchObject({ verbrauch: null, gruende: [{ art: "zaehler_unbekannt", anlass: "einzug" }] });
  });
  it("Einzugsstand nur am Vertrag, immer derselbe Zähler: Menge ja, Zeitraum nicht belegt", () => {
    const z = zaehler("z", "S");
    const r = vertragsverbrauch({ ...basis, einzugAmVertrag: "617", zaehler: [z], ablesungen: [ablesung("z", "2026-12-15", 1000)] });
    expect(r).toMatchObject({ verbrauch: 383, ohneDatum: true });
  });
  it("fehlender Einzugsstand und die Vertrags-0 aus der alten Vertragsbearbeitung sind „nicht erfasst“", () => {
    for (const wert of [null, undefined, 0, "0", ""]) {
      expect(vertragsverbrauch({ ...basis, einzugAmVertrag: wert, zaehler: [neu], ablesungen: [einbau] })).toMatchObject({ verbrauch: null, gruende: [{ art: "einzug_fehlt" }] });
    }
  });
  it("eine abgelesene 0 beim Einzug gilt", () => {
    const e = ablesung("neu", "2026-05-01", 0, { quelle: "einzug", mietvertrag_id: "v" });
    expect(vertragsverbrauch({ ...basis, zaehler: [neu], ablesungen: [e, ablesung("neu", "2026-06-01", 4)] }).verbrauch).toBe(4);
  });
  // QA 23.12.2026: Bei gleichem Beginn entschied die ID über die Reihenfolge, der Verbrauch fehlte trotz vollständiger Daten
  it.each(["a", "z"])("zwei Wechsel, der erste Zähler ohne Ablesung: die ID entscheidet nichts (%s)", (id) => {
    const erster = zaehler(id, "1", { status: "ausgebaut", ausgebaut_am: "2020-03-01" });
    const b = zaehler("b", "2", { status: "ausgebaut", eingebaut_am: "2020-03-01", ausgebaut_am: "2025-03-01" });
    const m = zaehler("m", "3", { eingebaut_am: "2025-03-01" });
    const l = [ablesung("b", "2021-01-01", 10, { quelle: "einzug", mietvertrag_id: "v" }), ablesung("b", "2025-03-01", 100), ablesung("m", "2025-03-01", 0)];
    expect(vertragsverbrauch({ ...basis, zaehler: [m, b, erster], ablesungen: l })).toMatchObject({ verbrauch: 90, wechsel: 1 });
    expect(zaehlerAmTag([m, b, erster], l, "2019-01-01").map((z) => z.id)).toEqual([id]);
  });
  it("nach dem Wechsel noch nichts abgelesen: unvollständig, der belegte Teil wird genannt", () => {
    const o = zaehler("o", "1", { status: "ausgebaut", ausgebaut_am: "2025-06-01" });
    const n = zaehler("n", "2", { eingebaut_am: "2025-06-01" });
    const l = [ablesung("o", "2025-01-01", 100, { quelle: "einzug", mietvertrag_id: "v" }), ablesung("o", "2025-06-01", 160)];
    expect(vertragsverbrauch({ ...basis, zaehler: [o, n], ablesungen: l })).toMatchObject({ verbrauch: null, mindestens: 60, wechsel: 1, gruende: [{ art: "wechsel_unvollstaendig" }] });
  });
  it("eingebauter Zähler ohne jede Angabe wird am heutigen Tag gefunden", () => {
    expect(zaehlerAmTag([zaehler("o", "1", { status: "ausgebaut" }), zaehler("n", "2")], [], "2026-12-01").map((z) => z.id)).toEqual(["n"]);
  });
  it("Einzugsstand nur am Vertrag: Auszug des Vormieters und Stände bis zum Mietbeginn sind kein späterer Stand", () => {
    const z = zaehler("z", "S");
    const vormieter = ablesung("z", "2026-04-02", 620, { quelle: "auszug", mietvertrag_id: "vor" });
    const davor = ablesung("z", "2026-03-28", 620);
    for (const a of [vormieter, davor]) {
      expect(vertragsverbrauch({ ...basis, einzugAmVertrag: 617, mietbeginn: "2026-04-01", zaehler: [z], ablesungen: [a] })).toMatchObject({ verbrauch: null, gruende: [{ art: "keine_spaetere_ablesung" }] });
    }
  });
  // Review 24.12.2026: Der größte Stand des Tages galt als Endstand, aus dem Tippfehler 950 wurden 880 Verbrauch
  it("am Wechseltag gilt der Ausbaustand, nicht der größte Stand des Tages", () => {
    const o = zaehler("o", "1", { status: "ausgebaut", ausgebaut_am: "2025-05-01" });
    const n = zaehler("n", "2", { eingebaut_am: "2025-05-01" });
    const l = [ablesung("o", "2025-01-01", 100, { quelle: "einzug", mietvertrag_id: "v" }), ablesung("o", "2025-05-01", 950), ablesung("o", "2025-05-01", 150, { quelle: "Zählerwechsel (Ausbau)" }),
      ablesung("n", "2025-05-01", 0, { quelle: "Zählerwechsel (Einbau)" }), ablesung("n", "2025-09-01", 30)];
    expect(vertragsverbrauch({ ...basis, zaehler: [o, n], ablesungen: l })).toMatchObject({ verbrauch: 80, wechsel: 1 });
  });
  it("jüngste Ablesung liegt vor dem Einzug: noch keine spätere Ablesung", () => {
    const o = zaehler("o", "1", { status: "ausgebaut" });
    const l = [ablesung("n", "2025-01-01", 5), ablesung("o", "2025-03-01", 100, { quelle: "einzug", mietvertrag_id: "v" })];
    expect(vertragsverbrauch({ ...basis, zaehler: [o, zaehler("n", "2")], ablesungen: l })).toMatchObject({ verbrauch: null, gruende: [{ art: "keine_spaetere_ablesung" }] });
  });
  it("beendet ohne Auszugsstand: nichts aus der Zeit danach", () => {
    const r = vertragsverbrauch({ ...basis, beendet: true, zaehler: [alt, neu], ablesungen: [einzug, ausbau, einbau, ablesung("neu", "2026-12-01", 50)] });
    expect(r).toMatchObject({ verbrauch: null, gruende: [{ art: "auszug_fehlt" }] });
  });
  it("Auszug, Leerstand, Neueinzug: jeder rechnet mit seinen eigenen Ständen", () => {
    const z = zaehler("z", "S");
    const l = [
      ablesung("z", "2025-01-01", 100, { quelle: "einzug", mietvertrag_id: "v1" }), ablesung("z", "2026-01-31", 180, { quelle: "Übergabe (Auszug)", mietvertrag_id: "v1" }),
      ablesung("z", "2026-04-17", 183, { quelle: "Übergabe (Einzug)", mietvertrag_id: "v2" }), ablesung("z", "2026-12-01", 200),
    ];
    expect(vertragsverbrauch({ ...basis, vertragId: "v1", beendet: true, zaehler: [z], ablesungen: l }).verbrauch).toBe(80);
    expect(vertragsverbrauch({ ...basis, vertragId: "v2", zaehler: [z], ablesungen: l }).verbrauch).toBe(17);
    // Leerstand: Auszug des einen bis Einzug des anderen
    expect(verbrauchZwischen(l[1], l[2], [z], l).verbrauch).toBe(3);
  });
  it("nur der Einzugsstand selbst: noch kein Verbrauch, keine 0", () => {
    const z = zaehler("z", "S");
    const e = ablesung("z", "2026-04-17", 617, { quelle: "Übergabe (Einzug)", mietvertrag_id: "v" });
    expect(vertragsverbrauch({ ...basis, zaehler: [z], ablesungen: [ablesung("z", "2026-01-01", 600), e] })).toMatchObject({ verbrauch: null, gruende: [{ art: "keine_spaetere_ablesung" }] });
  });
  it("Ablesungen in der Zukunft und anderer Zählerarten zählen nicht", () => {
    const l = [einzug, ausbau, einbau, ablesung("neu", "2027-01-01", 99), ablesung("neu", "2026-12-01", 7, { zaehler_typ: "strom" })];
    expect(vertragsverbrauch({ ...basis, zaehler: [alt, neu], ablesungen: l }).verbrauch).toBe(0.056);
  });
});

describe("Jüngste Ablesung", () => {
  it("am selben Tag die zuletzt erfasste — wie die Datenbank", () => {
    const a = ablesung("z", "2026-04-17", 198.066, { erstellt_am: "2026-12-22T10:00:00Z" }), b = ablesung("z", "2026-04-17", 198.018, { erstellt_am: "2026-12-22T10:05:00Z" });
    expect(juengsteAblesung("z", [b, a], "2026-12-23")).toBe(b);
    expect(juengsteAblesung("z", [a, b], "2026-01-01")).toBeNull();
  });
});

describe("Zählerwechsel prüfen", () => {
  const z = zaehler("z", "8 DEL23 47164356", { eingebaut_am: "2025-01-03" });
  const l = [ablesung("z", "2026-04-17", 198.01)];
  const pruefe = (e: Partial<Parameters<typeof pruefeWechsel>[0]>) => pruefeWechsel({ neueNummer: "07 DWZ03 31477352", datum: "2026-04-18", ausbaustand: 198.066, einbaustand: 0.05, ...e }, z, [z], l, "2026-12-23");
  it("vollständig: nichts zu melden", () => expect(pruefe({})).toEqual({ fehler: [], hinweise: [] }));
  it("sperrt: gleiche Nummer, ohne Nummer, ohne Tag, Zukunft, vor dem Einbau", () => {
    expect(pruefe({ neueNummer: "8DEL2347164356" }).fehler[0]).toContain("Nummer berichtigen");
    expect(pruefe({ neueNummer: " " }).fehler).toHaveLength(1);
    expect(pruefe({ datum: "" }).fehler).toHaveLength(1);
    expect(pruefe({ datum: "2026-12-24" }).fehler[0]).toContain("Zukunft");
    expect(pruefe({ datum: "2024-12-31" }).fehler[0]).toContain("03.01.2025");
  });
  it("weist hin: fehlende Stände, kleinerer Ausbaustand, ähnliche Nummer", () => {
    expect(pruefe({ ausbaustand: null, einbaustand: null }).hinweise).toHaveLength(2);
    expect(pruefe({ ausbaustand: 19.8 }).hinweise[0]).toContain("198,01");
    expect(pruefe({ neueNummer: "07 DEL23 47164356" }).hinweise[0]).toContain("letzten Ziffern");
    expect(pruefe({ einbaustand: 198.066 }).hinweise).toHaveLength(1);
  });
});

it("Anlass aus der Quelle, wie zaehlerablesung_anlass in der Datenbank", () => {
  expect(["einzug", "Übergabe (Einzug)", "auszug", "Übergabe (Auszug)", "Zählerwechsel (Ausbau)", "Zählerwechsel (Einbau)", "manuell", null].map(ablesungAnlass)).toEqual([
    "einzug", "einzug", "auszug", "auszug", "ausbau", "einbau", null, null,
  ]);
});
