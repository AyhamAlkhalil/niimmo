/**
 * Regeln für send-passwort-reset (Abnahmeprüfung 30.11.2026, Befund 4.5). Ohne Importe, damit Vitest sie lädt.
 */

/** Wartezeit zwischen zwei Mails an dieselbe Adresse */
export const SPERRE_SEKUNDEN = 120;

/**
 * Eingegebene Adresse so, wie app_benutzer.email gespeichert ist (CHECK app_benutzer_email_normalisiert:
 * klein, ohne Leerzeichen am Rand). Alles, was keine Adresse sein kann, ergibt null — die Function antwortet dann
 * dieselbe feste Meldung wie immer.
 */
export function normalisiereAdresse(eingabe: unknown): string | null {
  if (typeof eingabe !== 'string') return null;
  const adresse = eingabe.trim().toLowerCase();
  if (adresse.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(adresse)) return null;
  return adresse;
}

/** Läuft die Wartesperre seit der letzten Mail noch? Ein unlesbarer Zeitpunkt gilt als laufende Sperre. */
export function sperreLaeuftNoch(letzteMail: string | null | undefined, jetztMs: number): boolean {
  if (!letzteMail) return false;
  const zeitpunkt = new Date(letzteMail).getTime();
  // Unlesbar: lieber sperren als eine Mailflut zulassen
  if (Number.isNaN(zeitpunkt)) return true;
  return jetztMs - zeitpunkt < SPERRE_SEKUNDEN * 1000;
}
