import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, TrendingUp, Download, Eye, Save, Info, AlertTriangle, CheckCircle2 } from "lucide-react";
import { BriefAnschriftFeld, anschriftAusText, useBriefAnschrift } from "@/components/dashboard/korrespondenz/BriefAnschriftFeld";
import { useToast } from "@/hooks/use-toast";
import { useSchliessenMitRueckfrage } from "@/hooks/useSchliessenMitRueckfrage";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { generateMieterhoehungPdf, BEGRUENDUNGS_BEZEICHNUNG, type MieterhoehungPdfData, type BegruendungsArt } from "@/utils/mieterhoehungPdfGenerator";
import { SchreibvorlageStand } from "../SchreibvorlageStand";
import { useAktiveSchreibvorlage, vorschauFehlerText, vorschauStand } from "@/hooks/useAktiveSchreibvorlage";
import { MIETERHOEHUNG_KATALOG, MIETERHOEHUNG_SCHLUESSEL } from "../../../../supabase/functions/_shared/mieterhoehungVorlage.ts";
import { useAktuellerVpi } from "@/hooks/useBasiszinsPerioden";
import {
  erhoehungUeberfaellig, kappungsBasis, kappungsgrenzeProzent, korrigiertesWirksamAb, maximaleKaltmiete, mehrforderungProMonat,
  mieteAusVerlangen, mieteSeitVerlangenGeaendert, nachzuberechnendeMonate, neueMieteAusEingabe, offeneVerlangenIds, offenesVerlangen,
  ueberfaelligGrund, uebernahmeMeldung, vereinbarteErhoehung, wirksamAbAusZugang, zugangFehler, zugangVorgabe, zustimmungHindernis,
  type ErhoehungsVorgang,
} from '@/utils/mieterhoehungRegeln';
import { format } from 'date-fns';
import { schriftstueckPfad } from '@/utils/storagePfad';
import { vereinbarteMieterhoehungKey } from '@/hooks/useVereinbarteMieterhoehung';
import { useUnterzeichnerWahl } from '@/hooks/useUnterzeichnerWahl';
import { UnterzeichnerAuswahl } from '../UnterzeichnerAuswahl';

/**
 * Die Datenbankfunktionen aus Migration 20261028142000. Eigener Typ, bis die Supabase-Typen nach dem
 * Einspielen neu erzeugt sind; der Hinweis (hint) trägt den fachlichen Grund einer Ablehnung.
 */
type ErhoehungsRpc = (
  funktion: 'mieterhoehung_zustimmen' | 'mieterhoehung_anwenden' | 'mieterhoehung_zustimmung_zuruecknehmen',
  argumente: { p_mieterhoehung_id: string; p_trotz_abweichung?: boolean }
) => PromiseLike<{
  data: { status?: string; wirksam_ab?: string; nachberechnete_monate?: number } | null;
  error: { message: string; hint?: string | null } | null;
}>;
const erhoehungsRpc = supabase.rpc.bind(supabase) as unknown as ErhoehungsRpc;

interface RentIncreaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  contractData: {
    mietvertrag_id: string;
    current_kaltmiete: number;
    current_betriebskosten: number;
    letzte_mieterhoehung_am: string | null;
    start_datum: string;
    // Vertragsende (ende_datum, sonst kuendigungsdatum) und Mietanpassungsart: Eine Zustimmung ist bei
    // Ende vor dem Wirksamwerden oder Staffel/Index ausgeschlossen (28.10.2026)
    vertragsende?: string | null;
    mietanpassung_art?: string | null;
    months_since_last_increase: number;
    months_since_start: number;
    einheit_id?: string;
    immobilie_id?: string;
    immobilie_name?: string;
    immobilie_adresse?: string;
    mieter?: Array<{
      vorname: string;
      nachname: string;
      hauptmail: string | null;
      telnr: string | null;
    }>;
  } | null;
}

