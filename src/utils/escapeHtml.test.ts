import { describe, expect, it } from "vitest";
import { escapeHtml } from "./escapeHtml";

describe("escapeHtml", () => {
  it("maskiert alle HTML-Sonderzeichen", () => {
    expect(escapeHtml(`<img src=x onerror="alert('x')">&`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;",
    );
  });

  it("maskiert ein schon maskiertes Zeichen erneut statt es durchzulassen", () => {
    expect(escapeHtml("&lt;b&gt;")).toBe("&amp;lt;b&amp;gt;");
  });

  it("lässt gewöhnlichen Text und Umlaute unverändert", () => {
    expect(escapeHtml("Müller-Lüdenscheidt, 2. OG links")).toBe("Müller-Lüdenscheidt, 2. OG links");
  });

  it("macht aus null und undefined leeren Text und aus Zahlen ihren Text", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(0)).toBe("0");
    expect(escapeHtml(12.5)).toBe("12.5");
  });
});
