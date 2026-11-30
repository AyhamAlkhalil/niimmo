/**
 * API-Schlüssel der Edge Functions (30.11.2026).
 *
 * Supabase kündigt die alten JWT-Schlüssel `anon` und `service_role` für Anfang 2027 ab. Die neuen Schlüssel
 * (`sb_publishable_…`, `sb_secret_…`) setzt Supabase als JSON in `SUPABASE_PUBLISHABLE_KEYS` bzw.
 * `SUPABASE_SECRET_KEYS` (`{"default": "…"}`). Am 30.11.2026 live geprüft: Die neuen Schlüssel funktionieren mit
 * supabase-js 2.49.1 und 2.58.0 auch im `Authorization: Bearer`-Header für Datenbank, Speicher, Auth-Verwaltung und
 * RPC.
 *
 * Vorrang hat der neue Schlüssel (Name `default`, sonst der erste), der alte bleibt Rückfall, solange er aktiv ist.
 * Wird ein Secret Key ersetzt (neuer Name, alter gelöscht), greift ohne Codeänderung der verbleibende.
 *
 * Ohne Importe halten, damit Vitest die reine Funktion lädt.
 */

type Umgebung = (name: string) => string | undefined;

/** Erster Schlüssel aus einer JSON-Variablen der neuen Art (`default` bevorzugt). */
export function neuerSchluessel(roh: string | undefined): string | null {
  if (!roh) return null;
  try {
    const werte = JSON.parse(roh);
    if (!werte || typeof werte !== 'object') return null;
    const kandidat = (werte as Record<string, unknown>).default ?? Object.values(werte)[0];
    return typeof kandidat === 'string' && kandidat.length > 0 ? kandidat : null;
  } catch {
    return null;
  }
}

export function schluesselAus(umgebung: Umgebung): { dienst: string; oeffentlich: string } {
  return {
    dienst: neuerSchluessel(umgebung('SUPABASE_SECRET_KEYS')) ?? umgebung('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    oeffentlich: neuerSchluessel(umgebung('SUPABASE_PUBLISHABLE_KEYS')) ?? umgebung('SUPABASE_ANON_KEY') ?? '',
  };
}

// deno-lint-ignore no-explicit-any
const denoUmgebung: Umgebung = (name) => (globalThis as any).Deno?.env?.get(name) ?? undefined;

/** Schlüssel mit vollen Rechten (umgeht RLS) — nur nach eigener Auth- und Rollenprüfung verwenden. */
export function dienstSchluessel(): string {
  return schluesselAus(denoUmgebung).dienst;
}

/** Öffentlicher Schlüssel für Clients, die mit dem Token des Nutzers arbeiten (RLS greift). */
export function oeffentlicherSchluessel(): string {
  return schluesselAus(denoUmgebung).oeffentlich;
}
