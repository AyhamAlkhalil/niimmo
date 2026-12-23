import { Droplets, Flame, ThermometerSun, Zap } from "lucide-react";
import type { Zaehler } from "@/utils/zaehler";

/** Zählerart mit zweitem Hausanschlusszähler: „Wasser 2“ */
const NAMEN: Record<string, string> = { kaltwasser: "Kaltwasser", warmwasser: "Warmwasser", wasser: "Wasser", strom: "Strom", gas: "Gas" };

export const zaehlerTypName = (typ: string): string => {
  const [basis, zweiter] = typ.split("_");
  return `${NAMEN[basis] ?? basis}${zweiter ? ` ${zweiter}` : ""}`;
};

export const zaehlerMasseinheit = (typ: string): string => (typ.startsWith("strom") ? "kWh" : "m³");

const SYMBOLE: Record<string, { Symbol: typeof Zap; farbe: string }> = {
  kaltwasser: { Symbol: Droplets, farbe: "text-blue-500" },
  warmwasser: { Symbol: ThermometerSun, farbe: "text-orange-500" },
  wasser: { Symbol: Droplets, farbe: "text-blue-600" },
  strom: { Symbol: Zap, farbe: "text-yellow-600" },
  gas: { Symbol: Flame, farbe: "text-red-500" },
};

export const ZaehlerSymbol = ({ typ, className = "h-3.5 w-3.5" }: { typ: string; className?: string }) => {
  const eintrag = SYMBOLE[typ.split("_")[0]];
  if (!eintrag) return null;
  return <eintrag.Symbol className={`${className} ${eintrag.farbe}`} aria-hidden />;
};

export const datumText = (iso: string): string => iso.slice(0, 10).split("-").reverse().join(".");

/** „eingebaut seit 18.04.2026“, „ausgebaut am …“ — ein unbekannter Tag wird gesagt, nicht geschätzt */
export const zaehlerZeitraumText = (z: Pick<Zaehler, "status" | "eingebaut_am" | "ausgebaut_am">): string => {
  if (z.status === "eingebaut") return z.eingebaut_am ? `eingebaut seit ${datumText(z.eingebaut_am)}` : "eingebaut";
  return `${z.eingebaut_am ? `eingebaut ab ${datumText(z.eingebaut_am)}, ` : ""}${z.ausgebaut_am ? `ausgebaut am ${datumText(z.ausgebaut_am)}` : "ausgebaut, Tag nicht bekannt"}`;
};
