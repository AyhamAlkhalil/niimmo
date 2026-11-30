import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { dienstSchluessel, oeffentlicherSchluessel } from '../_shared/schluessel.ts';

const ALLOWED_ORIGINS = [
  'https://immobilien-blick-dashboard.lovable.app',
  'https://id-preview--8e9e2f9b-7950-413f-adfd-90b0d2663ae1.lovable.app',
  'https://dashboard.niimmo.de',
];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
  };
}

// BG-Zahlung IBAN (Jobcenter/Sozialamt - immer gleiche IBAN vom Staat)
const BG_ZAHLUNG_IBAN = "DE94760000000076001601";

// IBANs werden nur in dieser Form verglichen. Bankkonten am Vertrag sind von Hand erfasst und
// tragen mitunter Gruppen-Leerzeichen, die Bank liefert die IBAN ohne. Bis zum 27.10.2026 landete
// deshalb die Stellplatzmiete eines Mieters jeden Monat bei seiner Wohnung, weil nur deren Vertrag
// die IBAN zeichengenau trug.
function normalisiereIban(iban: string | null | undefined): string {
  return (iban ?? "").replace(/\s+/g, "").toUpperCase();
}

// ============= ROBUSTER BETRAGSPARSER =============

/**
 * Parst Beträge aus deutschen und englischen Formaten:
 * "1.250,00" → 1250.00  (DE mit Tausender)
 * "1,250.00" → 1250.00  (EN mit Tausender)
 * "1250,50"  → 1250.50  (DE ohne Tausender)
 * "1250.50"  → 1250.50  (EN ohne Tausender)
 * "5000 00"  → 5000.00  (Leerzeichen als Dezimal)
 * "-1.250,00"→ -1250.00 (Negativ)
 * "1.250,00-"→ -1250.00 (Negativ hinten)
 */
function parseAmount(raw: string | number): number {
  if (typeof raw === "number") return raw;
  if (!raw || typeof raw !== "string") return 0;

  let s = raw.trim();

  // Vorzeichen erkennen (vorne oder hinten)
  let negative = false;
  if (s.startsWith("-")) { negative = true; s = s.substring(1).trim(); }
  else if (s.endsWith("-")) { negative = true; s = s.slice(0, -1).trim(); }

  // Leerzeichen als Dezimaltrenner erkennen: "5000 00" → "5000.00"
  const spaceDecimalMatch = s.match(/^(\d+)\s(\d{2})$/);
  if (spaceDecimalMatch) {
    const val = parseFloat(`${spaceDecimalMatch[1]}.${spaceDecimalMatch[2]}`);
    return negative ? -val : val;
  }

  // Alle Leerzeichen entfernen
  s = s.replace(/\s/g, "");

  // Bestimme ob Komma oder Punkt der Dezimaltrenner ist
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");

  if (lastComma > lastDot) {
    // Komma ist Dezimaltrenner (DE-Format): "1.250,00" oder "250,50"
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    // Punkt ist Dezimaltrenner (EN-Format): "1,250.00" oder "250.50"
    s = s.replace(/,/g, "");
  } else {
    // Nur eines oder keines vorhanden
    s = s.replace(",", ".");
  }

  const val = parseFloat(s);
  if (isNaN(val)) return 0;
  return negative ? -val : val;
}

// ============= HASH-BASIERTE DUPLIKATERKENNUNG =============

async function computePaymentHash(payment: Payment): Promise<string> {
  const raw = [
    payment.buchungsdatum || "",
    String(payment.betrag),
    (payment.iban || "").trim(),
    (payment.verwendungszweck || "").trim(),
    (payment.empfaengername || "").trim()
  ].join("|");

  const encoder = new TextEncoder();
  const data = encoder.encode(raw);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}

// ============= AUFGETEILTE ZAHLUNGEN =============
//
// Abnahmeprüfung 30.11.2026 (3.5, befundliste.md:151): Beim Aufteilen (PaymentSplitModal) wird die Originalbuchung
// gelöscht, die Teilzahlungen tragen andere Beträge. Alle Duplikatstufen unten suchen nach gleichem Betrag — ein
// späterer, überlappender Kontoauszug legte die Originalbuchung deshalb ein zweites Mal an. Seit Migration
// 20261130130100 steht ihr Fingerabdruck in zahlungen_aufteilungen; eine Buchung, die dazu passt, gilt als
// vorhanden. Ohne Eintrag (oder solange die Tabelle fehlt) bleibt alles wie bisher.

interface Aufteilung {
  id: string;
  buchungsdatum: string;
  betrag: number | string;
  iban: string | null;
  verwendungszweck: string | null;
  empfaengername: string | null;
  teilzahlung_ids: string[] | null;
}

/** JJJJ-MM-TT um `tage` verschoben (UTC), null bei ungültigem Datum. */
function tagVerschieben(iso: string, tage: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/** Die Tabelle gibt es noch nicht (Function vor der Migration live) — dann wie bisher ohne diesen Abgleich. */
function aufteilungenFehlen(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" ||
    (/zahlungen_aufteilungen/.test(error.message ?? "") && /does not exist|schema cache/.test(error.message ?? ""));
}

/**
 * Fingerabdrücke aufgeteilter Buchungen im Zeitraum des Uploads (±5 Tage wie die Duplikatstufe 3), seitenweise.
 * null: Tabelle fehlt. Ein anderer Fehler bricht ab — ohne Bestand gälte jede aufgeteilte Buchung als neu.
 */
async function ladeAufteilungen(supabase: any, payments: Payment[]): Promise<Aufteilung[] | null> {
  const tage = payments
    .flatMap((p) => [p.buchungsdatum, p.wertstellungsdatum])
    .filter((d): d is string => typeof d === "string" && tagVerschieben(d, 0) !== null)
    .sort();
  if (tage.length === 0) return [];
  const von = tagVerschieben(tage[0], -5) as string;
  const bis = tagVerschieben(tage[tage.length - 1], 5) as string;
  const SEITE = 1000;
  const zeilen: Aufteilung[] = [];
  for (let start = 0; ; start += SEITE) {
    const { data, error } = await supabase
      .from("zahlungen_aufteilungen")
      .select("id, buchungsdatum, betrag, iban, verwendungszweck, empfaengername, teilzahlung_ids")
      .gte("buchungsdatum", von)
      .lte("buchungsdatum", bis)
      .order("id")
      .range(start, start + SEITE - 1);
    if (error) {
      if (aufteilungenFehlen(error)) {
        console.warn("zahlungen_aufteilungen fehlt — aufgeteilte Zahlungen werden nicht abgeglichen");
        return null;
      }
      console.error("Aufteilungen nicht geladen:", error);
      throw new Error("Aufgeteilte Zahlungen für die Duplikatprüfung konnten nicht geladen werden");
    }
    const seite = (data as Aufteilung[]) ?? [];
    zeilen.push(...seite);
    if (seite.length < SEITE) break;
  }
  return zeilen;
}

/**
 * Aufgeteilte Originalbuchungen, die zu einer Importzeile passen — in denselben Stufen wie der Bestand: 1 = gleicher
 * Tag per Hash (aus den gespeicherten Feldern, wie bei Bestandsbuchungen), 2 = gleicher Tag per IBAN/Text, 3 = ±5 Tage
 * per IBAN/Text. Als Kennung dient die erste Teilzahlung (eine echte Zahlung; nach dem Aufheben mit abweichender
 * Summe die zusammengeführte Zahlung), sonst die Aufteilung selbst.
 */
async function aufgeteilteTreffer(
  payment: Payment,
  hash: string,
  aufteilungen: Aufteilung[]
): Promise<{ treffer: string[]; stufe: number }> {
  const gleicherBetrag = aufteilungen.filter((a) => Math.abs(Number(a.betrag) - payment.betrag) < 0.005);
  if (gleicherBetrag.length === 0) return { treffer: [], stufe: 3 };
  const tage = new Set([payment.buchungsdatum, payment.wertstellungsdatum].filter(Boolean) as string[]);
  const iban = payment.iban?.trim() || "";
  const verwendungszweck = payment.verwendungszweck?.trim() || "";
  const kennung = (a: Aufteilung) => a.teilzahlung_ids?.[0] ?? a.id;
  const gleicherText = (a: Aufteilung) =>
    (a.iban ?? "").trim() === iban && (a.verwendungszweck ?? "").trim() === verwendungszweck;

  const stufe1: string[] = [];
  for (const a of gleicherBetrag.filter((x) => tage.has(x.buchungsdatum))) {
    const h = await computePaymentHash({
      buchungsdatum: a.buchungsdatum,
      betrag: payment.betrag,
      iban: (a.iban ?? "").trim(),
      verwendungszweck: (a.verwendungszweck ?? "").trim(),
      empfaengername: (a.empfaengername ?? "").trim(),
    });
    if (h === hash) stufe1.push(kennung(a));
  }
  if (stufe1.length > 0) return { treffer: stufe1, stufe: 1 };

  const stufe2 = gleicherBetrag.filter((a) => tage.has(a.buchungsdatum) && gleicherText(a)).map(kennung);
  if (stufe2.length > 0) return { treffer: stufe2, stufe: 2 };

  const von = tagVerschieben(payment.buchungsdatum, -5);
  const bis = tagVerschieben(payment.buchungsdatum, 5);
  const stufe3 = von && bis
    ? gleicherBetrag.filter((a) => a.buchungsdatum >= von && a.buchungsdatum <= bis && gleicherText(a)).map(kennung)
    : [];
  return { treffer: stufe3, stufe: 3 };
}

// ============= INTERFACES =============

interface Payment {
  buchungsdatum: string;
  wertstellungsdatum?: string;
  betrag: number;
  iban: string;
  verwendungszweck: string;
  empfaengername?: string;
}

interface ProcessedPayment extends Payment {
  mietvertrag_id: string | null;
  kategorie: string;
  zuordnungsgrund: string;
  confidence: number;
  selected?: boolean; // For UI checkbox state
}

interface ContractInfo {
  id: string;
  mieter: string;
  mieterNamen: string[]; // Array of individual names for fuzzy matching
  gesamtmiete: number;
  kaution: number | null;
  /** Bereits gezahlte Kaution (mietvertrag.kaution_ist, per Trigger aus den Kautionszahlungen) */
  kautionIst: number | null;
  iban: string | null;
  weitere_iban: string | null;
  verwendungszweck: string[] | null;
  immobilie: string;
  etage: string | null;
  status: string;
  start_datum: string | null;
  ende_datum: string | null;
  // Je Mieter die id und die Schreibweisen von Vor- und Nachname (namensVarianten, erste = Original).
  // Dient nur dem Abgleich (verbundene Vertraege, voller Name im Text) und geht nicht an die KI.
  mieterPersonen: { id: string | null; vornamen: string[]; nachnamen: string[] }[];
}

interface NichtmieteRegel {
  id: string;
  regel_typ: "empfaenger_contains" | "empfaenger_equals" | "iban_equals" | "verwendungszweck_contains";
  wert: string;
  beschreibung: string | null;
  aktiv: boolean;
}

interface SonderfallRegel {
  id: string;
  name: string;
  beschreibung: string | null;
  match_typ: "name_in_verwendungszweck" | "iban_equals" | "verwendungszweck_contains";
  match_wert: string;
  ziel_kategorie: string;
  ziel_mieter_name: string | null;
  confidence: number;
  aktiv: boolean;
}

interface NameMatchCandidate {
  contract: ContractInfo;
  matchedNames: string[];
  matchedParts: number;
}

// ============= FUZZY MATCHING (Levenshtein Distance) =============

function levenshteinDistance(a: string, b: string): number {
  const matrix: number[][] = [];
  
  for (let i = 0; i <= b.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= a.length; j++) {
    matrix[0][j] = j;
  }
  
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1, // substitution
          matrix[i][j - 1] + 1,     // insertion
          matrix[i - 1][j] + 1      // deletion
        );
      }
    }
  }
  
  return matrix[b.length][a.length];
}

function fuzzyMatch(text: string, searchTerm: string, maxDistance: number = 1): boolean {
  if (!text || !searchTerm) return false;
  
  // Require minimum 4 characters for matching to avoid false positives
  if (searchTerm.length < 4) return false;
  
  const textLower = text.toLowerCase();
  const searchLower = searchTerm.toLowerCase();
  
  // Exact substring match - this is reliable
  if (textLower.includes(searchLower)) return true;
  
  // For fuzzy matching, be MUCH more strict to avoid false positives
  // Only allow fuzzy match for longer names (6+ chars) with max 1 distance
  if (searchLower.length < 6) return false;
  
  // Split into words and check each - require near-exact match
  const words = textLower.split(/\s+/);
  for (const word of words) {
    // Word must be similar length to search term (±2 chars)
    if (Math.abs(word.length - searchLower.length) > 2) continue;
    
    if (word.length >= 5 && searchLower.length >= 5) {
      const distance = levenshteinDistance(word, searchLower);
      // Much stricter: only allow 1 character difference for names 6+ chars
      if (distance <= maxDistance) return true;
    }
  }
  
  return false;
}

// ============= AI CALL =============

