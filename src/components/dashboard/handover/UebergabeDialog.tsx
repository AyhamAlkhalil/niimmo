import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MOBILE_BREAKPOINT } from "@/hooks/use-mobile";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSichtbereich } from "@/hooks/useSichtbereich";
import { offeneUebergabeMerken, offeneUebergabeVergessen, type UebergabeVertragInfo } from "@/utils/uebergabeSitzung";
import { alteFotosAufraeumen, entwurfFotosVerwerfen, fotoAblageVerfuegbar, fotoEntfernen, wartendeEintraege } from "@/lib/uebergabeFotoAblage";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import type { ObjektZaehlerKonfiguration } from "@/utils/zaehlerarten";
import { format, parse } from "date-fns";
import { de } from "date-fns/locale";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarIcon,
  Check,
  CheckCircle2,
  CloudOff,
  Eye,
  FileDown,
  History,
  KeyRound,
  Loader2,
  MoreVertical,
  RotateCcw,
  Save,
  Trash2,
  WifiOff,
  X,
  XCircle,
  MapPin,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SignatureCanvas } from "./SignatureCanvas";
import { FotoAufnahme } from "./FotoAufnahme";
import { AnzahlFeld } from "./AnzahlFeld";
import { ZaehlerFeld } from "./ZaehlerFeld";
import { UebergabeSchrittleiste } from "./UebergabeSchrittleiste";
import { UebergabeZusammenfassung } from "./UebergabeZusammenfassung";
import { UebergabeAbschluss } from "./UebergabeAbschluss";
import { PdfSeitenVorschau } from "./PdfSeitenVorschau";
import { UebergabeEmailDialog } from "./UebergabeEmailDialog";
import { VersorgerAbmeldung } from "./VersorgerAbmeldung";
import { generateUebergabePdf, protokollMittelVorladen, UnterschriftFehler, type UebergabePdfData } from "@/utils/uebergabePdfGenerator";
import { mailadressen } from "@/utils/uebergabeMail";
import { blobToPdfImage, type PdfImage } from "@/utils/pdfImageUtils";
import { istZuGrossFehler, mailAnhangHinweis, mailAnhangStufe, protokollZuGross, protokollZuGrossText } from "@/utils/uebergabePdfGroesse";
import { sanitizeZaehlerstand, zaehlerstandText } from "@/utils/zaehlerstandUtils";
import { getVertragsende } from "@/utils/contractUtils";
import { alleSeiten } from "@/utils/supabaseSeiten";
import { dateiendung } from "@/utils/storagePfad";
import {
  uebergabePdfPfad,
  vertragsStaende,
  historieEintraege,
  historieAufteilen,
  effektiveZaehlernummer,
  fehlendeDokumente,
  LEERE_ZAEHLER,
  istNetzfehler,
  belegeFuer,
  unbelegterRueckbau,
  mitZeitlimit,
  DB_ZEITLIMIT_MS,
  UPLOAD_ZEITLIMIT_MS,
  uploadZeitlimitFuer,
  type BelegAblesung,
  type HistorieHerkunft,
  type Rueckbau,
} from "@/utils/uebergabeSpeicherung";
import {
  nummernlage,
  nummernschritt,
  vergleichbareAblesungen,
  zaehlerplatz,
  type Nummernklaerung,
  type Nummernlage,
  type Zaehlerplatz,
} from "@/utils/uebergabeZaehler";
import { ablesungAnlass, type Zaehler } from "@/utils/zaehler";
import { zaehlerAnsichtenAktualisieren } from "@/lib/zaehlerAblesung";
import { ladeZaehler, zaehlerFehlerText, zaehlernummerKorrigieren, zaehlerWechseln, type AblesungMitBeleg } from "@/lib/zaehler";
import type { TablesInsert, TablesUpdate } from "@/integrations/supabase/types";
import {
  browserAblage,
  entwurfSchluessel,
  entwurfLesen,
  entwurfSchreiben,
  entwurfLoeschen,
  entwuerfeAufraeumen,
  hatEingaben,
  type UebergabeEingaben,
} from "@/utils/uebergabeEntwurf";
import {
  AnschriftFormular,
  LEERE_ANSCHRIFT,
  alsPostanschrift,
  anschriftBegonnen,
  ausPostanschrift,
  type AnschriftWerte,
} from "@/components/dashboard/korrespondenz/AnschriftFormular";
import { anschriftZeilen, pruefeAnschrift } from "@/utils/korrespondenzanschrift";
import { hinterlegeNachsendeanschrift } from "@/services/korrespondenzanschriftService";
import {
  UEBERGABE_SCHRITTE,
  SCHRITT_TITEL,
  NOTIZ_BAUSTEINE,
  ZAEHLER_BEZEICHNUNG,
  ZAEHLER_DB_TYP,
  ZAEHLER_TYPEN,
  uebergabeZaehlerTypen,
  bausteinAnhaengen,
  handyAnsicht,
  istUebergabeSchritt,
  pruefpunkte,
  referenzstand,
  schrittZustaende,
  vergleichsAblesungen,
  vorschlagDatum,
  zaehlerHinweise,
  type Referenzstand,
  type UebergabeSchritt,
  type ZaehlerTyp,
} from "@/utils/uebergabeAblauf";

const METER_TYPEN = ZAEHLER_TYPEN;
type MeterTyp = ZaehlerTyp;
const METER_LABELS = ZAEHLER_BEZEICHNUNG;

/** Rückfragen scrollen, wenn sie höher als der Bildschirm sind (iPhone SE quer: 320 px) */
/** So lange warten die Zählerfelder höchstens auf Zählerarten, Nummern und Vergleichsstände */
const ZAEHLER_WARTEZEIT_MS = 6000;
const ABFRAGE_KLASSE = "max-h-[calc(100dvh-1rem)] overflow-y-auto";

/** Seit 30.11.2026 gemeinsam mit der Wiederaufnahme nach dem Neuladen (utils/uebergabeSitzung.ts) */
type ContractInfo = UebergabeVertragInfo;

interface MieterData {
  id: string;
  vorname: string;
  nachname: string | null;
  hauptmail: string | null;
}

interface UebergabeDialogProps {
  isEinzug?: boolean;
  isOpen: boolean;
  onClose: () => void;
  vertragIds: string[];
  contracts: ContractInfo[];
  mieterName?: string;
  onSuccess?: () => void;
}

interface ZaehlerstaendePerContract {
  [contractId: string]: {
    strom: string;
    gas: string;
    wasser: string;
    warmwasser: string;
  };
}

interface MeterPhotosPerContract {
  [contractId: string]: {
    strom?: string[];
    gas?: string[];
    wasser?: string[];
    warmwasser?: string[];
  };
}

/** Einzugsstände je Vertrag — für den Vergleich beim Auszug, wenn es dazu keine Ablesung gibt */
type Einzugsstaende = Partial<Record<MeterTyp, number | null>>;

/** Schon vorhandene Ablesung derselben Übergabe, mit den Werten für den Rückbau */
interface VorhandeneAblesung {
  id: string;
  einheit_id: string;
  zaehler_typ: string;
  stand: number | null;
  mietvertrag_id: string | null;
  zaehler_id: string;
  protokoll_pfad: string | null;
  foto_pfad: string | null;
  erfassung: string | null;
  erkannter_stand: number | null;
}

/**
 * Übergabe (Ein- oder Auszug) als geführter Ablauf — seit 20.10.2026:
 *
 *   Datum & Schlüssel → Zählerstände → Zustand → Unterschriften → Prüfen & Speichern
 *
 * danach der Abschluss mit Mail an den Mieter und Benachrichtigung der
 * Versorger. Alle Eingabeschritte bleiben eingehängt und werden nur aus- und
 * eingeblendet: Ein Foto, das noch hochlädt, während jemand auf „Weiter"
 * tippt, käme sonst nie im Entwurf an.
 *
 * Was hier gegen Datenverlust steht (16./17.10.2026), gilt unverändert:
 * Entwurf auf dem Gerät nach jeder Eingabe, Rückfrage vor jedem Schließen,
 * Sperre während Uploads und Speichern, wiederholbares Speichern ohne
 * Dubletten, Pfade ohne Umlaute.
 */
