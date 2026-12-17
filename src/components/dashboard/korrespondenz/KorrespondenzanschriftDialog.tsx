import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useKorrespondenzanschriften } from "@/hooks/useVertragsEmpfaenger";
import {
  ANSCHRIFT_ABFRAGEN,
  entferneAnschrift,
  hinterlegeAnschrift,
  korrigiereAnschrift,
  pruefeAnschriftEingabe,
} from "@/services/korrespondenzanschriftService";
import {
  ANLASS_TEXT,
  anschriftEinzeilig,
  geltendeAnschrift,
  gueltigAbVorschlag,
  kalendertag,
  tagText,
  type AnschriftAnlass,
  type Korrespondenzanschrift,
} from "@/utils/korrespondenzanschrift";
import { AnschriftFormular, LEERE_ANSCHRIFT, alsPostanschrift, ausPostanschrift, type AnschriftWerte } from "./AnschriftFormular";

export interface AnschriftMieter {
  id: string;
  name: string;
  /** Anschrift bei Vertragsschluss (mieter.strasse …) — nur zur Anzeige */
  strasse?: string | null;
  hausnummer?: string | null;
  plz?: string | null;
  ort?: string | null;
}

interface KorrespondenzanschriftDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mieter: AnschriftMieter;
  /** Vertrag, aus dessen Ansicht der Dialog kommt (Herkunft der Anschrift) */
  vertragId: string | null;
  vertragsende: string | null;
  /** Anschrift der Mietsache dieses Vertrags */
  mietsache: readonly string[];
  /** Direkt mit dem Formular für eine neue Anschrift öffnen */
  neuBeimOeffnen?: boolean;
}

type Modus = { art: "liste" } | { art: "neu" } | { art: "korrigieren"; anschrift: Korrespondenzanschrift };

/**
 * Anschriften eines Mieters (17.12.2026): Mietsache und Anschrift bei Vertragsschluss zur Anzeige, darunter die
 * Korrespondenzanschriften mit „gilt ab“. Eine neue Anschrift ist ein neuer Eintrag — frühere bleiben stehen, damit
 * nachvollziehbar bleibt, wohin ein Schreiben damals ging. „Korrigieren“ ist für Tippfehler.
 */
