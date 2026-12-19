import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertTriangle, CalendarCheck, CheckCircle2, Download, Eye, FileCheck, Loader2, Mail, RefreshCw, Save } from "lucide-react";
import { BriefAnschriftFeld, anschriftAusText, useBriefAnschrift } from "@/components/dashboard/korrespondenz/BriefAnschriftFeld";
import { neueAnschriftBekannt } from "@/utils/korrespondenzanschrift";
import { useToast } from "@/hooks/use-toast";
import { useSchliessenMitRueckfrage } from "@/hooks/useSchliessenMitRueckfrage";
import { useActivityLog } from "@/hooks/useActivityLog";
import { supabase } from "@/integrations/supabase/client";
import { getVertragsende } from "@/utils/contractUtils";
import { formatDatum } from "@/utils/pdf/briefLayout";
import { SchreibvorlageStand } from "../SchreibvorlageStand";
import { useAktiveSchreibvorlage, vorschauFehlerText, vorschauStand } from "@/hooks/useAktiveSchreibvorlage";
import { bestaetigungStandardtext, generateKuendigungsbestaetigungPdf, type KuendigungsbestaetigungPdfData } from "@/utils/kuendigungPdfGenerator";
import { BESTAETIGUNG_KATALOG, BESTAETIGUNG_SCHLUESSEL } from "../../../../supabase/functions/_shared/kuendigungVorlage.ts";
import {
  abweichendeFristMoeglich, abweichendeFristText, abweichungTraegt, fristArtDerMieterkuendigung, istIsoTag, mietartFuerFrist,
  pruefeVertragsende, type EndePruefung, type FristAbweichung, type MieterKuendigungsart,
} from "@/utils/kuendigungsfristen";
import { useUnterzeichnerWahl } from "@/hooks/useUnterzeichnerWahl";
import { UnterzeichnerAuswahl } from "../UnterzeichnerAuswahl";
import {
  anredeAusDatenbank,
  briefanrede,
  empfaengerDerAuswahl,
  mailadressenDerMieter,
  vorausgewaehlteEmpfaenger,
  type Anrede,
} from "@/utils/kuendigungsbestaetigung";

interface KuendigungsbestaetigungDialogProps {
  isOpen: boolean;
  onClose: () => void;
  vertragId: string;
  /** Nach Speichern, damit die Dokumentenliste neu lädt. */
  onGespeichert?: () => void;
  /** Angaben aus der eben erfassten Mieterkündigung, samt Art und dort bestätigter Abweichung von der Frist. */
  vorbelegung?: {
    schreibenVom: string | null;
    eingangAm: string | null;
    kuendigungsart?: MieterKuendigungsart;
    abweichung?: FristAbweichung | null;
  } | null;
}

interface MieterZeile {
  id: string;
  vorname: string;
  nachname: string;
  anrede: string | null;
  hauptmail: string | null;
  weitere_mails: string | null;
}

interface Vertragsdaten {
  startDatum: string | null;
  vertragsende: string | null;
  vertragsart: string | null;
  einheitentyp: string | null;
  /** mietvertrag.kuendigungsverzicht_bis — verschiebt das früheste Ende (kuendigungsfristen.ts) */
  kuendigungsverzichtBis: string | null;
  hatKaution: boolean;
  neueAnschriftBekannt: boolean;
  immobilieName: string;
  immobilieAdresse: string;
  einheitVorschlag: string;
  mieter: MieterZeile[];
}

function heuteIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** supabase-js meldet bei 4xx/5xx nur „non-2xx" — der eigentliche Text steht im Antwortkörper. */
async function fehlertextAus(error: unknown): Promise<string> {
  const antwort = (error as { context?: Response } | null)?.context;
  if (antwort && typeof antwort.json === "function") {
    try {
      const body = await antwort.json();
      if (body?.error) return String(body.error);
    } catch {
      /* kein JSON */
    }
  }
  return error instanceof Error ? error.message : "Unbekannter Fehler";
}

