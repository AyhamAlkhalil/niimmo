/**
 * Maskiert Text für die Ausgabe in selbst gebautem HTML (Druckansicht, Excel-Export).
 *
 * Warum (Abnahmeprüfung 30.11.2026, Befund 4.3): Die Mietaufstellung schrieb Etage, Mieter- und
 * Objektnamen ungefiltert per `document.write` in ein Fenster derselben Herkunft. Ein „<“ im Namen
 * zerbrach den Export; ein präparierter Wert (z. B. `einheiten.etage`) hätte Script mit den Rechten
 * des angemeldeten Admins ausgeführt. Jede Text-Interpolation in solchem HTML läuft hierüber.
 *
 * Auch das einfache Anführungszeichen wird ersetzt, damit der Wert in Attributen mit beiden
 * Anführungszeichen sicher ist. `null`/`undefined` ergeben einen leeren Text.
 */
const ERSATZ: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(wert: unknown): string {
  if (wert === null || wert === undefined) return "";
  return String(wert).replace(/[&<>"']/g, (zeichen) => ERSATZ[zeichen]);
}
