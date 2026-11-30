/**
 * Scheitert ein Foto-Upload dauerhaft — so, dass ein neuer Versuch nichts ändert? (30.11.2026)
 *
 * Die Warteschlange der Übergabe (FotoAufnahme) wiederholt gescheiterte Uploads von selbst.
 * Für ein Funkloch ist das richtig; lehnt der Speicher die Datei aber ab (zu groß, Format,
 * Pfad, Rechte), stand bis dahin ewig „wartet auf Verbindung“ da, und das Protokoll ließ sich
 * nicht speichern, ohne dass jemand den Grund sah. Liefert den Grund als Text oder `null`,
 * wenn ein neuer Versuch helfen kann.
 *
 * Bewusst eng: Nur eindeutige Fälle gelten als dauerhaft. Ein abgelaufenes Token beantwortet
 * Supabase Storage mit HTTP 400 („jwt expired“, statusCode "403") — das heilt die nächste
 * Anfrage nach dem Auffrischen und darf das Foto nicht verwerfen lassen (Review 30.11.2026).
 */
export function dauerhafterUploadFehler(fehler: unknown): string | null {
  if (!fehler || typeof fehler !== "object") return null;
  const e = fehler as { status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown };
  const status = Number(e.status);
  const code = Number(e.statusCode);
  const text = `${typeof e.message === "string" ? e.message : ""} ${typeof e.error === "string" ? e.error : ""}`.toLowerCase();
  // Anmeldung abgelaufen oder ungültig: neu versuchen
  if (/jwt|token|exp\b|expired|unauthori[sz]ed|not authenticated/.test(text)) return null;
  if (status === 413 || code === 413 || /too large|maximum allowed size|payload/.test(text)) return "Datei zu groß für den Speicher";
  if (status === 415 || code === 415 || /mime|content.?type/.test(text)) return "Dateiformat wird nicht angenommen";
  if (/invalid key/.test(text)) return "ungültiger Dateipfad";
  if (/row-level security|violates|permission denied/.test(text)) return "keine Berechtigung für den Speicher (ggf. neu anmelden)";
  return null;
}
