/**
 * Korrespondenzanschrift der Mieter in der App (17.12.2026). Die Regeln stehen in
 * supabase/functions/_shared/korrespondenzanschrift.ts — der MCP-Server wählt mit denselben Funktionen.
 */
export {
  ANLASS_TEXT,
  ANSCHRIFT_ANLAESSE,
  KORRESPONDENZ_SPALTEN,
  KORRESPONDENZ_TABELLE,
  anschriftEinzeilig,
  anschriftZeilen,
  ermittleEmpfaengeranschrift,
  freitextZeilen,
  geltendeAnschrift,
  istLandCode,
  kuenftigeAnschrift,
  laenderAuswahl,
  landName,
  neueAnschriftBekannt,
  normalisiereAnschrift,
  plzBeispiel,
  pruefeAnschrift,
  quelleText,
  regionNoetig,
  type AnschriftAnlass,
  type AnschriftJeMieter,
  type AnschriftQuelle,
  type Empfaengeranschrift,
  type Korrespondenzanschrift,
  type Postanschrift,
} from '../../supabase/functions/_shared/korrespondenzanschrift.ts';

const zweistellig = (n: number): string => String(n).padStart(2, '0');

/** Kalendertag JJJJ-MM-TT aus den lokalen Datumsteilen — nie toISOString (UTC kippt nachts den Tag) */
export function kalendertag(d: Date = new Date()): string {
  return `${d.getFullYear()}-${zweistellig(d.getMonth() + 1)}-${zweistellig(d.getDate())}`;
}

/**
 * Vorschlag für „gilt ab“: Liegt das Vertragsende noch vor uns, gilt die neue Anschrift ab dem Tag danach (Nachsende ab
 * Auszug); sonst ab heute.
 */
export function gueltigAbVorschlag(vertragsende: string | null | undefined, heute: Date = new Date()): string {
  const tag = kalendertag(heute);
  const ende = vertragsende?.slice(0, 10);
  if (!ende || ende < tag) return tag;
  const d = new Date(`${ende}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return kalendertag(d);
}

/** TT.MM.JJJJ aus JJJJ-MM-TT */
export function tagText(iso: string | null | undefined): string {
  if (!iso) return '';
  const [j, m, t] = iso.slice(0, 10).split('-');
  return j && m && t ? `${t}.${m}.${j}` : iso;
}

/** Ein gültiger Kalendertag JJJJ-MM-TT zwischen 1990 und 2100 */
export function istKalendertag(wert: string | null | undefined): boolean {
  if (!wert || !/^\d{4}-\d{2}-\d{2}$/.test(wert)) return false;
  const d = new Date(`${wert}T12:00:00`);
  return !Number.isNaN(d.getTime()) && kalendertag(d) === wert && wert >= '1990-01-01' && wert <= '2100-12-31';
}
