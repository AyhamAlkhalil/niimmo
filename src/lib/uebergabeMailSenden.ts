import { FunctionsFetchError, FunctionsRelayError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { funktionsFehlertext, zustellungLautProtokoll, type ProtokollMail } from "@/utils/uebergabeMail";

/** So lange wartet ein Versand auf die Antwort von send-uebergabe-email (je Aufruf). */
export const VERSAND_ZEITLIMIT_MS = 90_000;
/** Ein `entwurf` im Mail-Protokoll aus dieser Zeit gilt als „läuft noch“ */
const LAEUFT_NOCH_FENSTER_MS = 15 * 60_000;
/**
 * Abstände der Nachprüfung ohne Antwort (zusammen gut 20 s): Riss die Verbindung gleich nach dem
 * Absenden ab, legt der Server die Zeile im Mail-Protokoll erst danach an. Ein sofortiges
 * „nicht zugestellt“ verleitete zu einem zweiten Versand (Review 30.11.2026).
 */
const NACHSEHEN_ABSTAENDE_MS = [0, 3_000, 6_000, 12_000];

export interface UebergabeMailAnfrage {
  recipients: Array<{ mieterId: string; email: string; name: string }>;
  subject: string;
  body: string;
  contractIds: string[];
  /** yyyy-MM-dd */
  uebergabeDatum: string;
  pdfPath: string;
}

export type UebergabeMailErgebnis =
  /** Die Function hat geantwortet — auswerten mit versandAuswerten / anhangAusAntwort */
  | { art: "antwort"; daten: unknown }
  /** Die Function hat den Versand abgelehnt oder ist gescheitert; es ging nichts raus */
  | { art: "fehler"; text: string }
  /**
   * Keine Antwort (Zeitlimit, Funkloch, App gewechselt). Ob die Mail rausging, ist im
   * Mail-Protokoll nachgesehen: `zugestellt` hat sie laut Protokoll. `geprueft: false`,
   * wenn auch das Nachsehen scheiterte; `laeuftNoch`, wenn ein Versand nicht beendet ist.
   */
  | { art: "offen"; zugestellt: string[]; geprueft: boolean; laeuftNoch: boolean };

/**
 * Ruft send-uebergabe-email auf — für Mieter und Versorger derselbe Weg (seit 30.11.2026).
 *
 * Bis dahin wartete der Aufruf ohne Grenze: Riss die Verbindung vor Ort still ab, drehte
 * „Wird gesendet …“ ohne Ende, und der Dialog ließ sich nicht schließen. Und ein Netzfehler
 * galt als „fehlgeschlagen“, obwohl die Mail beim Server angekommen sein konnte — ein
 * zweiter Versuch schickte sie dann doppelt. Jetzt endet der Aufruf nach
 * VERSAND_ZEITLIMIT_MS, und ohne Antwort wird im Mail-Protokoll nachgesehen.
 */
export async function uebergabeMailSenden(anfrage: UebergabeMailAnfrage, ersatzText = "Versand fehlgeschlagen"): Promise<UebergabeMailErgebnis> {
  // Für „läuft noch“: Ein Lauf auf `entwurf` aus dieser Zeit kann noch fertig werden. Großzügig wegen
  // abweichender Uhren zwischen Gerät und Server; was zugestellt ist, zählt ohne Grenze.
  const beginn = new Date(Date.now() - LAEUFT_NOCH_FENSTER_MS).toISOString();
  const abbruch = new AbortController();
  const zeitgeber = setTimeout(() => abbruch.abort(), VERSAND_ZEITLIMIT_MS);
  let antwort: Awaited<ReturnType<typeof supabase.functions.invoke>>;
  try {
    antwort = await supabase.functions.invoke("send-uebergabe-email", { body: anfrage, signal: abbruch.signal });
  } catch {
    antwort = { data: null, error: new FunctionsFetchError("Netzfehler") };
  } finally {
    clearTimeout(zeitgeber);
  }
  if (!antwort.error) return { art: "antwort", daten: antwort.data };
  // Eine Antwort der Function mit Fehlerstatus: Sie hat entschieden, der Grund steht im Body. Ein Gateway-
  // Fehler (Relay, 502–504) heißt dagegen nicht, dass nichts rausging — die Function kann gelaufen sein.
  const status = (antwort.error as { context?: { status?: unknown } }).context?.status;
  const ausgangOffen =
    abbruch.signal.aborted ||
    antwort.error instanceof FunctionsFetchError ||
    antwort.error instanceof FunctionsRelayError ||
    status === 502 || status === 503 || status === 504;
  if (!ausgangOffen) {
    return { art: "fehler", text: await funktionsFehlertext(antwort.error, antwort.error.message || ersatzText) };
  }
  return { art: "offen", ...(await zustellungNachsehen(anfrage.pdfPath, beginn, anfrage.recipients.map((r) => r.email))) };
}

type Nachgesehen = { zugestellt: string[]; geprueft: boolean; laeuftNoch: boolean };

/**
 * Im Mail-Protokoll nachsehen, wer die Mail zu diesem Protokoll hat — mehrmals, bis alle sie haben
 * oder NACHSEHEN_ABSTAENDE_MS vorbei sind.
 */
async function zustellungNachsehen(pdfPfad: string, laeuftNochSeit: string, adressen: string[]): Promise<Nachgesehen> {
  let ergebnis: Nachgesehen = { zugestellt: [], geprueft: false, laeuftNoch: false };
  for (const abstand of NACHSEHEN_ABSTAENDE_MS) {
    if (abstand > 0) await new Promise((r) => setTimeout(r, abstand));
    const jetzt = await einmalNachsehen(pdfPfad, laeuftNochSeit, adressen);
    // Ein gescheitertes Nachsehen überschreibt kein gelungenes
    if (jetzt.geprueft || !ergebnis.geprueft) ergebnis = jetzt;
    if (ergebnis.geprueft && ergebnis.zugestellt.length >= adressen.length) break;
  }
  return ergebnis;
}

async function einmalNachsehen(pdfPfad: string, laeuftNochSeit: string, adressen: string[]): Promise<Nachgesehen> {
  try {
    const spalten = "status, empfaenger, fehler, nutzlast, erstellt_am";
    // Mit Anhang steht der Pfad in anhang_pfad, ohne (ab 20 MB) in der Nutzlast
    const [mitAnhang, ohneAnhang] = await Promise.all([
      supabase.from("mails").select(spalten).eq("typ", "uebergabe").eq("anhang_pfad", pdfPfad).order("erstellt_am", { ascending: false }).limit(200),
      supabase.from("mails").select(spalten).eq("typ", "uebergabe").is("anhang_pfad", null).eq("nutzlast->>protokoll_pfad", pdfPfad).order("erstellt_am", { ascending: false }).limit(200),
    ]);
    if (mitAnhang.error || ohneAnhang.error) return { zugestellt: [], geprueft: false, laeuftNoch: false };
    const mails = [...(mitAnhang.data ?? []), ...(ohneAnhang.data ?? [])] as ProtokollMail[];
    return { ...zustellungLautProtokoll(mails, adressen, laeuftNochSeit), geprueft: true };
  } catch {
    return { zugestellt: [], geprueft: false, laeuftNoch: false };
  }
}

/** Meldung für Adressen, die nach einem Versand ohne Antwort laut Protokoll (noch) nichts haben */
export function offenText(ergebnis: Extract<UebergabeMailErgebnis, { art: "offen" }>): string {
  if (!ergebnis.geprueft) {
    return "Keine Verbindung zum Server. Ob die Mail rausging, ließ sich nicht prüfen — vor einem neuen Versuch bitte im Mail-Protokoll nachsehen.";
  }
  if (ergebnis.laeuftNoch) {
    return "Keine Antwort vom Server, der Versand läuft laut Mail-Protokoll vielleicht noch. Bitte in ein paar Minuten im Mail-Protokoll nachsehen, bevor erneut gesendet wird.";
  }
  return "Keine Antwort vom Server; laut Mail-Protokoll nicht zugestellt. Bitte erneut senden.";
}
