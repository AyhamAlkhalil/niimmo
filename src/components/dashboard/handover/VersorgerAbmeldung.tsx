import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import { AlertCircle, AlertTriangle, Check, CheckCircle2, ChevronDown, Copy, Droplets, Flame, Loader2, RotateCcw, Send, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { offenText, uebergabeMailSenden } from "@/lib/uebergabeMailSenden";
import { versorgerVorauswahl } from "@/utils/uebergabeMail";
import {
  auswahlUmschalten,
  sendenText,
  versandAdressen,
  versorgerAusgang,
  versorgerAusObjekt,
  versorgerMail,
  versorgerZeilen,
  vollZugestellt,
  zustellungenZusammenfuehren,
  type VersorgerEintrag,
  type VersorgerTyp,
  type VersorgerZeile,
} from "@/utils/versorgerAbmeldung";

const SYMBOL: Record<VersorgerTyp, typeof Zap> = { strom: Zap, gas: Flame, wasser: Droplets };

interface VersorgerZeilenListeProps {
  zeilen: VersorgerZeile[];
  /** Während des Versands oder bei gesperrtem Versandstand */
  gesperrt: boolean;
  onUmschalten: (zeile: VersorgerZeile) => void;
  textOffen: ReadonlySet<string>;
  onTextUmschalten: (typ: VersorgerTyp) => void;
  /** Betreff und Text, wenn aufgeklappt */
  textBereich: (typ: VersorgerTyp) => React.ReactNode;
}

/**
 * Die Versorger als Auswahlliste. Jede Zeile ist EIN Knopf mit role="checkbox" — die ganze Fläche
 * wählt an und ab. Bis zum 17.12.2026 lag ein Radix-Checkbox-Knopf in einem label-Element, das per htmlFor
 * auf ihn zeigte: zwei verschachtelte Bedienelemente für einen Haken. `touch-manipulation` schaltet
 * Doppeltipp-Zoom ab, sodass schnelle Tipps auf zwei Zeilen nicht als Doppeltipp auf die erste zählen.
 */
export const VersorgerZeilenListe = ({ zeilen, gesperrt, onUmschalten, textOffen, onTextUmschalten, textBereich }: VersorgerZeilenListeProps) => (
  <ul className="space-y-2">
    {zeilen.map((z) => {
      const Icon = SYMBOL[z.typ];
      const offen = textOffen.has(z.typ);
      const waehlbar = z.gueltig && !gesperrt;
      return (
        <li key={z.typ} className={cn("rounded-lg border transition-colors", z.ausgewaehlt && "border-primary/60 bg-primary/[0.03]")}>
          <div className="flex items-stretch">
            <button
              type="button"
              role="checkbox"
              id={`versorger-auswahl-${z.typ}`}
              aria-checked={z.ausgewaehlt}
              data-state={z.ausgewaehlt ? "checked" : "unchecked"}
              disabled={!waehlbar}
              onClick={() => onUmschalten(z)}
              className={cn(
                "flex min-h-[3.5rem] min-w-0 flex-1 touch-manipulation select-none items-center gap-3 rounded-l-lg py-3 pl-4 pr-2 text-left outline-none",
                "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:cursor-not-allowed",
                waehlbar && "cursor-pointer active:bg-muted/60 [@media(hover:hover)]:hover:bg-muted/40"
              )}
            >
              {/* Nur das Bild des Hakens; bedient wird die ganze Zeile */}
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border shadow-feld transition-colors",
                  z.ausgewaehlt ? "border-primary bg-primary text-primary-foreground" : "border-neutral-500 bg-card",
                  !z.gueltig && "opacity-50"
                )}
              >
                {z.ausgewaehlt && <Check className="h-4 w-4" />}
              </span>
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {z.label}
                  {z.name && <span className="font-normal text-muted-foreground"> · {z.name}</span>}
                </span>
                <span className={cn("block break-all text-xs", z.adressArt === "ok" ? "text-muted-foreground" : "text-warning")}>{z.adressText}</span>
              </span>
              {z.erledigt && (
                <span className="shrink-0 text-xs font-medium text-success">{z.ausgewaehlt ? "wird erneut benachrichtigt" : "benachrichtigt"}</span>
              )}
            </button>
            {/* Text bei Bedarf: aufgeklappt kosteten drei Texte so viel Platz, dass auf kleinen iPhones nicht alle Versorger
                zu sehen waren. Der Platz bleibt auch abgewählt reserviert: Sprang die Zeile beim Anhaken schmaler, traf ein
                schneller zweiter Tipp den Text-Knopf statt der Zeile (Review 17.12.2026). */}
            {z.ausgewaehlt ? (
              <button
                type="button"
                onClick={() => onTextUmschalten(z.typ)}
                aria-expanded={offen}
                aria-label={`${offen ? "Text ausblenden" : "Betreff und Text ansehen oder ändern"}: ${z.label}`}
                className="flex w-14 shrink-0 touch-manipulation flex-col items-center justify-center gap-0.5 rounded-r-lg border-l text-[11px] text-muted-foreground [@media(hover:hover)]:hover:bg-muted [@media(hover:hover)]:hover:text-foreground"
              >
                <ChevronDown className={cn("h-4 w-4 transition-transform", offen && "rotate-180")} />
                Text
              </button>
            ) : (
              // Der freigehaltene Rand gehört zur Zeile: Ein Tipp dort wählt an wie die Zeile selbst (Review 17.12.2026)
              <span
                aria-hidden="true"
                onClick={() => waehlbar && onUmschalten(z)}
                className={cn("w-14 shrink-0 touch-manipulation rounded-r-lg", waehlbar && "cursor-pointer active:bg-muted/60")}
              />
            )}
          </div>
          {z.fehler && (
            <p role="alert" className={cn("flex items-start gap-1.5 break-words border-t px-4 py-2 text-xs", z.unklar ? "text-warning" : "text-destructive")}>
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {z.unklar ? "Ausgang unklar" : "Nicht benachrichtigt"} — {z.fehler}
            </p>
          )}
          {z.ausgewaehlt && offen && <div className="border-t px-4 py-3">{textBereich(z.typ)}</div>}
        </li>
      );
    })}
  </ul>
);

