/**
 * Ein Vertragsdokument ablegen — für jeden Weg der App (30.11.2026): unterschriebene Fassung im Baustein Mietvertrag,
 * PDF aus dem Generator, Upload im Reiter Dokumente mit Kategorie Mietvertrag. Claude (MCP-Server) nutzt dieselbe
 * Datenbankfunktion `vertragsdokument_ablegen`; sie prüft Art, Zuordnung und Ablageort, erkennt dieselbe Datei am
 * Inhalts-Hash (dann kein zweites Dokument), hebt bei einer unterschriebenen Fassung den Merker
 * `unterschrift_ausstehend` auf und schreibt das Änderungsprotokoll — alles in einer Transaktion.
 *
 * Ablauf: Hash im Browser rechnen, Datei unter eigenem Pfad hochladen (nie upsert), dann die Funktion. Scheitert der
 * Eintrag, fliegt die Datei wieder raus — außer die Zeile steht doch (nur die Antwort ging verloren). Liegt dieselbe
 * Datei schon vor, wird die eben hochgeladene Kopie entfernt.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/integrations/supabase/client';
import { nachDokumentFehlerText, raeumeNachDokumentFehlerAuf } from '@/services/dokumentZeile';
import {
  sha256Hex,
  vertragsdokumentPfad,
  vertragsKennungAus,
  vertragsTitel,
  zufallsteil,
  type Dokumentart,
  type KennungRoh,
  type VertragsKennung,
} from '@/utils/mietvertrag/fassungen';
import { dateiendung } from '@/utils/storagePfad';
import {
  EinordnenFehler,
  ordneAlsVertragsdokumentEin,
  type EinordnenErgebnis,
  type QuellDokument,
} from '../../supabase/functions/_shared/vertragsdokumentEinordnen.ts';

export type { EinordnenErgebnis, QuellDokument } from '../../supabase/functions/_shared/vertragsdokumentEinordnen.ts';
export { istAltbestand } from '../../supabase/functions/_shared/vertragsdokumentEinordnen.ts';

/** Die Funktion steht noch nicht in types.ts (Migration 20261130170000) */
const db = supabase as unknown as SupabaseClient;

export interface AblageErgebnis {
  dokumentId: string;
  pfad: string;
  titel: string;
  /** false: Dieselbe Datei lag schon mit derselben Art am Vertrag — es gibt kein zweites Dokument */
  neu: boolean;
  version: number | null;
  /** Die unterschriebene Fassung hat „Unterschrift ausstehend“ aufgehoben */
  merkerAufgehoben: boolean;
}

/**
 * Mieter, Mietsache und Lage für den Titel. Bei einem Fehler leer — dann wird nur der Titel kürzer, das Ablegen hängt
 * nicht daran.
 */
export async function ladeVertragsKennung(vertragId: string): Promise<VertragsKennung> {
  const { data, error } = await supabase
    .from('mietvertrag')
    .select(
      'einheit:einheit_id (etage, bezeichnung, immobilie:immobilie_id (strasse, hausnummer)), mietvertrag_mieter (position, mieter:mieter_id (nachname, firmenname, ist_unternehmen))'
    )
    .eq('id', vertragId)
    .maybeSingle();
  if (error || !data) return { mieter: [], adresse: '', lage: '' };
  const einheit = data.einheit as (KennungRoh['einheit'] & { immobilie: KennungRoh['immobilie'] }) | null;
  return vertragsKennungAus({
    einheit,
    immobilie: einheit?.immobilie ?? null,
    parteien: (data.mietvertrag_mieter ?? []) as KennungRoh['parteien'],
  });
}

export interface AblageAngaben {
  vertragId: string;
  art: Dokumentart;
  datei: Blob;
  /** Dateiname vom Gerät — nur für die Endung */
  dateiname?: string;
  mieterId?: string | null;
  einheitId?: string | null;
  /** Zusatz hinter dem Kopf des Titels, z. B. „Hausordnung“ */
  bezeichnung?: string | null;
  /** Fester Titel (Generator: „Mietvertrag einschließlich Anlagen …“) statt des gebildeten */
  titel?: string;
  jetzt?: Date;
}

