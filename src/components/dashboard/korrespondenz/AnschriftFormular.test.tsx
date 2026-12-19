import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AnschriftFormular, LEERE_ANSCHRIFT } from "./AnschriftFormular";

describe("AnschriftFormular in der Übergabe (gross)", () => {
  it("hält jedes Eingabefeld auch auf dem iPad bei 16 px — darunter zoomt Safari beim Antippen", () => {
    const html = renderToStaticMarkup(
      <AnschriftFormular id="a" wert={{ ...LEERE_ANSCHRIFT, land: "US" }} onChange={() => undefined} gross />,
    );
    const felder = html.match(/<input\b[^>]*>/g) ?? [];
    expect(felder.length).toBe(5);
    for (const feld of felder) {
      expect(feld).toMatch(/[\s"]md:text-base[\s"]/);
      expect(feld).not.toMatch(/[\s"](?:md:)?text-sm[\s"]/);
    }
  });
});
