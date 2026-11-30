/**
 * Größe des Übergabeprotokolls für Speicher und Mailversand (Abnahmeprüfung 30.11.2026, Abschnitt 6).
 *
 * Bis dahin hatte das Protokoll-PDF keine Grenze: Ab rund 30 Fotos lag es über der Upload-Grenze des Speichers, und
 * „Speichern“ scheiterte ohne klare Ursache. Als Mail ging ein Protokoll von 26 MB mit gut 35 MB hinaus (Base64 macht
 * jeden Anhang ein Drittel größer) — viele Postfächer weisen das ab, die App zeigte trotzdem „zugestellt“.
 *
 * Ohne Importe: Die App (Vite) und `send-uebergabe-email` (Deno) rechnen mit denselben Grenzen und Texten.
 */

const MB = 1024 * 1024;

/**
 * Upload-Grenze des Speichers: Der Bucket `dokumente` hat keine eigene (`file_size_limit` null, live am 30.11.2026),
 * es gilt die des Projekts von 50 MB.
 */
export const PROTOKOLL_UPLOAD_GRENZE_BYTES = 50 * MB;

/**
 * Ab hier warnt die App vor dem Mailversand: Aus 15 MB PDF werden mit Base64 rund 20 MB Mail — bei dieser Größe
 * beginnen die Grenzen verbreiteter Postfächer (20–25 MB je Mail).
 */
export const MAIL_ANHANG_WARNUNG_BYTES = 15 * MB;

/**
 * Ab hier geht das Protokoll nicht mehr als Anhang hinaus: 20 MB PDF sind rund 27 MB Mail und damit über den
 * 25 MB, die die meisten Postfächer annehmen. Eine abgewiesene Mail käme erst Stunden später als Rückläufer im
 * Absenderpostfach an — die App sähe davon nichts.
 */
export const MAIL_ANHANG_GRENZE_BYTES = 20 * MB;