async function callAI(systemPrompt: string, userPrompt: string): Promise<any> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY nicht konfiguriert");

  const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "google/gemini-3-flash-preview",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "assign_payment",
            description: "Ordne eine Zahlung einem Mietvertrag zu und kategorisiere sie",
            parameters: {
              type: "object",
              properties: {
                // Bis zum 28.10.2026 Typ string mit „… oder null“: Die KI schrieb dann den Text "null",
                // der als Vertrag galt, vorausgewaehlt wurde und beim Speichern scheiterte (live 37
                // Buchungen in 4 Importen). Die Antwort wird zusaetzlich in kiZuordnung geprueft. Kein
                // „nullable“: am KI-Gateway ungetestet; das Feld ist ohnehin nicht Pflicht.
                mietvertrag_id: {
                  type: "string",
                  description: "Die id eines Mietvertrags aus dem KONTEXT, Zeichen für Zeichen wie dort angegeben. Passt kein Vertrag sicher: Feld weglassen – nie den Text \"null\", nie eine erfundene oder gekürzte id."
                },
                kategorie: {
                  type: "string",
                  enum: ["Miete", "Mietkaution", "Rücklastschrift", "Nichtmiete", "Ignorieren", "Betriebskostenabrechnung"],
                  description: "Kategorie der Zahlung. 'Betriebskostenabrechnung' nur bei Jahres-/Nebenkostenabrechnungen (Nachzahlung oder Erstattung), nicht bei laufenden monatlichen Nebenkosten-Vorauszahlungen."
                },
                zuordnungsgrund: {
                  type: "string",
                  description: "Kurze Begründung für die Zuordnung"
                },
                confidence: {
                  type: "number",
                  description: "Konfidenz der Zuordnung in Prozent, eine Zahl von 0 bis 100 (z. B. 85) – kein Anteil wie 0.85"
                }
              },
              required: ["kategorie", "zuordnungsgrund", "confidence"],
              additionalProperties: false
            }
          }
        }
      ],
      tool_choice: { type: "function", function: { name: "assign_payment" } },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error("AI Gateway Error:", response.status, errorText);
    throw new Error(`AI Gateway Error: ${response.status}`);
  }

  const data = await response.json();
  const toolCall = data.choices?.[0]?.message?.tool_calls?.[0];
  
  if (toolCall?.function?.arguments) {
    return JSON.parse(toolCall.function.arguments);
  }
  
  throw new Error("Keine gültige AI-Antwort erhalten");
}

// Ab dieser Konfidenz waehlt ein KI-Vorschlag vor -- wie KONFIDENZ_SICHER der Pruefmaske und die
// Regeltreffer hier, die unter 80 nie vorauswaehlen.
const KI_KONFIDENZ_VORAUSWAHL = 80;

// Steht im KONTEXT bei einem Vertrag dieselbe IBAN, ordnete die KI sonst danach zu -- bei einem
// Sammel- oder Bankkonto (nichtIdentifizierendeIbans) genau der Fehler, den der Regelabgleich meidet.
const SAMMELKONTO_HINWEIS = " (Sammel- oder Bankkonto, zahlt für verschiedene Mieter — nicht nach der IBAN zuordnen, nur nach Namen oder Objekt im Text)";

/**
 * Prueft die Antwort der KI, bevor sie als Vorschlag gilt.
 *
 * Bis zum 28.10.2026 galt `result.mietvertrag_id || null`: Der Text "null" war wahr, die Zeile kam
 * vorausgewaehlt als „Zugeordnet“ in die Pruefmaske, und das Speichern scheiterte an der UUID
 * (live 37 Buchungen in 4 Importen). Ausserdem waehlte jeder KI-Vorschlag vor, gleich mit welcher
 * Konfidenz und ob die id ueberhaupt einen geladenen Vertrag bezeichnete.
 */
function kiZuordnung(result: any, contracts: ContractInfo[]): { mietvertrag_id: string | null; confidence: number; selected: boolean; hinweis: string } {
  const roh = typeof result?.mietvertrag_id === "string" ? result.mietvertrag_id.trim() : "";
  const vertrag = roh ? contracts.find(c => c.id.toLowerCase() === roh.toLowerCase()) : undefined;
  const roheZahl = typeof result?.confidence === "number" ? result.confidence : Number(result?.confidence);
  // Ein Anteil (0.85) statt Prozent laege immer unter der Schwelle. Genau 1 bleibt 1: als Anteil
  // hiesse es 100 %, als Prozent 1 % -- im Zweifel nicht vorauswaehlen (28.10.2026).
  const zahl = roheZahl > 0 && roheZahl < 1 ? roheZahl * 100 : roheZahl;
  const confidence = Number.isFinite(zahl) ? Math.min(100, Math.max(0, Math.round(zahl * 10) / 10)) : 0;
  const mietvertrag_id = vertrag?.id ?? null;
  const hinweis = !vertrag && roh && roh.toLowerCase() !== "null" ? " (KI nannte keinen bekannten Vertrag)" : "";
  return { mietvertrag_id, confidence, selected: mietvertrag_id !== null && confidence >= KI_KONFIDENZ_VORAUSWAHL, hinweis };
}

// ============= DB CONTEXT LOADING =============

async function getNichtmieteRegeln(supabase: any): Promise<NichtmieteRegel[]> {
  const { data, error } = await supabase
    .from("nichtmiete_regeln")
    .select("*")
    .eq("aktiv", true);
  
  if (error) {
    console.error("Error fetching nichtmiete_regeln:", error);
    throw new Error("Nichtmiete-Regeln konnten nicht geladen werden");
  }
  
  return data || [];
}

async function getSonderfallRegeln(supabase: any): Promise<SonderfallRegel[]> {
  const { data, error } = await supabase
    .from("sonderfall_regeln")
    .select("*")
    .eq("aktiv", true);
  
  if (error) {
    console.error("Error fetching sonderfall_regeln:", error);
    throw new Error("Sonderfall-Regeln konnten nicht geladen werden");
  }
  
  return data || [];
}

async function getContractContext(supabase: any): Promise<ContractInfo[]> {
  // Also include beendet contracts for proper date-based matching
  const { data: contracts, error } = await supabase
    .from("mietvertrag")
    .select(`
      id,
      kaltmiete,
      betriebskosten,
      kaution_betrag,
      kaution_ist,
      bankkonto_mieter,
      weitere_bankkonten,
      verwendungszweck,
      status,
      start_datum,
      ende_datum,
      einheit_id,
      einheiten!inner (
        id,
        etage,
        immobilie_id,
        immobilien!inner (
          id,
          name,
          adresse
        )
      ),
      mietvertrag_mieter (
        mieter (
          id,
          vorname,
          nachname
        )
      )
    `)
    .in("status", ["aktiv", "gekuendigt", "beendet"])
    // Feste Reihenfolge: Wo ein Abgleich noch den ersten Treffer nimmt, entschied sonst die
    // zufaellige Reihenfolge der Datenbank -- live stand bei einem Jobcenter-Mieter die Garage
    // vor der Wohnung (28.10.2026)
    .order("id");

  // Bis zum 27.10.2026 lieferten alle drei Ladefunktionen bei einem Fehler still [] -- dann
  // kam jede Buchung als "nicht zugeordnet" bzw. ohne Regel in die Pruefmaske, als waere das
  // ein normales Ergebnis. Jetzt bricht der Lauf ab und die App zeigt den Fehler.
  if (error) {
    console.error("Error fetching contracts:", error);
    throw new Error("Verträge konnten nicht geladen werden");
  }

  return contracts.map((c: any) => {
    const mieterNamesSet = new Set<string>();
    const mieterDisplay: string[] = [];
    const mieterPersonen: ContractInfo["mieterPersonen"] = [];

    c.mietvertrag_mieter?.forEach((mm: any) => {
      const vorname = mm.mieter?.vorname || "";
      const nachname = mm.mieter?.nachname || "";
      const fullName = `${vorname} ${nachname}`.trim();
      mieterPersonen.push({ id: mm.mieter?.id ?? null, vornamen: namensVarianten(vorname), nachnamen: namensVarianten(nachname) });
      if (fullName) {
        mieterDisplay.push(fullName);
        // Add individual parts for fuzzy matching — deduped, damit z.B. zwei
        // Mitmieter mit demselben Nachnamen die matchedParts-Zählung beim
        // Namen-Match nicht künstlich aufblähen (ein Nachname zählt nur einmal).
        // Bankumsätze tragen keine Umlaute (live 0 von 3.763): „Müller“ steht dort als MUELLER
        // oder MULLER. Bis zum 27.10.2026 fand der Namensabgleich solche Mieter nie (27.10.2026).
        for (const variante of [...namensVarianten(vorname), ...namensVarianten(nachname)]) mieterNamesSet.add(variante);
      }
    });

    const immobilie = c.einheiten?.immobilien;
    const gesamtmiete = (c.kaltmiete || 0) + (c.betriebskosten || 0);

    return {
      id: c.id,
      mieter: mieterDisplay.join(", ") || "Unbekannt",
      mieterNamen: Array.from(mieterNamesSet),
      gesamtmiete,
      kaution: c.kaution_betrag,
      kautionIst: c.kaution_ist == null ? null : Number(c.kaution_ist),
      iban: normalisiereIban(c.bankkonto_mieter) || null,
      weitere_iban: c.weitere_bankkonten
        ? c.weitere_bankkonten.split(",").map(normalisiereIban).filter(Boolean).join(",") || null
        : null,
      verwendungszweck: c.verwendungszweck,
      immobilie: immobilie ? `${immobilie.name}, ${immobilie.adresse}` : "Unbekannt",
      etage: c.einheiten?.etage,
      status: c.status,
      start_datum: c.start_datum,
      ende_datum: c.ende_datum,
      mieterPersonen
    };
  });
}

/**
 * Schreibweisen, in denen eine IBAN in zahlungen.iban stehen kann -- .in() vergleicht exakt. Live
 * (28.10.2026) stehen 3.597 Buchungen kompakt in Grossbuchstaben und eine Altzeile mit Zeilenumbruch
 * dahinter (vor dem Trimmen beim Import); manche Banken liefern 4er-Gruppen. Dazu die Form der Bank
 * aus dem Upload selbst. Die Jobcenter-IBAN entfaellt, sie wird nie als Mieterkonto gewertet.
 */
function ibanSchreibweisen(iban: string | null | undefined): string[] {
  const kompakt = normalisiereIban(iban);
  if (!/^[A-Z0-9]+$/.test(kompakt) || kompakt === BG_ZAHLUNG_IBAN) return [];
  const roh = (iban ?? "").trim();
  return [...new Set([
    kompakt,
    kompakt.replace(/(.{4})(?=.)/g, "$1 "),
    `${kompakt}\r\n`,
    ...(/^[A-Za-z0-9 ]+$/.test(roh) ? [roh] : []),
  ])];
}

/**
 * Welche Vertraege die IBANs dieses Uploads bisher bezahlt haben (nur zugeordnete Buchungen), je
 * normalisierter IBAN. Grundlage fuer nichtIdentifizierendeIbans (28.10.2026). Seitenweise, weil
 * PostgREST still nach 1000 Zeilen abschneidet; die IBANs in Bloecken, damit die Adresse kurz bleibt,
 * hoechstens 4 Bloecke gleichzeitig. Jede Seite wird einmal wiederholt; scheitert sie erneut, wirft
 * die Funktion, und der Aufrufer arbeitet ohne Sammelkonto-Erkennung weiter.
 */
async function ladeZahlungsverlauf(supabase: any, ibans: string[], warteMs = 300): Promise<Map<string, Set<string>>> {
  const verlauf = new Map<string, Set<string>>();
  const SEITE = 1000;
  const BLOCK = 30;
  const GLEICHZEITIG = 4;
  const bloecke: string[][] = [];
  for (let i = 0; i < ibans.length; i += BLOCK) bloecke.push(ibans.slice(i, i + BLOCK));

  const ladeSeite = async (block: string[], von: number): Promise<any[]> => {
    for (let versuch = 1; ; versuch++) {
      // Werte in Anfuehrungszeichen (PostgREST-Syntax fuer reservierte Zeichen): Leerzeichen und
      // Zeilenumbruch der Schreibweisen gehoeren zum Wert
      const { data, error } = await supabase
        .from("zahlungen")
        .select("id, iban, mietvertrag_id")
        .filter("iban", "in", `(${block.map(w => `"${w}"`).join(",")})`)
        .not("mietvertrag_id", "is", null)
        .order("id")
        .range(von, von + SEITE - 1);
      if (!error) return (data as any[]) ?? [];
      console.error(`Zahlungsverlauf: Seite ab ${von} fehlgeschlagen (Versuch ${versuch}):`, error.message);
      if (versuch >= 2) throw new Error("Zahlungsverlauf konnte nicht geladen werden");
      await new Promise(resolve => setTimeout(resolve, warteMs));
    }
  };

  const ladeBlock = async (block: string[]) => {
    for (let von = 0; ; von += SEITE) {
      const zeilen = await ladeSeite(block, von);
      for (const zeile of zeilen) {
        const iban = normalisiereIban(zeile.iban);
        if (!iban || !zeile.mietvertrag_id) continue;
        const vertraege = verlauf.get(iban) ?? new Set<string>();
        vertraege.add(zeile.mietvertrag_id);
        verlauf.set(iban, vertraege);
      }
      if (zeilen.length < SEITE) break;
    }
  };

  let naechster = 0;
  const arbeiter = async () => {
    while (naechster < bloecke.length) await ladeBlock(bloecke[naechster++]);
  };
  await Promise.all(Array.from({ length: Math.min(GLEICHZEITIG, bloecke.length) }, arbeiter));
  return verlauf;
}

// ============= CATEGORIZATION WITH DB RULES =============

