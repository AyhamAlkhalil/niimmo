import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useUserRole } from "@/hooks/useUserRole";
import {
  frueherenZaehlerNachtragen, useZaehler, zaehlerFehlerText, zaehlernummerKorrigieren, zaehlerwechselZuruecknehmen, zaehlerWechseln, type BetroffeneAblesung,
} from "@/lib/zaehler";
import { zaehlerAnsichtenAktualisieren, type ZaehlerOrt } from "@/lib/zaehlerAblesung";
import { ZAEHLERNUMMER_MAX } from "@/utils/uebergabeSpeicherung";
import { deuteZaehlernummer, normalisiereZaehlernummer, pruefeWechsel, zaehlerReihenfolge, type Zaehler } from "@/utils/zaehler";
import { istGueltigeZaehlerstandEingabe, parseZaehlerstand, zaehlerstandAnzeige } from "@/utils/zaehlerstandUtils";
import { datumText, zaehlerMasseinheit, zaehlerTypName, zaehlerZeitraumText } from "./zaehlerDarstellung";

type Vorgang = "berichtigen" | "wechsel" | "nachtrag" | "zuruecknehmen";

interface ZaehlerDialogProps {
  ort: ZaehlerOrt;
  typ: string;
  /** Ein bestimmter Zähler (Historie); sonst der eingebaute */
  zaehlerId?: string;
  onClose: () => void;
  /** Nach dem Speichern, wenn alle Ansichten neu geladen sind */
  onGeaendert?: () => void;
}

/**
 * Nummer berichtigen oder Zählerwechsel — zwei verschiedene Vorgänge, die bis zum 23.12.2026 dasselbe Textfeld waren.
 * Wer nach einem Wechsel die neue Nummer eintrug, hängte die alten Stände an sie; wer einen alten Stand nachtrug,
 * überschrieb die Nummer des eingebauten Zählers (Kundenmeldungen Dezember 2026, 15 Zählerplätze).
 */
export const ZaehlerDialog = (props: ZaehlerDialogProps) => {
  const { data, isLoading, error, refetch } = useZaehler(props.ort);
  const amPlatz = (data?.zaehler ?? []).filter((z) => z.zaehler_typ === props.typ);
  const zaehler = props.zaehlerId ? amPlatz.find((z) => z.id === props.zaehlerId) : amPlatz.find((z) => z.status === "eingebaut");

  return (
    <Dialog open onOpenChange={(offen) => !offen && props.onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{zaehlerTypName(props.typ)}zähler</DialogTitle>
          <DialogDescription>{zaehler ? `Nr. ${zaehler.nummer ?? "nicht erfasst"} · ${zaehlerZeitraumText(zaehler)}` : "Nummer berichtigen oder Zählerwechsel erfassen"}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error || !zaehler ? (
          <div className="space-y-3 py-4 text-sm">
            <p className="text-destructive">{error ? "Der Zähler konnte nicht geladen werden." : "Den Zähler gibt es nicht mehr. Bitte die Seite neu laden."}</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Erneut laden</Button>
          </div>
        ) : (
          <ZaehlerFormular key={zaehler.id} {...props} zaehler={zaehler} amPlatz={amPlatz} ablesungen={data!.ablesungen.filter((a) => a.zaehler_typ === props.typ)} />
        )}
      </DialogContent>
    </Dialog>
  );
};

const Feld = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => (
  <div className="space-y-1.5">
    <Label htmlFor={id} className="text-sm">{label}</Label>
    {children}
  </div>
);

const Hinweis = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-1.5 text-sm text-warning">
    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
    <span>{children}</span>
  </p>
);

