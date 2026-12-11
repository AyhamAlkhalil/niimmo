/**
 * Firmenstammdaten des Absenders für App UND Edge Functions (Deno kann `src/` nicht importieren).
 *
 * `src/config/company.ts` baut darauf auf. Bis zum 30.11.2026 trugen die Mails an Mieter (Mahnung, Kündigungs-
 * bestätigung, Betriebskostenabrechnung) keine Pflichtangaben nach § 35a GmbHG, und die Mahnungsmail firmierte als
 * „NilImmo Hausverwaltung“ (Abnahmeprüfung 30.11.2026). Maßgeblich ist der Handelsregisterauszug, siehe company.ts.
 *
 * Ohne Importe halten, damit Vitest und Deno die Datei gleichermaßen laden.
 */
export const FIRMA = {
  name: 'NiImmo Wohnungsbaugesellschaft mbH',
  nameKurz: 'NiImmo Wohnungsbaugesellschaft',
  strasse: 'Egestorffstraße 11',
  plzOrt: '31319 Sehnde',
  ort: 'Sehnde',
  email: 'info@niimmo.de',
  telefon: '05138 - 600 72 72',
  /** Steht im Rückfragenblock jedes Schreibens (briefbogen.ts) */
  fax: '05138 - 600 72 79',
  /** Geschäftsführer in der im Handelsregister eingetragenen Reihenfolge. */
  geschaeftsfuehrer: 'Ayhan Yeyrek, Denis Mikyas',
  register: {
    gericht: 'Amtsgericht Hildesheim',
    abteilung: 'Handelsregister B',
    nummer: 'HRB 208111',
    euid: 'DEP2408.HRB208111',
  },
  /** Wohnungsbaugesellschaft laut Geschäftsführung vom 17.11.2026 (nicht die Holding …50817). */
  steuernummer: '16/204/50884',
  /** Fußzeile des Briefbogens */
  gewerbeerlaubnis: {
    grundlage: 'Gewerbeerlaubnis nach § 34c GewO',
    aufsicht: 'IHK Hannover',
  },
} as const;

/**
 * Ansprechpartner im Kontaktkasten der Betriebskostenabrechnung (bis 11.12.2026 nur in src/config/company.ts; seitdem
 * hier, weil der MCP-Server die Abrechnung mit demselben Generator setzt).
 */
export const ANSPRECHPARTNER = {
  name: 'Denis Baris Mikyas',
  unterschrift: 'Denis Mikyas',
  funktion: 'Geschäftsführer',
  telefon: '05138 - 600 72 72',
  fax: FIRMA.fax,
  email: 'mikyas@niimmo.de',
} as const;

/** „Name, Straße, PLZ Ort“ in einer Zeile */
export function anschriftEinzeilig(): string {
  return `${FIRMA.name}, ${FIRMA.strasse}, ${FIRMA.plzOrt}`;
}

/** Zeilen der Brieffußzeile, linke Spalte (Betriebskostenabrechnung, Übergabeprotokoll) */
export function rechtlichesZeilen(): string[] {
  return [
    `Vertretungsberechtigte Geschäftsführer: ${FIRMA.geschaeftsfuehrer}`,
    `Registrierung: ${FIRMA.register.nummer} | ${FIRMA.register.gericht}`,
    `${FIRMA.gewerbeerlaubnis.grundlage} | ${FIRMA.gewerbeerlaubnis.aufsicht}`,
    `Steuer-Nr.: ${FIRMA.steuernummer}`,
  ];
}

function html(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Pflichtangaben nach § 35a GmbHG als Textzeilen (Rechtsform, Sitz, Registergericht, Nummer, Geschäftsführer). */
export function pflichtangabenZeilen(): string[] {
  return [
    `${FIRMA.name} · ${FIRMA.strasse} · ${FIRMA.plzOrt}`,
    `Sitz: ${FIRMA.ort} · Registergericht: ${FIRMA.register.gericht} · ${FIRMA.register.nummer}`,
    `Geschäftsführer: ${FIRMA.geschaeftsfuehrer}`,
  ];
}

/** Fußzeile für HTML-Mails an Mieter. */
export function pflichtangabenHtml(): string {
  return pflichtangabenZeilen()
    .map(
      (zeile, i) =>
        `<p style="margin:${i === 0 ? '0' : '2px 0 0'};font-size:11px;color:#888;text-align:center;">${html(zeile)}</p>`,
    )
    .join('\n');
}

/** Fußzeile für den Textteil einer Mail. */
export function pflichtangabenText(): string {
  return pflichtangabenZeilen().join('\n');
}
