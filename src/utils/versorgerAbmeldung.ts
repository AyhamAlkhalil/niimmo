/**
 * Versorger-An- und -Abmeldung nach einer Übergabe: Liste, Auswahl und Mailtext (17.12.2026).
 *
 * Bis dahin stand die Auswahl in einem zweiten Dialog über dem Übergabe-Dialog; der Abschluss
 * zeigte die Versorger nur mit leeren Kreisen als Status. Auf dem iPad (Übergabe am 15.12.2026,
 * Safari, Logs der Function) tippte der Nutzer auf diese Kreise — sie sahen aus wie Auswahlfelder,
 * taten aber nichts —, und der Knopf zum Dialog lag im Querformat unter der Fußleiste. Der Dialog
 * wurde nie geöffnet, keine Abmeldung ging hinaus (ebenso am 26. und 30.11.). Jetzt wird direkt im
 * Abschluss ausgewählt (components/dashboard/handover/VersorgerAbmeldung.tsx), die Regeln stehen hier.
 */
import { COMPANY } from "@/config/company";
import { anhangAusAntwort } from "./uebergabePdfGroesse";
import { mailadressen, versandAuswerten } from "./uebergabeMail";

export type VersorgerTyp = "strom" | "gas" | "wasser";

export interface VersorgerEintrag {
  typ: VersorgerTyp;
  label: string;
  name: string;
  email: string;
}

export const VERSORGER_TYPEN: readonly VersorgerTyp[] = ["strom", "gas", "wasser"];
export const VERSORGER_LABEL: Record<VersorgerTyp, string> = { strom: "Strom", gas: "Gas", wasser: "Wasser" };

/** Die Versorger eines Objekts aus den Spalten `versorger_<typ>_name/_email`; ohne Name und Adresse fehlt der Eintrag. */
export function versorgerAusObjekt(objekt: Partial<Record<`versorger_${VersorgerTyp}_${"name" | "email"}`, string | null>> | null | undefined): VersorgerEintrag[] {
  if (!objekt) return [];
  const liste: VersorgerEintrag[] = [];
  for (const typ of VERSORGER_TYPEN) {
    const name = objekt[`versorger_${typ}_name`] ?? "";
    const email = objekt[`versorger_${typ}_email`] ?? "";
    if (name || email) liste.push({ typ, label: VERSORGER_LABEL[typ], name, email });
  }
  return liste;
}

/** Hat jede hinterlegte Adresse dieses Versorgers die Mail schon? */
export function vollZugestellt(v: Pick<VersorgerEintrag, "email">, zugestellt: string[] | undefined): boolean {
  const schon = new Set((zugestellt ?? []).map((a) => a.toLowerCase()));
  const alle = mailadressen(v.email);
  return !!alle && alle.every((a) => schon.has(a.toLowerCase()));
}

/**
 * Nimmt einen neueren Versandstand von außen auf (nachträglicher Versand lädt das Mail-Protokoll nach
 * jedem Versuch neu): Zustellungen kommen nur hinzu, nie weg. `null`, wenn sich nichts ändert —
 * dann bleibt der Zustand unangetastet (keine Schleife bei jedem Rendern).
 */
export function zustellungenZusammenfuehren(
  vorher: Record<string, string[]>,
  dazu: Record<string, string[]> | undefined
): Record<string, string[]> | null {
  let neu: Record<string, string[]> | null = null;
  for (const [typ, adressen] of Object.entries(dazu ?? {})) {
    const alt = Object.prototype.hasOwnProperty.call(vorher, typ) ? vorher[typ] : [];
    const fehlend = adressen.filter((a, i) => !alt.some((b) => b.toLowerCase() === a.toLowerCase()) && adressen.findIndex((x) => x.toLowerCase() === a.toLowerCase()) === i);
    if (fehlend.length === 0) continue;
    neu = neu ?? { ...vorher };
    neu[typ] = [...alt, ...fehlend];
  }
  return neu;
}

/** Adressen für einen Versuch: nur die, die die Mail noch nicht haben; haben sie alle, ist es ein ausdrücklicher zweiter Versand. */
export function versandAdressen(v: Pick<VersorgerEintrag, "email">, zugestellt: string[] | undefined): string[] {
  const schon = (zugestellt ?? []).map((a) => a.toLowerCase());
  const alle = mailadressen(v.email) ?? [];
  const offen = alle.filter((a) => !schon.includes(a.toLowerCase()));
  return offen.length > 0 ? offen : alle;
}

