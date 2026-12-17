/**
 * Prüfmodus des Bankimports auf der Kommandozeile (17.12.2026): Bankdateien gegen einen Abzug des Bestands
 * abgleichen. Schreibt nichts in die Datenbank — dieselben Regeln wie der Import und der Dialog
 * „Bankdateien abgleichen“ (src/utils/bankabgleichBericht.ts).
 *
 *   npx vite-node scripts/bankabgleich-pruefen.ts -- --bestand abzug.json --bericht bericht.csv datei1.csv [datei2.csv …]
 *
 * abzug.json: { "zahlungen": [...], "aufteilungen": [...] } oder nur das Zahlungs-Array, z. B. aus
 *   supabase db query --linked -o json "select * from zahlungen where buchungsdatum between '2024-12-01' and '2026-12-31'"
 * Der Abzug muss den Zeitraum der Dateien ±5 Tage abdecken; sonst gilt eine Buchung zu Unrecht als fehlend
 * (das Skript prüft das und bricht ab).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { kontoauszugLesen, textAusCsvDatei } from "../src/utils/kontoauszugCsv";
import { berichtArtLabel, berichtCsv, pruefeDateien, pruefZeitraum, type BerichtBestand, type PruefDatei } from "../src/utils/bankabgleichBericht";
import type { AufteilungsBuchung } from "../supabase/functions/_shared/bankabgleich.ts";

function argumente(argv: string[]) {
  const dateien: string[] = [];
  let bestand = "";
  let bericht = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") continue;
    if (a === "--bestand") bestand = argv[++i] ?? "";
    else if (a === "--bericht") bericht = argv[++i] ?? "";
    else dateien.push(a);
  }
  return { dateien, bestand, bericht };
}

function zeilenAusJson(wert: unknown): unknown[] {
  if (Array.isArray(wert)) return wert;
  // supabase db query -o json liefert { rows: [...] } oder ähnlich
  if (wert && typeof wert === "object") {
    for (const schluessel of ["rows", "data", "result"]) {
      const v = (wert as Record<string, unknown>)[schluessel];
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

const { dateien, bestand: bestandPfad, bericht: berichtPfad } = argumente(process.argv.slice(2));
if (dateien.length === 0 || !bestandPfad) {
  console.error("Aufruf: npx vite-node scripts/bankabgleich-pruefen.ts -- --bestand abzug.json [--bericht bericht.csv] datei.csv …");
  process.exit(2);
}

const abzug = JSON.parse(readFileSync(bestandPfad, "utf-8"));
const zahlungen = zeilenAusJson(abzug.zahlungen ?? abzug) as BerichtBestand[];
const aufteilungen = abzug.aufteilungen ? (zeilenAusJson(abzug.aufteilungen) as AufteilungsBuchung[]) : null;

const pruefDateien: PruefDatei[] = dateien.map((pfad) => {
  const roh = readFileSync(pfad);
  const { zahlungen: zeilen, uebersprungeneZeilen, zeilenNummern } = kontoauszugLesen(textAusCsvDatei(roh.buffer.slice(roh.byteOffset, roh.byteOffset + roh.byteLength)));
  return { name: basename(pfad), zeilen, zeilenNummern, nichtLesbar: uebersprungeneZeilen };
});

// Deckt der Abzug den Zeitraum ab? Sonst wäre „fehlt“ wertlos.
const noetig = pruefZeitraum(pruefDateien);
if (noetig) {
  const tage = zahlungen.map((z) => String(z.buchungsdatum).slice(0, 10)).sort();
  if (tage.length === 0 || tage[0] > noetig.von || tage[tage.length - 1] < noetig.bis) {
    console.error(
      `Der Abzug (${tage[0] ?? "leer"} bis ${tage[tage.length - 1] ?? "leer"}) deckt den nötigen Zeitraum ${noetig.von} bis ${noetig.bis} nicht ab.`
    );
    process.exit(3);
  }
}
if (aufteilungen === null) console.warn("Ohne Aufteilungen im Abzug: schon aufgeteilte Buchungen erscheinen als „fehlt“.");

const bericht = pruefeDateien(pruefDateien, zahlungen, aufteilungen);

for (const d of bericht.dateien) {
  const teile = (Object.entries(d.zaehler) as Array<[Parameters<typeof berichtArtLabel>[0], number]>)
    .filter(([, n]) => n > 0)
    .map(([art, n]) => `${berichtArtLabel(art)} ${n}`);
  console.log(`${d.datei} (${d.zeitraum?.von ?? "?"} bis ${d.zeitraum?.bis ?? "?"}, ${d.zeilen_datei} Zeilen): ${teile.join(" · ")}`);
}
console.log(
  "Gesamt: " +
    (Object.entries(bericht.gesamt) as Array<[Parameters<typeof berichtArtLabel>[0], number]>)
      .map(([art, n]) => `${berichtArtLabel(art)} ${n}`)
      .join(" · ")
);

if (berichtPfad) {
  writeFileSync(berichtPfad, berichtCsv(bericht.zeilen));
  console.log(`Differenzbericht: ${berichtPfad} (${bericht.zeilen.length} Zeilen)`);
}
