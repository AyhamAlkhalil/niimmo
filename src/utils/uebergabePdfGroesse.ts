/**
 * Größe des Übergabeprotokolls in der App (Abnahmeprüfung 30.11.2026, Abschnitt 6). Grenzen und Mailtexte liegen in
 * `supabase/functions/_shared/uebergabeAnhang.ts`, damit `send-uebergabe-email` mit denselben Werten rechnet.
 */
import { megabyteText, PROTOKOLL_UPLOAD_GRENZE_BYTES } from '../../supabase/functions/_shared/uebergabeAnhang.ts';
import type { VersandMail } from './uebergabeVersand';

export {
  MAIL_ANHANG_GRENZE_BYTES,
  MAIL_ANHANG_WARNUNG_BYTES,
  mailAnhangHinweis,
  mailAnhangStufe,
  megabyteText,
  PROTOKOLL_UPLOAD_GRENZE_BYTES,
  type MailAnhangStufe,
} from '../../supabase/functions/_shared/uebergabeAnhang.ts';

/** Nimmt der Speicher dieses PDF nicht an? Geprüft wird vor dem ersten Schreibzugriff. */
export function protokollZuGross(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes >= PROTOKOLL_UPLOAD_GRENZE_BYTES;
}

/**
 * Hat der Speicher den Upload als zu groß abgewiesen (HTTP 413)? storage-js liefert den Status als Zahl (`status`)
 * oder Text (`statusCode`), ein Gateway davor nur die Meldung.
 */
export function istZuGrossFehler(fehler: unknown): boolean {
  if (!fehler || typeof fehler !== 'object') return false;
  const e = fehler as { status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown };
  if (Number(e.status) === 413 || Number(e.statusCode) === 413) return true;
  const text = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.error === 'string' ? e.error : ''}`;
  return /exceeded the maximum allowed size|payload too large|entity too large/i.test(text);
}

/**
 * Meldung, wenn das Protokoll-PDF die Upload-Grenze erreicht — mit Ursache und Abhilfe statt „bitte erneut
 * speichern“, das bei einem zu großen PDF nie hilft. `bytes` null: Größe unbekannt (der Speicher hat abgewiesen).
 */
export function protokollZuGrossText(bytes: number | null, fotos: number): string {
  const groesse = bytes && bytes > 0 ? `${megabyteText(bytes)} groß` : 'zu groß';
  const ursache = fotos > 0 ? `Den Großteil machen die Fotos aus (${fotos} im Protokoll).` : '';
  return [
    `Das Protokoll-PDF ist ${groesse}; der Speicher nimmt höchstens ${megabyteText(PROTOKOLL_UPLOAD_GRENZE_BYTES)} an.`,
    ursache,
    'Es wurde nichts gespeichert, die Eingaben und Fotos bleiben im Entwurf.',
    'Abhilfe: doppelte oder unscharfe Fotos im Schritt „Zustand“ oder „Zählerstände“ entfernen und erneut speichern.',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Was send-uebergabe-email zum Anhang zurückmeldet (seit 30.11.2026). Eine ältere Function kennt die Felder nicht —
 * dann gilt: angehängt, kein Hinweis.
 */
export function anhangAusAntwort(antwort: unknown): { weggelassen: boolean; hinweis: string | null } {
  const a = antwort && typeof antwort === 'object' ? (antwort as Record<string, unknown>) : {};
  const hinweis = typeof a.hinweis === 'string' && a.hinweis.trim() ? a.hinweis.trim() : null;
  return { weggelassen: a.anhangWeggelassen === true, hinweis };
}

const VERSORGER_ROLLEN = new Set(['strom', 'gas', 'wasser']);

/** Ein Mieter-Versand ohne Protokoll: wer die Mail hat, und wann zuletzt. */
export interface OhneProtokoll {
  adressen: string[];
  am: Date | null;
}

/**
 * Mails, denen das Protokoll nicht beilag (ab 20 MB, seit 30.11.2026). send-uebergabe-email lässt bei ihnen
 * `anhang_pfad` leer und legt den Pfad in `nutzlast.protokoll_pfad` ab (Review 30.11.2026):
 *
 * - **Versorger** gelten als benachrichtigt — sie brauchen die Zählerstände, und die stehen im Text. Dafür entsteht je
 *   Mail eine Zeile mit dem Protokollpfad, die nur die Versorger-Empfänger trägt; `versandStand` zählt sie wie jede
 *   andere.
 * - **Mieter** (und Kopien) sind „ohne Protokoll angeschrieben“, nicht beliefert: Das Protokoll muss gesondert zu ihnen.
 */
export function ohneAnhangAuswerten(mails: VersandMail[]): {
  versorgerMails: Array<VersandMail & { anhang_pfad: string }>;
  ohneProtokoll: Record<string, OhneProtokoll>;
} {
  const versorgerMails: Array<VersandMail & { anhang_pfad: string }> = [];
  const ohneProtokoll: Record<string, OhneProtokoll> = {};
  for (const mail of mails) {
    const n = mail.nutzlast && typeof mail.nutzlast === 'object' ? (mail.nutzlast as Record<string, unknown>) : null;
    const pfad = typeof n?.protokoll_pfad === 'string' ? n.protokoll_pfad : null;
    if (!n || !pfad) continue;
    const rollen = (Array.isArray(n.empfaenger) ? n.empfaenger : [])
      .map((e) => e as { email?: unknown; rolle?: unknown })
      .filter((e): e is { email: string; rolle: unknown } => typeof e?.email === 'string');
    const istVersorger = new Set(
      rollen.filter((e) => typeof e.rolle === 'string' && VERSORGER_ROLLEN.has(e.rolle)).map((e) => e.email.toLowerCase())
    );
    const zugestellt = Array.isArray(n.zugestellt) ? n.zugestellt.filter((a): a is string => typeof a === 'string') : null;

    if (istVersorger.size > 0) {
      versorgerMails.push({
        ...mail,
        anhang_pfad: pfad,
        empfaenger: (mail.empfaenger ?? []).filter((a) => istVersorger.has(a.toLowerCase())),
        nutzlast: {
          ...n,
          empfaenger: rollen.filter((e) => istVersorger.has(e.email.toLowerCase())),
          ...(zugestellt ? { zugestellt: zugestellt.filter((a) => istVersorger.has(a.toLowerCase())) } : {}),
        },
      });
    }

    if (mail.status !== 'gesendet' || !zugestellt) continue;
    const andere = zugestellt.filter((a) => !istVersorger.has(a.toLowerCase()));
    if (andere.length === 0) continue;
    const eintrag = (ohneProtokoll[pfad] ??= { adressen: [], am: null });
    for (const a of andere) if (!eintrag.adressen.some((x) => x.toLowerCase() === a.toLowerCase())) eintrag.adressen.push(a);
    const am = new Date(mail.gesendet_am ?? mail.erstellt_am);
    if (!Number.isNaN(am.getTime()) && (!eintrag.am || am > eintrag.am)) eintrag.am = am;
  }
  return { versorgerMails, ohneProtokoll };
}
