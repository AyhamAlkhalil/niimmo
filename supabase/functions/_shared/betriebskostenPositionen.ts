/**
 * Betriebskostenpositionen der NiImmo-Hausvorlage (2.1–2.19) und ihre Kostenart in der Abrechnung.
 *
 * Seit 04.12.2026 in _shared: Die Abrechnung (auch im MCP-Server für Claude) muss wissen, welche Kostenarten ein
 * Vertrag ausdrücklich nicht umlegt. Der Generator (utils/mietvertrag/datenAusDb.ts) baut darauf auf.
 */

/** Letzte feste Position der Hausvorlage; alle sonstigen Betriebskosten stehen unter dieser Nummer. */
export const SONSTIGE_NUMMER = '2.19';

/** Sonstige Betriebskosten: 2.19 und die von Hand angefügten (intern ab 2.20). */
export function istSonstigePosition(nummer: string): boolean {
  const m = /^2\.(\d+)$/.exec(nummer.trim());
  return !!m && Number(m[1]) >= 19;
}

/**
 * Kostenarten in der Nummerierung der NiImmo-Hausvorlage.
 *
 * Sie geht bis 2.19 und weicht damit bewusst von der BetrKV ab, die unter
 * 2.17 nur „sonstige Betriebskosten" kennt: Rauchwarnmelder und Abgasmessung
 * sind dort eigene Zeilen. Genau so muessen sie im Vertrag stehen — nicht
 * benannte sonstige Betriebskosten sind nach § 556 Abs. 1 BGB nicht
 * umlagefaehig, eine Sammelzeile „sonstige" traegt also nichts.
 *
 * `kategorie` ist die Kostenart der Betriebskostenabrechnung, unter der diese
 * Kosten gebucht werden; deren Verteilerschlüssel gilt auch im Vertrag
 * (02.11.2026). Die Abrechnung muss dem vereinbarten Schlüssel folgen und kennt
 * Wohnfläche, Personen, Einheit und seit 10.11.2026 den je Nutzungsperiode
 * eingetragenen Verbrauch. Bis zum 02.11.2026 druckte der Vertrag eigene
 * Vorgaben — Wasser „nach erfasstem Verbrauch", Kabel „nach Nutzerzahl" —,
 * während die Abrechnung nach Personentagen und Einheiten verteilte.
 * Rauchwarnmelder laufen dort unter „Sonstige Betriebskosten", die
 * Abgasmessung unter der Schornsteinreinigung (Kehr- und Messgebühren).
 */
export const POSITIONEN: { nummer: string; bezeichnung: string; kategorie: string }[] = [
  { nummer: '2.1', bezeichnung: 'Laufende öffentliche Lasten des Grundstücks (Grundsteuer)', kategorie: 'grundsteuer' },
  { nummer: '2.2', bezeichnung: 'Kosten der Wasserversorgung', kategorie: 'wasserversorgung' },
  { nummer: '2.3', bezeichnung: 'Kosten der Entwässerung', kategorie: 'entwaesserung' },
  { nummer: '2.4', bezeichnung: 'Kosten des Betriebs und der Wartung der Heizungsanlage', kategorie: 'heizkosten' },
  { nummer: '2.5', bezeichnung: 'Kosten des Betriebs und der Wartung der Warmwasserversorgung', kategorie: 'warmwasserkosten' },
  { nummer: '2.6', bezeichnung: 'Kosten verbundener Heizungs- und Warmwasserversorgungsanlagen', kategorie: 'verbundene_anlagen' },
  { nummer: '2.7', bezeichnung: 'Kosten des Betriebs des Personen- oder Lastenaufzugs', kategorie: 'aufzug' },
  { nummer: '2.8', bezeichnung: 'Kosten der Straßenreinigung und Müllbeseitigung', kategorie: 'strassenreinigung_muell' },
  { nummer: '2.9', bezeichnung: 'Kosten der Gebäudereinigung und Ungezieferbekämpfung', kategorie: 'gebaeudereinigung' },
  { nummer: '2.10', bezeichnung: 'Kosten der Gartenpflege', kategorie: 'gartenpflege' },
  { nummer: '2.11', bezeichnung: 'Kosten der Beleuchtung', kategorie: 'beleuchtung' },
  { nummer: '2.12', bezeichnung: 'Kosten der Schornsteinreinigung', kategorie: 'schornsteinreinigung' },
  { nummer: '2.13', bezeichnung: 'Kosten der Sach- und Haftpflichtversicherung', kategorie: 'versicherungen' },
  { nummer: '2.14', bezeichnung: 'Kosten für den Hauswart', kategorie: 'hauswart' },
  { nummer: '2.15', bezeichnung: 'Kosten für Antennen- und Kabelanschluss', kategorie: 'antenne_kabel' },
  { nummer: '2.16', bezeichnung: 'Kosten des Betriebs der Einrichtungen für die Wäschepflege', kategorie: 'waeschepflege' },
  { nummer: '2.17', bezeichnung: 'Kosten des Betriebs der Rauchwarnmeldeeinrichtung', kategorie: 'sonstige_betriebskosten' },
  { nummer: '2.18', bezeichnung: 'Kosten der Abgasmessung', kategorie: 'schornsteinreinigung' },
  { nummer: '2.19', bezeichnung: 'Sonstige Betriebskosten', kategorie: 'sonstige_betriebskosten' },
];


/** Kostenart der Abrechnung zu einer Vertragsposition; weitere sonstige (ab 2.20) wie 2.19. */
export function kategorieDerPosition(nummer: string): string | undefined {
  return (
    POSITIONEN.find(s => s.nummer === nummer)?.kategorie ??
    (istSonstigePosition(nummer) ? 'sonstige_betriebskosten' : undefined)
  );
}

/**
 * Kostenarten der Abrechnung (`BETRKV_KATEGORIEN`-ID), die ein Vertrag ausdrücklich nicht umlegt — ihr Anteil
 * bleibt beim Vermieter. Eine Kostenart zählt nur dann, wenn der Vertrag sie nennt und keine ihrer Positionen
 * umlegt: Rauchwarnmelder (2.17), sonstige (2.19 und ab 2.20) fallen gemeinsam unter „Sonstige“, die
 * Abgasmessung (2.18) unter die Schornsteinreinigung. Bis 06.11.2026 verglich die Abrechnung die Vertragsnummer
 * mit der BetrKV-Nummer — ein nicht umgelegter Rauchwarnmelder erließ dem Mieter damit alle sonstigen Kosten.
 * Positionen ohne `umgelegt: false` gelten wie bisher als umgelegt; ohne Aufstellung (Altverträge) bleibt alles umgelegt.
 */
export function nichtUmgelegteKategorien(positionen: unknown): Set<string> {
  const umgelegtJeKategorie = new Map<string, boolean>();
  if (!Array.isArray(positionen)) return new Set();
  for (const p of positionen) {
    if (!p || typeof p !== 'object') continue;
    const nummer = (p as { nummer?: unknown }).nummer;
    if (typeof nummer !== 'string' || !nummer.trim()) continue;
    const kategorie = kategorieDerPosition(nummer.trim());
    if (!kategorie) continue;
    const umgelegt = (p as { umgelegt?: unknown }).umgelegt !== false;
    umgelegtJeKategorie.set(kategorie, (umgelegtJeKategorie.get(kategorie) ?? false) || umgelegt);
  }
  return new Set([...umgelegtJeKategorie].filter(([, umgelegt]) => !umgelegt).map(([kategorie]) => kategorie));
}
