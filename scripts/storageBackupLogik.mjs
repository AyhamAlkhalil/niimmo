/**
 * Reine Hilfsfunktionen für scripts/storage-backup.mjs (ohne Netz und Dateisystem, damit Vitest sie prüft).
 *
 * Abnahmeprüfung 30.11.2026: Die Dateien im Bucket `dokumente` (unterschriebene Verträge, Protokolle, Mahnungen,
 * live 1.694 Dateien / 2,76 GB) hatten kein Backup. Die täglichen Datenbank-Backups von Supabase enthalten nur die
 * Metadaten der Dateien, nicht die Dateien selbst.
 */

/** Neue Schlüssel (sb_secret_…) gehören nur in den apikey-Header; ein Bearer-Header mit ihnen wird als JWT abgewiesen. */
export function authHeader(schluessel) {
  const kopf = { apikey: schluessel };
  if (schluessel.startsWith('eyJ')) kopf.Authorization = `Bearer ${schluessel}`;
  return kopf;
}

/**
 * Objektname aus dem Speicher → relativer lokaler Pfad. Lehnt alles ab, was aus dem Zielordner führen könnte.
 * @returns {string|null}
 */
export function sichererPfad(objektName) {
  if (typeof objektName !== 'string' || objektName.length === 0) return null;
  if (objektName.startsWith('/') || objektName.includes('\\') || objektName.includes('\0')) return null;
  const teile = objektName.split('/');
  if (teile.some((t) => t === '' || t === '.' || t === '..')) return null;
  return teile.join('/');
}

/**
 * Was mit einer Datei geschieht. Lokale Dateien werden nie gelöscht: Eine im Speicher gelöschte Datei bleibt im
 * Backup. Hat sich eine Datei geändert, bleibt die alte Fassung unter neuem Namen liegen.
 * @param {{ groesse: number|null }} entfernt
 * @param {{ groesse: number }|null} lokal
 * @returns {'laden'|'ueberspringen'|'neue-fassung'}
 */
export function entscheide(entfernt, lokal) {
  if (!lokal) return 'laden';
  if (entfernt.groesse == null) return 'ueberspringen';
  return lokal.groesse === entfernt.groesse ? 'ueberspringen' : 'neue-fassung';
}

/** Name für die beiseitegelegte alte Fassung: bericht.pdf → bericht.bis-2026-11-30.pdf */
export function alteFassungName(pfad, datum) {
  const schnitt = pfad.lastIndexOf('/');
  const ordner = schnitt >= 0 ? pfad.slice(0, schnitt + 1) : '';
  const datei = pfad.slice(schnitt + 1);
  const punkt = datei.lastIndexOf('.');
  if (punkt <= 0) return `${ordner}${datei}.bis-${datum}`;
  return `${ordner}${datei.slice(0, punkt)}.bis-${datum}${datei.slice(punkt)}`;
}

/** Ein Listeneintrag der Storage-API ist ein Ordner, wenn er keine id hat. */
export function istOrdner(eintrag) {
  return eintrag.id == null;
}