export function KorrespondenzanschriftDialog({
  open,
  onOpenChange,
  mieter,
  vertragId,
  vertragsende,
  mietsache,
  neuBeimOeffnen,
}: KorrespondenzanschriftDialogProps) {
  const queryClient = useQueryClient();
  const { data: anschriften = [], isLoading, isError, refetch } = useKorrespondenzanschriften([mieter.id], open);
  const [modus, setModus] = useState<Modus>({ art: "liste" });
  const [werte, setWerte] = useState<AnschriftWerte>(LEERE_ANSCHRIFT);
  const [gueltigAb, setGueltigAb] = useState("");
  const [bemerkung, setBemerkung] = useState("");
  const [fehler, setFehler] = useState<string[]>([]);
  const [speichert, setSpeichert] = useState(false);
  const [loeschFrage, setLoeschFrage] = useState<string | null>(null);

  const heute = kalendertag();
  const geltend = geltendeAnschrift(anschriften, mieter.id, heute);
  const vertragsschluss = [
    [mieter.strasse, mieter.hausnummer].filter(Boolean).join(" ").trim(),
    [mieter.plz, mieter.ort].filter(Boolean).join(" ").trim(),
  ].filter(Boolean);

  const neu = () => {
    setWerte(LEERE_ANSCHRIFT);
    setGueltigAb(gueltigAbVorschlag(vertragsende));
    setBemerkung("");
    setFehler([]);
    setModus({ art: "neu" });
  };

  useEffect(() => {
    if (!open) return;
    setLoeschFrage(null);
    if (neuBeimOeffnen) neu();
    else setModus({ art: "liste" });
    // Nur beim Öffnen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const korrigieren = (a: Korrespondenzanschrift) => {
    setWerte(ausPostanschrift(a));
    setGueltigAb(a.gueltig_ab.slice(0, 10));
    setBemerkung(a.bemerkung ?? "");
    setFehler([]);
    setModus({ art: "korrigieren", anschrift: a });
  };

  const neuLaden = () => Promise.all(ANSCHRIFT_ABFRAGEN.map((queryKey) => queryClient.invalidateQueries({ queryKey: [...queryKey] })));

  const speichern = async () => {
    const eingabe = { ...alsPostanschrift(werte), gueltig_ab: gueltigAb, bemerkung };
    const pruefung = pruefeAnschriftEingabe(eingabe);
    setFehler(pruefung);
    if (pruefung.length > 0) return;
    setSpeichert(true);
    try {
      if (modus.art === "korrigieren") {
        await korrigiereAnschrift(modus.anschrift.id!, eingabe);
        toast.success("Anschrift korrigiert");
      } else {
        const anlass: AnschriftAnlass = "nachtrag";
        await hinterlegeAnschrift(mieter.id, eingabe, { anlass, mietvertragId: vertragId });
        toast.success("Anschrift hinterlegt", { description: `Gilt ab ${tagText(gueltigAb)} für neue Schreiben.` });
      }
      await neuLaden();
      setModus({ art: "liste" });
    } catch (e) {
      setFehler([e instanceof Error ? e.message : "Die Anschrift konnte nicht gespeichert werden."]);
    } finally {
      setSpeichert(false);
    }
  };

  const entfernen = async (id: string) => {
    setSpeichert(true);
    try {
      await entferneAnschrift(id);
      toast.success("Anschrift entfernt");
      setLoeschFrage(null);
      await neuLaden();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Die Anschrift konnte nicht entfernt werden.");
    } finally {
      setSpeichert(false);
    }
  };

  const zustand = (a: Korrespondenzanschrift) => {
    if (a.gueltig_ab.slice(0, 10) > heute) return <Badge variant="outline" className="text-[10px]">ab {tagText(a.gueltig_ab)}</Badge>;
    if (geltend && a.id === geltend.id) return <Badge variant="outline" className="border-success/40 text-success text-[10px]">gilt jetzt</Badge>;
    return <Badge variant="outline" className="text-muted-foreground text-[10px]">früher</Badge>;
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !speichert && onOpenChange(o)}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Anschriften · {mieter.name}</DialogTitle>
          <DialogDescription>
            Wohin Schreiben an den Mieter gehen. Die Anschrift der Mietsache und die im Mietvertrag bleiben unverändert.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Mietsache</p>
            {mietsache.length > 0 ? mietsache.map((z, i) => <p key={i}>{z}</p>) : <p className="text-muted-foreground">–</p>}
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Bei Vertragsschluss (im Mietvertrag)</p>
            {vertragsschluss.length > 0 ? vertragsschluss.map((z, i) => <p key={i}>{z}</p>) : <p className="text-muted-foreground">–</p>}
          </div>
        </div>

        <div className="space-y-2 border-t pt-3">
          <p className="text-xs font-medium text-muted-foreground">Korrespondenzanschriften</p>
          {isLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Lädt …</div>
          ) : isError ? (
            <div className="text-sm text-destructive" role="alert">
              Die Anschriften konnten nicht geladen werden.{" "}
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => refetch()}>Erneut laden</Button>
            </div>
          ) : anschriften.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Keine hinterlegt — Schreiben gehen an die Mietsache.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {anschriften.map((a) => (
                <li key={a.id} className="rounded-md border border-border/50 px-2.5 py-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {zustand(a)}
                        <span className="text-xs text-muted-foreground">
                          gilt ab {tagText(a.gueltig_ab)} · {ANLASS_TEXT[a.anlass as AnschriftAnlass] ?? a.anlass}
                          {a.kanal === "claude" ? " · über Claude" : ""}
                        </span>
                      </div>
                      <p className="text-sm break-words">{anschriftEinzeilig(a)}</p>
                      {a.bemerkung && <p className="text-xs text-muted-foreground">{a.bemerkung}</p>}
                    </div>
                    {modus.art === "liste" && (
                      <div className="flex shrink-0 gap-1">
                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label="Korrigieren" onClick={() => korrigieren(a)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label="Entfernen" onClick={() => setLoeschFrage(a.id ?? null)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                  {loeschFrage === a.id && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <span>Nur entfernen, wenn sie falsch erfasst ist — eine neue Anschrift bitte neu anlegen.</span>
                      <Button variant="destructive" size="sm" className="h-7" disabled={speichert} onClick={() => entfernen(a.id!)}>Entfernen</Button>
                      <Button variant="ghost" size="sm" className="h-7" onClick={() => setLoeschFrage(null)}>Abbrechen</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {modus.art === "liste" ? (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Schließen</Button>
            <Button onClick={neu} disabled={isError}>
              <Plus className="mr-1 h-4 w-4" /> Neue Anschrift
            </Button>
          </DialogFooter>
        ) : (
          <div className="space-y-3 border-t pt-3">
            <p className="text-sm font-medium">{modus.art === "korrigieren" ? "Anschrift korrigieren" : "Neue Anschrift"}</p>
            <AnschriftFormular id={`anschrift-${mieter.id}`} wert={werte} onChange={setWerte} disabled={speichert} />
            <div className="flex flex-wrap gap-3">
              <div>
                <Label htmlFor={`anschrift-${mieter.id}-ab`} className="text-xs">Gilt ab</Label>
                <Input
                  id={`anschrift-${mieter.id}-ab`}
                  type="date"
                  value={gueltigAb}
                  onChange={(e) => setGueltigAb(e.target.value)}
                  disabled={speichert}
                  className="mt-1 h-9 w-44 text-sm"
                />
              </div>
              <div className="min-w-0 flex-1">
                <Label htmlFor={`anschrift-${mieter.id}-bemerkung`} className="text-xs">Bemerkung <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id={`anschrift-${mieter.id}-bemerkung`}
                  value={bemerkung}
                  onChange={(e) => setBemerkung(e.target.value)}
                  maxLength={500}
                  placeholder="z. B. laut Kündigungsschreiben"
                  disabled={speichert}
                  className="mt-1 h-9 text-sm"
                />
              </div>
            </div>
            {modus.art === "korrigieren" && (
              <p className="text-xs text-muted-foreground">
                Korrigieren ändert diesen Eintrag (Tippfehler). Ist der Mieter erneut umgezogen, bitte eine neue Anschrift anlegen.
                Bereits erstellte Schreiben bleiben, wie sie sind.
              </p>
            )}
            {fehler.length > 0 && (
              <ul className="space-y-0.5 text-sm text-destructive" role="alert">
                {fehler.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setModus({ art: "liste" })} disabled={speichert}>Abbrechen</Button>
              <Button onClick={speichern} disabled={speichert}>
                {speichert && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                Speichern
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
