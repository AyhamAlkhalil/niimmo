import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { vertragszaehlerstandSpeichern, zaehlerFehlerText, type ZaehlerAmOrt } from "@/lib/zaehler";
import { zaehlerAnsichtenAktualisieren } from "@/lib/zaehlerAblesung";
import { zaehlerAmTag, zaehlerReihenfolge, type Vertragsstand } from "@/utils/zaehler";
import { istGueltigeZaehlerstandEingabe, parseZaehlerstand } from "@/utils/zaehlerstandUtils";
import { datumText, zaehlerMasseinheit, zaehlerTypName, zaehlerZeitraumText } from "../zaehler/zaehlerDarstellung";

interface VertragszaehlerstandDialogProps {
  vertragId: string;
  typ: string;
  anlass: "einzug" | "auszug";
  stand: Vertragsstand;
  daten: ZaehlerAmOrt;
  /** Mietbeginn bzw. Vertragsende, nur zur Orientierung — nie als Ablesedatum vorbelegt */
  vertragstag: string | null;
  onClose: () => void;
}

/**
 * Ein- oder Auszugsstand mit Ablesetag und Zähler. Bis zum 23.12.2026 fragte die Vertragsansicht nur den Stand ab und
 * datierte ihn in der Historie auf den Mietbeginn — auch wenn die Übergabe Wochen später war (Kundenfall: Mietbeginn
 * 15.03., Übergabe 17.04.).
 */
export const VertragszaehlerstandDialog = ({ vertragId, typ, anlass, stand: bisher, daten, vertragstag, onClose }: VertragszaehlerstandDialogProps) => {
  const queryClient = useQueryClient();
  const heute = format(new Date(), "yyyy-MM-dd");
  const vorhanden = bisher.art === "ablesung" ? bisher.ablesung : null;
  const [stand, setStand] = useState(bisher.art === "fehlt" ? "" : String(bisher.stand).replace(".", ","));
  const [datum, setDatum] = useState(vorhanden?.datum.slice(0, 10) ?? "");
  const [gewaehlt, setGewaehlt] = useState<string | null>(vorhanden?.zaehler_id ?? null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const amPlatz = zaehlerReihenfolge(daten.zaehler.filter((z) => z.zaehler_typ === typ), daten.ablesungen);
  const kandidaten = datum ? zaehlerAmTag(amPlatz, daten.ablesungen, datum) : [];
  // Genau einer war an dem Tag eingebaut: Dann steht er fest. Am Wechseltag oder in einer Lücke entscheidet der Mensch.
  const auswahl = kandidaten.length > 0 ? kandidaten : amPlatz;
  // Eine frühere Wahl gilt nur, solange sie am eingetragenen Tag noch in Frage kommt
  const zaehlerId = kandidaten.length === 1 ? kandidaten[0].id : auswahl.some((z) => z.id === gewaehlt) ? gewaehlt : null;
  const zahl = parseZaehlerstand(stand);
  const lesbar = istGueltigeZaehlerstandEingabe(stand);
  const bereit = zahl !== null && !!datum && datum <= heute && (amPlatz.length <= 1 || !!zaehlerId);
  const name = `${zaehlerTypName(typ)} bei ${anlass === "einzug" ? "Einzug" : "Auszug"}`;

  const ausfuehren = async (neu: number | null) => {
    setLaeuft(true);
    setFehler(null);
    try {
      await vertragszaehlerstandSpeichern({ vertragId, typ, anlass, stand: neu, datum: neu === null ? null : datum, zaehlerId: neu === null ? null : zaehlerId });
      await zaehlerAnsichtenAktualisieren(queryClient);
      toast.success(neu === null ? "Vom Vertrag entfernt, eine Ablesung bleibt in der Historie" : "Zählerstand gespeichert");
      onClose();
    } catch (f) {
      setFehler(zaehlerFehlerText(f));
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <Dialog open onOpenChange={(offen) => !offen && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>
            {vertragstag ? `${anlass === "einzug" ? "Mietbeginn" : "Vertragsende"} ist der ${datumText(vertragstag)}. ` : ""}
            Einzutragen ist der Tag, an dem abgelesen wurde, meist der Tag der Übergabe.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (bereit && !laeuft) void ausfuehren(zahl); }}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="vertragsstand">Stand</Label>
              <div className="relative">
                <Input id="vertragsstand" type="text" inputMode="decimal" autoComplete="off" value={stand} onChange={(e) => setStand(e.target.value)} aria-invalid={!lesbar || undefined} className="pr-12 tabular-nums" />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{zaehlerMasseinheit(typ)}</span>
              </div>
              {!lesbar && <p className="text-sm text-destructive">Nicht als Zahl lesbar.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vertragsstand-datum">Abgelesen am</Label>
              <Input id="vertragsstand-datum" type="date" max={heute} value={datum} onChange={(e) => setDatum(e.target.value)} />
              {datum > heute && <p className="text-sm text-destructive">Das Datum liegt in der Zukunft.</p>}
            </div>
          </div>
          {amPlatz.length > 1 && datum && (
            kandidaten.length === 1 ? (
              <p className="text-sm text-muted-foreground">An diesem Tag war Nr. {kandidaten[0].nummer ?? "ohne Nummer"} eingebaut.</p>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="vertragsstand-zaehler">Zähler</Label>
                <Select value={zaehlerId ?? ""} onValueChange={setGewaehlt}>
                  <SelectTrigger id="vertragsstand-zaehler"><SelectValue placeholder="Welcher Zähler wurde abgelesen?" /></SelectTrigger>
                  <SelectContent>
                    {auswahl.map((z) => (
                      <SelectItem key={z.id} value={z.id}>Nr. {z.nummer ?? "ohne Nummer"} ({zaehlerZeitraumText(z)})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )
          )}
          {vorhanden?.protokoll_pfad && <p className="text-sm text-muted-foreground">Dieser Stand stammt aus dem Übergabeprotokoll vom {datumText(vorhanden.datum)}. Das unterschriebene Protokoll ändert sich nicht.</p>}
          {fehler && <p className="text-sm text-destructive" role="alert">{fehler}</p>}
          <DialogFooter className="gap-2">
            {bisher.art !== "fehlt" && !vorhanden?.protokoll_pfad && (
              <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={laeuft} onClick={() => void ausfuehren(null)}>Entfernen</Button>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={laeuft}>Abbrechen</Button>
            <Button type="submit" disabled={!bereit || laeuft}>
              {laeuft && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Speichern
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
