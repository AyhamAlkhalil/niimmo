// Kostenarten, Schlüssel und Namenszuordnung liegen seit dem 04.12.2026 in
// supabase/functions/_shared/nebenkostenKategorien.ts (der MCP-Server für Claude nutzt sie mit). Hier kommen nur die
// Symbole der Oberfläche dazu; die Daten und Regeln werden nicht nachgebaut.
import {
  Building2,
  Droplets,
  Flame,
  Zap,
  Trash2,
  TreePine,
  Shield,
  User,
  Tv,
  WashingMachine,
  MoreHorizontal,
  Wrench,
  Home,
  Euro,
} from "lucide-react";
import * as kern from "../../../../supabase/functions/_shared/nebenkostenKategorien.ts";

export {
  normalisiereKategorieName,
  BERECHENBARE_SCHLUESSEL,
  istBerechenbarerSchluessel,
} from "../../../../supabase/functions/_shared/nebenkostenKategorien.ts";

type KategorieDaten = kern.NebenkostenKategorie;

export interface NebenkostenKategorie extends KategorieDaten {
  icon: typeof Building2;
}

const SYMBOLE: Record<string, typeof Building2> = {
  grundsteuer: Building2,
  wasserversorgung: Droplets,
  entwaesserung: Droplets,
  heizkosten: Flame,
  warmwasserkosten: Flame,
  verbundene_anlagen: Flame,
  aufzug: Building2,
  strassenreinigung_muell: Trash2,
  gebaeudereinigung: Home,
  gartenpflege: TreePine,
  beleuchtung: Zap,
  schornsteinreinigung: Flame,
  versicherungen: Shield,
  hauswart: User,
  antenne_kabel: Tv,
  waeschepflege: WashingMachine,
  sonstige_betriebskosten: MoreHorizontal,
  reparaturen: Wrench,
  wartungen: Wrench,
  bankgebuehren: Euro,
  hausverwaltung: Building2,
};

function mitSymbol(k: KategorieDaten): NebenkostenKategorie;
function mitSymbol(k: KategorieDaten | undefined): NebenkostenKategorie | undefined;
function mitSymbol(k: KategorieDaten | undefined): NebenkostenKategorie | undefined {
  return k ? { ...k, icon: SYMBOLE[k.id] ?? MoreHorizontal } : undefined;
}

// BetrKV § 2 - 17 umlagefähige Nebenkostenarten (Schlüssel: Kundenvorgabe, siehe _shared)
export const BETRKV_KATEGORIEN: NebenkostenKategorie[] = kern.BETRKV_KATEGORIEN.map((k) => mitSymbol(k));
export const NICHT_UMLAGEFAEHIGE_KATEGORIEN: NebenkostenKategorie[] = kern.NICHT_UMLAGEFAEHIGE_KATEGORIEN.map((k) => mitSymbol(k));
export const ALLE_KATEGORIEN: NebenkostenKategorie[] = [...BETRKV_KATEGORIEN, ...NICHT_UMLAGEFAEHIGE_KATEGORIEN];

export function findeKategorieNachName(name: string | null | undefined): NebenkostenKategorie | undefined {
  return mitSymbol(kern.findeKategorieNachName(name));
}

export function findeKategorieNachId(id: string): NebenkostenKategorie | undefined {
  return mitSymbol(kern.findeKategorieNachId(id));
}

export function pseudoKategorieFuerArt(
  art: Parameters<typeof kern.pseudoKategorieFuerArt>[0]
): NebenkostenKategorie | undefined {
  return mitSymbol(kern.pseudoKategorieFuerArt(art));
}

export function kategorieAusKiVorschlag(kiKategorie: string | null | undefined): NebenkostenKategorie | undefined {
  return mitSymbol(kern.kategorieAusKiVorschlag(kiKategorie));
}