export function RentIncreaseModal({ isOpen, onClose, contractData }: RentIncreaseModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { vpi: aktuellerVpi } = useAktuellerVpi();
  // Unterschreibt, wer angemeldet ist; Buchhaltung und Entwicklung wählen. Ohne Wahl entsteht kein Schreiben.
  const { unterzeichner, unterzeichnerId, setUnterzeichnerId } = useUnterzeichnerWahl(isOpen);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Wortlaut aus der aktiven Schreibvorlage (19.12.2026); nicht ladbar heißt: kein Schreiben, kein Rückfall auf Code
  const vorlageAbfrage = useAktiveSchreibvorlage(MIETERHOEHUNG_SCHLUESSEL, MIETERHOEHUNG_KATALOG, isOpen);
  const vorlage = vorlageAbfrage.data;
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  // Eingaben, aus denen pdfBlob entstand — gespeichert wird nur ein PDF zum aktuellen Stand
  const [pdfStand, setPdfStand] = useState<string | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [showConfirmSave, setShowConfirmSave] = useState(false);
  const [showConfirmZustimmung, setShowConfirmZustimmung] = useState(false);
  const [showConfirmUebernahme, setShowConfirmUebernahme] = useState(false);
  const [showConfirmZuruecknehmen, setShowConfirmZuruecknehmen] = useState(false);
  // Lehnte die Datenbank die Zustimmung mit MIETE_GEAENDERT ab, wird „Trotzdem übernehmen“ angeboten
  const [trotzAbweichungAngeboten, setTrotzAbweichungAngeboten] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Ein älterer Vorschaulauf, der später fertig wird, darf den neueren nicht überschreiben — sonst stand die Vorschau
  // auf alten Eingaben, und Speichern meldete „Vorschau wird noch erstellt“, bis wieder etwas geändert wurde (Review 31.10.2026)
  const vorschauLauf = useRef(0);

  // Editable fields
  const [neueKaltmiete, setNeueKaltmiete] = useState("0.00");
  const [neueBetriebskosten, setNeueBetriebskosten] = useState("0.00");
  // Leer = alle Mieter neutral beim Namen; „Herr“ als Vorgabe sprach jede Mieterin falsch an
  const [anrede, setAnrede] = useState("");
  // Anschrift im Brief, je Zeile (17.12.2026: Korrespondenzanschrift statt des am Komma zerlegten Objekt-Freitexts)
  const [anschriftText, setAnschriftText] = useState("");
  const anschriftAbfrage = useBriefAnschrift(contractData?.mietvertrag_id, isOpen, anschriftText, setAnschriftText);
  const anschriftZeilen = useMemo(() => anschriftAusText(anschriftText), [anschriftText]);
  const [einheitBezeichnung, setEinheitBezeichnung] = useState("WE");
  const [istAngespannt, setIstAngespannt] = useState(false);
  const [angespanntUnbekannt, setAngespanntUnbekannt] = useState(false);
  const [fruehereErhoehungen, setFruehereErhoehungen] = useState<ErhoehungsVorgang[]>([]);
  const [erhoehungenGeladen, setErhoehungenGeladen] = useState<'laedt' | 'ok' | 'fehler'>('laedt');
  // § 558a Abs. 2 BGB: ohne Begründungsmittel ist das Verlangen unwirksam.
  const [begruendungsart, setBegruendungsart] = useState<BegruendungsArt>("mietspiegel");
  const [begruendungText, setBegruendungText] = useState("");
  // Liegt die Zustimmung des Mieters bereits vor, wird der Vorgang 'zugestimmt'. Die Vertragsmiete
  // stellt seit 28.10.2026 erst die Datenbank zum wirksam_ab um (§ 558b Abs. 1 BGB), nicht der Dialog.
  const [mieterHatZugestimmt, setMieterHatZugestimmt] = useState(false);
  // Zugang des Schreibens beim Mieter — ab ihm läuft die Frist des § 558b Abs. 1 BGB, nicht ab dem Speichertag
  // (Abnahmeprüfung 30.11.2026, Befund 1.6). Vorgabe: Briefdatum + 3 Tage Postlaufzeit wie bei der Mahnung.
  const [zugangAm, setZugangAm] = useState(() => zugangVorgabe(format(new Date(), 'yyyy-MM-dd')));
  // Tatsächlicher Zugang eines offenen Verlangens, nur bei Abweichung: korrigiert wirksam_ab vor der Zustimmung
  const [zugangKorrektur, setZugangKorrektur] = useState("");

  // Rückfrage vor dem Schließen, wenn etwas eingegeben wurde (Abnahmeprüfung 30.11.2026)
  const { versucheSchliessen, eingabeErfassen, markiereGeaendert, rueckfrageDialog } =
    useSchliessenMitRueckfrage({ offen: isOpen, onClose, sperre: isSubmitting });

  // § 558 Abs. 3 BGB: 15 % bei angespanntem Markt, sonst 20 % in drei Jahren — gerechnet von der
  // Miete drei Jahre vor dem Wirksamwerden (kappungsBasis), nicht von der heutigen.
  const kappungsgrenze = kappungsgrenzeProzent(istAngespannt);
  const heuteIso = format(new Date(), 'yyyy-MM-dd');
  // Das Schreiben trägt das heutige Datum; der Zugang liegt frühestens heute
  // Hat der Mieter schon zugestimmt, ist ihm das Schreiben zugegangen: Zugang spätestens heute (Review 30.11.2026) —
  // sonst schriebe die Vorgabe „+3 Tage“ wirksam_ab über einen Monatswechsel einen Monat zu spät fest
  const zugangProblem = mieterHatZugestimmt && zugangAm > heuteIso
    ? 'Der Mieter hat schon zugestimmt, das Schreiben ist ihm also zugegangen: Der Zugang liegt spätestens heute.'
    : zugangFehler(zugangAm, heuteIso, mieterHatZugestimmt ? heuteIso : undefined);
  // § 558b Abs. 1 BGB: geschuldet ab Beginn des dritten Kalendermonats nach Zugang. Ist der Zugang ungültig, rechnen
  // Vorschau und Kappung mit der Vorgabe weiter; Speichern ist dann gesperrt.
  const wirksamAbIso = wirksamAbAusZugang(zugangProblem ? zugangVorgabe(heuteIso) : zugangAm);
  // Solange die früheren Erhöhungen nicht geladen sind (oder das Laden scheiterte), ist die Basis
  // unbekannt — bis zum 27.10.2026 galt dann still die heutige Miete als sicher (Review)
  const basisGerechnet = contractData
    ? kappungsBasis(contractData.current_kaltmiete, wirksamAbIso, contractData.letzte_mieterhoehung_am, fruehereErhoehungen)
    : { betrag: 0, sicher: true };
  const basis = erhoehungenGeladen === 'ok' ? basisGerechnet : { ...basisGerechnet, sicher: false };
  const maxKaltmiete = maximaleKaltmiete(basis.betrag, istAngespannt);
  const erhoehungProzent = basis.betrag > 0
    ? ((parseFloat(neueKaltmiete) - basis.betrag) / basis.betrag * 100)
    : 0;
  const ueberKappung = erhoehungProzent > kappungsgrenze + 1e-9;
  // Bis zum Wirksamwerden bleibt die Vertragsmiete auch mit Zustimmung stehen (seit 28.10.2026).
  const wirksamAbDatum = new Date(`${wirksamAbIso}T00:00:00`);
  const erhoehungGiltSpaeter = wirksamAbIso > heuteIso;
  const tagText = (iso: string | null | undefined) => iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('de-DE') : '–';
  const euro = (betrag: number | string | null | undefined) => Number(betrag ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  // Offenes Verlangen: dessen Zustimmung wird erfasst, statt ein neues Schreiben anzulegen (28.10.2026)
  const verlangen = erhoehungenGeladen === 'ok' ? offenesVerlangen(fruehereErhoehungen) : null;
  // Weicht der tatsächliche Zugang ab, wird wirksam_ab vor der Zustimmung korrigiert (Befund 1.6)
  const korrektur = verlangen && zugangKorrektur ? korrigiertesWirksamAb(verlangen, zugangKorrektur, heuteIso) : null;
  const korrekturFehler = korrektur && 'fehler' in korrektur ? korrektur.fehler : null;
  const korrigiertAuf = korrektur && 'wirksamAb' in korrektur && korrektur.geaendert ? korrektur.wirksamAb : null;
  const verlangenWirksamAb = korrigiertAuf ?? verlangen?.wirksam_ab ?? null;
  const verlangenGiltSpaeter = !!verlangenWirksamAb && verlangenWirksamAb.slice(0, 10) > heuteIso;
  const verlangenMiete = verlangen ? mieteAusVerlangen(verlangen) : null;
  const verlangtAmText = tagText(verlangen?.verlangt_am);
  const verlangenWirksamText = tagText(verlangenWirksamAb);
  // Zugestimmt, aber noch nicht übernommen: Bis dahin kein neues Schreiben — die Sperrfrist des
  // § 558 Abs. 1 BGB läuft ab deren Wirksamwerden, ein zweites Verlangen erhöhte doppelt
  const vereinbart = erhoehungenGeladen === 'ok' ? vereinbarteErhoehung(fruehereErhoehungen) : null;
  const vereinbartUeberfaellig = !!vereinbart && erhoehungUeberfaellig(vereinbart, heuteIso);
  // Ohne geladene Vorgänge ist unbekannt, ob schon eine Erhöhung vereinbart ist
  const speichernGesperrt = !!vereinbart || erhoehungenGeladen !== 'ok';
  // Was eine Zustimmung mit dem neuen Schreiben ausschließt — die Datenbank lehnt es ebenso ab
  const hakenHindernis = contractData
    ? zustimmungHindernis({ mietanpassungArt: contractData.mietanpassung_art, vertragsende: contractData.vertragsende, wirksamAbIso })
    : null;

  // Neben einem offenen Verlangen gibt es keinen Haken „zugestimmt“: er legte einen zweiten Vorgang mit
  // heutigem Datum an (Review 28.10.2026). Zugestimmt wird über „Zustimmung zum Verlangen erfassen“.
  useEffect(() => {
    if (verlangen) setMieterHatZugestimmt(false);
  }, [verlangen]);

  // Fetch ist_angespannt from immobilien
  useEffect(() => {
    if (!isOpen || !contractData?.immobilie_id) return;
    const fetchAngespannt = async () => {
      const { data, error } = await (supabase as any)
        .from('immobilien')
        .select('ist_angespannt')
        .eq('id', contractData.immobilie_id)
        .single();
      // Ein Lesefehler ergab bis zum 27.10.2026 still 20 %; jetzt die strengere Grenze und ein Hinweis
      setAngespanntUnbekannt(!!error);
      setIstAngespannt(error ? true : data?.ist_angespannt ?? false);
    };
    fetchAngespannt();
  }, [isOpen, contractData?.immobilie_id]);

  // Frühere wirksame Erhöhungen für die Ausgangsmiete der Kappungsgrenze
  useEffect(() => {
    if (!isOpen || !contractData?.mietvertrag_id) return;
    // Beim Vertragswechsel nicht mit den Vorgängen des vorherigen Vertrags rechnen
    setFruehereErhoehungen([]);
    setErhoehungenGeladen('laedt');
    let abgebrochen = false;
    (async () => {
      const { data, error } = await supabase
        .from('mieterhoehungen')
        .select('id, verlangt_am, wirksam_ab, alte_kaltmiete, alte_betriebskosten, neue_kaltmiete, neue_betriebskosten, status, zugestimmt_am, begruendungsart')
        .eq('mietvertrag_id', contractData.mietvertrag_id);
      if (abgebrochen) return;
      setFruehereErhoehungen(error ? [] : (data ?? []) as typeof fruehereErhoehungen);
      setErhoehungenGeladen(error ? 'fehler' : 'ok');
    })();
    return () => { abgebrochen = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contractData?.mietvertrag_id]);

  // Reset when modal opens — nur beim Öffnen oder Vertragswechsel. Bis zum 27.10.2026 hing er am
  // Objekt contractData, das die Liste bei jedem Neuladen neu baut: Eingaben fielen still zurück,
  // und das PDF eines zuvor geöffneten Vertrags blieb speicherbar.
  useEffect(() => {
    if (isOpen && contractData) {
      vorschauLauf.current++;
      setIsGeneratingPreview(false);
      setPdfBlob(null);
      setPdfStand(null);
      setPdfBlobUrl(null);
      setNeueKaltmiete(contractData.current_kaltmiete.toFixed(2));
      setNeueBetriebskosten(contractData.current_betriebskosten.toFixed(2));
      setAnrede("");
      setEinheitBezeichnung("WE");
      setBegruendungsart("mietspiegel");
      setBegruendungText("");
      setMieterHatZugestimmt(false);
      setTrotzAbweichungAngeboten(false);
      setZugangAm(zugangVorgabe(format(new Date(), 'yyyy-MM-dd')));
      setZugangKorrektur("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contractData?.mietvertrag_id]);

  // Build PDF data
  const buildPdfData = useCallback((): MieterhoehungPdfData | null => {
    if (!contractData || !unterzeichner) return null;

    const mieterList = contractData.mieter || [];
    const fullName = mieterList.map(m => `${m.vorname} ${m.nachname}`).join(' & ');
    const nachname = mieterList[0]?.nachname || '';

    const heute = new Date();
    const datumStr = heute.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

    // § 558b Abs. 1 BGB: Beginn des dritten Kalendermonats nach Zugang beim Mieter (seit 30.11.2026 aus dem
    // eingetragenen Zugang, bis dahin aus dem Tag des Erstellens)
    const wirksamStr = new Date(`${wirksamAbIso}T00:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

    return {
      anrede,
      mieterName: fullName,
      mieterNachname: nachname,
      mieter: mieterList.map(m => ({ vorname: m.vorname, nachname: m.nachname })),
      mieterAdresse: anschriftZeilen[0] ?? '',
      mieterPlzOrt: anschriftZeilen.slice(1).join(', '),
      anschriftZeilen,
      immobilieName: contractData.immobilie_name || '',
      immobilieAdresse: contractData.immobilie_adresse || '',
      einheitBezeichnung,
      aktuelleKaltmiete: contractData.current_kaltmiete,
      aktuelleBetriebskosten: contractData.current_betriebskosten,
      neueKaltmiete: parseFloat(neueKaltmiete) || 0,
      neueBetriebskosten: parseFloat(neueBetriebskosten) || 0,
      datum: datumStr,
      wirksamDatum: wirksamStr,
      begruendungsart,
      begruendungText,
      unterzeichner,
    };
  }, [contractData, unterzeichner, wirksamAbIso, anrede, anschriftZeilen, einheitBezeichnung, neueKaltmiete, neueBetriebskosten, begruendungsart, begruendungText]);

  // Generate PDF preview with debounce
  const regeneratePreview = useCallback(async () => {
    const pdfData = buildPdfData();
    if (!pdfData || !vorlage) return;
    const lauf = ++vorschauLauf.current;

    setIsGeneratingPreview(true);
    try {
      const blob = await generateMieterhoehungPdf(pdfData, vorlage.vorlage);
      if (lauf !== vorschauLauf.current) return;
      setPdfBlob(blob);
      setPdfStand(vorschauStand(pdfData, vorlage));
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
      setPdfBlobUrl(URL.createObjectURL(blob));
    } catch (err) {
      if (lauf !== vorschauLauf.current) return;
      // Kein altes Schreiben stehen lassen, das danach gespeichert werden könnte
      setPdfBlob(null);
      setPdfStand(null);
      console.error('Mieterhoehungs-Vorschau konnte nicht erzeugt werden:', err);
      toast({
        title: "Vorschau nicht möglich",
        description: vorschauFehlerText(err, "Das Mieterhöhungsschreiben konnte nicht erzeugt werden. Bitte prüfen Sie die Vertragsdaten."),
        variant: "destructive",
      });
    } finally {
      if (lauf === vorschauLauf.current) setIsGeneratingPreview(false);
    }
  }, [buildPdfData, pdfBlobUrl, vorlage]);

  // Debounced preview regeneration
  useEffect(() => {
    if (!isOpen) return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      regeneratePreview();
    }, 500);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
    // Begründung und Vertrag gehören dazu: ohne sie blieb die Begründung (§ 558a) im PDF auf dem alten Stand;
    // wirksamAbIso (aus dem Zugang beim Mieter, 30.11.2026) ändert das Schreiben ebenso
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contractData?.mietvertrag_id, unterzeichner, vorlage, wirksamAbIso, anrede, anschriftZeilen, einheitBezeichnung, neueKaltmiete, neueBetriebskosten, begruendungsart, begruendungText]);

  // Cleanup
  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  /** Meldet eine leere oder ungültige neue Miete, statt ein Schreiben mit 0 € zu liefern. */
  const pruefeNeueMiete = () => {
    const miete = neueMieteAusEingabe(neueKaltmiete, neueBetriebskosten, contractData?.current_kaltmiete);
    if ('fehler' in miete) {
      toast({ title: "Neue Miete unvollständig", description: miete.fehler, variant: "destructive" });
      return null;
    }
    if (!unterzeichner) {
      toast({ title: "Unterzeichner wählen", description: "Bitte wählen, wer das Schreiben unterzeichnet.", variant: "destructive" });
      return null;
    }
    if (!vorlage) {
      toast({
        title: vorlageAbfrage.isError ? "Schreibvorlage nicht ladbar" : "Schreibvorlage wird geladen",
        description: vorlageAbfrage.isError
          ? (vorlageAbfrage.error instanceof Error ? vorlageAbfrage.error.message : "Ohne Vorlage entsteht kein Schreiben.")
          : "Bitte einen Moment warten.",
        variant: vorlageAbfrage.isError ? "destructive" : undefined,
      });
      return null;
    }
    if (!pdfBlob || pdfStand !== vorschauStand(buildPdfData(), vorlage)) {
      toast({ title: "Vorschau wird noch erstellt", description: "Das Schreiben entspricht noch nicht den aktuellen Eingaben. Bitte einen Moment warten." });
      return null;
    }
    return miete;
  };

  const handleDownload = () => {
    if (zugangProblem) {
      toast({ title: "Zugang beim Mieter prüfen", description: zugangProblem, variant: "destructive" });
      return;
    }
    if (!pdfBlob || !pruefeNeueMiete()) return;
    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Mieterhoehung_${new Date().toLocaleDateString('de-DE').replace(/\./g, '-')}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({ title: "Download erfolgreich", description: "Das Mieterhöhungsschreiben wurde heruntergeladen." });
  };

  /**
   * Der Dialog schreibt die Vertragsmiete nicht mehr (28.10.2026). Bis dahin setzte er sie mit der
   * Zustimmung sofort, obwohl die erhöhte Miete erst ab wirksam_ab geschuldet ist (§ 558b Abs. 1 BGB):
   * Rückstand und Mahnung rechneten zwei bis drei Monate mit zu hohem Soll. Übernommen wird jetzt in
   * der Datenbank — im Nachtlauf zum wirksam_ab oder bei später Zustimmung sofort durch
   * mieterhoehung_zustimmen, samt der zurückliegenden Monate (Migration 20261028142000).
   */
  const nachErhoehungNeuLaden = (mietvertragId: string) => {
    queryClient.invalidateQueries({ queryKey: ['rent-increase-eligibility'] });
    queryClient.invalidateQueries({ queryKey: vereinbarteMieterhoehungKey(mietvertragId) });
    // Übernahme ändert Vertragsmiete und Forderungen (Trigger und Nachberechnung)
    queryClient.invalidateQueries({ queryKey: ['mietvertrag-detail'] });
    queryClient.invalidateQueries({ queryKey: ['alle-mietvertrag-immobilie'] });
    queryClient.invalidateQueries({ queryKey: ['all-mietvertraege'] });
    queryClient.invalidateQueries({ queryKey: ['mietforderungen', mietvertragId] });
    queryClient.invalidateQueries({ queryKey: ['rueckstaende'] });
  };

  const handleSaveAndUpload = async () => {
    if (!contractData || !pdfBlob) return;
    if (mieterHatZugestimmt && verlangen) {
      toast({ title: "Offenes Verlangen", description: `Bitte „Zustimmung zum Verlangen vom ${verlangtAmText} erfassen“ nutzen.`, variant: "destructive" });
      return;
    }
    if (mieterHatZugestimmt && hakenHindernis) {
      toast({ title: "Zustimmung nicht möglich", description: uebernahmeMeldung(hakenHindernis), variant: "destructive" });
      return;
    }
    if (zugangProblem) {
      toast({ title: "Zugang beim Mieter prüfen", description: zugangProblem, variant: "destructive" });
      return;
    }
    if (speichernGesperrt) {
      toast({
        title: "Kein neues Schreiben möglich",
        description: vereinbart
          ? `Eine Erhöhung ab ${tagText(vereinbart.wirksam_ab)} ist bereits vereinbart.`
          : 'Frühere Mieterhöhungen sind nicht geladen. Bitte den Dialog neu öffnen.',
        variant: "destructive",
      });
      return;
    }
    const neueMiete = pruefeNeueMiete();
    if (!neueMiete) return;
    // Offene Verlangen, die dieses Schreiben ersetzt — nur bekannt, wenn die Vorgänge geladen sind
    const zurueckzuziehen = erhoehungenGeladen === 'ok' ? offeneVerlangenIds(fruehereErhoehungen) : [];
    setIsSubmitting(true);
    try {
      // Pfad ohne Mieternamen: Supabase Storage lehnt Umlaute ab (InvalidKey),
      // die Mieterhöhung war für diese Mieter nicht speicherbar.
      const filePath = schriftstueckPfad('mieterhoehungen', contractData.mietvertrag_id, 'Mieterhoehung', new Date());

      const arrayBuffer = await pdfBlob.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);

      const { error: uploadError } = await supabase.storage
        .from('dokumente')
        .upload(filePath, uint8, { contentType: 'application/pdf', upsert: false });
      if (uploadError) throw uploadError;

      // Ohne Vorgang kein Schreiben: Scheitert danach etwas, verschwinden Datei und Dokumentzeile wieder.
      // Bis zum 28.10.2026 blieben sie stehen — ein Verlangen in den Dokumenten, das es nie gab.
      let dokumentEingetragen = false;
      const zurueckrollen = async () => {
        if (dokumentEingetragen) await supabase.from('dokumente').delete().eq('pfad', filePath);
        await supabase.storage.from('dokumente').remove([filePath]);
      };

      // Ohne Zeile in dokumente ist die Datei in der App unsichtbar (bis 27.10.2026 ungeprüft)
      const { error: dokumentError } = await supabase.from('dokumente').insert({
        titel: `Mieterhöhung ${new Date().toLocaleDateString('de-DE')}`,
        pfad: filePath,
        kategorie: 'Schriftverkehr',
        dateityp: 'application/pdf',
        mietvertrag_id: contractData.mietvertrag_id,
      });
      if (dokumentError) await zurueckrollen();
      if (dokumentError) throw dokumentError;
      dokumentEingetragen = true;

      // Die Vertragsmiete bleibt in jedem Fall unverändert: Nach § 558 BGB erhöht der Vermieter nicht
      // einseitig, und selbst mit Zustimmung ist die erhöhte Miete erst ab dem dritten Kalendermonat
      // nach Zugang geschuldet (§ 558b Abs. 1 BGB). Mit Haken wird der Vorgang 'zugestimmt'; die
      // Datenbank stellt die Miete zum wirksam_ab um (28.10.2026). wirksam_ab liegt hier immer in der
      // Zukunft, deshalb genügt das Anlegen — 'wirksam' setzt nur die Datenbank (Wächter-Trigger).
      // Kalendertage lokal: toISOString() lag in deutscher Zeit einen Tag zu früh (27.10.2026)
      const jetzt = new Date();
      const verlangtIso = format(jetzt, 'yyyy-MM-dd');
      // Aus dem Zugang beim Mieter (Befund 1.6) — derselbe Wert, den das Schreiben nennt
      const wirksamDatum = wirksamAbDatum;
      const wirksamIso = wirksamAbIso;

      const { error: vorgangError } = await supabase.from('mieterhoehungen').insert({
        mietvertrag_id: contractData.mietvertrag_id,
        verlangt_am: verlangtIso,
        wirksam_ab: wirksamIso,
        alte_kaltmiete: contractData.current_kaltmiete,
        alte_betriebskosten: contractData.current_betriebskosten,
        neue_kaltmiete: neueMiete.kaltmiete,
        neue_betriebskosten: neueMiete.betriebskosten,
        begruendungsart,
        begruendung_text: begruendungText.trim(),
        dokument_pfad: filePath,
        status: mieterHatZugestimmt ? 'zugestimmt' : 'verlangt',
        zugestimmt_am: mieterHatZugestimmt ? verlangtIso : null,
      });
      if (vorgangError) {
        await zurueckrollen();
        // Der Wächter lehnt eine Zustimmung mit festem Hinweis ab (schon vereinbart, Staffel, Vertragsende)
        throw new Error(uebernahmeMeldung(vorgangError.hint, vorgangError.message));
      }
      nachErhoehungNeuLaden(contractData.mietvertrag_id);

      // Das neue Schreiben ersetzt offene Verlangen (im Dialog angekündigt); nur solange sie noch offen sind
      let rueckzugFehlgeschlagen = false;
      if (zurueckzuziehen.length > 0) {
        const { error: rueckzugError } = await supabase.from('mieterhoehungen')
          .update({ status: 'zurueckgezogen', aktualisiert_am: new Date().toISOString() })
          .in('id', zurueckzuziehen)
          .eq('status', 'verlangt');
        rueckzugFehlgeschlagen = !!rueckzugError;
      }

      if (rueckzugFehlgeschlagen) {
        toast({
          title: "Verlangen gespeichert, altes nicht zurückgezogen",
          description: "Das neue Verlangen ist gespeichert, das bisherige offene Verlangen steht aber weiter auf „verlangt“. Bitte den Vorgang prüfen.",
          variant: "destructive",
        });
      } else if (mieterHatZugestimmt) {
        toast({
          title: "Zustimmung erfasst",
          description: `Die neue Miete von ${euro(neueMiete.kaltmiete)} kalt gilt ab ${wirksamDatum.toLocaleDateString('de-DE')} und wird dann automatisch übernommen. Bis dahin bleiben Vertragsmiete und Forderungen unverändert.`,
        });
      } else {
        toast({
          title: "Erhöhungsverlangen gespeichert",
          description: `${zurueckzuziehen.length > 0 ? 'Das bisherige offene Verlangen ist zurückgezogen. ' : ''}Die Miete am Vertrag bleibt unverändert. Sobald der Mieter zustimmt, hier erneut öffnen und „Zustimmung erfassen“ wählen — frühestens geschuldet ist sie zum ${wirksamDatum.toLocaleDateString('de-DE')}.`,
        });
      }
      onClose();
    } catch (err: any) {
      toast({ title: "Fehler", description: err.message || "Speichern fehlgeschlagen.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Zustimmung zu einem offenen Verlangen: derselbe Vorgang, kein neues Schreiben, kein zweiter Vorgang.
   *
   * Seit 28.10.2026 in einem Aufruf (mieterhoehung_zustimmen): Die Datenbank sperrt den Vorgang, verlangt
   * 'verlangt' (bei zwei offenen Fenstern gewinnt nur eine Zustimmung) und setzt 'zugestimmt'. Liegt
   * wirksam_ab schon zurück, übernimmt sie in derselben Transaktion Miete und zurückliegende Monate;
   * scheitert das, bleibt das Verlangen offen. Der frühere Rückbau im Browser entfällt. Hat sich die
   * Miete seit dem Verlangen geändert (MIETE_GEAENDERT), wird „Trotzdem übernehmen“ angeboten.
   * Bei Fehler bleibt der Dialog offen.
   */
  const handleZustimmungErfassen = async (trotzAbweichung: boolean) => {
    const vorgang = verlangen;
    if (!contractData || !vorgang?.wirksam_ab) return;
    const miete = mieteAusVerlangen(vorgang);
    if (!miete) {
      toast({ title: "Verlangen unvollständig", description: "Im gespeicherten Verlangen fehlt die neue Miete. Bitte den Vorgang prüfen.", variant: "destructive" });
      return;
    }
    if (korrekturFehler) {
      toast({ title: "Zugang prüfen", description: korrekturFehler, variant: "destructive" });
      return;
    }
    const neuesWirksamAb = korrigiertAuf;
    let korrigiert = false;
    setIsSubmitting(true);
    try {
      // Tatsächlicher Zugang weicht ab: wirksam_ab zuerst berichtigen (Befund 1.6). Nur solange der Vorgang offen ist —
      // danach hält der Wächter Beträge und Wirksamkeit fest. 0 Zeilen sind kein Erfolg (RLS oder schon zugestimmt).
      if (neuesWirksamAb) {
        const { data: berichtigt, error: berichtigungsFehler } = await supabase.from('mieterhoehungen')
          .update({ wirksam_ab: neuesWirksamAb })
          .eq('id', vorgang.id)
          .eq('status', 'verlangt')
          .select('id');
        if (berichtigungsFehler) throw new Error(uebernahmeMeldung(berichtigungsFehler.hint, berichtigungsFehler.message));
        if (!berichtigt || berichtigt.length === 0) throw new Error('Das Verlangen ist nicht mehr offen. Bitte den Dialog neu öffnen.');
        korrigiert = true;
      }
      const { data: ergebnis, error } = await erhoehungsRpc('mieterhoehung_zustimmen', {
        p_mieterhoehung_id: vorgang.id,
        p_trotz_abweichung: trotzAbweichung,
      });
      if (error) {
        if (error.hint === 'MIETE_GEAENDERT') setTrotzAbweichungAngeboten(true);
        throw new Error(uebernahmeMeldung(error.hint, error.message));
      }
      nachErhoehungNeuLaden(contractData.mietvertrag_id);

      const ab = tagText(ergebnis?.wirksam_ab ?? neuesWirksamAb ?? vorgang.wirksam_ab);
      const nachberechnet = ergebnis?.nachberechnete_monate ?? 0;
      toast(ergebnis?.status === 'wirksam'
        ? {
          title: "Zustimmung erfasst, Miete übernommen",
          description: `Die Vertragsmiete steht jetzt auf ${euro(miete.kaltmiete)} kalt, wirksam seit ${ab}.`
            + (nachberechnet > 0 ? ` ${nachberechnet} zurückliegende Monatsforderung${nachberechnet === 1 ? '' : 'en'} auf die neue Miete gehoben.` : ''),
        }
        : {
          title: "Zustimmung erfasst",
          // Am Monatsersten kurz nach Mitternacht rechnet die Datenbank (UTC) noch mit dem Vortag
          description: (ergebnis?.wirksam_ab ?? neuesWirksamAb ?? vorgang.wirksam_ab).slice(0, 10) <= heuteIso
            ? `Die neue Miete von ${euro(miete.kaltmiete)} kalt gilt ab ${ab} und wird heute früh automatisch übernommen.`
            : `Die neue Miete von ${euro(miete.kaltmiete)} kalt gilt ab ${ab} und wird dann automatisch übernommen. Bis dahin bleiben Vertragsmiete und Forderungen unverändert.`,
        });
      onClose();
    } catch (err: unknown) {
      // Die Berichtigung von wirksam_ab bleibt stehen — sie gibt den tatsächlichen Zugang wieder
      if (korrigiert) nachErhoehungNeuLaden(contractData.mietvertrag_id);
      // Dialog bleibt offen: die Meldung muss gelesen werden, ein neuer Versuch bleibt möglich
      toast({
        title: "Zustimmung nicht erfasst",
        description: (err instanceof Error ? err.message : "Zustimmung konnte nicht erfasst werden.")
          + (korrigiert && neuesWirksamAb ? ` Der Wirksamkeitstag ist auf ${tagText(neuesWirksamAb)} berichtigt.` : ''),
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Eine zugestimmte Erhöhung, deren wirksam_ab erreicht ist, die der Nachtlauf aber nicht übernommen hat
   * (meist, weil sich die Miete seit dem Verlangen geändert hat): auf ausdrücklichen Wunsch mit der Miete
   * des Verlangens übernehmen (Entscheidung 28.10.2026: nie automatisch).
   */
  const handleTrotzdemUebernehmen = async () => {
    const vorgang = vereinbart;
    if (!contractData || !vorgang) return;
    setIsSubmitting(true);
    try {
      const { data: ergebnis, error } = await erhoehungsRpc('mieterhoehung_anwenden', {
        p_mieterhoehung_id: vorgang.id,
        p_trotz_abweichung: true,
      });
      if (error) throw new Error(uebernahmeMeldung(error.hint, error.message));
      nachErhoehungNeuLaden(contractData.mietvertrag_id);
      const nachberechnet = ergebnis?.nachberechnete_monate ?? 0;
      toast({
        title: "Mieterhöhung übernommen",
        description: `Die Vertragsmiete steht jetzt auf ${euro(vorgang.neue_kaltmiete)} kalt, wirksam seit ${tagText(vorgang.wirksam_ab)}.`
          + (nachberechnet > 0 ? ` ${nachberechnet} zurückliegende Monatsforderung${nachberechnet === 1 ? '' : 'en'} auf die neue Miete gehoben.` : ''),
      });
      onClose();
    } catch (err: unknown) {
      toast({ title: "Nicht übernommen", description: err instanceof Error ? err.message : "Die Mieterhöhung konnte nicht übernommen werden.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Eine irrtümlich erfasste Zustimmung zurücknehmen (Review 28.10.2026): Ohne diesen Weg hinge sie fest —
   * Beträge sind ab 'zugestimmt' unveränderlich, neue Schreiben gesperrt, und der Nachtlauf übernähme sie.
   * Nur vor der Übernahme; der Vorgang wird wieder ein offenes Verlangen, das Schreiben bleibt.
   */
  const handleZustimmungZuruecknehmen = async () => {
    const vorgang = vereinbart;
    if (!contractData || !vorgang) return;
    setIsSubmitting(true);
    try {
      const { error } = await erhoehungsRpc('mieterhoehung_zustimmung_zuruecknehmen', { p_mieterhoehung_id: vorgang.id });
      if (error) throw new Error(uebernahmeMeldung(error.hint, error.message));
      nachErhoehungNeuLaden(contractData.mietvertrag_id);
      toast({
        title: "Zustimmung zurückgenommen",
        description: `Das Verlangen vom ${tagText(vorgang.verlangt_am)} ist wieder offen; die Vertragsmiete bleibt unverändert.`,
      });
      onClose();
    } catch (err: unknown) {
      toast({ title: "Nicht zurückgenommen", description: err instanceof Error ? err.message : "Die Zustimmung konnte nicht zurückgenommen werden.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!contractData) return null;

  const mieteEingabe = neueMieteAusEingabe(neueKaltmiete, neueBetriebskosten, contractData.current_kaltmiete);
  const currentTotal = contractData.current_kaltmiete + contractData.current_betriebskosten;
  const newTotal = (parseFloat(neueKaltmiete) || 0) + (parseFloat(neueBetriebskosten) || 0);
  const increase = newTotal - currentTotal;
  const increasePercent = currentTotal > 0 ? (increase / currentTotal) * 100 : 0;

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(o) => { if (!o) versucheSchliessen(); }}>
        <DialogContent className="max-w-[95vw] w-[1200px] max-h-[90vh] overflow-hidden flex flex-col p-0" {...eingabeErfassen}>
          <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-2">
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <TrendingUp className="h-5 w-5 text-orange-600 shrink-0" />
                <span>Mieterhöhung erstellen</span>
                {istAngespannt ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-orange-100 text-orange-800 border border-orange-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Angespannter Markt · </span>Kappung {kappungsgrenze}%
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800 border border-green-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Normaler Markt · </span>Kappung {kappungsgrenze}%
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDownload}
                  disabled={!pdfBlob || !!zugangProblem}
                  className="gap-1.5"
                >
                  <Download className="h-4 w-4" />
                  <span className="hidden sm:inline">Download</span>
                </Button>
                <Button
                  size="sm"
                  onClick={() => setShowConfirmSave(true)}
                  disabled={!pdfBlob || isSubmitting || speichernGesperrt || !!zugangProblem}
                  className="gap-1.5"
                >
                  {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  <span>Speichern</span>
                </Button>
              </div>
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-col md:flex-row flex-1 overflow-hidden border-t">
            {/* Left: Edit form */}
            <ScrollArea className="w-full md:w-[380px] md:shrink-0 border-b md:border-b-0 border-r-0 md:border-r">
              <div className="p-4 space-y-4">
                {/* Contract info */}
                <div className="p-3 bg-muted rounded-lg space-y-1 text-sm">
                  <p><span className="font-medium">Objekt:</span> {contractData.immobilie_name || 'N/A'}</p>
                  <p><span className="font-medium">Adresse:</span> {contractData.immobilie_adresse || 'N/A'}</p>
                  {contractData.mieter && contractData.mieter.length > 0 && (
                    <p><span className="font-medium">Mieter:</span> {contractData.mieter.map(m => `${m.vorname} ${m.nachname}`).join(', ')}</p>
                  )}
                </div>

                {verlangen?.wirksam_ab && (
                  <div className="space-y-2 rounded border border-warning/40 bg-warning/10 p-3 text-sm">
                    <p className="font-medium">
                      Offenes Erhöhungsverlangen vom {verlangtAmText}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Kaltmiete {Number(verlangen.alte_kaltmiete ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })} →{' '}
                      {Number(verlangen.neue_kaltmiete ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })},
                      wirksam ab {verlangenWirksamText}.
                      Hat der Mieter zugestimmt, hier erfassen — es entsteht kein neues Schreiben.
                      Ein neues Schreiben unten ersetzt dieses Verlangen; es wird dann als zurückgezogen markiert.
                    </p>
                    <div>
                      <Label className="text-xs" htmlFor="mh-zugang-korrektur">Tatsächlicher Zugang beim Mieter (nur bei Abweichung)</Label>
                      <Input
                        id="mh-zugang-korrektur"
                        type="date"
                        value={zugangKorrektur}
                        min={verlangen.verlangt_am?.slice(0, 10)}
                        max={heuteIso}
                        onChange={(e) => setZugangKorrektur(e.target.value)}
                        className="mt-1 h-8 text-sm"
                        aria-invalid={!!korrekturFehler}
                      />
                      {korrekturFehler ? (
                        <p className="mt-1 text-xs text-destructive" role="alert">{korrekturFehler}</p>
                      ) : korrigiertAuf ? (
                        <p className="mt-1 text-xs text-warning">
                          Wirksam ab wird mit der Zustimmung von {tagText(verlangen.wirksam_ab)} auf {tagText(korrigiertAuf)} berichtigt (§ 558b Abs. 1 BGB).
                        </p>
                      ) : zugangKorrektur ? (
                        <p className="mt-1 text-xs text-muted-foreground">Der Wirksamkeitstag {tagText(verlangen.wirksam_ab)} passt zu diesem Zugang.</p>
                      ) : null}
                    </div>
                    {mieteSeitVerlangenGeaendert(verlangen, contractData.current_kaltmiete, contractData.current_betriebskosten) && (
                      <p className="text-xs text-warning">
                        Kaltmiete oder Betriebskosten am Vertrag haben sich seit dem Verlangen geändert. Bitte prüfen, ob die Zustimmung noch passt.
                      </p>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full"
                      onClick={() => setShowConfirmZustimmung(true)}
                      disabled={isSubmitting || !!korrekturFehler}
                    >
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />
                      Zustimmung zum Verlangen vom {verlangtAmText} erfassen
                    </Button>
                  </div>
                )}

                {/* Zugestimmt, noch nicht übernommen (28.10.2026) */}
                {vereinbart?.wirksam_ab && (
                  <div
                    className={`space-y-2 rounded border p-3 text-sm ${vereinbartUeberfaellig ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-muted'}`}
                    role={vereinbartUeberfaellig ? 'alert' : undefined}
                  >
                    <p className="font-medium">
                      {vereinbartUeberfaellig
                        ? `Erhöhung überfällig, nicht übernommen (wirksam seit ${tagText(vereinbart.wirksam_ab)})`
                        : `Erhöhung vereinbart, wirksam ab ${tagText(vereinbart.wirksam_ab)}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Zugestimmt am {tagText(vereinbart.zugestimmt_am)}: Kaltmiete {euro(vereinbart.alte_kaltmiete)} → {euro(vereinbart.neue_kaltmiete)}
                      {Number(vereinbart.neue_betriebskosten ?? 0) !== Number(vereinbart.alte_betriebskosten ?? 0) &&
                        `, Betriebskosten ${euro(vereinbart.alte_betriebskosten)} → ${euro(vereinbart.neue_betriebskosten)}`}.{' '}
                      {vereinbartUeberfaellig
                        ? ueberfaelligGrund(vereinbart, contractData.current_kaltmiete, contractData.current_betriebskosten, {
                          mietanpassungArt: contractData.mietanpassung_art,
                          vertragsende: contractData.vertragsende,
                        })
                        : 'Die Vertragsmiete wird an diesem Tag automatisch umgestellt. Ein neues Schreiben ist bis dahin gesperrt (§ 558 Abs. 1 BGB).'}
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      {vereinbartUeberfaellig && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1"
                          onClick={() => setShowConfirmUebernahme(true)}
                          disabled={isSubmitting}
                        >
                          Trotzdem übernehmen
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="flex-1"
                        onClick={() => setShowConfirmZuruecknehmen(true)}
                        disabled={isSubmitting}
                      >
                        Zustimmung zurücknehmen
                      </Button>
                    </div>
                  </div>
                )}

                {erhoehungenGeladen === 'fehler' && (
                  <p className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
                    Frühere Mieterhöhungen ließen sich nicht laden. Speichern ist gesperrt, damit keine Erhöhung doppelt entsteht. Bitte den Dialog neu öffnen.
                  </p>
                )}

                <Separator />

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Unterzeichner</h3>
                  <UnterzeichnerAuswahl wert={unterzeichnerId} onChange={setUnterzeichnerId} className="h-8 text-sm" />
                  <SchreibvorlageStand abfrage={vorlageAbfrage} />
                </div>

                <Separator />

                {/* Recipient fields */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Empfänger</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">Anrede</Label>
                      <Input value={anrede} onChange={(e) => setAnrede(e.target.value)} placeholder="Herr, Frau oder leer" className="h-8 text-sm" />
                    </div>
                    <div>
                      <Label className="text-xs">Einheit</Label>
                      <Input value={einheitBezeichnung} onChange={(e) => setEinheitBezeichnung(e.target.value)} className="h-8 text-sm" />
                    </div>
                  </div>
                  <BriefAnschriftFeld id="erhoehung-anschrift" wert={anschriftText} onChange={setAnschriftText} abfrage={anschriftAbfrage} />
                </div>

                <Separator />

                {/* Zugang beim Mieter (Abnahmeprüfung 30.11.2026, Befund 1.6) */}
                <div className="space-y-1">
                  <Label className="text-xs font-semibold" htmlFor="mh-zugang">Zugang beim Mieter <span className="text-destructive">*</span></Label>
                  <Input
                    id="mh-zugang"
                    type="date"
                    value={zugangAm}
                    min={heuteIso}
                    max={mieterHatZugestimmt ? heuteIso : undefined}
                    onChange={(e) => setZugangAm(e.target.value)}
                    className="h-8 text-sm"
                    aria-invalid={!!zugangProblem}
                  />
                  {zugangProblem ? (
                    <p className="text-xs text-destructive" role="alert">{zugangProblem}</p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {mieterHatZugestimmt
                        ? 'Der Mieter hat schon zugestimmt: der Tag, an dem er das Schreiben erhalten hat (spätestens heute).'
                        : 'Vorgabe: heute plus drei Tage Postlaufzeit; bei Übergabe durch Boten den Tag der Übergabe.'} Geschuldet ist die
                      erhöhte Miete ab <strong className="text-foreground">{wirksamAbDatum.toLocaleDateString('de-DE')}</strong> (§ 558b Abs. 1 BGB).
                    </p>
                  )}
                </div>

                <Separator />

                {/* Current rent (read-only) */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Aktuelle Miete</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 bg-muted rounded text-center">
                      <p className="text-xs text-muted-foreground">Kaltmiete</p>
                      <p className="text-sm font-bold">{contractData.current_kaltmiete.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}</p>
                    </div>
                    <div className="p-2 bg-muted rounded text-center">
                      <p className="text-xs text-muted-foreground">Betriebskosten</p>
                      <p className="text-sm font-bold">{contractData.current_betriebskosten.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}</p>
                    </div>
                  </div>
                </div>

                <Separator />

                {aktuellerVpi && (
                  <div className="flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 rounded px-2 py-1.5">
                    <Info className="h-3 w-3 shrink-0" />
                    <span>Aktueller VPI: <strong>{aktuellerVpi.wert}</strong> · Stand {new Date(aktuellerVpi.stichtag).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })} · Basis 2020=100</span>
                  </div>
                )}

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">Neue Miete</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">Neue Kaltmiete (€)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={neueKaltmiete}
                        onChange={(e) => setNeueKaltmiete(e.target.value)}
                        className="h-8 text-sm"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Neue BK (€)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={neueBetriebskosten}
                        onChange={(e) => setNeueBetriebskosten(e.target.value)}
                        className="h-8 text-sm"
                      />
                    </div>
                  </div>
                  {'fehler' in mieteEingabe && (
                    <p className="text-xs text-destructive" role="alert">{mieteEingabe.fehler}</p>
                  )}

                  <div className="space-y-2">
                    <Label className="text-xs font-semibold">
                      Begründung nach § 558a BGB <span className="text-destructive">*</span>
                    </Label>
                    <Select value={begruendungsart} onValueChange={(v) => { markiereGeaendert(); setBegruendungsart(v as BegruendungsArt); }}>
                      <SelectTrigger className="h-8 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(BEGRUENDUNGS_BEZEICHNUNG).map(([wert, text]) => (
                          <SelectItem key={wert} value={wert}>{text}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Textarea
                      value={begruendungText}
                      onChange={(e) => setBegruendungText(e.target.value)}
                      placeholder={
                        begruendungsart === 'vergleichswohnungen'
                          ? 'Drei vergleichbare Wohnungen mit Anschrift, Lage, Größe und Miete benennen.'
                          : begruendungsart === 'mietspiegel'
                          ? 'Mietspiegel und Feld benennen, z. B. „Mietspiegel Sehnde 2025, Feld C3: 8,10–9,40 €/m²".'
                          : 'Fundstelle des Begründungsmittels angeben, die der Mieter nachprüfen kann.'
                      }
                      className="text-sm min-h-[72px]"
                    />
                    {!begruendungText.trim() && (
                      <p className="text-xs text-destructive">
                        Ohne Begründung ist das Erhöhungsverlangen formunwirksam — es wird kein Schreiben erzeugt.
                      </p>
                    )}
                  </div>

                  <div className="space-y-2 rounded border border-border p-2">
                    <label className={`flex items-start gap-2 ${verlangen ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        checked={mieterHatZugestimmt}
                        onChange={(e) => {
                          const an = e.target.checked;
                          setMieterHatZugestimmt(an);
                          // Mit Zustimmung ist das Schreiben schon zugegangen: Vorgabe heute; ohne wieder die Postlaufzeit
                          if (an && zugangAm > heuteIso) setZugangAm(heuteIso);
                          if (!an && zugangAm === heuteIso) setZugangAm(zugangVorgabe(heuteIso));
                        }}
                        disabled={!!verlangen || !!hakenHindernis}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                      />
                      <span className="text-xs">
                        <span className="font-medium">Der Mieter hat der Erhöhung zugestimmt</span>
                        <span className="block text-muted-foreground">
                          Dann wird die Zustimmung mit dem Schreiben erfasst. Die Vertragsmiete ändert sich
                          automatisch zum Wirksamwerden, vorher nicht. Ohne Haken bleibt das Verlangen offen.
                        </span>
                        {hakenHindernis && !verlangen && (
                          <span className="block mt-1 text-warning">
                            Gesperrt: {uebernahmeMeldung(hakenHindernis)}
                          </span>
                        )}
                        {verlangen && (
                          <span className="block mt-1 text-warning">
                            Gesperrt, weil ein Verlangen offen ist: Bitte oben „Zustimmung zum Verlangen vom {verlangtAmText} erfassen“ nutzen.
                            Ein neues Schreiben ohne Haken zieht das offene Verlangen zurück.
                          </span>
                        )}
                      </span>
                    </label>
                    {mieterHatZugestimmt && erhoehungGiltSpaeter && (
                      <p className="text-xs text-muted-foreground bg-muted border border-border rounded p-2">
                        Geschuldet ist die erhöhte Miete erst ab{' '}
                        <strong className="text-foreground">{wirksamAbDatum.toLocaleDateString('de-DE')}</strong> (§ 558b Abs. 1 BGB).
                        Bis dahin bleiben Vertragsmiete und Forderungen unverändert; an diesem Tag übernimmt
                        der Nachtlauf die neue Miete.
                      </p>
                    )}
                  </div>

                  {/* Kappungsgrenze Hinweis */}
                  <div className={`p-2 rounded text-xs ${ueberKappung ? 'bg-destructive/10 border border-destructive/30 text-destructive' : 'bg-muted text-muted-foreground'}`}>
                    <p className="font-medium">
                      Kappungsgrenze: {kappungsgrenze}% in 36 Monaten
                      {istAngespannt && ' (angespannter Markt)'}
                    </p>
                    <p>
                      Max. Kaltmiete: {maxKaltmiete.toFixed(2)} € | Erhöhung: {erhoehungProzent.toFixed(1)}%
                      {ueberKappung && ' — Überschreitung!'}
                      {erhoehungenGeladen === 'fehler' ? (
                        <span className="block mt-1">
                          Frühere Mieterhöhungen ließen sich nicht laden; gerechnet wird mit der heutigen Miete. Die Kappungsgrenze gilt für die Miete von vor drei Jahren — bitte die damalige Miete prüfen.
                        </span>
                      ) : erhoehungenGeladen === 'laedt' ? (
                        <span className="block mt-1">Frühere Mieterhöhungen werden geladen …</span>
                      ) : !basis.sicher && (
                        <span className="block mt-1">
                          Die Miete wurde in den letzten drei Jahren schon erhöht; die Kappungsgrenze gilt für die Miete von vor drei Jahren. Bitte die damalige Miete prüfen.
                        </span>
                      )}
                      {angespanntUnbekannt && (
                        <span className="block mt-1">Ob ein angespannter Markt vorliegt, ließ sich nicht prüfen — gerechnet wird mit der strengeren Grenze von 15 %.</span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Summary */}
                <div className="p-3 rounded-lg border border-orange-200 bg-orange-50 dark:bg-orange-950/20 space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span>Aktuelle Gesamtmiete:</span>
                    <span>{currentTotal.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}</span>
                  </div>
                  <div className="flex justify-between font-bold">
                    <span>Neue Gesamtmiete:</span>
                    <span>{newTotal.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}</span>
                  </div>
                  <Separator className="bg-orange-200" />
                  <div className="flex justify-between font-bold">
                    <span>Erhöhung:</span>
                    <span className={increase >= 0 ? 'text-orange-600' : 'text-destructive'}>
                      {increase >= 0 ? '+' : ''}{increase.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}
                      {' '}({increasePercent.toFixed(2)}%)
                    </span>
                  </div>
                </div>

                {/* Legal info */}
                <div className="p-2 rounded-lg border text-xs text-muted-foreground space-y-1">
                  <p className="font-medium">Hinweise:</p>
                  {/* § 558 Abs. 1 BGB (28.10.2026): verlangt werden darf nach 12 Monaten, die 15 Monate gelten zum Wirksamwerden */}
                  <p>• Geschuldet ab Beginn des dritten Monats nach Zugang (§ 558b Abs. 1 BGB)</p>
                  <p>• Verlangen frühestens 12 Monate nach Einzug bzw. letzter Erhöhung (§ 558 Abs. 1 Satz 2 BGB)</p>
                  <p>• Beim Wirksamwerden muss die Miete seit 15 Monaten unverändert sein (§ 558 Abs. 1 Satz 1 BGB)</p>
                </div>
              </div>
            </ScrollArea>

            {/* Right: PDF Preview */}
            <div className="hidden md:flex flex-1 bg-muted/50 p-4 flex-col min-w-0">
              <div className="flex items-center gap-2 mb-2">
                <Eye className="h-4 w-4 text-muted-foreground" />
                <span className="text-xs font-medium text-muted-foreground">Live-Vorschau</span>
                {isGeneratingPreview && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
              </div>
              <div className="flex-1 rounded-lg overflow-hidden shadow-lg bg-background">
                {!unterzeichner ? (
                  <div className="flex items-center justify-center h-full min-h-[500px] text-sm text-muted-foreground">
                    Bitte zuerst wählen, wer unterzeichnet.
                  </div>
                ) : vorlageAbfrage.isError && !vorlage ? (
                  <div className="flex items-center justify-center h-full min-h-[500px] text-sm text-muted-foreground">
                    Die Schreibvorlage ist nicht ladbar — Grund und „Erneut laden“ stehen beim Unterzeichner.
                  </div>
                ) : pdfBlobUrl ? (
                  <iframe
                    src={pdfBlobUrl}
                    title="Mieterhöhungsschreiben Vorschau"
                    className="w-full h-full min-h-[500px]"
                  />
                ) : (
                  <div className="flex items-center justify-center h-full min-h-[500px]">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Zustimmung zu einem offenen Verlangen */}
      <AlertDialog open={showConfirmZustimmung} onOpenChange={setShowConfirmZustimmung}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Zustimmung des Mieters erfassen?</AlertDialogTitle>
            <AlertDialogDescription>
              Das Verlangen vom {verlangtAmText} wird als zugestimmt erfasst, es entsteht kein neues Schreiben.{' '}
              {korrigiertAuf && verlangen?.wirksam_ab && (
                <>Vorher wird der Wirksamkeitstag nach dem tatsächlichen Zugang von {tagText(verlangen.wirksam_ab)} auf {tagText(korrigiertAuf)} berichtigt.{' '}</>
              )}
              {verlangenMiete && (verlangenGiltSpaeter ? (
                <>
                  Die Vertragsmiete bleibt bis zum {verlangenWirksamText} unverändert und wird dann automatisch auf{' '}
                  {euro(verlangenMiete.kaltmiete)} kalt umgestellt.
                </>
              ) : (
                <>
                  Die Erhöhung gilt seit {verlangenWirksamText}: Die Vertragsmiete wird sofort auf {euro(verlangenMiete.kaltmiete)} kalt
                  gesetzt, und bis zu {verlangenWirksamAb ? nachzuberechnendeMonate(verlangenWirksamAb, new Date()) : 0} Monatsforderungen
                  seit {verlangenWirksamText}, die noch die alte Miete tragen, steigen um je{' '}
                  {euro(mehrforderungProMonat(verlangenMiete, contractData.current_kaltmiete, contractData.current_betriebskosten))}.
                </>
              ))}
              {trotzAbweichungAngeboten && (
                <> Die Miete am Vertrag hat sich seit dem Verlangen geändert; mit „Trotzdem übernehmen“ gilt die Miete des Verlangens.</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={() => handleZustimmungErfassen(trotzAbweichungAngeboten)}>
              {trotzAbweichungAngeboten ? 'Ja, trotzdem übernehmen' : 'Ja, Zustimmung erfassen'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Überfällige, nicht übernommene Erhöhung von Hand übernehmen (28.10.2026) */}
      <AlertDialog open={showConfirmUebernahme} onOpenChange={setShowConfirmUebernahme}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mieterhöhung trotzdem übernehmen?</AlertDialogTitle>
            <AlertDialogDescription>
              {vereinbart && (
                <>
                  Die Vertragsmiete wird auf {euro(vereinbart.neue_kaltmiete)} kalt gesetzt, wirksam seit {tagText(vereinbart.wirksam_ab)} —
                  auch wenn sich die Miete am Vertrag seit dem Verlangen geändert hat (heute {euro(contractData.current_kaltmiete)} kalt).
                  Monatsforderungen seit {tagText(vereinbart.wirksam_ab)}, die noch die heutige Miete tragen, werden auf die neue Miete gehoben.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleTrotzdemUebernehmen}>
              Ja, übernehmen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Irrtümlich erfasste Zustimmung zurücknehmen (28.10.2026) */}
      <AlertDialog open={showConfirmZuruecknehmen} onOpenChange={setShowConfirmZuruecknehmen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Zustimmung zurücknehmen?</AlertDialogTitle>
            <AlertDialogDescription>
              {vereinbart && (
                <>
                  Die erfasste Zustimmung zur Erhöhung auf {euro(vereinbart.neue_kaltmiete)} kalt ab {tagText(vereinbart.wirksam_ab)} wird
                  aufgehoben. Das Verlangen vom {tagText(vereinbart.verlangt_am)} ist danach wieder offen, die Vertragsmiete bleibt
                  unverändert, und der Nachtlauf übernimmt nichts. Nur wählen, wenn die Zustimmung irrtümlich erfasst wurde.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleZustimmungZuruecknehmen}>
              Ja, zurücknehmen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm save dialog */}
      <AlertDialog open={showConfirmSave} onOpenChange={setShowConfirmSave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mieterhöhung speichern?</AlertDialogTitle>
            <AlertDialogDescription>
              Das PDF wird in den Dokumenten gespeichert.{' '}
              {mieterHatZugestimmt
                ? `Die Zustimmung wird erfasst; die Vertragsmiete ändert sich erst zum ${wirksamAbDatum.toLocaleDateString('de-DE')} automatisch.`
                : 'Die Vertragsmiete bleibt unverändert, bis die Zustimmung erfasst ist.'}
              {verlangen && ` Das offene Verlangen vom ${verlangtAmText} wird danach als zurückgezogen markiert.`}
              {' '}Haben Sie die PDF-Vorschau geprüft?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleSaveAndUpload}>
              Ja, speichern
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {rueckfrageDialog}
    </>
  );
}