function categorizePaymentType(
  payment: Payment, 
  regeln: NichtmieteRegel[]
): "retoure" | "nichtmiete" | "bg_zahlung" | "standard" {
  const verwendungszweck = payment.verwendungszweck || "";
  const empfaenger = payment.empfaengername || "";
  
  // 1. BG-Zahlung (Jobcenter) - IBAN-Match hat höchste Priorität
  if (normalisiereIban(payment.iban) === BG_ZAHLUNG_IBAN) {
    return "bg_zahlung";
  }
  
  // 2. Check DB rules
  for (const regel of regeln) {
    switch (regel.regel_typ) {
      case "verwendungszweck_contains":
        // Special case: Rücklastschrift detection
        if (verwendungszweck.includes(regel.wert)) {
          if (regel.wert.toLowerCase().includes("retoure") || 
              regel.wert.toLowerCase().includes("rücklastschrift") ||
              regel.wert.toLowerCase().includes("lastschrift")) {
            return "retoure";
          }
          return "nichtmiete";
        }
        break;
      case "empfaenger_contains":
        if (empfaenger.includes(regel.wert)) {
          return "nichtmiete";
        }
        break;
      case "empfaenger_equals":
        if (empfaenger === regel.wert) {
          return "nichtmiete";
        }
        break;
      case "iban_equals":
        if (normalisiereIban(payment.iban) && normalisiereIban(payment.iban) === normalisiereIban(regel.wert)) {
          return "nichtmiete";
        }
        break;
    }
  }
  
  return "standard";
}

// ============= RULE-BASED MATCHING =============

const BETRAG_TOLERANZ = 5; // ±5€ tolerance

// ============= SONDERFALL-PRÜFUNG (DB-basiert) =============

function checkSonderfallRegeln(
  payment: Payment, 
  sonderfallRegeln: SonderfallRegel[], 
  contracts: ContractInfo[]
): ProcessedPayment | null {
  const verwendungszweck = (payment.verwendungszweck || "").toLowerCase();
  
  for (const regel of sonderfallRegeln) {
    let matched = false;
    const wertLower = regel.match_wert.toLowerCase();
    
    switch (regel.match_typ) {
      case "name_in_verwendungszweck":
        matched = verwendungszweck.includes(wertLower);
        break;
      case "iban_equals":
        matched = !!normalisiereIban(payment.iban) && normalisiereIban(payment.iban) === normalisiereIban(regel.match_wert);
        break;
      case "verwendungszweck_contains":
        matched = verwendungszweck.includes(wertLower);
        break;
    }
    
    if (!matched) continue;
    
    // Finde passenden Vertrag wenn ziel_mieter_name gesetzt
    let targetContract: ContractInfo | null = null;
    // Bis zum 27.10.2026 immer vorausgewaehlt, auch wenn der Name auf mehrere Vertraege
    // (Wohnung und Stellplatz, alter und neuer Vertrag) oder auf keinen mehr passte.
    let eindeutig = true;
    if (regel.ziel_mieter_name) {
      const nameLower = regel.ziel_mieter_name.toLowerCase();
      const matchingContracts = contracts.filter(c =>
        c.mieterNamen.some(n => n.includes(nameLower) || nameLower.includes(n))
      );
      const wahl = waehleVertrag(payment, matchingContracts);
      targetContract = wahl.vertrag;
      eindeutig = wahl.eindeutig;
    }
    
    console.log(`Sonderfall-Regel "${regel.name}" greift für Zahlung: ${payment.verwendungszweck}`);
    
    return {
      ...payment,
      mietvertrag_id: targetContract?.id || null,
      kategorie: regel.ziel_kategorie,
      zuordnungsgrund: `Sonderfall-Regel: ${regel.name}${eindeutig ? '' : ' (Vertrag nicht eindeutig, bitte prüfen)'}`,
      confidence: eindeutig ? regel.confidence : Math.min(regel.confidence, 60),
      selected: eindeutig
    };
  }
  
  return null;
}

/** Kleingeschriebene Schreibweisen eines Namens ohne Umlaute: ä→ae und ä→a, ß→ss. */
function namensVarianten(name: string): string[] {
  // NFC: Ein als u + Trema gespeichertes „ü“ verfehlte sonst die Ersetzungen und den Vergleich (28.10.2026)
  const klein = (name || "").normalize("NFC").trim().toLowerCase();
  if (!klein) return [];
  const mitE = klein.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  const ohneE = klein.replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss");
  // Die Originalschreibweise bleibt dabei (Zahlungen von Hand oder aus Exporten mit Umlaut)
  return [...new Set([klein, mitE, ohneE])];
}

/**
 * Kaution erkannt, wenn der Text sie nennt und der Betrag (Rate oder Rückzahlung, mit Vorzeichen)
 * die vereinbarte Kaution nicht übersteigt. Bis zum 27.10.2026 musste der Betrag positiv und gleich
 * der vollen Kaution sein: Raten (§ 551 Abs. 2 BGB) und Rückzahlungen wurden zu „Miete“ — eine
 * Rückzahlung von −1.500 € erhöhte so den Mietrückstand um 1.500 €.
 *
 * Ist die Kaution schon voll gezahlt, ist ein weiterer Eingang keine Kaution (29.10.2026): Ein Mieter
 * überweist seit 2025 seine Monatsmiete mit „Kaution“ im Verwendungszweck (22 Zahlungen, Kaution seit
 * Langem voll). Seit der Regel vom 27.10. wären sie als Kaution gebucht worden und die Miete hätte
 * als Rückstand gegolten. Eine Rückzahlung (negativ) bleibt Kaution.
 *
 * Eine Rückzahlung mit „Kaution“ im Text ist Kaution, gleich wie hoch (Abnahmeprüfung 30.11.2026, 3.3): Sie trägt
 * oft Zinsen — −1.563,40 € bei 1.500 € Kaution lag über der Obergrenze Kaution + 5 €, wurde „Miete“ und erhöhte den
 * Rückstand um 1.563,40 €.
 */
function istKautionsbuchung(
  verwendungszweck: string,
  betrag: number,
  kaution: number | null | undefined,
  kautionIst?: number | null
): boolean {
  const text = (verwendungszweck || "").toLowerCase();
  if (!/kaution|depot|sicherheitsleistung/.test(text)) return false;
  if (!kaution || kaution <= 0) return false;
  if (betrag < 0 && text.includes("kaution")) return true;
  const b = Math.abs(betrag);
  if (betrag > 0 && kautionIst != null && kautionIst >= kaution - BETRAG_TOLERANZ) return false;
  return b > 0 && b <= kaution + BETRAG_TOLERANZ;
}

/**
 * Von k gleichen Zeilen eines Uploads sind so viele schon im Bestand, wie es gleiche Buchungen
 * gibt (je Bestandszeile eine Importzeile, in Reihenfolge); der Rest ist neu (27.10.2026).
 */
function teileNachBestand<T>(gruppe: T[], bestandsIds: string[]): { item: T; existingId: string | null }[] {
  return gruppe.map((item, i) => ({ item, existingId: bestandsIds[i] ?? null }));
}

// Helper to check if a payment date falls within a contract's period
function isPaymentInContractPeriod(paymentDate: string, contract: ContractInfo): boolean {
  const buchungsDatum = new Date(paymentDate);
  
  // Contract must have start_datum
  if (!contract.start_datum) return false;
  
  const startDate = new Date(contract.start_datum);
  // Allow payments from 1 month before start (for first month rent)
  const adjustedStart = new Date(startDate);
  adjustedStart.setMonth(adjustedStart.getMonth() - 1);
  
  if (buchungsDatum < adjustedStart) return false;
  
  // If contract has end_datum, check if payment is before or at end (+1 month grace for final payments)
  if (contract.ende_datum) {
    const endDate = new Date(contract.ende_datum);
    const adjustedEnd = new Date(endDate);
    adjustedEnd.setMonth(adjustedEnd.getMonth() + 1);
    if (buchungsDatum > adjustedEnd) return false;
  }
  
  return true;
}

// Select best contract from multiple IBAN matches based on payment date and amount
function selectBestContractByDate(payment: Payment, matchingContracts: ContractInfo[]): ContractInfo | null {
  return waehleVertrag(payment, matchingContracts).vertrag;
}

/**
 * Wie selectBestContractByDate, sagt aber zusaetzlich, ob die Wahl begruendet ist
 * (ein Vertrag, Datum, Betrag oder Kaution eindeutig) oder nur geraten (Status, erster Treffer).
 *
 * Bis zum 27.10.2026 entschied bei gleicher IBAN ohne passenden Betrag (Teilzahlung, alte
 * Miete nach Erhoehung, Wohnung und Stellplatz in einer Summe) der Status und danach die
 * Reihenfolge, in der die Datenbank die Vertraege lieferte -- die Abfrage hat kein ORDER BY,
 * und jede Aenderung an einer Vertragszeile verschiebt sie. Die Buchung ging mit 95 %
 * vorausgewaehlt an einen beliebigen der Vertraege. Jetzt deterministisch und als unsicher markiert.
 *
 * Bis zum 28.10.2026 gewann danach der juengere Vertrag, bei gleichem Beginn die kleinere id.
 * Juenger ist fast immer die spaeter dazugemietete Garage, und ein Stellplatz, der in der
 * Wohnungsmiete steckt, beginnt mit der Wohnung. Live gingen so in 9 von 13 Gruppen mit
 * gemeinsamer IBAN alle nicht passenden Betraege an den Nebenvertrag, auch an Vertraege mit
 * 0 € Soll. Jetzt traegt ein Vertrag ohne Soll keine Zahlung, solange ein anderer eines hat,
 * und sonst gewinnt der Vertrag, dessen Soll dem Betrag am naechsten liegt.
 */
function waehleVertrag(payment: Payment, treffer: ContractInfo[]): { vertrag: ContractInfo | null; eindeutig: boolean } {
  // Derselbe Vertrag kann zweimal kommen (IBAN als Hauptkonto und unter weitere Bankkonten)
  const matchingContracts = treffer.filter((c, i) => treffer.findIndex(d => d.id === c.id) === i);
  if (matchingContracts.length === 0) return { vertrag: null, eindeutig: false };
  if (matchingContracts.length === 1) return { vertrag: matchingContracts[0], eindeutig: true };
  
  const buchungsDatum = payment.buchungsdatum;
  console.log(`Multiple IBAN matches (${matchingContracts.length}) for payment date ${buchungsDatum}, selecting best match...`);
  
  // Filter by date range
  const validByDate = matchingContracts.filter(c => isPaymentInContractPeriod(buchungsDatum, c));
  
  // Ein Vertrag ohne Soll ist nie allein ueber die Laufzeit begruendet: Endet die Wohnung, laeuft der
  // Stellplatz aus ihrer Miete womoeglich weiter und bekaeme jede Nachzahlung mit 95 % (Review 28.10.2026)
  const traegtKeineMiete = (c: ContractInfo) => c.gesamtmiete <= 0 && matchingContracts.some(d => d.gesamtmiete > 0);
  if (validByDate.length === 1 && !traegtKeineMiete(validByDate[0])) {
    console.log(`Selected contract ${validByDate[0].id} (${validByDate[0].mieter}) based on date range`);
    return { vertrag: validByDate[0], eindeutig: true };
  }
  
  // Multiple contracts valid for this date - try amount matching first
  const candidates = validByDate.length > 1 ? validByDate : matchingContracts;
  // Ein Vertrag ohne Soll (Stellplatz, der in der Wohnungsmiete steckt) kann keine Miete tragen
  const mitSoll = candidates.filter(c => c.gesamtmiete > 0);
  const tragfaehig = mitSoll.length > 0 ? mitSoll : candidates;

  // BETRAG-MATCH: Bei gleicher IBAN, schaue welcher Vertrag zum Betrag passt
  const amountMatches = tragfaehig.filter(c =>
    Math.abs(c.gesamtmiete - payment.betrag) <= BETRAG_TOLERANZ && payment.betrag > 0
  );
  
  if (amountMatches.length === 1) {
    console.log(`Selected contract ${amountMatches[0].id} (${amountMatches[0].mieter}) based on AMOUNT match (${payment.betrag} ≈ ${amountMatches[0].gesamtmiete})`);
    return { vertrag: amountMatches[0], eindeutig: true };
  }
  
  // Also check Kaution match
  const kautionMatches = candidates.filter(c =>
    c.kaution && Math.abs(payment.betrag - c.kaution) <= BETRAG_TOLERANZ && payment.betrag > 0
  );
  if (kautionMatches.length === 1) {
    console.log(`Selected contract ${kautionMatches[0].id} (${kautionMatches[0].mieter}) based on KAUTION amount match (${payment.betrag} ≈ ${kautionMatches[0].kaution})`);
    return { vertrag: kautionMatches[0], eindeutig: true };
  }
  
  // Passt der Betrag zu mehreren, kommen nur diese in Frage
  const engere = amountMatches.length > 1 ? amountMatches : tragfaehig;

  // Laufende vor beendeten, dann der naechstliegende Sollbetrag (auch fuer Ruecklastschriften),
  // dann aktiv vor gekuendigt, dann das hoehere Soll, dann id -- nie die DB-Reihenfolge
  const statusPriority: Record<string, number> = { "aktiv": 0, "gekuendigt": 1, "beendet": 2 };
  const rang = (c: ContractInfo) => statusPriority[c.status] ?? 99;
  const laeuft = (c: ContractInfo) => (rang(c) <= 1 ? 0 : 1);
  const abstandCent = (c: ContractInfo) => Math.round(Math.abs(c.gesamtmiete - Math.abs(payment.betrag)) * 100);
  const sortiert = [...engere].sort((a, b) =>
    laeuft(a) - laeuft(b) ||
    abstandCent(a) - abstandCent(b) ||
    rang(a) - rang(b) ||
    b.gesamtmiete - a.gesamtmiete ||
    a.id.localeCompare(b.id)
  );
  // Begruendet nur, wenn genau ein Kandidat noch laeuft (aktiv oder gekuendigt gegen beendet) und gewaehlt ist.
  // Ein gekuendigter Vertrag laeuft bis zum Ende weiter und kann die Zahlung genauso tragen.
  // Liegt die Buchung in keiner Laufzeit, sagt der Status nichts ueber sie (27.10.2026).
  // Ein laufender Vertrag ohne Soll zaehlt mit: 0 € kann auch heissen, dass die Miete noch nicht
  // erfasst ist. Die Wohnung wird dann vorgeschlagen, aber nicht vorausgewaehlt (Review 28.10.2026).
  const laufende = (amountMatches.length > 1 ? amountMatches : candidates).filter(c => c.status !== "beendet");
  const eindeutig = validByDate.length > 0 && laufende.length === 1 && laufende[0].id === sortiert[0].id;
  console.log(`Selected contract ${sortiert[0].id} (${sortiert[0].mieter}) - status: ${sortiert[0].status}, nearest Soll ${sortiert[0].gesamtmiete} (no unique amount match${eindeutig ? '' : ', unsicher'})`);
  return { vertrag: sortiert[0], eindeutig };
}

