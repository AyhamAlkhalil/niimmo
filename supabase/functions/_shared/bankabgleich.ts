/**
 * Abgleich von Bankbuchungen (Kontoauszug-CSV) mit dem Bestand in `zahlungen` — eine Regel für alle:
 * process-payments (Duplikatprüfung vor der Zuordnung), die App (Übernahme und Prüfmodus ohne Speichern)
 * und das Prüfskript `scripts/bankabgleich-pruefen.ts`. Ohne Importe, damit Deno und Vitest die Datei laden.
 *
 * Warum (Untersuchung 17.12.2026, Bericht in docs/bankimport.md): Am 14.12.2026 wurden März 2026, beide
 * Halbjahre 2025 und Januar–November 2026 erneut importiert; 840 Buchungen galten als neu. Gut 780 davon
 * fehlten wirklich (Darlehens-Unterkonten und Konten, die frühere Exporte nicht enthielten, Randtage zwischen
 * zwei Exporten), aber rund 45 lagen schon im Bestand — nur anders geschrieben: Abschlusstexte
 * „ABSCHLUSS PER 30.03.2019“ statt „…2026“ oder Kurz- statt Langtext, Umlaute aus 2025 als Steuerzeichen
 * („Stra\x1fe“), führende Leerzeichen, „November+miete“ statt „November miete“, und früher
 * von Hand aufgeteilte Zahlungen ohne Marke. Die bisherige Prüfung verlangte in allen Stufen dieselbe IBAN und
 * denselben (nur getrimmten) Text und legte diese Buchungen ein zweites Mal an. Umgekehrt galt eine Buchung
 * mit gleichem Betrag, Text und Konto bis zu fünf Tage neben einer Bestandsbuchung still als vorhanden —
 * zwei echte Mieten mit gleichem Text am 28. und 2. gingen so über zwei Uploads hinweg verloren.
 *
 * Regeln:
 *   1. Jede Bestandsbuchung steht höchstens einer Dateizeile gegenüber, stärkere Stufen zuerst und über die
 *      ganze Datei (k gleiche Zeilen = k Buchungen; zwei gleiche Überweisungen am selben Tag bleiben zwei).
 *   2. Sicher vorhanden („vorhanden“) ist nur, was am selben Tag (oder Wertstellungstag), mit demselben Betrag,
 *      derselben IBAN und demselben Text in lockerer Schreibweise (Umlaut, Groß/klein, Satzzeichen,
 *      Leerraum) im Bestand oder als aufgeteilte Originalbuchung steht.
 *   3. „vorhanden_abweichend“: selber Tag und Betrag, eine einzige freie Bestandsbuchung, und entweder dieselbe
 *      IBAN mit ähnlichem Text oder ein langer, fast gleicher Text, wenn einer Seite die IBAN fehlt. Wird nicht
 *      neu angelegt, aber im Bericht mit Grund genannt. Zwei genannte, verschiedene IBANs sind nie sicher
 *      dieselbe Buchung (18.12.2026): Wandert eine Miete am selben Tag über zwei eigene Konten (…515 → …500 →
 *      …501), tragen beide Zugänge denselben Tag, Betrag und Text, aber eine andere Gegenseite.
 *   4. „unsicher“: gleicher Betrag und Text, aber anderer Tag (±5), oder mehrere gleich gute Kandidaten, oder
 *      gleicher Tag und Betrag mit kurzem/abweichendem Text. Nie still verworfen und nie still angelegt — die
 *      Prüfmaske zeigt sie, der Mensch entscheidet.
 *      Ebenso „unsicher“: Die Zeile ist die Summe mehrerer freier Bestandsbuchungen desselben Tages und Kontos —
 *      eine früher von Hand aufgeteilte Zahlung ohne Marke (Altbestand, 18.12.2026: 695 € = 595 + 80 + 20).
 *   5. Kennt beide Seiten das Auftragskonto (eigenes Konto der Zeile) und weicht es ab, ist es nicht dieselbe
 *      Buchung.
 */

