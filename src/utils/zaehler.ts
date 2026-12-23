// Zähler, Ablesungen und Verbrauch liegen in supabase/functions/_shared/zaehler.ts, damit App und MCP-Server dieselben
// Regeln nutzen; aus Deno ist src/ nicht importierbar (CLAUDE.md).
export * from '../../supabase/functions/_shared/zaehler.ts';