export async function legeVertragsdokumentAb(a: AblageAngaben): Promise<AblageErgebnis> {
  const jetzt = a.jetzt ?? new Date();
  const dateityp = a.datei.type || 'application/pdf';
  const endung = dateiendung(a.dateiname ?? '', dateityp, 'pdf');
  const bytes = new Uint8Array(await a.datei.arrayBuffer());
  const sha256 = await sha256Hex(bytes);
  // Der Generator-Entwurf ohne Zufallsteil: So erkennt ihn auch der Altbestand am Pfad (fassungArt „erstellt“)
  const pfad = vertragsdokumentPfad({
    art: a.art,
    vertragId: a.vertragId,
    endung,
    jetzt,
    zufall: a.art === 'entwurf' ? undefined : zufallsteil(),
  });
  const titel =
    a.titel ?? vertragsTitel(await ladeVertragsKennung(a.vertragId), { art: a.art, zeitpunkt: jetzt, bezeichnung: a.bezeichnung });

  const { error: uploadFehler } = await supabase.storage.from('dokumente').upload(pfad, bytes, { contentType: dateityp, upsert: false });
  if (uploadFehler) throw new Error(`Die Datei konnte nicht abgelegt werden: ${uploadFehler.message}`);

  const { data, error } = await db.rpc('vertragsdokument_ablegen', {
    p_dokumentart: a.art,
    p_pfad: pfad,
    p_titel: titel,
    p_dateityp: dateityp,
    p_groesse_bytes: bytes.byteLength,
    p_sha256: sha256,
    p_mietvertrag_id: a.vertragId,
    p_einheit_id: a.einheitId ?? null,
    p_mieter_id: a.mieterId ?? null,
    p_kanal: 'app',
  });
  if (error) {
    // Kam nur die Antwort nicht an, steht die Zeile schon — dann bleibt die Datei (Review 11.11.2026)
    const nach = await raeumeNachDokumentFehlerAuf(pfad);
    if (nach.art === 'steht') {
      return { dokumentId: nach.zeile.id, pfad, titel, neu: true, version: null, merkerAufgehoben: false };
    }
    throw new Error(`${error.message} ${nachDokumentFehlerText(nach)}`);
  }

  const antwort = (data ?? {}) as {
    dokument_id?: string;
    pfad?: string;
    titel?: string;
    neu?: boolean;
    version?: number | null;
    merker_aufgehoben?: boolean;
  };
  if (!antwort.dokument_id) throw new Error('Die Datenbank hat das Dokument nicht bestätigt. Bitte die Seite neu laden und nachsehen.');
  const vorhanden = antwort.neu === false;
  if (vorhanden && antwort.pfad && antwort.pfad !== pfad) {
    // Die Kopie wird nicht gebraucht; bleibt sie liegen, ist sie nur unsichtbar
    const { error: entfernFehler } = await supabase.storage.from('dokumente').remove([pfad]);
    if (entfernFehler) console.error('[Vertragsdokument] Kopie nicht entfernt', pfad);
  }
  return {
    dokumentId: antwort.dokument_id,
    pfad: antwort.pfad ?? pfad,
    titel: antwort.titel ?? titel,
    neu: !vorhanden,
    version: antwort.version ?? null,
    merkerAufgehoben: Boolean(antwort.merker_aufgehoben),
  };
}

/** Rückmeldung nach dem Ablegen einer unterschriebenen Fassung, für Toasts */
export function ablageMeldung(e: AblageErgebnis, art: Dokumentart): string {
  if (!e.neu) {
    return `Genau diese Datei liegt schon${e.version ? ` als Version ${e.version}` : ''} am Vertrag — es wurde nichts doppelt abgelegt.`;
  }
  if (art === 'unterschrieben') {
    return e.merkerAufgehoben
      ? 'Der Mietvertrag gilt jetzt als unterschrieben. Die Fassung steht in den Dokumenten des Vertrags.'
      : `Weitere unterschriebene Fassung${e.version ? ` (Version ${e.version})` : ''} abgelegt; frühere bleiben unverändert.`;
  }
  return `Abgelegt${e.version ? ` als Version ${e.version}` : ''}; es steht in den Dokumenten des Vertrags.`;
}

// ─── Vorhandenes Dokument einordnen ────────────────────────────────────────

export interface EinordnenAuftrag {
  /** Das falsch abgelegte Dokument (Zeile aus dem Reiter Dokumente) */
  quelle: QuellDokument;
  vertragId: string;
  art: Dokumentart;
  mieterId?: string | null;
}

/**
 * Ein vorhandenes Dokument als Vertragsdokument einordnen (01.12.2026) — derselbe Ablauf wie bei Claude
 * (`_shared/vertragsdokumentEinordnen.ts`): Datei an den Ablageort der Art kopieren, über `vertragsdokument_einordnen`
 * ablegen (Regeln, Dublette, Version, Merker, Protokoll) und die Quelle ausblenden; scheitert es, fliegt die Kopie raus.
 */
export async function ordneVertragsdokumentEin(a: EinordnenAuftrag): Promise<EinordnenErgebnis> {
  const { data: vertrag, error } = await supabase
    .from('mietvertrag')
    .select('id, einheit:einheit_id (immobilie_id)')
    .eq('id', a.vertragId)
    .maybeSingle();
  if (error) throw new Error(`Der Vertrag konnte nicht geladen werden: ${error.message}`);
  if (!vertrag) throw new Error('Den Vertrag gibt es nicht mehr.');
  const objektId = (vertrag.einheit as { immobilie_id: string | null } | null)?.immobilie_id ?? null;
  try {
    return await ordneAlsVertragsdokumentEin(db, {
      quelle: a.quelle,
      ziel: { id: a.vertragId, objektId },
      art: a.art,
      mieterId: a.mieterId ?? null,
      kennung: await ladeVertragsKennung(a.vertragId),
      kanal: 'app',
      zufall: zufallsteil,
    });
  } catch (e) {
    if (e instanceof EinordnenFehler) {
      if (e.ursache) console.error('[Vertragsdokument] Einordnen', e.ursache);
      throw new Error(e.message);
    }
    throw e;
  }
}

/** Darf diese Zeile im Reiter Dokumente als Vertragsdokument eingeordnet werden? Nicht, was schon eine Art trägt. */
export function einordenbar(d: { kategorie?: string | null; dokumentart?: string | null; pfad?: string | null; geloescht?: boolean | null }): boolean {
  if (!d.pfad || d.geloescht) return false;
  return d.kategorie !== 'Mietvertrag' || !d.dokumentart;
}
