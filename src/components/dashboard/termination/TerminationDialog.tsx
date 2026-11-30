import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2, AlertTriangle, Download, FileText, Eye, RefreshCw, Upload, X, Calendar, CalendarCheck, Check, FileCheck, Info } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useSchliessenMitRueckfrage } from "@/hooks/useSchliessenMitRueckfrage";
import { supabase } from "@/integrations/supabase/client";
import { generateKuendigungPdf, type KuendigungPdfData, type KuendigungsTyp } from "@/utils/kuendigungPdfGenerator";
import { terminationWebhookService } from "@/services/terminationWebhookService";
import { schriftstueckPfad, dateiendung } from "@/utils/storagePfad";
import { vertragsendeDerKuendigung } from "@/utils/contractUtils";
import { auszugNachKuendigungsdatum, raeumungVorKuendigung } from "@/utils/kuendigungsbestaetigung";
import {
  abweichendeFristText, abweichungTraegt, abweichendeFristMoeglich, datumText, folgtVorgabe, fristArtDerMieterkuendigung,
  fruehestesVertragsende, istIsoTag, mietartFuerFrist, MIETART_TEXT, pruefeVertragsende, ueberlassungsbeginn,
  type FristAbweichung, type FristKuendigungsart, type Mietart, type MieterKuendigungsart,
} from "@/utils/kuendigungsfristen";
import { zugangBeiPost } from "@/utils/mahnungVersand";
import { DocumentDragDropZone } from "../DocumentDragDropZone";
import { UnterzeichnerAuswahl } from "../UnterzeichnerAuswahl";
import { useUnterzeichnerWahl } from "@/hooks/useUnterzeichnerWahl";
import { Progress } from "@/components/ui/progress";

interface TerminationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  vertragId: string;
  einheit?: {
    id: string;
    nummer?: string;
    etage?: string;
  };
  immobilie?: {
    name: string;
    adresse: string;
  };
  onTerminationSuccess?: () => void;
  /** Nach Erfassen einer Mieterkündigung — öffnet die Kündigungsbestätigung mit diesen Angaben. */
  onUploadErfolg?: (angaben: {
    schreibenVom: string | null;
    eingangAm: string | null;
    /** Ordentlich oder Sonderkündigung mit gesetzlicher Frist (seit 30.11.2026) */
    kuendigungsart?: MieterKuendigungsart;
    /** Wie ein Ende vor dem errechneten bestätigt wurde, sonst null */
    abweichung?: FristAbweichung | null;
  }) => void;
}

/** Was die Kündigungsfrist vom Vertrag braucht (kuendigungsfristen.ts) */
interface FristVertrag {
  mietart: Mietart;
  ueberlassenAm: string | null;
  verzichtBis: string | null;
}

/** Kalendertag JJJJ-MM-TT in Ortszeit — toISOString() läge kurz nach Mitternacht noch auf dem Vortag */
function heuteIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Mindestlänge der ausgeführten Gründe: ein Satz, nicht nur ein Stichwort (§ 573 Abs. 3 BGB) */
const MIN_BEGRUENDUNG = 30;

interface MieterInfo {
  vorname: string;
  nachname: string;
  hauptmail?: string | null;
}