// Erkennt ob ein Verwendungszweck auf eine Betriebskostenabrechnung hinweist.
// Wichtig: verhindert, dass BKA-Zahlungen via IBAN/Namen-Match als "Miete" landen.
function isBetriebskostenabrechnung(verwendungszweck: string): boolean {
  const vz = verwendungszweck.toLowerCase();
  return vz.includes("betriebskostenabrechnung") ||
         vz.includes("nebenkostenabrechnung") ||
         vz.includes("bk-abrechnung") ||
         vz.includes("bk abrechnung") ||
         vz.includes("jahresabrechnung nebenkosten") ||
         vz.includes("jahresabrechnung betriebskosten") ||
         vz.includes("nachzahlung betriebskosten") ||
         vz.includes("nachzahlung nebenkosten") ||
         vz.includes("erstattung betriebskosten") ||
         vz.includes("erstattung nebenkosten");
}

// Rücklastschrift-Texte enthalten kaum je den Mieternamen, aber fast immer das
// zurückgebuchte Mieterkonto eingebettet, z.B.:
// "... ORG.BETR.: 1.550,00 EUR IBAN: DE30269513110091833327 BIC: NOLADE21GFW"
// Das ist bei mehreren Einheiten derselben Adresse (z.B. Reihenhäuser 18a-18e
// unter einer gemeinsamen `immobilien.adresse`) der einzige zuverlässige Anker —
// Adresse und Betrag allein reichen dort nicht, um die Einheit sicher zu bestimmen.

// Bekannte IBAN-Gesamtlängen (Länge = Ländercode + Prüfziffer + BBAN). Erlaubt,
// eine IBAN aus Fließtext exakt abzuschneiden — auch wenn sie mit Leerzeichen
// gruppiert ist ("DE30 2695 ...") oder ohne Trenner direkt an ein folgendes
// Label anschließt ("...8333327BIC:..."), statt Leerzeichen zu übersehen oder
// das nachfolgende Label mit in die IBAN zu ziehen.
const IBAN_LAENGEN: Record<string, number> = {
  DE: 22, AT: 20, CH: 21, NL: 18, BE: 16, FR: 27, LU: 20,
  IT: 27, ES: 24, PL: 28, DK: 18, GB: 22, PT: 25, FI: 18, SE: 24, NO: 15,
  // Restliche SEPA-/EU-Länder (ISO 13616) — vervollständigt, damit die
  // Längen-Trunkierung nicht nur für die häufigsten Länder greift.
  IE: 22, CZ: 24, SK: 24, HR: 21, BG: 22, RO: 24, GR: 27, CY: 28, MT: 31,
  EE: 20, LT: 20, LV: 21, SI: 19, HU: 28, IS: 26, LI: 21, GI: 23, AD: 24,
  MC: 27, SM: 27,
};

function extractLabeledIbans(text: string | null | undefined): string[] {
  if (!text) return [];
  const ibans: string[] = [];
  // Label case-insensitiv, optional durch Doppelpunkt/Bindestrich getrennt
  const labelRegex = /iban\s*[:\-]?\s*/gi;
  let labelMatch: RegExpExecArray | null;

  while ((labelMatch = labelRegex.exec(text)) !== null) {
    const start = labelMatch.index + labelMatch[0].length;
    // Grosszügiges Fenster: IBANs sind max. 34 Zeichen, mit Gruppen-Leerzeichen
    // (je 4 Zeichen) bis zu ~45 Zeichen lang im Rohtext
    const window = text.slice(start, start + 45);
    const rawMatch = window.match(/^(?:[A-Za-z0-9]\s?)+/);
    if (!rawMatch) continue;

    const stripped = rawMatch[0].replace(/\s+/g, "").toUpperCase();
    const countryMatch = stripped.match(/^([A-Z]{2})\d{2}[A-Z0-9]+/);
    if (!countryMatch) continue;

    const knownLength = IBAN_LAENGEN[countryMatch[1]];
    const iban = stripped.slice(0, knownLength ?? 34);

    // Grundplausibilität: Ländercode + 2 Prüfziffern + mind. 11 weitere Zeichen
    if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) {
      ibans.push(iban);
    }
  }

  return [...new Set(ibans)];
}

function matchRuecklastschriftByVerwendungszweckIban(
  payment: Payment,
  contracts: ContractInfo[]
): ProcessedPayment | null {
  // BG-IBAN ausschließen — mehrere Verträge teilen sich die staatliche
  // Jobcenter/Bürgergeld-IBAN, ein Match darauf sagt nichts über den
  // konkreten Mieter aus (gleiche Ausnahme wie beim IBAN-Match in
  // matchPaymentByRules).
  const embeddedIbans = extractLabeledIbans(payment.verwendungszweck).filter(i => i !== BG_ZAHLUNG_IBAN);
  if (embeddedIbans.length === 0) return null;

  const matchingContracts = contracts.filter(c =>
    (c.iban && c.iban !== BG_ZAHLUNG_IBAN && embeddedIbans.includes(c.iban)) ||
    (c.weitere_iban && c.weitere_iban.split(",").map(i => i.trim()).filter(i => i !== BG_ZAHLUNG_IBAN).some(i => embeddedIbans.includes(i)))
  );
  if (matchingContracts.length === 0) return null;

  const bestContract = selectBestContractByDate(payment, matchingContracts);
  if (!bestContract) return null;

  // Mehrdeutig, wenn mehrere Verträge auf die IBAN gepasst haben und erst per
  // Datum/Betrag/Status disambiguiert werden mussten — ein aus Fließtext
  // extrahierter Wert ist ein schwächeres Signal als ein strukturiertes
  // IBAN-Feld, daher hier NICHT automatisch mit hoher Konfidenz übernehmen.
  const wasAmbiguous = matchingContracts.length > 1;
  const matchedIban = embeddedIbans.find(i =>
    i === bestContract.iban ||
    (bestContract.weitere_iban && bestContract.weitere_iban.split(",").map(x => x.trim()).includes(i))
  ) ?? embeddedIbans[0];
  const multiInfo = wasAmbiguous ? ` (1 von ${matchingContracts.length} IBAN-Treffern, nach Datum/Betrag ausgewählt — bitte prüfen)` : '';

  console.log(`Rücklastschrift: Mieter-IBAN "${matchedIban}" im Verwendungszweck gefunden → ${bestContract.mieter}${wasAmbiguous ? ` [mehrdeutig, ${matchingContracts.length} Kandidaten]` : ''}`);

  return {
    ...payment,
    mietvertrag_id: bestContract.id,
    kategorie: "Rücklastschrift",
    zuordnungsgrund: `Rücklastschrift: Mieter-IBAN "${matchedIban}" im Verwendungszweck-Text für ${bestContract.mieter}${multiInfo}`,
    confidence: wasAmbiguous ? 70 : 95,
    selected: !wasAmbiguous
  };
}

/** Alle am Vertrag hinterlegten IBANs (Hauptkonto und weitere), normalisiert. */
function kontenVon(c: ContractInfo): string[] {
  return [c.iban, ...(c.weitere_iban ? c.weitere_iban.split(",") : [])].map(normalisiereIban).filter(Boolean);
}

/**
 * Verbunden sind Vertraege derselben Mieter (Wohnung und Garage): gemeinsame Mieter-id oder derselbe
 * volle Name, denn manche Mieter stehen mit zwei Datensaetzen im Bestand (live 3 IBANs, 28.10.2026).
 */
function vertraegeVerbunden(a: ContractInfo, b: ContractInfo): boolean {
  return a.mieterPersonen.some(p => b.mieterPersonen.some(q =>
    (p.id !== null && p.id === q.id) ||
    (p.vornamen.length > 0 && p.nachnamen.length > 0 && p.vornamen[0] === q.vornamen[0] && p.nachnamen[0] === q.nachnamen[0])
  ));
}

/**
 * IBANs, die nicht fuer einen Mieter stehen: Sie haben fuer mindestens zwei fremde Vertraege gezahlt
 * -- an denen sie nicht hinterlegt sind, die mit keinem solchen verbunden sind und auch untereinander
 * nicht. Sie gelten wie die Jobcenter-IBAN nicht fuer den IBAN-Abgleich.
 *
 * Anlass 28.10.2026: Ein Konto der Bank fuer Retouren und Kautionsuebertraege stand als Hauptkonto
 * an einem Vertrag. Jede Buchung von dort ging mit 95 % vorausgewaehlt an diesen Vertrag, live ein
 * Kautionsuebertrag ueber 3.780 € fuer einen anderen Mieter. Das Konto hatte zuvor fuer 15 fremde
 * Vertraege gezahlt. Ein einzelner fremder Vertrag reicht nicht: Eine alte Fehlzuordnung, ein
 * Angehoeriger mit eigenem Mieterdatensatz oder eine neue Namensschreibweise haette das richtige
 * Mieterkonto sonst fuer immer gesperrt (Review 28.10.2026); nennt der Text dann den fremden Mieter,
 * greift nenntAnderenMieter. Teilen sich nicht verbundene Vertraege eine IBAN ueber das Bankkonto am
 * Vertrag, sind alle moeglichen Ziele Kandidaten; dort entscheidet waehleVertrag.
 */
function nichtIdentifizierendeIbans(contracts: ContractInfo[], verlauf: Map<string, Set<string>>): Set<string> {
  const nachId = new Map(contracts.map(c => [c.id, c]));
  const ergebnis = new Set<string>();
  for (const [iban, bezahlt] of verlauf) {
    if (!iban || iban === BG_ZAHLUNG_IBAN) continue;
    const hinterlegt = contracts.filter(c => kontenVon(c).includes(iban));
    const fremd = [...bezahlt]
      .map(id => nachId.get(id))
      .filter((c): c is ContractInfo => !!c)
      .filter(c => !hinterlegt.some(h => h.id === c.id || vertraegeVerbunden(h, c)));
    if (fremd.some((f, i) => fremd.slice(i + 1).some(g => !vertraegeVerbunden(f, g)))) {
      ergebnis.add(iban);
    }
  }
  return ergebnis;
}

/**
 * Ein Vertrag ausserhalb der IBAN-Treffer, dessen Mieter der Verwendungszweck mit Vor- und Nachnamen
 * nennt, waehrend er keinen Mieter der IBAN-Treffer so nennt -- sonst null. Ganze Woerter, damit
 * kurze Namen nicht in anderen Woertern treffen (28.10.2026).
 */
function nenntAnderenMieter(verwendungszweck: string, ibanVertraege: ContractInfo[], contracts: ContractInfo[]): ContractInfo | null {
  // NFC und Zeichen mit Akzent (\p{M}) als Teil des Wortes, wie in namensVarianten
  const woerter = new Set((verwendungszweck || "").normalize("NFC").toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(w => w.length >= 2));
  const teilGenannt = (varianten: string[]) => varianten.some(v => {
    const teile = v.split(/[^\p{L}\p{M}]+/u).filter(w => w.length >= 2);
    return teile.length > 0 && teile.every(t => woerter.has(t));
  });
  const nenntVoll = (c: ContractInfo) => c.mieterPersonen.some(p => teilGenannt(p.vornamen) && teilGenannt(p.nachnamen));
  if (ibanVertraege.some(nenntVoll)) return null;
  return contracts.find(c =>
    !ibanVertraege.some(t => t.id === c.id || vertraegeVerbunden(t, c)) && nenntVoll(c)
  ) ?? null;
}

