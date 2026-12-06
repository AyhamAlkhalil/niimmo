/**
 * Erzeugt den Mietvertrag als PDF — Formular links, Live-Vorschau rechts.
 *
 * Das Muster folgt `MahnungErstellungModal`. Der E-Mail-Schritt entfällt: Ein
 * Mietvertrag wird nicht versendet, er wird ausgedruckt, unterschrieben und
 * als unterschriebene Fassung wieder hochgeladen.
 *
 * Seit dem 11.11.2026 der einzige Weg zum Mietvertrag als PDF: Die Vermietung schließt ohne ihn ab (Nutzer: „die
 * Erstellung des Mietvertrags ist optional und kann jederzeit nachträglich erzeugt werden“), und er entsteht hier am
 * laufenden Vertrag — von der Einheit aus oder in den Vertragsdetails. Deshalb jetzt auch mit Schlüsseln und
 * Besichtigung und auf dem Handy bedienbar (wie der Vermietungsdialog seit dem 10.11.2026).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Eye, FileText, Loader2, Save } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { useActivityLog } from '@/hooks/useActivityLog';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useMietvertragAnlagen } from '@/hooks/useMietvertragAnlagen';
import { useVermieterUnterzeichnerVorschlag } from '@/hooks/useVermieterUnterzeichnerVorschlag';
import { useMietvertragPdfDaten } from '@/hooks/useMietvertragPdfDaten';
import { useSchliessenMitRueckfrage } from '@/hooks/useSchliessenMitRueckfrage';
import { nachDokumentFehlerText, raeumeNachDokumentFehlerAuf } from '@/services/dokumentZeile';
import { legeVertragsdokumentAb } from '@/services/vertragsdokumentAblage';
import { mieterRueckschreibungen } from '@/utils/mietvertrag/mieterRueckschreiben';
import { supabase } from '@/integrations/supabase/client';
import { hatBlocker, pruefeVertragsdaten, type Befund } from '@/utils/mietvertrag/pflichtpruefung';
import VermieterStammdatenDialog from '@/components/dashboard/VermieterStammdatenDialog';
import { AENDERUNGEN } from '@/utils/mietvertrag/wohnraumKlauseln';
import { schluesselFuerDb } from '@/utils/mietvertrag/entwurf';
import { vertragsTitel } from '@/utils/mietvertrag/fassungen';
import { brauchtUnterzeichnerWahl, gewaehlterUnterzeichner } from '@/utils/mietvertrag/vertretung';
import { positionFuerDb, type MieterDaten, type MietvertragDaten } from '@/utils/mietvertrag/typen';
import { schriftstueckPfad } from '@/utils/storagePfad';
import { useVertragsvorschau } from '@/hooks/useVertragsvorschau';
import { useAktivesVertragsgeruest } from '@/hooks/useAktivesVertragsgeruest';
import { geruestVorlageVersion } from '@/services/vertragsgeruest';
import { PruefungsHinweise, UngueltigeZahlFelder, VertragsVorschau } from './mietvertrag-formular/Bausteine';
import { PdfAnlagenFelder, type GewaehlteAnlage } from './mietvertrag-formular/PdfAnlagen';
import {
  BetriebskostenEditor,
  KlauselFelder,
  MieteranschriftFelder,
  MietsacheFelder,
  MindestmietdauerFelder,
  ObjektAngabenFelder,
  SchluesselFelder,
} from './mietvertrag-formular/Abschnitte';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  vertragId: string;
  /**
   * Vertrag, zu dem noch keine unterschriebene Fassung vorliegt (seit 11.11.2026): Dann unterschreibt in der Regel, wer
   * ihn anlegt — vorbelegt wie früher im Vermietungsablauf. Für einen schon unterschriebenen Vertrag bleibt die Wahl
   * offen: Wer damals unterschrieben hat, steht nicht am Vertrag.
   */
  ersteFassung?: boolean;
}

