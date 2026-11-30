import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Abnahmeprüfung 30.11.2026, Befund 4.2: Der Hausmeister (externe Firma) liest mieter, mietvertrag und
 * mietvertrag_mieter nicht mehr (RLS, Migration 20261130140000). Eine Abfrage darauf liefert für ihn still
 * leer — die Namen kämen dann einfach nicht mehr. Seine Ansicht holt sie über die RPC mieter_kurz_je_einheit.
 */
describe("HausmeisterDashboard", () => {
  const quelle = readFileSync("src/components/dashboard/HausmeisterDashboard.tsx", "utf-8");

  it("liest keine Mieter, Verträge oder Vertragsparteien direkt", () => {
    expect(quelle).not.toMatch(/from\(\s*['"](mieter|mietvertrag|mietvertrag_mieter)['"]\s*\)/);
    expect(quelle).not.toMatch(/mietvertrag_mieter\s*!|mieter:mieter_id/);
  });

  it("holt den Kurznamen über die RPC und zeigt einen Ladefehler an", () => {
    expect(quelle).toContain("rpc('mieter_kurz_je_einheit'");
    expect(quelle).toContain("if (isError)");
  });

  it("bleibt ohne Mieternamen bedienbar, wenn die RPC scheitert (Review 30.11.2026)", () => {
    expect(quelle).not.toMatch(/if \(kurznamenFehler\) throw/);
    expect(quelle).toContain("mieterNamenFehlen: !!kurznamenFehler");
  });

  it("meldet beim Speichern, was schon gespeichert ist, statt nur „Fehler beim Speichern“", () => {
    expect(quelle.match(/zaehlerSpeicherFehler\(fehler, schritt, gespeichert\)/g)).toHaveLength(2);
    expect(quelle).not.toContain('toast.error("Fehler beim Speichern")');
  });
});