interface VersorgerAbmeldungProps {
  immobilieId: string;
  mieterName: string;
  uebergabeDatum: Date;
  zaehlerstaende: { strom?: string; gas?: string; wasser?: string };
  adresse: string;
  einheitBezeichnung?: string;
  isEinzug?: boolean;
  contractIds: string[];
  /** Nur aus älteren Entwürfen: dort wurden die Versorger im Formular angehakt */
  initialSelected?: Set<string>;
  /** Storage-Pfad des gespeicherten Protokolls */
  pdfPfad: string;
  /**
   * Je Versorger (typ) die Adressen, die die Benachrichtigung laut Mail-Protokoll schon haben
   * (nachträglicher Versand, 28.10.2026) — ein neuer Versuch geht nur an die übrigen.
   */
  bereitsZugestellt?: Record<string, string[]>;
  /** Meldet die Versorger (typ), die tatsächlich benachrichtigt wurden */
  onVersendet?: (typen: string[]) => void;
  /** Vor dem Versand nachfragen (nachträglicher Versand: früherer Lauf unklar); `false` bricht ab */
  vorVersand?: () => Promise<boolean>;
  /** Versand gesperrt, solange der angezeigte Versandstand nicht gesichert ist */
  gesperrt?: boolean;
  /** Meldet Beginn und Ende des Versands: Solange er läuft, darf die Übergabe nicht schließen */
  onSendetAenderung?: (sendet: boolean) => void;
  /** Meldet je Versorger die Adressen, die die Mail sicher haben — übersteht so ein neues Einhängen */
  onZugestellt?: (zugestellt: Record<string, string[]>) => void;
}

type Ladezustand = "laedt" | "fertig" | "fehler";

/**
 * Versorger über Ein- oder Auszug benachrichtigen — als Teil des Abschlusses, nicht als eigener
 * Dialog (17.12.2026, utils/versorgerAbmeldung.ts erklärt warum). Behalten aus dem Umbau vom
 * 30.11.2026: Vorauswahl aller, die noch nichts haben (versorgerVorauswahl), Texte eingeklappt,
 * 16 px in den Feldern gegen den iOS-Zoom, Versand mit Zeitlimit und Abgleich mit dem
 * Mail-Protokoll (lib/uebergabeMailSenden.ts). Ein gescheiterter Versorger bleibt mit Grund an
 * seiner Zeile stehen.
 */
