// MCP-Werkzeuge zum Ablegen von Dateien im Reiter „Dokumente“ (27.11.2026, Leitfaden des Kunden vom 27.11.2026).
//
// Claude schreibt eine Datei nicht als Base64 in den Werkzeugaufruf (schon 100 KB wären rund 135.000 Zeichen), sondern
// lädt sie aus seiner Arbeitsumgebung per HTTP-PUT an eine signierte Upload-URL des Speichers hoch:
//   1. dokument_upload_vorbereiten → upload_id und upload_url (an genau einen Pfad gebunden, überschreibt nichts)
//   2. curl -X PUT -H "Content-Type: …" --data-binary @datei "<upload_url>"
//   3. dokument_upload_abschliessen → prüft Größe und Typ an den Bytes, legt die Zeile in dokumente an
// Ablageort und Datensatz wie der Hochladen-Knopf der App (hooks/useDocumentUpload.ts), damit es keinen zweiten
// Ablageort gibt. Zwischen den Schritten merkt sich mcp_dokument_uploads den Vorgang (Migration 20261127100000).
// Die signierte URL des Speichers gilt fest 2 Stunden (storage-js createSignedUploadUrl); die Frist von 15 Minuten
// setzt der Abschluss durch.
//
// Seit 30.11.2026 auch Mietvertrags-Dokumente (mit dokumentart: entwurf, unterschrieben, anlage, ergaenzend), eine
// Zuordnung zu Mieter und Einheit und neue Versionen der Mietvertragsvorlage (ziel „vorlage“). Der Abschluss rechnet
// den SHA-256 der Bytes; die Datenbank legt über vertragsdokument_ablegen() bzw. vertragsvorlage_ablegen() ab — dieselben
// Funktionen wie die App — und gibt bei gleicher Datei das vorhandene Dokument zurück, statt ein zweites anzulegen.
// Jeder Weg braucht zusätzlich zur Rolle das passende Recht für Claude (ki_rechte, _shared/kiRechte.ts).

import { type KiRecht, noetigesKiRecht } from '../../_shared/kiRechte.ts';
import {
  DOKUMENTART_TEXT,
  DOKUMENTARTEN,
  type Dokumentart,
  istDokumentart,
  kurzHash,
  sha256Hex,
  vertragsdokumentPfad,
  vertragsTitel,
  VORLAGE_TYPEN,
  vorlagePfad,
  zufallsteil,
} from '../../_shared/vertragsdokumente.ts';
import { ID, objekt, TEXT } from '../eingabe.ts';
import { DOKUMENT_KATEGORIEN, LINK_SEKUNDEN, OHNE_LINK } from './verwaltung.ts';
import { ladeKennung, VORLAGE_HINWEIS } from './vertragsdokumente.ts';
import { Fachfehler, genauEine, NUR_ADMIN, pruefeKiRecht, schreibfehler, type Kontext, type Werkzeug } from '../werkzeug.ts';

/** Höchstgröße wie die Upload-Grenze des Speichers für die App */
export const MAX_BYTES = 50 * 1024 * 1024;
/** So lange nach dem Vorbereiten lässt sich abschließen */
export const FRIST_MINUTEN = 15;
/** Die signierte URL gilt 2 Stunden; erst danach kann ein offener Vorgang nicht mehr beschrieben werden */
export const AUFRAEUMEN_NACH_MINUTEN = 125;