async function ladeVertragsdaten(vertragId: string): Promise<Vertragsdaten> {
  const { data: vertrag, error: vertragFehler } = await supabase
    .from("mietvertrag")
    .select("einheit_id, start_datum, ende_datum, kuendigungsdatum, vertragsart, kuendigungsverzicht_bis, kaution_betrag, kaution_ist, neue_anschrift, einheiten ( bezeichnung, zaehler, einheitentyp, immobilien ( name, adresse ) )")
    .eq("id", vertragId)
    .single();
  if (vertragFehler) throw vertragFehler;

  const { data: links, error: mieterFehler } = await supabase
    .from("mietvertrag_mieter")
    .select("mieter ( id, vorname, nachname, anrede, hauptmail, weitere_mails )")
    .eq("mietvertrag_id", vertragId);
  if (mieterFehler) throw mieterFehler;

  const einheit = vertrag.einheiten as {
    bezeichnung: string | null;
    zaehler: number | null;
    einheitentyp: string | null;
    immobilien: { name: string | null; adresse: string | null } | null;
  } | null;

  // Einheitennummer wie in der Detailansicht: Zähler, sonst die letzten zwei Stellen der ID.
  const nummer = einheit?.zaehler
    ? String(einheit.zaehler).padStart(2, "0")
    : (vertrag.einheit_id ?? "").slice(-2);

  return {
    startDatum: vertrag.start_datum,
    vertragsende: getVertragsende(vertrag),
    vertragsart: vertrag.vertragsart,
    einheitentyp: einheit?.einheitentyp ?? null,
    kuendigungsverzichtBis: vertrag.kuendigungsverzicht_bis ?? null,
    hatKaution: Number(vertrag.kaution_betrag || 0) > 0 || Number(vertrag.kaution_ist || 0) > 0,
    neueAnschriftBekannt: Boolean(vertrag.neue_anschrift?.trim()),
    immobilieName: einheit?.immobilien?.name ?? "",
    immobilieAdresse: einheit?.immobilien?.adresse ?? "",
    einheitVorschlag: einheit?.bezeichnung?.trim() || (nummer ? `WE ${nummer}` : ""),
    mieter: (links ?? [])
      .map(l => l.mieter as MieterZeile | null)
      .filter((m): m is MieterZeile => Boolean(m)),
  };
}