export const VersorgerAbmeldung = ({
  immobilieId,
  mieterName,
  uebergabeDatum,
  zaehlerstaende,
  adresse,
  einheitBezeichnung,
  isEinzug = false,
  contractIds,
  initialSelected,
  pdfPfad,
  bereitsZugestellt,
  onVersendet,
  vorVersand,
  gesperrt = false,
  onSendetAenderung,
  onZugestellt,
}: VersorgerAbmeldungProps) => {
  const [versorger, setVersorger] = useState<VersorgerEintrag[]>([]);
  const [auswahl, setAuswahl] = useState<Set<string>>(new Set());
  const [texte, setTexte] = useState<Record<string, string>>({});
  const [betreffe, setBetreffe] = useState<Record<string, string>>({});
  const [textOffen, setTextOffen] = useState<Set<string>>(new Set());
  const [kopiert, setKopiert] = useState<string | null>(null);
  const [ladezustand, setLadezustand] = useState<Ladezustand>("laedt");
  // Zählt hoch bei „Erneut laden“ — sonst wird nur beim Einhängen geladen
  const [ladeVersuch, setLadeVersuch] = useState(0);
  const [sendet, setSendet] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ gesendet: string[]; ohneAnhang: boolean; anhangHinweis: string | null } | null>(null);
  const [fehler, setFehler] = useState<Record<string, string>>({});
  const [unklar, setUnklar] = useState<Set<string>>(new Set());
  // Sperre gegen einen zweiten Tipp, bevor `sendet` gerendert ist (auch während der Rückfrage)
  const laeuft = useRef(false);
  const [zugestellt, setZugestellt] = useState<Record<string, string[]>>(() => ({ ...(bereitsZugestellt ?? {}) }));

  const datum = format(uebergabeDatum, "dd.MM.yyyy", { locale: de });
  const aktion = isEinzug ? "Einzug" : "Auszug";
  const vorgang = isEinzug ? "Anmeldung" : "Abmeldung";

  // Texte und Vorauswahl entstehen aus den Angaben beim Laden. Über die Ref statt als Abhängigkeit: Ein neuer
  // Versandstand von außen (nachträglicher Versand lädt nach jedem Versand neu) verwarf sonst bearbeitete Texte.
  const angaben = useRef({ isEinzug, datum, adresse, einheitBezeichnung, mieterName, zaehlerstaende, bereitsZugestellt, initialSelected });
  angaben.current = { isEinzug, datum, adresse, einheitBezeichnung, mieterName, zaehlerstaende, bereitsZugestellt, initialSelected };

  // Aktueller Stand für Effekte und das Senden nach der Rückfrage (dort wäre der Stand des letzten Renderns veraltet)
  const zugestelltJetzt = useRef(zugestellt);
  zugestelltJetzt.current = zugestellt;
  const unklarJetzt = useRef(unklar);
  unklarJetzt.current = unklar;
  const gesperrtJetzt = useRef(gesperrt);
  gesperrtJetzt.current = gesperrt;

  // Geladen wird beim Einhängen und nach „Erneut laden“
  useEffect(() => {
    if (!immobilieId) return;
    let abgebrochen = false;
    const laden = async () => {
      setLadezustand("laedt");
      // Ein Ladefehler ist kein „keine Versorger hinterlegt“ (19.10.2026)
      const { data, error } = await supabase
        .from("immobilien")
        .select("versorger_strom_name, versorger_strom_email, versorger_gas_name, versorger_gas_email, versorger_wasser_name, versorger_wasser_email")
        .eq("id", immobilieId)
        .maybeSingle();
      if (abgebrochen) return;
      // Kein Objekt (gelöscht oder nicht lesbar) ist ebenfalls ein Fehler, kein „keine Versorger hinterlegt“
      if (error || !data) {
        setLadezustand("fehler");
        return;
      }
      const a = angaben.current;
      const liste = versorgerAusObjekt(data);
      setVersorger(liste);
      // Aus dem zusammengeführten Stand, nicht aus dem Prop: „Erneut laden“ wählte sonst gerade Benachrichtigte oder
      // als unklar Abgewählte wieder an — und eine Auswahl aus einem alten Entwurf kennt den Versandstand gar nicht
      const schon = zugestelltJetzt.current;
      const vorauswahl = versorgerVorauswahl(liste, schon, a.initialSelected);
      setAuswahl(
        new Set(liste.filter((v) => vorauswahl.has(v.typ) && !vollZugestellt(v, schon[v.typ]) && !unklarJetzt.current.has(v.typ)).map((v): string => v.typ))
      );
      const neueTexte: Record<string, string> = {};
      const neueBetreffe: Record<string, string> = {};
      for (const v of liste) {
        const mail = versorgerMail(v, { ...a, zaehlerstand: a.zaehlerstaende[v.typ] });
        neueBetreffe[v.typ] = mail.betreff;
        neueTexte[v.typ] = mail.text;
      }
      setTexte(neueTexte);
      setBetreffe(neueBetreffe);
      setLadezustand("fertig");
    };
    laden().catch(() => {
      if (!abgebrochen) setLadezustand("fehler");
    });
    return () => {
      abgebrochen = true;
    };
  }, [immobilieId, ladeVersuch]);

  // Den Eltern melden, solange gesendet wird (sie sperren dann das Schließen) — ausgehängt heißt: nicht mehr
  const rueckmeldung = useRef({ onSendetAenderung, onZugestellt });
  rueckmeldung.current = { onSendetAenderung, onZugestellt };
  useEffect(() => () => {
    if (laeuft.current) rueckmeldung.current.onSendetAenderung?.(false);
  }, []);
  useEffect(() => {
    rueckmeldung.current.onZugestellt?.(zugestellt);
  }, [zugestellt]);

  // Neuer Versandstand von außen: Zustellungen übernehmen; wer dadurch alles hat, wird abgewählt.
  // Bis zum Review vom 17.12.2026 galt nur der Stand beim Einhängen — ein veralteter Stand ließ doppelt senden.
  const versorgerJetzt = useRef(versorger);
  versorgerJetzt.current = versorger;
  useEffect(() => {
    const vorher = zugestelltJetzt.current;
    const neu = zustellungenZusammenfuehren(vorher, bereitsZugestellt);
    if (!neu) return;
    setZugestellt(neu);
    const jetztErledigt = versorgerJetzt.current.filter((v) => vollZugestellt(v, neu[v.typ]) && !vollZugestellt(v, vorher[v.typ])).map((v): string => v.typ);
    if (jetztErledigt.length > 0) setAuswahl((a) => new Set([...a].filter((typ) => !jetztErledigt.includes(typ))));
  }, [bereitsZugestellt]);

  const zeilen = useMemo(() => versorgerZeilen(versorger, auswahl, zugestellt, fehler, unklar), [versorger, auswahl, zugestellt, fehler, unklar]);
  const zeilenJetzt = useRef(zeilen);
  zeilenJetzt.current = zeilen;
  const gewaehlt = zeilen.filter((z) => z.ausgewaehlt);

  const textUmschalten = (typ: string) =>
    setTextOffen((vorher) => {
      const neu = new Set(vorher);
      if (neu.has(typ)) neu.delete(typ);
      else neu.add(typ);
      return neu;
    });

  const kopieren = async (v: VersorgerZeile) => {
    try {
      await navigator.clipboard.writeText(`An: ${v.email}\nBetreff: ${betreffe[v.typ] || ""}\n\n${texte[v.typ] || ""}`);
    } catch {
      return;
    }
    setKopiert(v.typ);
    setTimeout(() => setKopiert(null), 2000);
  };

  const senden = async () => {
    if (gewaehlt.length === 0 || sendet || gesperrt || laeuft.current) return;
    laeuft.current = true;
    let gemeldet = false;
    try {
      if (vorVersand && !(await vorVersand())) return;
      // Während der Rückfrage kann ein neuer Versandstand gekommen sein (Neuladen beim Fensterfokus): neu lesen
      const auswahlJetzt = zeilenJetzt.current.filter((z) => z.ausgewaehlt);
      if (auswahlJetzt.length === 0 || gesperrtJetzt.current) return;
      setSendet(true);
      rueckmeldung.current.onSendetAenderung?.(true);
      gemeldet = true;
      setErgebnis(null);
      const gesendetLabels: string[] = [];
      const gesendetTypen: string[] = [];
      const unklareTypen: string[] = [];
      const gruende: Record<string, string> = {};
      let ohneAnhang = false;
      let anhangHinweis: string | null = null;
      for (const v of auswahlJetzt) {
        // Ein Feld kann mehrere Adressen tragen („a@x.de, b@y.de“); wer sie schon hat, bekommt sie nicht noch einmal
        const adressen = versandAdressen(v, zugestelltJetzt.current[v.typ]);
        let ausgang: ReturnType<typeof versorgerAusgang>;
        try {
          const antwort = await uebergabeMailSenden({
            recipients: adressen.map((email) => ({ mieterId: v.typ, email, name: v.name || v.label })),
            subject: betreffe[v.typ] || `${aktion}smeldung`,
            body: texte[v.typ] || "",
            contractIds,
            uebergabeDatum: format(uebergabeDatum, "yyyy-MM-dd"),
            pdfPath: pdfPfad,
          });
          // Den Grund zeigen: Bis zum 23.10.2026 hieß es nur „konnte nicht versendet werden“
          ausgang = versorgerAusgang(antwort, adressen, antwort.art === "offen" ? offenText(antwort) : "");
        } catch (e) {
          // uebergabeMailSenden fängt Netzfehler selbst ab — was hier ankommt, ist unbekannt: nicht als „nichts ging raus“ werten
          ausgang = { status: "unklar", gesendet: [], text: e instanceof Error ? e.message : "Versand unterbrochen — bitte im Mail-Protokoll nachsehen", ohneAnhang: false, anhangHinweis: null };
        }
        if (ausgang.gesendet.length > 0) setZugestellt((vorher) => ({ ...vorher, [v.typ]: [...(vorher[v.typ] ?? []), ...ausgang.gesendet] }));
        // Ab 20 MB ohne Protokoll, mit Hinweis in der Mail. Der Versorger gilt trotzdem als benachrichtigt:
        // Er braucht die Zählerstände, und die stehen im Text (Abnahmeprüfung 30.11.2026)
        if (ausgang.ohneAnhang) ohneAnhang = true;
        if (ausgang.anhangHinweis) anhangHinweis = ausgang.anhangHinweis;
        // Teilversand ist kein Erfolg: Der Versorger bleibt offen, bis jede Adresse die Mail hat
        if (ausgang.status === "ok") {
          gesendetLabels.push(v.label);
          gesendetTypen.push(v.typ);
        } else {
          gruende[v.typ] = ausgang.text ?? "Versand fehlgeschlagen";
          if (ausgang.status === "unklar") unklareTypen.push(v.typ);
        }
      }
      setFehler((vorher) => {
        const neu = { ...vorher, ...gruende };
        for (const typ of gesendetTypen) delete neu[typ];
        return neu;
      });
      setUnklar((vorher) => {
        const neu = new Set([...vorher].filter((typ) => !(typ in gruende) && !gesendetTypen.includes(typ)));
        for (const typ of unklareTypen) neu.add(typ);
        return neu;
      });
      setErgebnis({ gesendet: gesendetLabels, ohneAnhang, anhangHinweis });
      // Abwählen: Benachrichtigte, sonst ginge ein zweiter Tipp auf „Senden“ auch an sie. Unklare ebenso —
      // ein neuer Versuch soll eine bewusste Wahl sein, nachdem das Mail-Protokoll geprüft ist (Review 17.12.2026)
      const abwaehlen = [...gesendetTypen, ...unklareTypen];
      if (abwaehlen.length > 0) setAuswahl((vorher) => new Set([...vorher].filter((typ) => !abwaehlen.includes(typ))));
      if (gesendetTypen.length > 0) onVersendet?.(gesendetTypen);
    } finally {
      laeuft.current = false;
      setSendet(false);
      // Nur ein gemeldeter Beginn bekommt ein Ende: Ein Abbruch in der Rückfrage löste sonst ein Neuladen aus
      if (gemeldet) rueckmeldung.current.onSendetAenderung?.(false);
    }
  };

  const textBereich = (typ: VersorgerTyp) => {
    const z = zeilen.find((x) => x.typ === typ);
    if (!z) return null;
    return (
      <div className="space-y-3">
        <div>
          <Label htmlFor={`versorger-betreff-${typ}`} className="text-xs text-muted-foreground">Betreff</Label>
          {/* text-base auf dem Handy: Unter 16 px zoomt iOS Safari beim Antippen in die Seite */}
          <Input
            id={`versorger-betreff-${typ}`}
            value={betreffe[typ] || ""}
            onChange={(e) => setBetreffe((vorher) => ({ ...vorher, [typ]: e.target.value }))}
            disabled={sendet}
            className="mt-1 h-10 text-base sm:text-sm"
          />
        </div>
        <div>
          <Label htmlFor={`versorger-text-${typ}`} className="text-xs text-muted-foreground">Nachricht</Label>
          <Textarea
            id={`versorger-text-${typ}`}
            value={texte[typ] || ""}
            onChange={(e) => setTexte((vorher) => ({ ...vorher, [typ]: e.target.value }))}
            disabled={sendet}
            className="mt-1 min-h-[220px] text-base sm:text-sm"
          />
        </div>
        <Button variant="ghost" size="sm" onClick={() => void kopieren(z)} className="h-9 gap-1.5 text-xs">
          {kopiert === typ ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {kopiert === typ ? "Kopiert" : "In Zwischenablage kopieren"}
        </Button>
      </div>
    );
  };

  let inhalt: React.ReactNode;
  if (ladezustand === "fehler") {
    inhalt = (
      <div role="alert" className="space-y-2">
        <p className="flex items-start gap-1.5 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Die Versorgerdaten konnten nicht geladen werden.
        </p>
        <Button variant="outline" size="sm" onClick={() => setLadeVersuch((v) => v + 1)} className="h-9">
          <RotateCcw className="h-4 w-4" />
          Erneut laden
        </Button>
      </div>
    );
  } else if (ladezustand !== "fertig") {
    inhalt = (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Versorger werden geladen …
      </p>
    );
  } else if (versorger.length === 0) {
    inhalt = <p className="text-sm text-muted-foreground">Für dieses Objekt sind keine Versorger hinterlegt (Objekt → Versorger).</p>;
  } else {
    const erneut = gewaehlt.length > 0 && gewaehlt.every((z) => z.erledigt);
    inhalt = (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Angehakt sind alle, die noch nichts zum {aktion} haben. Zeile antippen zum Ab- oder Anwählen.
        </p>
        <VersorgerZeilenListe
          zeilen={zeilen}
          gesperrt={sendet || gesperrt}
          onUmschalten={(z) => setAuswahl((vorher) => auswahlUmschalten(vorher, z))}
          textOffen={textOffen}
          onTextUmschalten={textUmschalten}
          textBereich={textBereich}
        />
        {ergebnis && ergebnis.gesendet.length > 0 && (
          <div role="status" className="flex items-start gap-2 rounded-lg border border-success/40 bg-success/10 p-3 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <span>Benachrichtigt: {ergebnis.gesendet.join(", ")}</span>
          </div>
        )}
        {ergebnis && ergebnis.gesendet.length > 0 && ergebnis.anhangHinweis && (
          <div
            role="status"
            className={cn(
              "flex items-start gap-2 rounded-lg border p-3 text-sm",
              ergebnis.ohneAnhang ? "border-destructive/40 bg-destructive/10" : "border-warning/40 bg-warning/10"
            )}
          >
            <AlertTriangle className={cn("mt-0.5 h-4 w-4 shrink-0", ergebnis.ohneAnhang ? "text-destructive" : "text-warning")} />
            <span className="space-y-1">
              {ergebnis.ohneAnhang && <span className="block font-medium">Ohne Protokoll versendet — die Zählerstände stehen im Text</span>}
              <span className="block">{ergebnis.anhangHinweis}</span>
            </span>
          </div>
        )}
        {ergebnis && zeilen.some((z) => z.fehler && !z.unklar) && (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            Nicht alle Versorger wurden benachrichtigt. Der Grund steht an der Zeile; zum neuen Versuch angehakt lassen und erneut senden.
          </p>
        )}
        {ergebnis && zeilen.some((z) => z.unklar && !z.ausgewaehlt) && (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            Bei mindestens einem Versorger ist unklar, ob die Mail ankam. Er ist abgewählt: erst im Mail-Protokoll nachsehen, dann bei Bedarf wieder anhaken und senden.
          </p>
        )}
        <Button onClick={() => void senden()} disabled={sendet || gesperrt || gewaehlt.length === 0} className="h-11 w-full touch-manipulation">
          {sendet ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Wird gesendet …
            </>
          ) : (
            <>
              <Send className="h-4 w-4" />
              {sendenText(gewaehlt.length, erneut)}
            </>
          )}
        </Button>
      </div>
    );
  }

  return (
    <section id="uebergabe-versorger" aria-labelledby="uebergabe-versorger-titel" className="space-y-3 rounded-lg border p-4">
      <div className="flex items-start gap-3">
        <Zap className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <p id="uebergabe-versorger-titel" className="font-medium">
            Versorger {vorgang}
          </p>
          <p className="text-xs text-muted-foreground">
            {vorgang} zum {datum} per E-Mail, mit Zählerstand und Protokoll
          </p>
        </div>
      </div>
      {inhalt}
    </section>
  );
};