function matchPaymentByRules(payment: Payment, contracts: ContractInfo[], sonderfallRegeln?: SonderfallRegel[], nichtIdentifizierend: Set<string> = new Set()): ProcessedPayment | null {
  const verwendungszweck = payment.verwendungszweck?.toLowerCase() || "";
  const empfaenger = payment.empfaengername?.toLowerCase() || "";

  // SONDERFALL-REGELN aus DB (ersetzt hardcoded Sonderfälle)
  if (sonderfallRegeln && sonderfallRegeln.length > 0) {
    const sonderfallResult = checkSonderfallRegeln(payment, sonderfallRegeln, contracts);
    if (sonderfallResult) return sonderfallResult;
  }

  // BKA-Keyword-Check: Muss VOR IBAN/Namen-Match stehen, damit eine Betriebskosten-
  // abrechnung nicht fälschlich als "Miete" kategorisiert wird.
  const bka = isBetriebskostenabrechnung(verwendungszweck);

  // 1. IBAN-Match (highest priority - includes weitere_bankkonten)
  // Collect ALL matching contracts first, then select best one by date
  // WICHTIG: BG-IBAN ausschließen — Verträge mit der staatlichen BG-IBAN dürfen nicht per IBAN gematcht werden
  const ibanMatchedContracts: { contract: ContractInfo; matchType: 'primary' | 'weitere' }[] = [];
  const zahlungsIban = normalisiereIban(payment.iban);
  // Sammel- und Bankkonten nennen keinen Mieter -- wie die BG-IBAN (nichtIdentifizierendeIbans, 28.10.2026)
  const ibanIdentifiziert = !nichtIdentifizierend.has(zahlungsIban);
  if (!ibanIdentifiziert) console.log("IBAN zahlt für mehrere nicht verbundene Verträge — kein IBAN-Abgleich");

  for (const contract of ibanIdentifiziert ? contracts : []) {
    // Primary IBAN — skip if it's the BG-IBAN (staatliche Zahlung, nicht mieter-spezifisch)
    if (contract.iban && zahlungsIban === contract.iban && contract.iban !== BG_ZAHLUNG_IBAN) {
      ibanMatchedContracts.push({ contract, matchType: 'primary' });
    }
    
    // Weitere Bankkonten (comma-separated) — also skip BG-IBAN entries
    if (contract.weitere_iban) {
      const weitereIbans = contract.weitere_iban.split(',').map(i => i.trim()).filter(i => i !== BG_ZAHLUNG_IBAN);
      if (zahlungsIban && weitereIbans.includes(zahlungsIban)) {
        ibanMatchedContracts.push({ contract, matchType: 'weitere' });
      }
    }
  }
  
  if (ibanMatchedContracts.length > 0) {
    // Select best contract considering payment date
    const matchingContracts = ibanMatchedContracts.map(m => m.contract);
    const { vertrag: bestContract, eindeutig } = waehleVertrag(payment, matchingContracts);
    
    if (bestContract) {
      const matchInfo = ibanMatchedContracts.find(m => m.contract.id === bestContract.id);
      const isKaution = istKautionsbuchung(verwendungszweck, payment.betrag, bestContract.kaution, bestContract.kautionIst);
      const matchType = matchInfo?.matchType === 'weitere' ? 'Weitere IBAN' : 'IBAN';
      const anzahlVertraege = new Set(matchingContracts.map(c => c.id)).size;
      const multiInfo = anzahlVertraege > 1
        ? eindeutig
          ? ` (1 von ${anzahlVertraege} Verträgen, ausgewählt nach Laufzeit, Betrag oder Soll)`
          : ` (${anzahlVertraege} Verträge mit dieser IBAN, Betrag passt zu keinem eindeutig — bitte prüfen)`
        : '';
      const kategorie = isKaution ? "Mietkaution" : bka ? "Betriebskostenabrechnung" : "Miete";
      // Nennt der Text einen anderen Mieter mit vollem Namen und keinen der IBAN-Vertraege, zahlt das
      // Konto womoeglich fuer jemand anderen (Kautionsuebertrag, Sammelkonto, Angehoerige) -- dann nur
      // Vorschlag. Bis zum 28.10.2026 schlug die IBAN den Namen immer.
      const andererMieter = nenntAnderenMieter(verwendungszweck, matchingContracts, contracts);
      const vorauswahl = eindeutig && !andererMieter;
      if (andererMieter) console.log(`IBAN-Match ${bestContract.id}: Verwendungszweck nennt Mieter von ${andererMieter.id} — nicht vorausgewählt`);
      const namensHinweis = andererMieter ? ` — Verwendungszweck nennt ${andererMieter.mieter}, bitte prüfen` : '';
      return {
        ...payment,
        mietvertrag_id: bestContract.id,
        kategorie,
        zuordnungsgrund: `${matchType}-Match: ${bestContract.mieter}${multiInfo}${namensHinweis}`,
        // Geraten ist nicht sicher: unter KONFIDENZ_SICHER (80) und nicht vorausgewählt,
        // wie im Rücklastschrift-Pfad
        confidence: vorauswahl ? (matchInfo?.matchType === 'weitere' ? 90 : 95) : 60,
        selected: vorauswahl
      };
    }
  }
  
  // 2. Verwendungszweck-Match (contract's keywords in payment)
  for (const contract of contracts) {
    if (contract.verwendungszweck && Array.isArray(contract.verwendungszweck)) {
      for (const vzweck of contract.verwendungszweck) {
        if (vzweck && verwendungszweck.includes(vzweck.toLowerCase())) {
          const isKaution = istKautionsbuchung(verwendungszweck, payment.betrag, contract.kaution, contract.kautionIst);
          const kategorie = isKaution ? "Mietkaution" : bka ? "Betriebskostenabrechnung" : "Miete";
          return {
            ...payment,
            mietvertrag_id: contract.id,
            kategorie,
            zuordnungsgrund: `Verwendungszweck-Match: "${vzweck}" für ${contract.mieter}`,
            confidence: 85,
            selected: true
          };
        }
      }
    }
  }
  
  // 3. STRICT Name-Match (tenant name in verwendungszweck or empfänger)
  // Collect ALL candidate contracts first — don't return on the first hit.
  // Mehrere Mieter teilen sich oft einen Vornamen (z.B. "Michael Piper" vs.
  // "Michael Rittweger"). Wer zuerst in `contracts` steht und nur den
  // Vornamen matcht, hätte sonst gewonnen, bevor der eigentlich richtige
  // Vertrag (Vor- UND Nachname treffen) überhaupt geprüft wird.
  const nameMatchCandidates: NameMatchCandidate[] = [];

  for (const contract of contracts) {
    const mieterNamen = contract.mieterNamen;

    // Skip if no names available
    if (!mieterNamen || mieterNamen.length === 0) continue;

    // For each name, require EXACT substring match (no fuzzy for names)
    let matchedParts = 0;
    const matchedNames: string[] = [];

    for (const name of mieterNamen) {
      // Require minimum 4 characters for name matching
      if (name.length < 4) continue;

      // EXACT substring match only - no fuzzy matching for names
      if (verwendungszweck.includes(name) || empfaenger.includes(name)) {
        matchedParts++;
        matchedNames.push(name);
      }
    }

    // Require at least 2 name parts matched (e.g., first AND last name)
    // OR one distinctive name (6+ chars) that's unlikely to be coincidental
    // Lowered from 7 to 6 chars for names like "Razgeen"
    if (matchedParts >= 2 || (matchedParts === 1 && matchedNames[0]?.length >= 6)) {
      console.log(`Name-Match Kandidat: "${matchedNames.join(', ')}" (${matchedParts} Teile) für ${contract.mieter}`);
      nameMatchCandidates.push({ contract, matchedNames, matchedParts });
    }
  }

  if (nameMatchCandidates.length > 0) {
    const topScore = Math.max(...nameMatchCandidates.map(c => c.matchedParts));
    const topCandidates = nameMatchCandidates.filter(c => c.matchedParts === topScore);

    // Ambiguous: mehrere Mieter mit demselben (schwachen) Treffer — z.B. zwei
    // Mieter heißen "Michael" und im Text steht nur der Vorname. Hier nicht
    // raten, sondern an Orts-/Betrags-Match bzw. KI/manuelle Prüfung übergeben.
    const ambiguousSingleNameTie = topScore === 1 && topCandidates.length > 1;

    if (ambiguousSingleNameTie) {
      console.log(`Name-Match: ${topCandidates.length} Mieter teilen sich Namensteil "${topCandidates[0].matchedNames[0]}" — zu unsicher für Auto-Zuordnung`);
    } else {
      // Seltene Restfälle (z.B. zwei Verträge mit identischem Vor- UND
      // Nachnamen) genauso auflösen wie IBAN-Mehrfachtreffer: über Datum/Betrag/Status.
      let winner: NameMatchCandidate;
      if (topCandidates.length === 1) {
        winner = topCandidates[0];
      } else {
        const bestId = selectBestContractByDate(payment, topCandidates.map(t => t.contract))?.id;
        winner = topCandidates.find(c => c.contract.id === bestId) ?? topCandidates[0];
      }

      const { contract, matchedNames, matchedParts } = winner;
      const isKaution = istKautionsbuchung(verwendungszweck, payment.betrag, contract.kaution, contract.kautionIst);
      const nameKategorie = isKaution ? "Mietkaution" : bka ? "Betriebskostenabrechnung" : "Miete";
      // Auch ein Treffer mit vollem Namen (Vor- UND Nachname) kann mehrdeutig sein,
      // wenn er nur per Datum/Betrag/Status von einem gleichwertigen Kandidaten
      // unterschieden wurde (z.B. zwei Verträge mit identischem Namen) — dann
      // NICHT mit voller Konfidenz automatisch übernehmen, sondern zur Prüfung markieren.
      const wasTieBroken = topCandidates.length > 1;
      const multiInfo = wasTieBroken ? ` (1 von ${topCandidates.length} gleichwertigen Treffern, nach Datum/Betrag ausgewählt — bitte prüfen)` : '';
      console.log(`Name-Match gewählt: ${contract.mieter} (matchedParts=${matchedParts}, Kandidaten gesamt=${nameMatchCandidates.length}${wasTieBroken ? ', mehrdeutig' : ''})`);
      return {
        ...payment,
        mietvertrag_id: contract.id,
        kategorie: nameKategorie,
        zuordnungsgrund: `Namen-Match: "${matchedNames.join(', ')}" für ${contract.mieter}${multiInfo}`,
        confidence: wasTieBroken ? 70 : (matchedParts >= 2 ? 90 : 80),
        selected: !wasTieBroken
      };
    }
  }
  
  // 4. Location/Street-Match (property address keywords in verwendungszweck)
  // Dynamisch aus Immobilien-Daten extrahiert statt hardcoded.
  // Sammelt ALLE Verträge mit passendem Orts-Keyword statt beim ersten Treffer
  // zurückzugeben — bei Mehrfamilienhäusern (mehrere Einheiten unter derselben
  // `immobilien.adresse`, z.B. Reihenhäuser 18a-18e) erzeugen alle Einheiten
  // dasselbe Orts-Keyword, der Ortsname allein sagt nichts über die Einheit aus.
  const locationMatchedContracts: ContractInfo[] = [];
  let matchedLocationKeyword = "";

  for (const contract of contracts) {
    const immobilie = contract.immobilie.toLowerCase();
    // Extrahiere relevante Wörter aus Immobilien-Name und Adresse (mind. 4 Zeichen, keine Zahlen)
    const locationWords = immobilie
      .split(/[\s,.\-\/]+/)
      .filter(w => w.length >= 6 && !/^\d+$/.test(w))
      // Filtere generische Wörter raus die zu False-Positives führen
      .filter(w => !["straße", "strasse", "gasse", "platz", "ring", "allee", "graben", "nord", "sued", "west", "ost", "neue", "alte", "objekt"].includes(w));

    for (const keyword of locationWords) {
      if (verwendungszweck.includes(keyword)) {
        locationMatchedContracts.push(contract);
        matchedLocationKeyword = keyword;
        break;
      }
    }
  }

  // Nur Eingänge: Bis zum 27.10.2026 wurde eine Abbuchung mit dem Straßennamen eines Objekts
  // (Handwerker, Versorger) als negative Miete beim einzigen Mieter vorausgewählt (75 %)
  if (locationMatchedContracts.length === 1 && payment.betrag > 0) {
    const contract = locationMatchedContracts[0];
    console.log(`Location-Match found: "${matchedLocationKeyword}" for ${contract.mieter} at ${contract.immobilie}`);
    return {
      ...payment,
      mietvertrag_id: contract.id,
      kategorie: bka ? "Betriebskostenabrechnung" : "Miete",
      zuordnungsgrund: `Orts-Match: "${matchedLocationKeyword}" für ${contract.mieter}`,
      confidence: 75,
      selected: true
    };
  } else if (locationMatchedContracts.length > 1) {
    // Mehrere Einheiten an derselben Adresse — nur zuordnen, wenn der Betrag
    // eindeutig zu genau einer Einheit passt. Sonst nicht raten (weiter zu
    // Amount-Match/KI statt array-order-first zu wählen).
    const amountNarrowed = locationMatchedContracts.filter(c =>
      Math.abs(c.gesamtmiete - payment.betrag) <= BETRAG_TOLERANZ && payment.betrag > 0
    );
    if (amountNarrowed.length === 1) {
      const contract = amountNarrowed[0];
      console.log(`Location-Match: "${matchedLocationKeyword}" mehrdeutig (${locationMatchedContracts.length} Einheiten), per Betrag auf ${contract.mieter} eingegrenzt`);
      return {
        ...payment,
        mietvertrag_id: contract.id,
        kategorie: bka ? "Betriebskostenabrechnung" : "Miete",
        zuordnungsgrund: `Orts-Match: "${matchedLocationKeyword}" + Betrags-Match für ${contract.mieter} (1 von ${locationMatchedContracts.length} Einheiten an dieser Adresse)`,
        confidence: 70,
        selected: true
      };
    }
    console.log(`Location-Match: "${matchedLocationKeyword}" mehrdeutig (${locationMatchedContracts.length} Einheiten), auch Betrag nicht eindeutig — zu unsicher für Auto-Zuordnung`);
  }

  // 5. Amount-Match with tolerance (LAST RESORT - only if unique match and NO other indicators)
  // This should be the weakest signal!
  const amountMatches = contracts.filter(c =>
    Math.abs(c.gesamtmiete - payment.betrag) <= BETRAG_TOLERANZ && payment.betrag > 0
  );

  if (amountMatches.length === 1) {
    const contract = amountMatches[0];
    const isKaution = istKautionsbuchung(verwendungszweck, payment.betrag, contract.kaution, contract.kautionIst);
    // LOW confidence - user should verify!
    return {
      ...payment,
      mietvertrag_id: contract.id,
      kategorie: isKaution ? "Mietkaution" : bka ? "Betriebskostenabrechnung" : "Miete",
      zuordnungsgrund: `⚠️ NUR Betrags-Match (±${BETRAG_TOLERANZ}€): ${contract.gesamtmiete}€ - BITTE PRÜFEN!`,
      confidence: 40, // Lowered from 60 to 40!
      selected: false, // NOT auto-selected!
    };
  }
  
  return null;
}

