/**
 * Scheitert ein Foto-Upload dauerhaft — so, dass ein neuer Versuch nichts ändert? (30.11.2026)
 *
 * Die Warteschlange der Übergabe (FotoAufnahme) wiederholt gescheiterte Uploads von selbst.
 * Für ein Funkloch ist das richtig; lehnt der Speicher die Datei aber ab (zu groß, Rechte,
 * Format), stand bis dahin ewig „wartet auf Verbindung“ da, und das Protokoll ließ sich nicht
 * speichern, ohne dass jemand den Grund sah. Liefert den Grund als Text oder `null`, wenn ein
 * neuer Versuch helfen kann (Netz, Zeitlimit, Überlast, 5xx).
 */
export function dauerhafterUploadFehler(fehler: unknown): string | null {
  if (!fehler || typeof fehler !== "object") return null;
  const e = fehler as { status?: unknown; statusCode?: unknown; message?: unknown };
  const status = Number(e.status ?? e.statusCode);
  if (!Number.isFinite(status) || status < 400 || status >= 500) return null;
  // Zeitlimit und Drosselung gehen vorbei
  if (status === 408 || status === 429) return null;
  if (status === 413) return "Datei zu groß für den Speicher";
  if (status === 401 || status === 403) return "keine Berechtigung (bitte neu anmelden)";
  if (status === 415) return "Dateiformat wird nicht angenommen";
  const text = typeof e.message === "string" && e.message.trim() ? e.message.trim().slice(0, 120) : `Fehler ${status}`;
  return `vom Speicher abgelehnt: ${text}`;
}
