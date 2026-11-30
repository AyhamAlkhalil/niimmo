/**
 * Auswertung der Antwort von `send-uebergabe-email`.
 *
 * Die Function antwortet mit 200, sobald mindestens eine Mail angenommen wurde,
 * und führt die übrigen in `failedEmails`. Bis zum 19.10.2026 wertete der
 * Maildialog nur den Statuscode aus und meldete jeden Teilversand als vollen
 * Erfolg — eine abgelehnte Adresse fiel niemandem auf.
 */
/**
 * Dieselbe Prüfung wie in send-uebergabe-email. Eine ungültige Adresse lehnt die
 * Function für den ganzen Versand ab — der Dialog markiert sie deshalb vorher.
 */
export function istMailadresse(email: string | null | undefined): boolean {
  const text = email?.trim() ?? "";
  // Steuerzeichen (auch NUL) haben in einer Adresse nichts verloren
  const steuerzeichen = [...text].some((z) => z.charCodeAt(0) < 0x20 || z.charCodeAt(0) === 0x7f);
  return !!text && text.length <= 254 && !steuerzeichen && /^[^\s@<>,;"():\\[\]]+@[^\s@<>,;"():\\[\]]+\.[^\s@<>,;"():\\[\]]+$/.test(text);
}

/**
 * Ein Adressfeld kann mehrere Adressen tragen ("a@x.de, b@y.de") — so stehen bei
 * zwei Objekten die Versorger in den Stammdaten. Liefert die einzelnen Adressen
 * (doppelte nur einmal) oder null, wenn das Feld leer ist oder eine Adresse nicht
 * taugt. Seit 23.10.2026; vorher lehnte die Function solche Felder ganz ab.
 */
export function mailadressen(feld: string | null | undefined): string[] | null {
  const teile = (feld ?? "").split(/[\s,;]+/).filter(Boolean);
  if (teile.length === 0 || !teile.every(istMailadresse)) return null;
  return teile.filter((t, i) => teile.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i);
}

/**
 * Die Meldung aus der Antwort einer Edge Function. supabase-js liefert bei einem
 * Fehlerstatus nur „Edge Function returned a non-2xx status code“; der Grund
 * steht im Body.
 */
export async function funktionsFehlertext(fehler: unknown, ersatz: string): Promise<string> {
  try {
    const ctx = (fehler as { context?: { json?: () => Promise<{ error?: unknown }> } })?.context;
    if (ctx && typeof ctx.json === "function") {
      const body = await ctx.json();
      if (typeof body?.error === "string" && body.error.trim()) return body.error;
    }
  } catch {
    // Antwort ohne JSON-Body
  }
  return ersatz;
}

export interface VersandAuswertung {
  gesendet: string[];
  fehlgeschlagen: string[];
  /** Grund je abgelehnter Adresse, wie ihn die Function meldet (z. B. „Mailserver nicht erreichbar“) */
  gruende: Record<string, string>;
}

const adresseAus = (eintrag: unknown): string | null => {
  if (typeof eintrag === "string") return eintrag;
  if (eintrag && typeof eintrag === "object" && typeof (eintrag as { email?: unknown }).email === "string") {
    return (eintrag as { email: string }).email;
  }
  return null;
};

/**
 * Fehlt `sentEmails` in der Antwort, gelten alle nicht als gescheitert
 * gemeldeten Adressen als versendet — ein 200 heißt, die Function hat versendet.
 */
export function versandAuswerten(antwort: unknown, alleAdressen: string[]): VersandAuswertung {
  const a = antwort && typeof antwort === "object" ? (antwort as Record<string, unknown>) : {};
  const fehlgeschlagen = Array.isArray(a.failedEmails)
    ? a.failedEmails.map(adresseAus).filter((x): x is string => x !== null)
    : [];
  const gesendet = Array.isArray(a.sentEmails)
    ? a.sentEmails.filter((x): x is string => typeof x === "string")
    : alleAdressen.filter((x) => !fehlgeschlagen.includes(x));
  const gruende: Record<string, string> = {};
  if (Array.isArray(a.failedEmails)) {
    for (const eintrag of a.failedEmails) {
      const adresse = adresseAus(eintrag);
      const grund = (eintrag as { error?: unknown })?.error;
      if (adresse && typeof grund === "string" && grund.trim()) gruende[adresse] = grund;
    }
  }
  return { gesendet, fehlgeschlagen, gruende };
}

/**
 * Welche Versorger beim Öffnen der Benachrichtigung angehakt sind (seit 30.11.2026).
 *
 * Bis dahin war keiner angehakt, und jeder angehakte klappte Betreff und ein großes
 * Textfeld auf. Auf dem iPhone ließ sich so am 26. und 30.11.2026 bei drei Versorgern
 * keiner benachrichtigen, die Mail an den Mieter ging dagegen raus — sie braucht keinen
 * Haken. Jetzt sind alle angehakt, die eine gültige Adresse haben und noch nicht jede
 * Adresse die Mail hat; der Knopf nennt die Zahl, abwählen bleibt möglich.
 *
 * `frueher`: Auswahl aus einem Entwurf vor dem 20.10.2026 (dort im Formular angehakt) —
 * sie gilt, soweit die Adressen taugen.
 */
export function versorgerVorauswahl(
  versorger: Array<{ typ: string; email: string | null | undefined }>,
  zugestellt: Record<string, string[]> = {},
  frueher?: Iterable<string> | null
): Set<string> {
  const tauglich = versorger.filter((v) => !!mailadressen(v.email));
  const alt = new Set(frueher ?? []);
  if (alt.size > 0) return new Set(tauglich.filter((v) => alt.has(v.typ)).map((v) => v.typ));
  return new Set(
    tauglich
      .filter((v) => {
        // Nur eigene Einträge: „constructor“ o. Ä. träfe sonst Object.prototype (QA 30.11.2026)
        const eigene = Object.prototype.hasOwnProperty.call(zugestellt, v.typ) ? zugestellt[v.typ] : null;
        const schon = new Set((Array.isArray(eigene) ? eigene : []).map((a) => a.toLowerCase()));
        return !(mailadressen(v.email) ?? []).every((a) => schon.has(a.toLowerCase()));
      })
      .map((v) => v.typ)
  );
}

/** Steht die Adresse am Anfang eines Abschnitts im Fehlertext „adresse: Grund; adresse: Grund“? (wie uebergabeVersand.ts) */
function imFehlertext(fehler: string | null, adresse: string): boolean {
  if (!fehler) return false;
  const maskiert = adresse.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|;\\s*)${maskiert}:`, "i").test(fehler);
}

/** Zeile aus `mails`, soweit sie für die Nachprüfung gebraucht wird */
export interface ProtokollMail {
  status: string;
  empfaenger: string[] | null;
  fehler: string | null;
  nutzlast: unknown;
  erstellt_am?: string | null;
}

/**
 * Wer laut Mail-Protokoll eine Mail bekommen hat — für einen Versand ohne Antwort
 * (Zeitlimit, Funkloch, Wechsel in eine andere App). send-uebergabe-email legt vor dem
 * Senden eine Zeile mit Status `entwurf` an und setzt sie danach auf `gesendet` oder
 * `fehler`, mit den angenommenen Adressen in `nutzlast.zugestellt`. Ohne diese Liste
 * (ältere Zeilen) gilt jede Adresse als zugestellt, die nicht im Fehlertext steht.
 *
 * Zugestellt zählt ohne Zeitgrenze: Hat eine Adresse dieses Protokoll je bekommen, hat sie es.
 * `laeuftNoch`: Eine Zeile seit `laeuftNochSeit` steht noch auf `entwurf` — der Versand ist
 * nicht beendet; ob die Mail ankommt, ist offen. Ältere `entwurf`-Zeilen sind abgebrochene
 * Läufe und zählen nicht (sonst „liefe“ ein Versand für immer).
 */
export function zustellungLautProtokoll(
  mails: ProtokollMail[],
  adressen: string[],
  laeuftNochSeit?: string
): { zugestellt: string[]; laeuftNoch: boolean } {
  const gesucht = new Map(adressen.map((a) => [a.toLowerCase(), a]));
  const zugestellt = new Map<string, string>();
  let laeuftNoch = false;
  for (const mail of mails) {
    const empfaenger = (mail.empfaenger ?? []).map((a) => a.toLowerCase());
    if (!empfaenger.some((a) => gesucht.has(a))) continue;
    if (mail.status === "entwurf") {
      if (!laeuftNochSeit || (mail.erstellt_am ?? "") >= laeuftNochSeit) laeuftNoch = true;
      continue;
    }
    if (mail.status !== "gesendet") continue;
    const n = mail.nutzlast && typeof mail.nutzlast === "object" ? (mail.nutzlast as Record<string, unknown>) : {};
    const liste = Array.isArray(n.zugestellt)
      ? n.zugestellt.filter((x): x is string => typeof x === "string").map((a) => a.toLowerCase())
      : empfaenger.filter((a) => !imFehlertext(mail.fehler, a));
    for (const a of liste) {
      const original = gesucht.get(a);
      if (original) zugestellt.set(a, original);
    }
  }
  return { zugestellt: [...zugestellt.values()], laeuftNoch };
}
