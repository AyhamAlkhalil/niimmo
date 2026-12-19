// Aktive Schreibvorlage laden und prüfen — App und Versand-Functions auf demselben Weg (19.12.2026). Es gibt keinen
// Rückfall auf einen Text im Code: Ohne gültige aktive Fassung entsteht kein Schreiben und geht keine Mail raus.
// Ohne Bibliotheksimporte; vom Supabase-Client braucht es nur die Abfrage.
import { pruefeVorlage, type Schreibvorlage, VorlagenFehler, type VorlagenKatalog } from './schreibvorlage.ts';

export interface GeladeneVorlage {
  version: number;
  vorlage: Schreibvorlage;
}

interface Abfrage {
  eq(spalte: string, wert: string): Abfrage;
  maybeSingle(): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

/** Was vom Supabase-Client gebraucht wird; der Typ des Clients ist je Umgebung ein anderer */
export interface VorlagenLeser {
  from(tabelle: 'schreibvorlagen'): { select(spalten: string): unknown };
}

export async function ladeAktiveVorlageVon(db: VorlagenLeser, schluessel: string, katalog: VorlagenKatalog): Promise<GeladeneVorlage> {
  const { data, error } = await (db.from('schreibvorlagen').select('version, inhalt') as Abfrage)
    .eq('schluessel', schluessel)
    .eq('status', 'aktiv')
    .maybeSingle();
  if (error) throw new Error(error.message);
  const zeile = data as { version: number; inhalt: unknown } | null;
  if (!zeile) throw new Error(`Für „${katalog.titel}“ ist keine Vorlage aktiv.`);
  const { fehler } = pruefeVorlage(zeile.inhalt, katalog);
  if (fehler.length > 0) {
    throw new Error(`Die aktive Vorlage „${katalog.titel}“ (Version ${zeile.version}) ist fehlerhaft: ${fehler.slice(0, 3).join(' ')}`);
  }
  return { version: zeile.version, vorlage: zeile.inhalt as Schreibvorlage };
}

/**
 * Mailtext für eine Versand-Function. `erwartet` schickt der MCP-Server mit: die Version, deren Wortlaut der Nutzer in
 * der Vorschau freigegeben hat — wurde inzwischen eine andere aktiviert, wird nicht versendet.
 */
export async function mailvorlageFuerVersand(
  db: VorlagenLeser,
  schluessel: string,
  katalog: VorlagenKatalog,
  erwartet: unknown,
): Promise<GeladeneVorlage | { fehler: string; status: number }> {
  let geladen: GeladeneVorlage;
  try {
    geladen = await ladeAktiveVorlageVon(db, schluessel, katalog);
  } catch (e) {
    console.error('[schreibvorlagen]', schluessel, e instanceof Error ? e.message : 'unbekannt');
    return { fehler: `Der Text der E-Mail (Vorlage „${katalog.titel}“) ließ sich nicht laden. Es wurde nichts versendet.`, status: 500 };
  }
  if (erwartet !== undefined && erwartet !== null && erwartet !== geladen.version) {
    return { fehler: `Der Text der E-Mail wurde seit der Vorschau geändert (jetzt Version ${geladen.version}). Bitte die Vorschau erneut ansehen. Es wurde nichts versendet.`, status: 409 };
  }
  return geladen;
}

/**
 * Baut die Mail; passt die Vorlage nicht zu diesem Vorgang (Pflichtangabe fehlt, Betrag nicht bekannt), kommt der Grund
 * zurück statt eines allgemeinen Serverfehlers (19.12.2026).
 */
export function mailNachVorlage<T extends object>(baue: () => T): T | { fehler: string; status: number } {
  try {
    return baue();
  } catch (e) {
    if (!(e instanceof VorlagenFehler)) throw e;
    console.error('[schreibvorlagen] Mail nicht gebaut:', e.message);
    return { fehler: `Die E-Mail lässt sich so nicht erstellen: ${e.message} Es wurde nichts versendet.`, status: 422 };
  }
}
