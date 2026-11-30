import { describe, expect, it } from "vitest";
import { istTextfeld, scrollZiel, sichtbereichMasse, tastaturOffen } from "./sichtbereich";

// iPhone 13 in Safari: 844 pt Seite; Tastatur mit Vorschlagsleiste rund 336 pt,
// Ziffernblock (inputmode=decimal) rund 260 pt
const SEITE = 844;

describe("sichtbereichMasse", () => {
  it("ohne Tastatur: ganze Seite, oben 0", () => {
    expect(sichtbereichMasse({ height: 844, offsetTop: 0, scale: 1 }, SEITE)).toEqual({ hoehe: 844, oben: 0 });
  });

  it("mit Tastatur: nur der sichtbare Ausschnitt, an seiner verschobenen Oberkante", () => {
    expect(sichtbereichMasse({ height: 508.4, offsetTop: 212.6, scale: 1 }, SEITE)).toEqual({ hoehe: 508, oben: 213 });
  });

  it("Wechsel Text- zu Zifferntastatur: Maße folgen dem Ausschnitt, ohne Umschalt-Zustand", () => {
    const text = sichtbereichMasse({ height: 508, offsetTop: 0, scale: 1 }, SEITE);
    const ziffern = sichtbereichMasse({ height: 584, offsetTop: 0, scale: 1 }, SEITE);
    const wiederText = sichtbereichMasse({ height: 508, offsetTop: 0, scale: 1 }, SEITE);
    expect(text).toEqual({ hoehe: 508, oben: 0 });
    expect(ziffern).toEqual({ hoehe: 584, oben: 0 });
    // Derselbe Ausschnitt ergibt immer dieselben Maße — vaul kippte hier seinen Merker
    expect(wiederText).toEqual(text);
  });

  it("hineingezoomt: keine Angabe, das Fenster bleibt seitengroß", () => {
    expect(sichtbereichMasse({ height: 400, offsetTop: 100, scale: 1.6 }, SEITE)).toBeNull();
  });

  it("ohne visualViewport oder mit unsinnigen Werten: keine Angabe", () => {
    expect(sichtbereichMasse(null, SEITE)).toBeNull();
    expect(sichtbereichMasse({ height: 0, offsetTop: 0, scale: 1 }, SEITE)).toBeNull();
    expect(sichtbereichMasse({ height: 500, offsetTop: 0, scale: 1 }, 0)).toBeNull();
  });

  it("negativer Versatz (Gummiband am oberen Rand) zählt als 0", () => {
    expect(sichtbereichMasse({ height: 844, offsetTop: -30, scale: 1 }, SEITE)).toEqual({ hoehe: 844, oben: 0 });
  });

  it("nie höher als die Seite", () => {
    expect(sichtbereichMasse({ height: 900, offsetTop: 0, scale: 1 }, SEITE)).toEqual({ hoehe: 844, oben: 0 });
  });
});

describe("tastaturOffen", () => {
  it("erkennt Text- und Zifferntastatur", () => {
    expect(tastaturOffen({ height: 508, offsetTop: 0, scale: 1 }, SEITE)).toBe(true);
    expect(tastaturOffen({ height: 584, offsetTop: 0, scale: 1 }, SEITE)).toBe(true);
  });

  it("eingeklappte Adressleiste ist keine Tastatur", () => {
    expect(tastaturOffen({ height: 780, offsetTop: 0, scale: 1 }, SEITE)).toBe(false);
  });

  it("hineingezoomt zählt nicht", () => {
    expect(tastaturOffen({ height: 400, offsetTop: 0, scale: 2 }, SEITE)).toBe(false);
  });
});

describe("scrollZiel", () => {
  const behaelter = { oben: 100, unten: 500, scrollTop: 300 };

  it("steht das Feld schon frei, wird nicht gerollt", () => {
    expect(scrollZiel(behaelter, { oben: 200, unten: 244 })).toBeNull();
  });

  it("Feld unter dem sichtbaren Teil: nur bis an den unteren Rand", () => {
    // unten 560 → muss auf 484 (500 − 16): 76 weiter
    expect(scrollZiel(behaelter, { oben: 516, unten: 560 })).toBe(376);
  });

  it("Feld über dem sichtbaren Teil: nur bis an den oberen Rand", () => {
    // oben 60 → muss auf 116: 56 zurück
    expect(scrollZiel(behaelter, { oben: 60, unten: 104 })).toBe(244);
  });

  it("Feld höher als der Behälter: sein Anfang kommt oben hin", () => {
    expect(scrollZiel(behaelter, { oben: 300, unten: 900 })).toBe(484);
  });

  it("nie unter 0", () => {
    expect(scrollZiel({ oben: 100, unten: 500, scrollTop: 10 }, { oben: 0, unten: 40 })).toBe(0);
  });

  it("Behälter kleiner als die Ränder: nichts tun statt zu springen", () => {
    expect(scrollZiel({ oben: 100, unten: 120, scrollTop: 0 }, { oben: 300, unten: 340 })).toBeNull();
  });

  it("unlesbare Maße (NaN) lösen nichts aus", () => {
    expect(scrollZiel({ oben: 100, unten: 500, scrollTop: NaN }, { oben: 600, unten: 640 })).toBeNull();
    expect(scrollZiel(behaelter, { oben: NaN, unten: 640 })).toBeNull();
  });

  it("eine Verschiebung unter einem Pixel löst nichts aus", () => {
    expect(scrollZiel(behaelter, { oben: 440, unten: 484.4 })).toBeNull();
  });
});

describe("istTextfeld", () => {
  it("Textfelder öffnen die Tastatur", () => {
    expect(istTextfeld({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(istTextfeld({ tagName: "input", type: "email" })).toBe(true);
    expect(istTextfeld({ tagName: "TEXTAREA" })).toBe(true);
    expect(istTextfeld({ tagName: "DIV", isContentEditable: true })).toBe(true);
  });

  it("Knöpfe, Haken und Dateifelder nicht", () => {
    expect(istTextfeld({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(istTextfeld({ tagName: "INPUT", type: "file" })).toBe(false);
    expect(istTextfeld({ tagName: "BUTTON" })).toBe(false);
    expect(istTextfeld(null)).toBe(false);
  });
});
