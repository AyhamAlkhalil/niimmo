/**
 * Stand des Mietvertrags als Schriftstück — getrennt vom Mietverhältnis im System (seit 11.11.2026: „den Mietvertrag
 * als PDF zu erzeugen ist ein anderer Prozess als einen Mietvertrag im System zu haben“). Grundlage sind die
 * Dokumente der Kategorie „Mietvertrag“ am Vertrag und der Merker `unterschrift_ausstehend`.
 *
 * Seit dem 30.11.2026 liegt die Fachlogik in `supabase/functions/_shared/vertragsdokumente.ts`, damit der MCP-Server
 * (Claude) Vertragsdokumente mit derselben Regel ablegt und anzeigt. Dort steht auch, woran eine Fassung zu erkennen
 * ist: an `dokumente.dokumentart` (entwurf, unterschrieben, anlage, ergaenzend), im Altbestand ohne Art am Pfad
 *  - unterschrieben: `mietvertraege/<vertrag>/Mietvertrag_unterschrieben_<stempel>.<endung>` (Nachreichen, Hochladen)
 *  - erstellt:       `mietvertraege/<vertrag>/Mietvertrag_<jjjj-mm-tt>_<hhmmss>.pdf` (Generator am Vertrag) oder
 *                    `mietvertrag-entwuerfe/<entwurf>/Mietvertrag_Entwurf_<stempel>.pdf` (Vermietungsablauf bis 11.11.2026)
 *  - hochgeladen:    alles andere — live am 12.11.2026 643 Dateien an 121 Verträgen aus dem Reiter Dokumente, fast
 *                    immer der eingescannte unterschriebene Vertrag.
 * Anlagen und ergänzende Dokumente zählen nie als Fassung.
 */
export {
  DOKUMENTART_TEXT,
  DOKUMENTARTEN,
  dokumentartAusPfad,
  fassungArt,
  fassungDatum,
  fassungenStand,
  istDokumentart,
  kurzHash,
  sha256Hex,
  stempel,
  vertragsdokumentPfad,
  vertragsdokumenteUebersicht,
  vertragsKennungAus,
  vertragsTitel,
  vorlagePfad,
  VORLAGE_TYPEN,
  wirksameArt,
  zufallsteil,
} from '../../../supabase/functions/_shared/vertragsdokumente.ts';
export type {
  Dokumentart,
  FassungArt,
  FassungenStand,
  KennungRoh,
  TitelArt,
  VersionsEintrag,
  VertragsDokument,
  VertragsdokumenteUebersicht,
  VertragsKennung,
} from '../../../supabase/functions/_shared/vertragsdokumente.ts';
