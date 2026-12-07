/**
 * Kündigungsfristen für die App. Die Regeln liegen seit dem 30.11.2026 in
 * `supabase/functions/_shared/kuendigungsfristen.ts`, damit der MCP-Server (kuendigung_erfassen) dieselbe Prüfung
 * rechnet wie Kündigungsdialog und Kündigungsbestätigung (Abnahmeprüfung 30.11.2026, Befunde 1.2 und 1.8). Seit dem
 * 06.12.2026 auch Sonderkündigung und bestätigte Abweichung (Kündigungsbestätigung über Claude).
 */
export * from '../../supabase/functions/_shared/kuendigungsfristen.ts';
