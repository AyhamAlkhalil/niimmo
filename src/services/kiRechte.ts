/**
 * Rechte für Claude je Admin-Konto (30.11.2026), gepflegt unter System → Claude-Zugang. Die Tabelle `ki_rechte` lesen
 * und schreiben nur Admins in der App; Claude selbst kann sie nicht ändern (RLS: kein Token aus dem OAuth-Ablauf), und
 * erteilt wird nur an Konten mit der Rolle admin. Fachlogik (Rechte, Texte, Schaltermatrix) in
 * `supabase/functions/_shared/kiRechte.ts`, die der MCP-Server ebenso nutzt.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/integrations/supabase/client';
import { rechteMatrix, type AdminMitRechten, type KiRecht, type KiRechtZeile } from '../../supabase/functions/_shared/kiRechte.ts';

export { KI_RECHT_TEXT, KI_RECHTE, type AdminMitRechten, type KiRecht } from '../../supabase/functions/_shared/kiRechte.ts';

/** Die Tabelle steht noch nicht in types.ts (Migration 20261130170000) */
const db = supabase as unknown as SupabaseClient;

export async function ladeKiRechte(): Promise<AdminMitRechten[]> {
  const [rollen, rechte, benutzer] = await Promise.all([
    supabase.from('user_roles').select('user_id').eq('role', 'admin'),
    db.from('ki_rechte').select('user_id, recht').range(0, 999),
    supabase.from('app_benutzer').select('auth_user_id, anzeigename'),
  ]);
  if (rollen.error) throw new Error(rollen.error.message);
  if (rechte.error) throw new Error(rechte.error.message);
  // Ohne Namen bleibt die gekürzte Kennung — das Verzeichnis ist nur Beschriftung
  const namen = new Map(
    (benutzer.data ?? []).filter((b) => !!b.auth_user_id).map((b) => [b.auth_user_id as string, b.anzeigename]),
  );
  return rechteMatrix((rollen.data ?? []).map((r) => r.user_id), (rechte.data ?? []) as KiRechtZeile[], namen);
}

export async function setzeKiRecht(userId: string, recht: KiRecht, erteilt: boolean): Promise<void> {
  if (erteilt) {
    const { error } = await db.from('ki_rechte').insert({ user_id: userId, recht });
    // Schon erteilt (zweiter Tab) ist kein Fehler
    if (error && error.code !== '23505') throw new Error(error.message);
    return;
  }
  const { error } = await db.from('ki_rechte').delete().eq('user_id', userId).eq('recht', recht);
  if (error) throw new Error(error.message);
}