export const KuendigungsbestaetigungDialog = ({
  isOpen,
  onClose,
  vertragId,
  onGespeichert,
  vorbelegung,
}: KuendigungsbestaetigungDialogProps) => {
  const { toast } = useToast();
  const { logActivity } = useActivityLog();
  const queryClient = useQueryClient();

  const { data: vertrag, isLoading, error: ladefehler, refetch } = useQuery({
    queryKey: ["kuendigungsbestaetigung", vertragId],
    queryFn: () => ladeVertragsdaten(vertragId),
    enabled: isOpen && Boolean(vertragId),
    // Direkt nach dem Upload geöffnet — das Vertragsende muss frisch sein.
    staleTime: 0,
    gcTime: 0,
    // Ein Neuladen bei Fensterfokus würde das offene Formular zurücksetzen.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const [anreden, setAnreden] = useState<Record<string, Anrede>>({});
  // Anschrift im Brief, je Zeile (17.12.2026: Korrespondenzanschrift statt des am Komma zerlegten Objekt-Freitexts)
  const [anschriftText, setAnschriftText] = useState("");
  const [einheitBezeichnung, setEinheitBezeichnung] = useState("");
  const [schreibenVom, setSchreibenVom] = useState("");
  const [eingangAm, setEingangAm] = useState("");
  const [useFreitext, setUseFreitext] = useState(false);
  const [freitext, setFreitext] = useState("");
  const [bemerkungen, setBemerkungen] = useState("");
  const [ausgewaehlt, setAusgewaehlt] = useState<string[]>([]);
  // Ausdrücklich bestätigt: Ende vor dem errechneten — im Einvernehmen oder nach abweichender Frist (Abnahmeprüfung
  // 30.11.2026, Befund 1.2; Review 30.11.2026)
  const [abweichung, setAbweichung] = useState<FristAbweichung | null>(null);
  const [kuendigungsart, setKuendigungsart] = useState<MieterKuendigungsart>("ordentlich");
  const [endeWirdKorrigiert, setEndeWirdKorrigiert] = useState(false);
  // Unterschreibt, wer angemeldet ist; Buchhaltung und Entwicklung wählen. Ohne Wahl entsteht kein Schreiben.
  const { unterzeichner, unterzeichnerId, setUnterzeichnerId } = useUnterzeichnerWahl(isOpen);
  const anschriftAbfrage = useBriefAnschrift(vertragId, isOpen, anschriftText, setAnschriftText);
  const anschriftZeilen = useMemo(() => anschriftAusText(anschriftText), [anschriftText]);
  // Bittet der Brief um die neue Anschrift? Nicht, wenn sie schon hinterlegt ist (Korrespondenzanschrift nach Mietbeginn)
  const anschriftBekannt = useMemo(() => {
    if (vertrag?.neueAnschriftBekannt) return true;
    const d = anschriftAbfrage.data;
    return !!d && neueAnschriftBekannt({
      anschriften: d.anschriften,
      mieterIds: d.mieter.map((m) => m.id),
      vertragStart: vertrag?.startDatum ?? null,
    });
  }, [vertrag?.neueAnschriftBekannt, vertrag?.startDatum, anschriftAbfrage.data]);

  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  /** Formularstand, aus dem `pdfBlob` erzeugt wurde. */
  const [blobSignatur, setBlobSignatur] = useState("");
  // Wortlaut aus der aktiven Schreibvorlage (19.12.2026); nicht ladbar heißt: kein Schreiben, kein Rückfall auf Code
  const vorlageAbfrage = useAktiveSchreibvorlage(BESTAETIGUNG_SCHLUESSEL, BESTAETIGUNG_KATALOG, isOpen);
  const vorlage = vorlageAbfrage.data;
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [vorschauFehler, setVorschauFehler] = useState<string | null>(null);
  const [erzeugt, setErzeugt] = useState(false);
  const [gespeichert, setGespeichert] = useState<{ pfad: string; signatur: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [versendetAn, setVersendetAn] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const laufNummer = useRef(0);
  // Sperre gegen Doppelklick: der Button wird erst beim nächsten Render deaktiviert.
  const vorgangLaeuft = useRef(false);
  // Vorbelegt wird einmal je Öffnen — ein späteres „Erneut laden" oder ein
  // Hintergrund-Refetch darf Eingaben nicht überschreiben (Review 24.09.2026).
  const vorbelegt = useRef(false);
  const beschaeftigt = isSaving || isSending || endeWirdKorrigiert;
  // Rückfrage vor dem Schließen, wenn etwas eingegeben wurde (Abnahmeprüfung 30.11.2026)
  const { versucheSchliessen, eingabeErfassen, markiereGeaendert, zuruecksetzen, rueckfrageDialog } =
    useSchliessenMitRueckfrage({ offen: isOpen, onClose, sperre: beschaeftigt });

  // Formular bei jedem Öffnen aus den Vertragsdaten vorbelegen
  useEffect(() => {
    if (!isOpen) {
      vorbelegt.current = false;
      return;
    }
    if (!vertrag || vorbelegt.current) return;
    vorbelegt.current = true;
    setAnreden(Object.fromEntries(vertrag.mieter.map(m => [m.id, anredeAusDatenbank(m.anrede)])));
    setEinheitBezeichnung(vertrag.einheitVorschlag);
    setSchreibenVom(vorbelegung?.schreibenVom ?? "");
    // Ohne Vorbelegung bleibt der Eingang leer und ist Pflicht (Review 30.11.2026): Mit „heute“ vorbelegt, sperrte ein
    // später geöffneter Dialog ein richtiges Ende als zu früh, und „Vertragsende setzen“ schrieb einen Monat zu spät.
    setEingangAm(vorbelegung?.eingangAm ?? "");
    setUseFreitext(false);
    setFreitext("");
    setBemerkungen("");
    setAusgewaehlt(vorausgewaehlteEmpfaenger(vertrag.mieter));
    setKuendigungsart(vorbelegung?.kuendigungsart ?? "ordentlich");
    setAbweichung(vorbelegung?.abweichung ?? null);
    setGespeichert(null);
    setVersendetAn(null);
  }, [isOpen, vertrag, vorbelegung]);

  const adressen = useMemo(() => mailadressenDerMieter(vertrag?.mieter ?? []), [vertrag]);
  const versandEmpfaenger = useMemo(() => empfaengerDerAuswahl(ausgewaehlt, adressen), [ausgewaehlt, adressen]);

  /**
   * Gesetzliche Frist ab dem Eingang (§ 573c BGB, Gewerbe § 580a, Kündigungsverzicht laut Vertrag). Bis zum 30.11.2026
   * bestätigte der Brief jedes eingetragene Ende — Zugang 10.11., Ende 31.12. statt frühestens 28.02.: Die Bestätigung
   * kann als Aufhebungsvertrag gelten, zwei Monatsmieten wären weg (Abnahmeprüfung 30.11.2026, Befund 1.2).
   */
  const mietart = mietartFuerFrist(vertrag?.vertragsart, vertrag?.einheitentyp);
  const fristArt = fristArtDerMieterkuendigung(kuendigungsart);
  const frist = useMemo((): EndePruefung | null => {
    if (!vertrag?.vertragsende || !istIsoTag(eingangAm) || !istIsoTag(vertrag.vertragsende.slice(0, 10))) return null;
    return pruefeVertragsende(vertrag.vertragsende.slice(0, 10), {
      mietart,
      kuendigender: "mieter",
      zugang: eingangAm,
      art: fristArt,
      verzichtBis: vertrag.kuendigungsverzichtBis,
    });
  }, [vertrag, eingangAm, mietart, fristArt]);
  const vorzeitig = frist?.vorzeitig ?? false;
  const abweichungBestaetigt = abweichungTraegt(abweichung, mietart, fristArt);
  // Was ein Schreiben verhindert — null heißt: in Ordnung
  const fristSperre: string | null = !vertrag?.vertragsende
    ? null
    : !eingangAm
      ? "Bitte angeben, wann die Kündigung bei uns eingegangen ist — davon hängt die Kündigungsfrist ab."
      : !istIsoTag(eingangAm)
        ? "Das Eingangsdatum ist kein gültiges Datum."
        : eingangAm > heuteIso()
          ? "Das Eingangsdatum liegt in der Zukunft."
          : vorzeitig && !abweichungBestaetigt
            ? "Das Vertragsende liegt vor Ablauf der Kündigungsfrist. Bitte das Vertragsende korrigieren oder die Abweichung ausdrücklich bestätigen."
            : null;

  const pdfDaten = useMemo((): KuendigungsbestaetigungPdfData | null => {
    if (!vertrag?.vertragsende || !unterzeichner) return null;
    return {
      mieter: vertrag.mieter.map(m => ({
        vorname: m.vorname ?? "",
        nachname: m.nachname ?? "",
        anrede: anreden[m.id] ?? "ohne",
      })),
      strasse: anschriftZeilen[0] ?? "",
      plzOrt: anschriftZeilen.slice(1).join(", "),
      anschriftZeilen,
      einheitBezeichnung,
      immobilieAdresse: vertrag.immobilieAdresse,
      vertragsart: vertrag.vertragsart,
      einheitentyp: vertrag.einheitentyp,
      vertragStart: vertrag.startDatum,
      vertragsende: vertrag.vertragsende,
      schreibenVom: schreibenVom || null,
      eingangAm: eingangAm || null,
      datum: heuteIso(),
      hatKaution: vertrag.hatKaution,
      neueAnschriftBekannt: anschriftBekannt,
      freitext: useFreitext ? freitext : undefined,
      bemerkungen: bemerkungen || undefined,
      // Nur das Einvernehmen ändert den Text; eine bestätigte abweichende Frist bleibt beim neutralen „endet damit“
      einvernehmlich: vorzeitig && abweichungBestaetigt && abweichung === "einvernehmlich",
      fruehestesEnde: vorzeitig ? frist?.wirksamesEnde ?? null : null,
      unterzeichner,
    };
  }, [vertrag, unterzeichner, anreden, anschriftZeilen, anschriftBekannt, einheitBezeichnung, schreibenVom, eingangAm, useFreitext, freitext, bemerkungen,
    vorzeitig, abweichung, abweichungBestaetigt, frist]);

  const vorschauErzeugen = useCallback(async () => {
    if (!pdfDaten || !vorlage) return;
    const lauf = ++laufNummer.current;
    const stand = vorschauStand(pdfDaten, vorlage);
    try {
      const blob = await generateKuendigungsbestaetigungPdf(pdfDaten, vorlage.vorlage);
      // Ein älterer Lauf, der später fertig wird, darf den neueren nicht überschreiben.
      if (lauf !== laufNummer.current) return;
      setPdfBlob(blob);
      setBlobSignatur(stand);
      setPdfUrl(alt => {
        if (alt) URL.revokeObjectURL(alt);
        return URL.createObjectURL(blob);
      });
      setVorschauFehler(null);
    } catch (err) {
      console.error("Kündigungsbestätigung konnte nicht erzeugt werden:", err);
      if (lauf !== laufNummer.current) return;
      setPdfBlob(null);
      setBlobSignatur("");
      setVorschauFehler(vorschauFehlerText(err, "Das Schreiben konnte nicht erzeugt werden."));
    } finally {
      setErzeugt(true);
    }
  }, [pdfDaten, vorlage]);

  useEffect(() => {
    if (!isOpen || !pdfDaten || !vorlage) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(vorschauErzeugen, 400);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [isOpen, pdfDaten, vorlage, vorschauErzeugen]);

  useEffect(() => {
    if (isOpen) return;
    setErzeugt(false);
    setPdfBlob(null);
    setBlobSignatur("");
    setPdfUrl(alt => {
      if (alt) URL.revokeObjectURL(alt);
      return null;
    });
  }, [isOpen]);

  const signatur = pdfDaten ? vorschauStand(pdfDaten, vorlage) : "";
  // Die Vorschau läuft 400 ms hinter dem Formular her. Wer in dieser Zeit
  // speichert, würde sonst das alte PDF ablegen und versenden, während der
  // Dialog den neuen Stand als gespeichert meldet (Review 17.09.2026).
  const vorschauAktuell = pdfBlob !== null && blobSignatur === signatur;
  const istGespeichert = gespeichert !== null && gespeichert.signatur === signatur;

  const handleDownload = () => {
    if (!pdfUrl) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = `Kuendigungsbestaetigung_${heuteIso()}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  /** Legt das aktuelle Schreiben ab. Unverändert erneut aufgerufen, bleibt es bei einer Datei. */
  const speichern = async (): Promise<string> => {
    // Blob und Stand zu Beginn festhalten — beide gehören zusammen, auch wenn
    // während des Uploads weiter getippt wird.
    const blob = pdfBlob;
    const stand = blobSignatur;
    if (!blob || !pdfDaten) throw new Error("Das Schreiben ist noch nicht erzeugt.");
    if (fristSperre) throw new Error(fristSperre);
    if (stand !== signatur) throw new Error("Die Vorschau wird gerade aktualisiert. Bitte einen Moment warten und erneut versuchen.");
    if (gespeichert && gespeichert.signatur === stand) return gespeichert.pfad;

    const jetzt = new Date();
    const uhrzeit = [jetzt.getHours(), jetzt.getMinutes(), jetzt.getSeconds()].map(z => String(z).padStart(2, "0")).join("");
    // Keine Mieternamen im Dateinamen (docs/offene-punkte.md A-Block)
    const pfad = `kuendigungen/${vertragId}/Kuendigungsbestaetigung_${heuteIso()}_${uhrzeit}.pdf`;

    const { error: uploadFehler } = await supabase.storage
      .from("dokumente")
      .upload(pfad, blob, { contentType: "application/pdf", upsert: false });
    if (uploadFehler) throw new Error(`Speichern fehlgeschlagen: ${uploadFehler.message}`);

    const { error: eintragFehler } = await supabase.from("dokumente").insert({
      titel: `Kündigungsbestätigung ${formatDatum(heuteIso())}`,
      pfad,
      kategorie: "Kündigung",
      dateityp: "application/pdf",
      groesse_bytes: blob.size,
      mietvertrag_id: vertragId,
      hochgeladen_am: jetzt.toISOString(),
    });
    if (eintragFehler) {
      // Eine Datei ohne Zeile in `dokumente` ist im UI unsichtbar — dann lieber gar keine.
      await supabase.storage.from("dokumente").remove([pfad]);
      throw new Error(`Dokument konnte nicht eingetragen werden: ${eintragFehler.message}`);
    }

    setGespeichert({ pfad, signatur: stand });
    // Gespeichert ist nichts mehr zu verwerfen — Schließen fragt nicht mehr nach
    zuruecksetzen();
    onGespeichert?.();
    logActivity("pdf_generiert", "mietvertrag", vertragId, { typ: "Kündigungsbestätigung" });
    return pfad;
  };

  const handleSpeichern = async () => {
    if (vorgangLaeuft.current) return;
    vorgangLaeuft.current = true;
    setIsSaving(true);
    try {
      await speichern();
      toast({ title: "Gespeichert", description: "Die Kündigungsbestätigung liegt jetzt in den Vertragsdokumenten." });
    } catch (err) {
      toast({ title: "Fehler", description: err instanceof Error ? err.message : "Unbekannter Fehler", variant: "destructive" });
    } finally {
      vorgangLaeuft.current = false;
      setIsSaving(false);
    }
  };

  const handleSenden = async () => {
    // Nach erfolgreichem Versand verschickt ein zweiter Klick dieselbe Bestätigung nicht erneut
    // (28.10.2026); wer wirklich noch einmal senden will, öffnet den Dialog neu.
    if (!pdfDaten || versandEmpfaenger.length === 0 || versendetAn !== null || vorgangLaeuft.current) return;
    vorgangLaeuft.current = true;
    // Anrede und Empfänger zum Zeitpunkt des Klicks — passend zum gespeicherten PDF.
    const anrede = briefanrede(pdfDaten.mieter);
    const empfaenger = [...versandEmpfaenger];
    setIsSending(true);
    try {
      const pfad = await speichern();
      const { data, error } = await supabase.functions.invoke("send-kuendigungsbestaetigung", {
        body: {
          mietvertragId: vertragId,
          pdfPath: pfad,
          empfaenger,
          briefanrede: anrede,
        },
      });
      if (error) throw new Error(await fehlertextAus(error));
      if (data?.error) throw new Error(data.error);

      setVersendetAn(empfaenger.length);
      logActivity("kuendigungsbestaetigung_versendet", "mietvertrag", vertragId, { empfaenger: empfaenger.length });
      toast({
        title: "Kündigungsbestätigung versendet",
        description: `Die E-Mail ging an ${empfaenger.length === 1 ? "1 Adresse" : `${empfaenger.length} Adressen`}. Das Schreiben liegt in den Vertragsdokumenten.`,
      });
    } catch (err) {
      toast({ title: "Nicht versendet", description: err instanceof Error ? err.message : "Unbekannter Fehler", variant: "destructive" });
    } finally {
      vorgangLaeuft.current = false;
      setIsSending(false);
    }
  };

  const umschaltenFreitext = () => {
    if (!useFreitext && !freitext.trim() && pdfDaten && vorlage) {
      // Standardtext als Ausgangspunkt übernehmen, statt mit leerem Feld zu beginnen
      setFreitext(bestaetigungStandardtext(pdfDaten, vorlage.vorlage));
    }
    setUseFreitext(v => !v);
  };

  /**
   * Setzt das Vertragsende auf das gesetzlich wirksame — derselbe Schreibweg wie beim Erfassen der Mieterkündigung
   * (TerminationDialog, handleUploadTermination): kuendigungsdatum und ende_datum gemeinsam.
   */
  const vertragsendeKorrigieren = async () => {
    const neu = frist?.wirksamesEnde;
    if (!neu || vorgangLaeuft.current) return;
    vorgangLaeuft.current = true;
    setEndeWirdKorrigiert(true);
    try {
      const { data, error } = await supabase
        .from("mietvertrag")
        .update({ kuendigungsdatum: neu, ende_datum: neu, aktualisiert_am: new Date().toISOString() })
        .eq("id", vertragId)
        .select("id");
      if (error) throw new Error(error.message);
      // RLS verweigert still: 0 Zeilen sind kein Erfolg
      if (!data || data.length === 0) throw new Error("Der Vertrag wurde nicht geändert (keine Berechtigung oder nicht gefunden).");
      setAbweichung(null);
      await refetch();
      queryClient.invalidateQueries({ queryKey: ["mietvertrag-detail"] });
      queryClient.invalidateQueries({ queryKey: ["alle-mietvertrag-immobilie"] });
      queryClient.invalidateQueries({ queryKey: ["all-mietvertraege"] });
      logActivity("mietvertrag_geaendert", "mietvertrag", vertragId, { vertragsende: neu, anlass: "Kündigungsfrist der Mieterkündigung" });
      toast({ title: "Vertragsende korrigiert", description: `Das Mietverhältnis endet jetzt zum ${formatDatum(neu)}.` });
    } catch (err) {
      toast({ title: "Nicht korrigiert", description: err instanceof Error ? err.message : "Unbekannter Fehler", variant: "destructive" });
    } finally {
      vorgangLaeuft.current = false;
      setEndeWirdKorrigiert(false);
    }
  };

  const fehltVertragsende = Boolean(vertrag) && !vertrag?.vertragsende;

  return (
    <>
    <Dialog open={isOpen} onOpenChange={open => { if (!open) versucheSchliessen(); }}>
      <DialogContent className="max-w-[95vw] w-[1400px] max-h-[95vh] h-[90vh] overflow-hidden flex flex-col p-0" {...eingabeErfassen}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 sm:py-4 border-b bg-background flex-shrink-0">
          <div className="flex items-center gap-3">
            <FileCheck className="h-5 w-5 text-primary" />
            <DialogTitle className="text-lg font-semibold">Kündigungsbestätigung</DialogTitle>
            <DialogDescription className="sr-only">
              Bestätigungsschreiben zur Kündigung des Mieters erzeugen, speichern und per E-Mail versenden.
            </DialogDescription>
            {versendetAn !== null ? (
              <Badge variant="outline" className="gap-1"><CheckCircle2 className="h-3.5 w-3.5" />versendet</Badge>
            ) : istGespeichert ? (
              <Badge variant="outline">gespeichert</Badge>
            ) : null}
          </div>
          {vertrag && (
            <p className="text-sm text-muted-foreground mr-8">
              {vertrag.immobilieName}{einheitBezeichnung ? ` – ${einheitBezeichnung}` : ""}
            </p>
          )}
        </div>

        {isLoading ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            Vertragsdaten werden geladen …
          </div>
        ) : ladefehler ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle className="h-8 w-8 text-destructive" />
            <p className="font-medium">Die Vertragsdaten konnten nicht geladen werden.</p>
            <p className="text-sm text-muted-foreground">Ohne sie lässt sich keine Bestätigung erzeugen.</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="h-4 w-4 mr-1.5" />Erneut laden
            </Button>
          </div>
        ) : fehltVertragsende ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle className="h-8 w-8 text-destructive" />
            <p className="font-medium">Am Vertrag ist kein Vertragsende eingetragen.</p>
            <p className="text-sm text-muted-foreground max-w-md">
              Die Bestätigung nennt das Datum, zu dem das Mietverhältnis endet. Bitte erfassen Sie zuerst die Kündigung.
            </p>
            <Button variant="outline" size="sm" onClick={onClose}>Schließen</Button>
          </div>
        ) : vertrag ? (
          <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
            {/* Ohne feste Höhe scrollt die Spalte auf dem Handy nicht — die Knöpfe lägen außer Reichweite. */}
            <ScrollArea className="flex-1 min-h-0 w-full md:flex-none md:w-[420px] md:border-r">
              <div className="p-5 space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Vertrag</h3>
                  <div className="p-3 bg-muted/50 rounded-lg text-sm space-y-1">
                    <p><span className="text-muted-foreground">Adresse:</span> {vertrag.immobilieAdresse || "–"}</p>
                    <p><span className="text-muted-foreground">Vertragsbeginn:</span> {formatDatum(vertrag.startDatum) || "–"}</p>
                    <p><span className="text-muted-foreground">Vertragsende:</span> <strong>{formatDatum(vertrag.vertragsende)}</strong></p>
                    {vertrag.kuendigungsverzichtBis && (
                      <p><span className="text-muted-foreground">Kündigungsverzicht bis:</span> {formatDatum(vertrag.kuendigungsverzichtBis)}</p>
                    )}
                  </div>
                </div>

                <Separator />

                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Unterzeichner</h3>
                  <UnterzeichnerAuswahl wert={unterzeichnerId} onChange={setUnterzeichnerId} />
                </div>

                <Separator />

                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Empfänger im Brief</h3>
                  {vertrag.mieter.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Diesem Vertrag ist kein Mieter zugeordnet — der Brief grüßt allgemein.</p>
                  ) : (
                    <div className="space-y-2">
                      {vertrag.mieter.map(m => (
                        <div key={m.id} className="flex items-center gap-2">
                          <Select
                            value={anreden[m.id] ?? "ohne"}
                            onValueChange={v => { markiereGeaendert(); setAnreden(a => ({ ...a, [m.id]: v as Anrede })); }}
                          >
                            <SelectTrigger className="h-9 w-[150px] shrink-0" aria-label={`Anrede ${m.vorname} ${m.nachname}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Frau">Frau</SelectItem>
                              <SelectItem value="Herr">Herr</SelectItem>
                              <SelectItem value="ohne">ohne Anrede</SelectItem>
                            </SelectContent>
                          </Select>
                          <span className="text-sm truncate">{`${m.vorname ?? ""} ${m.nachname ?? ""}`.trim()}</span>
                        </div>
                      ))}
                      <p className="text-xs text-muted-foreground">Anrede: „{briefanrede(pdfDaten?.mieter ?? [])}"</p>
                    </div>
                  )}
                  <div className="space-y-3 mt-3">
                    <BriefAnschriftFeld id="kb-anschrift" wert={anschriftText} onChange={setAnschriftText} abfrage={anschriftAbfrage} />
                    <div>
                      <Label className="text-xs" htmlFor="kb-einheit">Einheit-Bezeichnung</Label>
                      <Input id="kb-einheit" value={einheitBezeichnung} onChange={e => setEinheitBezeichnung(e.target.value)} className="mt-1 h-9" />
                    </div>
                  </div>
                </div>

                <Separator />

                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Kündigung des Mieters</h3>
                  <div className="mb-3">
                    <Label className="text-xs">Art der Kündigung</Label>
                    <Select
                      value={kuendigungsart}
                      onValueChange={v => { markiereGeaendert(); setKuendigungsart(v as MieterKuendigungsart); setAbweichung(null); }}
                    >
                      <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ordentlich">Ordentliche Kündigung</SelectItem>
                        <SelectItem value="sonderkuendigung">Sonderkündigung mit gesetzlicher Frist (§ 561, § 540 Abs. 1 S. 2 BGB)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs" htmlFor="kb-vom">Schreiben vom</Label>
                      <Input id="kb-vom" type="date" value={schreibenVom} onChange={e => setSchreibenVom(e.target.value)} className="mt-1 h-9" />
                    </div>
                    <div>
                      <Label className="text-xs" htmlFor="kb-eingang">Eingegangen am *</Label>
                      <Input
                        id="kb-eingang"
                        type="date"
                        value={eingangAm}
                        onChange={e => setEingangAm(e.target.value)}
                        className="mt-1 h-9"
                        aria-invalid={!eingangAm || (istIsoTag(eingangAm) && eingangAm > heuteIso())}
                      />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    Das Datum des Schreibens ist freiwillig. Vom Eingang hängt die Kündigungsfrist ab. Das Vertragsende stammt aus dem Vertrag.
                  </p>
                  {frist && !vorzeitig && (
                    <p className="mt-2 flex items-start gap-1.5 rounded border p-2 text-xs text-muted-foreground">
                      <CalendarCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                      <span>Kündigungsfrist eingehalten. {frist.erlaeuterung}</span>
                    </p>
                  )}
                  {frist && vorzeitig && (
                    <Alert variant="destructive" className="mt-2">
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription className="text-xs space-y-2">
                        <p>{frist.meldung}</p>
                        <p>
                          Die Bestätigung eines früheren Endes kann als Einverständnis mit der vorzeitigen Beendigung gelten — die
                          Miete bis zum {formatDatum(frist.wirksamesEnde)} entfiele dann.
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={vertragsendeKorrigieren}
                          disabled={beschaeftigt}
                        >
                          {endeWirdKorrigiert && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                          Vertragsende auf {formatDatum(frist.wirksamesEnde)} setzen
                        </Button>
                        <label className="flex items-start gap-2 cursor-pointer">
                          <Checkbox
                            checked={abweichung === "einvernehmlich"}
                            onCheckedChange={an => { markiereGeaendert(); setAbweichung(an === true ? "einvernehmlich" : null); }}
                            className="mt-0.5"
                          />
                          <span>
                            Wir sind mit der vorzeitigen Beendigung zum {formatDatum(vertrag.vertragsende)} einverstanden. Der Brief
                            bestätigt dann ein einvernehmliches Ende.
                          </span>
                        </label>
                        {abweichendeFristMoeglich(mietart, fristArt) && (
                          <label className="flex items-start gap-2 cursor-pointer">
                            <Checkbox
                              checked={abweichung === "frist"}
                              onCheckedChange={an => { markiereGeaendert(); setAbweichung(an === true ? "frist" : null); }}
                              className="mt-0.5"
                            />
                            <span>
                              Abweichende Frist: {abweichendeFristText(mietart, fristArt)} Der Brief nennt das Ende dann ohne
                              Einverständnisformel.
                            </span>
                          </label>
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                  {fristSperre && !vorzeitig && (
                    <p className="mt-2 text-xs text-destructive" role="alert">{fristSperre}</p>
                  )}
                  <div className="mt-3">
                    <Label className="text-xs" htmlFor="kb-hinweise">Ergänzende Hinweise</Label>
                    <Textarea
                      id="kb-hinweise"
                      value={bemerkungen}
                      onChange={e => setBemerkungen(e.target.value)}
                      placeholder="z. B. Schlüsselrückgabe im Büro"
                      rows={2}
                      className="mt-1"
                    />
                  </div>
                </div>

                <Separator />

                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Brieftext</h3>
                    <Button variant={useFreitext ? "default" : "outline"} size="sm" className="h-7 text-xs" onClick={umschaltenFreitext} disabled={!useFreitext && !freitext.trim() && !vorlage}>
                      {useFreitext ? "Standard verwenden" : "Text anpassen"}
                    </Button>
                  </div>
                  {useFreitext ? (
                    <Textarea
                      value={freitext}
                      onChange={e => setFreitext(e.target.value)}
                      className="min-h-[200px] text-sm"
                      aria-label="Brieftext"
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Standardtext mit Vertragsende, Widerspruch gegen stillschweigende Verlängerung (§ 545 BGB) und Hinweisen zur Rückgabe.
                    </p>
                  )}
                  <div className="mt-2">
                    <SchreibvorlageStand abfrage={vorlageAbfrage} />
                  </div>
                </div>

                <Separator />

                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Versand per E-Mail</h3>
                  {adressen.length === 0 ? (
                    <Alert>
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription className="text-xs">
                        Für diesen Vertrag ist keine Mailadresse hinterlegt. Speichern Sie das Schreiben und
                        versenden Sie es per Post, oder tragen Sie die Adresse zuerst beim Mieter ein.
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <div className="space-y-2">
                      {adressen.map(adresse => (
                        <label key={adresse} className="flex items-center gap-2 text-sm cursor-pointer">
                          <Checkbox
                            checked={ausgewaehlt.includes(adresse)}
                            onCheckedChange={an => {
                              markiereGeaendert();
                              setAusgewaehlt(liste => an ? [...liste, adresse] : liste.filter(a => a !== adresse));
                            }}
                          />
                          <span className="truncate">{adresse}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {versendetAn !== null && (
                  <Alert>
                    <CheckCircle2 className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      Versendet an {versendetAn === 1 ? "1 Adresse" : `${versendetAn} Adressen`}. Das Schreiben liegt in den Vertragsdokumenten.
                    </AlertDescription>
                  </Alert>
                )}

                <div className="flex flex-wrap gap-2 pb-4">
                  <Button variant="outline" size="sm" onClick={handleDownload} disabled={!pdfUrl || !vorschauAktuell || !!fristSperre}>
                    <Download className="h-4 w-4 mr-1.5" />Download
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleSpeichern} disabled={!vorschauAktuell || beschaeftigt || istGespeichert || !!fristSperre}>
                    {isSaving ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
                    {istGespeichert ? "Gespeichert" : "Speichern"}
                  </Button>
                  <Button
                    size="sm"
                    className="flex-1"
                    onClick={handleSenden}
                    disabled={!vorschauAktuell || beschaeftigt || versandEmpfaenger.length === 0 || versendetAn !== null || !!fristSperre}
                  >
                    {isSending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : versendetAn !== null ? <CheckCircle2 className="h-4 w-4 mr-1.5" /> : <Mail className="h-4 w-4 mr-1.5" />}
                    {versendetAn !== null ? "Versendet" : <>Speichern &amp; senden</>}
                  </Button>
                </div>
                <Button variant="ghost" size="sm" className="w-full" onClick={versucheSchliessen} disabled={beschaeftigt}>
                  {versendetAn !== null || istGespeichert ? "Schließen" : "Später erstellen"}
                </Button>
              </div>
            </ScrollArea>

            <div className="hidden md:flex flex-1 flex-col bg-muted/30 min-w-0">
              <div className="flex items-center gap-2 px-4 py-2 border-b bg-muted/50 flex-shrink-0 text-sm text-muted-foreground">
                <Eye className="h-4 w-4" />
                <span>PDF-Vorschau</span>
              </div>
              <div className="flex-1 p-4 overflow-auto">
                {!unterzeichner ? (
                  <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                    <p className="text-sm">Bitte zuerst wählen, wer unterzeichnet.</p>
                  </div>
                ) : vorlageAbfrage.isError && !vorlage ? (
                  <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                    <p className="text-sm">Die Schreibvorlage ist nicht ladbar — Grund und „Erneut laden“ stehen beim Brieftext.</p>
                  </div>
                ) : vorschauFehler ? (
                  <div className="flex flex-col items-center justify-center h-full gap-2 text-center">
                    <AlertTriangle className="h-8 w-8 text-destructive" />
                    <p className="text-sm">{vorschauFehler}</p>
                    <Button variant="outline" size="sm" onClick={vorschauErzeugen}>
                      <RefreshCw className="h-4 w-4 mr-1.5" />Erneut versuchen
                    </Button>
                  </div>
                ) : pdfUrl ? (
                  <iframe
                    src={pdfUrl}
                    title="Vorschau der Kündigungsbestätigung"
                    className="w-full h-full min-h-[600px] bg-background shadow-lg rounded border"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                    <Loader2 className="h-8 w-8 animate-spin mb-3" />
                    <p className="text-sm">{erzeugt ? "PDF wird aktualisiert …" : "PDF wird erzeugt …"}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
    {rueckfrageDialog}
    </>
  );
};
