// Rechte für Claude (MCP-Konnektor) je Admin-Konto (30.11.2026). Eine Quelle für die App (Schalter unter System →
// Claude-Zugang) und den MCP-Server. Ohne Importe, damit Vite und Deno die Datei gleich laden.
//
// Die Rolle admin gibt Claude den Zugang überhaupt; welche Dokumente Claude in diesem Konto ablegen darf, regeln diese
// vier Rechte zusätzlich. Die Datenbank setzt sie für jeden Schreibvorgang mit einem Token aus dem OAuth-Ablauf
// (Claim client_id) selbst durch (Migration 20261130170000, ki_recht_meldung); der MCP-Server prüft vorher, damit
// Claude keine Datei umsonst hochlädt.

export const KI_RECHTE = [
  'dokumente_ablegen',
  'vertragsentwuerfe_ablegen',
  'unterschriebene_vertraege_ablegen',
  'vorlagen_pflegen',
] as const;
export type KiRecht = (typeof KI_RECHTE)[number];

export const KI_RECHT_TEXT: Record<KiRecht, { titel: string; beschreibung: string; tun: string }> = {
  dokumente_ablegen: {
    titel: 'Dokumente ablegen',
    beschreibung: 'Allgemeine Dokumente an Verträgen und Objekten hochladen, umsortieren und löschen (nicht Kategorie Mietvertrag).',
    tun: 'Dokumente abzulegen oder zu ändern',
  },
  vertragsentwuerfe_ablegen: {
    titel: 'Vertragsentwürfe ablegen',
    beschreibung: 'Entwürfe, Anlagen und ergänzende Dokumente zum Mietvertrag hochladen.',
    tun: 'Vertragsentwürfe, Anlagen und ergänzende Dokumente zum Mietvertrag abzulegen',
  },
  unterschriebene_vertraege_ablegen: {
    titel: 'Unterschriebene Verträge ablegen',
    beschreibung: 'Die unterschriebene Fassung hochladen — sie hebt „Unterschrift ausstehend“ am Vertrag auf.',
    tun: 'unterschriebene Mietverträge abzulegen',
  },
  vorlagen_pflegen: {
    titel: 'Vorlagen pflegen',
    beschreibung: 'Neue Versionen der Mietvertragsvorlage hochladen und als aktiv setzen.',
    tun: 'Mietvertragsvorlagen zu pflegen',
  },
};

/** Wortgleich mit public.ki_recht_meldung() der Datenbank — der Test vergleicht beide */
export function ohneKiRechtMeldung(recht: KiRecht): string {
  return `Dieses Konto hat für Claude kein Recht, ${KI_RECHT_TEXT[recht].tun}. Ein Admin kann es in der App unter System → Claude-Zugang erteilen.`;
}

/** Welches Recht ein Upload braucht: Vorlage, unterschriebene Fassung, übrige Vertragsdokumente, sonst allgemein */
export function noetigesKiRecht(a: { ziel?: 'dokument' | 'vorlage' | null; dokumentart?: string | null }): KiRecht {
  if (a.ziel === 'vorlage') return 'vorlagen_pflegen';
  if (a.dokumentart === 'unterschrieben') return 'unterschriebene_vertraege_ablegen';
  if (a.dokumentart) return 'vertragsentwuerfe_ablegen';
  return 'dokumente_ablegen';
}

export interface KiRechtZeile {
  user_id: string;
  recht: string;
}

export interface AdminMitRechten {
  userId: string;
  name: string;
  rechte: Record<KiRecht, boolean>;
}

/**
 * Tabelle der Schalter: je Admin die vier Rechte. Namen aus dem Benutzerverzeichnis (app_benutzer.auth_user_id),
 * sonst die gekürzte Kennung — nicht jedes Konto hat dort einen Eintrag.
 */
export function rechteMatrix(
  adminIds: readonly string[],
  rechte: readonly KiRechtZeile[],
  namen: ReadonlyMap<string, string>,
): AdminMitRechten[] {
  const vorhanden = new Set(rechte.map((r) => `${r.user_id}:${r.recht}`));
  return [...new Set(adminIds)]
    .map((userId) => ({
      userId,
      name: namen.get(userId)?.trim() || `Konto ${userId.slice(0, 8)}`,
      rechte: Object.fromEntries(KI_RECHTE.map((r) => [r, vorhanden.has(`${userId}:${r}`)])) as Record<KiRecht, boolean>,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
