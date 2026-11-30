#!/usr/bin/env node
/**
 * Backup der Dateien im Supabase-Bucket `dokumente` in einen lokalen Ordner (inkrementell).
 *
 *   SUPABASE_URL=https://kmtgzrnpitlslivdvlyq.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/storage-backup.mjs /pfad/zum/backup
 *
 * Statt SUPABASE_SERVICE_ROLE_KEY geht auch ein neuer Secret Key in SUPABASE_SECRET_KEY. Der Schlüssel umgeht RLS:
 * nur auf einem vertrauenswürdigen Rechner verwenden, nie ins Repo.
 *
 * Verhalten: lädt nur neue oder geänderte Dateien, löscht lokal nie etwas (im Speicher gelöschte Dateien bleiben im
 * Backup), legt eine geänderte Datei neben der alten Fassung ab (`name.bis-JJJJ-MM-TT.ext`), schreibt je Lauf ein
 * Protokoll `_protokoll/JJJJ-MM-TT.json` und endet mit Exit-Code 1, wenn eine Datei nicht geladen werden konnte.
 *
 * Abnahmeprüfung 30.11.2026: Die Datenbank-Backups von Supabase enthalten die Dateien nicht. Siehe README.md.
 */
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { alteFassungName, authHeader, entscheide, istOrdner, sichererPfad } from './storageBackupLogik.mjs';

const BUCKET = 'dokumente';
const SEITE = 1000;
const GLEICHZEITIG = 4;

const url = (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '');
const schluessel = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ziel = process.argv[2];

if (!url || !schluessel || !ziel) {
  console.error('Aufruf: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/storage-backup.mjs <zielordner>');
  process.exit(2);
}

const kopf = authHeader(schluessel);
const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());

async function liste(prefix) {
  const dateien = [];
  for (let offset = 0; ; offset += SEITE) {
    const antwort = await fetch(`${url}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: { ...kopf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: SEITE, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!antwort.ok) throw new Error(`Liste ${prefix || '/'}: HTTP ${antwort.status} ${await antwort.text()}`);
    const seite = await antwort.json();
    for (const eintrag of seite) {
      const name = prefix ? `${prefix}/${eintrag.name}` : eintrag.name;
      if (istOrdner(eintrag)) dateien.push(...(await liste(name)));
      else dateien.push({ name, groesse: eintrag.metadata?.size ?? null });
    }
    if (seite.length < SEITE) return dateien;
  }
}

async function lokaleGroesse(pfad) {
  try {
    return { groesse: (await stat(pfad)).size };
  } catch {
    return null;
  }
}

async function lade(datei) {
  const relativ = sichererPfad(datei.name);
  if (!relativ) return { name: datei.name, fehler: 'unzulässiger Pfad' };
  const lokal = join(ziel, BUCKET, relativ);
  const was = entscheide(datei, await lokaleGroesse(lokal));
  if (was === 'ueberspringen') return { name: datei.name, ergebnis: 'unverändert' };

  const pfadKodiert = relativ.split('/').map(encodeURIComponent).join('/');
  const antwort = await fetch(`${url}/storage/v1/object/${BUCKET}/${pfadKodiert}`, { headers: kopf });
  if (!antwort.ok || !antwort.body) return { name: datei.name, fehler: `HTTP ${antwort.status}` };

  await mkdir(dirname(lokal), { recursive: true });
  const temp = `${lokal}.teil`;
  await pipeline(Readable.fromWeb(antwort.body), createWriteStream(temp));
  if (was === 'neue-fassung') await rename(lokal, join(ziel, BUCKET, alteFassungName(relativ, heute)));
  await rename(temp, lokal);
  return { name: datei.name, ergebnis: was === 'laden' ? 'neu' : 'neue Fassung' };
}

const dateien = await liste('');
const ergebnisse = [];
for (let i = 0; i < dateien.length; i += GLEICHZEITIG) {
  const stapel = dateien.slice(i, i + GLEICHZEITIG);
  ergebnisse.push(
    ...(await Promise.all(stapel.map((d) => lade(d).catch((e) => ({ name: d.name, fehler: String(e?.message ?? e) }))))),
  );
}

const fehler = ergebnisse.filter((e) => e.fehler);
const zaehlung = ergebnisse.reduce((z, e) => ((z[e.ergebnis ?? 'fehler'] = (z[e.ergebnis ?? 'fehler'] ?? 0) + 1), z), {});
await mkdir(join(ziel, '_protokoll'), { recursive: true });
await writeFile(
  join(ziel, '_protokoll', `${heute}.json`),
  JSON.stringify({ zeitpunkt: new Date().toISOString(), dateien: dateien.length, zaehlung, fehler }, null, 2),
);
console.log(`Backup ${heute}: ${dateien.length} Dateien`, zaehlung);
if (fehler.length > 0) {
  console.error(`${fehler.length} Dateien nicht geladen, siehe _protokoll/${heute}.json`);
  process.exit(1);
}