/**
 * Abbuchungen (Betrag < 0) nie als „Miete“ vorauswählen — gleich aus welchem Abgleich (IBAN, Stichwort, Name,
 * Sonderfall-Regel, Jobcenter, KI); höchstens als unsicherer Vorschlag (Abnahmeprüfung 30.11.2026, 3.3).
 *
 * Bis dahin ging „Reparatur Therme Wohnung Schneider −480 €“ über den Namen als Miete an den Vertrag Schneider,
 * grün vorausgewählt: Der Rückstand des Mieters stieg um 480 €. Eine Rücklastschrift trägt ihre eigene Kategorie,
 * eine Kautionsrückzahlung „Mietkaution“ (istKautionsbuchung) — beide bleiben, wie sie sind.
 */
function abbuchungNurAlsVorschlag(ergebnis: ProcessedPayment): ProcessedPayment {
  if (!(ergebnis.betrag < 0) || ergebnis.kategorie !== "Miete") return ergebnis;
  if (ergebnis.selected === false && (ergebnis.confidence ?? 0) <= 50) return ergebnis;
  return {
    ...ergebnis,
    selected: false,
    confidence: Math.min(ergebnis.confidence ?? 0, 50),
    zuordnungsgrund: `${ergebnis.zuordnungsgrund} — Abbuchung: als Miete nur vorgeschlagen, bitte prüfen`,
  };
}

// ============= BG-ZAHLUNG REGELBASIERTES MATCHING =============

/**
 * Dediziertes regelbasiertes Matching für BG-Zahlungen (Bundesagentur für Arbeit / Jobcenter).
 * BG-Zahlungen enthalten IMMER den Mieternamen im Verwendungszweck.
 * 
 * Strategie:
 * 1. Jeden Vertragsnachnamen (≥4 Zeichen) als exakten Substring im Verwendungszweck suchen
 * 2. Fuzzy-Matching (Levenshtein ≤1) für Schreibvarianten (z.B. "Hickes" ↔ "Hickey")
 * 3. Adress-Match als Tiebreaker bei mehreren Namens-Treffern
 * 4. Kaution-Erkennung wenn "Kaution" im Text + Betrag passt
 */