export interface AbgleichBuchung {
  buchungsdatum: string;
  wertstellungsdatum?: string | null;
  betrag: number | string;
  iban?: string | null;
  verwendungszweck?: string | null;
  empfaengername?: string | null;
  /** Eigenes Konto, auf dem die Buchung steht (Spalte „IBAN Auftragskonto“/„Auftragskonto“); fehlt im Altbestand. */
  auftragskonto?: string | null;
}

export interface BestandsBuchung extends AbgleichBuchung {
  id: string;
  /** Teilzahlung einer Aufteilung (seit Migration 20261217100000); die Originalbuchung zählt über ihren Fingerabdruck. */
  aufteilung_id?: string | null;
}

/** Fingerabdruck einer aufgeteilten Originalbuchung (Tabelle zahlungen_aufteilungen). */
export interface AufteilungsBuchung extends AbgleichBuchung {
  id: string;
  teilzahlung_ids?: string[] | null;
}

export type AbgleichStatus = "vorhanden" | "vorhanden_abweichend" | "unsicher" | "neu";

export type AbgleichStufe =
  | "gleich"
  | "aufteilung"
  | "wertstellung"
  | "darstellung"
  | "iban_abweichend"
  | "datum_abweichend"
  | "teilsumme"
  | "mehrdeutig";

export interface ZeilenErgebnis {
  /** Position der Zeile in der übergebenen Liste. */
  index: number;
  status: AbgleichStatus;
  /** Die zugeordnete Bestandsbuchung (bei Aufteilung: die erste Teilzahlung), sonst null. */
  bestandId: string | null;
  stufe: AbgleichStufe | null;
  grund: string;
  /** Bei „unsicher“: die in Frage kommenden Bestandsbuchungen. */
  kandidaten: string[];
}

export interface BestandsBefund {
  id: string;
  buchungsdatum: string;
  betrag: number;
  /** „doppelt“: eine gleichartige Bestandsbuchung am selben Tag ist schon einer Dateizeile zugeordnet. */
  art: "doppelt" | "nur_im_bestand";
  /** Erster oder letzter Tag der Datei — ein Export am laufenden Tag enthält ihn oft nur zum Teil. */
  randtag: boolean;
}

export interface AbgleichErgebnis {
  zeilen: ZeilenErgebnis[];
  /** Bestandsbuchungen im Zeitraum der Datei, denen keine Dateizeile gegenübersteht. */
  bestand: BestandsBefund[];
  zeitraum: { von: string; bis: string } | null;
  zaehler: Record<AbgleichStatus, number>;
}

export interface AbgleichOptionen {
  /** Nur Stufe „gleich“ (und Aufteilung) — für die Nachprüfung unmittelbar vor dem Schreiben. */
  nurSicher?: boolean;
  /** Tage Abstand für „datum_abweichend“ (Vorgabe 5, wie die frühere Stufe 3). */
  toleranzTage?: number;
}

// ───────────────────────────── Normalisierung ─────────────────────────────

