/**
 * Firmenstammdaten für Schriftverkehr (PDF, E-Mail).
 *
 * Einzige Quelle für den Absender. Bis zum 06.09.2026 standen die Angaben in
 * sieben Generatoren verstreut und widersprachen sich: Straße („Egerstorffstraße"
 * gegen „Egestorffstraße"), Postleitzahl (33119 gegen 31319), Handelsregister
 * (HRB 208151 gegen 208111) und Steuernummer (…50864 gegen …50884). Die
 * Betriebskostenabrechnung — der einzige Generator, der diese Datei schon nutzte —
 * trug deshalb als einziges Schreiben die falsche Anschrift.
 *
 * Maßgeblich ist seit dem 06.09.2026 der Handelsregisterauszug (Kundenauskunft):
 * NiImmo Wohnungsbaugesellschaft mbH, Amtsgericht Hildesheim HRB 208111,
 * EUID DEP2408.HRB208111, Egestorffstr. 11, 31319 Sehnde.
 *
 * Nicht verwechseln: Der Absender ist die Verwaltung. Die Vertragspartei eines
 * Mietvertrags steht in der Tabelle `vermieter` und kann eine andere Gesellschaft
 * sein (NiImmo Projektentwicklung & Bau GmbH & Co. KG, HRA 202284).
 *
 * Seit dem 30.11.2026 kommen Name, Anschrift, Register, Geschäftsführer und Steuernummer aus
 * `supabase/functions/_shared/firma.ts`, damit die Edge Functions (Deno) dieselben Angaben nutzen.
 */
import { FIRMA } from "../../supabase/functions/_shared/firma.ts";

export const COMPANY = {
  name: FIRMA.name,
  /** Kurzform ohne Rechtsform, wie sie in der Absenderzeile über der Anschrift steht. */
  nameKurz: FIRMA.nameKurz,
  strasse: FIRMA.strasse,
  plzOrt: FIRMA.plzOrt,
  ort: FIRMA.ort,
  /** Allgemeine Firmenadresse; die persönliche steht unter ansprechpartner.email. */
  email: FIRMA.email,
  get anschriftEinzeilig() {
    return `${this.name}, ${this.strasse}, ${this.plzOrt}`;
  },
  /** Absenderzeile über dem Anschriftenfeld (DIN 5008). */
  get absenderzeile() {
    return `${this.nameKurz}, ${this.strasse}, ${this.plzOrt}`;
  },

  ansprechpartner: {
    name: "Denis Baris Mikyas",
    unterschrift: "Denis Mikyas",
    funktion: "Geschäftsführer",
    telefon: "05138 - 600 72 72",
    fax: "05138 - 600 72 79",
    email: "mikyas@niimmo.de",
  },

  /** Geschäftsführer in der im Handelsregister eingetragenen Reihenfolge. */
  geschaeftsfuehrer: FIRMA.geschaeftsfuehrer,

  register: FIRMA.register,

  /**
   * Steuernummer der Wohnungsbaugesellschaft laut Geschäftsführung vom 17.11.2026:
   * „884 ist Wohnungsbaugesellschaft, 817 Holding“. Vom 06.09. bis 17.11.2026
   * druckte die Software 16/204/50864, das galt damals als bestätigt und war
   * falsch. Nicht verwechseln mit der Holding (Amtsgericht Hildesheim HRB 206538,
   * Steuer-Nr. 16/204/50817): Deren Nummern stehen in den E-Mail-Signaturen der
   * Geschäftsführer und gehören nicht auf Post der Wohnungsbaugesellschaft.
   */
  steuernummer: FIRMA.steuernummer,

  gewerbeerlaubnis: {
    grundlage: "Gewerbeerlaubnis nach § 34c GewO",
    aufsicht: "IHK Hannover",
  },

  /** Zeilen der Brieffußzeile, linke Spalte. */
  get rechtliches(): string[] {
    return [
      `Vertretungsberechtigte Geschäftsführer: ${this.geschaeftsfuehrer}`,
      `Registrierung: ${this.register.nummer} | ${this.register.gericht}`,
      `${this.gewerbeerlaubnis.grundlage} | ${this.gewerbeerlaubnis.aufsicht}`,
      `Steuer-Nr.: ${this.steuernummer}`,
    ];
  },
} as const;