export const UebergabeDialog = ({
  isOpen,
  onClose,
  vertragIds,
  contracts,
  mieterName,
  onSuccess,
  isEinzug = false,
}: UebergabeDialogProps) => {
  // Entwurf auf dem Gerät (utils/uebergabeEntwurf.ts): Jede Eingabe wird sofort
  // gesichert und beim nächsten Öffnen desselben Vertrags wiederhergestellt.
  const entwurfKey = entwurfSchluessel(vertragIds, isEinzug);
  const [ablage] = useState(browserAblage);
  const [geladenerEntwurf] = useState(() => entwurfLesen(ablage, entwurfKey, contracts.map((c) => c.id)));
  const [wiederhergestelltAm, setWiederhergestelltAm] = useState<string | null>(geladenerEntwurf?.gespeichertAm || null);
  const [entwurfGesichert, setEntwurfGesichert] = useState(true);
  // Verfallene Entwürfe anderer Verträge gleich mit abräumen
  useEffect(() => {
    entwuerfeAufraeumen(ablage);
    void alteFotosAufraeumen();
  }, [ablage]);
  // Liegen Fotos bis zur Ankunft auf dem Gerät? (lib/uebergabeFotoAblage.ts) — für die Texte beim Schließen
  const [fotoAblageOk, setFotoAblageOk] = useState(false);
  useEffect(() => {
    let aktiv = true;
    void fotoAblageVerfuegbar().then((ok) => aktiv && setFotoAblageOk(ok));
    return () => {
      aktiv = false;
    };
  }, []);
  // Schrift und Logo des Protokolls (seit 12.11.2026 im Bild des Mietvertrags) holen, solange das Netz noch da ist —
  // erst beim Öffnen: Der Dialog ist an jeder Vertragsseite eingehängt (UebergabeButton)
  useEffect(() => {
    if (isOpen) protokollMittelVorladen();
  }, [isOpen]);

  // Das Vertragsende taugt nur beim Auszug als Vorschlag. Beim Einzug stand dort
  // bis zum 19.10.2026 bei befristeten Verträgen das Ende in der Zukunft — und
  // landete so in Protokoll und Ablesehistorie, wenn es niemand bemerkte.
  const standardDatum = () => vorschlagDatum(isEinzug, getVertragsende(contracts[0]), new Date());
  const [uebergabeDatum, setUebergabeDatum] = useState<Date | undefined>(() =>
    geladenerEntwurf?.uebergabeDatum ? parse(geladenerEntwurf.uebergabeDatum, "yyyy-MM-dd", new Date()) : standardDatum()
  );
  const [datumOffen, setDatumOffen] = useState(false);
  const [schluesselHaustuer, setSchluesselHaustuer] = useState<string>(geladenerEntwurf?.schluessel.haustuer ?? "");
  const [schluesselWohnung, setSchluesselWohnung] = useState<string>(geladenerEntwurf?.schluessel.wohnung ?? "");
  const [schluesselBriefkasten, setSchluesselBriefkasten] = useState<string>(geladenerEntwurf?.schluessel.briefkasten ?? "");
  const [schluesselKeller, setSchluesselKeller] = useState<string>(geladenerEntwurf?.schluessel.keller ?? "");
  const [zaehlerstaendePerContract, setZaehlerstaendePerContract] = useState<ZaehlerstaendePerContract>(() => {
    const initial: ZaehlerstaendePerContract = {};
    contracts.forEach(c => {
      initial[c.id] = { ...LEERE_ZAEHLER, ...geladenerEntwurf?.zaehlerstaende[c.id] };
    });
    return initial;
  });
  const [meterPhotosPerContract, setMeterPhotosPerContract] = useState<MeterPhotosPerContract>(() => {
    const initial: MeterPhotosPerContract = {};
    contracts.forEach(c => {
      initial[c.id] = { ...geladenerEntwurf?.zaehlerfotos[c.id] };
    });
    return initial;
  });
  // Zählerarten der beteiligten Objekte (seit 26.11.2026, uebergabeZaehlerTypen). Bis sie geladen sind — oder
  // wenn das Laden scheitert — fragt die Übergabe wie bisher alle vier Zähler ab; es fehlt also nie ein Feld.
  const [zaehlerKonfig, setZaehlerKonfig] = useState<Record<string, ObjektZaehlerKonfiguration>>({});
  const objektIdsSchluessel = [...new Set(contracts.map((c) => c.einheit.immobilie_id ?? c.einheit.immobilie.id).filter((id): id is string => !!id))].sort().join(",");
  // Die Zählerfelder erscheinen erst, wenn feststeht, welche es gibt (30.11.2026). Vorher standen
  // alle vier da, und kam die Antwort, während jemand schon tippte, fielen Felder über dem aktiven
  // weg — es sprang um eine ganze Karte nach oben. Nach ZAEHLER_WARTEZEIT_MS ohne Antwort gelten wie
  // bisher alle vier; eine spätere Antwort ändert die Felder dann nicht mehr.
  const [zaehlerKonfigFertig, setZaehlerKonfigFertig] = useState(!objektIdsSchluessel);
  const zaehlerOhneKonfigRef = useRef(false);
  useEffect(() => {
    if (!objektIdsSchluessel) return;
    let aktiv = true;
    Promise.resolve(
      supabase
        .from("immobilien")
        .select("id, zaehlerarten_einheiten")
        .in("id", objektIdsSchluessel.split(","))
    )
      .then(({ data, error }) => {
        if (!aktiv || zaehlerOhneKonfigRef.current) return;
        if (!error && Array.isArray(data)) setZaehlerKonfig(Object.fromEntries(data.map((o) => [o.id, o])));
      })
      .catch(() => {
        // Wie ein Ladefehler: alle vier Zähler abfragen
      })
      .finally(() => {
        if (aktiv) setZaehlerKonfigFertig(true);
      });
    return () => {
      aktiv = false;
    };
  }, [objektIdsSchluessel]);
  // Antwort auf „Nummer ist neu“: falsch erfasst oder Zähler gewechselt (seit 23.12.2026, utils/uebergabeZaehler.ts)
  const [zaehlerklaerung, setZaehlerklaerung] = useState<Record<string, Partial<Record<MeterTyp, Nummernklaerung>>>>(
    () => geladenerEntwurf?.zaehlerklaerung ?? {}
  );
  // In der Übergabe eingetragene oder geänderte Zählernummern (seit 12.11.2026). Nur die
  // geänderten stehen hier; sonst gilt die aus den Stammdaten. So schreibt das bloße Öffnen
  // nichts in den Entwurf, auch wenn die Stammdaten erst danach geladen sind.
  const [zaehlernummernPerContract, setZaehlernummernPerContract] = useState<Record<string, Partial<Record<MeterTyp, string>>>>(() => {
    const initial: Record<string, Partial<Record<MeterTyp, string>>> = {};
    contracts.forEach(c => {
      const aus = geladenerEntwurf?.zaehlernummern?.[c.id];
      if (aus && Object.keys(aus).length > 0) initial[c.id] = { ...aus };
    });
    return initial;
  });
  const [protokollNotizen, setProtokollNotizen] = useState(geladenerEntwurf?.notizen ?? "");
  const [vermieterSignature, setVermieterSignature] = useState<string | null>(geladenerEntwurf?.unterschriftVermieter ?? null);
  const [mieterSignature, setMieterSignature] = useState<string | null>(geladenerEntwurf?.unterschriftMieter ?? null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Meldungen stehen im Dialog über der Fußleiste. Als Einblendung lagen sie bis
  // zum 24.10.2026 unten rechts genau über „Weiter“ und „Protokoll speichern“ —
  // am Desktop, solange die Maus darauf stand, auf dem iPhone quer 5 s lang.
  const [meldung, setMeldung] = useState<{ art: "fehler" | "hinweis" | "erfolg"; titel: string; text: string } | null>(null);
  const meldungTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const melden = (m: { art: "fehler" | "hinweis" | "erfolg"; titel: string; text: string }) => {
    if (meldungTimerRef.current) clearTimeout(meldungTimerRef.current);
    setMeldung(m);
    // Fehler bleiben stehen, bis sie geschlossen oder überholt werden
    if (m.art !== "fehler") meldungTimerRef.current = setTimeout(() => setMeldung(null), 8000);
  };
  useEffect(() => () => {
    if (meldungTimerRef.current) clearTimeout(meldungTimerRef.current);
  }, []);
  // Handy-Panel oder Dialog wird beim Öffnen einmal festgelegt. useIsMobile
  // meldet im ersten Render immer „Desktop“ und folgt danach jeder Drehung über
  // die Grenze — beide Wechsel hängten das ganze Formular neu ein, und ein
  // gerade laufender Foto-Upload ging verloren.
  // Auch quer gehaltene iPhones bekommen das Panel (utils/uebergabeAblauf.ts, handyAnsicht)
  const [isMobile] = useState(() => {
    if (typeof window === "undefined") return false;
    const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    return handyAnsicht(window.innerWidth, window.innerHeight, touch, MOBILE_BREAKPOINT);
  });
  // Safari, Chrome-on-iOS (CriOS) und Firefox-on-iOS (FxiOS) können alle
  // keine Blob-URLs in iframes rendern — alle auf WKWebView basierend
  const isSafari = typeof navigator !== "undefined" && (
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent) ||
    /CriOS/.test(navigator.userAgent) ||
    /FxiOS/.test(navigator.userAgent)
  );
  // Chrome auf Android hat keinen eingebauten PDF-Betrachter, ein Blob-PDF im
  // iframe bleibt dort leer. Bis zum 19.10.2026 traf das Handys im Querformat
  // und Tablets: Ab 768 px Breite bekommen sie die Desktop-Ansicht mit iframe.
  const istAndroid = typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
  const pdfEinbettbar = !isMobile && !isSafari && !istAndroid;

  // Ablauf: Schritt aus dem Entwurf übernehmen — „geht an derselben Stelle weiter"
  const [schritt, setSchritt] = useState<UebergabeSchritt>(() =>
    istUebergabeSchritt(geladenerEntwurf?.schritt) ? geladenerEntwurf!.schritt as UebergabeSchritt : "allgemein"
  );
  const [besucht, setBesucht] = useState<Set<UebergabeSchritt>>(() => {
    const bis = UEBERGABE_SCHRITTE.indexOf(schritt);
    return new Set(UEBERGABE_SCHRITTE.slice(0, bis));
  });
  const inhaltRef = useRef<HTMLDivElement | null>(null);
  // Handy: Vollbild im sichtbaren Ausschnitt, Feld mit Fokus über der Tastatur (hooks/useSichtbereich.ts).
  // Callback-Refs in State: Das Blatt hängt in einem Portal erst nach dem ersten Rendern ein.
  const [blattEl, setBlattEl] = useState<HTMLDivElement | null>(null);
  const [inhaltEl, setInhaltEl] = useState<HTMLDivElement | null>(null);
  const inhaltRefSetzen = useCallback((el: HTMLDivElement | null) => {
    inhaltRef.current = el;
    setInhaltEl(el);
  }, []);
  useSichtbereich(blattEl, inhaltEl, isMobile && isOpen);

  // Notes photos
  const [notizenPhotos, setNotizenPhotos] = useState<string[]>(geladenerEntwurf?.notizenFotos ?? []);

  // Die Foto- und Unterschriftsbausteine halten eigenen State, der nur beim
  // Mount übernommen wird. Ohne Remount zeigten sie nach „Entwurf verwerfen"
  // weiterhin Fotos und Striche, die der Dialog nicht mehr kennt.
  const [formResetKey, setFormResetKey] = useState(0);
  // Zählt hoch, wenn Unterschriften wegen späterer Änderungen verworfen werden (leere Felder)
  const [unterschriftRunde, setUnterschriftRunde] = useState(0);
  const [unterschriftVerworfen, setUnterschriftVerworfen] = useState(false);

  // Anzahl Fotos, die beim letzten PDF-Aufbau nicht eingebettet werden konnten
  const [nichtEingebetteteFotos, setNichtEingebetteteFotos] = useState(0);

  // Entwertet das Ergebnis eines Vorschaulaufs, der von einem neueren Lauf
  // oder einem Reset überholt wurde
  const previewLaufRef = React.useRef(0);

  // Eingabestand, aus dem die aktuelle Vorschau entstand. Stimmt er beim
  // Speichern noch, wird das Vorschau-PDF übernommen statt alle Fotos ein
  // zweites Mal zu laden und aufzubereiten — auf dem Handy dauerte das so
  // lange wie die Vorschau selbst.
  const vorschauStandRef = useRef<string | null>(null);
  // Stand, für den die Vorschau beim Betreten von „Prüfen" schon angestoßen
  // wurde — ein gescheiterter Lauf wird so nicht endlos wiederholt
  const autoVorschauRef = useRef<string | null>(null);
  // PDF, das ein abgebrochener Speicherlauf schon abgelegt hat. Ein zweiter
  // Versuch mit genau diesem PDF legt keine zweite Datei an. Gemerkt wird der
  // Blob selbst, nicht der Eingabestand: Wird neu gebaut (etwa weil beim ersten
  // Mal ein Foto fehlte), muss auch die neue Fassung hoch — sonst verwiese das
  // Dokument auf das unvollständige PDF.
  // bestaetigt: false, solange der Upload nicht sicher angekommen ist (Zeitlimit, Funkloch)
  const hochgeladenesPdfRef = useRef<{ pdf: Blob; pfad: string; bestaetigt: boolean } | null>(null);
  // Schreibzugriffe eines abgebrochenen Speicherlaufs (utils/uebergabeSpeicherung.ts, Rueckbau).
  // Ließ er sich nicht gleich zurücknehmen, steht er im Entwurf und wird beim
  // nächsten Öffnen nachgeholt — bis zum 23.10.2026 ging er mit dem Schließen verloren.
  const rueckbauRef = useRef<Rueckbau | null>(geladenerEntwurf?.offenerRueckbau ?? null);
  // Der Rückbau beim Öffnen läuft im Hintergrund; Speichern und Verwerfen warten
  // auf ihn, sonst setzte er nach einem neuen Speichern dessen Werte zurück
  const rueckbauLaufRef = useRef<Promise<unknown> | null>(null);
  // Synchron gesetzt, sobald feststeht, dass gespeichert ist — isSaved wäre im
  // Closure eines schon laufenden Speicherns noch false
  const gespeichertRef = useRef(false);
  const [offenerRueckbau, setOffenerRueckbau] = useState<Rueckbau | null>(geladenerEntwurf?.offenerRueckbau ?? null);
  // Ob ein früherer Lauf gespeichert hat, ist offen (Netz weg mitten im Speichern).
  // Solange ist das Formular gesperrt: Eine Änderung ginge sonst still verloren, wenn
  // sich zeigt, dass doch gespeichert war (24.10.2026).
  const [ausgangUnklar, setAusgangUnklar] = useState(
    () => !!geladenerEntwurf?.offenerRueckbau && (geladenerEntwurf.offenerRueckbau.historieIds.length > 0 || geladenerEntwurf.offenerRueckbau.zeilen.length > 0)
  );
  const [pruefungLaeuft, setPruefungLaeuft] = useState(false);
  /** Den Rückbau schon während des Speicherns im Entwurf festhalten — auch ein beendeter Tab hinterlässt so nichts */
  const rueckbauMerken = (r: Rueckbau) => {
    if (r.historieIds.length === 0 && r.zeilen.length === 0 && !r.pdfPfad) return;
    setOffenerRueckbau({ historieIds: [...r.historieIds], zeilen: [...r.zeilen], pdfPfad: r.pdfPfad ?? null });
  };
  // Sperre gegen einen zweiten Klick, bevor isSubmitting gerendert ist
  const speichertRef = useRef(false);

  // Preview state
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [vorschauFehler, setVorschauFehler] = useState(false);

  // Gespeicherter PDF-Pfad (nach handleSubmit) — wird an Email/Versorger-Dialog weitergegeben
  const [savedPdfPath, setSavedPdfPath] = useState<string | null>(null);
  // Größe des gespeicherten PDFs für den Hinweis vor dem Mailversand (Abnahmeprüfung 30.11.2026); null = unbekannt
  const [savedPdfBytes, setSavedPdfBytes] = useState<number | null>(null);

  // Protokoll wurde gespeichert
  const [isSaved, setIsSaved] = useState(false);
  const queryClient = useQueryClient();
  const [gespeichertAm, setGespeichertAm] = useState<Date | null>(null);

  // Email dialog
  const [showEmailDialog, setShowEmailDialog] = useState(false);
  // Adressen, an die das gespeicherte Protokoll schon ging
  const [mailVersendetAn, setMailVersendetAn] = useState<string[]>([]);
  // Ein Mieter selbst hat die Mail — eine angekommene CC-Kopie allein zählt nicht
  const [mieterBeliefert, setMieterBeliefert] = useState(false);
  // Adressen, die eine Mail ohne das zu große Protokoll bekamen (ab 20 MB, Review 30.11.2026) — nicht beliefert
  const [mailOhneProtokollAn, setMailOhneProtokollAn] = useState<string[]>([]);
  // Versorger (typ), die schon benachrichtigt sind
  const [versorgerBenachrichtigt, setVersorgerBenachrichtigt] = useState<Set<string>>(() => new Set());
  // Versandstand der Versorger-Mails (seit 17.12.2026 im Abschluss): läuft gerade einer, und wer hat die Mail sicher.
  // Hier gehalten, damit ein neu eingehängter Bereich schon Benachrichtigte nicht wieder anwählt.
  const [versorgerSendet, setVersorgerSendet] = useState(false);
  const [versorgerZugestellt, setVersorgerZugestellt] = useState<Record<string, string[]>>({});

  const [versorgerData, setVersorgerData] = useState<Array<{ typ: 'strom' | 'gas' | 'wasser'; label: string; name: string; email: string }>>([]);
  // Nur noch aus älteren Entwürfen: Dort wurden die Versorger im Formular angehakt
  const [versorgerSelected, setVersorgerSelected] = useState<Set<string>>(() => new Set(geladenerEntwurf?.versorgerAuswahl ?? []));

  // Tenant data
  const [mieterData, setMieterData] = useState<MieterData[]>([]);
  // Nur noch aus älteren Entwürfen: Adressen aus dem früheren Formularfeld beim Auszug
  const [mieterEmails, setMieterEmails] = useState<{ [mieterId: string]: string }>(geladenerEntwurf?.mieterEmails ?? {});
  // Beim Auszug: neue Anschrift der Mieter (17.12.2026) — steht im Protokoll und wird nach dem Speichern als
  // Korrespondenzanschrift ab dem Übergabetag hinterlegt
  const [neueAnschrift, setNeueAnschrift] = useState<AnschriftWerte>(
    geladenerEntwurf?.neueAnschrift ? ausPostanschrift(geladenerEntwurf.neueAnschrift) : LEERE_ANSCHRIFT
  );
  const nachsendeLaufRef = useRef<Promise<string | null> | null>(null);

  // Zählernummern, Einzugsstände und Ablesungen für den Vergleich
  const [einzugsstaende, setEinzugsstaende] = useState<Record<string, Einzugsstaende>>({});
  const [zaehlerListe, setZaehlerListe] = useState<Zaehler[]>([]);
  const [ablesungen, setAblesungen] = useState<AblesungMitBeleg[]>([]);
  const uebergabeTag = uebergabeDatum ? format(uebergabeDatum, "yyyy-MM-dd") : null;
  /** Je Vertrag und Zählerart die Zähler der Einheit und der am Übergabetag eingebaute */
  const zaehlerplaetze = useMemo(
    () =>
      Object.fromEntries(
        contracts.map((c) => [
          c.id,
          Object.fromEntries(METER_TYPEN.map((typ) => [typ, zaehlerplatz(c.einheit.id, ZAEHLER_DB_TYP[typ], zaehlerListe, ablesungen, uebergabeTag)])),
        ])
      ) as Record<string, Record<MeterTyp, Zaehlerplatz>>,
    [contracts, zaehlerListe, ablesungen, uebergabeTag]
  );
  /** Eingetragene Nummer, sonst undefined: Dann gilt die des eingebauten Zählers */
  const nummerEingabe = (contractId: string, typ: MeterTyp): string | undefined => zaehlernummernPerContract[contractId]?.[typ];
  const stammNummer = (contractId: string, typ: MeterTyp): string | null => zaehlerplaetze[contractId]?.[typ]?.amTag?.nummer ?? null;
  // Nummern, wie sie im Protokoll stehen — als Text, damit ein Neuladen derselben Zähler die Vorschau nicht verwirft
  const gedruckteNummern = JSON.stringify(
    contracts.map((c) => METER_TYPEN.map((typ) => effektiveZaehlernummer(nummerEingabe(c.id, typ), stammNummer(c.id, typ))))
  );
  // Nummern und Vergleichsstände geladen (oder gescheitert) — sonst füllten sie die Felder unter dem Finger
  const [zaehlerDatenFertig, setZaehlerDatenFertig] = useState(false);
  const [zaehlerWartezeitUm, setZaehlerWartezeitUm] = useState(false);
  const zaehlerKonfigFertigRef = useRef(zaehlerKonfigFertig);
  zaehlerKonfigFertigRef.current = zaehlerKonfigFertig;
  useEffect(() => {
    const t = setTimeout(() => {
      zaehlerOhneKonfigRef.current = !zaehlerKonfigFertigRef.current;
      setZaehlerWartezeitUm(true);
    }, ZAEHLER_WARTEZEIT_MS);
    return () => clearTimeout(t);
  }, []);
  const zaehlerBereit = (zaehlerKonfigFertig && zaehlerDatenFertig) || zaehlerWartezeitUm;

  // Abfrage vor dem Schließen, solange ungespeicherte Eingaben da sind
  const [schliessenFragen, setSchliessenFragen] = useState(false);
  // Nach dem Speichern: Rückfrage, solange noch nichts an Mieter oder Versorger ging
  const [fertigFragen, setFertigFragen] = useState(false);
  // Abfrage vor „Entwurf verwerfen“ — der Knopf löscht alles
  const [zuruecksetzenFragen, setZuruecksetzenFragen] = useState(false);
  // Abfrage beim Speichern, wenn Fotos nicht ins PDF übernommen werden konnten (Anzahl)
  const [fotoFrage, setFotoFrage] = useState(0);

  // Fotos, die gerade hochgeladen werden — je Upload-Feld. Solange etwas läuft,
  // fehlte das Foto in Vorschau und Protokoll, und Schließen verlöre es.
  const [laufendeUploads, setLaufendeUploads] = useState<Record<string, boolean>>({});
  const uploadMelden = (feld: string) => (aktiv: boolean) =>
    setLaufendeUploads((vorher) => (!!vorher[feld] === aktiv ? vorher : { ...vorher, [feld]: aktiv }));
  // Fotos, die noch auf dem Gerät liegen und von keinem eingehängten Feld übernommen sind (Review 30.11.2026):
  // Nach dem Neuladen liest jedes Fotofeld seine wartenden Fotos erst beim Einhängen, die Zählerfelder erst nach
  // dem Laden der Zählerarten. Bis dahin zählen sie hier — sonst ließe sich ohne sie speichern.
  const [geraetFotos, setGeraetFotos] = useState<Array<{ pfad: string; feld: string }>>([]);
  const fotosLaden = Object.values(laufendeUploads).some(Boolean) || geraetFotos.length > 0;
  // Fotos, deren Upload scheiterte und die auf eine Verbindung warten (FotoAufnahme, seit 30.11.2026)
  const [wartendeFotos, setWartendeFotos] = useState<Record<string, number>>({});
  const wartendMelden = (feld: string) => (anzahl: number) =>
    setWartendeFotos((vorher) => ((vorher[feld] ?? 0) === anzahl ? vorher : { ...vorher, [feld]: anzahl }));
  const fotosWarten = Object.values(wartendeFotos).reduce((a, b) => a + b, 0);
  // Verbindung laut Browser — nur für Hinweise, gesperrt wird damit nichts (navigator.onLine irrt sich gelegentlich)
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const an = () => setOnline(true);
    const aus = () => setOnline(false);
    window.addEventListener("online", an);
    window.addEventListener("offline", aus);
    return () => {
      window.removeEventListener("online", an);
      window.removeEventListener("offline", aus);
    };
  }, []);

  // Zeitpunkt des letzten Zwischenspeicherns, sichtbar im Formular
  const [zwischengespeichertAm, setZwischengespeichertAm] = useState<Date | null>(() =>
    geladenerEntwurf ? new Date(geladenerEntwurf.gespeichertAm) : null
  );

  // Alles, was ins PDF eingeht — Vergleichswert für die Wiederverwendung der Vorschau
  const pdfStand = useMemo(
    () =>
      JSON.stringify([
        uebergabeDatum ? format(uebergabeDatum, "yyyy-MM-dd") : null,
        schluesselHaustuer,
        schluesselWohnung,
        schluesselBriefkasten,
        schluesselKeller,
        zaehlerstaendePerContract,
        meterPhotosPerContract,
        protokollNotizen,
        notizenPhotos,
        vermieterSignature,
        mieterSignature,
        gedruckteNummern,
        !isEinzug && anschriftBegonnen(neueAnschrift) ? neueAnschrift : null,
      ]),
    [uebergabeDatum, schluesselHaustuer, schluesselWohnung, schluesselBriefkasten, schluesselKeller,
      zaehlerstaendePerContract, meterPhotosPerContract, protokollNotizen, notizenPhotos, vermieterSignature, mieterSignature, gedruckteNummern,
      isEinzug, neueAnschrift]
  );

  const eingaben = useMemo<UebergabeEingaben>(
    () => ({
      uebergabeDatum: uebergabeDatum ? format(uebergabeDatum, "yyyy-MM-dd") : null,
      schluessel: { haustuer: schluesselHaustuer, wohnung: schluesselWohnung, briefkasten: schluesselBriefkasten, keller: schluesselKeller },
      zaehlerstaende: zaehlerstaendePerContract,
      zaehlerfotos: meterPhotosPerContract,
      ...(Object.values(zaehlernummernPerContract).some((n) => Object.keys(n).length > 0) ? { zaehlernummern: zaehlernummernPerContract } : {}),
      ...(Object.values(zaehlerklaerung).some((n) => Object.keys(n).length > 0) ? { zaehlerklaerung } : {}),
      notizen: protokollNotizen,
      notizenFotos: notizenPhotos,
      unterschriftVermieter: vermieterSignature,
      unterschriftMieter: mieterSignature,
      versorgerAuswahl: [...versorgerSelected].sort(),
      mieterEmails,
      ...(!isEinzug && anschriftBegonnen(neueAnschrift) ? { neueAnschrift } : {}),
      schritt,
      ...(offenerRueckbau ? { offenerRueckbau } : {}),
    }),
    [uebergabeDatum, schluesselHaustuer, schluesselWohnung, schluesselBriefkasten, schluesselKeller, zaehlerstaendePerContract,
      meterPhotosPerContract, zaehlernummernPerContract, zaehlerklaerung, protokollNotizen, notizenPhotos, vermieterSignature, mieterSignature, versorgerSelected,
      mieterEmails, neueAnschrift, isEinzug, schritt, offenerRueckbau]
  );
  const ungespeicherteEingaben = !isSaved && (hatEingaben(eingaben) || fotosLaden);

  // Jede Änderung sofort als Entwurf sichern. Der erste Lauf nach dem Öffnen
  // gibt nur den geladenen Entwurf wieder und schreibt nicht — sonst stünde
  // dort der Zeitpunkt des Öffnens statt der letzten Eingabe.
  const geschriebenerStandRef = useRef<string | null>(null);
  useEffect(() => {
    if (isSaved) return;
    const stand = JSON.stringify(eingaben);
    if (stand === geschriebenerStandRef.current) return;
    const ersterLauf = geschriebenerStandRef.current === null;
    geschriebenerStandRef.current = stand;
    if (ersterLauf && geladenerEntwurf) return;
    if (!hatEingaben(eingaben)) {
      entwurfLoeschen(ablage, entwurfKey);
      setEntwurfGesichert(true);
      setZwischengespeichertAm(null);
      return;
    }
    const jetzt = new Date();
    const gesichert = entwurfSchreiben(ablage, entwurfKey, eingaben, jetzt);
    setEntwurfGesichert(gesichert);
    if (gesichert) setZwischengespeichertAm(jetzt);
    // Hält die Wiederaufnahme nach dem Neuladen frisch (WIEDERAUFNAHME_STUNDEN ab der letzten Eingabe)
    if (isOpen) offenMerken("erfassen");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eingaben, isSaved, ablage, entwurfKey, geladenerEntwurf]);

  // Welche Übergabe offen ist, steht auf dem Gerät (utils/uebergabeSitzung.ts, 30.11.2026): Wirft iOS
  // den Tab beim Wechsel zur Kamera aus dem Speicher, geht es nach dem Neuladen hier weiter statt bei
  // „Einzug oder Auszug wählen“. Nach dem Speichern zeigt der Merker auf den Versand.
  const offenMerken = (phase: "erfassen" | "versand", pdfPfad?: string) =>
    offeneUebergabeMerken(ablage, {
      art: isEinzug ? "einzug" : "auszug",
      vertragIds,
      vertraege: contracts,
      mieterName: mieterName ?? "",
      phase,
      ...(pdfPfad ? { pdfPfad } : {}),
    });
  useEffect(() => {
    if (!isOpen) return;
    if (gespeichertRef.current && savedPdfPath) offenMerken("versand", savedPdfPath);
    else if (!gespeichertRef.current) offenMerken("erfassen");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  /** Einziger Weg hinaus: Der Merker geht mit — wer schließt, will nach dem Neuladen nicht zurück */
  const schliessen = () => {
    offeneUebergabeVergessen(ablage);
    onClose();
  };

  // Eine Unterschrift gilt für die Angaben, die beim Unterschreiben dastanden. Bis
  // zum 23.10.2026 blieb sie stehen, wenn danach Stände, Schlüssel, Datum oder
  // Bemerkungen geändert wurden — das PDF trug sie dann unter Werten, die der
  // Mieter nie gesehen hat. Fotos zählen auch: ein entferntes fehlt im
  // unterschriebenen Protokoll, ein später aufgenommenes (etwa von einem Mangel)
  // stünde ungesehen darin. Ausgenommen sind Uploads, die beim Unterschreiben schon
  // liefen — sie gehören zu dem, was der Mieter gesehen hat.
  // Zählernummern zählen mit, aber nur die in der Übergabe geänderten: Die aus den
  // Stammdaten kommen erst nach dem Öffnen an und verwarfen sonst jede Unterschrift
  // in einem fortgesetzten Entwurf.
  const unterschriebenerInhalt = useMemo(
    () =>
      JSON.stringify([
        uebergabeDatum ? format(uebergabeDatum, "yyyy-MM-dd") : null,
        schluesselHaustuer, schluesselWohnung, schluesselBriefkasten, schluesselKeller,
        zaehlerstaendePerContract,
        protokollNotizen,
        zaehlernummernPerContract,
        // Die neue Anschrift steht im unterschriebenen Protokoll (17.12.2026) — so gedruckt, wie sie erscheint
        !isEinzug && anschriftBegonnen(neueAnschrift) ? anschriftZeilen(alsPostanschrift(neueAnschrift)) : null,
      ]),
    [uebergabeDatum, schluesselHaustuer, schluesselWohnung, schluesselBriefkasten, schluesselKeller, zaehlerstaendePerContract, protokollNotizen,
      zaehlernummernPerContract, isEinzug, neueAnschrift]
  );
  const alleFotos = useMemo(
    () => [...notizenPhotos, ...Object.values(meterPhotosPerContract).flatMap((je) => Object.values(je ?? {}).flat())],
    [notizenPhotos, meterPhotosPerContract]
  );
  // Je Fotofeld (Schlüssel wie bei uploadMelden) die Fotos — für Uploads, die beim Unterschreiben liefen
  const fotosJeFeld = useMemo(() => {
    const r: Record<string, string[]> = { notizen: notizenPhotos };
    for (const [vertragId, je] of Object.entries(meterPhotosPerContract)) {
      for (const [typ, liste] of Object.entries(je ?? {})) r[`${vertragId}-${typ}`] = liste ?? [];
    }
    return r;
  }, [notizenPhotos, meterPhotosPerContract]);
  const unterschriftStandRef = useRef<string | null>(null);
  const unterschriftFotosRef = useRef<string[]>([]);
  // Felder, deren Upload beim Unterschreiben noch lief — nur deren Fotos gehören noch dazu
  const nachzueglerRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!vermieterSignature && !mieterSignature) {
      unterschriftStandRef.current = null;
      return;
    }
    if (unterschriftStandRef.current === null) {
      // Erste Unterschrift, oder Entwurf mit Unterschrift geöffnet
      unterschriftStandRef.current = unterschriebenerInhalt;
      unterschriftFotosRef.current = alleFotos;
      nachzueglerRef.current = new Set(Object.keys(laufendeUploads).filter((feld) => laufendeUploads[feld]));
      setUnterschriftVerworfen(false);
      return;
    }
    for (const feld of [...nachzueglerRef.current]) {
      // Fotos aus Uploads, die schon liefen, nachträglich zum unterschriebenen Stand nehmen
      unterschriftFotosRef.current = [...new Set([...unterschriftFotosRef.current, ...(fotosJeFeld[feld] ?? [])])];
      if (!laufendeUploads[feld]) nachzueglerRef.current.delete(feld);
    }
    const fotoEntfernt = unterschriftFotosRef.current.some((pfad) => !alleFotos.includes(pfad));
    const fotoNeu = alleFotos.some((pfad) => !unterschriftFotosRef.current.includes(pfad));
    if ((unterschriftStandRef.current === unterschriebenerInhalt && !fotoEntfernt && !fotoNeu) || isSaved) return;
    unterschriftStandRef.current = null;
    setVermieterSignature(null);
    setMieterSignature(null);
    setUnterschriftRunde((r) => r + 1);
    setUnterschriftVerworfen(true);
    melden({
      art: "hinweis",
      titel: "Unterschriften entfernt",
      text: "Nach dem Unterschreiben wurden Angaben geändert. Bitte unter „Unterschriften“ neu unterschreiben lassen.",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unterschriebenerInhalt, alleFotos, fotosJeFeld, laufendeUploads, vermieterSignature, mieterSignature, isSaved]);
  // Was noch auf dem Gerät wartet und weder hochgeladen ist noch gerade von seinem Feld bearbeitet wird
  useEffect(() => {
    let aktiv = true;
    void wartendeEintraege(entwurfKey).then((liste) => {
      if (!aktiv || !liste) return;
      const offen = liste.filter((e) => !alleFotos.includes(e.pfad) && !laufendeUploads[e.feld]);
      setGeraetFotos((vorher) => (JSON.stringify(vorher) === JSON.stringify(offen) ? vorher : offen));
    });
    return () => {
      aktiv = false;
    };
  }, [entwurfKey, alleFotos, laufendeUploads]);

  // Rückbau aus einem früheren, abgebrochenen Speichern beim Öffnen nachholen
  useEffect(() => {
    const r = rueckbauRef.current;
    if (!r) return;
    let aktiv = true;
    rueckbauLaufRef.current = rueckbauAusfuehren(r)
      .then((ergebnis) => {
        if (!aktiv || rueckbauRef.current !== r) return;
        if (ergebnis === "gespeichert" && r.pdfPfad) {
          alsGespeichertUebernehmen(r.pdfPfad);
          melden({ art: "hinweis", titel: "Bereits gespeichert", text: "Diese Übergabe wurde beim letzten Mal doch gespeichert — nur die Bestätigung kam nicht an." });
          return;
        }
        rueckbauRef.current = null;
        setOffenerRueckbau(null);
        setAusgangUnklar(false);
      })
      .catch(() => {
        // Bleibt im Entwurf und wird beim Speichern oder nächsten Öffnen erneut versucht
      });
    return () => {
      aktiv = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Neu laden oder Tab schließen: nur warnen, wenn sonst wirklich etwas verloren
  // geht — während des Speicherns, während ein Foto hochlädt (seit 23.10.2026; seit
  // 30.11.2026 nur noch, wenn es nicht auf dem Gerät liegt und danach weiterlädt),
  // oder wenn der Entwurf nicht gesichert werden konnte.
  useEffect(() => {
    if (!isOpen || !(isSubmitting || versorgerSendet || (fotosLaden && !fotoAblageOk) || (ungespeicherteEingaben && !entwurfGesichert))) return;
    const warnen = (ereignis: BeforeUnloadEvent) => {
      ereignis.preventDefault();
      ereignis.returnValue = "";
    };
    window.addEventListener("beforeunload", warnen);
    return () => window.removeEventListener("beforeunload", warnen);
  }, [isOpen, isSubmitting, versorgerSendet, fotosLaden, fotoAblageOk, ungespeicherteEingaben, entwurfGesichert]);

  // Ladefehler bei Mieter-, Versorger- und Zählerdaten. Bis zum 19.10.2026
  // wurden sie verschluckt: Mailadressen, „E-Mail senden“ und die Versorger
  // fehlten dann einfach, als gäbe es sie nicht.
  const [ladeFehler, setLadeFehler] = useState({ mieter: false, versorger: false, zaehler: false });
  const [ladeVersuch, setLadeVersuch] = useState(0);
  /** Hat dieser Lauf schon Nummern oder einen Zählerwechsel gespeichert? Dann nach einem Fehler neu laden */
  const neuLadenNachFehlerRef = useRef(false);
  const ladeFehlerRef = useRef(false);
  ladeFehlerRef.current = ladeFehler.mieter || ladeFehler.versorger || ladeFehler.zaehler;
  const eingabenRef = useRef(eingaben);
  eingabenRef.current = eingaben;
  // App-Wechsel (Kamera, Galerie) und Netz (30.11.2026): Beim Verlassen den Entwurf sofort schreiben —
  // iOS friert den Tab danach ein oder verwirft ihn. Beim Zurückkehren oder wenn das Netz wiederkommt,
  // gescheitertes Laden von Mieter-, Versorger- und Zählerdaten von selbst wiederholen.
  useEffect(() => {
    if (!isOpen) return;
    const sichern = () => {
      if (gespeichertRef.current) return;
      const e = eingabenRef.current;
      if (!hatEingaben(e)) return;
      if (entwurfSchreiben(ablage, entwurfKey, e, new Date())) geschriebenerStandRef.current = JSON.stringify(e);
    };
    const neuLadenBeiFehler = () => {
      if (ladeFehlerRef.current) setLadeVersuch((v) => v + 1);
    };
    const sichtbarkeit = () => {
      if (document.visibilityState === "hidden") sichern();
      else neuLadenBeiFehler();
    };
    document.addEventListener("visibilitychange", sichtbarkeit);
    window.addEventListener("pagehide", sichern);
    window.addEventListener("online", neuLadenBeiFehler);
    return () => {
      document.removeEventListener("visibilitychange", sichtbarkeit);
      window.removeEventListener("pagehide", sichern);
      window.removeEventListener("online", neuLadenBeiFehler);
    };
  }, [isOpen, ablage, entwurfKey]);
  const fehlerSetzen = (art: keyof typeof ladeFehler, wert: boolean) =>
    setLadeFehler((f) => (f[art] === wert ? f : { ...f, [art]: wert }));

  // Fetch tenant data
  useEffect(() => {
    const fetchMieterData = async () => {
      if (vertragIds.length === 0) return;
      const { data: mieterLinks, error: linkFehler } = await supabase
        .from("mietvertrag_mieter")
        .select("mieter_id")
        .in("mietvertrag_id", vertragIds);
      if (linkFehler) throw linkFehler;
      if (mieterLinks && mieterLinks.length > 0) {
        const mieterIds = mieterLinks.map((l) => l.mieter_id);
        const { data: mieter, error: mieterFehler } = await supabase
          .from("mieter")
          .select("id, vorname, nachname, hauptmail")
          .in("id", mieterIds);
        if (mieterFehler) throw mieterFehler;
        // Die Stammadressen bleiben aus dem Entwurf heraus — sonst schriebe schon
        // das bloße Öffnen den Entwurf neu und verschöbe seinen Zeitstempel. Der
        // Maildialog nimmt sie selbst, wenn kein Vorschlag aus dem Entwurf da ist.
        if (mieter) setMieterData(mieter);
      }
    };
    fetchMieterData()
      .then(() => fehlerSetzen("mieter", false))
      .catch(() => fehlerSetzen("mieter", true));
  }, [vertragIds, ladeVersuch]);

  // Fetch Versorger-Daten
  useEffect(() => {
    const immobilieId = contracts[0]?.einheit?.immobilie_id || contracts[0]?.einheit?.immobilie?.id;
    if (!immobilieId) return;
    const fetchVersorger = async () => {
      const { data, error } = await supabase
        .from('immobilien')
        .select('versorger_strom_name, versorger_strom_email, versorger_gas_name, versorger_gas_email, versorger_wasser_name, versorger_wasser_email')
        .eq('id', immobilieId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return;
      const liste: typeof versorgerData = [];
      if (data.versorger_strom_name || data.versorger_strom_email)
        liste.push({ typ: 'strom', label: 'Strom', name: data.versorger_strom_name || '', email: data.versorger_strom_email || '' });
      if (data.versorger_gas_name || data.versorger_gas_email)
        liste.push({ typ: 'gas', label: 'Gas', name: data.versorger_gas_name || '', email: data.versorger_gas_email || '' });
      if (data.versorger_wasser_name || data.versorger_wasser_email)
        liste.push({ typ: 'wasser', label: 'Wasser', name: data.versorger_wasser_name || '', email: data.versorger_wasser_email || '' });
      setVersorgerData(liste);
    };
    fetchVersorger()
      .then(() => fehlerSetzen("versorger", false))
      .catch(() => fehlerSetzen("versorger", true));
  }, [contracts, ladeVersuch]);

  // Zählernummern, Einzugsstände und bisherige Ablesungen: zeigen vor Ort, welcher
  // Zähler gemeint ist, und machen Tippfehler sichtbar, bevor sie im Protokoll stehen
  useEffect(() => {
    const ladeZaehlerdaten = async () => {
      if (vertragIds.length === 0) return;
      const { data, error } = await supabase
        .from("mietvertrag")
        .select("id, strom_einzug, gas_einzug, kaltwasser_einzug, warmwasser_einzug")
        .in("id", vertragIds);
      if (error) throw error;
      const neu: Record<string, Einzugsstaende> = {};
      for (const v of data ?? []) neu[v.id] = { strom: v.strom_einzug, gas: v.gas_einzug, wasser: v.kaltwasser_einzug, warmwasser: v.warmwasser_einzug };
      const einheitIds = [...new Set(contracts.map((c) => c.einheit.id).filter(Boolean))];
      const jeEinheit = await Promise.all(einheitIds.map((einheitId) => ladeZaehler({ einheitId })));
      setEinzugsstaende(neu);
      setZaehlerListe(jeEinheit.flatMap((e) => e.zaehler));
      setAblesungen(jeEinheit.flatMap((e) => e.ablesungen));
    };
    ladeZaehlerdaten()
      .then(() => fehlerSetzen("zaehler", false))
      .catch(() => fehlerSetzen("zaehler", true))
      .finally(() => setZaehlerDatenFertig(true));
  }, [vertragIds, contracts, ladeVersuch]);

  // Cleanup blob URL
  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  const updateZaehlerstand = (contractId: string, field: string, value: string) => {
    setZaehlerstaendePerContract(prev => ({
      ...prev,
      [contractId]: { ...prev[contractId], [field]: sanitizeZaehlerstand(value) }
    }));
  };

  const updateMeterPhotos = (contractId: string, meterType: string, paths: string[]) => {
    setMeterPhotosPerContract(prev => ({
      ...prev,
      [contractId]: { ...prev[contractId], [meterType]: paths }
    }));
  };


  const updateZaehlernummer = (contractId: string, typ: MeterTyp, wert: string) => {
    const stamm = stammNummer(contractId, typ) ?? "";
    setZaehlernummernPerContract((prev) => {
      const je = { ...prev[contractId] };
      // Wieder genau die Nummer aus den Stammdaten: nichts mehr als Änderung merken. Sonst
      // schriebe ein alter Entwurf sie später über eine inzwischen geänderte Nummer.
      if (wert === stamm) delete je[typ];
      else je[typ] = wert;
      return { ...prev, [contractId]: je };
    });
  };
  const updateZaehlerklaerung = (contractId: string, typ: MeterTyp, klaerung: Nummernklaerung) =>
    setZaehlerklaerung((prev) => ({ ...prev, [contractId]: { ...prev[contractId], [typ]: klaerung } }));

  // Ein Doppelklick auf „Weiter“ traf bis zum 23.10.2026 mit dem zweiten Klick
  // „Protokoll speichern“ an derselben Stelle und speicherte, ohne dass jemand den
  // Prüfschritt sah. Darum ist Speichern kurz nach dem Betreten gesperrt.
  const [pruefenFrisch, setPruefenFrisch] = useState(false);
  const pruefenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (pruefenTimerRef.current) clearTimeout(pruefenTimerRef.current);
  }, []);
  // Nach einem Schrittwechsel kurz keine zweite Navigation: Ein Doppeltipp auf
  // „Weiter“ traf sonst das an derselben Stelle erscheinende „Zurück“
  const [navFrisch, setNavFrisch] = useState(false);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (navTimerRef.current) clearTimeout(navTimerRef.current);
  }, []);
  const geheZu = (ziel: UebergabeSchritt) => {
    if (ziel === "pruefen" && schritt !== "pruefen") {
      setPruefenFrisch(true);
      if (pruefenTimerRef.current) clearTimeout(pruefenTimerRef.current);
      pruefenTimerRef.current = setTimeout(() => setPruefenFrisch(false), 1000);
    }
    // Eine Meldung gehört zum Schritt, in dem sie kam — sonst nähme sie überall Platz weg
    setMeldung(null);
    setNavFrisch(true);
    if (navTimerRef.current) clearTimeout(navTimerRef.current);
    navTimerRef.current = setTimeout(() => setNavFrisch(false), 400);
    // Fokus an den Anfang des neuen Schritts — sonst lag er auf dem Dialog selbst,
    // und bis „Protokoll speichern“ waren es 20 Tabs
    requestAnimationFrame(() => inhaltRef.current?.focus({ preventScroll: true }));
    setBesucht((vorher) => (vorher.has(schritt) ? vorher : new Set(vorher).add(schritt)));
    // Der Hinweis auf den fortgesetzten Entwurf ist nach dem ersten Schritt gelesen
    setWiederhergestelltAm(null);
    setSchritt(ziel);
    inhaltRef.current?.scrollTo({ top: 0 });
  };
  const schrittIndex = UEBERGABE_SCHRITTE.indexOf(schritt);
  // Rückfragen öffnen ohne Auslöser — beim Schließen fiel der Fokus sonst auf <body>
  const fokusZurueck = (e: Event) => {
    e.preventDefault();
    inhaltRef.current?.focus({ preventScroll: true });
  };

  const resetForm = () => {
    entwurfLoeschen(ablage, entwurfKey);
    // Auch die Fotos, die noch auf dem Gerät auf den Upload warten
    void entwurfFotosVerwerfen(entwurfKey).then(() => setGeraetFotos([]));
    setWartendeFotos({});
    setWiederhergestelltAm(null);
    setUebergabeDatum(standardDatum());
    setSchluesselHaustuer("");
    setSchluesselWohnung("");
    setSchluesselBriefkasten("");
    setSchluesselKeller("");
    const initialZaehler: ZaehlerstaendePerContract = {};
    const initialPhotos: MeterPhotosPerContract = {};
    contracts.forEach(c => {
      initialZaehler[c.id] = { strom: "", gas: "", wasser: "", warmwasser: "" };
      initialPhotos[c.id] = {};
    });
    setZaehlerstaendePerContract(initialZaehler);
    setMeterPhotosPerContract(initialPhotos);
    setZaehlernummernPerContract({});
    setZaehlerklaerung({});
    setProtokollNotizen("");
    setNotizenPhotos([]);
    setVermieterSignature(null);
    setMieterSignature(null);
    // Sonst blieb der Entwurf mit nur der Versorger-Auswahl gleich wieder stehen
    setVersorgerSelected(new Set());
    setMieterEmails({});
    setNeueAnschrift(LEERE_ANSCHRIFT);
    nachsendeLaufRef.current = null;
    setPdfBlobUrl(null);
    setPdfBlob(null);
    setVorschauFehler(false);
    setSavedPdfPath(null);
    setSavedPdfBytes(null);
    setIsSaved(false);
    setFormResetKey((k) => k + 1);
    setUnterschriftVerworfen(false);
    setNichtEingebetteteFotos(0);
    setSchritt("allgemein");
    setBesucht(new Set());
    // Laufende Vorschau entwerten, damit sie die zurückgesetzten Daten nicht
    // nachträglich wieder einblendet
    previewLaufRef.current += 1;
    vorschauStandRef.current = null;
    autoVorschauRef.current = null;
    hochgeladenesPdfRef.current = null;
    rueckbauRef.current = null;
    setOffenerRueckbau(null);
    setAusgangUnklar(false);
    setIsGeneratingPreview(false);
  };

  /**
   * Lädt Storage-Fotos und bereitet sie für die PDF-Einbettung auf
   * (EXIF-Orientierung anwenden, herunterrechnen).
   *
   * Fehlgeschlagene Fotos werden gezählt und vom Aufrufer sichtbar gemacht —
   * ein Foto darf nicht unbemerkt aus dem Protokoll fallen, nur weil eine
   * Signed URL abgelaufen ist oder die Datei nicht dekodiert werden konnte.
   * Es wird in kleinen Gruppen geladen, damit das Dekodieren mehrerer
   * hochauflösender Handyfotos den Speicher mobiler WebViews nicht sprengt.
   */
  const loadPdfImages = async (
    paths: string[]
  ): Promise<{ images: PdfImage[]; fehlgeschlagen: number }> => {
    if (paths.length === 0) return { images: [], fehlgeschlagen: 0 };

    const images: PdfImage[] = [];
    let fehlgeschlagen = 0;
    const BATCH = 3;

    for (let i = 0; i < paths.length; i += BATCH) {
      const batch = await Promise.all(
        paths.slice(i, i + BATCH).map(async (path) => {
          try {
            // Mit Grenze: ohne sie hing das Speichern im Funkloch an einem einzelnen Foto (27.10.2026)
            return await mitZeitlimit((async () => {
              const { data } = await supabase.storage
                .from("dokumente")
                .createSignedUrl(path, 300);
              if (!data?.signedUrl) return null;
              const resp = await fetch(data.signedUrl);
              if (!resp.ok) return null;
              return await blobToPdfImage(await resp.blob());
            })(), UPLOAD_ZEITLIMIT_MS, "Foto laden");
          } catch {
            return null;
          }
        })
      );
      for (const img of batch) {
        if (img) images.push(img);
        else fehlgeschlagen++;
      }
    }

    return { images, fehlgeschlagen };
  };

  // fotoFehler: so viele Fotos fehlen im PDF. Zurückgegeben statt nur in den
  // State geschrieben, weil handleSubmit noch im selben Lauf darüber entscheidet.
  const buildPdfData = async (): Promise<{ daten: UebergabePdfData; fotoFehler: number } | null> => {
    if (!uebergabeDatum) return null;

    let fotoFehler = 0;

    const einheitenWithPhotos = await Promise.all(
      contracts.map(async (c) => {
        const photos = meterPhotosPerContract[c.id] ?? {};
        const zaehlerfotos: Partial<Record<MeterTyp, PdfImage[]>> = {};

        for (const typ of METER_TYPEN) {
          const { images, fehlgeschlagen } = await loadPdfImages(photos[typ] ?? []);
          fotoFehler += fehlgeschlagen;
          if (images.length > 0) zaehlerfotos[typ] = images;
        }

        return {
          name: c.einheit.immobilie.name,
          adresse: c.einheit.immobilie.adresse,
          etage: c.einheit.etage || "",
          mietsache: c.einheit.mietsache || "",
          qm: null,
          zaehlerstaende: zaehlerstaendePerContract[c.id] || { strom: "", gas: "", wasser: "", warmwasser: "" },
          // Die in der Übergabe eingetragene Nummer, sonst die aus den Stammdaten
          zaehlernummern: Object.fromEntries(METER_TYPEN.map((typ) => [typ, effektiveZaehlernummer(nummerEingabe(c.id, typ), stammNummer(c.id, typ))])),
          zaehlerfotos: Object.keys(zaehlerfotos).length > 0 ? zaehlerfotos : undefined,
          // Nur die abgefragten Zähler ins Protokoll — kein „Warmwasser –“ ohne Warmwasserzähler
          zaehlerTypen: zaehlerTypenJeVertrag[c.id],
        };
      })
    );

    const notizen = await loadPdfImages(notizenPhotos);
    fotoFehler += notizen.fehlgeschlagen;
    const notizenFotos = notizen.images;

    const daten: UebergabePdfData = {
      isEinzug,
      uebergabeDatum: format(uebergabeDatum, "dd.MM.yyyy", { locale: de }),
      mieterName: mieterName || "–",
      immobilieName: contracts[0]?.einheit?.immobilie?.name || "",
      immobilieAdresse: contracts[0]?.einheit?.immobilie?.adresse || "",
      mietsache: contracts.length === 1 ? contracts[0]?.einheit?.mietsache || "" : "",
      schluessel: {
        haustuer: schluesselHaustuer,
        wohnung: schluesselWohnung,
        briefkasten: schluesselBriefkasten,
        keller: schluesselKeller,
      },
      einheiten: einheitenWithPhotos,
      neueAnschrift: !isEinzug && anschriftBegonnen(neueAnschrift) ? anschriftZeilen(alsPostanschrift(neueAnschrift)) : undefined,
      protokollNotizen,
      notizenFotos,
      vermieterSignature,
      mieterSignature,
    };
    return { daten, fotoFehler };
  };

  const handleGeneratePreview = async () => {
    if (fotosLaden) return;
    if (!uebergabeDatum) {
      melden({ art: "fehler", titel: "Kein Datum", text: "Bitte wählen Sie ein Übergabedatum aus." });
      return;
    }

    // Vor dem Laden setzen: das Aufbereiten der Fotos dauert, und solange darf
    // das Formular nicht verworfen oder ein zweiter Lauf gestartet werden.
    setIsGeneratingPreview(true);
    setVorschauFehler(false);
    const laufNummer = previewLaufRef.current + 1;
    previewLaufRef.current = laufNummer;
    const stand = pdfStand;

    try {
      const ergebnis = await buildPdfData();
      if (!ergebnis) return;

      const blob = await generateUebergabePdf(ergebnis.daten);

      // Ein zwischenzeitlich gestarteter Lauf oder ein Reset macht dieses
      // Ergebnis ungültig — sonst zeigt die Vorschau verworfene Daten.
      if (previewLaufRef.current !== laufNummer) return;

      setNichtEingebetteteFotos(ergebnis.fotoFehler);
      vorschauStandRef.current = stand;
      setPdfBlob(blob);
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
      setPdfBlobUrl(URL.createObjectURL(blob));
    } catch (error) {
      if (previewLaufRef.current === laufNummer && !unterschriftVerwerfen(error)) setVorschauFehler(true);
    } finally {
      if (previewLaufRef.current === laufNummer) setIsGeneratingPreview(false);
    }
  };

  /** Eine nicht einbettbare Unterschrift entfernen und neu anfordern; true, wenn es das war */
  const unterschriftVerwerfen = (error: unknown): boolean => {
    if (!(error instanceof UnterschriftFehler)) return false;
    if (error.wer === "Mieter") setMieterSignature(null);
    else setVermieterSignature(null);
    setUnterschriftRunde((r) => r + 1);
    melden({ art: "fehler", titel: "Unterschrift unbrauchbar", text: `${error.message} Bitte unter „Unterschriften“ neu unterschreiben.` });
    return true;
  };

  const handleDownloadPdf = async () => {
    const datumStr = uebergabeDatum ? format(uebergabeDatum, "dd-MM-yyyy") : "datum";
    const fileName = `Uebergabeprotokoll_${isEinzug ? "Einzug" : "Auszug"}_${mieterName?.replace(/\s+/g, "_") || "Mieter"}_${datumStr}.pdf`;
    let href = pdfBlobUrl;
    // „Bereits gespeichert“ nach dem Wiederöffnen: In dieser Sitzung gibt es kein lokales PDF, der Knopf
    // tat bis zum 27.10.2026 nichts. Dann das gespeicherte Protokoll über einen kurzen Link laden.
    if (!href && savedPdfPath) {
      const { data, error } = await supabase.storage.from("dokumente").createSignedUrl(savedPdfPath, 300, { download: fileName });
      if (error || !data?.signedUrl) {
        melden({ art: "fehler", titel: "Download nicht möglich", text: "Das gespeicherte Protokoll konnte nicht geladen werden. Es liegt unter Dokumente des Vertrags." });
        return;
      }
      href = data.signedUrl;
    }
    if (!href) return;
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  /**
   * ohneFehlendeFotos: Der Nutzer hat bestätigt, dass ohne die Fotos gespeichert
   * werden soll, die sich nicht ins PDF übernehmen ließen. Ohne diese Bestätigung
   * hält das Speichern vorher an — das archivierte Protokoll lässt sich danach
   * nicht mehr neu erstellen, und bis zum 19.10.2026 meldete es trotzdem
   * „erfolgreich gespeichert“.
   */
  // Jede Anfrage beim Speichern mit Grenze. Bis zum 27.10.2026 hatten nur Anmeldung und PDF-Upload
  // eine; riss die Verbindung still ab, drehte „Wird gespeichert …“ ohne Ende, und der Dialog ließ
  // sich nicht schließen. Ein Zeitlimit zählt als Netzfehler — dann greift „Ausgang unklar“.
  const db = <T,>(arbeit: PromiseLike<T>, was: string): Promise<T> => mitZeitlimit(arbeit, DB_ZEITLIMIT_MS, was);

  /** Fotos im Protokoll (Zähler und Zustand) — für die Meldung, wenn das PDF zu groß wird */
  const fotosImProtokoll = () =>
    contracts.reduce((summe, c) => summe + METER_TYPEN.reduce((s, typ) => s + (meterPhotosPerContract[c.id]?.[typ]?.length ?? 0), 0), 0) +
    notizenPhotos.length;

  const handleSubmit = async (ohneFehlendeFotos = false) => {
    if (!uebergabeDatum) {
      melden({ art: "fehler", titel: "Kein Datum", text: "Bitte wählen Sie ein Übergabedatum aus." });
      return;
    }
    // Während einer laufenden Vorschau nicht: Deren Ergebnis käme sonst nach dem
    // Speichern an und ersetzte das archivierte PDF in Download und Mail.
    if (speichertRef.current || ausgangUnklar || fotosLaden || isGeneratingPreview || speichernGesperrt) return;
    speichertRef.current = true;
    setIsSubmitting(true);
    // Der Stand beim Klick; das Formular ist während des Speicherns gesperrt
    const stand = pdfStand;
    // Größe des PDFs dieses Laufs — für die Meldung bei 413 und den Hinweis vor dem Mailversand
    let pdfBytes: number | null = null;
    try {
      // Noch vor dem ersten Schreibzugriff: Ein Zeitlimit ist hier ein klarer Fehler, kein offener
      // Ausgang (die Meldung enthält bewusst kein „Zeitlimit“, das istNetzfehler als offen wertet)
      // Zuletzt noch einmal auf dem Gerät nachsehen: Ein Foto, das dort wartet, fehlte sonst still im Protokoll
      const aufGeraet = await wartendeEintraege(entwurfKey);
      if (aufGeraet === null && fotoAblageOk) {
        // Der Speicher ging vorhin und ist jetzt nicht lesbar: lieber nicht speichern als Fotos verlieren
        melden({ art: "fehler", titel: "Fotos nicht prüfbar", text: "Der Fotospeicher dieses Geräts ist gerade nicht lesbar. Bitte die Seite neu laden — die Übergabe öffnet sich wieder — und erneut speichern." });
        return;
      }
      const nochAufGeraet = (aufGeraet ?? []).filter((e) => !alleFotos.includes(e.pfad));
      setGeraetFotos((vorher) => (vorher.length === 0 && nochAufGeraet.length === 0 ? vorher : nochAufGeraet));
      if (nochAufGeraet.length > 0) {
        melden({
          art: "fehler",
          titel: "Fotos noch nicht hochgeladen",
          // Hierher kommt nur, was kein Feld übernommen hat — die übrigen sperren das Speichern schon vorher
          text: `${nochAufGeraet.length === 1 ? "1 Foto liegt" : `${nochAufGeraet.length} Fotos liegen`} noch auf diesem Gerät. In der Vorschau lässt ${nochAufGeraet.length === 1 ? "es" : "sie"} sich per „Neu laden und hochladen“ übernehmen oder verwerfen — danach bitte erneut speichern.`,
        });
        return;
      }
      const { data: { user } } = await mitZeitlimit(supabase.auth.getUser(), 30_000, "Anmeldung prüfen").catch(() => {
        throw new Error("Die Anmeldung ließ sich nicht prüfen, der Server hat nicht geantwortet. Es wurde nichts gespeichert — bitte die Verbindung prüfen und erneut speichern.");
      });

      // 1. Zuerst das PDF: Fotos laden und aufbereiten ist der aufwendigste und
      // anfälligste Schritt. Scheitert er, ist noch nichts geschrieben.
      // Die Vorschau wird nur übernommen, wenn seitdem nichts geändert wurde —
      // sonst passte das archivierte und versendete Protokoll nicht zu den
      // gespeicherten Daten — und wenn ihr kein Foto fehlte: Dann gibt ein
      // neuer Lauf dem Foto noch eine Chance. Fehlt es danach weiter, wird erst
      // nach Rückfrage gespeichert.
      // Nach „Ohne diese Fotos speichern“ wird genau das PDF übernommen, für das
      // die Rückfrage kam — kein zweites Laden aller Fotos über das Handynetz.
      let aktuellesPdf: Blob;
      let fehlendeFotos = 0;
      if (pdfBlob && vorschauStandRef.current === stand && (nichtEingebetteteFotos === 0 || ohneFehlendeFotos)) {
        aktuellesPdf = pdfBlob;
        fehlendeFotos = nichtEingebetteteFotos;
      } else {
        const ergebnis = await buildPdfData();
        if (!ergebnis) throw new Error("Übergabedatum fehlt");
        aktuellesPdf = await generateUebergabePdf(ergebnis.daten);
        fehlendeFotos = ergebnis.fotoFehler;
        setNichtEingebetteteFotos(fehlendeFotos);
        vorschauStandRef.current = stand;
        setPdfBlob(aktuellesPdf);
        if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
        setPdfBlobUrl(URL.createObjectURL(aktuellesPdf));
      }
      if (fehlendeFotos > 0 && !ohneFehlendeFotos) {
        // Noch ist nichts geschrieben
        setFotoFrage(fehlendeFotos);
        return;
      }
      pdfBytes = aktuellesPdf.size;
      // Abnahmeprüfung 30.11.2026: Ein PDF über der Upload-Grenze des Speichers scheiterte erst beim Upload, nach den
      // Zählerständen am Vertrag, mit „bitte erneut speichern“ — was nie half. Jetzt vor dem ersten Schreibzugriff,
      // mit Ursache und Abhilfe.
      if (protokollZuGross(aktuellesPdf.size)) {
        melden({ art: "fehler", titel: "Protokoll zu groß", text: protokollZuGrossText(aktuellesPdf.size, fotosImProtokoll()) });
        return;
      }

      // Ab hier ist jeder Schritt wiederholbar: Ein zweiter Klick nach einem
      // Abbruch ergänzt, was fehlt, statt Historie und Dokumente zu verdoppeln.
      // supabase-js wirft bei Query-Fehlern nicht — ohne die Prüfungen würde
      // ein fehlgeschlagenes Update (RLS, Netzwerk) mit "Protokoll gespeichert"
      // quittiert und der eben erfasste Zählerstand wäre still verloren.
      const vertragIdListe = contracts.map((c) => c.id);

      // Reste eines abgebrochenen Laufs zuerst zurücknehmen — gleiche Eingaben
      // schreiben danach dasselbe noch einmal, geänderte hinterlassen nichts Altes
      await rueckbauLaufRef.current;
      // Der Rückbau beim Öffnen hat inzwischen ein schon gespeichertes Protokoll gefunden
      if (gespeichertRef.current) return;
      if (rueckbauRef.current) {
        // Das schon abgelegte PDF bleibt, wenn es genau dieses ist — kein zweiter Upload
        const wiederverwendbar = hochgeladenesPdfRef.current?.pdf === aktuellesPdf ? hochgeladenesPdfRef.current.pfad : null;
        const offen = rueckbauRef.current;
        if ((await rueckbauAusfuehren(offen, wiederverwendbar)) === "gespeichert" && offen.pdfPfad) {
          // Der frühere Lauf kam doch an — kein zweites Protokoll
          alsGespeichertUebernehmen(offen.pdfPfad);
          melden({ art: "hinweis", titel: "Bereits gespeichert", text: "Diese Übergabe war schon gespeichert — nur die Bestätigung kam beim letzten Mal nicht an." });
          return;
        }
        rueckbauRef.current = null;
        setOffenerRueckbau(null);
        setAusgangUnklar(false);
      }
      const rueckbau: Rueckbau = { historieIds: [], zeilen: [] };
      rueckbauRef.current = rueckbau;

      // 2. Zählernummern und Zählerwechsel — vor den Ablesungen, die zu diesen Zählern gehören. Jeder Schritt ist für sich
      // richtig und bleibt auch stehen, wenn danach etwas scheitert; ein zweiter Versuch ändert daran nichts mehr.
      const zaehlerJeFeld: Record<string, Partial<Record<MeterTyp, string>>> = {};
      neuLadenNachFehlerRef.current = false;
      for (const contract of contracts) {
        zaehlerJeFeld[contract.id] = {};
        for (const typ of METER_TYPEN) {
          const lage = nummernlagen[contract.id]?.[typ];
          const platz = zaehlerplaetze[contract.id]?.[typ];
          if (!lage || !platz) continue;
          if (lage.zaehler) zaehlerJeFeld[contract.id][typ] = lage.zaehler.id;
          const schrittNummer = nummernschritt(lage, platz, nummerEingabe(contract.id, typ), zaehlerklaerung[contract.id]?.[typ]);
          if (!schrittNummer) continue;
          neuLadenNachFehlerRef.current = true;
          if (schrittNummer.art === "anlegen") {
            const { error } = await db(
              supabase.from("einheiten").update({ [`${ZAEHLER_DB_TYP[typ]}_zaehler`]: schrittNummer.nummer } as TablesUpdate<"einheiten">).eq("id", contract.einheit.id),
              "Zählernummer hinterlegen"
            );
            if (error) throw error;
          } else if (schrittNummer.art === "korrigieren") {
            const ergebnis = await db(zaehlernummerKorrigieren(schrittNummer.zaehlerId, schrittNummer.nummer), "Zählernummer berichtigen");
            if ("konflikt" in ergebnis) {
              throw Object.assign(new Error(`${METER_LABELS[typ]}: Nr. ${ergebnis.nummer} gibt es an dieser Einheit schon. Bitte die Zählerdaten neu laden.`), { code: "P0001" });
            }
          } else {
            const ergebnis = await db(zaehlerWechseln({ ...schrittNummer, neueNummer: schrittNummer.nummer }), "Zählerwechsel speichern");
            if ("konflikt" in ergebnis) {
              throw Object.assign(new Error(`${METER_LABELS[typ]}: Zum bisherigen Zähler gibt es Ablesungen nach dem Wechseltag. Bitte den Wechsel in der Zählerhistorie eintragen.`), { code: "P0001" });
            }
            zaehlerJeFeld[contract.id][typ] = ergebnis.zaehler_id;
          }
        }
      }

      // 3. PDF ablegen — vor der Historie, damit jede Ablesung auf ihr Protokoll
      // verweisen kann. Der Pfad trägt Datum und Uhrzeit statt des Mieternamens:
      // Supabase Storage lehnt Umlaute im Pfad ab (InvalidKey) — daran scheiterte
      // jedes Protokoll für Mieter mit Umlaut im Namen.
      let filePath: string;
      const vorherigesPdf = hochgeladenesPdfRef.current;
      if (vorherigesPdf?.pdf === aktuellesPdf && vorherigesPdf.bestaetigt) {
        filePath = vorherigesPdf.pfad;
      } else {
        if (vorherigesPdf && vorherigesPdf.pdf !== aktuellesPdf) {
          // Ein PDF aus einem abgebrochenen Lauf ist jetzt überholt (andere Eingaben
          // oder neu geladene Fotos). Nichts verweist mehr darauf — der Dokument-
          // eintrag kommt erst ganz am Schluss, die Historie ist zurückgenommen.
          if (!(await protokollEingetragen(vorherigesPdf.pfad))) {
            const { error: entfernFehler } = await db(supabase.storage.from("dokumente").remove([vorherigesPdf.pfad]), "Altes Protokoll entfernen");
            if (entfernFehler) console.warn("Überholtes Protokoll-PDF blieb im Speicher liegen:", entfernFehler.message);
          }
        }
        // Dieselbe Datei nach einem Zeitlimit: derselbe Pfad, überschreiben. Bis zum 27.10.2026
        // bekam der Neuversuch einen neuen Pfad, und kam der erste Upload doch noch an, lag er
        // unsichtbar und ohne Verweis im Speicher.
        filePath = vorherigesPdf?.pdf === aktuellesPdf ? vorherigesPdf.pfad : uebergabePdfPfad(contracts[0].id, isEinzug, new Date());
        hochgeladenesPdfRef.current = { pdf: aktuellesPdf, pfad: filePath, bestaetigt: false };
        // Schon vor dem Upload im Rückbau: Kommt er nach einem Zeitlimit doch noch an, räumt der
        // Entwurf ihn beim nächsten Öffnen oder Verwerfen ab, auch in einer neuen Sitzung
        rueckbau.pdfPfad = filePath;
        rueckbauMerken(rueckbau);
        // Mit Grenze wie die Fotos, bemessen nach Dateigröße: ohne sie hing das Speichern im Funkloch für immer
        const { error: pdfUploadError } = await mitZeitlimit(
          supabase.storage.from("dokumente").upload(filePath, aktuellesPdf, { contentType: "application/pdf", upsert: true }),
          uploadZeitlimitFuer(aktuellesPdf.size),
          "Protokoll-PDF hochladen"
        );
        if (pdfUploadError) throw pdfUploadError;
        hochgeladenesPdfRef.current = { pdf: aktuellesPdf, pfad: filePath, bestaetigt: true };
      }
      rueckbau.pdfPfad = filePath;
      rueckbauMerken(rueckbau);

      // 4. Ablesehistorie — je Einheit, Zähler, Tag und Übergabeart ein Eintrag,
      // mit Vertrag, Protokoll, Zählernummer und Foto (seit 22.10.2026)
      const historieDatum = format(uebergabeDatum, "yyyy-MM-dd");
      const historieQuelle = isEinzug ? "Übergabe (Einzug)" : "Übergabe (Auszug)";
      const herkunftFuer = (contract: ContractInfo): HistorieHerkunft => ({
        mietvertragId: contract.id,
        protokollPfad: filePath,
        je: Object.fromEntries(
          METER_TYPEN.map((typ) => {
            const fotos = meterPhotosPerContract[contract.id]?.[typ] ?? [];
            const nummer = effektiveZaehlernummer(nummerEingabe(contract.id, typ), stammNummer(contract.id, typ));
            return [typ, { zaehlerId: zaehlerJeFeld[contract.id]?.[typ] ?? null, nummer, foto: fotos[fotos.length - 1] ?? null, erfassung: "hand" as const }] as const;
          })
        ),
      });
      const historie = contracts.flatMap((contract) =>
        historieEintraege(
          contract.einheit.id,
          contract.einheit.immobilie_id ?? contract.einheit.immobilie?.id ?? null,
          zaehlerstaendePerContract[contract.id] ?? LEERE_ZAEHLER,
          historieDatum,
          historieQuelle,
          user?.id ?? null,
          herkunftFuer(contract)
        )
      );
      // Ein- und Auszugsstand am Vertrag schreibt die Datenbank mit der Ablesung (Trigger, seit 23.12.2026). Hier nur
      // merken, was dort stand: Nimmt der Rückbau die Ablesung zurück, soll auch der alte Wert wiederkommen.
      for (const contract of contracts) {
        const staende = vertragsStaende(zaehlerstaendePerContract[contract.id] ?? LEERE_ZAEHLER, isEinzug);
        const spalten = Object.keys(staende);
        if (spalten.length === 0) continue;
        const { data: vorherRoh, error: leseFehler } = await db(supabase
          .from("mietvertrag")
          .select(spalten.join(","))
          .eq("id", contract.id)
          .maybeSingle(), "Vertragsstände lesen");
        if (leseFehler) throw leseFehler;
        rueckbau.zeilen.push({ tabelle: "mietvertrag", id: contract.id, neu: staende, vorher: (vorherRoh ?? {}) as unknown as Record<string, unknown> });
        rueckbauMerken(rueckbau);
      }
      if (historie.length > 0) {
        // Mit den bisherigen Werten: Eine übernommene Zeile wird im Rückbau wiederhergestellt
        const HISTORIE_SPALTEN = ["stand", "mietvertrag_id", "zaehler_id", "protokoll_pfad", "foto_pfad", "erfassung", "erkannter_stand"] as const;
        // Zeitlimit je Seite (db), nicht über alle Seiten zusammen
        const vorhandeneAblesungen = await alleSeiten<VorhandeneAblesung>((von, bis, mitZaehlung) =>
          db(supabase
            .from("zaehlerstand_historie")
            .select("id, einheit_id, zaehler_typ, stand, mietvertrag_id, zaehler_id, protokoll_pfad, foto_pfad, erfassung, erkannter_stand", {
              count: mitZaehlung ? "exact" : undefined,
            })
            .in("einheit_id", [...new Set(historie.map((e) => e.einheit_id))])
            .eq("datum", historieDatum)
            .eq("quelle", historieQuelle)
            .order("id")
            .range(von, bis) as unknown as PromiseLike<{ data: VorhandeneAblesung[] | null; error: { message: string } | null; count: number | null }>, "Ablesungen lesen")
        );
        const { einfuegen, aktualisieren } = historieAufteilen(historie, vorhandeneAblesungen);
        for (const eintrag of aktualisieren) {
          for (const alt of vorhandeneAblesungen.filter((v) => v.einheit_id === eintrag.einheit_id && v.zaehler_typ === eintrag.zaehler_typ)) {
            rueckbau.zeilen.push({
              tabelle: "zaehlerstand_historie",
              id: alt.id,
              neu: { protokoll_pfad: filePath },
              vorher: Object.fromEntries(HISTORIE_SPALTEN.map((spalte) => [spalte, alt[spalte] ?? null])),
            });
          }
          rueckbauMerken(rueckbau);
          const { error: aktualisierFehler } = await db(supabase
            .from("zaehlerstand_historie")
            .update({
              stand: eintrag.stand,
              mietvertrag_id: eintrag.mietvertrag_id,
              ...(eintrag.zaehler_id ? { zaehler_id: eintrag.zaehler_id } : { zaehler_nummer: eintrag.zaehler_nummer }),
              protokoll_pfad: eintrag.protokoll_pfad,
              foto_pfad: eintrag.foto_pfad,
              erfassung: eintrag.erfassung,
              erkannter_stand: eintrag.erkannter_stand,
            } as TablesUpdate<"zaehlerstand_historie">)
            .eq("einheit_id", eintrag.einheit_id)
            .eq("zaehler_typ", eintrag.zaehler_typ)
            .eq("datum", eintrag.datum)
            .eq("quelle", eintrag.quelle), "Ablesung aktualisieren");
          if (aktualisierFehler) throw aktualisierFehler;
        }
        if (einfuegen.length > 0) {
          const { data: eingefuegt, error: historieError, status: historieStatus } = await db(supabase
            .from("zaehlerstand_historie")
            .insert(einfuegen as TablesInsert<"zaehlerstand_historie">[])
            .select("id"), "Ablesungen speichern");
          if (historieError) throw Object.assign(historieError, { status: historieStatus });
          // Kam die Antwort nicht an, findet der Rückbau die Zeilen über den Protokollpfad
          rueckbau.historieIds.push(...(eingefuegt ?? []).map((z) => z.id));
          rueckbauMerken(rueckbau);
        }
      }

      // Aktueller Stand und Nummer an der Einheit folgen in der Datenbank (Trigger zu zaehlerstand_historie und zaehler)

      // 5. Fotos und PDF als Dokumente — in einem Insert, ohne schon Eingetragenes
      const uebergabeTypLabel = isEinzug ? "Einzug" : "Auszug";
      const datumLabel = format(uebergabeDatum!, "dd.MM.yyyy", { locale: de });
      const dokumenteInserts = contracts.flatMap((contract) => {
        const photos = meterPhotosPerContract[contract.id] ?? {};
        return METER_TYPEN.flatMap((typ) => {
          const paths = photos[typ] ?? [];
          return paths.map((pfad) => ({
            pfad,
            titel: `Zähler ${METER_LABELS[typ]} (${uebergabeTypLabel}) – ${datumLabel}`,
            kategorie: "Übergabeprotokoll" as const,
            dateityp: null,
            groesse_bytes: null,
            mietvertrag_id: contract.id,
            immobilie_id: null,
            erstellt_von: user?.id ?? null,
            hochgeladen_am: new Date().toISOString(),
            geloescht: false,
          }));
        });
      });

      // Zustandsfotos aus dem Notizen-Bereich ebenfalls registrieren — sie lagen
      // bisher nur im Storage und waren dadurch in der App unauffindbar.
      dokumenteInserts.push(
        ...notizenPhotos.flatMap((pfad) =>
          contracts.map((contract) => ({
            pfad,
            titel: `Zustandsfoto (${uebergabeTypLabel}) – ${datumLabel}`,
            kategorie: "Übergabeprotokoll" as const,
            dateityp: null,
            groesse_bytes: null,
            mietvertrag_id: contract.id,
            immobilie_id: null,
            erstellt_von: user?.id ?? null,
            hochgeladen_am: new Date().toISOString(),
            geloescht: false,
          }))
        )
      );

      const pdfDokInserts = contracts.map((contract) => ({
        pfad: filePath,
        titel: `Übergabeprotokoll (${uebergabeTypLabel}) – ${datumLabel}`,
        kategorie: "Übergabeprotokoll" as const,
        dateityp: "application/pdf",
        groesse_bytes: aktuellesPdf.size,
        mietvertrag_id: contract.id,
        immobilie_id: null,
        erstellt_von: user?.id ?? null,
        hochgeladen_am: new Date().toISOString(),
        geloescht: false,
      }));

      const vorhandeneDokumente = await alleSeiten<{ pfad: string; mietvertrag_id: string | null }>((von, bis, mitZaehlung) =>
        db(supabase
          .from("dokumente")
          .select("pfad, mietvertrag_id", { count: mitZaehlung ? "exact" : undefined })
          .in("mietvertrag_id", vertragIdListe)
          .eq("kategorie", "Übergabeprotokoll")
          .order("id")
          .range(von, bis), "Dokumente lesen")
      );
      const neueDokumente = fehlendeDokumente([...dokumenteInserts, ...pdfDokInserts], vorhandeneDokumente);
      if (neueDokumente.length > 0) {
        const { error: dokError, status: dokStatus } = await db(supabase.from("dokumente").insert(neueDokumente), "Dokumente eintragen");
        // Mit Status: Ein 504 vom Gateway heißt „vielleicht doch angekommen“ (istNetzfehler)
        if (dokError) throw Object.assign(dokError, { status: dokStatus });
      }

      alsGespeichertUebernehmen(filePath, aktuellesPdf.size, false);
      const anschriftHinweis = await nachsendeLaufRef.current;
      const nachSpeichern = [
        anschriftHinweis,
        fehlendeFotos > 0 &&
          `${fehlendeFotos === 1 ? "1 Foto fehlt" : `${fehlendeFotos} Fotos fehlen`} im Protokoll-PDF. Die Fotos selbst sind beim Vertrag unter Dokumente eingetragen.`,
      ].filter(Boolean);
      if (nachSpeichern.length > 0) {
        melden({
          art: "hinweis",
          titel: fehlendeFotos > 0 ? "Gespeichert – Fotos fehlen" : "Gespeichert",
          text: nachSpeichern.join(" "),
        });
      }
    } catch (error) {
      console.error("Übergabe konnte nicht gespeichert werden:", error instanceof Error ? error.message : error);
      if (unterschriftVerwerfen(error)) return;
      // Netz weg: Ob der letzte Schreibzugriff ankam, ist offen. Dann nicht sofort
      // zurücknehmen — der Dokumenteintrag kann noch eintreffen —, sondern das
      // Formular sperren, bis „Erneut prüfen“ es klärt (24.10.2026).
      if (rueckbauRef.current && istNetzfehler(error)) {
        rueckbauMerken(rueckbauRef.current);
        setAusgangUnklar(true);
        setMeldung(null);
        return;
      }
      // Was dieser Lauf schon geschrieben hat, gleich zurücknehmen. Bis zum
      // 23.10.2026 blieb es stehen, wenn danach geschlossen oder verworfen wurde:
      // Stände, Historie mit Protokoll-Link und aktueller Zählerstand ohne Dokument.
      let zurueckgenommen = !rueckbauRef.current;
      if (rueckbauRef.current) {
        try {
          // Das PDF bleibt für den zweiten Versuch liegen (bis 10 MB nicht erneut
          // hochladen). Wird nicht mehr gespeichert, räumt es der Entwurf beim
          // Verwerfen oder nächsten Öffnen ab.
          const behalten = hochgeladenesPdfRef.current?.pfad ?? null;
          const lauf = rueckbauRef.current;
          if ((await rueckbauAusfuehren(lauf, behalten)) === "gespeichert" && lauf.pdfPfad) {
            // Der Dokumenteintrag kam an, nur die Antwort ging verloren
            alsGespeichertUebernehmen(lauf.pdfPfad, pdfBytes);
            return;
          }
          rueckbauRef.current = behalten ? { historieIds: [], zeilen: [], pdfPfad: behalten } : null;
          zurueckgenommen = true;
        } catch {
          zurueckgenommen = false;
        }
      }
      setOffenerRueckbau(rueckbauRef.current);
      if (!zurueckgenommen) setAusgangUnklar(true);
      // Die eigene Meldung der Anmeldeprüfung erreichte bis zum 27.10.2026 nur die Konsole
      const anmeldeMeldung = error instanceof Error && error.message.startsWith("Die Anmeldung ließ sich nicht prüfen") ? error.message : null;
      // HTTP 413 vom Speicher (Abnahmeprüfung 30.11.2026): Ein zweiter Versuch mit demselben PDF scheitert genauso
      if (istZuGrossFehler(error)) {
        melden({
          art: "fehler",
          titel: "Protokoll zu groß",
          text: zurueckgenommen
            ? protokollZuGrossText(pdfBytes, fotosImProtokoll())
            : `Der Speicher hat das Protokoll-PDF als zu groß abgewiesen, und ein Teil stand schon in der Datenbank. Bitte bei Verbindung auf „Erneut prüfen“ tippen; danach doppelte oder unscharfe Fotos entfernen und erneut speichern.`,
        });
        return;
      }
      // Zählerdaten neu laden: Eine schon gespeicherte Nummer oder ein Wechsel gilt jetzt, und was jemand anderes
      // inzwischen geändert hat, soll beim zweiten Versuch sichtbar sein
      if (neuLadenNachFehlerRef.current || (error as { code?: string } | null)?.code === "P0001") setLadeVersuch((v) => v + 1);
      const zaehlerMeldung = (error as { code?: string } | null)?.code === "P0001" ? zaehlerFehlerText(error, "") : null;
      melden({
        art: "fehler",
        titel: "Nicht gespeichert",
        text: anmeldeMeldung ?? (zurueckgenommen && zaehlerMeldung ? zaehlerMeldung : null) ?? (zurueckgenommen
          ? "Die Übergabe konnte nicht gespeichert werden. Die Eingaben bleiben erhalten — bitte erneut auf „Protokoll speichern“ tippen."
          : "Die Übergabe konnte nicht gespeichert werden, und ein Teil stand schon in der Datenbank. Bitte bei Verbindung auf „Erneut prüfen“ tippen; bis dahin ist das Formular gesperrt."),
      });
    } finally {
      speichertRef.current = false;
      setIsSubmitting(false);
    }
  };

  /**
   * Nimmt die Schreibzugriffe eines abgebrochenen Laufs zurück, wo noch der eigene
   * Wert steht. `pdfBehalten`: dieses PDF bleibt liegen, weil es gleich wieder gebraucht wird.
   */
  const rueckbauAusfuehren = async (r: Rueckbau, pdfBehalten: string | null = null): Promise<"zurueckgenommen" | "gespeichert"> => {
    // Kam der Dokumenteintrag doch an (nur die Antwort ging verloren), ist das
    // Protokoll gespeichert — dann bleibt alles stehen
    if (r.pdfPfad && (await protokollEingetragen(r.pdfPfad))) return "gespeichert";
    // Schmale Sicht auf den Query-Builder: Die Filter auf frei benannte Spalten
    // sprengen sonst die Typableitung von supabase-js
    type Filterbar = PromiseLike<{ error: unknown }> & { eq: (spalte: string, wert: unknown) => Filterbar };
    const zuruecksetzen = async (z: Rueckbau["zeilen"][number]) => {
      let abfrage = (
        z.tabelle === "mietvertrag"
          ? supabase.from("mietvertrag").update(z.vorher as TablesUpdate<"mietvertrag">).eq("id", z.id)
          : supabase.from("zaehlerstand_historie").update(z.vorher as TablesUpdate<"zaehlerstand_historie">).eq("id", z.id)
      ) as unknown as Filterbar;
      for (const [spalte, wert] of Object.entries(z.neu)) abfrage = abfrage.eq(spalte, wert);
      const { error } = await db(abfrage as unknown as PromiseLike<{ error: unknown }>, "Stand zurücksetzen");
      if (error) throw error;
    };
    // 1. Übernommene Historienzeilen wiederherstellen — nur, wo noch das eigene Protokoll steht
    for (const z of [...r.zeilen].reverse()) if (z.tabelle === "zaehlerstand_historie") await zuruecksetzen(z);
    // 2. Eigene Historienzeilen löschen: nach ID und nach Protokollpfad. Der Pfad
    // findet auch Zeilen, deren Antwort verloren ging; eine Zeile, die ein zweites
    // Gerät übernommen hat, trägt dessen Pfad und bleibt.
    if (r.historieIds.length > 0) {
      let loeschen = supabase.from("zaehlerstand_historie").delete().in("id", r.historieIds);
      if (r.pdfPfad) loeschen = loeschen.eq("protokoll_pfad", r.pdfPfad);
      const { error } = await db(loeschen, "Eigene Ablesungen löschen");
      if (error) throw error;
    }
    if (r.pdfPfad) {
      const { error } = await db(supabase.from("zaehlerstand_historie").delete().eq("protokoll_pfad", r.pdfPfad), "Ablesungen zurücknehmen");
      if (error) throw error;
    }
    // 3. Vertrag — außer, ein anderes Speichern belegt denselben Wert
    for (const z of [...r.zeilen].reverse()) {
      if (z.tabelle === "zaehlerstand_historie") continue;
      const belege = belegeFuer(z);
      let zeile: typeof z | null = z;
      if (belege.length > 0) {
        const { data: ablesungen, error } = await db(supabase
          .from("zaehlerstand_historie")
          .select("einheit_id, mietvertrag_id, zaehler_typ, stand, datum, quelle, protokoll_pfad")
          .eq("mietvertrag_id", z.id)
          .in("zaehler_typ", [...new Set(belege.map((b) => b.zaehlerTyp))])
          .in("stand", [...new Set(belege.map((b) => b.stand))])
          .limit(500), "Belege prüfen");
        if (error) throw error;
        // Je Spalte: Eine belegte Spalte bleibt, die übrigen werden zurückgesetzt (27.10.2026)
        zeile = unbelegterRueckbau(z, (ablesungen ?? []) as BelegAblesung[], r.pdfPfad);
      }
      if (zeile) await zuruecksetzen(zeile);
    }
    if (r.pdfPfad && r.pdfPfad !== pdfBehalten) {
      // Ohne Dokumenteintrag ist die Datei unsichtbar; bleibt sie liegen, stört sie nicht
      const { error } = await db(supabase.storage.from("dokumente").remove([r.pdfPfad]), "Protokoll-PDF entfernen");
      if (error) console.warn("Protokoll-PDF des abgebrochenen Laufs blieb liegen:", error.message);
      if (hochgeladenesPdfRef.current?.pfad === r.pdfPfad) hochgeladenesPdfRef.current = null;
    }
    return "zurueckgenommen";
  };

  /** Verweist ein Dokument auf dieses PDF? Dann ist es Teil eines gespeicherten Protokolls. */
  const protokollEingetragen = async (pfad: string): Promise<boolean> => {
    const { data, error } = await db(supabase.from("dokumente").select("id").eq("pfad", pfad).eq("geloescht", false).limit(1), "Dokument prüfen");
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  };

  /**
   * Nach dem Speichern beim Auszug: die neue Anschrift für alle Mieter als Korrespondenzanschrift ab dem Übergabetag.
   * Nicht kritisch — das Protokoll ist gespeichert; scheitert es, sagt ein Hinweis, wo nachtragen. Liefert den Hinweis.
   */
  const nachsendeanschriftHinterlegen = async (): Promise<string | null> => {
    if (isEinzug || !anschriftBegonnen(neueAnschrift) || !uebergabeDatum) return null;
    const nachtragen = "Bitte in der Vertragsansicht beim Mieter unter „Post an“ nachtragen.";
    const eingabe = { ...alsPostanschrift(neueAnschrift), gueltig_ab: format(uebergabeDatum, "yyyy-MM-dd") };
    try {
      // Mit Zeitlimit wie jeder Netzaufruf hier: sonst hinge „Wird gespeichert …“ nach dem schon gespeicherten Protokoll
      return await mitZeitlimit(
        (async () => {
          // Mieter frisch aus den Verträgen, nicht aus dem State: Der Rückbau-Pfad beim Öffnen ruft dies mit dem
          // ersten Render auf, da ist mieterData noch leer (Review 17.12.2026)
          const { data, error } = await supabase.from("mietvertrag_mieter").select("mieter_id").in("mietvertrag_id", vertragIds);
          if (error) throw error;
          const mieterIds = [...new Set((data ?? []).map((z) => z.mieter_id).filter(Boolean))];
          if (mieterIds.length === 0) return `Die neue Anschrift ließ sich keinem Mieter zuordnen. ${nachtragen}`;
          const r = await hinterlegeNachsendeanschrift(mieterIds, eingabe, contracts[0]?.id ?? vertragIds[0] ?? null);
          return r.vorhanden.length > 0
            ? "Für den Übergabetag war schon eine andere Anschrift hinterlegt; sie bleibt stehen. Bitte in der Vertragsansicht prüfen."
            : null;
        })(),
        15_000,
        "Neue Anschrift hinterlegen"
      );
    } catch (fehler) {
      console.error("Neue Anschrift nicht hinterlegt:", fehler instanceof Error ? fehler.message : fehler);
      return `Die neue Anschrift wurde nicht hinterlegt. ${nachtragen}`;
    }
  };

  /** Gespeichert — auch, wenn sich das erst beim Rückbau eines scheinbar gescheiterten Laufs zeigt */
  const alsGespeichertUebernehmen = (pfad: string, bytes: number | null = null, anschriftHinweisSelbstMelden = true) => {
    // Einmal je Übergabe; der normale Weg wartet darauf und nimmt den Hinweis in seine Meldung auf
    if (!nachsendeLaufRef.current) {
      nachsendeLaufRef.current = nachsendeanschriftHinterlegen();
      if (anschriftHinweisSelbstMelden) {
        // Die Wege hierher melden „gespeichert“ — der Hinweis ersetzt diese Meldung, sagt es also mit
        void nachsendeLaufRef.current.then((hinweis) => {
          if (hinweis) melden({ art: "hinweis", titel: "Gespeichert", text: `Die Übergabe ist gespeichert. ${hinweis}` });
        });
      }
    }
    gespeichertRef.current = true;
    rueckbauRef.current = null;
    setOffenerRueckbau(null);
    hochgeladenesPdfRef.current = null;
    setSavedPdfPath(pfad);
    setSavedPdfBytes(bytes);
    setIsSaved(true);
    setGespeichertAm(new Date());
    entwurfLoeschen(ablage, entwurfKey);
    // Gespeichert wird nur ohne offene Uploads; was noch auf dem Gerät liegt, gehört zu nichts mehr
    void entwurfFotosVerwerfen(entwurfKey);
    if (isOpen) offenMerken("versand", pfad);
    inhaltRef.current?.scrollTo({ top: 0 });
  };

  /** Vor dem Verwerfen: Reste eines abgebrochenen Speicherns zurücknehmen. false, wenn das nicht ging. */
  const offenesZuruecknehmen = async (): Promise<boolean> => {
    // Nicht neben einem laufenden Speichern: Der Rückbau setzte sonst dessen
    // gerade geschriebene Werte zurück (24.10.2026)
    if (speichertRef.current) {
      melden({ art: "hinweis", titel: "Wird gespeichert", text: "Bitte warten, bis das Speichern abgeschlossen ist." });
      return false;
    }
    speichertRef.current = true;
    setPruefungLaeuft(true);
    try {
      await rueckbauLaufRef.current;
      if (gespeichertRef.current) return false;
      const r = rueckbauRef.current;
      if (!r) return true;
      if ((await rueckbauAusfuehren(r)) === "gespeichert" && r.pdfPfad) {
        // Dann wird nicht verworfen, sondern das gespeicherte Protokoll gezeigt
        alsGespeichertUebernehmen(r.pdfPfad);
        melden({ art: "hinweis", titel: "Bereits gespeichert", text: "Diese Übergabe wurde beim letzten Mal doch gespeichert — nur die Bestätigung kam nicht an." });
        return false;
      }
      rueckbauRef.current = null;
      setOffenerRueckbau(null);
      setAusgangUnklar(false);
      return true;
    } catch {
      melden({
        art: "fehler",
        titel: "Noch nicht verworfen",
        text: "Ein abgebrochenes Speichern ließ sich nicht zurücknehmen, vermutlich fehlt die Verbindung. Bitte mit Verbindung erneut versuchen.",
      });
      return false;
    } finally {
      speichertRef.current = false;
      setPruefungLaeuft(false);
    }
  };

  /** „Erneut prüfen“: klärt, ob ein Lauf mit unklarem Ausgang gespeichert hat, und gibt das Formular frei */
  const offenesKlaeren = async () => {
    if (speichertRef.current) return;
    speichertRef.current = true;
    setPruefungLaeuft(true);
    try {
      await rueckbauLaufRef.current;
      if (gespeichertRef.current) return;
      const r = rueckbauRef.current;
      if (!r) {
        setAusgangUnklar(false);
        return;
      }
      const behalten = hochgeladenesPdfRef.current?.pfad ?? null;
      if ((await rueckbauAusfuehren(r, behalten)) === "gespeichert" && r.pdfPfad) {
        alsGespeichertUebernehmen(r.pdfPfad);
        melden({ art: "erfolg", titel: "Gespeichert", text: "Das Protokoll ist gespeichert — nur die Bestätigung war unterwegs verloren gegangen." });
        return;
      }
      rueckbauRef.current = behalten ? { historieIds: [], zeilen: [], pdfPfad: behalten } : null;
      setOffenerRueckbau(rueckbauRef.current);
      setAusgangUnklar(false);
      melden({ art: "hinweis", titel: "Nicht gespeichert", text: "Es wurde nichts gespeichert. Das Formular ist wieder frei — bitte erneut auf „Protokoll speichern“ tippen." });
    } catch {
      melden({ art: "fehler", titel: "Noch keine Verbindung", text: "Ob gespeichert wurde, ließ sich noch nicht klären. Bitte gleich noch einmal versuchen." });
    } finally {
      speichertRef.current = false;
      setPruefungLaeuft(false);
    }
  };

  const handleClose = () => {
    // Zählerstände der Übergabe sofort in allen Ansichten (Review 24.12.2026); erst beim Schließen, damit der Dialog nicht neu lädt
    if (gespeichertAm) void zaehlerAnsichtenAktualisieren(queryClient);
    onSuccess?.();
    schliessen();
  };

  // Einziger Weg aus dem Dialog — ob X, Escape, Tippen daneben oder „Fertig“.
  // Bis zum 17.10.2026 schloss jeder davon ohne Rückfrage und nahm alle
  // Eingaben mit.
  const schliessenAnfragen = () => {
    if (isSubmitting) {
      melden({ art: "hinweis", titel: "Wird gespeichert", text: "Bitte warten, bis das Protokoll gespeichert ist." });
      return;
    }
    // Wie der frühere Versorger-Dialog: Mitten im Versand geschlossen, sähe niemand mehr, ob er ankam
    if (versorgerSendet) {
      melden({ art: "hinweis", titel: "Versorger werden benachrichtigt", text: "Bitte warten, bis der Versand abgeschlossen ist." });
      return;
    }
    if (ungespeicherteEingaben) {
      setSchliessenFragen(true);
      return;
    }
    if (isSaved && offeneVersendungen.length > 0 && !fertigFragen) {
      // Hier sind Texte und Adressen schon vorbereitet. Nachholen lässt sich der Versand seit
      // 28.10.2026 auch später (Übergabe-Liste, Dokumente beim Vertrag) — erinnert wird trotzdem.
      setFertigFragen(true);
      return;
    }
    if (isSaved) handleClose();
    else schliessen();
  };

  // ============ ABGELEITETES ============
  const offeneVersendungen = [
    ...((ladeFehler.mieter || mieterData.some((m) => mailadressen(mieterEmails[m.id] || m.hauptmail))) && !mieterBeliefert
      ? ["die Mail an den Mieter"]
      : []),
    ...versorgerData.filter((v) => mailadressen(v.email) && !versorgerBenachrichtigt.has(v.typ)).map((v) => `die ${isEinzug ? "Anmeldung" : "Abmeldung"} ${v.label}`),
    // Bei einem Ladefehler ist unbekannt, ob es Versorger gibt — dann lieber fragen
    ...(ladeFehler.versorger && versorgerData.length === 0 ? ["die Versorger-Benachrichtigung"] : []),
  ];
  const datumText = uebergabeDatum ? format(uebergabeDatum, "yyyy-MM-dd") : null;
  const nummernlagen = useMemo(() => {
    const heute = format(new Date(), "yyyy-MM-dd");
    return Object.fromEntries(
      contracts.map((c) => [
        c.id,
        Object.fromEntries(
          METER_TYPEN.map((typ) => [
            typ,
            nummernlage({
              eingabe: zaehlernummernPerContract[c.id]?.[typ],
              klaerung: zaehlerklaerung[c.id]?.[typ],
              platz: zaehlerplaetze[c.id][typ],
              mitStand: !!zaehlerstaendePerContract[c.id]?.[typ]?.trim(),
              uebergabeDatum: uebergabeTag,
              heute,
            }),
          ])
        ),
      ])
    ) as Record<string, Record<MeterTyp, Nummernlage>>;
  }, [contracts, zaehlernummernPerContract, zaehlerklaerung, zaehlerplaetze, zaehlerstaendePerContract, uebergabeTag]);
  // Vergleichswerte nur vom selben Zähler: Der Endstand des alten sagt nichts über den Stand des neuen
  const referenzen = useMemo(() => {
    const r: Record<string, Partial<Record<MeterTyp, Referenzstand | null>>> = {};
    for (const c of contracts) {
      r[c.id] = {};
      for (const typ of METER_TYPEN) {
        const platz = zaehlerplaetze[c.id][typ];
        const lage = nummernlagen[c.id][typ];
        const eigene = vergleichsAblesungen(platz.ablesungen as AblesungMitBeleg[], isEinzug ? vertragIds : []);
        const vergleich = vergleichbareAblesungen(lage, zaehlerklaerung[c.id]?.[typ], eigene).map((a) => ({ stand: a.stand === null ? null : Number(a.stand), datum: a.datum }));
        // Einzugsstand nur vom Vertrag, wenn es keine Ablesung dazu gibt: ohne Datum (der Mietbeginn ist kein Ablesetag)
        // und nur, solange hier nie ein anderer Zähler war
        const mitAblesung = platz.ablesungen.some((a) => a.mietvertrag_id === c.id && ablesungAnlass(a.quelle) === "einzug");
        const wert = einzugsstaende[c.id]?.[typ];
        const einzug = !isEinzug && !mitAblesung && wert && platz.amPlatz.length <= 1 && lage.art !== "wechsel" ? { stand: Number(wert), datum: null } : null;
        r[c.id][typ] = referenzstand(vergleich, einzug, datumText);
      }
    }
    return r;
  }, [contracts, zaehlerplaetze, nummernlagen, zaehlerklaerung, einzugsstaende, isEinzug, datumText, vertragIds]);

  const fotoAnzahl = useMemo(() => {
    const r: Record<string, Partial<Record<MeterTyp, number>>> = {};
    for (const c of contracts) {
      r[c.id] = {};
      for (const typ of METER_TYPEN) r[c.id][typ] = meterPhotosPerContract[c.id]?.[typ]?.length ?? 0;
    }
    return r;
  }, [contracts, meterPhotosPerContract]);

  // Je Vertrag die abgefragten Zähler: die des Objekts plus alles schon Erfasste (uebergabeZaehlerTypen)
  const zaehlerTypenJeVertrag = useMemo(
    () =>
      Object.fromEntries(
        contracts.map((c) => {
          const objektId = c.einheit.immobilie_id ?? c.einheit.immobilie.id;
          // Ein Feld mit Fotos auf dem Gerät bleibt sichtbar — nur dort laden sie weiter
          const mitGeraetFotos = Object.fromEntries(
            METER_TYPEN.map((typ) => [typ, (fotoAnzahl[c.id]?.[typ] ?? 0) + geraetFotos.filter((g) => g.feld === `${c.id}-${typ}`).length])
          ) as Partial<Record<MeterTyp, number>>;
          return [c.id, uebergabeZaehlerTypen(objektId ? zaehlerKonfig[objektId] : undefined, zaehlerstaendePerContract[c.id], mitGeraetFotos)];
        })
      ) as Record<string, MeterTyp[]>,
    [contracts, zaehlerKonfig, zaehlerstaendePerContract, fotoAnzahl, geraetFotos]
  );

  const punkte = useMemo(
    () =>
      pruefpunkte(
        {
          uebergabeDatum: datumText,
          zaehlerstaende: zaehlerstaendePerContract,
          zaehlerfotos: fotoAnzahl,
          referenzen,
          zaehlerTypen: zaehlerTypenJeVertrag,
          zaehlernummernFehler: contracts.flatMap((c) =>
            (zaehlerTypenJeVertrag[c.id] ?? METER_TYPEN).flatMap((typ) => {
              const fehler = nummernlagen[c.id]?.[typ]?.fehler;
              return fehler ? [`${METER_LABELS[typ]}: ${fehler}`] : [];
            })
          ),
          unterschriftVermieter: !!vermieterSignature,
          unterschriftMieter: !!mieterSignature,
          heute: format(new Date(), "yyyy-MM-dd"),
          neueAnschriftFehler: !isEinzug && anschriftBegonnen(neueAnschrift) ? pruefeAnschrift(alsPostanschrift(neueAnschrift)) : [],
        },
        contracts.map((c) => c.id)
      ),
    [datumText, zaehlerstaendePerContract, fotoAnzahl, referenzen, zaehlerTypenJeVertrag, nummernlagen, vermieterSignature, mieterSignature, contracts, isEinzug, neueAnschrift]
  );
  const zustaende = schrittZustaende(punkte);
  const speichernGesperrt = punkte.some((p) => p.art === "fehler");
  const zaehlerfotoGesamt = Object.values(fotoAnzahl).reduce((s, f) => s + Object.values(f).reduce((a, b) => a + (b ?? 0), 0), 0);

  // Beim Betreten von „Prüfen" die Vorschau bauen — einmal je Eingabestand
  useEffect(() => {
    if (schritt !== "pruefen" || isSaved || fotosLaden || isGeneratingPreview || isSubmitting || speichernGesperrt) return;
    if (vorschauStandRef.current === pdfStand || autoVorschauRef.current === pdfStand) return;
    autoVorschauRef.current = pdfStand;
    void handleGeneratePreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schritt, pdfStand, isSaved, fotosLaden, isGeneratingPreview, isSubmitting, speichernGesperrt]);
  const vorschauAktuell = !!pdfBlob && vorschauStandRef.current === pdfStand;

  const objektTitel = (c: ContractInfo) => [c.einheit.immobilie.name, c.einheit.etage].filter(Boolean).join(", ");
  const untertitel = [mieterName, contracts[0] && objektTitel(contracts[0]) + (contracts.length > 1 ? ` (+${contracts.length - 1})` : "")]
    .filter(Boolean)
    .join(" · ");

  // Speicherstand für den Nutzer (30.11.2026 um Netz und wartende Fotos ergänzt): Wichtig ist vor Ort, ob
  // etwas verloren gehen kann — nicht nur, wann zuletzt gesichert wurde
  const statusZeile = isSaved ? null : fotosWarten > 0 ? (
    <span className="flex items-center gap-1.5 text-xs text-warning" role="status">
      <CloudOff className="h-3.5 w-3.5" />
      {fotosWarten === 1 ? "1 Foto wartet" : `${fotosWarten} Fotos warten`} auf Verbindung{fotoAblageOk ? " · auf diesem Gerät gesichert" : ""}
    </span>
  ) : !online ? (
    <span className="flex items-center gap-1.5 text-xs text-warning" role="status">
      <WifiOff className="h-3.5 w-3.5" />
      Offline{entwurfGesichert && zwischengespeichertAm ? ` · Eingaben auf diesem Gerät gesichert (${format(zwischengespeichertAm, "HH:mm", { locale: de })} Uhr)` : ""}
    </span>
  ) : !entwurfGesichert && ungespeicherteEingaben ? (
    <span className="flex items-center gap-1.5 text-xs text-destructive">
      <AlertTriangle className="h-3.5 w-3.5" />
      Nicht zwischengespeichert
    </span>
  ) : zwischengespeichertAm && entwurfGesichert ? (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
      <Check className="h-3.5 w-3.5 text-success" />
      Zwischengespeichert auf diesem Gerät · {format(zwischengespeichertAm, "HH:mm", { locale: de })} Uhr
    </span>
  ) : (
    <span className="text-xs text-muted-foreground">Eingaben werden auf diesem Gerät zwischengespeichert</span>
  );

  // ============ SCHRITTE ============
  const hinweisKarten = (
    <>
      {wiederhergestelltAm && !isSaved && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
          <History className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" />
          <div className="flex-1">
            <p className="font-medium">Entwurf fortgesetzt</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Stand vom {format(new Date(wiederhergestelltAm), "dd.MM.yyyy 'um' HH:mm 'Uhr'", { locale: de })}. Gespeichert ist das
              Protokoll erst mit „Protokoll speichern“.
            </p>
          </div>
          <button type="button" onClick={() => setWiederhergestelltAm(null)} aria-label="Hinweis ausblenden" className="rounded p-1 text-muted-foreground hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </>
  );

  const schrittAllgemein = (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className="rounded-lg border bg-muted/30 p-3 text-sm">
          {mieterName && <p className="font-medium">{mieterName}</p>}
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {contracts.map((c) => (
              <li key={c.id} className="flex items-start gap-1.5">
                <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {objektTitel(c)}
                  {c.einheit.nummer ? ` · Nr. ${c.einheit.nummer}` : ""} · {c.einheit.immobilie.adresse}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2">
          <Label className="text-sm font-medium">Übergabedatum</Label>
          {/* modal: Die Scroll-Sperre des Panels blockierte sonst das Wischen im Kalender,
              der im Portal außerhalb liegt (iPhone quer, 22.10.2026). Modal schluckt den
              nächsten Tipp daneben — darum schließt die Auswahl den Kalender. */}
          <Popover modal open={datumOffen} onOpenChange={setDatumOffen}>
            <PopoverTrigger asChild>
              <Button variant="outline" className={cn("h-11 w-full justify-start text-left font-normal", !uebergabeDatum && "text-muted-foreground")}>
                <CalendarIcon className="mr-2 h-4 w-4" />
                {uebergabeDatum ? format(uebergabeDatum, "PPP", { locale: de }) : <span>Datum auswählen</span>}
              </Button>
            </PopoverTrigger>
            {/* Quer bleiben auf dem iPhone kaum 340 px Höhe, der Kalender braucht mehr:
                auf den verfügbaren Platz begrenzen und scrollen statt abschneiden */}
            <PopoverContent
              className="max-h-[var(--radix-popover-content-available-height)] w-auto overflow-y-auto p-0"
              align="start"
              collisionPadding={8}
            >
              {/* Ein zweiter Tipp auf den gewählten Tag hob die Auswahl auf — das Datum ist Pflicht */}
              <Calendar
                mode="single"
                selected={uebergabeDatum}
                // Im Monat des gewählten Datums öffnen, nicht im aktuellen
                defaultMonth={uebergabeDatum}
                onSelect={(d) => {
                  if (d) setUebergabeDatum(d);
                  setDatumOffen(false);
                }}
                locale={de}
              />
            </PopoverContent>
          </Popover>
          {!uebergabeDatum && <p className="text-xs text-destructive">Ohne Datum lässt sich das Protokoll nicht speichern.</p>}
          {uebergabeDatum && format(uebergabeDatum, "yyyy-MM-dd") > format(new Date(), "yyyy-MM-dd") && (
            <p className="flex items-start gap-1.5 text-xs text-warning">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Das Datum liegt in der Zukunft. Im Protokoll steht es auch unter den Unterschriften.
            </p>
          )}
        </div>
      </section>

      {!isEinzug && (
        <section className="space-y-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <MapPin className="h-4 w-4 text-muted-foreground" />
              Neue Anschrift der Mieter
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Optional. Steht im Protokoll und gilt ab dem Übergabetag für Betriebskostenabrechnung, Kaution und weitere
              Post. Lässt sich auch später in der Vertragsansicht beim Mieter eintragen.
            </p>
          </div>
          <AnschriftFormular id="uebergabe-anschrift" wert={neueAnschrift} onChange={setNeueAnschrift} gross />
          {anschriftBegonnen(neueAnschrift) && pruefeAnschrift(alsPostanschrift(neueAnschrift)).length > 0 && (
            <p className="text-xs text-destructive">{pruefeAnschrift(alsPostanschrift(neueAnschrift)).join(" ")}</p>
          )}
        </section>
      )}

      <section className="space-y-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <KeyRound className="h-4 w-4 text-muted-foreground" />
            Übergebene Schlüssel
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Leer lassen, was nicht übergeben wird — im Protokoll steht dann ein Strich.</p>
        </div>
        <div className="divide-y rounded-lg border px-3">
          <AnzahlFeld id="schluessel-haustuer" label="Haustür" wert={schluesselHaustuer} onChange={setSchluesselHaustuer} />
          <AnzahlFeld id="schluessel-wohnung" label="Wohnung" wert={schluesselWohnung} onChange={setSchluesselWohnung} />
          <AnzahlFeld id="schluessel-briefkasten" label="Briefkasten" wert={schluesselBriefkasten} onChange={setSchluesselBriefkasten} />
          <AnzahlFeld id="schluessel-keller" label="Keller" wert={schluesselKeller} onChange={setSchluesselKeller} />
        </div>
      </section>
    </div>
  );

  const schrittZaehler = (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Stand ablesen und den Zähler fotografieren — das Foto kommt mit ins Protokoll.
      </p>
      {!zaehlerBereit && (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" />
          Zähler werden geladen …
        </p>
      )}
      {zaehlerBereit && contracts.map((contract) => (
        <section key={contract.id} className="space-y-3">
          {contracts.length > 1 && (
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Building2 className="h-4 w-4 text-muted-foreground" />
              {objektTitel(contract)}
            </h3>
          )}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {(zaehlerTypenJeVertrag[contract.id] ?? METER_TYPEN).map((typ) => (
              <ZaehlerFeld
                key={`${typ}-${formResetKey}`}
                contractId={contract.id}
                typ={typ}
                isEinzug={isEinzug}
                wert={zaehlerstaendePerContract[contract.id]?.[typ] || ""}
                onWertChange={(w) => updateZaehlerstand(contract.id, typ, w)}
                fotos={meterPhotosPerContract[contract.id]?.[typ] ?? []}
                onFotosChange={(pfade) => updateMeterPhotos(contract.id, typ, pfade)}
                onUploadingChange={uploadMelden(`${contract.id}-${typ}`)}
                onWartendChange={wartendMelden(`${contract.id}-${typ}`)}
                ablage={{ entwurf: entwurfKey, feld: `${contract.id}-${typ}` }}
                onFotoFehler={(text) => melden({ art: "fehler", titel: `${METER_LABELS[typ]}-Foto`, text })}
                nummer={nummerEingabe(contract.id, typ) ?? stammNummer(contract.id, typ) ?? ""}
                onNummerChange={(w) => updateZaehlernummer(contract.id, typ, w)}
                nummernlage={nummernlagen[contract.id][typ]}
                bisherigeNummer={stammNummer(contract.id, typ)}
                klaerung={zaehlerklaerung[contract.id]?.[typ]}
                onKlaerungChange={(k) => updateZaehlerklaerung(contract.id, typ, k)}
                referenz={referenzen[contract.id]?.[typ] ?? null}
                hinweise={zaehlerHinweise(
                  zaehlerstaendePerContract[contract.id]?.[typ],
                  fotoAnzahl[contract.id]?.[typ] ?? 0,
                  referenzen[contract.id]?.[typ] ?? null
                )}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );

  const schrittZustand = (
    <div className="space-y-6">
      <section className="space-y-2">
        <Label htmlFor="uebergabe-notizen" className="text-sm font-medium">
          Zustand der Wohnung
        </Label>
        <div className="flex flex-wrap gap-2">
          {NOTIZ_BAUSTEINE.map((b) => (
            <Button
              key={b}
              type="button"
              variant="outline"
              size="sm"
              className="h-9 rounded-full px-3 text-xs"
              onClick={() => setProtokollNotizen((n) => bausteinAnhaengen(n, b))}
            >
              + {b.replace(/\.$/, "")}
            </Button>
          ))}
        </div>
        <Textarea
          id="uebergabe-notizen"
          placeholder="Mängel, Schäden, Besonderheiten …"
          value={protokollNotizen}
          onChange={(e) => setProtokollNotizen(e.target.value)}
          className="min-h-[140px] text-base sm:text-sm"
        />
      </section>
      {contracts.length > 0 && (
        <section className="space-y-2">
          <div>
            <h3 className="text-sm font-medium">Fotos zum Zustand</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">Mängel, Schäden, Zustand einzelner Räume — sie kommen mit ins Protokoll.</p>
          </div>
          <FotoAufnahme
            key={`notizen-${formResetKey}`}
            inputId={`zustandsfotos-${contracts[0].id}`}
            bezeichnung="Zustandsfoto"
            knopfText="Fotos aufnehmen"
            pfadFuer={(file, i) =>
              // Endung nur aus sicheren Zeichen — ein Umlaut im Pfad lässt den Upload scheitern
              `uebergabefotos/${contracts[0].id}/notizen_${isEinzug ? "einzug" : "auszug"}_${Date.now()}_${i}.${dateiendung(file.name, file.type)}`
            }
            existingPhotos={notizenPhotos}
            onPhotosChange={setNotizenPhotos}
            onUploadingChange={uploadMelden("notizen")}
            onWartendChange={wartendMelden("notizen")}
            ablage={{ entwurf: entwurfKey, feld: "notizen" }}
            onFehler={(text) => melden({ art: "fehler", titel: "Zustandsfoto", text })}
          />
        </section>
      )}
    </div>
  );

  const zusammenfassung = (
    <UebergabeZusammenfassung
      isEinzug={isEinzug}
      uebergabeDatum={uebergabeDatum}
      mieterName={mieterName}
      schluessel={{ haustuer: schluesselHaustuer, wohnung: schluesselWohnung, briefkasten: schluesselBriefkasten, keller: schluesselKeller }}
      einheiten={contracts.map((c) => ({
        id: c.id,
        titel: objektTitel(c),
        zaehlerstaende: zaehlerstaendePerContract[c.id] ?? {},
        zaehlernummern: Object.fromEntries(METER_TYPEN.map((typ) => [typ, effektiveZaehlernummer(nummerEingabe(c.id, typ), stammNummer(c.id, typ))])),
        zaehlerTypen: zaehlerTypenJeVertrag[c.id],
      }))}
      zaehlerfotos={zaehlerfotoGesamt}
      zustandsfotos={notizenPhotos.length}
      notizen={protokollNotizen}
    />
  );

  const schrittUnterschriften = (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">Mit der Unterschrift bestätigen beide Seiten diese Angaben:</p>
      {zusammenfassung}
      {isMobile && <p className="text-xs text-muted-foreground">Zum Unterschreiben das Gerät an den Mieter geben.</p>}
      {unterschriftVerworfen && !vermieterSignature && !mieterSignature && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          Nach dem Unterschreiben wurden Angaben geändert. Die Unterschriften sind entfernt — bitte beide neu unterschreiben.
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 quer:grid-cols-2">
        {/* key: nach „Entwurf verwerfen" oder verworfener Unterschrift ein leeres Feld */}
        <SignatureCanvas key={`vermieter-${formResetKey}-${unterschriftRunde}`} label="Vermieter / Bevollmächtigter" onSignatureChange={setVermieterSignature} initialValue={vermieterSignature} />
        <SignatureCanvas key={`mieter-${formResetKey}-${unterschriftRunde}`} label="Mieter" onSignatureChange={setMieterSignature} initialValue={mieterSignature} />
      </div>
    </div>
  );

  const vorschauFlaeche = (
    <div className="flex min-h-0 flex-col rounded-lg border bg-muted/30">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Eye className="h-4 w-4 text-muted-foreground" />
          Vorschau
          {isGeneratingPreview && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={() => void handleGeneratePreview()}
            disabled={isGeneratingPreview || isSubmitting || fotosLaden || speichernGesperrt}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Aktualisieren
          </Button>
          <Button variant="ghost" size="sm" className="h-8" onClick={handleDownloadPdf} disabled={!pdfBlobUrl || !vorschauAktuell}>
            <FileDown className="h-3.5 w-3.5" />
            PDF
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {speichernGesperrt ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Die Vorschau entsteht, sobald kein roter Punkt mehr offen ist.</p>
        ) : geraetFotos.length > 0 && fotosWarten === 0 && !Object.values(laufendeUploads).some(Boolean) ? (
          // Fotos auf dem Gerät, die kein Feld übernommen hat (z. B. aus einem zweiten Tab): Ohne Ausweg
          // bliebe das Speichern gesperrt (Review 30.11.2026)
          <div className="flex flex-col items-center gap-3 py-8 text-center text-sm" role="status">
            <p className="flex items-start gap-2 text-warning">
              <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
              {geraetFotos.length === 1 ? "1 Foto liegt noch auf diesem Gerät und ist" : `${geraetFotos.length} Fotos liegen noch auf diesem Gerät und sind`} nicht hochgeladen.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" size="sm" className="h-10" onClick={() => window.location.reload()}>
                <RotateCcw className="h-4 w-4" />
                Neu laden und hochladen
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-10 text-destructive"
                onClick={() => {
                  const pfade = geraetFotos.map((g) => g.pfad);
                  void Promise.all(pfade.map((p) => fotoEntfernen(p))).then(() => setGeraetFotos([]));
                }}
              >
                <Trash2 className="h-4 w-4" />
                Verwerfen
              </Button>
            </div>
          </div>
        ) : fotosLaden ? (
          <p className="flex items-center justify-center gap-2 py-8 text-center text-sm text-muted-foreground">
            {fotosWarten > 0 ? <CloudOff className="h-4 w-4 shrink-0 text-warning" /> : <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
            {fotosWarten > 0
              ? `${fotosWarten === 1 ? "1 Foto wartet" : `${fotosWarten} Fotos warten`} auf Verbindung. Gespeichert werden kann, sobald ${fotosWarten === 1 ? "es" : "sie"} angekommen ${fotosWarten === 1 ? "ist" : "sind"} — oder beim Foto verwerfen.`
              : "Fotos werden noch hochgeladen …"}
          </p>
        ) : vorschauFehler ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-destructive">
            <AlertTriangle className="h-5 w-5" />
            Die Vorschau ließ sich nicht erstellen.
            <Button variant="outline" size="sm" onClick={() => void handleGeneratePreview()}>
              Erneut versuchen
            </Button>
          </div>
        ) : pdfBlob && pdfBlobUrl && vorschauAktuell ? (
          pdfEinbettbar ? (
            <iframe src={pdfBlobUrl} className="h-[65vh] w-full rounded border bg-white" title="Übergabeprotokoll Vorschau" />
          ) : (
            <div className="space-y-3">
              <PdfSeitenVorschau pdf={pdfBlob} />
              <a
                href={pdfBlobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground transition-colors hover:bg-muted"
              >
                <Eye className="h-4 w-4" />
                PDF in neuem Tab öffnen
              </a>
            </div>
          )
        ) : (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Vorschau wird erstellt …
          </p>
        )}
      </div>
    </div>
  );

  const schrittPruefen = (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-4">
        <ul className="space-y-2">
          {punkte.map((p, i) => (
            <li
              key={i}
              className={cn(
                "flex items-start gap-2.5 rounded-lg border p-3 text-sm",
                p.art === "fehler" && "border-destructive bg-destructive/10",
                p.art === "hinweis" && "border-warning/40 bg-warning/10"
              )}
            >
              {p.art === "ok" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              ) : p.art === "hinweis" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              )}
              <span className="flex-1">{p.text}</span>
              {p.art !== "ok" && (
                <Button variant="link" size="sm" className="h-auto p-0 text-sm" onClick={() => geheZu(p.schritt)}>
                  Ändern
                </Button>
              )}
            </li>
          ))}
          {nichtEingebetteteFotos > 0 && vorschauAktuell && (
            <li className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span className="flex-1">
                {nichtEingebetteteFotos === 1 ? "1 Foto fehlt" : `${nichtEingebetteteFotos} Fotos fehlen`} in der Vorschau — es ließ sich
                nicht laden. Beim Speichern wird es noch einmal versucht.
              </span>
              <Button variant="link" size="sm" className="h-auto p-0 text-sm" onClick={() => void handleGeneratePreview()} disabled={isGeneratingPreview}>
                Neu laden
              </Button>
            </li>
          )}
        </ul>
        <p className="text-xs text-muted-foreground">
          Nach dem Speichern liegt das Protokoll mit allen Fotos beim Vertrag. Danach lässt es sich an den Mieter schicken und die
          Versorger können benachrichtigt werden.
        </p>
      </div>
      {vorschauFlaeche}
    </div>
  );

  const schritte: Record<Exclude<UebergabeSchritt, "pruefen">, React.ReactNode> = {
    allgemein: schrittAllgemein,
    zaehler: schrittZaehler,
    zustand: schrittZustand,
    unterschriften: schrittUnterschriften,
  };

  const immobilieId = contracts[0]?.einheit?.immobilie_id || contracts[0]?.einheit?.immobilie?.id;
  const firstZaehler = zaehlerstaendePerContract[contracts[0]?.id] || { strom: "", gas: "", wasser: "", warmwasser: "" };
  // Stabil halten: Der Versorger-Dialog baut Betreff und Text beim ersten Öffnen
  // aus diesen Werten — als Literal wäre es nach jedem Render neu.
  const versorgerZaehlerstaende = useMemo(
    () => ({ strom: zaehlerstandText(firstZaehler.strom), gas: zaehlerstandText(firstZaehler.gas), wasser: zaehlerstandText(firstZaehler.wasser) }),
    [firstZaehler.strom, firstZaehler.gas, firstZaehler.wasser]
  );

  // Die Versorger-An- oder -Abmeldung steht seit 17.12.2026 im Abschluss selbst (utils/versorgerAbmeldung.ts):
  // Als zweiter Dialog hinter einem Knopf wurde sie auf dem iPad nie geöffnet. Sie bleibt eingehängt, solange
  // der Abschluss steht — bearbeitete Texte und der Versandstand gehen beim Hin- und Herschalten nicht verloren.
  const versorgerBereich =
    isSaved && savedPdfPath && uebergabeDatum ? (
      immobilieId ? (
        <VersorgerAbmeldung
          immobilieId={immobilieId}
          mieterName={mieterName || ""}
          uebergabeDatum={uebergabeDatum}
          zaehlerstaende={versorgerZaehlerstaende}
          adresse={contracts[0]?.einheit?.immobilie?.adresse || ""}
          einheitBezeichnung={contracts[0]?.einheit?.mietsache || contracts[0]?.einheit?.etage || undefined}
          isEinzug={isEinzug}
          contractIds={vertragIds}
          initialSelected={versorgerSelected}
          pdfPfad={savedPdfPath}
          bereitsZugestellt={versorgerZugestellt}
          onVersendet={(typen) => setVersorgerBenachrichtigt((vorher) => new Set([...vorher, ...typen]))}
          onSendetAenderung={setVersorgerSendet}
          onZugestellt={setVersorgerZugestellt}
        />
      ) : (
        // Fehler nicht verschweigen: ohne Objekt keine Versorger (bis 17.12.2026 fehlte der Bereich dann still)
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Zu diesem Vertrag ist kein Objekt bekannt — die Versorger lassen sich hier nicht benachrichtigen.
        </p>
      )
    ) : null;

  // Vor dem Mailversand (Abnahmeprüfung 30.11.2026): Ein großes Protokoll wiesen Postfächer ab, die App zeigte
  // trotzdem „zugestellt“. Ab 20 MB hängt send-uebergabe-email es nicht mehr an.
  const anhangHinweis = mailAnhangHinweis(savedPdfBytes);
  const inhalt = isSaved && gespeichertAm ? (
    <div className="space-y-4">
    {anhangHinweis && (
      <div
        role="status"
        className={cn(
          "flex items-start gap-2.5 rounded-lg border p-3 text-sm",
          mailAnhangStufe(savedPdfBytes) === "ohne_anhang" ? "border-destructive bg-destructive/10" : "border-warning/40 bg-warning/10"
        )}
      >
        <AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", mailAnhangStufe(savedPdfBytes) === "ohne_anhang" ? "text-destructive" : "text-warning")} />
        <span className="flex-1">{anhangHinweis}</span>
      </div>
    )}
    <UebergabeAbschluss
      isEinzug={isEinzug}
      gespeichertAm={gespeichertAm}
      onDownload={handleDownloadPdf}
      mieterVorhanden={mieterData.length > 0}
      mailVersendetAn={mailVersendetAn}
      mieterBeliefert={mieterBeliefert}
      ohneProtokollAn={mailOhneProtokollAn}
      onMail={() => setShowEmailDialog(true)}
      versorgerBereich={versorgerBereich}
      ladefehler={{ mieter: ladeFehler.mieter }}
      onNeuLaden={() => setLadeVersuch((v) => v + 1)}
    />
    </div>
  ) : (
    <div className="space-y-5">
      {hinweisKarten}
      {/* Während des Speicherns gesperrt: Was jetzt noch getippt würde, käme in
          kein Protokoll und ginge mit dem gelöschten Entwurf verloren.
          pointer-events: Die Unterschriftsfläche ist kein Formularfeld und
          ließe sich sonst weiter bemalen. Alle Schritte bleiben eingehängt und
          werden nur ausgeblendet — ein laufender Upload überlebt so „Weiter“. */}
      <fieldset
        disabled={isSubmitting || isSaved || ausgangUnklar}
        className={cn("min-w-0", (isSubmitting || isSaved || ausgangUnklar) && "pointer-events-none", (isSubmitting || ausgangUnklar) && "opacity-60")}
      >
        <legend className="sr-only">{SCHRITT_TITEL[schritt]}</legend>
        {(Object.keys(schritte) as Array<keyof typeof schritte>).map((s) => (
          <section key={s} hidden={schritt !== s} aria-label={SCHRITT_TITEL[s]}>
            {schritte[s]}
          </section>
        ))}
        {schritt === "pruefen" && <section aria-label={SCHRITT_TITEL.pruefen}>{schrittPruefen}</section>}
      </fieldset>
    </div>
  );

  // ============ MELDUNGEN ============
  // Ladefehler und „nicht sicherbar“ stehen seit dem 30.11.2026 hier unten statt über dem Formular:
  // Sie kommen erst nach einer Weile (Antwort des Servers, erste Eingabe), und oben schoben sie das
  // Formular mitten im Tippen nach unten. Hier verkleinern sie nur den Inhalt, das aktive Feld hält
  // useSichtbereich im Blick.
  const ladeFehlerText = [ladeFehler.mieter && "Mieterdaten", ladeFehler.versorger && "Versorgerdaten", ladeFehler.zaehler && "Zählerdaten"]
    .filter(Boolean)
    .join(", ")
    .replace(/, ([^,]*)$/, " und $1");
  const ladeFehlerHinweis = !isSaved && ladeFehlerText !== "";
  const nichtGesichertHinweis = !isSaved && !entwurfGesichert && ungespeicherteEingaben;
  const meldungsLeiste =
    (ausgangUnklar && !isSaved) || meldung || ladeFehlerHinweis || nichtGesichertHinweis ? (
      <div className="space-y-2 border-t bg-background px-4 py-2 sm:px-6 quer:py-1">
        {nichtGesichertHinweis && (
          <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive quer:py-1 quer:text-xs">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="min-w-0 flex-1">
              <span className="font-medium">Entwurf kann auf diesem Gerät nicht gesichert werden.</span>{" "}
              Der Browser lässt kein Zwischenspeichern zu. Den Dialog bitte erst nach „Protokoll speichern“ schließen.
            </p>
          </div>
        )}
        {ladeFehlerHinweis && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm quer:py-1 quer:text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
            <p className="min-w-0 flex-1">
              <span className="font-medium">{ladeFehlerText} nicht geladen.</span>{" "}
              <span className="text-muted-foreground">
                {ladeFehler.mieter ? "Ohne sie fehlen Mailadressen und Mailversand. " : ""}
                {ladeFehler.versorger ? "Ohne sie fehlt die Versorger-Benachrichtigung. " : ""}
                {ladeFehler.zaehler ? "Ohne sie fehlen Zählernummern und Vergleichswerte. " : ""}
                Erfassen geht trotzdem.
              </span>
            </p>
            <Button variant="outline" size="sm" className="h-9" onClick={() => setLadeVersuch((v) => v + 1)}>
              <RotateCcw className="h-3.5 w-3.5" />
              Erneut laden
            </Button>
          </div>
        )}
        {ausgangUnklar && !isSaved && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm quer:py-1 quer:text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
            <span className="min-w-0 flex-1">
              Ob das Protokoll gespeichert wurde, ist noch offen (Verbindung?). Bis das geklärt ist, ist das Formular gesperrt.
            </span>
            <Button size="sm" variant="outline" onClick={() => void offenesKlaeren()} disabled={pruefungLaeuft} className="h-9">
              {pruefungLaeuft ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              Erneut prüfen
            </Button>
          </div>
        )}
        {meldung && (
          <div
            role={meldung.art === "fehler" ? "alert" : "status"}
            className={cn(
              // Quer zählt jede Zeile: dort kleiner
              "flex items-start gap-2 rounded-md border px-3 py-2 text-sm quer:py-1 quer:text-xs",
              meldung.art === "fehler" ? "border-destructive/40 bg-destructive/10" : meldung.art === "erfolg" ? "border-success/40 bg-success/10" : "bg-muted/40"
            )}
          >
            {meldung.art === "fehler" ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            ) : meldung.art === "erfolg" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <p className="min-w-0 flex-1">
              <span className="font-medium">{meldung.titel}.</span> <span className="text-muted-foreground">{meldung.text}</span>
            </p>
            <button type="button" onClick={() => setMeldung(null)} aria-label="Meldung schließen" className="rounded p-0.5 text-muted-foreground hover:bg-muted">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    ) : null;

  // ============ FUSSLEISTE ============
  const naechster = UEBERGABE_SCHRITTE[schrittIndex + 1];
  const vorheriger = UEBERGABE_SCHRITTE[schrittIndex - 1];
  // Gespeichert wird erst, wenn die Vorschau des aktuellen Stands steht (oder sich
  // nicht erstellen ließ — dann baut das Speichern das PDF selbst)
  const speichernKnopf = (
    <Button
      key="speichern"
      onClick={() => handleSubmit()}
      // Solange unklar ist, ob ein früherer Lauf gespeichert hat, nur „Erneut prüfen“
      disabled={isSubmitting || pruefungLaeuft || ausgangUnklar || isGeneratingPreview || fotosLaden || speichernGesperrt || pruefenFrisch || (!vorschauAktuell && !vorschauFehler)}
      className="h-11 sm:h-10"
    >
      {isSubmitting ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Wird gespeichert …
        </>
      ) : fotosLaden ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Fotos laden …
        </>
      ) : (
        <>
          <Save className="h-4 w-4" />
          Protokoll speichern
        </>
      )}
    </Button>
  );
  const knoepfe = isSaved ? (
    <Button onClick={schliessenAnfragen} className="h-11 sm:h-10">
      Fertig
    </Button>
  ) : (
    <>
      {vorheriger && (
        <Button variant="outline" onClick={() => geheZu(vorheriger)} disabled={isSubmitting || navFrisch} className="h-11 sm:h-10">
          <ArrowLeft className="h-4 w-4" />
          Zurück
        </Button>
      )}
      {naechster ? (
        // Eigener key: Sonst übernimmt „Protokoll speichern“ denselben Knopf samt Fokus,
        // und ein zweites Enter speicherte
        <Button key="weiter" onClick={() => geheZu(naechster)} disabled={isSubmitting || navFrisch} className="h-11 sm:h-10">
          {isMobile ? "Weiter" : `Weiter: ${SCHRITT_TITEL[naechster]}`}
          <ArrowRight className="h-4 w-4" />
        </Button>
      ) : (
        speichernKnopf
      )}
    </>
  );

  const menue = !isSaved && (
    // modal={false}: Öffnet aus dem Menü die Rückfrage, räumt Radix sonst die
    // Sperre am <body> nicht immer ab — die Seite bliebe danach unklickbar
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Weitere Aktionen" className="h-9 w-9 shrink-0">
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={isSubmitting || isGeneratingPreview || fotosLaden}
          onSelect={() => (ungespeicherteEingaben ? setZuruecksetzenFragen(true) : resetForm())}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" />
          Entwurf verwerfen
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const dialogTitle = isSaved ? `${isEinzug ? "Einzug" : "Auszug"} übergeben` : `Übergabe · ${isEinzug ? "Einzug" : "Auszug"}`;
  const symbol = <KeyRound className={cn("h-5 w-5 shrink-0", isEinzug ? "text-success" : "text-warning")} />;

  // Beide Mail-Dialoge gibt es erst nach dem Speichern, sie verschicken das
  // abgelegte Protokoll. Sie bleiben eingehängt, solange der Übergabe-Dialog
  // offen ist: Schließen und wieder Öffnen behält Texte und Versandstand.
  const emailDialogComponent = isSaved && savedPdfPath && uebergabeDatum && mieterData.length > 0 && (
    <UebergabeEmailDialog
      isOpen={showEmailDialog}
      onClose={() => setShowEmailDialog(false)}
      isEinzug={isEinzug}
      mieter={mieterData}
      adressVorschlaege={mieterEmails}
      contracts={contracts}
      uebergabeDatum={uebergabeDatum}
      mieterName={mieterName || ""}
      pdfPfad={savedPdfPath}
      pdfBytes={savedPdfBytes}
      onVersendet={(adressen, anMieter, ohneAnhang) => {
        // Ohne Anhang (ab 20 MB) hat der Mieter die Mail, aber nicht das Protokoll (Abnahmeprüfung 30.11.2026)
        if (ohneAnhang) {
          setMailOhneProtokollAn((vorher) => [...new Set([...vorher, ...adressen])]);
          return;
        }
        setMailVersendetAn((vorher) => [...new Set([...vorher, ...adressen])]);
        if (anMieter) setMieterBeliefert(true);
      }}
    />
  );

  const schliessenAbfrage = (
    <AlertDialog open={schliessenFragen} onOpenChange={setSchliessenFragen}>
      <AlertDialogContent className={ABFRAGE_KLASSE} onCloseAutoFocus={fokusZurueck}>
        <AlertDialogHeader>
          <AlertDialogTitle>Übergabe noch nicht gespeichert</AlertDialogTitle>
          <AlertDialogDescription>
            {/* Ein laufender Upload wird beim Schließen verworfen — das Foto
                landet dann nicht im Entwurf, also darf der Text das nicht versprechen. */}
            {fotosLaden && fotoAblageOk
              ? "Fotos werden noch hochgeladen. Sie bleiben auf diesem Gerät und laden weiter, sobald diese Übergabe wieder geöffnet ist."
              : fotosLaden
              ? "Ein Foto wird gerade noch hochgeladen. Wenn Sie jetzt schließen, fehlt es im Entwurf und muss neu aufgenommen werden."
              : entwurfGesichert
                ? "Die Eingaben bleiben als Entwurf auf diesem Gerät erhalten. Wenn Sie diesen Vertrag wieder öffnen, geht es an derselben Stelle weiter. Gespeichert ist das Protokoll erst mit „Protokoll speichern“."
                : "Die Eingaben konnten auf diesem Gerät nicht zwischengespeichert werden und gehen beim Schließen verloren."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Weiter bearbeiten</AlertDialogCancel>
          <AlertDialogAction
            className={cn((!entwurfGesichert || (fotosLaden && !fotoAblageOk)) && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
            onClick={async () => {
              setSchliessenFragen(false);
              if (!entwurfGesichert) {
                // Ohne gesicherten Entwurf hielte nichts den offenen Rückbau fest
                if (!(await offenesZuruecknehmen())) return;
                // Sonst tauchte beim nächsten Öffnen ein älterer Stand als „fortgesetzt“ auf
                entwurfLoeschen(ablage, entwurfKey);
                // Ebenso Fotos auf dem Gerät: Sie kämen sonst in die nächste Übergabe dieses Vertrags
                void entwurfFotosVerwerfen(entwurfKey);
              }
              schliessen();
            }}
          >
            {fotosLaden && !fotoAblageOk ? "Trotzdem schließen" : entwurfGesichert ? "Schließen" : "Verwerfen und schließen"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  // „Zurück zum Versand“: dorthin rollen, wo noch etwas offen ist — im Querformat lag der Versorger-Bereich
  // unter der Fußleiste (17.12.2026)
  const zuOffenemVersand = useRef(false);
  const versandZeigen = (e: Event) => {
    fokusZurueck(e);
    if (!zuOffenemVersand.current) return;
    zuOffenemVersand.current = false;
    const mieterOffen = offeneVersendungen.includes("die Mail an den Mieter");
    const ziel = mieterOffen ? null : document.getElementById("uebergabe-versorger");
    requestAnimationFrame(() => (ziel ? ziel.scrollIntoView({ block: "start", behavior: "smooth" }) : inhaltRef.current?.scrollTo({ top: 0, behavior: "smooth" })));
  };

  const fertigAbfrage = (
    <AlertDialog open={fertigFragen} onOpenChange={setFertigFragen}>
      <AlertDialogContent className={ABFRAGE_KLASSE} onCloseAutoFocus={versandZeigen}>
        <AlertDialogHeader>
          <AlertDialogTitle>Noch nicht versendet</AlertDialogTitle>
          <AlertDialogDescription>
            Das Protokoll ist gespeichert. Offen {offeneVersendungen.length === 1 ? "ist" : "sind"} noch {offeneVersendungen.join(", ")}.
            Nachholen lässt es sich später über die Übergabe-Liste oder beim Vertrag unter Dokumente.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => (zuOffenemVersand.current = true)}>Zurück zum Versand</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setFertigFragen(false);
              handleClose();
            }}
          >
            Trotzdem schließen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  // Bis zum 19.10.2026 löschte ein einziger Tipp auf „Formular zurücksetzen“
  // Eingaben, Fotos, Unterschriften und den Entwurf.
  const zuruecksetzenAbfrage = (
    <AlertDialog open={zuruecksetzenFragen} onOpenChange={setZuruecksetzenFragen}>
      <AlertDialogContent className={ABFRAGE_KLASSE} onCloseAutoFocus={fokusZurueck}>
        <AlertDialogHeader>
          <AlertDialogTitle>Entwurf verwerfen?</AlertDialogTitle>
          <AlertDialogDescription>
            Alle Eingaben, Fotos und Unterschriften dieser Übergabe werden aus dem Formular und dem Entwurf auf diesem Gerät
            gelöscht. Das lässt sich nicht rückgängig machen.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Abbrechen</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={async () => {
              setZuruecksetzenFragen(false);
              if (!(await offenesZuruecknehmen())) return;
              resetForm();
            }}
          >
            Verwerfen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const fotoAbfrage = (
    <AlertDialog open={fotoFrage > 0} onOpenChange={(offen) => !offen && setFotoFrage(0)}>
      <AlertDialogContent className={cn(ABFRAGE_KLASSE, "sm:max-w-xl")} onCloseAutoFocus={fokusZurueck}>
        <AlertDialogHeader>
          <AlertDialogTitle>{fotoFrage === 1 ? "1 Foto fehlt im Protokoll" : `${fotoFrage} Fotos fehlen im Protokoll`}</AlertDialogTitle>
          <AlertDialogDescription>
            {fotoFrage === 1 ? "Ein Foto konnte" : "Einige Fotos konnten"} nicht geladen werden, meist wegen einer schwachen
            Verbindung. Wird jetzt ohne sie gespeichert, fehlen sie dauerhaft im archivierten Protokoll und in jeder Mail. Im
            Dokumentenbereich des Vertrags werden die Fotos trotzdem eingetragen.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* Umbrechen statt überstehen: Drei Knöpfe nebeneinander waren breiter als das Fenster, „Erneut
            versuchen“ lag halb außerhalb (iPhone quer und Desktop, bis 30.11.2026) */}
        <AlertDialogFooter className="sm:flex-wrap sm:gap-2 sm:space-x-0">
          <AlertDialogCancel className="mt-0">Abbrechen</AlertDialogCancel>
          <AlertDialogAction
            className="border border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setFotoFrage(0);
              handleSubmit(true);
            }}
          >
            Ohne diese Fotos speichern
          </AlertDialogAction>
          <AlertDialogAction
            onClick={() => {
              setFotoFrage(0);
              handleSubmit();
            }}
          >
            Erneut versuchen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const abfragen = (
    <>
      {emailDialogComponent}
      {schliessenAbfrage}
      {fertigAbfrage}
      {zuruecksetzenAbfrage}
      {fotoAbfrage}
    </>
  );

  const schrittleiste = !isSaved && (
    <UebergabeSchrittleiste
      schritte={UEBERGABE_SCHRITTE}
      aktuell={schritt}
      zustaende={zustaende}
      besucht={besucht}
      onWaehle={geheZu}
      kompakt={isMobile}
    />
  );

  if (isMobile) {
    return (
      // Eigenes Vollbild statt des vaul-Drawers (30.11.2026): vaul setzte bei offener Tastatur selbst
      // Höhe und Abstand nach unten und kippte dabei beim Wechsel zwischen Text- und Zifferntastatur;
      // zusammen mit der Verschiebung durch Safari verschwand das aktive Feld (utils/sichtbereich.ts).
      // Das Blatt folgt jetzt dem sichtbaren Ausschnitt (useSichtbereich). Geschlossen wird wie bisher
      // nur über das X oder „Fertig“ — kein Wischen, kein Tippen daneben; Escape fragt nach.
      <DialogPrimitive.Root open={isOpen} onOpenChange={(offen) => !offen && schliessenAnfragen()}>
        {abfragen}
        <DialogPrimitive.Portal>
          {/* Deckt die Seite auch dort ab, wo das Blatt mit dem Ausschnitt nach oben wandert */}
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-card" />
          <DialogPrimitive.Content
            ref={setBlattEl}
            data-handy-blatt=""
            // Kein Feld fokussieren: Sonst ginge beim Öffnen (und nach dem Neuladen) die Tastatur auf
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              inhaltRef.current?.focus({ preventScroll: true });
            }}
            onPointerDownOutside={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
            className="fixed inset-x-0 z-50 flex flex-col bg-card outline-none"
            style={{ top: "var(--sicht-oben, 0px)", height: "var(--sicht-hoehe, 100dvh)" }}
          >
            {/* quer: Kopf, Schrittleiste und Fußleiste je in einer Zeile */}
            <div className="flex items-start gap-2 border-b px-4 pb-2 pt-3 text-left quer:items-center quer:py-1">
              {symbol}
              <div className="min-w-0 flex-1 quer:flex quer:items-baseline quer:gap-3">
                <DialogTitle className="text-base quer:shrink-0">{dialogTitle}</DialogTitle>
                <DialogDescription className="truncate text-xs">{untertitel}</DialogDescription>
              </div>
              {menue}
              <Button variant="ghost" size="icon" onClick={schliessenAnfragen} aria-label="Übergabe schließen" className="h-9 w-9 shrink-0">
                <X className="h-5 w-5" />
              </Button>
            </div>
            {schrittleiste && <div data-bei-tastatur-aus="">{schrittleiste}</div>}
            <div ref={inhaltRefSetzen} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 outline-none quer:py-2">
              {inhalt}
            </div>
            {meldungsLeiste}
            <div
              data-fussleiste=""
              className="space-y-2 border-t bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 quer:flex quer:items-center quer:gap-3 quer:space-y-0 quer:pt-1.5 quer:pb-[max(0.375rem,env(safe-area-inset-bottom))]"
            >
              {statusZeile && (
                <div data-bei-tastatur-aus="" className="flex justify-center quer:min-w-0 quer:flex-1 quer:justify-start">
                  {statusZeile}
                </div>
              )}
              <div className={cn("grid gap-2 quer:flex quer:shrink-0", !isSaved && vorheriger ? "grid-cols-[auto_1fr]" : "grid-cols-1", !statusZeile && "quer:ml-auto")}>{knoepfe}</div>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && schliessenAnfragen()}>
      {abfragen}
      <DialogContent className="flex h-[92vh] max-h-[960px] w-[calc(100vw-2rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="flex-row items-start gap-3 space-y-0 border-b px-6 py-4 pr-14 text-left quer:py-2">
          {symbol}
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-2xl leading-none">{dialogTitle}</DialogTitle>
            <DialogDescription className="truncate">{untertitel}</DialogDescription>
          </div>
          {menue}
        </DialogHeader>
        {schrittleiste}
        <div ref={inhaltRef} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
          <div className={cn("mx-auto p-6 quer:p-3", schritt === "pruefen" && !isSaved ? "max-w-none" : "max-w-3xl")}>
            {!isSaved && <h2 className="mb-5 font-display text-3xl leading-none text-foreground quer:mb-2 quer:text-xl">{SCHRITT_TITEL[schritt]}</h2>}
            {inhalt}
          </div>
        </div>
        {meldungsLeiste}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-background px-6 py-3 quer:py-1.5">
          <div className="min-w-0">{statusZeile}</div>
          <div className="flex items-center gap-2">{knoepfe}</div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