export default function MietvertragErstellungModal({ isOpen, onClose, vertragId, ersteFassung = false }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { logActivity } = useActivityLog();
  const { data: geladen, isFetching, error } = useMietvertragPdfDaten(vertragId, isOpen);

  const [entwurf, setEntwurfRoh] = useState<MietvertragDaten | null>(null);
  const [speichert, setSpeichert] = useState(false);
  // Escape oder Klick daneben verwarf bis zum 30.11.2026 alle Eingaben ohne Rückfrage (Abnahmeprüfung, Abschnitt 6)
  const { versucheSchliessen, eingabeErfassen, markiereGeaendert, rueckfrageDialog } = useSchliessenMitRueckfrage({
    offen: isOpen,
    onClose,
    sperre: speichert,
  });
  // Sperrt sofort, nicht erst nach dem nächsten Rendern: Ein Doppelklick legte zwei Verträge an (Besprechung 12.11.2026)
  const speichertGerade = useRef(false);
  const [zeigeVermieter, setZeigeVermieter] = useState(false);

  // Weitere Anlagen (PDF, Besprechung 12.11.2026): je Öffnen mit den zuletzt gewählten vorbelegt
  const anlagenDaten = useMietvertragAnlagen(vertragId, isOpen);
  const [anlagen, setAnlagen] = useState<GewaehlteAnlage[]>([]);
  const anlagenBereit = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      anlagenBereit.current = false;
      setAnlagen([]);
    }
  }, [isOpen]);
  useEffect(() => {
    const daten = anlagenDaten.data;
    if (!isOpen || !daten || anlagenDaten.isFetching || anlagenBereit.current) return;
    anlagenBereit.current = true;
    // Gelöschte Dokumente fallen still heraus — sie stehen nicht mehr zur Wahl
    const gemerkt: GewaehlteAnlage[] = daten.gemerkt.flatMap(id => {
      const k = daten.kandidaten.find(x => x.id === id);
      return k ? [{ schluessel: k.id, titel: k.titel, dokumentId: k.id, pfad: k.pfad, datei: null }] : [];
    });
    // Was während des Ladens schon gewählt wurde, bleibt dahinter stehen (Review 12.11.2026)
    setAnlagen(alt => [...gemerkt, ...alt.filter(a => !gemerkt.some(g => g.dokumentId === a.dokumentId && !!a.dokumentId))]);
  }, [isOpen, anlagenDaten.data, anlagenDaten.isFetching]);

  // Je Öffnen einmal übernehmen, und zwar den frisch geladenen Stand. Bis zum 11.11.2026 setzte jedes Neuladen den
  // ganzen Entwurf zurück — etwa nach „PDF ansehen“ im neuen Tab (Fenster wieder im Vordergrund): Eingaben waren weg
  // (Review 11.11.2026). Später nachgeladen werden nur die Vermieter-Stammdaten, die man hier ergänzen kann.
  const uebernommen = useRef(false);
  // Mieter und ihre IDs aus derselben Abfrage, gemerkt im selben Moment wie der Entwurf (Abnahmeprüfung 30.11.2026,
  // 3.6): Ein späteres Neuladen ändert daran nichts — sonst könnten Formular und IDs auseinanderlaufen
  const ausgangMieter = useRef<{ mieter: MieterDaten[]; mieterIds: string[] } | null>(null);
  useEffect(() => {
    if (!isOpen) {
      uebernommen.current = false;
      ausgangMieter.current = null;
    }
  }, [isOpen]);
  useEffect(() => {
    if (!geladen || isFetching) return;
    const { mieterIds, ...daten } = geladen;
    if (!uebernommen.current) {
      uebernommen.current = true;
      ausgangMieter.current = { mieter: daten.mieter, mieterIds };
      setEntwurfRoh(daten);
      return;
    }
    setEntwurfRoh(d => (d ? { ...d, vermieter: daten.vermieter } : d));
  }, [geladen, isFetching]);

  // Jede Änderung im Formular zählt für die Rückfrage beim Schließen — auch Auswahlfelder ohne natives Element
  const setEntwurf = (aenderung: (d: MietvertragDaten) => MietvertragDaten) => {
    markiereGeaendert();
    setEntwurfRoh(d => (d ? aenderung(d) : d));
  };
  const aendereAnlagen: typeof setAnlagen = wert => {
    markiereGeaendert();
    setAnlagen(wert);
  };

  // Wer für den Vermieter unterschrieben hat, steht nicht am Vertrag — beim Nachdruck wird bewusst
  // gewählt statt mit dem Angemeldeten vorbelegt, sonst stünde womöglich der Falsche darin (Review 03.11.2026).
  // Bei der ersten Fassung unterschreibt in der Regel, wer sie anlegt (Kundenwunsch 03.11.2026).
  const unterzeichner = useVermieterUnterzeichnerVorschlag(ersteFassung ? entwurf?.vermieter.vertretenDurch : null);
  const unterzeichnerVorbelegt = useRef(false);
  useEffect(() => {
    if (!isOpen) unterzeichnerVorbelegt.current = false;
  }, [isOpen]);
  useEffect(() => {
    if (!ersteFassung || !entwurf || !unterzeichner.bereit || unterzeichnerVorbelegt.current) return;
    unterzeichnerVorbelegt.current = true;
    if (!unterzeichner.vorschlag || !brauchtUnterzeichnerWahl(entwurf.vermieter) || gewaehlterUnterzeichner(entwurf)) return;
    const vorschlag = unterzeichner.vorschlag;
    setEntwurfRoh(d => (d ? { ...d, unterzeichnerVermieter: vorschlag } : d));
  }, [ersteFassung, entwurf, unterzeichner.bereit, unterzeichner.vorschlag]);

  const befunde: Befund[] = useMemo(() => (entwurf ? pruefeVertragsdaten(entwurf) : []), [entwurf]);
  const blockiert = hatBlocker(befunde);
  // Ungültige Eurobeträge (z. B. „1.200“) sperren das Speichern (28.10.2026) — das Feld gibt
  // dann null weiter, und gespeichert würde eine leere Position
  const [ungueltigeZahlen, setUngueltigeZahlen] = useState<ReadonlySet<string>>(new Set());
  const meldeUngueltigeZahl = useCallback((schluessel: string, ungueltig: boolean) => {
    setUngueltigeZahlen(alt => {
      if (alt.has(schluessel) === ungueltig) return alt;
      const neu = new Set(alt);
      if (ungueltig) neu.add(schluessel);
      else neu.delete(schluessel);
      return neu;
    });
  }, []);
  const zahlFehler = ungueltigeZahlen.size > 0;
  // Text und Aufbau aus dem aktiven Vertragsgerüst (06.12.2026); ohne Gerüst kein PDF und kein Speichern
  const geruest = useAktivesVertragsgeruest(isOpen);
  // Scheitert ein Nachladen, bleibt data stehen — dann trotzdem sperren, die Fassung ist womöglich nicht mehr aktiv
  const geladenesGeruest = geruest.isError ? null : (geruest.data ?? null);
  const { pdfBlob, pdfUrl, erzeugt, aktuell, fehlgeschlagen } = useVertragsvorschau(entwurf, geladenesGeruest, isOpen, blockiert);
  const geruestText = geruest.isError
    ? `Das Vertragsgerüst konnte nicht geladen werden: ${geruest.error instanceof Error ? geruest.error.message : 'Unbekannter Fehler'}`
    : 'Das Vertragsgerüst (der Text des Vertrags) wird geladen …';
  // Die Vorschau-Spalte gibt es erst ab lg. Darunter kein verstecktes iframe — es lüde das PDF trotzdem (Handy)
  const mitVorschauSpalte = useMediaQuery('(min-width: 1024px)');

  /** Handy und Tablet: Der Browser öffnet das PDF selbst. */
  function pdfAnsehen() {
    if (aktuell && pdfBlob) {
      // Eigene Adresse, synchron im Klick — sonst blockt der Browser den Tab
      const adresse = URL.createObjectURL(pdfBlob);
      window.open(adresse, '_blank');
      setTimeout(() => URL.revokeObjectURL(adresse), 5 * 60_000);
      return;
    }
    toast({
      title: 'Noch keine Vorschau',
      description: !geladenesGeruest
        ? geruestText
        : blockiert
        ? 'Für das PDF fehlen Pflichtangaben — sie stehen oben im Formular.'
        : fehlgeschlagen
          ? 'Die Vorschau ließ sich nicht erzeugen. Bitte eine Angabe ändern oder neu öffnen.'
          : 'Die Vorschau wird gerade erzeugt. Bitte gleich noch einmal tippen.',
    });
  }

  // ─── Speichern ────────────────────────────────────────────────────────────
  async function speichern() {
    // Das Gerüst, mit dem das PDF erzeugt wurde: „aktuell“ gilt nur für die eben geladene Fassung
    const geruestBeimSpeichern = geladenesGeruest;
    if (!entwurf || !pdfBlob || !aktuell || !geruestBeimSpeichern || zahlFehler || speichertGerade.current) return;
    speichertGerade.current = true;
    setSpeichert(true);
    // Für die Fehlermeldung: Neue Anlagen liegen dann schon in den Dokumenten des Vertrags
    let neueAnlagenAbgelegt = 0;
    try {
      // Vor jedem Schreibzugriff: Passen Formular und gemerkte Mieter-IDs nicht zusammen, wird gar nichts gespeichert
      const ausgang = ausgangMieter.current;
      const mieterAenderungen = geladen && ausgang ? mieterRueckschreibungen(entwurf.mieter, ausgang.mieter, ausgang.mieterIds) : [];

      const { data: user } = await supabase.auth.getUser();

      // Pfad nie aus Namen bauen: Umlaute lässt der Storage nicht zu (storagePfad.ts) — der Titel trägt die Namen. Den
      // Pfad des Vertrags-PDFs bildet seit 30.11.2026 die gemeinsame Ablage (legeVertragsdokumentAb), wie bisher
      // mietvertraege/<vertrag>/Mietvertrag_<datum>_<uhrzeit>.pdf
      const jetzt = new Date();
      const mitAnlagen = anlagen.length > 0;
      const titel = vertragsTitel(
        {
          mieter: entwurf.mieter.map(m => (m.istUnternehmen && m.firmenname?.trim()) || m.nachname),
          adresse: `${entwurf.objekt.strasse} ${entwurf.objekt.hausnummer}`,
          lage: entwurf.einheit.lage || entwurf.einheit.bezeichnung,
        },
        // „Mietvertrag einschließlich Anlagen“ (Besprechung 12.11.2026)
        { art: 'erstellt', zeitpunkt: jetzt, mitAnlagen }
      );

      let bytes = new Uint8Array(await pdfBlob.arrayBuffer());
      // Anlagen zuerst zusammenfügen: Ist eine unlesbar, bricht es hier ab, bevor etwas gespeichert ist
      const anlagenIds: string[] = [];
      if (mitAnlagen) {
        const { anlagenAnhaengen } = await import('@/utils/mietvertrag/pdfAnlagen');
        const teile = [];
        for (const a of anlagen) {
          if (a.datei) {
            teile.push({ titel: a.titel, bytes: new Uint8Array(await a.datei.arrayBuffer()) });
          } else {
            const { data: blob, error: ladeFehler } = await supabase.storage.from('dokumente').download(a.pfad!);
            if (ladeFehler || !blob) throw new Error(`Die Anlage „${a.titel}“ ließ sich nicht laden (${ladeFehler?.message ?? 'leer'}).`);
            teile.push({ titel: a.titel, bytes: new Uint8Array(await blob.arrayBuffer()) });
          }
        }
        bytes = await anlagenAnhaengen(bytes, teile);

        // Neu gewählte Dateien als Dokumente des Vertrags ablegen — die nächste Fassung beginnt mit ihnen
        for (const [i, a] of anlagen.entries()) {
          if (a.dokumentId) {
            anlagenIds.push(a.dokumentId);
            continue;
          }
          const anlagePfad = schriftstueckPfad('mietvertraege', vertragId, `Anlage${i + 1}`, jetzt);
          const { error: anlageUpload } = await supabase.storage
            .from('dokumente')
            .upload(anlagePfad, a.datei!, { contentType: 'application/pdf', upsert: false });
          if (anlageUpload) throw new Error(`Die Anlage „${a.titel}“ wurde nicht abgelegt: ${anlageUpload.message}`);
          const { data: eingefuegt, error: anlageZeile } = await supabase
            .from('dokumente')
            .insert({
              titel: `Anlage zum Mietvertrag – ${a.titel}`,
              pfad: anlagePfad,
              kategorie: 'Sonstiges',
              dateityp: 'application/pdf',
              groesse_bytes: a.datei!.size,
              mietvertrag_id: vertragId,
              immobilie_id: null,
              erstellt_von: user.user?.id ?? null,
              geloescht: false,
            })
            .select('id')
            .single();
          let zeile = eingefuegt;
          if (anlageZeile || !zeile) {
            // Erst nachsehen, dann entfernen: Kam nur die Antwort nicht an, steht die Zeile (Abnahmeprüfung 30.11.2026, 3.7)
            const nach = await raeumeNachDokumentFehlerAuf(anlagePfad);
            if (nach.art !== 'steht') {
              throw new Error(`Die Anlage „${a.titel}“ wurde nicht abgelegt: ${anlageZeile?.message ?? 'ohne Antwort'} ${nachDokumentFehlerText(nach)}`);
            }
            zeile = { id: nach.zeile.id };
          }
          anlagenIds.push(zeile.id);
          neueAnlagenAbgelegt += 1;
          // Ein zweiter Versuch nach einem späteren Fehler legt sie nicht noch einmal ab
          setAnlagen(alt => alt.map(x => (x.schluessel === a.schluessel ? { ...x, dokumentId: zeile.id, pfad: anlagePfad, datei: null } : x)));
        }
      }

      // Als Vertragsentwurf über die gemeinsame Ablage (30.11.2026): dieselbe Datenbankfunktion wie Claude, mit
      // Inhalts-Hash und Änderungsprotokoll. Ohne Zeile in `dokumente` wäre die Datei unsichtbar — das Aufräumen nach
      // einem Fehler (erst nachsehen, dann entfernen; Abnahmeprüfung 30.11.2026, 3.7) übernimmt die Ablage.
      const abgelegt = await legeVertragsdokumentAb({
        vertragId,
        art: 'entwurf',
        datei: new Blob([bytes], { type: 'application/pdf' }),
        dateiname: 'Mietvertrag.pdf',
        titel,
        jetzt,
      });
      const pfad = abgelegt.pfad;

      // Die im Dialog getroffenen Entscheidungen am Vertrag festhalten,
      // damit ein Nachdruck denselben Wortlaut ergibt.
      const { error: updateError } = await supabase
        .from('mietvertrag')
        .update({
          uebergabezustand: entwurf.uebergabezustand,
          schoenheitsreparaturen: entwurf.schoenheitsreparaturen,
          kleinreparatur_einzelgrenze: entwurf.kleinreparaturEinzelgrenze,
          kleinreparatur_jahresgrenze_prozent: entwurf.kleinreparaturJahresgrenzeProzent,
          mietanpassung_art: entwurf.mietanpassungArt,
          staffelplan: entwurf.staffelplan?.map(s => ({ gueltig_ab: s.gueltigAb, kaltmiete: s.kaltmiete })) ?? null,
          index_basis_wert: entwurf.indexBasisWert,
          index_basis_monat: entwurf.indexBasisMonat,
          faelligkeit_werktag: entwurf.faelligkeitWerktag,
          kaution_raten: entwurf.kautionRaten,
          zusatzvereinbarungen: entwurf.zusatzvereinbarungen,
          // Seit 11.11.2026 hier erfassbar: Schlüssel und Besichtigung (Widerrufsbelehrung) — sonst druckte der
          // Nachdruck wieder die alten
          schluessel: schluesselFuerDb(entwurf.schluessel),
          besichtigt_am: entwurf.besichtigtAm,
          // Mindestmietdauer (§ 2 Ziff. 3) — „“ (angehakt ohne Datum) sperrt die Pflichtprüfung vorher
          kuendigungsverzicht_bis: entwurf.kuendigungsverzichtBis || null,
          // Gewählte Anlagen in ihrer Reihenfolge — nur, wenn die Auswahl geladen war, sonst ginge sie verloren
          ...(anlagenBereit.current ? { pdf_anlagen: anlagenIds } : {}),
          vertrag_datum: entwurf.vertragsdatum,
          unterschrift_ort: entwurf.unterschriftOrt,
          vorlage_version: geruestVorlageVersion(geruestBeimSpeichern.version),
          anzahl_personen: entwurf.anzahlPersonen || null,
          raumaufstellung: entwurf.einheit.raumaufstellung || null,
          schliessanlage_art: entwurf.schliessanlageArt,
          mitbenutzung_einrichtungen: entwurf.mitbenutzungEinrichtungen?.trim() || null,
          // Schnappschuss der Kostenaufstellung: Ein Nachdruck muss dieselbe
          // Spalte ergeben, auch wenn die Kostenarten der Immobilie später
          // geändert werden.
          betriebskosten_positionen: entwurf.betriebskostenPositionen.map(positionFuerDb),
        })
        .eq('id', vertragId);
      if (updateError) throw updateError;

      // Stammdaten, die im Dialog ergänzt wurden, dorthin zurückschreiben,
      // wo sie hingehören — sonst müsste man sie beim nächsten Vertrag erneut
      // eintippen und die Daten liefen auseinander.
      if (geladen) {
        const { data: vertragRow } = await supabase
          .from('mietvertrag')
          .select('einheit_id, einheit:einheit_id (immobilie_id)')
          .eq('id', vertragId)
          .single();

        if (
          vertragRow?.einheit_id &&
          (entwurf.einheit.bezeichnung !== geladen.einheit.bezeichnung ||
            entwurf.einheit.lage !== geladen.einheit.lage ||
            entwurf.einheit.wohnflaecheQm !== geladen.einheit.wohnflaecheQm ||
            (entwurf.einheit.nebenraeume ?? '') !== (geladen.einheit.nebenraeume ?? '') ||
            entwurf.einheit.einbaukueche !== geladen.einheit.einbaukueche)
        ) {
          const { error: einheitError } = await supabase
            .from('einheiten')
            .update({
              bezeichnung: entwurf.einheit.bezeichnung || null,
              etage: entwurf.einheit.lage || null,
              qm: entwurf.einheit.wohnflaecheQm || null,
              nebenraeume: entwurf.einheit.nebenraeume?.trim() || null,
              einbaukueche: entwurf.einheit.einbaukueche,
            })
            .eq('id', vertragRow.einheit_id);
          if (einheitError) throw einheitError;
        }

        // Heizung, Warmwasser und Gesamtfläche gelten für das ganze Haus
        const immobilieId = vertragRow?.einheit?.immobilie_id;
        if (
          immobilieId &&
          (entwurf.objekt.heizungsart !== geladen.objekt.heizungsart ||
            entwurf.objekt.warmwasser !== geladen.objekt.warmwasser ||
            entwurf.objekt.heizkostenSchluessel !== geladen.objekt.heizkostenSchluessel ||
            entwurf.objekt.gesamtwohnflaecheQm !== geladen.objekt.gesamtwohnflaecheQm)
        ) {
          const { error: objektError } = await supabase
            .from('immobilien')
            .update({
              heizungsart: entwurf.objekt.heizungsart,
              warmwasser: entwurf.objekt.warmwasser,
              heizkosten_schluessel: entwurf.objekt.heizkostenSchluessel,
              gesamtwohnflaeche: entwurf.objekt.gesamtwohnflaecheQm,
            })
            .eq('id', immobilieId);
          if (objektError) throw objektError;
        }

        // Über die mitgeladene Mieter-ID, nicht über die Listenposition einer zweiten Abfrage (Abnahmeprüfung
        // 30.11.2026, 3.6: bei position [1, 1] landete die Anschrift womöglich beim anderen Mieter)
        for (const { mieterId, aenderung } of mieterAenderungen) {
          const { error: mieterError } = await supabase.from('mieter').update(aenderung).eq('id', mieterId);
          if (mieterError) throw mieterError;
        }
      }

      logActivity('mietvertrag_pdf_erzeugt', 'mietvertrag', vertragId, {
        datei: pfad.split("/").pop(),
        vorlage: geruestVorlageVersion(geruestBeimSpeichern.version),
      });

      // Präfix: auch der Stand des Mietvertrags an Einheit und Vertragsansicht (useMietvertragFassungen)
      queryClient.invalidateQueries({ queryKey: ['dokumente-detail', vertragId] });
      queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail', vertragId] });
      queryClient.invalidateQueries({ queryKey: ['mietvertrag-pdf-daten', vertragId] });

      toast({
        title: 'Mietvertrag gespeichert',
        description: `„${titel}“ liegt jetzt in den Dokumenten des Vertrags.`,
      });
      onClose();
    } catch (e) {
      toast({
        title: 'Speichern fehlgeschlagen',
        description: `${e instanceof Error ? e.message : 'Unbekannter Fehler'}${
          neueAnlagenAbgelegt > 0
            ? ` ${neueAnlagenAbgelegt === 1 ? 'Die neue Anlage liegt' : `${neueAnlagenAbgelegt} neue Anlagen liegen`} schon in den Dokumenten des Vertrags — beim nächsten Versuch dort wählen statt neu hinzufügen.`
            : ''
        }`,
        variant: 'destructive',
      });
    } finally {
      speichertGerade.current = false;
      setSpeichert(false);
    }
  }

  return (
    <>
    <Dialog open={isOpen} onOpenChange={o => !o && versucheSchliessen()}>
      {/* Handy: ganzer Bildschirm, Höhe in dvh — mit vh verdeckte die Browserleiste die Fußleiste (wie der Vermietungsdialog) */}
      <DialogContent
        className="flex h-[100dvh] max-w-full flex-col gap-0 border-0 p-0 sm:h-[92vh] sm:max-w-[95vw] sm:border"
        {...eingabeErfassen}
      >
        <DialogHeader className="border-b py-3 pl-4 pr-12 text-left sm:px-6 sm:py-4">
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 shrink-0" />
            Mietvertrag erstellen
          </DialogTitle>
          <DialogDescription>
            Optional — das Mietverhältnis läuft auch ohne.{' '}
            <span className="hidden sm:inline">
              {geladenesGeruest ? `Vertragsgerüst Version ${geladenesGeruest.version}` : 'Vertragsgerüst'} ·{' '}
              {AENDERUNGEN.length} Klauseln wurden gegenüber der Word-Vorlage rechtlich überarbeitet. Vor dem
              Produktiveinsatz anwaltlich freigeben lassen.
            </span>
          </DialogDescription>
        </DialogHeader>

        {!entwurf && !error && (
          <div className="flex flex-1 items-center justify-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Vertragsdaten werden geladen …</span>
          </div>
        )}

        {error && (
          <div className="flex flex-1 items-center justify-center p-8">
            <Alert variant="destructive" className="max-w-lg">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                Die Vertragsdaten konnten nicht geladen werden: {String(error)}
              </AlertDescription>
            </Alert>
          </div>
        )}

        {entwurf && (
          <>
            <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(380px,32%)_1fr]">
              {/* ── Formular ── */}
              <UngueltigeZahlFelder.Provider value={meldeUngueltigeZahl}>
                <div className="space-y-5 overflow-y-auto p-4 sm:p-5 lg:border-r">
                  {geruest.isError && (
                    <Alert variant="destructive">
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription className="space-y-2">
                        <p>{geruestText} Ohne Gerüst wird kein Vertrag erzeugt.</p>
                        <Button variant="outline" size="sm" onClick={() => void geruest.refetch()}>
                          Erneut laden
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}
                  <PruefungsHinweise befunde={befunde} onVermieterOeffnen={() => setZeigeVermieter(true)} />

                  <Separator />
                  {/* Stammdaten, die im Vertrag stehen müssen und oft noch fehlen.
                      Sie werden beim Speichern in Mieter, Einheit, Objekt und
                      Vertrag zurückgeschrieben — damit sie beim nächsten Mal da sind. */}
                  <MietsacheFelder entwurf={entwurf} setEntwurf={setEntwurf} />
                  <SchluesselFelder entwurf={entwurf} setEntwurf={setEntwurf} />
                  <Separator />
                  <ObjektAngabenFelder entwurf={entwurf} setEntwurf={setEntwurf} />
                  <Separator />
                  <BetriebskostenEditor entwurf={entwurf} setEntwurf={setEntwurf} />
                  <Separator />
                  <MieteranschriftFelder entwurf={entwurf} setEntwurf={setEntwurf} />
                  <Separator />
                  {/* § 2 — seit 12.11.2026 auch hier (Besprechung: „Auswahl Mindestmietdauer: 1 Jahr“) */}
                  <MindestmietdauerFelder entwurf={entwurf} setEntwurf={setEntwurf} />
                  <Separator />
                  <KlauselFelder entwurf={entwurf} setEntwurf={setEntwurf} />
                  <Separator />
                  <PdfAnlagenFelder
                    anlagen={anlagen}
                    setAnlagen={aendereAnlagen}
                    kandidaten={anlagenDaten.data?.kandidaten ?? []}
                    laedt={anlagenDaten.isLoading}
                    fehler={anlagenDaten.isError}
                    onErneutLaden={() => void anlagenDaten.refetch()}
                    gesperrt={speichert}
                  />
                </div>
              </UngueltigeZahlFelder.Provider>

              {/* ── Vorschau (ab lg) ── */}
              <div className="hidden flex-col overflow-hidden bg-muted/30 lg:flex">
                {mitVorschauSpalte && (
                  <VertragsVorschau
                    gesperrt={blockiert || !geladenesGeruest}
                    gesperrtText={!geladenesGeruest ? geruestText : undefined}
                    pdfUrl={pdfUrl}
                    erzeugt={erzeugt}
                  />
                )}
              </div>
            </div>

            {/* ── Fußleiste ── */}
            <div className="flex flex-col-reverse gap-2 border-t bg-background px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:pb-3">
              <p className={zahlFehler ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                {zahlFehler
                  ? 'Ein Betrag ist nicht lesbar (rot markiert), z. B. „1.200“ – bitte ohne Tausenderpunkt eingeben.'
                  : 'Wird als PDF in den Dokumenten des Vertrags abgelegt.'}
              </p>
              <div className="flex flex-wrap gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">
                {/* Nicht gesperrt: Ein ausgegrauter Knopf zeigt auf dem Handy keinen Grund — die Meldung schon */}
                <Button variant="outline" className="lg:hidden" onClick={pdfAnsehen}>
                  <Eye className="h-4 w-4" />
                  PDF ansehen
                </Button>
                <Button variant="outline" onClick={versucheSchliessen} disabled={speichert}>
                  Abbrechen
                </Button>
                <Button onClick={speichern} disabled={blockiert || !geladenesGeruest || zahlFehler || !aktuell || speichert}>
                  {speichert ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  Vertrag speichern
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>

      {/* Bewusst neben dem Vertragsdialog, nicht darin: Radix soll zwei
          eigenständige Ebenen verwalten, sonst schließt das Speichern der
          Stammdaten auch den Vertrag. */}
      <VermieterStammdatenDialog
        isOpen={zeigeVermieter}
        onClose={() => setZeigeVermieter(false)}
        onGespeichert={() => setZeigeVermieter(false)}
      />
      {rueckfrageDialog}
    </>
  );
}