/** Betrag in Cent; „1250.5“, 1250.5 und „1250.50“ sind gleich. NaN bei Unlesbarem. */
export function betragCent(betrag: number | string | null | undefined): number {
  const n = typeof betrag === "number" ? betrag : Number(String(betrag ?? "").trim());
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** IBAN ohne Leerraum, groß. */
export function ibanNorm(iban: string | null | undefined): string {
  return (iban ?? "").replace(/\s+/g, "").toUpperCase();
}

const UMLAUTE: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss", Ä: "ae", Ö: "oe", Ü: "ue", ẞ: "ss" };

/**
 * Text in lockerer Schreibweise: Umlaute ausgeschrieben, Steuerzeichen entfernt (2025 standen ß/ü als
 * \x1f/\x04 im Bestand), nur Buchstaben und Ziffern, klein. „November+miete“ = „November miete“.
 */
export function textLocker(text: string | null | undefined): string {
  return (text ?? "")
    .normalize("NFC")
    .replace(/[äöüßÄÖÜẞ]/g, (z) => UMLAUTE[z] ?? z)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Wörter (Buchstaben/Ziffern, ab zwei Zeichen) als Skelett: Umlaute, ae/oe/ue/ss und Steuerzeichen fallen weg.
 * So gleicht „Stra\x1fe“ (2025 gespeichert) „Strasse“ und „Straße“, „R\x04ckzahlung“ „Rueckzahlung“ — nur für
 * die Ähnlichkeit, nie für die sichere Stufe.
 */
export function textWoerter(text: string | null | undefined): string[] {
  const vorbereitet = (text ?? "")
    .normalize("NFC")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .toLowerCase()
    .replace(/[äöüßẞ]/g, "")
    .replace(/ae|oe|ue|ss/g, "");
  return vorbereitet
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
}

/** Ähnlichkeit zweier Texte 0…1 (Dice über Wörter); ein Text als Anfang des anderen zählt als 1. */
export function textAehnlichkeit(a: string | null | undefined, b: string | null | undefined): number {
  const la = textLocker(a);
  const lb = textLocker(b);
  if (la === lb) return 1;
  if (la.length >= 8 && lb.length >= 8 && (la.startsWith(lb) || lb.startsWith(la))) return 1;
  const wa = textWoerter(a);
  const wb = textWoerter(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  const rest = [...wb];
  let gemeinsam = 0;
  for (const w of wa) {
    const i = rest.indexOf(w);
    if (i >= 0) {
      gemeinsam++;
      rest.splice(i, 1);
    }
  }
  return (2 * gemeinsam) / (wa.length + wb.length);
}

/** JJJJ-MM-TT um `tage` verschoben (UTC); null bei ungültigem Datum. */
export function tagVerschieben(iso: string, tage: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

function tageZwischen(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

/** Kalendertag aus einem Datums- oder Zeitstempelfeld der Datenbank. */
function tag(d: string | null | undefined): string {
  return (d ?? "").slice(0, 10);
}

/** Zeitraum (frühester bis spätester Buchungs- oder Wertstellungstag) einer Liste. */
export function zeitraumVon(zeilen: ReadonlyArray<AbgleichBuchung>): { von: string; bis: string } | null {
  const tage = zeilen
    .flatMap((z) => [tag(z.buchungsdatum), tag(z.wertstellungsdatum)])
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return tage.length > 0 ? { von: tage[0], bis: tage[tage.length - 1] } : null;
}

/**
 * Zeitraum, den der Bestand für einen Abgleich abdecken muss: Datei ± Toleranz. Wer den Bestand lädt
 * (process-payments, App, Skript), nimmt diesen Zeitraum — sonst fehlen Kandidaten der Randtage.
 */
export function bestandsZeitraum(
  zeilen: ReadonlyArray<AbgleichBuchung>,
  toleranzTage = 5
): { von: string; bis: string } | null {
  const z = zeitraumVon(zeilen);
  if (!z) return null;
  return { von: tagVerschieben(z.von, -toleranzTage) as string, bis: tagVerschieben(z.bis, toleranzTage) as string };
}

// ─────────────────────────────── Abgleich ────────────────────────────────

interface Vorbereitet {
  tag: string;
  wert: string;
  cent: number;
  iban: string;
  text: string;
  name: string;
  konto: string;
  roh: AbgleichBuchung;
}

function vorbereiten(b: AbgleichBuchung): Vorbereitet {
  return {
    tag: tag(b.buchungsdatum),
    wert: tag(b.wertstellungsdatum),
    cent: betragCent(b.betrag),
    iban: ibanNorm(b.iban),
    text: textLocker(b.verwendungszweck),
    name: textLocker(b.empfaengername),
    konto: ibanNorm(b.auftragskonto),
    roh: b,
  };
}

/** Beide Seiten kennen ihr Auftragskonto und es weicht ab: verschiedene Buchungen. */
function kontoWiderspricht(a: Vorbereitet, b: Vorbereitet): boolean {
  return a.konto !== "" && b.konto !== "" && a.konto !== b.konto;
}

/**
 * Nummern (ab drei Ziffern) des kürzeren Textes fehlen im längeren: Rechnung RE-1065 und RE-1069 am selben Tag
 * mit gleichem Betrag sind zwei Buchungen, auch wenn der übrige Text gleich ist. Ein Text ohne Nummern
 * widerspricht nicht („ABSCHLUSS PER 30.09.2026“ ist Anfang des Langtextes derselben Buchung).
 */
export function nummernWiderspruch(a: string | null | undefined, b: string | null | undefined): boolean {
  const nummern = (t: string | null | undefined) => new Set(((t ?? "").match(/\d{3,}/g) ?? []));
  const na = nummern(a);
  const nb = nummern(b);
  const [kurz, lang] = na.size <= nb.size ? [na, nb] : [nb, na];
  for (const n of kurz) if (!lang.has(n)) return true;
  return false;
}

/** Mindestens vier Wörter — kurze Texte wie „Miete“ unterscheiden zwei Zahler nicht. */
function langerText(b: AbgleichBuchung): boolean {
  return textWoerter(b.verwendungszweck).length >= 4;
}

const SPLIT_MARKE = /SPLIT_GROUP_\d+_/;

/** Teilzahlung: mit aufteilung_id oder (Altbestand vor dem 17.12.2026) mit SPLIT_GROUP-Markierung im Text. */
function istTeilzahlung(b: BestandsBuchung): boolean {
  return Boolean(b.aufteilung_id) || SPLIT_MARKE.test(b.verwendungszweck ?? "");
}

/** Zwei bis fünf Beträge, die zusammen genau `ziel` ergeben (Stellen in `cents`); null, wenn es keine gibt. */
function teilsumme(cents: readonly number[], ziel: number): number[] | null {
  const suche = (ab: number, rest: number, wahl: number[]): number[] | null => {
    if (rest === 0 && wahl.length >= 2) return wahl;
    if (wahl.length === 5) return null;
    for (let i = ab; i < cents.length; i++) {
      const treffer = suche(i + 1, rest - cents[i], [...wahl, i]);
      if (treffer) return treffer;
    }
    return null;
  };
  return suche(0, ziel, []);
}

/** Mehr freie Buchungen eines Kontos an einem Tag werden nicht auf Teilsummen durchsucht. */
const TEILSUMME_MAX_BUCHUNGEN = 15;

/**
 * Gleicht Dateizeilen mit dem Bestand ab. `bestand` muss mindestens `bestandsZeitraum(zeilen)` abdecken;
 * Zeilen außerhalb stören nicht. `aufteilungen` sind Fingerabdrücke aufgeteilter Originalbuchungen.
 */
export function gleicheAb(
  zeilen: ReadonlyArray<AbgleichBuchung>,
  bestand: ReadonlyArray<BestandsBuchung>,
  aufteilungen: ReadonlyArray<AufteilungsBuchung> = [],
  optionen: AbgleichOptionen = {}
): AbgleichErgebnis {
  const toleranz = optionen.toleranzTage ?? 5;
  const datei = zeilen.map(vorbereiten);
  // Teilzahlungen stehen nicht für einen Bankumsatz — den vertritt der Fingerabdruck der Aufteilung
  const best = bestand
    .filter((b) => !istTeilzahlung(b))
    .map((b) => ({ id: b.id, v: vorbereiten(b), quelle: "bestand" as const, kennung: b.id }));
  const geteilt = aufteilungen.map((a) => ({
    id: a.id,
    v: vorbereiten(a),
    quelle: "aufteilung" as const,
    kennung: a.teilzahlung_ids?.[0] ?? a.id,
  }));

  const ergebnis: Array<ZeilenErgebnis | null> = datei.map(() => null);
  const vergeben = new Set<string>();
  const vergebenGeteilt = new Set<string>();

  const setze = (i: number, e: Omit<ZeilenErgebnis, "index">) => {
    ergebnis[i] = { index: i, ...e };
  };
  const offen = () => datei.map((_, i) => i).filter((i) => ergebnis[i] === null);

  // Index des Bestands nach Betrag — alle Stufen verlangen denselben Betrag auf den Cent
  const nachBetrag = new Map<number, typeof best>();
  for (const b of best) {
    const liste = nachBetrag.get(b.v.cent);
    if (liste) liste.push(b);
    else nachBetrag.set(b.v.cent, [b]);
  }
  const freieMitBetrag = (cent: number) => (nachBetrag.get(cent) ?? []).filter((b) => !vergeben.has(b.id));

  // Stufe 1: gleicher Buchungstag, Betrag, IBAN, Text (locker); gleicher Name bevorzugt
  for (const i of offen()) {
    const z = datei[i];
    if (!Number.isFinite(z.cent)) continue;
    const kandidaten = freieMitBetrag(z.cent).filter(
      (b) => b.v.tag === z.tag && b.v.iban === z.iban && b.v.text === z.text && !kontoWiderspricht(z, b.v)
    );
    const treffer = kandidaten.find((b) => b.v.name === z.name) ?? kandidaten[0];
    if (treffer) {
      vergeben.add(treffer.id);
      setze(i, { status: "vorhanden", bestandId: treffer.id, stufe: "gleich", grund: "gleiche Buchung im Bestand", kandidaten: [] });
    }
  }

  // Stufe 2: aufgeteilte Originalbuchung (Original gelöscht, Teilzahlungen mit anderem Betrag)
  for (const i of offen()) {
    const z = datei[i];
    const treffer = geteilt.find(
      (a) =>
        !vergebenGeteilt.has(a.id) &&
        a.v.cent === z.cent &&
        (a.v.tag === z.tag || (z.wert !== "" && a.v.tag === z.wert)) &&
        a.v.iban === z.iban &&
        a.v.text === z.text
    );
    if (treffer) {
      vergebenGeteilt.add(treffer.id);
      setze(i, { status: "vorhanden", bestandId: treffer.kennung, stufe: "aufteilung", grund: "schon aufgeteilt im Bestand", kandidaten: [] });
    }
  }

  // Stufe 3: Bestand trägt den Wertstellungstag als Buchungstag
  for (const i of offen()) {
    const z = datei[i];
    if (!z.wert || z.wert === z.tag) continue;
    const treffer = freieMitBetrag(z.cent).find(
      (b) => b.v.tag === z.wert && b.v.iban === z.iban && b.v.text === z.text && !kontoWiderspricht(z, b.v)
    );
    if (treffer) {
      vergeben.add(treffer.id);
      setze(i, { status: "vorhanden", bestandId: treffer.id, stufe: "wertstellung", grund: "im Bestand mit dem Wertstellungstag", kandidaten: [] });
    }
  }

  if (!optionen.nurSicher) {
    // Stufe 4: gleicher Tag und Betrag, Darstellung weicht ab. Eindeutig nur, wenn genau eine freie
    // Bestandsbuchung und genau eine offene Dateizeile dieses Tages und Betrags übrig sind.
    const offeneGruppe = new Map<string, number[]>();
    for (const i of offen()) {
      const schluessel = `${datei[i].tag}|${datei[i].cent}`;
      const liste = offeneGruppe.get(schluessel);
      if (liste) liste.push(i);
      else offeneGruppe.set(schluessel, [i]);
    }
    for (const [, gruppe] of offeneGruppe) {
      const z0 = datei[gruppe[0]];
      if (!Number.isFinite(z0.cent)) continue;
      const frei = freieMitBetrag(z0.cent).filter((b) => b.v.tag === z0.tag);
      if (frei.length === 0) continue;
      for (const i of gruppe) {
        const z = datei[i];
        const passend = frei
          .filter((b) => !vergeben.has(b.id) && !kontoWiderspricht(z, b.v))
          .map((b) => ({ b, aehnlich: textAehnlichkeit(z.roh.verwendungszweck, b.v.roh.verwendungszweck) }));
        if (passend.length === 0) continue;
        const eindeutig = passend.length === 1 && gruppe.length === 1;
        const [k] = passend.sort((x, y) => y.aehnlich - x.aehnlich);
        const gleicheIban = k.b.v.iban === z.iban;
        // Gleiches Konto, anderer Name: z. B. ein Amt, das für mehrere Mieter am selben Tag denselben Betrag zahlt —
        // nie still als vorhanden (Review 17.12.2026). Ein leerer Text genügt nur mit gleichem, genanntem Zahler.
        const nameA = textLocker(z.roh.empfaengername);
        const nameB = textLocker(k.b.v.roh.empfaengername);
        const namePasst = nameA === "" || nameB === "" || textAehnlichkeit(z.roh.empfaengername, k.b.v.roh.empfaengername) >= 0.5;
        const leerMitGleichemZahler = (z.text === "" || k.b.v.text === "") && nameA !== "" && nameA === nameB;
        const sicher =
          eindeutig &&
          !nummernWiderspruch(z.roh.verwendungszweck, k.b.v.roh.verwendungszweck) &&
          ((gleicheIban && namePasst && (z.iban !== "" || k.aehnlich >= 0.5) && (k.aehnlich >= 0.5 || leerMitGleichemZahler)) ||
            (!gleicheIban && (z.iban === "" || k.b.v.iban === "") && k.aehnlich >= 0.8 && langerText(z.roh) && langerText(k.b.v.roh)));
        if (sicher) {
          vergeben.add(k.b.id);
          setze(i, {
            status: "vorhanden_abweichend",
            bestandId: k.b.id,
            stufe: gleicheIban ? "darstellung" : "iban_abweichend",
            grund: gleicheIban
              ? "gleicher Tag, Betrag und Konto; Text im Bestand anders geschrieben"
              : "gleicher Tag, Betrag und Text; nur eine Seite nennt eine IBAN",
            kandidaten: [],
          });
        } else if (k.aehnlich >= 0.5 || gleicheIban) {
          setze(i, {
            status: "unsicher",
            bestandId: null,
            stufe: eindeutig ? (gleicheIban ? "darstellung" : "iban_abweichend") : "mehrdeutig",
            grund: eindeutig
              ? "gleicher Tag und Betrag, Text oder Konto weicht ab — bitte prüfen"
              : "mehrere Buchungen mit gleichem Tag und Betrag — bitte prüfen",
            kandidaten: passend.map((p) => p.b.id),
          });
        }
      }
    }

    // Stufe 4b: Summe mehrerer freier Bestandsbuchungen desselben Tages und Kontos — von Hand aufgeteilt, bevor
    // es aufteilung_id und Marke gab. Ohne diese Stufe legte der Reimport die Originalzahlung zusätzlich an.
    const nachTagUndKonto = new Map<string, typeof best>();
    for (const b of best) {
      if (vergeben.has(b.id) || b.v.iban === "" || !Number.isFinite(b.v.cent) || b.v.cent === 0) continue;
      const schluessel = `${b.v.tag}|${b.v.iban}|${Math.sign(b.v.cent)}`;
      const liste = nachTagUndKonto.get(schluessel);
      if (liste) liste.push(b);
      else nachTagUndKonto.set(schluessel, [b]);
    }
    for (const i of offen()) {
      const z = datei[i];
      if (z.iban === "" || !Number.isFinite(z.cent) || z.cent === 0) continue;
      const teile = (nachTagUndKonto.get(`${z.tag}|${z.iban}|${Math.sign(z.cent)}`) ?? []).filter((b) => !kontoWiderspricht(z, b.v));
      if (teile.length < 2 || teile.length > TEILSUMME_MAX_BUCHUNGEN) continue;
      const wahl = teilsumme(teile.map((b) => b.v.cent), z.cent);
      if (!wahl) continue;
      setze(i, {
        status: "unsicher",
        bestandId: null,
        stufe: "teilsumme",
        grund: `Summe von ${wahl.length} Buchungen desselben Tages und Kontos im Bestand — früher aufgeteilt?`,
        kandidaten: wahl.map((n) => teile[n].id),
      });
    }

    // Stufe 5: gleicher Betrag, IBAN und Text, aber anderer Tag — nie still als vorhanden
    for (const i of offen()) {
      const z = datei[i];
      const kandidaten = freieMitBetrag(z.cent).filter(
        (b) =>
          b.v.iban === z.iban &&
          b.v.text === z.text &&
          Math.abs(tageZwischen(b.v.tag, z.tag)) <= toleranz &&
          !kontoWiderspricht(z, b.v)
      );
      if (kandidaten.length > 0) {
        setze(i, {
          status: "unsicher",
          bestandId: null,
          stufe: "datum_abweichend",
          grund: `gleicher Betrag, Text und Konto im Bestand am ${kandidaten.map((k) => k.v.tag).join(", ")} — dieselbe Buchung oder eine zweite?`,
          kandidaten: kandidaten.map((k) => k.id),
        });
      }
    }
  }

  const zeilenErgebnis: ZeilenErgebnis[] = ergebnis.map(
    (e, i) => e ?? { index: i, status: "neu", bestandId: null, stufe: null, grund: "nicht im Bestand", kandidaten: [] }
  );

  // Bestand im Zeitraum der Datei ohne Gegenüber. Aufteilungs-Teilzahlungen gehören zu ihrer Originalbuchung.
  const zeitraum = zeitraumVon(zeilen);
  const befunde: BestandsBefund[] = [];
  if (zeitraum) {
    const zugeordnet = best.filter((b) => vergeben.has(b.id));
    for (const b of best) {
      if (vergeben.has(b.id)) continue;
      if (b.v.tag < zeitraum.von || b.v.tag > zeitraum.bis) continue;
      if (zeilenErgebnis.some((e) => e.kandidaten.includes(b.id))) continue;
      const doppelt = zugeordnet.some(
        (a) => a.v.tag === b.v.tag && a.v.cent === b.v.cent && a.v.iban === b.v.iban && a.v.text === b.v.text
      );
      befunde.push({
        id: b.id,
        buchungsdatum: b.v.tag,
        betrag: b.v.cent / 100,
        art: doppelt ? "doppelt" : "nur_im_bestand",
        randtag: b.v.tag === zeitraum.von || b.v.tag === zeitraum.bis,
      });
    }
  }

  const zaehler: Record<AbgleichStatus, number> = { vorhanden: 0, vorhanden_abweichend: 0, unsicher: 0, neu: 0 };
  for (const e of zeilenErgebnis) zaehler[e.status]++;
  return { zeilen: zeilenErgebnis, bestand: befunde, zeitraum, zaehler };
}

// ───────────────────────────── Importschlüssel ─────────────────────────────

/**
 * Schlüssel einer importierten Buchung für den eindeutigen Index `zahlungen.import_schluessel`:
 * SHA-256 über Tag, Cent, IBAN, Text und Name (locker) und Auftragskonto, dazu die laufende Nummer unter
 * gleichen Zeilen derselben Datei. Zwei gleiche Überweisungen am selben Tag tragen #1 und #2; ein späterer,
 * überlappender Auszug erzeugt dieselben Schlüssel, und die Datenbank weist die Wiederholung ab — auch wenn
 * zwei Übernahmen gleichzeitig laufen.
 */
export async function importSchluessel(b: AbgleichBuchung, laufendeNummer: number): Promise<string> {
  const v = vorbereiten(b);
  const roh = [v.tag, String(v.cent), v.iban, v.text, v.name, v.konto, String(laufendeNummer)].join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(roh));
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Laufende Nummer je Zeile unter gleichen Zeilen (gleicher Schlüssel ohne Nummer), in Dateireihenfolge. */
export function laufendeNummern(zeilen: ReadonlyArray<AbgleichBuchung>): number[] {
  const gesehen = new Map<string, number>();
  return zeilen.map((z) => {
    const v = vorbereiten(z);
    const k = [v.tag, v.cent, v.iban, v.text, v.name, v.konto].join("|");
    const n = (gesehen.get(k) ?? 0) + 1;
    gesehen.set(k, n);
    return n;
  });
}

/** SHA-256 (hex) über die Bytes einer Datei — erkennt, dass dieselbe Datei schon einmal übernommen wurde. */
export async function dateiPruefsumme(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
}

// ─────────────────────────── Umbuchungen der Gruppe ───────────────────────────

/**
 * Buchung, die die Bank selbst erzeugt: Rechnungsabschluss („ABSCHLUSS PER …“) und Ausgleich eines Darlehenskontos
 * („ZU LASTEN IBAN …“, „ABSCHLUSSUMBUCHUNG“). Nie die Zahlung eines Mieters. Der Text muss damit beginnen; im
 * Verwendungszweck einer Überweisung zählt er nicht.
 *
 * Warum (19.12.2026): Am 02.10.2026 wurde die monatliche Umbuchung über 1.170,13 € als Miete an einen Vertrag
 * gebucht — das Gegenkonto war in der Datei kein Auftragskonto, also entschied der Zuordnungsvorschlag.
 */
export function istKontoabschluss(b: AbgleichBuchung): boolean {
  return /^\s*(zu\s+lasten\s+iban\b|abschluss\s+per\s+\d)/i.test(b.verwendungszweck ?? "")
    || /^\s*abschlussumbuchung\s*$/i.test(b.empfaengername ?? "");
}

/**
 * Umbuchung zwischen eigenen Konten oder Gesellschaften der NiImmo Gruppe (Wohnungsbau, Projektentwicklung,
 * Holding, Bau): Gegen-IBAN ist ein Auftragskonto derselben Datei, oder die Gegenseite heißt „NiImmo …“.
 *
 * Warum (17.12.2026): Der Reimport vom 14.12.2026 legte 23 Weiterleitungen zwischen den Gesellschaften als
 * Miete und 16 als Kaution mit Mietvertrag an — darunter Abgänge von −15,34 € bis −1.545 € („Mietzahlung
 * Januar 2025 …“ an die Wohnungsbau). Eine Abbuchung als Miete senkt das Gezahlte des Mieters, ihr Rückstand
 * stieg ohne eigenes Zutun. Solche Zeilen bekommen keinen Vertrag vorgeschlagen.
 */
export function istGruppenUmbuchung(b: AbgleichBuchung, eigeneKonten: ReadonlySet<string>): boolean {
  const gegen = ibanNorm(b.iban);
  if (gegen && eigeneKonten.has(gegen)) return true;
  if (istKontoabschluss(b)) return true;
  return /^niimmo\b/.test(textWoerter(b.empfaengername).join(" "));
}

/** Auftragskonten einer Datei (normalisiert) — die eigenen Konten, zwischen denen umgebucht wird. */
export function eigeneKontenVon(zeilen: ReadonlyArray<AbgleichBuchung>): Set<string> {
  return new Set(zeilen.map((z) => ibanNorm(z.auftragskonto)).filter(Boolean));
}
