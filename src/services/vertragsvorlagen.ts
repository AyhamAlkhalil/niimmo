/**
 * Mietvertragsvorlage (30.11.2026): Die extern mit Claude erstellte Vorlage (DOCX/PDF) liegt versioniert in
 * `vertragsvorlagen`, die Datei unter `vorlagen/mietvertrag/` im Bucket `dokumente`. App und Claude legen dieselbe Tabelle
 * über `vertragsvorlage_ablegen` an (gleiche Datei → vorhandene Version, keine Dublette) und wählen die aktive Version
 * über `vertragsvorlage_aktivieren`. Der Mietvertrags-Generator der App rendert die Vorlage nicht — er bleibt
 * klauselbasiert (utils/mietvertrag/wohnraumKlauseln.ts, docs/offene-punkte.md Abschnitt E).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/integrations/supabase/client';
import { sha256Hex, VORLAGE_TYPEN, vorlagePfad, zufallsteil } from '@/utils/mietvertrag/fassungen';

/** Tabelle und Funktionen stehen noch nicht in types.ts (Migration 20261130170000) */
const db = supabase as unknown as SupabaseClient;

export interface Vertragsvorlage {
  id: string;
  titel: string;
  version: number;
  pfad: string;
  dateityp: string;
  groesse_bytes: number;
  sha256: string;
  aktiv: boolean;
  beschreibung: string | null;
  created_at: string;
}

export const VORLAGE_TYPEN_TEXT = 'DOCX oder PDF';

export async function ladeVorlagen(): Promise<Vertragsvorlage[]> {
  const { data, error } = await db
    .from('vertragsvorlagen')
    .select('id, titel, version, pfad, dateityp, groesse_bytes, sha256, aktiv, beschreibung, created_at')
    .order('version', { ascending: false })
    .range(0, 199);
  if (error) throw new Error(error.message);
  return (data ?? []) as Vertragsvorlage[];
}

/** Dateityp einer Vorlage aus Typangabe oder Endung; null, wenn es weder DOCX noch PDF ist */
export function vorlageTyp(datei: { name: string; type: string }): keyof typeof VORLAGE_TYPEN | null {
  if (Object.prototype.hasOwnProperty.call(VORLAGE_TYPEN, datei.type)) return datei.type as keyof typeof VORLAGE_TYPEN;
  const endung = datei.name.split('.').pop()?.toLowerCase();
  if (endung === 'pdf') return 'application/pdf';
  if (endung === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return null;
}

export interface VorlageAblage {
  vorlageId: string;
  version: number;
  neu: boolean;
  aktiv: boolean;
}

export async function legeVorlageAb(a: { datei: File; titel: string; beschreibung?: string; alsAktiv: boolean }): Promise<VorlageAblage> {
  const typ = vorlageTyp(a.datei);
  if (!typ) throw new Error(`Eine Mietvertragsvorlage ist ein ${VORLAGE_TYPEN_TEXT}-Dokument.`);
  const bytes = new Uint8Array(await a.datei.arrayBuffer());
  const sha256 = await sha256Hex(bytes);
  const pfad = vorlagePfad(new Date(), zufallsteil(), VORLAGE_TYPEN[typ]);
  const { error: uploadFehler } = await supabase.storage.from('dokumente').upload(pfad, bytes, { contentType: typ, upsert: false });
  if (uploadFehler) throw new Error(`Die Datei konnte nicht abgelegt werden: ${uploadFehler.message}`);

  const { data, error } = await db.rpc('vertragsvorlage_ablegen', {
    p_titel: a.titel.trim() || a.datei.name,
    p_pfad: pfad,
    p_dateityp: typ,
    p_groesse_bytes: bytes.byteLength,
    p_sha256: sha256,
    p_beschreibung: a.beschreibung?.trim() || null,
    p_aktiv: a.alsAktiv,
    p_kanal: 'app',
  });
  const entferne = async () => {
    const { error: entfernFehler } = await supabase.storage.from('dokumente').remove([pfad]);
    if (entfernFehler) console.error('[Vorlage] Datei nicht entfernt', pfad);
  };
  if (error) {
    // Erst nachsehen, dann entfernen: Kam nur die Antwort nicht an, steht die Version schon (wie dokumentZeile.ts)
    const { data: steht, error: pruefFehler } = await db.from('vertragsvorlagen').select('id, version, aktiv').eq('pfad', pfad).maybeSingle();
    if (!pruefFehler && steht) return { vorlageId: steht.id, version: steht.version, neu: true, aktiv: steht.aktiv };
    if (!pruefFehler) await entferne();
    throw new Error(error.message);
  }
  const antwort = (data ?? {}) as { vorlage_id?: string; version?: number; neu?: boolean; aktiv?: boolean; pfad?: string };
  // Schon vorhandene Version (gleicher Inhalt): Die eben hochgeladene Kopie wird nicht gebraucht
  if (antwort.neu === false && antwort.pfad !== pfad) await entferne();
  if (!antwort.vorlage_id || antwort.version == null) throw new Error('Die Datenbank hat die Vorlage nicht bestätigt. Bitte neu laden.');
  return { vorlageId: antwort.vorlage_id, version: antwort.version, neu: antwort.neu !== false, aktiv: Boolean(antwort.aktiv) };
}

export async function aktiviereVorlage(vorlageId: string): Promise<void> {
  const { error } = await db.rpc('vertragsvorlage_aktivieren', { p_vorlage_id: vorlageId, p_kanal: 'app' });
  if (error) throw new Error(error.message);
}
