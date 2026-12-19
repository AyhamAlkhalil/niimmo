// Kündigung und Bestätigung liegen seit 06.12.2026 in supabase/functions/_shared/kuendigungSchreiben.ts (MCP-Server setzt sie ebenso)
import {
  kuendigungSetzen,
  kuendigungsbestaetigungSetzen,
  type KuendigungPdfData,
  type KuendigungsbestaetigungPdfData,
} from '../../supabase/functions/_shared/kuendigungSchreiben.ts';
import type { Schreibvorlage } from '../../supabase/functions/_shared/schreibvorlage.ts';
import { briefMittel } from './pdf/briefbogen';

export * from '../../supabase/functions/_shared/kuendigungSchreiben.ts';

export async function generateKuendigungPdf(data: KuendigungPdfData, vorlage: Schreibvorlage): Promise<Blob> {
  return kuendigungSetzen(data, await briefMittel(), { vorlage });
}

/** Bestätigung einer Kündigung durch den Mieter, Layout wie das Kündigungsschreiben */
export async function generateKuendigungsbestaetigungPdf(data: KuendigungsbestaetigungPdfData, vorlage: Schreibvorlage): Promise<Blob> {
  return kuendigungsbestaetigungSetzen(data, await briefMittel(), { vorlage });
}
