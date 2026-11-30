import { useState, useEffect, useRef, useCallback, type ReactNode } from "react";
import { AlertTriangle, Camera, CloudOff, ImageOff, Loader2, RotateCcw, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { dateienHochladen } from "@/utils/uebergabeSpeicherung";
import { bildLesbar, vorschauBild } from "@/utils/pdfImageUtils";
import { fotoEntfernen, fotoVormerken, vorschauMerken, vorschauNachtragen, vorschauenLesen, wartendeFotos } from "@/lib/uebergabeFotoAblage";
import { dauerhafterUploadFehler } from "@/utils/fotoUpload";

interface FotoAufnahmeProps {
  inputId: string;
  /** Storage-Pfad je Datei — nur ASCII (utils/storagePfad.ts), sonst scheitert der Upload */
  pfadFuer: (file: File, index: number) => string;
  /** z. B. „Strom-Zählerfoto" — für Alternativtext und Fehlermeldung */
  bezeichnung: string;
  onPhotosChange: (paths: string[]) => void;
  existingPhotos?: string[];
  /** Meldet, ob Fotos noch nicht angekommen sind — solange darf weder gespeichert noch kommentarlos geschlossen werden */
  onUploadingChange?: (aktiv: boolean) => void;
  /** Meldet, wie viele Fotos auf eine Verbindung warten (Upload gescheitert, wird wiederholt) */
  onWartendChange?: (anzahl: number) => void;
  /** Steht in derselben Zeile vor dem Kamera-Knopf, z. B. das Eingabefeld des Zählerstands */
  vorKnopf?: ReactNode;
  /** Beschriftung des Kamera-Knopfs; ohne nur das Symbol */
  knopfText?: string;
  /**
   * Meldet einen Fehler auch nach außen: Der Schritt mit dem Feld ist oft schon
   * ausgeblendet, wenn ein Upload scheitert — dort sähe den Hinweis niemand.
   */
  onFehler?: (text: string) => void;
  /**
   * Warteschlange auf dem Gerät (lib/uebergabeFotoAblage.ts, seit 30.11.2026): Fotos liegen dort,
   * bis sie angekommen sind, und laden nach einem Neuladen von selbst weiter.
   */
  ablage?: { entwurf: string; feld: string };
}

/** Ein ausgewähltes Foto, das noch nicht im Speicher angekommen ist */
interface WartendesBild {
  pfad: string;
  datei: Blob;
  vorschau: Blob | null;
  vorschauUrl: string | null;
  /**
   * neu: als Nächstes hochladen · laedt: läuft · wartet: gescheitert (Netz), wird wiederholt ·
   * abgelehnt: vom Speicher abgelehnt, ein neuer Versuch hilft nicht (Grund in `grund`)
   */
  status: "neu" | "laedt" | "wartet" | "abgelehnt";
  grund?: string;
  /** liegt auf dem Gerät (IndexedDB) und übersteht ein Neuladen */
  gesichert: boolean;
}

/** So oft wird ein gescheiterter Upload von selbst wiederholt, solange die Seite offen ist */
const WIEDERHOLEN_MS = 30_000;

/**
 * Fotos aufnehmen und hochladen — für Zählerfotos und Zustandsfotos derselbe
 * Baustein (bis 20.10.2026 zwei fast gleiche Komponenten).
 *
 * Seit 30.11.2026 mit Warteschlange: Jedes Foto wird vor dem Upload auf dem Gerät
 * gesichert und erst nach der Ankunft dort gelöscht. Scheitert der Upload (Keller,
 * Funkloch, Wechsel zur Kamera-App), wartet es und lädt von selbst weiter: wenn die
 * Verbindung zurückkommt, beim Zurückkehren in den Browser, alle 30 s und nach einem
 * Neuladen. Weitere Fotos lassen sich währenddessen aufnehmen.
 *
 * Erfolg zeigt das Vorschaubild, nicht eine Einblendung: Auf dem Handy deckte
 * „Foto hochgeladen" jedes Mal den oberen Teil des Formulars ab. Die Kacheln zeigen
 * kleine Vorschaubilder statt der Originale (Arbeitsspeicher des iPhones).
 */
export const FotoAufnahme = ({
  inputId,
  pfadFuer,
  bezeichnung,
  onPhotosChange,
  existingPhotos = [],
  onUploadingChange,
  onWartendChange,
  vorKnopf,
  knopfText,
  onFehler,
  ablage,
}: FotoAufnahmeProps) => {
  const [photos, setPhotos] = useState<string[]>(existingPhotos);
  // Aktuelle Liste für das Ende eines Uploads — wer währenddessen ein Foto
  // entfernt, bekäme es sonst mit der Liste vom Uploadbeginn zurück
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [wartend, setWartendIntern] = useState<WartendesBild[]>([]);
  const wartendRef = useRef<WartendesBild[]>([]);
  const setWartend = (neu: WartendesBild[]) => {
    wartendRef.current = neu;
    setWartendIntern(neu);
  };
  const onPhotosChangeRef = useRef(onPhotosChange);
  onPhotosChangeRef.current = onPhotosChange;
  const onUploadingChangeRef = useRef(onUploadingChange);
  onUploadingChangeRef.current = onUploadingChange;
  const onWartendChangeRef = useRef(onWartendChange);
  onWartendChangeRef.current = onWartendChange;
  // Anzeige je hochgeladenem Foto: Vorschau vom Gerät, sonst signierte Adresse; null = nicht ladbar
  const [bilder, setBilder] = useState<Record<string, string | null>>({});
  const eigeneUrls = useRef(new Set<string>());
  // Fehler stehen am Feld — als Einblendung lagen sie unten rechts über der Fußleiste
  const [fehlerText, setFehlerTextIntern] = useState<string | null>(null);
  const onFehlerRef = useRef(onFehler);
  onFehlerRef.current = onFehler;
  const setFehlerText = (text: string | null) => {
    setFehlerTextIntern(text);
    if (text) onFehlerRef.current?.(text);
  };

  // Wird das Formular zurückgesetzt, wird diese Instanz ersetzt. Ein laufender
  // Upload darf dann nicht mehr in den Dialog zurückschreiben — sonst hinge dort
  // ein Foto, das hier niemand mehr sieht.
  const istEingehaengt = useRef(true);
  useEffect(() => {
    istEingehaengt.current = true;
    const urls = eigeneUrls.current;
    return () => {
      istEingehaengt.current = false;
      onUploadingChangeRef.current?.(false);
      onWartendChangeRef.current?.(0);
      for (const u of urls) URL.revokeObjectURL(u);
      urls.clear();
    };
  }, []);

  const objektUrl = (blob: Blob) => {
    const u = URL.createObjectURL(blob);
    eigeneUrls.current.add(u);
    return u;
  };

  // Nach außen: Solange etwas nicht angekommen ist, gilt das Feld als „lädt“
  const offen = wartend.length;
  const anzahlWartet = wartend.filter((w) => w.status === "wartet").length;
  useEffect(() => {
    onUploadingChangeRef.current?.(offen > 0);
  }, [offen]);
  useEffect(() => {
    onWartendChangeRef.current?.(anzahlWartet);
  }, [anzahlWartet]);

  // Vorschaubilder der hochgeladenen Fotos: zuerst vom Gerät, sonst das Original über eine signierte Adresse
  useEffect(() => {
    const fehlend = photos.filter((p) => !(p in bilder));
    if (fehlend.length === 0) return;
    let aktiv = true;
    void (async () => {
      const vomGeraet = await vorschauenLesen(fehlend);
      const signiert = await Promise.all(
        fehlend
          .filter((p) => !vomGeraet.has(p))
          .map((p) =>
            supabase.storage
              .from("dokumente")
              .createSignedUrl(p, 3600)
              .then(({ data }) => [p, data?.signedUrl ?? null] as const)
              .catch(() => [p, null] as const)
          )
      );
      if (!aktiv || !istEingehaengt.current) return;
      const neu: Record<string, string | null> = Object.fromEntries(signiert);
      for (const [p, blob] of vomGeraet) neu[p] = objektUrl(blob);
      setBilder((vorher) => ({ ...vorher, ...neu }));
    })();
    return () => {
      aktiv = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos]);

  const angekommen = (gestartet: WartendesBild) => {
    let w = gestartet;
    // Dialog inzwischen zu: In der Warteschlange lassen. Beim nächsten Öffnen wird es (erneut, an
    // denselben Pfad) hochgeladen und in den Entwurf übernommen — sonst kennte ihn das Foto nicht.
    if (!istEingehaengt.current) return;
    void fotoEntfernen(w.pfad);
    // Während des Uploads verworfen: nicht wieder auftauchen lassen, und die Datei wieder
    // entfernen — ohne Zeile in `dokumente` läge sie unsichtbar im Speicher (Review 30.11.2026)
    const aktuell = wartendRef.current.find((x) => x.pfad === w.pfad);
    if (!aktuell) {
      // Nur, wenn der Pfad nicht schon als Foto im Entwurf steht (dann gehört die Datei dorthin)
      if (!photosRef.current.includes(w.pfad)) void supabase.storage.from("dokumente").remove([w.pfad]).catch(() => undefined);
      return;
    }
    // Die aktuelle Fassung: Das Vorschaubild kann nach dem Start des Uploads dazugekommen sein
    w = aktuell;
    if (w.vorschau) void vorschauMerken(w.pfad, w.vorschau);
    setWartend(wartendRef.current.filter((x) => x.pfad !== w.pfad));
    // Die Vorschau bleibt als Bild des hochgeladenen Fotos stehen
    if (w.vorschauUrl) setBilder((vorher) => ({ ...vorher, [w.pfad]: w.vorschauUrl }));
    if (photosRef.current.includes(w.pfad)) return;
    // Jedes angekommene Foto sofort übernehmen: Bis zum 23.10.2026 kamen sie erst am Ende
    // der ganzen Auswahl in den Entwurf, und ein Neuladen dazwischen verlor auch die schon hochgeladenen
    const aktualisiert = [...photosRef.current, w.pfad];
    photosRef.current = aktualisiert;
    setPhotos(aktualisiert);
    onPhotosChangeRef.current(aktualisiert);
  };

  // Lädt alle neuen Fotos nacheinander hoch; nur ein Durchlauf zur Zeit
  const arbeitetRef = useRef(false);
  const abarbeiten = useCallback(async () => {
    if (arbeitetRef.current) return;
    arbeitetRef.current = true;
    let ungesichert = 0;
    try {
      for (;;) {
        if (!istEingehaengt.current) return;
        const w = wartendRef.current.find((x) => x.status === "neu");
        if (!w) break;
        setWartend(wartendRef.current.map((x) => (x.pfad === w.pfad ? { ...x, status: "laedt" } : x)));
        let letzterFehler: unknown = null;
        const { fehlgeschlagen } = await dateienHochladen([w.datei as File], () => w.pfad, async (pfad, datei) => {
          const r = await supabase.storage.from("dokumente").upload(pfad, datei, { upsert: true, contentType: w.datei.type || undefined });
          letzterFehler = r.error;
          return r;
        });
        if (fehlgeschlagen === 0) {
          angekommen(w);
          continue;
        }
        // Lehnt der Speicher die Datei ab, hilft kein neuer Versuch: Grund zeigen statt „wartet auf Verbindung“
        const grund = dauerhafterUploadFehler(letzterFehler);
        if (!w.gesichert && !grund) ungesichert++;
        if (istEingehaengt.current)
          setWartend(wartendRef.current.map((x) => (x.pfad === w.pfad ? { ...x, status: grund ? "abgelehnt" : "wartet", ...(grund ? { grund } : {}) } : x)));
      }
    } finally {
      arbeitetRef.current = false;
    }
    // Ein auf dem Gerät gesichertes Foto ist kein Fehler: Es wartet und steht so am Feld und in der
    // Statuszeile. Laut wird es nur, wenn es ein Neuladen nicht überstünde.
    if (ungesichert > 0 && istEingehaengt.current) {
      const n = ungesichert === 1 ? `Ein ${bezeichnung}` : `${ungesichert} ${bezeichnung}s`;
      setFehlerText(`${n} kam nicht an. Es wird automatisch erneut versucht — bitte die Seite bis dahin nicht schließen.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bezeichnung]);

  /** Gescheiterte noch einmal versuchen; von Hand (`auchAbgelehnte`) auch die vom Speicher abgelehnten */
  const nochmal = useCallback(
    (auchAbgelehnte = false) => {
      const erneut = (w: WartendesBild) => w.status === "wartet" || (auchAbgelehnte && w.status === "abgelehnt");
      if (!wartendRef.current.some(erneut)) return;
      setWartend(wartendRef.current.map((w) => (erneut(w) ? { ...w, status: "neu", grund: undefined } : w)));
      void abarbeiten();
    },
    [abarbeiten]
  );

  // Von selbst weiter: Verbindung zurück, zurück im Browser, alle WIEDERHOLEN_MS
  useEffect(() => {
    if (anzahlWartet === 0) return;
    const vonSelbst = () => nochmal();
    const sichtbar = () => {
      if (document.visibilityState === "visible") nochmal();
    };
    window.addEventListener("online", vonSelbst);
    document.addEventListener("visibilitychange", sichtbar);
    const takt = setInterval(vonSelbst, WIEDERHOLEN_MS);
    return () => {
      window.removeEventListener("online", vonSelbst);
      document.removeEventListener("visibilitychange", sichtbar);
      clearInterval(takt);
    };
  }, [anzahlWartet, nochmal]);

  // Nach dem Neuladen: Was noch auf dem Gerät wartet, weiter hochladen
  const entwurf = ablage?.entwurf;
  const feld = ablage?.feld;
  useEffect(() => {
    if (!entwurf || !feld) return;
    let aktiv = true;
    void wartendeFotos(entwurf, feld).then((liste) => {
      if (!aktiv || !istEingehaengt.current) return;
      const neu: WartendesBild[] = [];
      for (const f of liste) {
        // Schon im Entwurf: angekommen, nur das Aufräumen fehlte
        if (photosRef.current.includes(f.pfad)) {
          void fotoEntfernen(f.pfad);
          if (f.vorschau) void vorschauMerken(f.pfad, f.vorschau);
          continue;
        }
        if (wartendRef.current.some((w) => w.pfad === f.pfad)) continue;
        neu.push({ pfad: f.pfad, datei: f.datei, vorschau: f.vorschau, vorschauUrl: f.vorschau ? objektUrl(f.vorschau) : null, status: "neu", gesichert: true });
      }
      if (neu.length === 0) return;
      setWartend([...wartendRef.current, ...neu]);
      void abarbeiten();
    });
    return () => {
      aktiv = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entwurf, feld]);

  const handleCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const auswahl = input.files ? Array.from(input.files) : [];
    if (auswahl.length === 0) return;
    setFehlerText(null);
    let unlesbar = 0;
    const neue: WartendesBild[] = [];
    // 1. Jedes Foto zuerst roh auf dem Gerät sichern — ohne Dekodieren. Bis zum Review am 30.11.2026 kam
    //    vorher das Vorschaubild; wirft iOS den Tab mitten in einer großen Auswahl, wären die übrigen weg.
    for (let i = 0; i < auswahl.length; i++) {
      const datei = auswahl[i];
      // Nicht lesbare Formate gar nicht erst hochladen — sie fehlten sonst im PDF
      if (!(await bildLesbar(datei))) {
        unlesbar++;
        continue;
      }
      if (!istEingehaengt.current) return;
      let pfad: string;
      try {
        pfad = pfadFuer(datei, i);
      } catch {
        unlesbar++;
        continue;
      }
      const gesichert = ablage
        ? await fotoVormerken({ pfad, entwurf: ablage.entwurf, feld: ablage.feld, datei, name: datei.name, typ: datei.type, erstelltAm: new Date().toISOString(), vorschau: null })
        : false;
      if (!istEingehaengt.current) return;
      const w: WartendesBild = { pfad, datei, vorschau: null, vorschauUrl: null, status: "neu", gesichert };
      neue.push(w);
      setWartend([...wartendRef.current, w]);
      // Das erste Foto lädt schon, während die übrigen gesichert werden
      void abarbeiten();
    }
    // Erst jetzt leeren: Dasselbe Foto lässt sich so erneut wählen, die Dateien sind gesichert oder in der Warteschlange
    input.value = "";
    if (unlesbar > 0) {
      setFehlerText(
        `${unlesbar === 1 ? "Ein Foto hat" : `${unlesbar} Fotos haben`} ein Format, das dieser Browser nicht lesen kann (z. B. HEIC). Bitte direkt mit der Kamera aufnehmen oder als JPEG speichern.`
      );
    }
    // 2. Vorschaubilder nachtragen — je Foto einmal dekodieren
    for (const w of neue) {
      const vorschau = await vorschauBild(w.datei);
      if (!vorschau || !istEingehaengt.current) continue;
      const url = objektUrl(vorschau);
      if (wartendRef.current.some((x) => x.pfad === w.pfad)) {
        void vorschauNachtragen(w.pfad, vorschau);
        setWartend(wartendRef.current.map((x) => (x.pfad === w.pfad ? { ...x, vorschau, vorschauUrl: url } : x)));
      } else if (photosRef.current.includes(w.pfad)) {
        // Schneller hochgeladen als die Vorschau berechnet war
        void vorschauMerken(w.pfad, vorschau);
        setBilder((vorher) => ({ ...vorher, [w.pfad]: url }));
      }
    }
  };

  const removePhoto = (index: number) => {
    const aktualisiert = photos.filter((_, i) => i !== index);
    photosRef.current = aktualisiert;
    setPhotos(aktualisiert);
    onPhotosChange(aktualisiert);
  };

  /** Ein noch nicht angekommenes Foto verwerfen — läuft es gerade, wird es danach entfernt */
  const wartendVerwerfen = (pfad: string) => {
    void fotoEntfernen(pfad);
    setWartend(wartendRef.current.filter((w) => w.pfad !== pfad));
  };

  const laeuft = wartend.some((w) => w.status === "neu" || w.status === "laedt");
  const abgelehnt = wartend.filter((w) => w.status === "abgelehnt");
  const laeuftText = (() => {
    const gesamt = wartend.filter((w) => w.status === "neu" || w.status === "laedt").length;
    return gesamt > 1 ? `Lädt ${gesamt} Fotos…` : "Lädt…";
  })();

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-2">
        {vorKnopf}
        {/* sr-only statt hidden — iOS Safari öffnet display:none-Dateifelder nicht.
            Direkt vor dem Label, damit peer-focus-visible den Fokus am Knopf zeigt.
            Seit 30.11.2026 auch während eines Uploads frei: Weitere Fotos kommen in dieselbe Warteschlange. */}
        <input id={inputId} type="file" accept="image/*" multiple onChange={handleCapture} className="peer sr-only" />
        {/* label statt Button+onClick — einzige zuverlässige Methode auf iOS Safari */}
        <label
          htmlFor={inputId}
          aria-label={knopfText ? undefined : `${bezeichnung} aufnehmen`}
          className={cn(
            "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-sm font-medium transition-colors",
            "hover:bg-accent hover:text-accent-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
            knopfText ? "h-11 flex-1" : "h-11 w-12"
          )}
        >
          {laeuft ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
          {knopfText && <span>{laeuft ? laeuftText : knopfText}</span>}
          {!knopfText && laeuft && <span className="sr-only">{laeuftText}</span>}
        </label>
      </div>

      {(photos.length > 0 || wartend.length > 0) && (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          {photos.map((pfad, i) => (
            <li key={pfad} className="relative aspect-square overflow-hidden rounded-md border bg-muted">
              {bilder[pfad] ? (
                <img
                  src={bilder[pfad]!}
                  alt={`${bezeichnung} ${i + 1}`}
                  loading="lazy"
                  decoding="async"
                  onError={() => setBilder((vorher) => ({ ...vorher, [pfad]: null }))}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                  {pfad in bilder ? <ImageOff className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
                </div>
              )}
              <button
                type="button"
                onClick={() => removePhoto(i)}
                aria-label={`${bezeichnung} ${i + 1} entfernen`}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm ring-1 ring-border hover:bg-destructive hover:text-destructive-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
          {wartend.map((w) => (
            <li key={w.pfad} className="relative aspect-square overflow-hidden rounded-md border border-dashed bg-muted" data-foto-wartet={w.status}>
              {w.vorschauUrl ? (
                <img src={w.vorschauUrl} alt={`${bezeichnung}, noch nicht hochgeladen`} className="h-full w-full object-cover opacity-60" />
              ) : (
                <div className="h-full w-full" />
              )}
              <span
                className="absolute inset-0 flex items-center justify-center"
                title={w.status === "abgelehnt" ? `nicht hochgeladen: ${w.grund}` : w.status === "wartet" ? "wartet auf Verbindung" : "wird hochgeladen"}
              >
                {w.status === "abgelehnt" ? (
                  <AlertTriangle className="h-5 w-5 rounded bg-background/90 p-0.5 text-destructive" />
                ) : w.status === "wartet" ? (
                  <CloudOff className="h-5 w-5 rounded bg-background/90 p-0.5 text-warning" />
                ) : (
                  <Loader2 className="h-5 w-5 animate-spin rounded-full bg-background/90 p-0.5 text-foreground" />
                )}
              </span>
              <button
                type="button"
                onClick={() => wartendVerwerfen(w.pfad)}
                aria-label={`${bezeichnung} verwerfen (noch nicht hochgeladen)`}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm ring-1 ring-border hover:bg-destructive hover:text-destructive-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {laeuft && knopfText === undefined && <p className="text-xs text-muted-foreground" aria-live="polite">{laeuftText}</p>}
      {anzahlWartet > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-warning" role="status">
          <CloudOff className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {anzahlWartet === 1 ? "1 Foto wartet" : `${anzahlWartet} Fotos warten`} auf Verbindung — wird automatisch hochgeladen.
          </span>
          <button type="button" onClick={() => nochmal()} disabled={laeuft} className="inline-flex h-8 items-center gap-1 rounded-md border px-2 font-medium text-foreground hover:bg-muted disabled:opacity-50">
            <RotateCcw className="h-3 w-3" />
            Jetzt versuchen
          </button>
        </p>
      )}
      {abgelehnt.length > 0 && (
        <p role="alert" className="flex flex-wrap items-start gap-x-2 gap-y-1 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {abgelehnt.length === 1 ? "1 Foto lässt" : `${abgelehnt.length} Fotos lassen`} sich nicht hochladen ({[...new Set(abgelehnt.map((w) => w.grund))].join("; ")}).
            Bitte verwerfen (×) und neu aufnehmen — sonst lässt sich das Protokoll nicht speichern.
          </span>
          <button type="button" onClick={() => nochmal(true)} disabled={laeuft} className="inline-flex h-8 items-center gap-1 rounded-md border px-2 font-medium text-foreground hover:bg-muted disabled:opacity-50">
            <RotateCcw className="h-3 w-3" />
            Erneut versuchen
          </button>
        </p>
      )}
      {fehlerText && !laeuft && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
          <ImageOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{fehlerText}</span>
          <button type="button" onClick={() => setFehlerText(null)} aria-label="Hinweis schließen" className="rounded p-0.5 hover:bg-muted">
            <X className="h-3 w-3" />
          </button>
        </p>
      )}
    </div>
  );
};