export const DATEITYPEN = {
  'application/pdf': { endung: 'pdf', name: 'PDF' },
  'image/jpeg': { endung: 'jpg', name: 'JPG' },
  'image/png': { endung: 'png', name: 'PNG' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { endung: 'docx', name: 'DOCX (Word)' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { endung: 'xlsx', name: 'XLSX (Excel)' },
} as const;
export type Dateityp = keyof typeof DATEITYPEN;

/**
 * Bis zum 30.11.2026 ohne „Mietvertrag“: Daran hängen die Vertragsfassungen, und deren Logik steckte nur im Browser.
 * Seitdem geht jede Kategorie, Mietvertrag aber nur mit dokumentart (planeUpload).
 */
export const UPLOAD_KATEGORIEN = DOKUMENT_KATEGORIEN;

export const UPLOAD_ZIELE = ['dokument', 'vorlage'] as const;
export type UploadZiel = (typeof UPLOAD_ZIELE)[number];

// ---------- reine Fachlogik (Vitest) ----------

const ERLAUBT_TEXT = 'Erlaubt sind PDF, JPG, PNG, DOCX und XLSX.';

/** Der angegebene Typ als einer der erlaubten; „image/jpg“ und Zusätze wie „; charset=…“ sind geläufig */
export function erlaubterTyp(angabe: string): Dateityp {
  const typ = angabe.split(';')[0].trim().toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
  if (Object.prototype.hasOwnProperty.call(DATEITYPEN, typ)) return typ as Dateityp;
  throw new Fachfehler(`Der Dateityp „${angabe}“ ist nicht erlaubt. ${ERLAUBT_TEXT}`);
}

export function megabyte(bytes: number): string {
  return `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

export function pruefeGroesse(bytes: number): void {
  // Number.isInteger fängt auch NaN und Infinity ab — „NaN > MAX“ wäre false (QA 27.11.2026)
  if (!Number.isInteger(bytes) || bytes < 1) {
    throw new Fachfehler('Die Größe der Datei fehlt oder ist ungültig: bitte die Anzahl Bytes als ganze Zahl angeben.');
  }
  if (bytes > MAX_BYTES) {
    throw new Fachfehler(`Die Datei ist ${megabyte(bytes)} groß; über diesen Weg gehen höchstens ${megabyte(MAX_BYTES)}.`);
  }
}

/** Ablageort wie useDocumentUpload: <Vertrag oder Objekt>/<Zeitstempel>_<Zufall>.<Endung>, nur ASCII */
export function uploadPfad(zielId: string, jetztMs: number, zufall: string, endung: string): string {
  return `${zielId}/${jetztMs}_${zufall}.${endung}`;
}

/** Zufallsteil für Pfade — seit 30.11.2026 in _shared/vertragsdokumente.ts, die App nutzt ihn auch */
export { zufallsteil };

/** Titel im Reiter Dokumente: der angegebene, sonst der Dateiname ohne Verzeichnis */
export function titelAus(titel: string | undefined, dateiname: string): string {
  const name = dateiname.split(/[\\/]/).pop()?.trim() ?? '';
  const ergebnis = titel?.trim() || name;
  if (!ergebnis) throw new Fachfehler('Bitte einen Dateinamen oder Titel angeben.');
  return ergebnis;
}

export interface UploadPlan {
  ziel: UploadZiel;
  vertragId: string | null;
  objektId: string | null;
  kategorie: string | null;
  dokumentart: Dokumentart | null;
  mieterId: string | null;
  einheitId: string | null;
  /** Recht für Claude, das dieser Upload braucht */
  recht: KiRecht;
}

/** Leertext zählt wie „nicht angegeben“ — sonst ginge immobilie_id: '' in den Insert (QA 27.11.2026) */
const angabe = (wert: unknown): string | null => (typeof wert === 'string' && wert.trim() ? wert.trim() : null);

/**
 * Was hochgeladen wird und wohin — nur aus den Angaben, ohne Datenbank, damit jede falsche Angabe vor dem Upload und
 * mit Hinweis auf die richtige auffällt. Die Zuordnung (Mieter am Vertrag, Einheit im Objekt) prüft danach die
 * Datenbank (dokument_zuordnung_pruefen), dieselbe Regel wie beim Eintragen.
 */
export function planeUpload(e: Record<string, unknown>, typ: Dateityp): UploadPlan {
  const ziel: UploadZiel = e.ziel === 'vorlage' ? 'vorlage' : 'dokument';
  const vertragId = angabe(e.mietvertrag_id);
  const objektId = angabe(e.objekt_id);
  const mieterId = angabe(e.mieter_id);
  const einheitId = angabe(e.einheit_id);
  const kategorieAngabe = angabe(e.kategorie);
  const artAngabe = angabe(e.dokumentart);

  if (ziel === 'vorlage') {
    if (vertragId || objektId || mieterId || einheitId || kategorieAngabe || artAngabe) {
      throw new Fachfehler(
        'Eine Mietvertragsvorlage hängt an keinem Vertrag, Objekt oder Mieter. Für ziel „vorlage“ nur dateiname, titel, ' +
          'mime_type, groesse_bytes und optional beschreibung und als_aktiv angeben.',
      );
    }
    if (!Object.prototype.hasOwnProperty.call(VORLAGE_TYPEN, typ)) {
      throw new Fachfehler(`Eine Mietvertragsvorlage ist ein DOCX- oder PDF-Dokument; ${DATEITYPEN[typ].name} geht dafür nicht.`);
    }
    return { ziel, vertragId: null, objektId: null, kategorie: null, dokumentart: null, mieterId: null, einheitId: null, recht: 'vorlagen_pflegen' };
  }
  if (angabe(e.beschreibung) || e.als_aktiv === true) {
    throw new Fachfehler('beschreibung und als_aktiv gibt es nur für ziel „vorlage“ (Mietvertragsvorlage).');
  }

  if (!vertragId === !objektId) throw new Fachfehler('Genau eines von mietvertrag_id oder objekt_id angeben.');
  if (artAngabe && !istDokumentart(artAngabe)) {
    throw new Fachfehler(`Die dokumentart „${artAngabe}“ gibt es nicht. Erlaubt sind: ${DOKUMENTARTEN.join(', ')}.`);
  }
  const dokumentart = artAngabe as Dokumentart | null;
  const kategorie = kategorieAngabe ?? (dokumentart ? 'Mietvertrag' : null);
  if (!kategorie) {
    throw new Fachfehler(
      'Bitte eine kategorie angeben (z. B. Kündigung, Schriftverkehr, Rechnung) — für Mietvertrags-Dokumente stattdessen ' +
        'die dokumentart (entwurf, unterschrieben, anlage oder ergaenzend).',
    );
  }
  if (!(DOKUMENT_KATEGORIEN as readonly string[]).includes(kategorie)) {
    throw new Fachfehler(`Die Kategorie „${kategorie}“ gibt es nicht. Erlaubt sind: ${UPLOAD_KATEGORIEN.join(', ')}.`);
  }
  if (kategorie === 'Mietvertrag' && !dokumentart) {
    throw new Fachfehler(
      'In der Kategorie Mietvertrag bitte die dokumentart angeben: entwurf (Vertragsentwurf), unterschrieben ' +
        '(unterschriebene Fassung), anlage (Anlage zum Vertrag) oder ergaenzend (ergänzendes Dokument, z. B. Nachtrag).',
    );
  }
  if (dokumentart && kategorie !== 'Mietvertrag') {
    throw new Fachfehler('Eine dokumentart gibt es nur in der Kategorie Mietvertrag. Bitte kategorie weglassen oder „Mietvertrag“ angeben.');
  }
  if (dokumentart && dokumentart !== 'entwurf' && objektId) {
    throw new Fachfehler(
      'Eine unterschriebene Fassung, Anlage oder Ergänzung gehört an einen Mietvertrag: bitte mietvertrag_id statt ' +
        'objekt_id angeben. An einem Objekt geht nur ein Entwurf (mit einheit_id) für eine Vermietung, zu der es noch ' +
        'keinen Vertrag gibt.',
    );
  }
  if (dokumentart === 'entwurf' && objektId && !einheitId) {
    throw new Fachfehler(
      'Ein Vertragsentwurf an einem Objekt braucht einheit_id (die Einheit, die vermietet werden soll). Gibt es schon ' +
        'einen Vertrag, stattdessen mietvertrag_id angeben.',
    );
  }
  return { ziel, vertragId, objektId, kategorie, dokumentart, mieterId, einheitId, recht: noetigesKiRecht({ dokumentart }) };
}

function beginntMit(b: Uint8Array, kennung: readonly number[], ab = 0): boolean {
  if (b.length < ab + kennung.length) return false;
  return kennung.every((wert, i) => b[ab + i] === wert);
}

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG = [0xff, 0xd8, 0xff];
const ZIP = [0x50, 0x4b, 0x03, 0x04];

/**
 * Namen der Einträge eines ZIP-Archivs aus dem zentralen Verzeichnis am Dateiende. DOCX und XLSX sind beides ZIP;
 * unterscheiden lassen sie sich nur am Inhalt (word/… bzw. xl/…). null, wenn das Verzeichnis nicht lesbar ist.
 */
export function zipEintraege(b: Uint8Array): string[] | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // Der Abschlusssatz (22 Byte plus Kommentar bis 64 KB) steht am Ende
  const untergrenze = Math.max(0, b.length - 22 - 0xffff);
  for (let i = b.length - 22; i >= untergrenze; i--) {
    if (dv.getUint32(i, true) !== 0x06054b50) continue;
    const anzahl = dv.getUint16(i + 10, true);
    let p = dv.getUint32(i + 16, true);
    const namen: string[] = [];
    const text = new TextDecoder();
    for (let n = 0; n < anzahl; n++) {
      if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) return null;
      const nameLaenge = dv.getUint16(p + 28, true);
      const ende = p + 46 + nameLaenge;
      if (ende > b.length) return null;
      namen.push(text.decode(b.subarray(p + 46, ende)));
      p = ende + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    return namen;
  }
  return null;
}

/** Makros (.docm/.xlsm unter falscher Endung) stecken in vbaProject.bin */
const MAKRO = /(^|\/)vbaProject\.bin$/i;

export function mitMakros(b: Uint8Array): boolean {
  return beginntMit(b, ZIP) && (zipEintraege(b) ?? []).some((n) => MAKRO.test(n));
}

/** Dateityp an den ersten Bytes (bei DOCX/XLSX am Inhaltsverzeichnis), nicht an der Endung */
export function erkenneDateityp(b: Uint8Array): Dateityp | null {
  // ZIP zuerst: ein DOCX mit „%PDF-“ in einem ungepackten ersten Eintrag gälte sonst als PDF (Review 27.11.2026)
  if (beginntMit(b, ZIP)) {
    const namen = zipEintraege(b);
    if (!namen || !namen.includes('[Content_Types].xml') || namen.some((n) => MAKRO.test(n))) return null;
    if (namen.some((n) => n.startsWith('word/'))) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (namen.some((n) => n.startsWith('xl/'))) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return null;
  }
  if (beginntMit(b, JPG)) return 'image/jpeg';
  if (beginntMit(b, PNG)) return 'image/png';
  // Leser nehmen „%PDF-“ innerhalb der ersten 1024 Byte an (PDF-Referenz, Anhang H): ganz darin, also ab Byte 1019
  for (let i = 0; i + PDF.length <= Math.min(1024, b.length); i++) {
    if (beginntMit(b, PDF, i)) return 'application/pdf';
  }
  return null;
}

/** Was an der hochgeladenen Datei nicht zur Angabe aus Schritt 1 passt, oder null */
export function abweichung(b: Uint8Array, erwartet: { groesse_bytes: number; mime_type: string }): string | null {
  if (b.length !== Number(erwartet.groesse_bytes)) {
    return `Die hochgeladene Datei hat ${b.length} Bytes, angegeben waren ${erwartet.groesse_bytes}.`;
  }
  if (mitMakros(b)) return 'Die Datei enthält Makros (vbaProject.bin); solche Dateien nimmt der Upload nicht an.';
  const typ = erkenneDateityp(b);
  const soll = DATEITYPEN[erwartet.mime_type as Dateityp]?.name ?? erwartet.mime_type;
  if (!typ) return `Der Inhalt ist kein ${soll} (keine der erlaubten Dateiarten erkannt). ${ERLAUBT_TEXT}`;
  if (typ !== erwartet.mime_type) return `Der Inhalt ist ${DATEITYPEN[typ].name}, angegeben war ${soll}.`;
  return null;
}

export function uhrzeitBerlin(iso: string): string {
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

// ---------- Speicher ----------

const BUCKET = 'dokumente';

interface UploadZeile {
  id: string;
  pfad: string;
  titel: string;
  kategorie: string | null;
  mime_type: string;
  groesse_bytes: number;
  gueltig_bis: string;
  dokument_id: string | null;
  abgeschlossen_am: string | null;
  // Seit 30.11.2026; ältere Vorgänge tragen die Vorgabewerte
  ziel?: UploadZiel | null;
  dokumentart?: Dokumentart | null;
  mietvertrag_id?: string | null;
  immobilie_id?: string | null;
  mieter_id?: string | null;
  einheit_id?: string | null;
  vorlage_id?: string | null;
  sha256?: string | null;
  bereits_vorhanden?: boolean | null;
}

const UPLOAD_SPALTEN = 'id, pfad, titel, kategorie, mime_type, groesse_bytes, gueltig_bis, dokument_id, abgeschlossen_am, ziel, ' +
  'dokumentart, mietvertrag_id, immobilie_id, mieter_id, einheit_id, vorlage_id, sha256, bereits_vorhanden';

/** Antwort von mcp_dokument_upload_abschliessen (Migration 20261130170000) */
export interface AbschlussAntwort {
  dokument_id?: string | null;
  vorlage_id?: string | null;
  neu?: boolean;
  bereits_vorhanden?: boolean;
  bereits_abgeschlossen?: boolean;
  pfad?: string | null;
  titel?: string | null;
  version?: number | null;
  aktiv?: boolean | null;
  merker_aufgehoben?: boolean | null;
  mieter_id?: string | null;
  einheit_id?: string | null;
}

/**
 * Datei verwerfen; ein Fehler dabei wird nur protokolliert. Ein offener Vorgang fällt nach Ablauf in den
 * Aufräumlauf, die Kopie einer Dublette über die Markierung kopie_verwerfen (raeumeAuf). true, wenn sie weg ist.
 */
async function verwerfe(ctx: Kontext, pfad: string): Promise<boolean> {
  try {
    const { error } = await ctx.db.storage.from(BUCKET).remove([pfad]);
    if (!error) return true;
    console.error('[mcp] Upload nicht verworfen:', error.message);
  } catch (e) {
    console.error('[mcp] Upload nicht verworfen:', e instanceof Error ? e.message : String(e));
  }
  return false;
}

/** Größe und gespeicherter Typ der hochgeladenen Datei aus den Metadaten des Speichers, ohne sie zu laden */
async function gespeicherteDatei(ctx: Kontext, pfad: string): Promise<{ groesse: number; typ: string } | null> {
  const trenner = pfad.lastIndexOf('/');
  const name = pfad.slice(trenner + 1);
  const { data, error } = await ctx.db.storage.from(BUCKET).list(pfad.slice(0, trenner), { limit: 10, search: name });
  if (error) {
    console.error('[mcp] Speicher nicht abfragbar:', error.message);
    throw new Fachfehler('Der Speicher ließ sich gerade nicht abfragen. Bitte dokument_upload_abschliessen gleich noch einmal aufrufen.');
  }
  const objekt = ((data ?? []) as { name: string; metadata?: Record<string, unknown> | null }[]).find((o) => o.name === name);
  if (!objekt) return null;
  return {
    groesse: Number(objekt.metadata?.size ?? objekt.metadata?.contentLength),
    typ: String(objekt.metadata?.mimetype ?? '').split(';')[0].trim().toLowerCase(),
  };
}

/**
 * Offene Vorgänge, deren signierte URL abgelaufen ist, samt Datei entfernen. Läuft bei jedem Vorbereiten mit, statt
 * als eigener Job: Dateien im Speicher lassen sich nur über die Storage-Schnittstelle löschen, nicht per SQL. Eine
 * liegengebliebene Datei ist bis dahin unsichtbar, weil ihr die Zeile in dokumente fehlt. Danach die Kopien von
 * Dubletten, die der Abschluss nicht entfernen konnte. Scheitert nie den Upload.
 */
export async function raeumeAuf(ctx: Kontext, jetztMs = Date.now()): Promise<void> {
  await raeumeOffeneAuf(ctx, jetztMs);
  await raeumeKopienAuf(ctx);
}

async function raeumeOffeneAuf(ctx: Kontext, jetztMs: number): Promise<void> {
  try {
    const grenze = new Date(jetztMs - AUFRAEUMEN_NACH_MINUTEN * 60_000).toISOString();
    const { data, error } = await ctx.db.from('mcp_dokument_uploads').select('id, pfad')
      .is('abgeschlossen_am', null).lt('created_at', grenze).order('created_at').limit(50);
    if (error || !data?.length) return;
    const zeilen = data as { id: string; pfad: string }[];
    const { error: speicherFehler } = await ctx.db.storage.from(BUCKET).remove(zeilen.map((z) => z.pfad));
    if (speicherFehler) {
      console.error('[mcp] Aufräumen im Speicher fehlgeschlagen:', speicherFehler.message);
      return;
    }
    const { error: loeschFehler } = await ctx.db.from('mcp_dokument_uploads').delete()
      .in('id', zeilen.map((z) => z.id)).is('abgeschlossen_am', null);
    if (loeschFehler) console.error('[mcp] Offene Uploads nicht gelöscht:', loeschFehler.message);
  } catch (e) {
    console.error('[mcp] Aufräumen fehlgeschlagen:', e instanceof Error ? e.message : String(e));
  }
}

/**
 * Kopien von Dubletten, die der Abschluss nicht entfernen konnte (kopie_verwerfen, seit 30.11.2026). Kein Dokument
 * verweist auf sie — die Datenbank hat auf das vorhandene gezeigt. Der Vorgang bleibt als Herkunft stehen, nur die
 * Markierung fällt weg. Scheitert nie den Upload.
 */
async function raeumeKopienAuf(ctx: Kontext): Promise<void> {
  try {
    const { data, error } = await ctx.db.from('mcp_dokument_uploads').select('id, pfad')
      .eq('kopie_verwerfen', true).order('created_at').limit(50);
    if (error || !data?.length) return;
    const zeilen = data as { id: string; pfad: string }[];
    const { error: speicherFehler } = await ctx.db.storage.from(BUCKET).remove(zeilen.map((z) => z.pfad));
    if (speicherFehler) {
      console.error('[mcp] Kopien im Speicher nicht entfernt:', speicherFehler.message);
      return;
    }
    const { error: markFehler } = await ctx.db.from('mcp_dokument_uploads').update({ kopie_verwerfen: false })
      .in('id', zeilen.map((z) => z.id));
    if (markFehler) console.error('[mcp] Markierung der Kopien nicht zurückgesetzt:', markFehler.message);
  } catch (e) {
    console.error('[mcp] Kopien nicht aufgeräumt:', e instanceof Error ? e.message : String(e));
  }
}

async function signierterLink(ctx: Kontext, pfad: string): Promise<string | null> {
  const { data, error } = await ctx.db.storage.from(BUCKET).createSignedUrl(pfad, LINK_SEKUNDEN);
  if (error || !data?.signedUrl) {
    console.error('[mcp] Link nicht erzeugt:', error?.message ?? 'ohne Antwort');
    return null;
  }
  return data.signedUrl as string;
}

/** Versionsnummer eines Vertragsdokuments: Platz unter den nicht gelöschten Dokumenten seiner Art am selben Anker */
async function versionAusDb(
  ctx: Kontext,
  d: { id: string; dokumentart: string; mietvertrag_id: string | null; immobilie_id: string | null; hochgeladen_am: string | null },
): Promise<number | null> {
  let q = ctx.db.from('dokumente').select('id, hochgeladen_am').eq('dokumentart', d.dokumentart).eq('geloescht', false);
  q = d.mietvertrag_id ? q.eq('mietvertrag_id', d.mietvertrag_id) : q.eq('immobilie_id', d.immobilie_id);
  const { data, error } = await q.order('hochgeladen_am').order('id').range(0, 499);
  if (error) return null;
  const index = ((data ?? []) as { id: string }[]).findIndex((x) => x.id === d.id);
  return index < 0 ? null : index + 1;
}

const VORHANDEN_TEXT =
  'Genau diese Datei (gleicher Inhalt) lag hier schon; es ist kein zweites Dokument entstanden, die eben hochgeladene ' +
  'Kopie wurde verworfen.';

async function vorlageErgebnis(ctx: Kontext, upload: UploadZeile, a: AbschlussAntwort, bereitsAbgeschlossen: boolean) {
  const vorlageId = a.vorlage_id ?? upload.vorlage_id ?? null;
  if (!vorlageId) {
    return { ok: true, ziel: 'vorlage', bereits_abgeschlossen: bereitsAbgeschlossen, vorlage_id: null, hinweis: 'Die Vorlage zu diesem Upload gibt es nicht mehr.' };
  }
  let v: { pfad: string; titel: string; version: number; aktiv: boolean } | null = a.pfad && a.version != null
    ? { pfad: a.pfad, titel: a.titel ?? upload.titel, version: a.version, aktiv: Boolean(a.aktiv) }
    : null;
  if (!v) {
    const { data } = await ctx.db.from('vertragsvorlagen').select('pfad, titel, version, aktiv').eq('id', vorlageId).maybeSingle();
    v = (data as typeof v) ?? null;
  }
  const vorhanden = Boolean(a.bereits_vorhanden ?? upload.bereits_vorhanden);
  const link = v ? await signierterLink(ctx, v.pfad) : null;
  return {
    ok: true,
    ziel: 'vorlage',
    bereits_abgeschlossen: bereitsAbgeschlossen,
    bereits_vorhanden: vorhanden,
    vorlage_id: vorlageId,
    titel: v?.titel ?? upload.titel,
    version: v?.version ?? null,
    aktiv: v?.aktiv ?? null,
    link,
    ...(link ? { link_gueltig_minuten: LINK_SEKUNDEN / 60 } : {}),
    hinweis: vorhanden
      ? `Genau diese Datei ist schon als Version ${v?.version ?? '?'} hinterlegt; es ist keine neue Version entstanden. ${VORLAGE_HINWEIS}`
      : VORLAGE_HINWEIS,
  };
}

interface DokumentStand {
  pfad: string;
  titel: string | null;
  dokumentart: string | null;
  mietvertrag_id: string | null;
  immobilie_id: string | null;
  mieter_id: string | null;
  einheit_id: string | null;
  sha256: string | null;
  hochgeladen_am: string | null;
}

async function ergebnisZu(ctx: Kontext, upload: UploadZeile, a: AbschlussAntwort, bereitsAbgeschlossen: boolean) {
  if ((upload.ziel ?? 'dokument') === 'vorlage') return await vorlageErgebnis(ctx, upload, a, bereitsAbgeschlossen);
  const dokumentId = a.dokument_id ?? null;
  if (!dokumentId) {
    return { ok: true, bereits_abgeschlossen: true, dokument_id: null, hinweis: 'Das Dokument zu diesem Upload wurde inzwischen gelöscht.' };
  }
  const vorhanden = Boolean(a.bereits_vorhanden);
  // Beim zweiten Aufruf oder bei einer Dublette liegt das Dokument woanders als dieser Upload — dann aus der Datenbank
  let stand: DokumentStand | null = null;
  if (bereitsAbgeschlossen || vorhanden || !a.pfad) {
    const { data } = await ctx.db.from('dokumente')
      .select('pfad, titel, dokumentart, mietvertrag_id, immobilie_id, mieter_id, einheit_id, sha256, hochgeladen_am')
      .eq('id', dokumentId).maybeSingle();
    stand = (data as DokumentStand | null) ?? null;
  }
  const pfad = stand?.pfad ?? a.pfad ?? upload.pfad;
  let link: string | null = null;
  let hinweis: string | undefined;
  if ((OHNE_LINK as readonly string[]).includes(upload.kategorie ?? '')) {
    hinweis = 'Mieterunterlagen öffnet nur die App, deshalb kein Link.';
  } else {
    link = await signierterLink(ctx, pfad);
  }
  if (vorhanden) hinweis = hinweis ? `${VORHANDEN_TEXT} ${hinweis}` : VORHANDEN_TEXT;

  const art = (stand?.dokumentart ?? upload.dokumentart ?? null) as Dokumentart | null;
  const vertragsangaben = art
    ? {
      dokumentart: art,
      dokumentart_text: DOKUMENTART_TEXT[art],
      version: !bereitsAbgeschlossen && !vorhanden && a.version != null
        ? a.version
        : stand
          ? await versionAusDb(ctx, { id: dokumentId, dokumentart: art, mietvertrag_id: stand.mietvertrag_id, immobilie_id: stand.immobilie_id, hochgeladen_am: stand.hochgeladen_am })
          : null,
      zuordnung: {
        mietvertrag_id: stand?.mietvertrag_id ?? upload.mietvertrag_id ?? null,
        objekt_id: stand?.immobilie_id ?? upload.immobilie_id ?? null,
        mieter_id: stand?.mieter_id ?? a.mieter_id ?? upload.mieter_id ?? null,
        einheit_id: stand?.einheit_id ?? a.einheit_id ?? upload.einheit_id ?? null,
      },
      ...(art === 'unterschrieben' && !bereitsAbgeschlossen
        ? {
          merker_aufgehoben: Boolean(a.merker_aufgehoben),
          unterschrift: a.merker_aufgehoben
            ? 'Der Vertrag stand auf „Unterschrift ausstehend“ und gilt jetzt als unterschrieben.'
            : 'Der Vertrag galt schon als unterschrieben; diese Fassung ist als weitere unterschriebene Fassung hinterlegt.',
        }
        : {}),
    }
    : {};
  return {
    ok: true,
    bereits_abgeschlossen: bereitsAbgeschlossen,
    bereits_vorhanden: vorhanden,
    dokument_id: dokumentId,
    titel: stand?.titel ?? a.titel ?? upload.titel,
    kategorie: upload.kategorie,
    ...vertragsangaben,
    sha256: kurzHash(stand?.sha256 ?? upload.sha256 ?? null),
    link,
    ...(link ? { link_gueltig_minuten: LINK_SEKUNDEN / 60 } : {}),
    ...(hinweis ? { hinweis } : {}),
  };
}

// ---------- Werkzeuge ----------

const dokumentUploadVorbereiten: Werkzeug = {
  name: 'dokument_upload_vorbereiten',
  titel: 'Dokument hochladen (Schritt 1: vorbereiten)',
  beschreibung:
    'Erster Schritt, um eine Datei abzulegen: an einem Mietvertrag oder Objekt (Reiter „Dokumente“) oder als neue Version ' +
    'der Mietvertragsvorlage (ziel „vorlage“). Liefert eine einmalige Upload-URL; die Datei danach innerhalb von ' +
    `${FRIST_MINUTEN} Minuten per HTTP-PUT mit den angegebenen Headern hochladen (der fertige curl-Befehl steht in der ` +
    'Antwort) und dann dokument_upload_abschliessen aufrufen. ' +
    `${ERLAUBT_TEXT.replace('.', '')}, bis 50 MB. Mietvertrags-Dokumente brauchen die dokumentart: entwurf ` +
    '(Vertragsentwurf), unterschrieben (unterschriebene Fassung — hebt „Unterschrift ausstehend“ auf), anlage oder ' +
    'ergaenzend; vorher vertragsdokumente_anzeigen aufrufen. Eine unterschriebene Fassung wird nie überschrieben, jede ' +
    'Ablage ist eine neue Version.',
  eingabe: objekt({
    mietvertrag_id: ID('Vertrag, an dem die Datei abgelegt wird — genau eines von mietvertrag_id oder objekt_id (nicht bei ziel „vorlage“)'),
    objekt_id: ID('Objekt, an dem die Datei abgelegt wird'),
    dateiname: { ...TEXT('Dateiname, z. B. „20261127 Kündigungsbestätigung.pdf“', 255), minLength: 1 },
    titel: TEXT('Titel im Reiter Dokumente; ohne Angabe der Dateiname. Bei Mietvertrags-Dokumenten der Zusatz hinter „Mietvertrag (…)“, z. B. „Hausordnung“', 200),
    kategorie: {
      type: 'string',
      enum: UPLOAD_KATEGORIEN,
      description: 'Kategorie. Mit dokumentart entfällt sie (dann immer Mietvertrag); Mietvertrag ohne dokumentart geht nicht.',
    },
    dokumentart: {
      type: 'string',
      enum: DOKUMENTARTEN,
      description: 'Nur für Mietvertrags-Dokumente: entwurf, unterschrieben, anlage oder ergaenzend',
    },
    mieter_id: ID('Optional: Mieter, dem das Dokument zugeordnet wird — am Vertrag nur eine Vertragspartei (aus vertragsdokumente_anzeigen)'),
    einheit_id: ID('Optional: Einheit des Vertrags bzw. des Objekts; Pflicht für einen Entwurf an einem Objekt (Vermietung ohne Vertrag)'),
    ziel: { type: 'string', enum: UPLOAD_ZIELE, description: '„dokument“ (Standard) oder „vorlage“ für eine neue Version der Mietvertragsvorlage (DOCX/PDF)' },
    beschreibung: TEXT('Nur bei ziel „vorlage“: was sich gegenüber der letzten Version geändert hat', 1000),
    als_aktiv: { type: 'boolean', description: 'Nur bei ziel „vorlage“: diese Version gleich als aktive Vorlage setzen' },
    mime_type: TEXT(
      'Dateityp: application/pdf, image/jpeg, image/png, application/vnd.openxmlformats-officedocument.wordprocessingml.document ' +
        '(DOCX) oder application/vnd.openxmlformats-officedocument.spreadsheetml.sheet (XLSX)',
      120,
    ),
    groesse_bytes: { type: 'integer', minimum: 1, description: `Größe der Datei in Bytes (z. B. stat -c %s), höchstens ${MAX_BYTES}` },
  }, ['dateiname', 'mime_type', 'groesse_bytes']),
  rollen: NUR_ADMIN,
  schreibt: true,
  async ausfuehren(e, ctx) {
    const typ = erlaubterTyp((e.mime_type as string | undefined) ?? '');
    pruefeGroesse(e.groesse_bytes as number);
    const plan = planeUpload(e, typ);
    // JS-trim entfernt mehr als btrim in der Prüfregel; was hier nicht leer ist, ist es dort auch nicht
    const dateiname = ((e.dateiname as string | undefined) ?? '').trim();
    if (!dateiname) throw new Fachfehler('Bitte einen Dateinamen angeben.');
    const titelAngabe = angabe(e.titel);
    const endung = DATEITYPEN[typ].endung;

    await pruefeKiRecht(ctx, plan.recht);

    const jetzt = new Date();
    let pfad: string;
    let titel: string;
    let hinweis: string | null = null;
    if (plan.ziel === 'vorlage') {
      pfad = vorlagePfad(jetzt, zufallsteil(), endung);
      titel = titelAus(e.titel as string | undefined, dateiname);
    } else {
      // Ziel lesen (RLS): ein Vertrag oder Objekt, das das Konto nicht sieht, bekommt keine URL
      const ziel = genauEine<{ id: string; unterschrift_ausstehend?: boolean | null }>(
        plan.vertragId
          ? await ctx.db.from('mietvertrag').select('id, unterschrift_ausstehend').eq('id', plan.vertragId).maybeSingle()
          : await ctx.db.from('immobilien').select('id').eq('id', plan.objektId).maybeSingle(),
        plan.vertragId ? 'Mietvertrag' : 'Objekt',
      );
      if (plan.dokumentart) {
        // Ein Entwurf am Vertrag ohne Zufallsteil: So erkennt ihn auch die App vor dem 30.11.2026 als erstellte Fassung
        pfad = vertragsdokumentPfad({
          art: plan.dokumentart,
          vertragId: plan.vertragId,
          objektId: plan.objektId,
          einheitId: plan.einheitId,
          endung,
          jetzt,
          zufall: plan.dokumentart === 'entwurf' && plan.vertragId ? undefined : zufallsteil(),
        });
        const kennung = await ladeKennung(ctx, { vertragId: plan.vertragId, einheitId: plan.einheitId, objektId: plan.objektId });
        titel = vertragsTitel(kennung, { art: plan.dokumentart, zeitpunkt: jetzt, bezeichnung: titelAngabe });
        if (plan.dokumentart === 'unterschrieben') {
          hinweis = ziel.unterschrift_ausstehend
            ? 'Der Vertrag steht auf „Unterschrift ausstehend“; nach dem Abschluss gilt er als unterschrieben.'
            : 'Der Vertrag gilt schon als unterschrieben; diese Datei kommt als weitere unterschriebene Fassung hinzu (nichts wird überschrieben).';
        }
      } else {
        pfad = uploadPfad(ziel.id, Date.now(), zufallsteil(), endung);
        titel = titelAus(e.titel as string | undefined, dateiname);
      }
      // Zuordnung vor dem Upload mit derselben Regel wie beim Eintragen (Mieter am Vertrag, Einheit im Objekt, Ablageort)
      if (plan.dokumentart || plan.mieterId || plan.einheitId) {
        const { error: zuordnungFehler } = await ctx.db.rpc('dokument_zuordnung_pruefen', {
          p_kategorie: plan.kategorie,
          p_dokumentart: plan.dokumentart,
          p_mietvertrag_id: plan.vertragId,
          p_immobilie_id: plan.objektId,
          p_einheit_id: plan.einheitId,
          p_mieter_id: plan.mieterId,
          p_pfad: plan.dokumentart ? pfad : null,
        });
        if (zuordnungFehler) throw schreibfehler(zuordnungFehler, 'Zuordnung prüfen');
      }
    }

    await raeumeAuf(ctx);

    // Ohne upsert: ein zweiter PUT auf denselben Pfad scheitert, bestehende Dateien lassen sich so nicht überschreiben.
    // Der Speicher prüft beim Signieren die Upload-Regel des Buckets (nur Admin) mit dem Token des Nutzers.
    const { data: signiert, error: signierFehler } = await ctx.db.storage.from(BUCKET).createSignedUploadUrl(pfad);
    if (signierFehler || !signiert?.signedUrl) {
      console.error('[mcp] Upload-URL nicht erzeugt:', signierFehler?.message ?? 'ohne Antwort');
      throw new Fachfehler(
        /row-level security|unauthorized|403/i.test(signierFehler?.message ?? '')
          ? 'Dieses Konto darf keine Dokumente ablegen.'
          : /exists|duplicate|409/i.test(signierFehler?.message ?? '')
            ? 'Unter diesem Namen liegt schon eine Datei (zwei Uploads in derselben Sekunde). Bitte dokument_upload_vorbereiten gleich noch einmal aufrufen.'
            : 'Die Upload-URL ließ sich nicht erzeugen. Bitte später erneut versuchen.',
      );
    }

    const gueltigBis = new Date(Date.now() + FRIST_MINUTEN * 60_000).toISOString();
    const { data: vorgang, error } = await ctx.db.from('mcp_dokument_uploads').insert({
      pfad,
      mietvertrag_id: plan.vertragId,
      immobilie_id: plan.objektId,
      dateiname,
      titel,
      kategorie: plan.kategorie,
      mime_type: typ,
      groesse_bytes: e.groesse_bytes,
      gueltig_bis: gueltigBis,
      // Die neuen Spalten nur, wenn sie etwas tragen (Vorgabewerte der Tabelle sonst)
      ...(plan.ziel === 'vorlage'
        ? { ziel: 'vorlage', beschreibung: angabe(e.beschreibung), als_aktiv: e.als_aktiv === true }
        : {}),
      ...(plan.dokumentart ? { dokumentart: plan.dokumentart } : {}),
      ...(plan.mieterId ? { mieter_id: plan.mieterId } : {}),
      ...(plan.einheitId ? { einheit_id: plan.einheitId } : {}),
    }).select('id').single();
    if (error?.code === '23505') {
      throw new Fachfehler('Für dieses Ziel wurde in derselben Sekunde schon ein Upload vorbereitet. Bitte dokument_upload_vorbereiten gleich noch einmal aufrufen.');
    }
    if (error || !vorgang) throw schreibfehler(error ?? { message: 'ohne Antwort' }, 'Upload vormerken');

    const url = signiert.signedUrl as string;
    return {
      upload_id: vorgang.id,
      upload_url: url,
      methode: 'PUT',
      header: { 'Content-Type': typ },
      gueltig_bis: gueltigBis,
      gueltig_bis_uhrzeit: `${uhrzeitBerlin(gueltigBis)} Uhr`,
      befehl: `curl -sS --fail-with-body -X PUT -H "Content-Type: ${typ}" --data-binary @"<Pfad zur Datei>" "${url}"`,
      naechster_schritt: 'Nach erfolgreichem PUT dokument_upload_abschliessen mit dieser upload_id aufrufen. Erst dann erscheint das Dokument in der App.',
      falls_blockiert:
        `Lehnt die Arbeitsumgebung den PUT ab (Proxy, Netzwerk, 403 vor dem Speicher), muss ein Admin in claude.ai unter ` +
        `Einstellungen → Fähigkeiten den Host ${new URL(url).host} für den Netzwerkzugriff freigeben.`,
      ...(plan.ziel === 'vorlage' ? { ziel: 'vorlage', titel } : {}),
      ...(plan.dokumentart ? { dokumentart: plan.dokumentart, dokumentart_text: DOKUMENTART_TEXT[plan.dokumentart], titel } : {}),
      ...(hinweis ? { hinweis } : {}),
    };
  },
};

const dokumentUploadAbschliessen: Werkzeug = {
  name: 'dokument_upload_abschliessen',
  titel: 'Dokument hochladen (Schritt 2: abschließen)',
  beschreibung:
    'Zweiter Schritt nach dem PUT-Upload: prüft die Datei (Größe, Typ an den ersten Bytes), rechnet den Inhalts-Hash ' +
    '(SHA-256) und legt das Dokument bzw. die Vorlagen-Version an. Erst danach ist es im Dashboard sichtbar. Liegt genau ' +
    'diese Datei schon am selben Ort mit derselben Art, entsteht kein zweites Dokument (bereits_vorhanden). Gefahrlos ' +
    'wiederholbar: Ein zweiter Aufruf mit derselben upload_id legt nichts Neues an.',
  eingabe: objekt({ upload_id: ID('upload_id aus dokument_upload_vorbereiten') }, ['upload_id']),
  rollen: NUR_ADMIN,
  schreibt: true,
  idempotent: true,
  async ausfuehren(e, ctx) {
    const upload = genauEine<UploadZeile>(
      await ctx.db.from('mcp_dokument_uploads').select(UPLOAD_SPALTEN).eq('id', e.upload_id).maybeSingle(),
      'Upload',
    );
    if (upload.abgeschlossen_am) {
      return await ergebnisZu(ctx, upload, {
        dokument_id: upload.dokument_id,
        vorlage_id: upload.vorlage_id ?? null,
        bereits_vorhanden: Boolean(upload.bereits_vorhanden),
      }, true);
    }

    // Nach Ablauf nicht löschen: Die Uhr der Datenbank (RPC) kann um Sekunden abweichen, ein gleichzeitiger Abschluss
    // dort noch gelingen — die Datei wäre dann weg, die Zeile in dokumente nicht. raeumeAuf holt sie später (Review).
    const frist = Date.parse(upload.gueltig_bis);
    if (!(frist >= Date.now())) {
      throw new Fachfehler(
        `Die Upload-URL ist ${Number.isNaN(frist) ? '' : `seit ${uhrzeitBerlin(upload.gueltig_bis)} Uhr `}abgelaufen. Bitte ` +
          'dokument_upload_vorbereiten erneut aufrufen und die Datei neu hochladen.',
      );
    }

    // Erst die Größe aus den Metadaten: geladen wird nur eine Datei mit der angegebenen Größe (höchstens 50 MB). Der
    // signierte PUT selbst ist nicht auf die Angabe begrenzt, und eine große Datei sprengte den Speicher der Function.
    const gespeichert = await gespeicherteDatei(ctx, upload.pfad);
    if (!gespeichert) {
      throw new Fachfehler(
        'Unter dieser upload_id liegt noch keine Datei. Erst die Datei per PUT an die upload_url hochladen (Antwort ' +
          'HTTP 200), dann abschließen.',
      );
    }
    if (gespeichert.groesse !== Number(upload.groesse_bytes)) {
      if (Number.isNaN(gespeichert.groesse)) {
        throw new Fachfehler('Die Größe der hochgeladenen Datei ließ sich nicht lesen. Bitte gleich noch einmal abschließen.');
      }
      await verwerfe(ctx, upload.pfad);
      throw new Fachfehler(
        `Die hochgeladene Datei hat ${gespeichert.groesse} Bytes, angegeben waren ${upload.groesse_bytes}. Die Datei ` +
          'wurde verworfen; bitte dokument_upload_vorbereiten erneut aufrufen.',
      );
    }

    const { data: datei, error: ladeFehler } = await ctx.db.storage.from(BUCKET).download(upload.pfad);
    if (ladeFehler || !datei) {
      console.error('[mcp] Upload nicht lesbar:', ladeFehler?.message ?? 'ohne Antwort');
      throw new Fachfehler('Die hochgeladene Datei ließ sich gerade nicht lesen. Bitte dokument_upload_abschliessen gleich noch einmal aufrufen.');
    }
    const bytes = new Uint8Array(await datei.arrayBuffer());
    const fehler = abweichung(bytes, upload);
    if (fehler) {
      await verwerfe(ctx, upload.pfad);
      throw new Fachfehler(`${fehler} Die Datei wurde verworfen; bitte dokument_upload_vorbereiten erneut aufrufen.`);
    }
    // Inhalts-Hash aus den geprüften Bytes, nicht aus einer Angabe: Daran erkennt die Datenbank eine Dublette
    const sha256 = await sha256Hex(bytes);

    // Ohne Header Content-Type speichert der Speicher einen falschen Typ, und die App zeigt die Datei nicht an:
    // dann mit dem erkannten Typ neu ablegen (Regel „Nur Admin darf Dokumente ersetzen“; noch hängt kein Dokument daran)
    if (gespeichert.typ !== upload.mime_type) {
      const { error: ersetzFehler } = await ctx.db.storage.from(BUCKET)
        .update(upload.pfad, bytes, { contentType: upload.mime_type, upsert: true });
      if (ersetzFehler) {
        console.error('[mcp] Dateityp nicht berichtigt:', ersetzFehler.message);
        await verwerfe(ctx, upload.pfad);
        throw new Fachfehler(
          `Die Datei wurde ohne den Header Content-Type: ${upload.mime_type} hochgeladen und ließ sich nicht berichtigen. ` +
            'Bitte dokument_upload_vorbereiten erneut aufrufen und den Header mitschicken.',
        );
      }
    }

    const { data, error } = await ctx.db.rpc('mcp_dokument_upload_abschliessen', {
      p_upload_id: upload.id,
      p_groesse_bytes: bytes.length,
      p_sha256: sha256,
    });
    if (error) throw schreibfehler(error, (upload.ziel ?? 'dokument') === 'vorlage' ? 'Vorlage ablegen' : 'Dokument anlegen');
    const antwort = data as AbschlussAntwort | null;
    if (!antwort || typeof antwort !== 'object') throw new Fachfehler('Das Dokument ließ sich nicht anlegen.');
    // Dublette: Die Datenbank verweist auf das vorhandene Dokument, die eben hochgeladene Kopie wird nicht gebraucht.
    // Die Datenbank hat den Vorgang mit kopie_verwerfen markiert; nur wenn das Entfernen gelingt, fällt die Markierung
    // weg — sonst holt raeumeAuf die Kopie beim nächsten Vorbereiten (Review 30.11.2026)
    if (antwort.bereits_vorhanden && antwort.pfad && antwort.pfad !== upload.pfad && (await verwerfe(ctx, upload.pfad))) {
      const { error: markFehler } = await ctx.db.from('mcp_dokument_uploads').update({ kopie_verwerfen: false }).eq('id', upload.id);
      if (markFehler) console.error('[mcp] Markierung der Kopie nicht zurückgesetzt:', markFehler.message);
    }
    const bereits = antwort.bereits_abgeschlossen ?? (!antwort.neu && !antwort.bereits_vorhanden);
    return await ergebnisZu(ctx, { ...upload, sha256 }, antwort, Boolean(bereits));
  },
};

export const HOCHLADE_WERKZEUGE: readonly Werkzeug[] = [dokumentUploadVorbereiten, dokumentUploadAbschliessen];