/** „23,4 MB“ — eine Nachkommastelle, deutsches Komma. */
export function megabyteText(bytes: number): string {
  const mb = Math.max(0, bytes) / MB;
  return `${mb.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

export type MailAnhangStufe = 'ok' | 'warnung' | 'ohne_anhang';

/** Wie das Protokoll als Mailanhang behandelt wird. Unbekannte Größe gilt als unauffällig — der Server misst nach. */
export function mailAnhangStufe(bytes: number | null | undefined): MailAnhangStufe {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return 'ok';
  if (bytes >= MAIL_ANHANG_GRENZE_BYTES) return 'ohne_anhang';
  if (bytes >= MAIL_ANHANG_WARNUNG_BYTES) return 'warnung';
  return 'ok';
}

/** Hinweis für die Verwaltung vor dem Versand; null, wenn die Größe unauffällig ist. */
export function mailAnhangHinweis(bytes: number | null | undefined): string | null {
  const stufe = mailAnhangStufe(bytes);
  if (stufe === 'ok') return null;
  const groesse = megabyteText(bytes as number);
  if (stufe === 'warnung') {
    return `Das Protokoll ist ${groesse} groß. Als Mailanhang wird es rund ein Drittel größer, und manche Postfächer nehmen Mails ab etwa 20 MB nicht an — eine abgewiesene Mail meldet erst später der Mailserver. Bei Zweifeln das PDF herunterladen und auf anderem Weg übergeben.`;
  }
  return `Das Protokoll ist ${groesse} groß und damit zu groß für den Mailversand (ab ${megabyteText(MAIL_ANHANG_GRENZE_BYTES)}). Die Mail geht ohne Anhang hinaus, mit dem Hinweis, dass das Protokoll gesondert übermittelt wird. Bitte das PDF herunterladen und auf anderem Weg übergeben, z. B. ausgedruckt.`;
}

/**
 * Hinweis an der Spitze einer Mail, der das Protokoll nicht beiliegt.
 *
 * Warum kein Download-Link: Das Protokoll trägt Namen, Zählerstände und Fotos aus der Wohnung. Ein Link ist ohne
 * Anmeldung abrufbar, lässt sich weiterleiten und geht auch an Dritte (Versorger); ein kurzlebiger Link belegt den
 * Zugang nicht, ein langlebiger widerspräche der Datensparsamkeit (Art. 5 Abs. 1 lit. c, Art. 32 DSGVO). Die Mail
 * darf aber auch nicht behaupten, was nicht stimmt: Der vorgeschlagene Text sagt „im Anhang“ — deshalb steht der
 * Hinweis vor dem Text und nennt den Weg, auf dem das Protokoll kommt.
 */
export function mailHinweisOhneAnhang(bytes: number, anVersorger = false): string {
  const vorab = `Hinweis vorab: Das Übergabeprotokoll liegt dieser E-Mail nicht bei, anders als im folgenden Text angegeben. Es ist mit ${megabyteText(bytes)} zu groß für den Versand per E-Mail.`;
  // Versorger brauchen die Zählerstände, die im Text stehen — das Protokoll nur auf Nachfrage. Dem Mieter steht es zu.
  return anVersorger
    ? `${vorab} Die Zählerstände stehen in dieser Nachricht; das Protokoll ist in unserer Verwaltung abgelegt, und wir senden es Ihnen auf Anfrage gesondert zu.`
    : `${vorab} Es ist in unserer Verwaltung abgelegt und wird Ihnen gesondert übermittelt; auf Wunsch senden wir es Ihnen ausgedruckt zu.`;
}

/** Geht ein Versand nur an Versorger (Rollen aus send-uebergabe-email), ohne einen Mieter? */
export function nurAnVersorger(rollen: ReadonlyArray<{ rolle: string }>): boolean {
  const versorger = new Set(['strom', 'gas', 'wasser']);
  return rollen.some((r) => versorger.has(r.rolle)) && !rollen.some((r) => r.rolle === 'mieter');
}

/** Eine Adresse aus `info.accepted`/`info.rejected` von nodemailer: Text oder `{ address }`. */
function adresseVon(eintrag: unknown): string | null {
  if (typeof eintrag === 'string') return eintrag;
  const address = (eintrag as { address?: unknown } | null)?.address;
  return typeof address === 'string' ? address : null;
}

/**
 * Hat der Mailserver die Mail für diese Adresse angenommen? `sendMail` wirft nicht, wenn der Server einen Empfänger
 * per RCPT ablehnt und andere annimmt — die Ablehnung steht dann nur in `info.rejected` (Abnahmeprüfung 30.11.2026:
 * „die App zeigt zugestellt“). Je Mail geht hier genau eine Adresse hinaus; eine leere `accepted`-Liste heißt also
 * ebenfalls: nicht angenommen. „Angenommen“ ist nicht „im Postfach“ — einen späteren Rückläufer sieht die Function nie.
 */
export function zustellErgebnis(info: unknown, adresse: string): { angenommen: boolean; grund: string | null } {
  const i = (info ?? {}) as { accepted?: unknown; rejected?: unknown; rejectedErrors?: unknown };
  const klein = adresse.trim().toLowerCase();
  const abgelehnt = Array.isArray(i.rejected) ? i.rejected.map(adresseVon).filter((a): a is string => !!a) : [];
  if (abgelehnt.some((a) => a.trim().toLowerCase() === klein)) {
    const fehler = Array.isArray(i.rejectedErrors) ? (i.rejectedErrors[0] as { response?: unknown; message?: unknown } | undefined) : undefined;
    const grund = typeof fehler?.response === 'string' ? fehler.response : typeof fehler?.message === 'string' ? fehler.message : null;
    return { angenommen: false, grund: grund ?? 'Empfänger vom Mailserver abgelehnt' };
  }
  if (Array.isArray(i.accepted) && i.accepted.length === 0) {
    return { angenommen: false, grund: 'Mailserver hat keinen Empfänger angenommen' };
  }
  return { angenommen: true, grund: null };
}