export interface VersorgerZeile extends VersorgerEintrag {
  /** Mailadresse taugt für den Versand */
  gueltig: boolean;
  /** Angehakt — nur, wenn gültig */
  ausgewaehlt: boolean;
  /** Jede Adresse hat die Mail */
  erledigt: boolean;
  /** Zweite Zeile: Adresse oder, warum nicht versendet werden kann */
  adressText: string;
  adressArt: "ok" | "fehlt" | "ungueltig";
  /** Grund des letzten gescheiterten Versuchs, solange nicht erledigt */
  fehler: string | null;
  /** Der letzte Versuch endete ohne Antwort und ohne gesicherten Stand: nicht „gescheitert“, sondern unklar */
  unklar: boolean;
}

/** Was eine Zeile anzeigt — eine Regel für Auswahl, Status und Fehler (Test: versorgerAbmeldung.test.ts). */
export function versorgerZeilen(
  versorger: VersorgerEintrag[],
  auswahl: ReadonlySet<string>,
  zugestellt: Record<string, string[]>,
  fehler: Record<string, string> = {},
  unklar: ReadonlySet<string> = new Set()
): VersorgerZeile[] {
  return versorger.map((v) => {
    const gueltig = !!mailadressen(v.email);
    const erledigt = vollZugestellt(v, Object.prototype.hasOwnProperty.call(zugestellt, v.typ) ? zugestellt[v.typ] : undefined);
    const adressArt: VersorgerZeile["adressArt"] = gueltig ? "ok" : v.email.trim() ? "ungueltig" : "fehlt";
    return {
      ...v,
      gueltig,
      ausgewaehlt: gueltig && auswahl.has(v.typ),
      erledigt,
      adressArt,
      adressText:
        adressArt === "ok"
          ? v.email
          : adressArt === "fehlt"
            ? "Keine Mailadresse hinterlegt — beim Objekt unter Versorger eintragen"
            : `Ungültige Adresse „${v.email}“ — bitte beim Objekt korrigieren`,
      fehler: !erledigt && Object.prototype.hasOwnProperty.call(fehler, v.typ) ? fehler[v.typ] : null,
      unklar: !erledigt && Object.prototype.hasOwnProperty.call(fehler, v.typ) && unklar.has(v.typ),
    };
  });
}

/** Ergebnis von uebergabeMailSenden — hier nur als Form, damit diese Datei ohne Supabase-Client testbar bleibt */
export type VersandErgebnis =
  | { art: "antwort"; daten: unknown }
  | { art: "fehler"; text: string }
  | { art: "offen"; zugestellt: string[]; geprueft: boolean; laeuftNoch: boolean };

export interface VersorgerAusgang {
  /** ok: jede Adresse hat die Mail · fehler: sicher nicht (ganz oder teilweise) · unklar: Ausgang nicht gesichert */
  status: "ok" | "fehler" | "unklar";
  /** Adressen, die die Mail sicher haben */
  gesendet: string[];
  /** Grund für die Zeile, wenn nicht ok */
  text: string | null;
  ohneAnhang: boolean;
  anhangHinweis: string | null;
}

/**
 * Wertet einen Versand an einen Versorger aus (Review 17.12.2026). Ohne Antwort gilt, was laut
 * Mail-Protokoll zugestellt ist; ließ sich das nicht prüfen oder läuft der Versand vielleicht noch,
 * ist der Ausgang **unklar** — nie „nicht benachrichtigt, bitte erneut senden“, sonst geht die Mail
 * doppelt raus. Eine Antwort, die eine Adresse weder als versendet noch als gescheitert nennt, ist
 * ebenfalls unklar. `offenMeldung` ist offenText() aus lib/uebergabeMailSenden.
 */
