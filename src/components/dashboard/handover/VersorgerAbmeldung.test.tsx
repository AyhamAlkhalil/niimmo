import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { VersorgerZeilenListe } from "./VersorgerAbmeldung";
import { versorgerZeilen, type VersorgerEintrag } from "@/utils/versorgerAbmeldung";

const LISTE: VersorgerEintrag[] = [
  { typ: "strom", label: "Strom", name: "Stadtwerke Muster", email: "strom@example.org" },
  { typ: "gas", label: "Gas", name: "Gaswerk Muster", email: "gas@example.org" },
  { typ: "wasser", label: "Wasser", name: "Wasserverband", email: "" },
];

const rendern = (auswahl: string[], optionen: { gesperrt?: boolean; zugestellt?: Record<string, string[]>; fehler?: Record<string, string>; offen?: string[] } = {}) =>
  renderToStaticMarkup(
    <VersorgerZeilenListe
      zeilen={versorgerZeilen(LISTE, new Set(auswahl), optionen.zugestellt ?? {}, optionen.fehler ?? {})}
      gesperrt={optionen.gesperrt ?? false}
      onUmschalten={() => {}}
      textOffen={new Set(optionen.offen ?? [])}
      onTextUmschalten={() => {}}
      textBereich={(typ) => <div data-text={typ}>Text {typ}</div>}
    />
  );

/** Das Element (öffnendes Tag) eines Versorgers */
const knopf = (html: string, typ: string) => html.match(new RegExp(`<button[^>]*id="versorger-auswahl-${typ}"[^>]*>`))?.[0] ?? "";

describe("VersorgerZeilenListe", () => {
  it("jede Zeile ist ein Auswahlfeld mit Zustand für Screenreader und Tests", () => {
    const html = rendern(["strom"]);
    expect(knopf(html, "strom")).toMatch(/role="checkbox"/);
    expect(knopf(html, "strom")).toMatch(/aria-checked="true"/);
    expect(knopf(html, "gas")).toMatch(/aria-checked="false"/);
    expect(knopf(html, "strom")).not.toMatch(/\sdisabled=""/);
    expect(knopf(html, "gas")).not.toMatch(/\sdisabled=""/);
  });

  it("die ganze Zeile ist die Tippfläche (mindestens 56 px hoch, ohne Doppeltipp-Zoom)", () => {
    const html = rendern(["strom"]);
    expect(knopf(html, "strom")).toMatch(/min-h-\[3\.5rem\]/);
    expect(knopf(html, "strom")).toMatch(/touch-manipulation/);
    // Name und Adresse stehen im Knopf, nicht daneben
    const strom = html.slice(html.indexOf('id="versorger-auswahl-strom"'));
    expect(strom.slice(0, strom.indexOf("</button>"))).toContain("Stadtwerke Muster");
  });

  it("enthält keine verschachtelten Bedienelemente im Auswahlknopf", () => {
    const html = rendern(["strom", "gas"]);
    for (const typ of ["strom", "gas", "wasser"]) {
      const ab = html.indexOf(`id="versorger-auswahl-${typ}"`);
      const innen = html.slice(ab, html.indexOf("</button>", ab));
      expect(innen).not.toMatch(/<button|<input|<label/);
    }
    expect(html).not.toMatch(/<label/);
  });

  it("sperrt einen Versorger ohne Adresse und sagt warum", () => {
    const html = rendern([]);
    expect(knopf(html, "wasser")).toMatch(/disabled=""/);
    expect(html).toContain("Keine Mailadresse hinterlegt");
  });

  it("sperrt alle Zeilen während des Versands", () => {
    const html = rendern(["strom", "gas"], { gesperrt: true });
    expect(knopf(html, "strom")).toMatch(/disabled=""/);
    expect(knopf(html, "gas")).toMatch(/disabled=""/);
  });

  it("zeigt „Text“ nur an angehakten Zeilen und den Text nur aufgeklappt", () => {
    const zu = rendern(["strom"]);
    expect(zu).toContain('aria-label="Betreff und Text ansehen oder ändern: Strom"');
    expect(zu).not.toContain("ändern: Gas");
    expect(zu).not.toContain('data-text="strom"');
    const auf = rendern(["strom"], { offen: ["strom", "gas"] });
    expect(auf).toContain('data-text="strom"');
    // Gas ist nicht angehakt: kein Text, auch wenn er zuvor aufgeklappt war
    expect(auf).not.toContain('data-text="gas"');
  });

  it("macht Fehler sichtbar und kennzeichnet benachrichtigte Versorger", () => {
    const html = rendern(["gas"], { zugestellt: { strom: ["strom@example.org"] }, fehler: { gas: "Anmeldung am Mailpostfach abgelehnt" } });
    expect(html).toMatch(/role="alert"[^>]*>.*Nicht benachrichtigt — Anmeldung am Mailpostfach abgelehnt/);
    expect(html).toContain(">benachrichtigt<");
    // Angehakt trotz Zustellung: ein ausdrücklicher zweiter Versand
    expect(rendern(["strom"], { zugestellt: { strom: ["strom@example.org"] } })).toContain("wird erneut benachrichtigt");
  });
});
