#!/usr/bin/env node
/**
 * Zählerdaten reparieren (23.12.2026) — Regeln und SQL in reparaturSql.mjs, Befunde in pruefung.sql.
 *
 *   node scripts/zaehler/reparatur.mjs                                      Probelauf: liest nur, legt den Plan unter .tmp/ ab
 *   node scripts/zaehler/reparatur.mjs --objekt "Objekt 9 Bennigsen"        nur ein Objekt (Name oder ID)
 *   node scripts/zaehler/reparatur.mjs --belege scripts/zaehler/belege-2026-12-23.json   dazu Stände und Tage aus Protokollen
 *   node scripts/zaehler/reparatur.mjs --ausfuehren --plan .tmp/<plan>.json              genau diesen Plan ausführen
 *   node scripts/zaehler/reparatur.mjs --zuruecknehmen <lauf>                            einen Lauf zurücknehmen
 *
 * Ausgeführt wird nur ein vorher gezeigter Plan, in einer Transaktion. Hat sich seit dem Probelauf etwas geändert, bricht
 * er ganz ab. Zweimal ausführen ändert beim zweiten Mal nichts. Alte und neue Zeilen stehen in sicherung.zaehler_reparatur,
 * dazu je Änderung ein Eintrag in activity_logs.
 *
 * Verbindung: die verknüpfte Supabase-CLI. Für eine lokale Kopie ZAEHLER_PSQL setzen, z. B.
 *   ZAEHLER_PSQL="psql postgresql://postgres@127.0.0.1/kopie"
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ausfuehrenSql, fuerObjekt, planFehler, planPruefsumme, planSql, UUID, zuruecknehmenSql } from "./reparaturSql.mjs";

const args = process.argv.slice(2);
const wert = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  if (!args[i + 1] || args[i + 1].startsWith("--")) ende(`Zu ${name} fehlt die Angabe.`);
  return args[i + 1];
};
function ende(meldung) {
  console.error(meldung);
  process.exit(1);
}

function sql(text) {
  const eigenes = process.env.ZAEHLER_PSQL;
  if (eigenes) {
    const [befehl, ...rest] = eigenes.split(" ");
    const r = spawnSync(befehl, [...rest, "-v", "ON_ERROR_STOP=1", "-qAt"], { input: text, encoding: "utf-8", maxBuffer: 64e6 });
    if (r.status !== 0) ende(`Nichts geändert. ${(r.stderr || String(r.error)).trim()}`);
    return JSON.parse(r.stdout.trim().split("\n").pop());
  }
  const ordner = mkdtempSync(join(tmpdir(), "zaehler-"));
  try {
    const datei = join(ordner, "lauf.sql");
    writeFileSync(datei, text, { mode: 0o600 });
    const r = spawnSync("supabase", ["db", "query", "--linked", "-o", "json", "-f", datei], { encoding: "utf-8", maxBuffer: 64e6 });
    if (r.status !== 0) ende(`Abgebrochen. Bei einem Fehler der Datenbank ist nichts geändert, bei Zeitüberschreitung oder Verbindungsabbruch bitte mit einem neuen Probelauf prüfen. ${(r.stderr || String(r.error)).trim()}`);
    const antwort = JSON.parse(r.stdout.slice(r.stdout.search(/[[{]/)));
    const zeilen = Array.isArray(antwort) ? antwort : antwort.rows;
    return zeilen[0].ergebnis;
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
}

const zeile = (p, i) => {
  const was = p.neu ? `neue Ablesung ${p.neu.stand} am ${p.neu.datum}, ${p.neu.quelle}${p.neu.ersetzt === null ? "" : ` · am Vertrag ${p.neu.ersetzt} → ${p.neu.stand}`}${p.neu.platz_leer ? ` · legt den Zähler an (Nr. ${p.neu.zaehlernummer ?? "unbekannt"})` : ""}` : `${p.spalte}: ${p.vorher ?? "–"} → ${p.nachher}`;
  return `${String(i + 1).padStart(3)}  ${(p.objekt ?? "").trim()} · ${p.ort} · ${p.zaehler_typ} · ${p.schritt}\n     ${was}   [${p.beleg ?? "Beleg passt nicht"}]`;
};

if (args.includes("--zuruecknehmen")) {
  const lauf = wert("--zuruecknehmen");
  if (!UUID.test(lauf)) ende("Die Nummer des Laufs ist ungültig.");
  console.log(`${sql(zuruecknehmenSql(lauf)).length} Änderungen zurückgenommen (Lauf ${lauf}).`);
} else if (args.includes("--ausfuehren")) {
  if (args.includes("--objekt")) ende("--objekt gehört zum Probelauf: Ausgeführt wird immer der ganze gezeigte Plan.");
  const datei = wert("--plan") ?? ende("Zum Ausführen gehört der Plan aus dem Probelauf: --plan <datei>");
  const { plan, pruefsumme } = JSON.parse(readFileSync(datei, "utf-8"));
  if (pruefsumme !== planPruefsumme(plan)) ende("Nichts geändert. Der Plan weicht vom Probelauf ab. Bitte einen neuen Probelauf machen.");
  const fehler = planFehler(plan);
  if (fehler.length > 0) ende(`Nichts geändert.\n${fehler.join("\n")}`);
  const lauf = randomUUID();
  // Vor dem Ausführen nennen: Bricht die Verbindung ab, braucht die Rücknahme diese Nummer
  console.error(`Lauf ${lauf} startet …`);
  const getan = sql(ausfuehrenSql(plan, lauf));
  console.log(getan.length === 0 ? `Nichts zu tun: Alle ${plan.length} Änderungen sind schon erledigt.` : `${getan.length} von ${plan.length} Änderungen ausgeführt, ${plan.length - getan.length} waren schon erledigt.\nLauf ${lauf}\nZurück: node scripts/zaehler/reparatur.mjs --zuruecknehmen ${lauf}`);
} else {
  const belege = args.includes("--belege") ? JSON.parse(readFileSync(wert("--belege"), "utf-8")) : {};
  const plan = fuerObjekt(sql(planSql(belege)), wert("--objekt"));
  console.log(`Probelauf, nichts geändert. ${plan.length} Änderungen geplant.\n`);
  plan.forEach((p, i) => console.log(zeile(p, i)));
  const fehler = planFehler(plan);
  if (fehler.length > 0) ende(`\nSo nicht ausführbar:\n${fehler.join("\n")}`);
  if (plan.length > 0) {
    mkdirSync(".tmp", { recursive: true });
    const datei = join(".tmp", `zaehler-reparatur-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(datei, JSON.stringify({ erstellt: new Date().toISOString(), pruefsumme: planPruefsumme(plan), plan }, null, 2), { mode: 0o600 });
    console.log(`\nPlan: ${datei}\nAusführen: node scripts/zaehler/reparatur.mjs --ausfuehren --plan ${datei}`);
  }
}