export function versorgerAusgang(ergebnis: VersandErgebnis, adressen: string[], offenMeldung = ""): VersorgerAusgang {
  const ohne = { ohneAnhang: false, anhangHinweis: null };
  if (ergebnis.art === "fehler") return { status: "fehler", gesendet: [], text: ergebnis.text, ...ohne };
  const hat = (liste: string[], a: string) => liste.some((g) => g.toLowerCase() === a.toLowerCase());
  const liste = (xs: string[], gruende: Record<string, string> = {}) => xs.map((a) => (gruende[a] ? `${a} (${gruende[a]})` : a)).join(", ");
  if (ergebnis.art === "offen") {
    const gesendet = adressen.filter((a) => hat(ergebnis.zugestellt, a));
    const rest = adressen.filter((a) => !hat(gesendet, a));
    if (rest.length === 0) return { status: "ok", gesendet, text: null, ...ohne };
    const zusatz = gesendet.length > 0 ? `; an ${liste(gesendet)} zugestellt` : "";
    // Geprüft und nichts läuft mehr: laut Protokoll sicher nicht zugestellt
    const sicher = ergebnis.geprueft && !ergebnis.laeuftNoch;
    return {
      status: sicher ? "fehler" : "unklar",
      gesendet,
      text: `${sicher ? "nicht zugestellt an" : "Ausgang offen für"} ${liste(rest)} — ${offenMeldung}${zusatz}`.replace(/ — $/, ""),
      ...ohne,
    };
  }
  const auswertung = versandAuswerten(ergebnis.daten, adressen);
  const anhang = anhangAusAntwort(ergebnis.daten);
  const mitAnhang = { ohneAnhang: anhang.weggelassen, anhangHinweis: anhang.hinweis };
  const gesendet = adressen.filter((a) => hat(auswertung.gesendet, a));
  const gescheitert = adressen.filter((a) => !hat(gesendet, a) && hat(auswertung.fehlgeschlagen, a));
  const ungenannt = adressen.filter((a) => !hat(gesendet, a) && !hat(gescheitert, a));
  if (gescheitert.length === 0 && ungenannt.length === 0) return { status: "ok", gesendet, text: null, ...mitAnhang };
  const teile = [
    gescheitert.length > 0 ? `nicht zugestellt an ${liste(gescheitert, auswertung.gruende)}` : "",
    ungenannt.length > 0 ? `keine Rückmeldung zu ${liste(ungenannt)} — bitte im Mail-Protokoll nachsehen` : "",
    gesendet.length > 0 ? `an ${liste(gesendet)} zugestellt` : "",
  ].filter(Boolean);
  return { status: gescheitert.length === 0 ? "unklar" : "fehler", gesendet, text: teile.join("; "), ...mitAnhang };
}

/** Ein Tipp auf eine Zeile: an- oder abwählen. Ungültige Adressen lassen sich nicht wählen. */
export function auswahlUmschalten(auswahl: ReadonlySet<string>, zeile: Pick<VersorgerZeile, "typ" | "gueltig">): Set<string> {
  const neu = new Set(auswahl);
  if (neu.has(zeile.typ)) neu.delete(zeile.typ);
  else if (zeile.gueltig) neu.add(zeile.typ);
  return neu;
}

/** Text des Senden-Knopfs */
export function sendenText(anzahl: number, erneut: boolean): string {
  if (anzahl === 0) return "Keinen Versorger ausgewählt";
  return `${anzahl} E-Mail${anzahl > 1 ? "s" : ""} ${erneut ? "erneut " : ""}senden`;
}

export interface VersorgerMailAngaben {
  isEinzug: boolean;
  /** TT.MM.JJJJ */
  datum: string;
  adresse: string;
  einheitBezeichnung?: string;
  mieterName: string;
  zaehlerstand: string | undefined;
}

/** Betreff und Text der Mail an einen Versorger (unverändert aus dem bisherigen Dialog übernommen). */
export function versorgerMail(v: Pick<VersorgerEintrag, "label">, a: VersorgerMailAngaben): { betreff: string; text: string } {
  const aktion = a.isEinzug ? "Einzug" : "Auszug";
  const betreff = `${aktion}smeldung - ${a.adresse}${a.mieterName ? `, ${a.mieterName}` : ""}`;
  const text = `Sehr geehrte Damen und Herren,

hiermit teilen wir Ihnen mit, dass am ${a.datum} ein ${aktion} in folgender Wohnung stattgefunden hat:

Adresse: ${a.adresse}${a.einheitBezeichnung ? `, ${a.einheitBezeichnung}` : ""}
Mieter: ${a.mieterName}
Datum: ${a.datum}
Zählerstand ${v.label}: ${a.zaehlerstand || "nicht erfasst"}

Bitte nehmen Sie die ${a.isEinzug ? "Anmeldung" : "Abmeldung"} entsprechend vor.

Mit freundlichen Grüßen
${COMPANY.name}
${COMPANY.ansprechpartner.unterschrift}
${COMPANY.strasse}, ${COMPANY.plzOrt}
Tel. ${COMPANY.ansprechpartner.telefon}`;
  return { betreff, text };
}