export const TerminationDialog = ({
  isOpen,
  onClose,
  vertragId,
  einheit,
  immobilie,
  onTerminationSuccess,
  onUploadErfolg
}: TerminationDialogProps) => {
  const { toast } = useToast();
  // Kündigt praktisch immer der Mieter (Kundenauskunft 24.09.2026) — deshalb
  // steht dieser Weg vorn. Eine fristlose Kündigung wegen Zahlungsverzug läuft
  // über die Mahnung (Stufe 3), eine ordentliche durch uns kommt kaum vor.
  const [activeTab, setActiveTab] = useState<string>("upload");
  const [showConfirm, setShowConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Fetched contract data
  const [mieterList, setMieterList] = useState<MieterInfo[]>([]);
  const [startDatum, setStartDatum] = useState<string | null>(null);
  // Mietart, Überlassung und Kündigungsverzicht für die Fristprüfung (Abnahmeprüfung 30.11.2026, Befunde 1.2 und 1.8).
  // null = nicht geladen: Dann wird nichts gekündigt, weil die Frist nicht prüfbar ist.
  const [fristVertrag, setFristVertrag] = useState<FristVertrag | null>(null);

  // ====== Manual Tab State ======
  const [kuendigungstyp, setKuendigungstyp] = useState<KuendigungsTyp>("ordentlich");
  const [kuendigungsdatum, setKuendigungsdatum] = useState("");
  const [auszugsdatum, setAuszugsdatum] = useState("");
  const [kuendigungsgrund, setKuendigungsgrund] = useState("");
  // Die konkreten Gründe als Text — bei Wohnraum Pflicht (§ 573 Abs. 3, § 569 Abs. 4 BGB)
  const [begruendung, setBegruendung] = useState("");
  // Voraussichtlicher Zugang unseres Schreibens beim Mieter; ab ihm läuft die Frist
  const [zugangMieter, setZugangMieter] = useState("");
  const [bemerkungen, setBemerkungen] = useState("");
  const [anrede, setAnrede] = useState("Herr");
  const [mieterAdresse, setMieterAdresse] = useState("");
  const [mieterPlzOrt, setMieterPlzOrt] = useState("");
  const [einheitBezeichnung, setEinheitBezeichnung] = useState("");
  const [useFreitext, setUseFreitext] = useState(false);
  const [freitext, setFreitext] = useState("");

  // Unterschreibt, wer angemeldet ist; Buchhaltung und Entwicklung wählen. Ohne Wahl entsteht kein Schreiben.
  const { unterzeichner, unterzeichnerId, setUnterzeichnerId } = useUnterzeichnerWahl(isOpen);

  // PDF preview
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  // Eingaben, aus denen pdfBlob entstand (wie Mahnung und Mieterhöhung): Die Vorschau läuft 500 ms hinterher, und
  // nach einem Wechsel des Unterzeichners ließ sich sonst noch das alte Schreiben aussprechen (31.10.2026)
  const [pdfStand, setPdfStand] = useState<string | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Ein älterer Vorschaulauf, der später fertig wird, darf den neueren nicht überschreiben
  const vorschauLauf = useRef(0);

  // ====== Upload Tab State ======
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadKuendigungsdatum, setUploadKuendigungsdatum] = useState("");
  const [schreibenVom, setSchreibenVom] = useState("");
  const [eingangAm, setEingangAm] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [showUploadConfirm, setShowUploadConfirm] = useState(false);
  // Mieter hat gekündigt: ordentlich oder Sonderkündigung mit gesetzlicher Frist (§ 561, § 540 Abs. 1 S. 2 BGB)
  const [mieterArt, setMieterArt] = useState<MieterKuendigungsart>("ordentlich");
  // Ausdrücklich bestätigt: Ende vor dem errechneten — im Einvernehmen oder nach abweichender Frist (Review 30.11.2026)
  const [abweichung, setAbweichung] = useState<FristAbweichung | null>(null);
  // Wir kündigen Nicht-Wohnraum: Der Vertrag sieht eine andere Frist vor (§ 580a BGB ist abdingbar)
  const [vermieterAbweichendeFrist, setVermieterAbweichendeFrist] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Zuletzt vorgeschlagenes frühestes Ende (Kündigung durch uns) — das Datum folgt ihm, bis es von Hand geändert wird
  const vermieterVorgabe = useRef<string | null>(null);

  // Rückfrage vor dem Schließen, wenn etwas eingegeben wurde (Abnahmeprüfung 30.11.2026)
  const { versucheSchliessen, eingabeErfassen, markiereGeaendert, rueckfrageDialog } =
    useSchliessenMitRueckfrage({ offen: isOpen, onClose, sperre: isSubmitting || isUploading });

  // Fetch contract + mieter data on open
  useEffect(() => {
    if (!isOpen || !vertragId) return;

    const fetchData = async () => {
      try {
        // Fetch contract
        // Fehler werden ausgewertet: bis zum 27.10.2026 entstand sonst still ein Schreiben mit
        // „Mietvertrag vom N/A“ und Platzhalter-Mieter
        setFristVertrag(null);
        const { data: vertrag, error: vertragFehler } = await supabase
          .from('mietvertrag')
          .select('start_datum, vertrag_datum, uebergabe_datum, vertragsart, kuendigungsverzicht_bis, einheiten ( einheitentyp )')
          .eq('id', vertragId)
          .single();
        if (vertragFehler) throw vertragFehler;

        // „begründet durch den Mietvertrag vom …“ meint den Abschluss, nicht den Mietbeginn
        setStartDatum(vertrag?.vertrag_datum || vertrag?.start_datum || null);
        const einheitentyp = (vertrag?.einheiten as { einheitentyp?: string | null } | null)?.einheitentyp ?? null;
        setFristVertrag({
          mietart: mietartFuerFrist(vertrag?.vertragsart, einheitentyp),
          ueberlassenAm: ueberlassungsbeginn(vertrag ?? {}),
          verzichtBis: vertrag?.kuendigungsverzicht_bis ?? null,
        });

        // Fetch mieter
        const { data: mieterLinks, error: mieterFehler } = await supabase
          .from('mietvertrag_mieter')
          .select('mieter_id, mieter:mieter_id(vorname, nachname, hauptmail)')
          .eq('mietvertrag_id', vertragId);
        if (mieterFehler) throw mieterFehler;

        const mieter: MieterInfo[] = (mieterLinks || []).map((link: any) => ({
          vorname: link.mieter?.vorname || '',
          nachname: link.mieter?.nachname || '',
          hauptmail: link.mieter?.hauptmail || null,
        }));
        setMieterList(mieter);
      } catch (err) {
        console.error('Mieterliste zum Vertrag konnte nicht geladen werden:', err);
        toast({
          title: "Mieterdaten nicht geladen",
          description: "Die Mieter zu diesem Vertrag konnten nicht geladen werden. Bitte Dialog erneut oeffnen.",
          variant: "destructive",
        });
      }
    };

    fetchData();
  }, [isOpen, vertragId]);

  // Reset on open
  useEffect(() => {
    if (isOpen) {
      setActiveTab("upload");
      // Kein Schreiben der letzten Öffnung stehen lassen
      vorschauLauf.current++;
      setIsGeneratingPreview(false);
      setPdfBlob(null);
      setPdfStand(null);
      setPdfBlobUrl(null);
      setShowConfirm(false);
      setShowUploadConfirm(false);
      setKuendigungstyp("ordentlich");
      setKuendigungsdatum("");
      setAuszugsdatum("");
      setKuendigungsgrund("");
      setBegruendung("");
      // Vorgabe wie bei der Mahnung per Post: Briefdatum + 3 Tage (mahnungVersand.ts, POST_ZUGANG_TAGE)
      setZugangMieter(zugangBeiPost(heuteIso()));
      setMieterArt("ordentlich");
      setAbweichung(null);
      setVermieterAbweichendeFrist(false);
      vermieterVorgabe.current = null;
      setBemerkungen("");
      setUseFreitext(false);
      setFreitext("");
      setSelectedFile(null);
      setUploadKuendigungsdatum("");
      setSchreibenVom("");
      // Der Eingang bleibt leer und ist Pflicht (Review 30.11.2026): Still mit heute vorbelegt, rechnete die Frist mit
      // einem falschen Zugang, wenn die Kündigung schon Tage vorher eingegangen war.
      setEingangAm("");
      setUploadProgress(0);

      setAnrede("Herr");
      setMieterAdresse(immobilie?.adresse?.split(',')[0]?.trim() || '');
      setMieterPlzOrt(immobilie?.adresse?.includes(',')
        ? immobilie.adresse.split(',').slice(1).join(',').trim()
        : '');
      setEinheitBezeichnung(einheit?.nummer ? `WE ${einheit.nummer}` : 'WE');
    }
  }, [isOpen, immobilie, einheit]);

  // Build PDF data
  const buildPdfData = useCallback((): KuendigungPdfData | null => {
    if (!unterzeichner) return null;
    const fullName = mieterList.map(m => `${m.vorname} ${m.nachname}`).join(' & ');
    const nachname = mieterList[0]?.nachname || '';
    const heute = new Date();
    const datumStr = heute.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const vertragStart = startDatum
      ? new Date(startDatum).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : 'N/A';

    const kuendigungFormatted = kuendigungsdatum
      ? new Date(kuendigungsdatum).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : 'TT.MM.JJJJ';

    const auszugFormatted = auszugsdatum
      ? new Date(auszugsdatum).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : kuendigungFormatted;

    return {
      anrede,
      mieterName: fullName || 'Mieter',
      mieterNachname: nachname,
      mieter: mieterList.map(m => ({ vorname: m.vorname, nachname: m.nachname })),
      mieterAdresse,
      mieterPlzOrt,
      einheitBezeichnung,
      immobilieAdresse: immobilie?.adresse || '',
      vertragStart,
      kuendigungsdatum: kuendigungFormatted,
      kuendigungsgrund,
      begruendung: begruendung.trim() || undefined,
      mietart: fristVertrag?.mietart,
      kuendigungstyp,
      datum: datumStr,
      auszugsdatum: auszugFormatted,
      freitext: useFreitext ? freitext : undefined,
      bemerkungen: bemerkungen || undefined,
      unterzeichner,
    };
  }, [unterzeichner, mieterList, startDatum, anrede, mieterAdresse, mieterPlzOrt, einheitBezeichnung,
    immobilie, kuendigungsdatum, auszugsdatum, kuendigungsgrund, begruendung, fristVertrag, kuendigungstyp, bemerkungen,
    useFreitext, freitext]);

  // Generate PDF preview
  const regeneratePreview = useCallback(async () => {
    const pdfData = buildPdfData();
    if (!pdfData) return;
    const lauf = ++vorschauLauf.current;
    setIsGeneratingPreview(true);
    try {
      const blob = await generateKuendigungPdf(pdfData);
      if (lauf !== vorschauLauf.current) return;
      setPdfBlob(blob);
      setPdfStand(JSON.stringify(pdfData));
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
      setPdfBlobUrl(URL.createObjectURL(blob));
    } catch (err) {
      if (lauf !== vorschauLauf.current) return;
      setPdfBlob(null);
      setPdfStand(null);
      console.error('Kuendigungs-Vorschau konnte nicht erzeugt werden:', err);
      toast({
        title: "Vorschau nicht moeglich",
        description: "Das Kuendigungsschreiben konnte nicht erzeugt werden. Bitte pruefen Sie die Vertragsdaten.",
        variant: "destructive",
      });
    } finally {
      if (lauf === vorschauLauf.current) setIsGeneratingPreview(false);
    }
  }, [buildPdfData, pdfBlobUrl]);

  // Debounced preview
  useEffect(() => {
    if (!isOpen || activeTab !== 'manual') return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      regeneratePreview();
    }, 500);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [isOpen, activeTab, unterzeichner, anrede, mieterAdresse, mieterPlzOrt, einheitBezeichnung,
    kuendigungsdatum, auszugsdatum, kuendigungsgrund, begruendung, fristVertrag, kuendigungstyp, bemerkungen, useFreitext, freitext,
    mieterList, startDatum]);

  const vorschauAktuell = pdfBlob !== null && pdfStand === JSON.stringify(buildPdfData());

  // Cleanup
  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  const handleDownload = () => {
    if (!pdfBlobUrl) return;
    const a = document.createElement('a');
    a.href = pdfBlobUrl;
    a.download = `Kuendigung_${new Date().toLocaleDateString('de-DE').replace(/\./g, '-')}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const raeumungsFehler = raeumungVorKuendigung(kuendigungstyp, kuendigungsdatum, auszugsdatum);
  // Fristlos wegen Zahlungsverzug nur über die Mahnung (Stufe 3): Dort stehen Rückstand und offene Monate im
  // Schreiben (§ 569 Abs. 4 BGB), und die Schwelle des § 543 Abs. 2 Nr. 3 BGB wird geprüft. Bis zum 29.10.2026 ließ
  // sich hier ein Schreiben ohne Betrag und ohne Prüfung erzeugen, und der Vertrag wurde gekündigt (Prüfung 29.10.2026).
  const zahlungsverzugFristlos = kuendigungstyp === 'ausserordentlich_fristlos' && kuendigungsgrund === 'Zahlungsverzug';

  // ====== Kündigungsfrist (Abnahmeprüfung 30.11.2026, Befunde 1.2 und 1.8) ======
  const heute = heuteIso();
  const mitFrist = kuendigungstyp !== 'ausserordentlich_fristlos';
  const fristArt: FristKuendigungsart = kuendigungstyp === 'ausserordentlich_mit_frist' ? 'ausserordentlich_mit_frist' : 'ordentlich';

  // Kündigung durch uns: frühestes Ende ab dem voraussichtlichen Zugang, beim Wohnraum verlängert nach Überlassungsdauer
  const vermieterFrist = useMemo(() => {
    if (!fristVertrag || !mitFrist || !istIsoTag(zugangMieter) || zugangMieter < heute) return null;
    return fruehestesVertragsende({
      mietart: fristVertrag.mietart, kuendigender: 'vermieter', zugang: zugangMieter, art: fristArt,
      ueberlassenAm: fristVertrag.ueberlassenAm, verzichtBis: fristVertrag.verzichtBis,
    });
  }, [fristVertrag, mitFrist, zugangMieter, heute, fristArt]);
  const vermieterPruefung = vermieterFrist && istIsoTag(kuendigungsdatum) && fristVertrag
    ? pruefeVertragsende(kuendigungsdatum, {
      mietart: fristVertrag.mietart, kuendigender: 'vermieter', zugang: zugangMieter, art: fristArt,
      ueberlassenAm: fristVertrag.ueberlassenAm, verzichtBis: fristVertrag.verzichtBis,
    })
    : null;
  // Bei Gewerbe, Garage, Stellplatz ist § 580a BGB abdingbar: keine harte Sperre, sondern ausdrücklich bestätigte
  // abweichende Frist (Review 30.11.2026). Beim Wohnraum gilt § 573c zwingend zugunsten des Mieters.
  const vermieterFristAbweichbar = !!fristVertrag && fristVertrag.mietart !== 'wohnraum';
  // Bei Wohnraum müssen die Gründe im Schreiben stehen (§ 573 Abs. 3 BGB; fristlos § 569 Abs. 4 BGB), sonst ist die
  // Kündigung unwirksam. Bis zum 30.11.2026 genügte ein Stichwort oder gar nichts, und der Vertrag wurde gekündigt.
  const begruendungPflicht = (fristVertrag?.mietart ?? 'wohnraum') === 'wohnraum';
  const manuellSperre: string | null = !fristVertrag
    ? 'Die Vertragsdaten sind nicht geladen — Kündigungsfrist und Mietart lassen sich nicht prüfen. Bitte den Dialog neu öffnen.'
    : begruendungPflicht && (!kuendigungsgrund || begruendung.trim().length < MIN_BEGRUENDUNG)
      ? 'Bei Wohnraum müssen die Gründe im Schreiben stehen (§ 573 Abs. 3 BGB, fristlos § 569 Abs. 4 BGB). Bitte den Grund ' +
        'wählen und konkret ausführen — welche Tatsachen, wer, seit wann. Ohne ausgeführte Gründe ist die Kündigung unwirksam.'
      : mitFrist && !istIsoTag(zugangMieter)
        ? 'Bitte angeben, wann das Schreiben dem Mieter voraussichtlich zugeht — davon hängt die Kündigungsfrist ab.'
        : mitFrist && zugangMieter < heute
          ? 'Der Zugang beim Mieter liegt vor dem heutigen Tag — das Schreiben entsteht erst jetzt.'
          : (vermieterPruefung?.gesperrt || vermieterPruefung?.vorzeitig) && vermieterFristAbweichbar && vermieterAbweichendeFrist
            ? null
            : vermieterPruefung?.gesperrt
              ? vermieterPruefung.meldung
              : vermieterPruefung?.vorzeitig
                ? `${vermieterPruefung.meldung} Bitte als Kündigungsdatum frühestens den ${datumText(vermieterPruefung.wirksamesEnde)} wählen.`
                : null;

  // Mieter hat gekündigt: frühestes Ende ab dem Eingang bei uns; die Sonderkündigung mit der Grundfrist, ohne Verzicht
  const mieterFristArt = fristArtDerMieterkuendigung(mieterArt);
  const mieterFrist = useMemo(() => {
    if (!fristVertrag || !istIsoTag(eingangAm) || eingangAm > heute) return null;
    return fruehestesVertragsende({
      mietart: fristVertrag.mietart, kuendigender: 'mieter', zugang: eingangAm, art: mieterFristArt, verzichtBis: fristVertrag.verzichtBis,
    });
  }, [fristVertrag, eingangAm, heute, mieterFristArt]);
  const mieterPruefung = mieterFrist && istIsoTag(uploadKuendigungsdatum) && fristVertrag && uploadKuendigungsdatum >= eingangAm
    ? pruefeVertragsende(uploadKuendigungsdatum, {
      mietart: fristVertrag.mietart, kuendigender: 'mieter', zugang: eingangAm, art: mieterFristArt, verzichtBis: fristVertrag.verzichtBis,
    })
    : null;
  const mieterVorzeitig = mieterPruefung?.vorzeitig ?? false;
  const mieterFristAbweichbar = !!fristVertrag && abweichendeFristMoeglich(fristVertrag.mietart, mieterFristArt);
  const mieterAbweichungTraegt = !!fristVertrag && abweichungTraegt(abweichung, fristVertrag.mietart, mieterFristArt);
  const uploadSperre: string | null = !fristVertrag
    ? 'Die Vertragsdaten sind nicht geladen — die Kündigungsfrist lässt sich nicht prüfen. Bitte den Dialog neu öffnen.'
    : !eingangAm
      ? 'Bitte angeben, wann die Kündigung bei uns eingegangen ist — davon hängt die Kündigungsfrist ab.'
      : !istIsoTag(eingangAm)
        ? 'Das Eingangsdatum ist kein gültiges Datum.'
        : eingangAm > heute
          ? 'Das Eingangsdatum liegt in der Zukunft.'
          : istIsoTag(uploadKuendigungsdatum) && uploadKuendigungsdatum < eingangAm
            ? 'Das Mietende liegt vor dem Eingang der Kündigung.'
            : mieterVorzeitig && !mieterAbweichungTraegt
              ? 'Das Mietende liegt vor Ablauf der Kündigungsfrist. Bitte das frühestmögliche Ende eintragen oder die Abweichung ausdrücklich bestätigen.'
              : null;

  // Kündigung durch uns: Das Datum folgt dem frühesten zulässigen, bis es von Hand geändert wird. Beim Mieter wird
  // nicht vorbelegt (Review 30.11.2026) — dort gilt, was der Mieter erklärt hat; „frühestes Ende übernehmen“ hilft.
  useEffect(() => {
    const neu = vermieterFrist?.fruehestesEnde ?? null;
    const vorher = vermieterVorgabe.current;
    vermieterVorgabe.current = neu;
    const naechstes = folgtVorgabe(kuendigungsdatum, vorher, neu);
    if (naechstes !== kuendigungsdatum) {
      setAuszugsdatum(auszugNachKuendigungsdatum(auszugsdatum, kuendigungsdatum, naechstes));
      setKuendigungsdatum(naechstes);
    }
    // Nur auf eine neue Vorgabe reagieren; Eingaben des Nutzers bleiben
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vermieterFrist?.fruehestesEnde]);

  // ====== MANUAL: Save PDF + terminate ======
  const handleManualTermination = async () => {
    if (!kuendigungsdatum) {
      toast({ title: "Fehler", description: "Bitte Kündigungsdatum angeben", variant: "destructive" });
      return;
    }
    if (raeumungsFehler) {
      toast({ title: "Räumungsfrist prüfen", description: raeumungsFehler, variant: "destructive" });
      return;
    }
    if (manuellSperre) {
      toast({ title: "Kündigung nicht möglich", description: manuellSperre, variant: "destructive" });
      return;
    }
    if (!unterzeichner) {
      toast({ title: "Unterzeichner wählen", description: "Bitte wählen, wer das Schreiben unterzeichnet.", variant: "destructive" });
      return;
    }
    if (!pdfBlob || !vorschauAktuell) {
      toast({ title: "Vorschau wird noch erstellt", description: "Das Schreiben entspricht noch nicht den aktuellen Eingaben. Bitte einen Moment warten." });
      return;
    }

    setIsSubmitting(true);
    try {
      // Pfad ohne Mieternamen: Supabase Storage lehnt Umlaute ab (InvalidKey).
      // Weil der Upload vor dem Vertrags-Update steht, ließ sich ein Mieter mit
      // Umlaut im Namen hier gar nicht kündigen.
      const filePath = schriftstueckPfad('kuendigungen', vertragId, 'Kuendigung', new Date());

      const arrayBuffer = await pdfBlob.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);

      const { error: uploadError } = await supabase.storage
        .from('dokumente')
        .upload(filePath, uint8, { contentType: 'application/pdf', upsert: false });

      if (uploadError) throw new Error('Upload fehlgeschlagen: ' + uploadError.message);

      const vertragsende = vertragsendeDerKuendigung(kuendigungstyp, kuendigungsdatum, auszugsdatum);
      const fristlos = kuendigungstyp === 'ausserordentlich_fristlos';
      // Fristlos (30.11.2026, wie send-mahnung seit Abnahmeprüfung 1.5): nur Status und Räumungsfrist. ende_datum und
      // kuendigungsdatum bleiben, bis die Rückgabe als Vertragsende eingetragen ist — bis dahin schuldet der Mieter
      // Nutzungsentschädigung in Höhe der Miete (§ 546a BGB), und die Sollstellung läuft weiter. Bis dahin endete der
      // Vertrag mit dem Räumungsende, auch wenn der Mieter blieb. raeumungsfrist_bis kommt mit Migration
      // 20261130120000 (R1); die erzeugten Typen kennen die Spalte noch nicht.
      const vertragsfelder = fristlos
        ? { status: 'gekuendigt' as const, raeumungsfrist_bis: vertragsende, aktualisiert_am: new Date().toISOString() }
        : {
          status: 'gekuendigt' as const,
          kuendigungsdatum: vertragsende,
          // ende_datum ist die fuehrende Quelle des Vertragsendes
          // (utils/contractUtils.ts getVertragsende). Der Upload-Weg unten
          // schrieb es immer mit, dieser Weg nicht -- damit standen Karte und
          // Vertragsdetails wieder auf verschiedenen Aussagen, und jede
          // Auswertung ueber ende_datum uebersah manuell gekuendigte Vertraege.
          ende_datum: vertragsende,
          aktualisiert_am: new Date().toISOString()
        };
      const { data: gekuendigt, error: updateError } = await supabase
        .from('mietvertrag')
        .update(vertragsfelder)
        .eq('id', vertragId)
        .select('id');

      if (updateError) {
        // Ohne gekündigten Vertrag gehört das Schreiben nirgends hin. Eine Datei
        // ohne dokumente-Zeile wäre im UI unsichtbar, und jeder neue Versuch legt
        // wegen der Uhrzeit im Pfad eine weitere an — also wieder entfernen.
        await supabase.storage.from('dokumente').remove([filePath]);
        throw new Error('Vertragsaktualisierung fehlgeschlagen: ' + updateError.message);
      }
      // RLS verweigert still: 0 Zeilen sind kein Erfolg — dann gehört das Schreiben ebenso nirgends hin
      if (!gekuendigt || gekuendigt.length === 0) {
        await supabase.storage.from('dokumente').remove([filePath]);
        throw new Error('Vertragsaktualisierung fehlgeschlagen: Der Vertrag wurde nicht geändert (keine Berechtigung oder nicht gefunden).');
      }

      const kuendigungsdatumFormatted = new Date(kuendigungsdatum + 'T12:00:00').toLocaleDateString('de-DE');
      const { error: dokumentFehler } = await supabase.from('dokumente').insert({
        titel: `Kündigungsschreiben ${kuendigungsdatumFormatted}`,
        pfad: filePath,
        kategorie: 'Kündigung',
        dateityp: 'application/pdf',
        mietvertrag_id: vertragId,
        hochgeladen_am: new Date(kuendigungsdatum + 'T12:00:00').toISOString(),
      });
      // Ohne Zeile in dokumente ist das Schreiben unsichtbar (bis 27.10.2026 ungeprüft)
      if (dokumentFehler) await supabase.storage.from('dokumente').remove([filePath]);

      try {
        await terminationWebhookService.notifyTermination({
          vertragId, kuendigungsdatum, grund: kuendigungsgrund, bemerkungen, method: 'manual'
        });
      } catch { /* silent */ }

      toast(dokumentFehler
        ? {
            title: "Gekündigt, Schreiben nicht abgelegt",
            description: "Der Vertrag steht auf gekündigt, das Schreiben konnte aber nicht unter Dokumente abgelegt werden. Bitte herunterladen und dort hochladen.",
            variant: "destructive",
          }
        : {
            title: "Erfolg",
            description: fristlos
              ? `Mietvertrag gekündigt, Räumungsfrist bis ${datumText(vertragsende)}. Das Vertragsende tragen Sie mit der Rückgabe ein; bis dahin läuft die Nutzungsentschädigung weiter.`
              : "Mietvertrag wurde gekündigt und das Kündigungsschreiben gespeichert.",
          });
      onClose();
      onTerminationSuccess?.();
    } catch (error) {
      toast({
        title: "Fehler",
        description: error instanceof Error ? error.message : "Unbekannter Fehler",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // ====== UPLOAD TAB ======
  const validateAndSetFile = (file: File) => {
    const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg'];
    if (!allowedTypes.includes(file.type)) {
      toast({ title: "Ungültiger Dateityp", description: "PDF, JPG oder PNG erlaubt", variant: "destructive" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast({ title: "Datei zu groß", description: "Max. 10MB", variant: "destructive" });
      return;
    }
    markiereGeaendert();
    setSelectedFile(file);
  };

  const handleUploadTermination = async () => {
    if (!uploadKuendigungsdatum) {
      toast({ title: "Fehler", description: "Bitte angeben, zu wann das Mietverhältnis endet.", variant: "destructive" });
      return;
    }
    if (uploadSperre) {
      toast({ title: "Kündigungsfrist prüfen", description: uploadSperre, variant: "destructive" });
      return;
    }
    // Festgehalten beim Klick — so geht es an die Kündigungsbestätigung
    const bestaetigteAbweichung = mieterVorzeitig && mieterAbweichungTraegt ? abweichung : null;

    setIsUploading(true);
    setUploadProgress(0);
    let progressInterval: ReturnType<typeof setInterval> | null = null;
    try {
      // Das Schreiben des Mieters ist optional: Kündigungen kommen auch per Mail
      // oder werden im Büro abgegeben.
      let dokumentPfad: string | undefined;
      let schreibenAbgelegt = true;
      if (selectedFile) {
        progressInterval = setInterval(() => {
          setUploadProgress(prev => Math.min(prev + 10, 80));
        }, 100);
        // Endung nur aus sicheren Zeichen — ein Umlaut im Pfad lässt den Upload scheitern
        const fileExtension = dateiendung(selectedFile.name, selectedFile.type, 'pdf');
        const fileName = `kuendigung_${vertragId}_${Date.now()}.${fileExtension}`;
        const { data: uploadData, error: storageError } = await supabase.storage
          .from('dokumente')
          .upload(fileName, selectedFile, { cacheControl: '3600', upsert: false });
        if (storageError) throw new Error('Upload fehlgeschlagen: ' + storageError.message);
        dokumentPfad = uploadData.path;
        setUploadProgress(90);
      }

      const { error: updateError } = await supabase
        .from('mietvertrag')
        .update({ status: 'gekuendigt', kuendigungsdatum: uploadKuendigungsdatum, ende_datum: uploadKuendigungsdatum, aktualisiert_am: new Date().toISOString() })
        .eq('id', vertragId);

      if (updateError) throw new Error('Vertragsaktualisierung fehlgeschlagen: ' + updateError.message);

      if (selectedFile && dokumentPfad) {
        const { error: eintragFehler } = await supabase.from('dokumente').insert({
          mietvertrag_id: vertragId,
          kategorie: 'Kündigung',
          titel: `Kündigungsschreiben - ${selectedFile.name}`,
          pfad: dokumentPfad,
          dateityp: selectedFile.type,
          groesse_bytes: selectedFile.size,
          erstellt_von: 'Upload',
          hochgeladen_am: new Date(uploadKuendigungsdatum + 'T12:00:00').toISOString()
        });
        // Der Vertrag ist schon gekündigt — nur melden, nicht abbrechen. Eine
        // Datei ohne dokumente-Zeile wäre im UI unsichtbar, also entfernen.
        if (eintragFehler) {
          await supabase.storage.from('dokumente').remove([dokumentPfad]);
          schreibenAbgelegt = false;
        }
      }

      setUploadProgress(100);

      try {
        await terminationWebhookService.notifyTermination({
          vertragId, kuendigungsdatum: uploadKuendigungsdatum, documentPath: dokumentPfad,
          fileName: selectedFile?.name, method: 'document_upload'
        });
      } catch { /* silent */ }

      // Nur ein Toast: Es wird immer nur der neueste angezeigt (TOAST_LIMIT = 1),
      // ein zweiter würde den Fehlerhinweis sofort verdrängen.
      toast(schreibenAbgelegt
        ? { title: "Kündigung erfasst", description: "Jetzt die Kündigungsbestätigung für den Mieter erstellen." }
        : {
            title: "Kündigung erfasst, Schreiben nicht abgelegt",
            description: "Das Schreiben des Mieters konnte nicht gespeichert werden. Bitte unter Dokumente erneut hochladen.",
            variant: "destructive",
          });
      onClose();
      onTerminationSuccess?.();
      // Auf eine Mieterkündigung folgt die schriftliche Bestätigung.
      onUploadErfolg?.({ schreibenVom: schreibenVom || null, eingangAm: eingangAm || null, kuendigungsart: mieterArt, abweichung: bestaetigteAbweichung });
    } catch (error) {
      toast({
        title: "Fehler",
        description: error instanceof Error ? error.message : "Unbekannter Fehler",
        variant: "destructive",
      });
      setUploadProgress(0);
    } finally {
      if (progressInterval) clearInterval(progressInterval);
      setIsUploading(false);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(o) => { if (!o) versucheSchliessen(); }}>
        <DialogContent className="max-w-[95vw] w-[1400px] max-h-[95vh] h-[90vh] overflow-hidden flex flex-col p-0" {...eingabeErfassen}>
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 sm:py-4 border-b bg-background flex-shrink-0">
            <div className="flex items-center gap-3">
              <FileText className="h-5 w-5 text-destructive" />
              <DialogTitle className="text-lg font-semibold">Kündigung erfassen</DialogTitle>
              <DialogDescription className="sr-only">
                Kündigung des Mieters erfassen, danach folgt die Kündigungsbestätigung. Alternativ selbst ein Kündigungsschreiben erstellen.
              </DialogDescription>
              <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30">
                Kündigung
              </Badge>
            </div>
            {einheit && (
              <p className="text-sm text-muted-foreground mr-8">
                {immobilie?.name} – {einheitBezeichnung}
                {einheit.etage && ` (${einheit.etage})`}
              </p>
            )}
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 overflow-hidden">
            <div className="px-6 pt-2 border-b flex-shrink-0">
              <TabsList className="grid w-full sm:w-[440px] grid-cols-2">
                <TabsTrigger value="upload" className="flex items-center gap-2">
                  <FileCheck className="h-4 w-4" />
                  Mieter hat gekündigt
                </TabsTrigger>
                <TabsTrigger value="manual" className="flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  Wir kündigen
                </TabsTrigger>
              </TabsList>
            </div>

            {/* ========== MANUAL TAB: Split-Screen ========== */}
            <TabsContent value="manual" className="flex-1 overflow-hidden m-0">
              <div className="flex flex-col md:flex-row h-full overflow-hidden">
                {/* LEFT: Form */}
                <ScrollArea className="w-full md:w-[420px] md:flex-shrink-0 border-b md:border-b-0 border-r-0 md:border-r">
                  <div className="p-5 space-y-5">
                    <div className="flex items-start gap-2 rounded-lg border p-3 text-xs text-muted-foreground">
                      <Info className="h-4 w-4 mt-0.5 flex-shrink-0" />
                      <p>
                        Nur wenn wir selbst kündigen. Eine fristlose Kündigung wegen Zahlungsverzug erstellen Sie
                        über die Mahnung (Stufe 3). Hat der Mieter gekündigt, nutzen Sie den Reiter „Mieter hat gekündigt".
                      </p>
                    </div>

                    {/* Contract info */}
                    <div>
                      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Vertragsdaten</h3>
                      <div className="p-3 bg-muted/50 rounded-lg text-sm space-y-1">
                        <p><span className="text-muted-foreground">Objekt:</span> {immobilie?.name}</p>
                        <p><span className="text-muted-foreground">Adresse:</span> {immobilie?.adresse}</p>
                        <p><span className="text-muted-foreground">Mieter:</span> {mieterList.map(m => `${m.vorname} ${m.nachname}`).join(', ') || '–'}</p>
                        <p><span className="text-muted-foreground">Vertragsbeginn:</span> {startDatum ? new Date(startDatum).toLocaleDateString('de-DE') : 'N/A'}</p>
                      </div>
                    </div>

                    <Separator />

                    {/* Unterzeichner */}
                    <div>
                      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Unterzeichner</h3>
                      <UnterzeichnerAuswahl wert={unterzeichnerId} onChange={setUnterzeichnerId} />
                    </div>

                    <Separator />

                    {/* Empfänger */}
                    <div>
                      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Empfänger im Brief</h3>
                      <div className="space-y-3">
                        <div>
                          <Label className="text-xs">Anrede</Label>
                          <Select value={anrede} onValueChange={(v) => { markiereGeaendert(); setAnrede(v); }}>
                            <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Herr">Herr</SelectItem>
                              <SelectItem value="Frau">Frau</SelectItem>
                              <SelectItem value="Herr und Frau">Herr und Frau</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label className="text-xs">Straße</Label>
                          <Input value={mieterAdresse} onChange={(e) => setMieterAdresse(e.target.value)} className="mt-1 h-9" />
                        </div>
                        <div>
                          <Label className="text-xs">PLZ + Ort</Label>
                          <Input value={mieterPlzOrt} onChange={(e) => setMieterPlzOrt(e.target.value)} className="mt-1 h-9" />
                        </div>
                        <div>
                          <Label className="text-xs">Einheit-Bezeichnung</Label>
                          <Input value={einheitBezeichnung} onChange={(e) => setEinheitBezeichnung(e.target.value)} className="mt-1 h-9" />
                        </div>
                      </div>
                    </div>

                    <Separator />

                    {/* Kündigung Details */}
                    <div>
                      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Kündigungsdetails</h3>
                      <div className="space-y-3">
                        <div>
                          <Label className="text-xs">Kündigungsart</Label>
                          <Select value={kuendigungstyp} onValueChange={(v) => { markiereGeaendert(); setKuendigungstyp(v as KuendigungsTyp); }}>
                            <SelectTrigger className="mt-1 h-9">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ordentlich">Ordentliche Kündigung</SelectItem>
                              <SelectItem value="ausserordentlich_fristlos">Außerordentlich (fristlos)</SelectItem>
                              <SelectItem value="ausserordentlich_mit_frist">Außerordentlich (mit Frist)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {mitFrist && (
                          <div>
                            <Label className="text-xs" htmlFor="tk-zugang">Zugang beim Mieter (voraussichtlich) *</Label>
                            <Input
                              id="tk-zugang"
                              type="date"
                              value={zugangMieter}
                              min={heute}
                              onChange={(e) => setZugangMieter(e.target.value)}
                              className="mt-1 h-9"
                            />
                            <p className="mt-1 text-xs text-muted-foreground">
                              Vorgabe: heute plus drei Tage Postlaufzeit. Ab dem Zugang läuft die Kündigungsfrist.
                            </p>
                          </div>
                        )}
                        <div>
                          <Label className="text-xs flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5" />
                            {kuendigungstyp === 'ausserordentlich_fristlos' ? 'Kündigungsdatum *' : 'Kündigungsdatum / Zum-Datum *'}
                          </Label>
                          <Input
                            type="date"
                            value={kuendigungsdatum}
                            onChange={(e) => {
                              setAuszugsdatum(auszugNachKuendigungsdatum(auszugsdatum, kuendigungsdatum, e.target.value));
                              setKuendigungsdatum(e.target.value);
                            }}
                            className="mt-1 h-9"
                            aria-invalid={!!vermieterPruefung?.vorzeitig}
                          />
                          {vermieterFrist && !vermieterPruefung?.vorzeitig && !vermieterPruefung?.gesperrt && (
                            <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
                              <CalendarCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                              <span>{vermieterFrist.erlaeuterung}</span>
                            </p>
                          )}
                          {vermieterFristAbweichbar && fristVertrag && (vermieterPruefung?.vorzeitig || vermieterPruefung?.gesperrt) && (
                            <label className="mt-2 flex items-start gap-2 text-xs cursor-pointer">
                              <Checkbox
                                checked={vermieterAbweichendeFrist}
                                onCheckedChange={(an) => { markiereGeaendert(); setVermieterAbweichendeFrist(an === true); }}
                                className="mt-0.5"
                              />
                              <span>
                                Abweichende Frist ({MIETART_TEXT[fristVertrag.mietart]}): {abweichendeFristText(fristVertrag.mietart, fristArt)} Bitte
                                nur bestätigen, wenn das im Mietvertrag steht.
                              </span>
                            </label>
                          )}
                          {fristVertrag?.mietart === 'garage_stellplatz' && mitFrist && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Die Frist nach § 580a Abs. 1 Nr. 3 BGB gilt für eigenständig vermietete Garagen und Stellplätze. Gehört
                              die Garage zur Wohnung desselben Mieters (etwa auf demselben Grundstück), kann ein einheitliches
                              Mietverhältnis vorliegen — dann gelten die Regeln für Wohnraum, und eine Teilkündigung ist unzulässig.
                            </p>
                          )}
                        </div>
                        <div>
                          <Label className="text-xs">
                            {kuendigungstyp === 'ausserordentlich_fristlos' ? 'Räumungsfrist bis' : 'Auszugsdatum'}
                          </Label>
                          <Input
                            type="date"
                            value={auszugsdatum}
                            onChange={(e) => setAuszugsdatum(e.target.value)}
                            className="mt-1 h-9"
                            aria-invalid={!!raeumungsFehler}
                          />
                          {raeumungsFehler && (
                            <p className="mt-1 text-xs text-destructive" role="alert">{raeumungsFehler}</p>
                          )}
                        </div>
                        <div>
                          <Label className="text-xs">Kündigungsgrund</Label>
                          <Select
                            value={kuendigungsgrund}
                            onValueChange={(v) => { markiereGeaendert(); setKuendigungsgrund(v); }}
                          >
                            <SelectTrigger className="mt-1 h-9">
                              <SelectValue placeholder="Grund auswählen..." />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Zahlungsverzug">Zahlungsverzug</SelectItem>
                              <SelectItem value="Eigenbedarf">Eigenbedarf</SelectItem>
                              <SelectItem value="Vertragsverletzung">Vertragsverletzung</SelectItem>
                              <SelectItem value="Wirtschaftliche Verwertung">Wirtschaftliche Verwertung</SelectItem>
                              {/* „Modernisierung“ entfiel am 30.11.2026: kein Kündigungsgrund nach § 573 Abs. 2 BGB (Abnahmeprüfung, Befund 1.8) */}
                              <SelectItem value="Sonstiges">Sonstiges berechtigtes Interesse</SelectItem>
                            </SelectContent>
                          </Select>
                          {zahlungsverzugFristlos && (
                            <p className="mt-1 text-xs text-destructive" role="alert">
                              Eine fristlose Kündigung wegen Zahlungsverzug bitte über die Mahnung (Stufe 3) erstellen. Dort stehen
                              Rückstand und offene Monate im Schreiben, und die gesetzliche Schwelle wird geprüft.
                            </p>
                          )}
                        </div>
                        <div>
                          <Label className="text-xs" htmlFor="tk-begruendung">
                            {begruendungPflicht ? 'Gründe im Einzelnen *' : 'Gründe im Einzelnen (freiwillig)'}
                          </Label>
                          <Textarea
                            id="tk-begruendung"
                            value={begruendung}
                            onChange={(e) => setBegruendung(e.target.value)}
                            placeholder={
                              kuendigungsgrund === 'Eigenbedarf'
                                ? 'Für wen (Name, Verhältnis zu uns), warum gerade diese Wohnung, seit wann der Bedarf besteht.'
                                : kuendigungsgrund === 'Vertragsverletzung' || kuendigungsgrund === 'Zahlungsverzug'
                                  ? 'Welche Pflichtverletzungen, wann, ob und wann abgemahnt wurde.'
                                  : 'Die Tatsachen, auf die sich die Kündigung stützt.'
                            }
                            rows={4}
                            className="mt-1 text-sm"
                            aria-invalid={begruendungPflicht && begruendung.trim().length < MIN_BEGRUENDUNG}
                          />
                          <p className="mt-1 text-xs text-muted-foreground">
                            {begruendungPflicht
                              ? 'Steht wörtlich im Schreiben. Bei Wohnraum ist eine Kündigung ohne ausgeführte Gründe unwirksam (§ 573 Abs. 3 BGB) — ein Stichwort genügt nicht.'
                              : 'Steht wörtlich im Schreiben.'}
                          </p>
                        </div>
                        <div>
                          <Label className="text-xs">Bemerkungen</Label>
                          <Textarea
                            value={bemerkungen}
                            onChange={(e) => setBemerkungen(e.target.value)}
                            placeholder="Zusätzliche Informationen..."
                            rows={2}
                            className="mt-1"
                          />
                        </div>
                        {manuellSperre && (
                          <p className="text-xs text-destructive" role="alert">{manuellSperre}</p>
                        )}
                      </div>
                    </div>

                    <Separator />

                    {/* Freitext */}
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Brieftext</h3>
                        <Button
                          variant={useFreitext ? "default" : "outline"}
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => setUseFreitext(!useFreitext)}
                        >
                          {useFreitext ? "Standard verwenden" : "Freitext"}
                        </Button>
                      </div>
                      {useFreitext ? (
                        <Textarea
                          value={freitext}
                          onChange={(e) => setFreitext(e.target.value)}
                          placeholder="Eigenen Brieftext eingeben..."
                          className="min-h-[120px] text-sm"
                        />
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Es wird der Standard-Kündigungstext verwendet.
                        </p>
                      )}
                    </div>

                    {/* Warning + Actions */}
                    <Card className="border-l-4 border-l-destructive bg-destructive/5">
                      <CardContent className="pt-4 pb-3">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="h-5 w-5 text-destructive mt-0.5 flex-shrink-0" />
                          <div>
                            <p className="font-medium text-destructive text-sm">Wichtiger Hinweis</p>
                            <p className="text-xs text-muted-foreground">
                              Diese Aktion setzt den Vertragsstatus auf "gekündigt" und erstellt ein Kündigungsschreiben als PDF.
                            </p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <div className="flex gap-2 pb-4">
                      <Button variant="outline" size="sm" onClick={handleDownload} disabled={!pdfBlobUrl || !vorschauAktuell || !!manuellSperre}>
                        <Download className="h-4 w-4 mr-1.5" />
                        Download
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => setShowConfirm(true)}
                        disabled={isSubmitting || !kuendigungsdatum || !vorschauAktuell || !!raeumungsFehler || zahlungsverzugFristlos || !!manuellSperre}
                        className="flex-1"
                      >
                        {isSubmitting ? (
                          <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" />Wird gekündigt...</>
                        ) : (
                          <><FileText className="h-4 w-4 mr-1.5" />Kündigung aussprechen</>
                        )}
                      </Button>
                    </div>
                  </div>
                </ScrollArea>

                {/* RIGHT: PDF Preview */}
                <div className="hidden md:flex flex-1 flex-col bg-muted/30 min-w-0">
                  <div className="flex items-center justify-between px-4 py-2 border-b bg-muted/50 flex-shrink-0">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Eye className="h-4 w-4" />
                      <span>PDF-Vorschau</span>
                      {isGeneratingPreview && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    </div>
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={regeneratePreview}>
                      <RefreshCw className="h-3.5 w-3.5 mr-1" />
                      Aktualisieren
                    </Button>
                  </div>
                  <div className="flex-1 p-4 overflow-auto">
                    {!unterzeichner ? (
                      <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                        <p className="text-sm">Bitte zuerst wählen, wer unterzeichnet.</p>
                      </div>
                    ) : pdfBlobUrl ? (
                      <iframe
                        src={pdfBlobUrl}
                        title="Kündigung PDF Vorschau"
                        className="w-full h-full min-h-[600px] bg-white shadow-lg rounded border"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                        <Loader2 className="h-8 w-8 animate-spin mb-3" />
                        <p className="text-sm">PDF wird generiert...</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* ========== MIETER HAT GEKÜNDIGT ========== */}
            <TabsContent value="upload" className="flex-1 overflow-auto m-0 p-6">
              <div className="max-w-lg mx-auto space-y-4">
                <Card className="border-l-4 border-l-primary bg-primary/5">
                  <CardContent className="pt-4">
                    <div className="flex items-start gap-2">
                      <FileCheck className="h-5 w-5 text-primary mt-0.5 flex-shrink-0" />
                      <div>
                        <p className="font-medium">Der Mieter hat gekündigt</p>
                        <p className="text-sm text-muted-foreground">
                          Tragen Sie ein, zu wann das Mietverhältnis endet. Im nächsten Schritt erstellen Sie
                          daraus die Kündigungsbestätigung für den Mieter und versenden sie.
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <div>
                  <Label className="text-sm">Art der Kündigung</Label>
                  <Select
                    value={mieterArt}
                    onValueChange={(v) => { markiereGeaendert(); setMieterArt(v as MieterKuendigungsart); setAbweichung(null); }}
                  >
                    <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ordentlich">Ordentliche Kündigung</SelectItem>
                      <SelectItem value="sonderkuendigung">Sonderkündigung mit gesetzlicher Frist (§ 561, § 540 Abs. 1 S. 2 BGB)</SelectItem>
                    </SelectContent>
                  </Select>
                  {mieterArt === 'sonderkuendigung' && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Etwa nach einer Mieterhöhung (§ 561 BGB) oder einer verweigerten Untervermietung (§ 540 BGB). Ein
                      Kündigungsverzicht im Vertrag gilt hier nicht.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="mk-vom" className="text-sm">Schreiben des Mieters vom</Label>
                    <Input id="mk-vom" type="date" value={schreibenVom} onChange={(e) => setSchreibenVom(e.target.value)} className="mt-1" />
                  </div>
                  <div>
                    <Label htmlFor="mk-eingang" className="text-sm">Bei uns eingegangen am *</Label>
                    <Input
                      id="mk-eingang"
                      type="date"
                      value={eingangAm}
                      max={heute}
                      onChange={(e) => setEingangAm(e.target.value)}
                      className="mt-1"
                      aria-invalid={!eingangAm}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="mk-ende" className="flex items-center gap-2">
                    <Calendar className="h-4 w-4" />
                    Mietverhältnis endet zum *
                  </Label>
                  <Input
                    id="mk-ende"
                    type="date"
                    value={uploadKuendigungsdatum}
                    onChange={(e) => setUploadKuendigungsdatum(e.target.value)}
                    className="mt-1"
                  />
                  <p className="mt-1 text-xs text-muted-foreground">Das Ende, das der Mieter in seiner Kündigung nennt.</p>
                  {mieterFrist && uploadKuendigungsdatum !== mieterFrist.fruehestesEnde && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      onClick={() => { markiereGeaendert(); setUploadKuendigungsdatum(mieterFrist.fruehestesEnde); setAbweichung(null); }}
                    >
                      Frühestes Ende übernehmen ({datumText(mieterFrist.fruehestesEnde)})
                    </Button>
                  )}
                </div>

                {/* Gesetzliche Frist ab dem Eingang (Abnahmeprüfung 30.11.2026, Befund 1.2) */}
                {mieterFrist && !mieterVorzeitig && (
                  <p className="flex items-start gap-1.5 rounded border p-2 text-xs text-muted-foreground">
                    <CalendarCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>{mieterFrist.erlaeuterung}</span>
                  </p>
                )}
                {mieterPruefung && mieterVorzeitig && fristVertrag && (
                  <div className="space-y-2 rounded border border-destructive/40 bg-destructive/10 p-3 text-xs" role="alert">
                    <p className="text-destructive">{mieterPruefung.meldung}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="w-full"
                      onClick={() => { markiereGeaendert(); setUploadKuendigungsdatum(mieterPruefung.wirksamesEnde); setAbweichung(null); }}
                    >
                      Ende auf {datumText(mieterPruefung.wirksamesEnde)} setzen
                    </Button>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        checked={abweichung === 'einvernehmlich'}
                        onCheckedChange={(an) => { markiereGeaendert(); setAbweichung(an === true ? 'einvernehmlich' : null); }}
                        className="mt-0.5"
                      />
                      <span>
                        Wir sind mit der vorzeitigen Beendigung zum {datumText(uploadKuendigungsdatum)} einverstanden — die Miete
                        bis zum {datumText(mieterPruefung.wirksamesEnde)} entfällt. Die Kündigungsbestätigung formuliert das als
                        Einverständnis.
                      </span>
                    </label>
                    {mieterFristAbweichbar && (
                      <label className="flex items-start gap-2 cursor-pointer">
                        <Checkbox
                          checked={abweichung === 'frist'}
                          onCheckedChange={(an) => { markiereGeaendert(); setAbweichung(an === true ? 'frist' : null); }}
                          className="mt-0.5"
                        />
                        <span>
                          Abweichende Frist: {abweichendeFristText(fristVertrag.mietart, mieterFristArt)} Die Bestätigung nennt das
                          Ende dann ohne Einverständnisformel.
                        </span>
                      </label>
                    )}
                  </div>
                )}
                {uploadSperre && !mieterVorzeitig && (
                  <p className="text-xs text-destructive" role="alert">{uploadSperre}</p>
                )}

                <div>
                  <Label className="flex items-center gap-2">
                    <Upload className="h-4 w-4" />
                    Kündigungsschreiben des Mieters (optional)
                  </Label>
                  <DocumentDragDropZone
                    onFileSelect={(file: File) => validateAndSetFile(file)}
                    accept=".pdf,.jpg,.jpeg,.png"
                    showOverlay={!selectedFile}
                  >
                    {!selectedFile ? (
                      <div
                        className="border-2 border-dashed border-muted-foreground/25 rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors mt-2"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
                        <p className="text-sm text-muted-foreground">Klicken oder Datei hierhin ziehen</p>
                        <p className="text-xs text-muted-foreground mt-1">PDF, JPG oder PNG – max. 10MB</p>
                      </div>
                    ) : (
                      <Card className="p-3 mt-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-primary" />
                            <span className="text-sm font-medium">{selectedFile.name}</span>
                            <span className="text-xs text-muted-foreground">({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)</span>
                          </div>
                          <Button type="button" variant="ghost" size="sm" onClick={() => { setSelectedFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }} disabled={isUploading}>
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                        {uploadProgress > 0 && (
                          <div className="mt-2">
                            <Progress value={uploadProgress} className="h-2" />
                            <p className="text-xs text-muted-foreground mt-1">
                              {uploadProgress === 100 ? 'Upload abgeschlossen' : `Upload: ${uploadProgress}%`}
                            </p>
                          </div>
                        )}
                      </Card>
                    )}
                  </DocumentDragDropZone>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) validateAndSetFile(f); }}
                    className="hidden"
                  />
                </div>

                <div className="flex gap-2 pt-2">
                  <Button variant="outline" onClick={versucheSchliessen} disabled={isUploading}>Abbrechen</Button>
                  <Button
                    onClick={() => setShowUploadConfirm(true)}
                    disabled={isUploading || !uploadKuendigungsdatum || !!uploadSperre}
                    className="flex-1"
                  >
                    {isUploading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Check className="h-4 w-4 mr-1.5" />}
                    {isUploading ? "Wird erfasst..." : (
                      <>
                        <span className="sm:hidden">Weiter zur Bestätigung</span>
                        <span className="hidden sm:inline">Weiter zur Kündigungsbestätigung</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* Confirmation: Manual */}
      <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Kündigung aussprechen
            </AlertDialogTitle>
            <AlertDialogDescription>
              Haben Sie die PDF-Vorschau geprüft? Der Vertrag wird unwiderruflich auf "gekündigt" gesetzt
              und das Kündigungsschreiben wird gespeichert.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleManualTermination} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Ja, Vertrag kündigen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation: Upload */}
      <AlertDialog open={showUploadConfirm} onOpenChange={setShowUploadConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <FileCheck className="h-5 w-5 text-primary" />
              Mieterkündigung erfassen
            </AlertDialogTitle>
            <AlertDialogDescription>
              Der Vertrag wird auf „gekündigt" gesetzt und endet zum {uploadKuendigungsdatum ? datumText(uploadKuendigungsdatum) : "eingetragenen Datum"}
              {mieterVorzeitig && mieterAbweichungTraegt && mieterPruefung
                ? abweichung === 'einvernehmlich'
                  ? ` — einvernehmlich vor Ablauf der Kündigungsfrist (gesetzlich frühestens zum ${datumText(mieterPruefung.wirksamesEnde)})`
                  : ` — nach der bestätigten abweichenden Frist (errechnet frühestens zum ${datumText(mieterPruefung.wirksamesEnde)})`
                : ""}
              {selectedFile ? "; das Schreiben des Mieters wird gespeichert" : ""}. Danach erstellen Sie die Kündigungsbestätigung.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={handleUploadTermination}>
              Kündigung erfassen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {rueckfrageDialog}
    </>
  );
};