const ZaehlerFormular = ({
  typ, zaehler, amPlatz, ablesungen, onClose, onGeaendert,
}: ZaehlerDialogProps & { zaehler: Zaehler; amPlatz: Zaehler[]; ablesungen: NonNullable<ReturnType<typeof useZaehler>["data"]>["ablesungen"] }) => {
  const queryClient = useQueryClient();
  const { isAdmin } = useUserRole();
  const heute = format(new Date(), "yyyy-MM-dd");
  const einheit = zaehlerMasseinheit(typ);
  const eingebaut = zaehler.status === "eingebaut";

  const [vorgang, setVorgang] = useState<Vorgang>("berichtigen");
  const [nummer, setNummer] = useState(zaehler.nummer ?? "");
  const [neueNummer, setNeueNummer] = useState("");
  const [datum, setDatum] = useState("");
  const [ausbaustand, setAusbaustand] = useState("");
  const [einbaustand, setEinbaustand] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  /** Rückfrage der Datenbank: Nummer gibt es schon, oder Ablesungen liegen auf der falschen Seite des Wechsels */
  const [konflikt, setKonflikt] = useState<{ text: string; ablesungen?: BetroffeneAblesung[]; knopf: string } | null>(null);

  const vorgaenger = zaehlerReihenfolge(amPlatz, ablesungen).at(-2);
  const optionen: Array<{ wert: Vorgang; titel: string; text: string }> = [
    { wert: "berichtigen", titel: "Nummer berichtigen", text: "Derselbe Zähler, die Nummer war falsch oder anders geschrieben. Gilt in Übersicht und Historie." },
    ...(eingebaut ? [{ wert: "wechsel" as const, titel: "Zähler wurde gewechselt", text: "Ein neues Gerät. Die bisherigen Stände bleiben beim alten Zähler." }] : []),
    ...(eingebaut && isAdmin ? [{ wert: "nachtrag" as const, titel: "Früheren Zähler nachtragen", text: "Vor diesem war hier ein anderer Zähler, der noch fehlt." }] : []),
    ...(eingebaut && isAdmin && vorgaenger ? [{ wert: "zuruecknehmen" as const, titel: "Zählerwechsel zurücknehmen", text: `Der Wechsel wurde irrtümlich erfasst. Nr. ${vorgaenger.nummer ?? "ohne Nummer"} ist wieder eingebaut.` }] : []),
  ];

  const deutung = deuteZaehlernummer(nummer, zaehler, amPlatz);
  const staendeLesbar = istGueltigeZaehlerstandEingabe(ausbaustand) && istGueltigeZaehlerstandEingabe(einbaustand);
  const eingabe = { neueNummer, datum, ausbaustand: parseZaehlerstand(ausbaustand), einbaustand: parseZaehlerstand(einbaustand) };
  const pruefung = vorgang === "wechsel" ? pruefeWechsel(eingabe, zaehler, amPlatz, ablesungen, heute) : { fehler: [], hinweise: [] };
  const begonnen = neueNummer.trim() !== "" || datum !== "";
  const nachtragFehler =
    vorgang !== "nachtrag" ? null
    : normalisiereZaehlernummer(neueNummer) === null ? "Nummer des früheren Zählers fehlt."
    : datum > heute ? "Der Ausbau liegt in der Zukunft."
    : ausbaustand.trim() && !datum ? "Zum Ausbaustand gehört der Tag des Ausbaus."
    : null;
  const gesperrt =
    laeuft || !staendeLesbar ||
    (vorgang === "berichtigen" && (deutung.art === "gleich" || normalisiereZaehlernummer(nummer) === null)) ||
    (vorgang === "wechsel" && pruefung.fehler.length > 0) || nachtragFehler !== null;

  const waehle = (wert: string) => {
    setVorgang(wert as Vorgang);
    setFehler(null);
    setKonflikt(null);
  };
  // Eine Rückfrage gilt nur für die Eingaben, zu denen sie kam
  const aendere = (setze: (wert: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setze(e.target.value);
    setFehler(null);
    setKonflikt(null);
  };

  const speichern = async (bestaetigt: boolean) => {
    setLaeuft(true);
    setFehler(null);
    try {
      let meldung: string;
      if (vorgang === "berichtigen") {
        const r = await zaehlernummerKorrigieren(zaehler.id, nummer, bestaetigt);
        if ("konflikt" in r) {
          setKonflikt(
            isAdmin
              ? { text: `Nr. ${r.nummer} ist hier schon als eigener Zähler mit ${r.ablesungen} Ablesung(en) erfasst. Ist es dasselbe Gerät, werden beide zusammengeführt; alle Ablesungen bleiben erhalten.`, knopf: "Zusammenführen" }
              : { text: `Nr. ${r.nummer} ist hier schon als eigener Zähler erfasst. Zusammenführen kann das nur die Verwaltung.`, knopf: "" }
          );
          return;
        }
        meldung = "Zählernummer berichtigt";
      } else if (vorgang === "wechsel") {
        const r = await zaehlerWechseln({ zaehlerId: zaehler.id, ...eingabe, spaetereUmhaengen: bestaetigt });
        if ("konflikt" in r) {
          setKonflikt({
            text: isAdmin ? "Diese Ablesungen liegen nach dem Wechseltag und gehören dann zum neuen Zähler:" : "Diese Ablesungen liegen nach dem Wechseltag. Umhängen kann sie nur die Verwaltung:",
            ablesungen: r.ablesungen, knopf: isAdmin ? "Wechsel speichern und umhängen" : "",
          });
          return;
        }
        meldung = "Zählerwechsel gespeichert";
      } else if (vorgang === "nachtrag") {
        const r = await frueherenZaehlerNachtragen({ zaehlerId: zaehler.id, nummer: neueNummer, ausgebautAm: datum || null, ausbaustand: eingabe.ausbaustand, aeltereUmhaengen: bestaetigt });
        if ("konflikt" in r) {
          setKonflikt({ text: "Diese Ablesungen liegen vor dem Ausbautag und gehören dann zum früheren Zähler:", ablesungen: r.ablesungen, knopf: "Nachtragen und umhängen" });
          return;
        }
        meldung = "Früherer Zähler nachgetragen";
      } else {
        await zaehlerwechselZuruecknehmen(zaehler.id);
        meldung = "Zählerwechsel zurückgenommen";
      }
      await zaehlerAnsichtenAktualisieren(queryClient);
      toast.success(meldung);
      onGeaendert?.();
      onClose();
    } catch (f) {
      setFehler(zaehlerFehlerText(f));
    } finally {
      setLaeuft(false);
    }
  };

  const standFeld = (id: string, label: string, wert: string, setze: (wert: string) => void) => (
    <Feld id={id} label={label}>
      <div className="relative">
        <Input id={id} type="text" inputMode="decimal" autoComplete="off" value={wert} onChange={aendere(setze)} aria-invalid={!istGueltigeZaehlerstandEingabe(wert) || undefined} className="pr-12 tabular-nums" />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{einheit}</span>
      </div>
      {!istGueltigeZaehlerstandEingabe(wert) && <p className="text-sm text-destructive">Nicht als Zahl lesbar.</p>}
    </Feld>
  );
  const nummerFeld = (label: string, wert: string, setze: (wert: string) => void) => (
    <Feld id="zaehler-nummer" label={label}>
      <Input id="zaehler-nummer" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={ZAEHLERNUMMER_MAX} value={wert} onChange={aendere(setze)} className="tabular-nums" />
    </Feld>
  );
  const anzahlAblesungen = ablesungen.filter((a) => a.zaehler_id === zaehler.id).length;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!gesperrt && !konflikt) void speichern(false);
      }}
    >
      {optionen.length > 1 && (
        <RadioGroup value={vorgang} onValueChange={waehle} className="gap-2" aria-label="Was hat sich geändert?">
          {optionen.map((o) => (
            <Label key={o.wert} htmlFor={`vorgang-${o.wert}`} className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal has-[[data-state=checked]]:border-foreground">
              <RadioGroupItem id={`vorgang-${o.wert}`} value={o.wert} className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">{o.titel}</span>
                <span className="block text-sm text-muted-foreground">{o.text}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
      )}

      {vorgang === "berichtigen" && (
        <div className="space-y-2">
          {nummerFeld("Richtige Nummer", nummer, setNummer)}
          {deutung.art === "neu" && !deutung.aehnlich && zaehler.nummer && eingebaut && (
            <Hinweis>Die Nummer ist ganz anders als bisher. Ist ein neues Gerät eingebaut, bitte „Zähler wurde gewechselt“ wählen.</Hinweis>
          )}
          {deutung.art !== "gleich" && deutung.art !== "bekannt" && anzahlAblesungen > 0 && (
            <p className="text-sm text-muted-foreground">Gilt auch für {anzahlAblesungen === 1 ? "die vorhandene Ablesung" : `alle ${anzahlAblesungen} Ablesungen`} dieses Zählers.</p>
          )}
        </div>
      )}

      {vorgang === "wechsel" && (
        <div className="space-y-4">
          {nummerFeld("Nummer des neuen Zählers", neueNummer, setNeueNummer)}
          <Feld id="wechsel-datum" label="Tag des Zählerwechsels">
            <Input id="wechsel-datum" type="date" max={heute} value={datum} onChange={aendere(setDatum)} />
          </Feld>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {standFeld("ausbaustand", "Letzter Stand alter Zähler", ausbaustand, setAusbaustand)}
            {standFeld("einbaustand", "Erster Stand neuer Zähler", einbaustand, setEinbaustand)}
          </div>
          {begonnen && pruefung.fehler.map((f) => <p key={f} className="text-sm text-destructive">{f}</p>)}
          {begonnen && pruefung.hinweise.map((h) => <Hinweis key={h}>{h}</Hinweis>)}
        </div>
      )}

      {vorgang === "nachtrag" && (
        <div className="space-y-4">
          {nummerFeld("Nummer des früheren Zählers", neueNummer, setNeueNummer)}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Feld id="nachtrag-datum" label="Ausgebaut am (falls bekannt)">
              <Input id="nachtrag-datum" type="date" max={heute} value={datum} onChange={aendere(setDatum)} />
            </Feld>
            {standFeld("ausbaustand", "Letzter Stand (falls bekannt)", ausbaustand, setAusbaustand)}
          </div>
          {begonnen && nachtragFehler && <p className="text-sm text-destructive">{nachtragFehler}</p>}
          {begonnen && !datum && <p className="text-sm text-muted-foreground">Ohne Tag bleibt der Zeitpunkt des Wechsels offen. Die alten Stände danach in der Historie nachtragen.</p>}
        </div>
      )}

      {vorgang === "zuruecknehmen" && (
        <p className="text-sm text-muted-foreground">Der Einbaustand von Nr. {zaehler.nummer ?? "ohne Nummer"} wird entfernt. Der Ausbaustand des vorigen Zählers bleibt als gewöhnliche Ablesung stehen.</p>
      )}

      {konflikt && (
        <div className="space-y-2 rounded-md border border-warning/40 p-3 text-sm" role="alert">
          <p>{konflikt.text}</p>
          {konflikt.ablesungen && (
            <ul className="space-y-0.5 tabular-nums text-muted-foreground">
              {konflikt.ablesungen.map((a) => <li key={a.id}>{datumText(a.datum)} · {zaehlerstandAnzeige(a.stand)} {einheit}</li>)}
            </ul>
          )}
        </div>
      )}
      {fehler && <p className="text-sm text-destructive" role="alert">{fehler}</p>}

      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={laeuft}>Abbrechen</Button>
        {konflikt ? (
          konflikt.knopf && (
            <Button type="button" onClick={() => void speichern(true)} disabled={laeuft}>
              {laeuft && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {konflikt.knopf}
            </Button>
          )
        ) : (
          <Button type="submit" disabled={gesperrt}>
            {laeuft && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {vorgang === "zuruecknehmen" ? "Zurücknehmen" : "Speichern"}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
};