function matchBGPaymentByName(payment: Payment, contracts: ContractInfo[]): ProcessedPayment | null {
  const verwendungszweck = (payment.verwendungszweck || "").toLowerCase();
  
  if (!verwendungszweck) return null;
  
  interface BGMatch {
    contract: ContractInfo;
    matchedName: string;
    isExact: boolean; // exact substring vs fuzzy
    exactMatchCount: number; // how many name parts matched exactly (higher = better)
    hasAddressMatch: boolean;
  }
  
  const matches: BGMatch[] = [];
  
  for (const contract of contracts) {
    if (!contract.mieterNamen || contract.mieterNamen.length === 0) continue;

    // Count ALL matching name parts instead of breaking at the first hit.
    // A contract where BOTH "michael" AND "piper" match scores higher than one
    // where only "michael" matches (e.g. Michael Rittweger sharing a first name).
    let exactMatchCount = 0;
    let fuzzyMatchCount = 0;
    let bestNameMatch: { name: string; isExact: boolean } | null = null;

    const words = verwendungszweck.split(/[\s\/,.\-;:]+/).filter(w => w.length >= 4);

    for (const name of contract.mieterNamen) {
      // Only match names ≥4 chars to avoid false positives with short first names
      if (name.length < 4) continue;

      // 1. Exact substring match
      if (verwendungszweck.includes(name)) {
        exactMatchCount++;
        if (!bestNameMatch) bestNameMatch = { name, isExact: true };
        continue;
      }

      // 2. Fuzzy match — catches "Hickes" ↔ "Hickey", "Vaduva" ↔ "Waduva" etc.
      for (const word of words) {
        if (Math.abs(word.length - name.length) > 2) continue;
        const distance = levenshteinDistance(word, name);
        if (distance <= 1 && distance > 0) {
          fuzzyMatchCount++;
          if (!bestNameMatch) bestNameMatch = { name, isExact: false };
          break;
        }
      }
    }

    if (!bestNameMatch) continue;
    
    // Check for address match as tiebreaker
    let hasAddressMatch = false;
    const immobilieLower = contract.immobilie.toLowerCase();
    // Extract meaningful location words from immobilie (≥4 chars, no pure numbers)
    const locationWords = immobilieLower
      .split(/[\s,.\-\/]+/)
      .filter(w => w.length >= 6 && !/^\d+$/.test(w))
      .filter(w => !["straße", "strasse", "gasse", "platz", "ring", "allee", "graben", "nord", "sued", "west", "ost", "neue", "alte", "objekt"].includes(w));
    
    for (const locWord of locationWords) {
      if (verwendungszweck.includes(locWord)) {
        hasAddressMatch = true;
        break;
      }
    }
    
    matches.push({
      contract,
      matchedName: bestNameMatch.name,
      isExact: bestNameMatch.isExact,
      exactMatchCount,
      hasAddressMatch,
    });
  }
  
  if (matches.length === 0) return null;
  
  // Select best match
  let bestMatch: BGMatch;
  
  if (matches.length === 1) {
    bestMatch = matches[0];
  } else {
    // Multiple matches — prioritize: exactMatchCount (most name parts) > address > exact > fuzzy
    matches.sort((a, b) => {
      // Most name parts matched wins (e.g. "michael" + "piper" beats "michael" only)
      if (b.exactMatchCount !== a.exactMatchCount) return b.exactMatchCount - a.exactMatchCount;
      const scoreA = (a.isExact ? 2 : 0) + (a.hasAddressMatch ? 1 : 0);
      const scoreB = (b.isExact ? 2 : 0) + (b.hasAddressMatch ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      // Tiebreak by contract status (aktiv > gekündigt > beendet)
      const statusPriority: Record<string, number> = { "aktiv": 0, "gekuendigt": 1, "beendet": 2 };
      // id als letzter Schluessel: sonst entschied bei Gleichstand die Reihenfolge der Datenbank (28.10.2026)
      return (statusPriority[a.contract.status] ?? 99) - (statusPriority[b.contract.status] ?? 99) ||
        a.contract.id.localeCompare(b.contract.id);
    });
    bestMatch = matches[0];
    console.log(`BG-Match: ${matches.length} Kandidaten, gewählt: ${bestMatch.contract.mieter} (exactCount=${bestMatch.exactMatchCount}, address=${bestMatch.hasAddressMatch})`);
  }

  // Also filter by date if possible — nur unter den Treffern mit den meisten exakten Namensteilen.
  // Bis zum 27.10.2026 schlug die Laufzeit die Namensgüte: Ein exakter Treffer auf einem seit über
  // einem Monat beendeten Vertrag (Nachzahlung für den Ausgezogenen) verlor gegen einen unscharfen
  // Treffer auf einem laufenden Vertrag („Meier“ → „Maier“), vorausgewählt.
  const besteExakt = Math.max(...matches.map(m => m.exactMatchCount));
  const dateValidMatches = matches.filter(m => m.exactMatchCount === besteExakt && isPaymentInContractPeriod(payment.buchungsdatum, m.contract));
  if (dateValidMatches.length === 1) {
    bestMatch = dateValidMatches[0];
  } else if (dateValidMatches.length > 1) {
    // Re-sort date-valid matches with same priority
    dateValidMatches.sort((a, b) => {
      if (b.exactMatchCount !== a.exactMatchCount) return b.exactMatchCount - a.exactMatchCount;
      const scoreA = (a.isExact ? 2 : 0) + (a.hasAddressMatch ? 1 : 0);
      const scoreB = (b.isExact ? 2 : 0) + (b.hasAddressMatch ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      const statusPriority: Record<string, number> = { "aktiv": 0, "gekuendigt": 1, "beendet": 2 };
      return (statusPriority[a.contract.status] ?? 99) - (statusPriority[b.contract.status] ?? 99) ||
        a.contract.id.localeCompare(b.contract.id);
    });
    bestMatch = dateValidMatches[0];
  }

  // Ambiguous-Tie-Schutz: mehrere BG-Mieter teilen sich denselben schwachen
  // (nur 1 Namensteil) Treffer, ohne dass Adresse oder Status unterscheidet —
  // analog zum Namens-Match-Fix hier nicht raten, sondern an den
  // KI-Fallback übergeben statt automatisch zuzuordnen.
  const bgStatusPriority: Record<string, number> = { "aktiv": 0, "gekuendigt": 1, "beendet": 2 };
  const bestScore = (bestMatch.isExact ? 2 : 0) + (bestMatch.hasAddressMatch ? 1 : 0);
  const finalPool = dateValidMatches.length > 0 ? dateValidMatches : matches;
  const tiedWithBest = finalPool.filter(m =>
    m.contract.id !== bestMatch.contract.id &&
    m.exactMatchCount === bestMatch.exactMatchCount &&
    ((m.isExact ? 2 : 0) + (m.hasAddressMatch ? 1 : 0)) === bestScore &&
    (bgStatusPriority[m.contract.status] ?? 99) === (bgStatusPriority[bestMatch.contract.status] ?? 99)
  );

  if (bestMatch.exactMatchCount <= 1 && tiedWithBest.length > 0) {
    console.log(`BG-Match: ${tiedWithBest.length + 1} Kandidaten teilen sich denselben schwachen Namensteil "${bestMatch.matchedName}" ohne Unterscheidungsmerkmal — zu unsicher für Auto-Zuordnung`);
    return null;
  }

  // Gleichstand bei vollem Namen: meist Wohnung und Garage derselben Mieter. Bis zum 28.10.2026 griff
  // der Schutz oben nur bei einem Namensteil; bei Vor- und Nachnamen entschied die Reihenfolge der
  // Datenbank mit 90 % vorausgewaehlt, live stand die Garage zuerst. Jetzt waehlt waehleVertrag wie
  // beim IBAN-Abgleich (Vertrag ohne Soll faellt weg, sonst das naechstliegende Soll), und die Zeile
  // bleibt ein Vorschlag. Gekuendigt zaehlt wie aktiv, denn beide laufen noch.
  const laeuftRang = (status: string) => (status === "aktiv" || status === "gekuendigt" ? 0 : status === "beendet" ? 1 : 2);
  const gleichauf = finalPool.filter(m =>
    m.contract.id !== bestMatch.contract.id &&
    m.exactMatchCount === bestMatch.exactMatchCount &&
    ((m.isExact ? 2 : 0) + (m.hasAddressMatch ? 1 : 0)) === bestScore &&
    laeuftRang(m.contract.status) === laeuftRang(bestMatch.contract.status)
  );
  const gleichstand = gleichauf.length > 0;
  if (gleichstand) {
    const pool = [bestMatch, ...gleichauf];
    const wahl = waehleVertrag(payment, pool.map(m => m.contract));
    bestMatch = pool.find(m => m.contract.id === wahl.vertrag?.id) ?? bestMatch;
    console.log(`BG-Match: ${pool.length} gleichwertige Treffer bei vollem Namen, Vorschlag ${bestMatch.contract.id} nach Soll und Betrag — nicht vorausgewählt`);
  }

  // Determine category: Kaution or Miete
  let kategorie = "Miete";
  if (istKautionsbuchung(verwendungszweck, payment.betrag, bestMatch.contract.kaution, bestMatch.contract.kautionIst)) {
    kategorie = "Mietkaution";
  }
  
  // Nur ein ähnlicher Name, kein exakter Namensteil: Vorschlag, nicht vorausgewählt (27.10.2026)
  const nurUnscharf = bestMatch.exactMatchCount === 0;
  const confidence = nurUnscharf ? 60 : gleichstand ? 70 : bestMatch.isExact ? 90 : 80;
  const matchDetail = bestMatch.isExact ? "Exakter Namens-Match" : "Fuzzy-Namens-Match";
  const addressDetail = bestMatch.hasAddressMatch ? " + Adress-Match" : "";
  
  console.log(`BG-Zahlung regelbasiert zugeordnet: "${bestMatch.matchedName}" → ${bestMatch.contract.mieter} (${matchDetail}${addressDetail}, confidence=${confidence})`);
  
  return {
    ...payment,
    mietvertrag_id: bestMatch.contract.id,
    kategorie,
    zuordnungsgrund: `BG-Zahlung ${matchDetail}${addressDetail}: "${bestMatch.matchedName}" → ${bestMatch.contract.mieter}${nurUnscharf ? " (nur ähnlicher Name, bitte prüfen)" : gleichstand ? ` (1 von ${gleichauf.length + 1} Verträgen mit diesem Namen, nach Soll und Betrag ausgewählt — bitte prüfen)` : ""}`,
    confidence,
    selected: !nurUnscharf && !gleichstand
  };
}

// ============= AI PROCESSING =============

async function processBGZahlung(
  payment: Payment, 
  contractContext: string,
  contracts: ContractInfo[]
): Promise<ProcessedPayment> {
  const systemPrompt = `Du bist ein Experte für die Zuordnung von BG-Zahlungen (Bürgergeld/Jobcenter) in einer Immobilienverwaltung.

KONTEXT - Aktive Mietverträge:
${contractContext}

AUFGABE:
Analysiere die Zahlung vom Jobcenter/Sozialamt und ordne sie dem richtigen Mieter zu.
- Extrahiere den Mieternamen aus dem Verwendungszweck
- Vergleiche mit den Mieternamen in den Verträgen
- Prüfe ob der Betrag zur Miete oder Kaution passt
- Bei "Kaution" im Verwendungszweck UND passendem Betrag → "Mietkaution"
- Sonst → "Miete"
- BG-Zahlungen sind IMMER Mietzahlungen oder Mietkautionen, NIEMALS Nichtmiete!`;

  const userPrompt = `BG-Zahlung (Jobcenter) analysieren:
- Betrag: ${payment.betrag} €
- Verwendungszweck: ${payment.verwendungszweck}
- Datum: ${payment.buchungsdatum}

Finde den passenden Mieter und kategorisiere die Zahlung. Dies ist IMMER eine Miete oder Mietkaution!`;

  try {
    const result = await callAI(systemPrompt, userPrompt);
    // BG-Zahlungen sind NIEMALS Nichtmiete — override if AI says so
    let kategorie = result.kategorie || "Miete";
    if (kategorie === "Nichtmiete" || kategorie === "Ignorieren") {
      kategorie = "Miete";
      console.log(`BG-Zahlung AI override: Kategorie "${result.kategorie}" → "Miete" (BG-Zahlungen sind immer Miete)`);
    }
    const ki = kiZuordnung(result, contracts);
    return {
      ...payment,
      mietvertrag_id: ki.mietvertrag_id,
      kategorie,
      zuordnungsgrund: `${result.zuordnungsgrund ?? "KI-Zuordnung"}${ki.hinweis}`,
      confidence: ki.confidence,
      selected: ki.selected
    };
  } catch (error) {
    console.error("BG-Zahlung AI Error:", error);
    return {
      ...payment,
      mietvertrag_id: null,
      kategorie: "Miete",
      zuordnungsgrund: "AI-Fehler bei BG-Zahlung",
      confidence: 0,
      selected: false
    };
  }
}

async function processRuecklastschrift(
  payment: Payment, 
  contractContext: string,
  contracts: ContractInfo[],
  ibanNichtIdentifizierend: boolean = false
): Promise<ProcessedPayment> {
  const systemPrompt = `Du bist ein Experte für die Zuordnung von Rücklastschriften in einer Immobilienverwaltung.

KONTEXT - Aktive Mietverträge:
${contractContext}

AUFGABE:
Analysiere die Rücklastschrift und finde den zugehörigen Mietvertrag.
- Suche im Verwendungszweck nach Hinweisen auf Objekt, Einheit oder Mietername
- Die Original-Lastschrift wurde vom Mieterkonto eingezogen und dann zurückgebucht
- Kategorie ist IMMER "Rücklastschrift"`;

  const userPrompt = `Rücklastschrift analysieren:
- Betrag: ${payment.betrag} €
- IBAN: ${payment.iban}${ibanNichtIdentifizierend ? SAMMELKONTO_HINWEIS : ""}
- Verwendungszweck: ${payment.verwendungszweck}
- Empfänger: ${payment.empfaengername || "N/A"}
- Datum: ${payment.buchungsdatum}`;

  try {
    const result = await callAI(systemPrompt, userPrompt);
    const ki = kiZuordnung(result, contracts);
    return {
      ...payment,
      mietvertrag_id: ki.mietvertrag_id,
      kategorie: "Rücklastschrift",
      zuordnungsgrund: `${result.zuordnungsgrund ?? "KI-Zuordnung"}${ki.hinweis}${ibanNichtIdentifizierend ? " (Sammelkonto, bitte prüfen)" : ""}`,
      confidence: ki.confidence,
      selected: ki.selected && !ibanNichtIdentifizierend
    };
  } catch (error) {
    console.error("Rücklastschrift AI Error:", error);
    return {
      ...payment,
      mietvertrag_id: null,
      kategorie: "Rücklastschrift",
      zuordnungsgrund: "AI-Fehler bei Rücklastschrift",
      confidence: 0,
      selected: false
    };
  }
}

// ============= STANDARD PAYMENT AI PROCESSING =============

async function processStandardPayment(
  payment: Payment, 
  contractContext: string,
  contracts: ContractInfo[],
  nichtmieteVerdacht: boolean = false,
  ibanNichtIdentifizierend: boolean = false
): Promise<ProcessedPayment> {
  const verwendungszweck = (payment.verwendungszweck || "").toLowerCase();
  
  // Check if payment looks like rent or BKA based on keywords
  const looksLikeRent = verwendungszweck.includes("miete") ||
                        verwendungszweck.includes("miet") ||
                        verwendungszweck.includes("bv.") ||
                        isBetriebskostenabrechnung(verwendungszweck);
  
  if (!looksLikeRent && !nichtmieteVerdacht) {
    // Doesn't look like rent, skip AI
    return {
      ...payment,
      mietvertrag_id: null,
      kategorie: "Nichtmiete",
      zuordnungsgrund: "Keine Miet-Keywords erkannt",
      confidence: 50,
      selected: false
    };
  }

  const nichtmieteHinweis = nichtmieteVerdacht 
    ? `\n\nHINWEIS: Diese Zahlung wurde regelbasiert als mögliche Nichtmiete erkannt (Empfänger/Verwendungszweck passt zu bekannten Versorgern, Kommunen oder Darlehen). Prüfe trotzdem sorgfältig, ob es sich vielleicht doch um eine Mietzahlung handelt. Im Zweifelsfall kategorisiere als "Nichtmiete".`
    : '';

  const systemPrompt = `Du bist ein Experte für die Zuordnung von Mietzahlungen in einer Immobilienverwaltung.

KONTEXT - Aktive Mietverträge:
${contractContext}

AUFGABE:
Analysiere diese Zahlung und ordne sie dem richtigen Mieter zu.
- Extrahiere Namen aus dem Verwendungszweck (z.B. "Miete Salo Razgeen" → Suche nach "Salo" oder "Razgeen")
- Extrahiere Adressen/Immobilien-Namen aus dem KONTEXT oben und suche nach Übereinstimmungen im Verwendungszweck
- WICHTIG: Wenn "Miete" im Text steht, ist es IMMER eine Mietzahlung, NIEMALS Nichtmiete!
- Bei Kaution im Text UND passendem Betrag → Mietkaution
- Bei Mieternamen im Text → Miete für diesen Mieter
- Kommunale Zahlungen (Grundsteuer, Straßenreinigung, Schmutzwasser, Regenwasser) von Stadtkassen sind KEINE Mietzahlungen, auch wenn der Ortsname einer Immobilie vorkommt!
- Zahlungen an Versorgungsunternehmen, Versicherungen, Banken sind in der Regel Nichtmiete${nichtmieteHinweis}`;

  const userPrompt = `Zahlung analysieren:
- Betrag: ${payment.betrag} €
- IBAN: ${payment.iban}${ibanNichtIdentifizierend ? SAMMELKONTO_HINWEIS : ""}
- Verwendungszweck: ${payment.verwendungszweck}
- Empfänger: ${payment.empfaengername || "N/A"}
- Datum: ${payment.buchungsdatum}

Finde den passenden Mieter. Wenn "Miete" im Text steht, kategorisiere als "Miete"!`;

  try {
    const result = await callAI(systemPrompt, userPrompt);
    
    // Override: If "Miete" is in the text, force category to "Miete"
    let kategorie = result.kategorie || "Miete";
    if (verwendungszweck.includes("miete") && kategorie === "Nichtmiete") {
      kategorie = "Miete";
    }
    
    const ki = kiZuordnung(result, contracts);
    return {
      ...payment,
      mietvertrag_id: ki.mietvertrag_id,
      kategorie: kategorie,
      zuordnungsgrund: `${result.zuordnungsgrund ?? "KI-Zuordnung"}${ki.hinweis}${ibanNichtIdentifizierend ? " (Sammelkonto, bitte prüfen)" : ""}`,
      confidence: ki.confidence,
      selected: ki.selected && !ibanNichtIdentifizierend
    };
  } catch (error) {
    console.error("Standard Payment AI Error:", error);
    // Fallback: If "Miete" in text, still categorize as Miete
    return {
      ...payment,
      mietvertrag_id: null,
      kategorie: verwendungszweck.includes("miete") ? "Miete" : "Nichtmiete",
      zuordnungsgrund: "AI-Fehler - manuelle Prüfung empfohlen",
      confidence: 0,
      selected: false
    };
  }
}

// ============= MAIN HANDLER =============

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Auth check
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  const authClient = createClient(Deno.env.get('SUPABASE_URL')!, oeffentlicherSchluessel(), { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: authError } = await authClient.auth.getUser();
  if (authError || !userData?.user?.id) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  // Die Function liest mit Service-Role alle Vertraege samt Mieternamen, schickt sie an das
  // KI-Gateway und meldet existingId von Zahlungen zurueck. Bis zum 27.10.2026 genuegte jedes
  // Login -- der Hausmeister bekam so Daten, die ihm die Admin-RLS auf zahlungen verwehrt.
  // Wie in classify-nebenkosten.
  const rollenClient = createClient(Deno.env.get('SUPABASE_URL')!, dienstSchluessel());
  const { data: istAdmin, error: rolleError } = await rollenClient.rpc('is_admin', { _user_id: userData.user.id });
  if (rolleError || istAdmin !== true) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = dienstSchluessel();
    const supabase = createClient(supabaseUrl, supabaseKey);

    const { payments, dryRun = true } = await req.json();

    if (!payments || !Array.isArray(payments)) {
      return new Response(
        JSON.stringify({ error: "payments Array erforderlich" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Gespeichert wird nur in der App (PaymentManagement, nach der Pruefmaske), die immer
    // dryRun: true schickt. Der fruehere Schreibpfad legte keine neue Buchung an, sondern
    // haengte jede vorhandene Buchung mit gleichem Tag, Betrag und IBAN um -- auch eine
    // andere als die gemeinte -- und verschluckte Fehler. Abgeschaltet am 27.10.2026.
    if (dryRun !== true) {
      return new Response(
        JSON.stringify({ error: "Speichern über process-payments wird nicht unterstützt; Zahlungen werden in der App übernommen." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log(`Received ${payments.length} payments (dryRun: ${dryRun})`);

    // Load DB rules, contracts, and sonderfall rules in parallel
    const [nichtmieteRegeln, contracts, sonderfallRegeln] = await Promise.all([
      getNichtmieteRegeln(supabase),
      getContractContext(supabase),
      getSonderfallRegeln(supabase)
    ]);
    
    console.log(`Loaded ${nichtmieteRegeln.length} Nichtmiete-Regeln, ${sonderfallRegeln.length} Sonderfall-Regeln, ${contracts.length} contracts`);
    // mieterPersonen dient nur dem Abgleich hier; Mieter-ids und Namensvarianten gehoeren nicht an die KI
    const contractContextString = JSON.stringify(contracts, (k, v) => (k === "mieterPersonen" ? undefined : v), 2);
    
    // Build Nichtmiete-Regeln context for AI
    const nichtmieteRegelnContext = nichtmieteRegeln.length > 0
      ? `\n\nWICHTIG - Bekannte Nichtmiete-Empfänger/Muster (aus Datenbank-Regeln):\n${nichtmieteRegeln.map(r => `- Typ: ${r.regel_typ}, Wert: "${r.wert}"${r.beschreibung ? ` (${r.beschreibung})` : ''}`).join('\n')}\nDiese Muster deuten STARK auf Nichtmiete hin (z.B. Versorger, kommunale Abgaben, Darlehen, Erstattungen). Prüfe aber trotzdem den Kontext - in seltenen Fällen könnte eine Zahlung mit solchem Empfänger doch eine Miete sein.`
      : '';

    // ============= DUPLIKATSPRÜFUNG (Hash + Fallback) =============
    
    // Schritt 1: Hashes für alle eingehenden Zahlungen berechnen
    const paymentHashes = await Promise.all(
      payments.map(async (payment: Payment) => ({
        payment,
        hash: await computePaymentHash(payment)
      }))
    );
    
    // Schritt 2: Gleiche Zeilen im selben Upload (gleicher Hash) zusammenfassen -- und zaehlen.
    // Bis zum 27.10.2026 fiel die zweite von zwei gleichen Zeilen als "Intra-Batch-Duplikat" weg.
    // Zwei gleiche Ueberweisungen am selben Tag (z. B. zwei Monatsmieten einzeln mit dem Text
    // "Miete") ergaben so eine Zahlung, der Rueckstand des Mieters war zu hoch. Jetzt gilt: Von
    // k gleichen Zeilen sind so viele schon vorhanden, wie der Bestand gleiche Buchungen hat.
    const gruppen = new Map<string, typeof paymentHashes>();
    for (const item of paymentHashes) {
      const gruppe = gruppen.get(item.hash);
      if (gruppe) gruppe.push(item);
      else gruppen.set(item.hash, [item]);
    }
    const uniqueInBatch = [...gruppen.values()].map(gruppe => gruppe[0]);

    // Hinweise an die Prüfmaske (Sammelkonten unten, aufgeteilte Zahlungen hier)
    const warnungen: string[] = [];

    // Fingerabdrücke aufgeteilter Originalbuchungen (Abnahmeprüfung 30.11.2026, 3.5) — einmal für den ganzen Upload
    const aufteilungen = await ladeAufteilungen(supabase, payments);
    if (aufteilungen === null) {
      warnungen.push("Aufgeteilte Zahlungen konnten diesmal nicht abgeglichen werden. Eine schon aufgeteilte Buchung kann erneut erscheinen — bitte in der Prüfmaske abwählen.");
    }

    // Schritt 3: DB-Duplikatsprüfung (bestehend + Hash-Vergleich), je Gruppe alle Treffer
    const bestandsTreffer = await Promise.all(
      uniqueInBatch.map(async ({ payment, hash }) => {
        const betrag = payment.betrag;
        const iban = payment.iban?.trim() || "";
        const verwendungszweck = payment.verwendungszweck?.trim() || "";

        const candidateDates = Array.from(
          new Set([payment.buchungsdatum, payment.wertstellungsdatum].filter(Boolean) as string[])
        );

        let treffer: string[] = [];
        // 1 = gleicher Tag per Hash, 2 = gleicher Tag per IBAN/Text, 3 = ±5 Tage
        let stufe = 1;

        // Primäre Prüfung: Exakter Match auf Datum + Betrag + IBAN + Verwendungszweck
        if (candidateDates.length > 0) {
          const { data, error } = await supabase
            .from("zahlungen")
            .select("id, iban, verwendungszweck, buchungsdatum, empfaengername")
            .eq("betrag", betrag)
            .in("buchungsdatum", candidateDates)
            .limit(50);
          // Ohne Bestand gaelte jede Buchung als neu (27.10.2026: Fehler wurde ignoriert)
          if (error) {
            console.error("Duplikatpruefung fehlgeschlagen:", error);
            throw new Error("Bestand für die Duplikatprüfung konnte nicht geladen werden");
          }

          const rows = (data as any[]) ?? [];
          
          // Hash-basierter Vergleich: Berechne Hash für jeden DB-Eintrag
          for (const row of rows) {
            const dbPayment: Payment = {
              buchungsdatum: row.buchungsdatum,
              betrag: row.betrag ?? betrag,
              iban: (row.iban ?? "").toString().trim(),
              verwendungszweck: (row.verwendungszweck ?? "").toString().trim(),
              empfaengername: (row.empfaengername ?? "").toString().trim()
            };
            const dbHash = await computePaymentHash(dbPayment);
            if (dbHash === hash) treffer.push(row.id);
          }
          
          // Fallback: Klassischer Vergleich (IBAN + Verwendungszweck)
          if (treffer.length === 0) {
            stufe = 2;
            treffer = rows.filter((row) => {
              const dbIban = (row.iban ?? "").toString().trim();
              const dbVz = (row.verwendungszweck ?? "").toString().trim();
              return dbIban === iban && dbVz === verwendungszweck;
            }).map((row) => row.id);
          }
        }

        // Fallback: date drift ±5 days
        if (treffer.length === 0 && payment.buchungsdatum) {
          stufe = 3;
          const base = new Date(`${payment.buchungsdatum}T00:00:00Z`);
          if (!Number.isNaN(base.getTime())) {
            const from = new Date(base);
            from.setUTCDate(from.getUTCDate() - 5);
            const to = new Date(base);
            to.setUTCDate(to.getUTCDate() + 5);

            const fromIso = from.toISOString().slice(0, 10);
            const toIso = to.toISOString().slice(0, 10);

            const { data, error } = await supabase
              .from("zahlungen")
              .select("id, iban, verwendungszweck, buchungsdatum")
              .eq("betrag", betrag)
              .gte("buchungsdatum", fromIso)
              .lte("buchungsdatum", toIso)
              .limit(200);
            if (error) {
              console.error("Duplikatpruefung fehlgeschlagen:", error);
              throw new Error("Bestand für die Duplikatprüfung konnte nicht geladen werden");
            }

            const rows = (data as any[]) ?? [];
            treffer = rows.filter((row) => {
              const dbIban = (row.iban ?? "").toString().trim();
              const dbVz = (row.verwendungszweck ?? "").toString().trim();
              return dbIban === iban && dbVz === verwendungszweck;
            }).map((row) => row.id);
          }
        }

        // Aufgeteilte Originalbuchung (3.5): zählt, wenn der Bestand nichts oder nur Schwächeres gefunden hat
        if (aufteilungen && aufteilungen.length > 0) {
          const geteilt = await aufgeteilteTreffer(payment, hash, aufteilungen);
          if (geteilt.treffer.length > 0 && (treffer.length === 0 || geteilt.stufe < stufe)) {
            treffer = geteilt.treffer;
            stufe = geteilt.stufe;
          }
        }

        return { hash, treffer: [...new Set(treffer)], stufe };
      })
    );

    // Jede Bestandsbuchung deckt hoechstens eine Importzeile, auch ueber Gruppen hinweg; Treffer
    // am selben Tag vor der ±5-Tage-Suche. Sonst galten zwei Mieten am 01. und 03. mit gleichem
    // Betrag und Text als vorhanden, obwohl nur eine im Bestand stand (Review 27.10.2026).
    const bestandsId = new Map<(typeof paymentHashes)[number], string | null>();
    const vergeben = new Set<string>();
    for (const { hash, treffer } of [...bestandsTreffer].sort((a, b) => a.stufe - b.stufe)) {
      const frei = treffer.filter((id) => !vergeben.has(id));
      for (const { item, existingId } of teileNachBestand(gruppen.get(hash) ?? [], frei)) {
        bestandsId.set(item, existingId);
        if (existingId) vergeben.add(existingId);
      }
    }
    // Ergebnis in der Reihenfolge der CSV, nicht nach Gruppen
    const duplicateChecks = paymentHashes.map((item) => {
      const existingId = bestandsId.get(item) ?? null;
      return { payment: item.payment, isDuplicate: existingId !== null, existingId };
    });

    const newPayments = duplicateChecks.filter(c => !c.isDuplicate).map(c => c.payment);
    const duplicates = duplicateChecks.filter(c => c.isDuplicate).map(c => ({
      ...c.payment,
      existingId: c.existingId
    }));

    console.log(`Duplikatsprüfung: ${newPayments.length} neue, ${duplicates.length} bereits vorhanden`);

    if (newPayments.length === 0) {
      return new Response(
        JSON.stringify({ 
          success: true, 
          dryRun,
          stats: {
            total: payments.length,
            neue: 0,
            duplikate: duplicates.length,
            zugeordnet: 0,
            nicht_zugeordnet: 0,
            nach_kategorie: { miete: 0, mietkaution: 0, ruecklastschrift: 0, nichtmiete: 0, betriebskostenabrechnung: 0 },
            durchschnittliche_konfidenz: 0
          },
          results: [],
          duplicates,
          warnungen
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // IBANs, die fuer mehrere fremde, nicht verbundene Vertraege gezahlt haben, zaehlen nicht als
    // Mieterkonto (28.10.2026). Scheitert der Verlauf auch nach Wiederholung, laeuft der Import ohne
    // diese Erkennung weiter; die App zeigt die Warnung und traegt dann keine Bankkonten nach.
    let verlauf = new Map<string, Set<string>>();
    let sammelkontenGeprueft = true;
    try {
      verlauf = await ladeZahlungsverlauf(supabase, [...new Set(newPayments.flatMap((p: Payment) => ibanSchreibweisen(p.iban)))]);
    } catch (e) {
      console.error("Sammelkonto-Erkennung entfällt:", e instanceof Error ? e.message : e);
      sammelkontenGeprueft = false;
      warnungen.push("Sammel- und Bankkonten konnten diesmal nicht erkannt werden (Zahlungsverlauf nicht geladen). IBAN-Treffer bitte besonders prüfen; Bankverbindungen werden bei dieser Übernahme nicht am Vertrag nachgetragen.");
    }
    const nichtIdentifizierend = nichtIdentifizierendeIbans(contracts, verlauf);
    console.log(`${nichtIdentifizierend.size} IBAN(s) im Upload zahlen für mehrere fremde Verträge`);

    const results: ProcessedPayment[] = [];
    const needsAI: { payment: Payment; type: string }[] = [];

    // PHASE 1: Fast rule-based matching
    for (const payment of newPayments) {
      // FIRST: Check DB-basierte Sonderfall-Regeln BEFORE any other logic
      const sonderfallResult = checkSonderfallRegeln(payment, sonderfallRegeln, contracts);
      if (sonderfallResult) {
        results.push(sonderfallResult);
        continue;
      }
      
      const paymentType = categorizePaymentType(payment, nichtmieteRegeln);
      
      if (paymentType === "nichtmiete") {
        // Statt hartem Block → an KI weiterleiten mit Nichtmiete-Hinweis
        needsAI.push({ payment, type: "nichtmiete_verdacht" });
      } else if (paymentType === "retoure") {
        const ibanTextMatch = matchRuecklastschriftByVerwendungszweckIban(payment, contracts);
        if (ibanTextMatch) {
          results.push(ibanTextMatch);
        } else {
          const ruleMatch = matchPaymentByRules(payment, contracts, sonderfallRegeln, nichtIdentifizierend);
          if (ruleMatch) {
            results.push({
              ...ruleMatch,
              kategorie: "Rücklastschrift",
              zuordnungsgrund: `Rücklastschrift: ${ruleMatch.zuordnungsgrund}`
            });
          } else {
            needsAI.push({ payment, type: "retoure" });
          }
        }
      } else if (paymentType === "bg_zahlung") {
        // BG-Zahlung: Erst regelbasiertes Namens-Matching, dann KI als Fallback
        const bgMatch = matchBGPaymentByName(payment, contracts);
        if (bgMatch) {
          results.push(bgMatch);
        } else {
          console.log(`BG-Zahlung: Kein regelbasierter Match für "${payment.verwendungszweck}" — weiter an KI`);
          needsAI.push({ payment, type: "bg_zahlung" });
        }
      } else {
        const ruleMatch = matchPaymentByRules(payment, contracts, sonderfallRegeln, nichtIdentifizierend);
        if (ruleMatch) {
          results.push(ruleMatch);
        } else {
          if (payment.betrag < 0) {
            results.push({
              ...payment,
              mietvertrag_id: null,
              kategorie: "Nichtmiete",
              zuordnungsgrund: "Abbuchung ohne Vertragszuordnung",
              confidence: 50,
              selected: true
            });
          } else {
            needsAI.push({ payment, type: "standard" });
          }
        }
      }
    }

    console.log(`Rule-based: ${results.length} matched, ${needsAI.length} need AI`);

    // PHASE 2: AI processing (limited batch)
    const MAX_AI_CALLS = 20;
    const aiQueue = needsAI.slice(0, MAX_AI_CALLS);
    const skippedAI = needsAI.slice(MAX_AI_CALLS);

    for (const { payment, type } of aiQueue) {
      let processed: ProcessedPayment;
      
      console.log(`AI Processing: ${payment.betrag}€, Type: ${type}`);
      
      const sammelkonto = nichtIdentifizierend.has(normalisiereIban(payment.iban));
      if (type === "bg_zahlung") {
        processed = await processBGZahlung(payment, contractContextString + nichtmieteRegelnContext, contracts);
      } else if (type === "retoure") {
        processed = await processRuecklastschrift(payment, contractContextString + nichtmieteRegelnContext, contracts, sammelkonto);
      } else if (type === "nichtmiete_verdacht") {
        // Regelbasiert als Nichtmiete erkannt, KI soll final entscheiden
        processed = await processStandardPayment(payment, contractContextString + nichtmieteRegelnContext, contracts, true, sammelkonto);
      } else if (type === "standard") {
        processed = await processStandardPayment(payment, contractContextString + nichtmieteRegelnContext, contracts, false, sammelkonto);
      } else {
        processed = {
          ...payment,
          mietvertrag_id: null,
          kategorie: "Nichtmiete",
          zuordnungsgrund: "Keine automatische Zuordnung möglich",
          confidence: 0,
          selected: false
        };
      }
      
      results.push(processed);
      await new Promise(resolve => setTimeout(resolve, 200));
    }

    for (const { payment } of skippedAI) {
      // For skipped payments, check if they look like rent based on keywords
      const vzLower = (payment.verwendungszweck || "").toLowerCase();
      const looksLikeRent = vzLower.includes("miete") || vzLower.includes("miet") || vzLower.includes("bv.");
      
      results.push({
        ...payment,
        mietvertrag_id: null,
        kategorie: looksLikeRent ? "Miete" : "Nichtmiete",
        zuordnungsgrund: "Nicht verarbeitet (Batch-Limit) - manuelle Prüfung empfohlen",
        confidence: 0,
        selected: false
      });
    }

    // Abbuchungen nie als Miete vorauswählen (Abnahmeprüfung 30.11.2026, 3.3) — an einer Stelle für alle Pfade
    for (let i = 0; i < results.length; i++) results[i] = abbuchungNurAlsVorschlag(results[i]);

    // Statistics
    const stats = {
      total: payments.length,
      neue: newPayments.length,
      duplikate: duplicates.length,
      zugeordnet: results.filter(r => r.mietvertrag_id).length,
      nicht_zugeordnet: results.filter(r => !r.mietvertrag_id).length,
      nach_kategorie: {
        miete: results.filter(r => r.kategorie === "Miete").length,
        mietkaution: results.filter(r => r.kategorie === "Mietkaution").length,
        ruecklastschrift: results.filter(r => r.kategorie === "Rücklastschrift").length,
        nichtmiete: results.filter(r => r.kategorie === "Nichtmiete").length,
        betriebskostenabrechnung: results.filter(r => r.kategorie === "Betriebskostenabrechnung").length,
      },
      durchschnittliche_konfidenz: results.length > 0 
        ? Math.round(results.reduce((sum, r) => sum + r.confidence, 0) / results.length)
        : 0
    };

    return new Response(
      JSON.stringify({ 
        success: true, 
        dryRun,
        stats,
        results,
        duplicates,
        // Die App traegt diese IBANs nach der Uebernahme nicht als Bankkonto am Vertrag nach
        // (ibanFuerNachtrag, 28.10.2026); null = nicht geprueft, dann gar kein Nachtrag
        nicht_identifizierende_ibans: sammelkontenGeprueft ? [...nichtIdentifizierend] : null,
        warnungen
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("process-payments error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unbekannter Fehler" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
