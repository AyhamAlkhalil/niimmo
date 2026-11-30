/**
 * Hinweis beim Anlegen einer Monatsmiete von Hand (CreateForderungModal), Review 30.11.2026 zu Befund 3.2.
 *
 * Eine von Hand angelegte Forderung vom Typ Miete über 0 € (ohne Rücklastschrift) für den laufenden oder einen
 * künftigen Monat vermerkt der DB-Trigger handforderung_sollmonat_vormerken in sollstellung_monate: Die nächtliche
 * Sollstellung legt für diesen Monat dann keine Monatsmiete mehr an — die Handforderung ersetzt sie. Steht die Miete
 * des Monats schon (laufender Monat nach dem 1.), kommt die Handforderung dagegen hinzu, und der Mieter schuldet beide.
 * Eine Nachforderung neben der Miete (Schadensersatz, Reparatur) gehört in „Sonstige“; der Hinweis legt das nahe.
 */
export interface MonatsmieteHinweis {
  /** ersetzt: Die Sollstellung legt den Monat nicht mehr an. zusaetzlich: Die Miete des Monats steht schon. */
  art: 'ersetzt' | 'zusaetzlich';
  text: string;
}

const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monatsname = (monat: string) => `${MONATE[Number(monat.slice(5, 7)) - 1] ?? monat.slice(5, 7)} ${monat.slice(0, 4)}`;
const euro = (betrag: number) => betrag.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Welcher Hinweis gilt? null, wenn keiner nötig ist: anderer Typ, vergangener Monat, Betrag 0 oder negativ (Minderung,
 * Gutschrift — der Trigger merkt dann nichts vor). Ein noch nicht lesbarer Betrag zählt wie ein positiver.
 *
 * @param sollmonat JJJJ-MM oder JJJJ-MM-TT
 * @param laufenderMonat JJJJ-MM in deutscher Zeit
 * @param vorhandeneMiete Betrag der schon angelegten Monatsmiete des Monats; null, wenn keine steht
 */
export function monatsmieteHinweis(p: {
  typ: string;
  sollmonat: string;
  betrag: number | null | undefined;
  laufenderMonat: string;
  vorhandeneMiete: number | null;
}): MonatsmieteHinweis | null {
  const monat = p.sollmonat.slice(0, 7);
  if (p.typ !== 'Miete' || !/^\d{4}-\d{2}$/.test(monat) || monat < p.laufenderMonat) return null;
  if (typeof p.betrag === 'number' && p.betrag <= 0) return null;
  const sonstige = 'Eine Nachforderung neben der Miete (z. B. Schadensersatz, Reparatur) bitte als „Sonstige“ anlegen.';
  if (p.vorhandeneMiete !== null) {
    return {
      art: 'zusaetzlich',
      text: `Für ${monatsname(monat)} steht schon eine Monatsmiete über ${euro(p.vorhandeneMiete)} €. Diese Forderung kommt hinzu — der Mieter schuldet dann beide. Eine geänderte Miete bitte an der vorhandenen Forderung ändern. ${sonstige}`,
    };
  }
  return {
    art: 'ersetzt',
    text: `Ersetzt die automatische Monatsmiete dieses Monats: Die Sollstellung legt für ${monatsname(monat)} dann keine Miete mehr an. ${sonstige}`,
  };
}
