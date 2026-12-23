import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, FileText, History, Image as ImageIcon, Loader2, Pencil, Plus, ScanLine, Trash2, X } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ablesungKorrigieren, ablesungLoeschen, ablesungNachtragen, useZaehler, zaehlerFehlerText, type AblesungMitBeleg } from "@/lib/zaehler";
import { zaehlerAnsichtenAktualisieren, type ZaehlerOrt } from "@/lib/zaehlerAblesung";
import { dokumentOeffnen } from "@/lib/dokumentOeffnen";
import { ablesungAnlass, ablesungHerkunft, verbrauchGrundText, verbrauchZwischen, zaehlerReihenfolge, type Zaehler } from "@/utils/zaehler";
import { parseZaehlerstand, zaehlerstandAnzeige } from "@/utils/zaehlerstandUtils";
import { ZaehlerDialog } from "./zaehler/ZaehlerDialog";
import { datumText, zaehlerMasseinheit, ZaehlerSymbol, zaehlerTypName, zaehlerZeitraumText } from "./zaehler/zaehlerDarstellung";

interface ZaehlerHistorieProps {
  einheitId?: string;
  immobilieId?: string;
  label?: string;
}

const TYP_REIHENFOLGE = ["kaltwasser", "warmwasser", "wasser", "wasser_2", "strom", "strom_2", "gas", "gas_2"];

const HerkunftBadge = ({ quelle }: { quelle: string | null }) => {
  const anlass = ablesungAnlass(quelle);
  const farbe = anlass === "einzug" ? "border-success/40 text-success" : anlass === "auszug" ? "border-warning/40 text-warning" : "";
  return <Badge variant="outline" className={`px-1 py-0 text-xs ${farbe}`}>{ablesungHerkunft(quelle)}</Badge>;
};

/** Belege zur Ablesung: Protokoll, Foto und ob der Stand aus dem Foto erkannt wurde */
const Belege = ({ entry }: { entry: AblesungMitBeleg }) => {
  const oeffnen = async (pfad: string, was: string) => {
    if (!(await dokumentOeffnen(pfad))) toast.error(`${was} konnte nicht geöffnet werden`);
  };
  const erkannt = entry.erfassung === "foto" || entry.erfassung === "foto_korrigiert";
  if (!entry.protokoll_pfad && !entry.foto_pfad && !erkannt) return null;
  const erkanntText =
    entry.erfassung === "foto_korrigiert"
      ? `Aus dem Foto erkannt${entry.erkannter_stand != null ? ` (${zaehlerstandAnzeige(entry.erkannter_stand)})` : ""}, danach von Hand korrigiert`
      : "Aus dem Foto erkannt";
  return (
    <span className="ml-1 inline-flex items-center gap-0.5 align-middle">
      {erkannt && (
        <span className="inline-flex text-muted-foreground" title={erkanntText} role="img" aria-label={erkanntText}>
          <ScanLine className="h-3 w-3" />
        </span>
      )}
      {entry.protokoll_pfad && (
        <Button type="button" size="sm" variant="ghost" className="h-6 w-6 p-0" title="Übergabeprotokoll öffnen" aria-label={`Übergabeprotokoll vom ${datumText(entry.datum)} öffnen`} onClick={() => oeffnen(entry.protokoll_pfad!, "Protokoll")}>
          <FileText className="h-3 w-3 text-muted-foreground" />
        </Button>
      )}
      {entry.foto_pfad && (
        <Button type="button" size="sm" variant="ghost" className="h-6 w-6 p-0" title="Zählerfoto öffnen" aria-label={`Zählerfoto vom ${datumText(entry.datum)} öffnen`} onClick={() => oeffnen(entry.foto_pfad!, "Foto")}>
          <ImageIcon className="h-3 w-3 text-muted-foreground" />
        </Button>
      )}
    </span>
  );
};

/** Verbrauch seit der vorigen Ablesung desselben Zählers */
const VerbrauchZelle = ({ entry, vorige, zaehler }: { entry: AblesungMitBeleg; vorige: AblesungMitBeleg | undefined; zaehler: Zaehler }) => {
  if (!vorige || entry.stand == null || vorige.stand == null) return <span className="text-muted-foreground">—</span>;
  const r = verbrauchZwischen(vorige, entry, [zaehler], [vorige, entry]);
  if (r.verbrauch === null) {
    // Bis zum 23.12.2026 stand hier nur ein Strich — ein rückläufiger Stand fiel niemandem auf
    return <span className="text-warning" title={r.gruende.map(verbrauchGrundText).join("; ")}>rückläufig</span>;
  }
  return <span>+{r.verbrauch.toLocaleString("de-DE", { maximumFractionDigits: 3 })} {zaehlerMasseinheit(zaehler.zaehler_typ)}</span>;
};

/**
 * Alle Ablesungen eines Platzes, je Zähler zusammengefasst. Bis zum 23.12.2026 stand die Nummer an jeder Zeile und ließ
 * sich dort einzeln ändern: Das berichtigte genau eine Ablesung, Übersicht und übrige Zeilen behielten die alte
 * (Kundenmeldung Dezember 2026). Jetzt gehört sie zum Zähler und wird am Kopf seiner Gruppe berichtigt.
 */
export const ZaehlerHistorie = ({ einheitId, immobilieId, label }: ZaehlerHistorieProps) => {
  const ort: ZaehlerOrt | null = einheitId ? { einheitId } : immobilieId ? { immobilieId } : null;
  const [isOpen, setIsOpen] = useState(false);
  const [bearbeitet, setBearbeitet] = useState<{ id: string; stand: string; datum: string; zaehlerId: string } | null>(null);
  const [nachtrag, setNachtrag] = useState<{ zaehlerId: string; stand: string; datum: string } | null>(null);
  const [loeschId, setLoeschId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ typ: string; zaehlerId: string } | null>(null);
  const queryClient = useQueryClient();
  const { data, isLoading, error: ladeFehler, refetch } = useZaehler(ort, isOpen);

  const typen = [...new Set((data?.zaehler ?? []).map((z) => z.zaehler_typ))].sort((a, b) => TYP_REIHENFOLGE.indexOf(a) - TYP_REIHENFOLGE.indexOf(b));
  // Der eingebaute zuerst, darunter seine Vorgänger
  const gruppen = typen.flatMap((typ) => zaehlerReihenfolge(data!.zaehler.filter((z) => z.zaehler_typ === typ), data!.ablesungen).reverse());
  const zaehlerText = (z: Zaehler) => `${zaehlerTypName(z.zaehler_typ)} · ${z.nummer ?? "ohne Nummer"}${z.status === "ausgebaut" ? " (ausgebaut)" : ""}`;

  /** Dieselben Regeln wie beim Erfassen (utils/zaehlerAblesung.ts) */
  const geprueft = (stand: string, datum: string): number | null => {
    const zahl = parseZaehlerstand(stand);
    if (zahl === null) toast.error("Der Stand ist nicht als Zahl lesbar.");
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) toast.error("Das Ablesedatum fehlt.");
    else if (datum > format(new Date(), "yyyy-MM-dd")) toast.error("Das Ablesedatum liegt in der Zukunft.");
    else return zahl;
    return null;
  };

  const aendern = useMutation({
    mutationFn: (e: { id: string; stand: number; datum: string; zaehlerId: string }) => ablesungKorrigieren(e.id, { stand: e.stand, datum: e.datum, zaehler_id: e.zaehlerId }),
    onSuccess: async () => {
      await zaehlerAnsichtenAktualisieren(queryClient);
      setBearbeitet(null);
      toast.success("Ablesung geändert");
    },
    onError: (f) => toast.error(zaehlerFehlerText(f)),
  });
  const nachtragen = useMutation({
    mutationFn: (e: { zaehler: Zaehler; stand: number; datum: string }) => ablesungNachtragen(e.zaehler, e.stand, e.datum),
    onSuccess: async (neu) => {
      await zaehlerAnsichtenAktualisieren(queryClient);
      setNachtrag(null);
      if (neu) toast.success("Ablesung gespeichert");
      else toast.info("Genau diese Ablesung gab es schon.");
    },
    onError: (f) => toast.error(zaehlerFehlerText(f)),
  });
  const loeschen = useMutation({
    mutationFn: ablesungLoeschen,
    onSuccess: async () => {
      await zaehlerAnsichtenAktualisieren(queryClient);
      setLoeschId(null);
      toast.success("Ablesung gelöscht");
    },
    onError: (f) => toast.error(zaehlerFehlerText(f, "Löschen fehlgeschlagen. Bitte erneut versuchen.")),
  });

  const zaehlerAuswahl = (wert: string, setze: (id: string) => void, auswahl: Zaehler[]) => (
    <Select value={wert} onValueChange={setze}>
      <SelectTrigger className="h-8 w-full min-w-[11rem] text-xs" aria-label="Zähler"><SelectValue placeholder="Zähler wählen" /></SelectTrigger>
      <SelectContent>{auswahl.map((z) => <SelectItem key={z.id} value={z.id} className="text-xs">{zaehlerText(z)}</SelectItem>)}</SelectContent>
    </Select>
  );

  const nachtragSpeichern = () => {
    if (!nachtrag) return;
    const zaehler = data?.zaehler.find((z) => z.id === nachtrag.zaehlerId);
    if (!zaehler) return void toast.error("Bitte den Zähler wählen.");
    const stand = geprueft(nachtrag.stand, nachtrag.datum);
    if (stand !== null) nachtragen.mutate({ zaehler, stand, datum: nachtrag.datum });
  };

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="h-5 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground">
          <History className="h-3 w-3" />
          {label || "Historie"}
          {data && data.ablesungen.length > 0 && <Badge variant="secondary" className="ml-0.5 px-1 py-0 text-xs">{data.ablesungen.length}</Badge>}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1 rounded border bg-background/50">
          {isLoading ? (
            <div className="flex items-center justify-center py-3"><Loader2 className="h-3 w-3 animate-spin text-muted-foreground" /></div>
          ) : ladeFehler ? (
            <div className="flex items-center justify-center gap-2 py-2 text-xs text-destructive">
              Historie konnte nicht geladen werden.
              <Button size="sm" variant="ghost" className="h-5 px-1.5 text-xs" onClick={() => refetch()}>Erneut laden</Button>
            </div>
          ) : gruppen.length === 0 ? (
            <p className="py-2 text-center text-xs text-muted-foreground">Noch kein Zähler erfasst</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead className="h-6 px-2 py-1">Abgelesen am</TableHead>
                    <TableHead className="h-6 px-2 py-1 text-right">Stand</TableHead>
                    <TableHead className="h-6 px-2 py-1 text-right">Verbrauch</TableHead>
                    <TableHead className="h-6 px-2 py-1">Herkunft</TableHead>
                    <TableHead className="h-6 w-[60px] px-2 py-1" />
                  </TableRow>
                </TableHeader>
                {gruppen.map((zaehler) => {
                  const eigene = data!.ablesungen.filter((a) => a.zaehler_id === zaehler.id);
                  return (
                    <TableBody key={zaehler.id}>
                      <TableRow className="bg-muted/40 text-xs hover:bg-muted/40">
                        <TableCell colSpan={5} className="px-2 py-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <ZaehlerSymbol typ={zaehler.zaehler_typ} className="h-3 w-3" />
                            <span className="font-medium">{zaehlerTypName(zaehler.zaehler_typ)}</span>
                            <span className="tabular-nums">{zaehler.nummer ? `Nr. ${zaehler.nummer}` : "ohne Nummer"}</span>
                            <span className="text-muted-foreground">{zaehlerZeitraumText(zaehler)}</span>
                            <Button type="button" size="sm" variant="ghost" className="ml-auto h-6 px-1.5 text-xs text-muted-foreground" onClick={() => setDialog({ typ: zaehler.zaehler_typ, zaehlerId: zaehler.id })}>
                              {zaehler.status === "eingebaut" ? "Nummer / Wechsel" : "Nummer berichtigen"}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                      {eigene.length === 0 && (
                        <TableRow className="text-xs hover:bg-transparent"><TableCell colSpan={5} className="px-2 py-1 text-muted-foreground">Keine Ablesung</TableCell></TableRow>
                      )}
                      {eigene.map((entry, index) =>
                        bearbeitet?.id === entry.id ? (
                          <TableRow key={entry.id} className="bg-muted/30 text-xs">
                            <TableCell className="space-y-1 px-2 py-1">
                              <Input type="date" aria-label="Ablesedatum" value={bearbeitet.datum} onChange={(e) => setBearbeitet({ ...bearbeitet, datum: e.target.value })} className="h-8 w-36 px-1.5 text-base md:text-xs" />
                              {/* Falscher Zähler gewählt: die Ablesung umhängen, nicht die Nummer ändern */}
                              {gruppen.filter((z) => z.zaehler_typ === entry.zaehler_typ).length > 1 &&
                                zaehlerAuswahl(bearbeitet.zaehlerId, (zaehlerId) => setBearbeitet({ ...bearbeitet, zaehlerId }), gruppen.filter((z) => z.zaehler_typ === entry.zaehler_typ))}
                            </TableCell>
                            <TableCell className="px-2 py-1 text-right align-top">
                              <Input type="text" inputMode="decimal" aria-label="Stand" value={bearbeitet.stand} onChange={(e) => setBearbeitet({ ...bearbeitet, stand: e.target.value })} className="ml-auto h-8 w-24 px-1.5 text-right text-base md:text-xs" />
                            </TableCell>
                            <TableCell />
                            <TableCell className="px-2 py-1 align-top"><HerkunftBadge quelle={entry.quelle} /></TableCell>
                            <TableCell className="px-1 py-1 align-top">
                              <div className="flex items-center gap-0.5">
                                <Button
                                  size="sm" variant="ghost" className="h-6 w-6 p-0" title="Speichern" aria-label="Ablesung speichern" disabled={aendern.isPending}
                                  onClick={() => {
                                    const stand = geprueft(bearbeitet.stand, bearbeitet.datum);
                                    if (stand !== null) aendern.mutate({ id: entry.id, stand, datum: bearbeitet.datum, zaehlerId: bearbeitet.zaehlerId });
                                  }}
                                >
                                  {aendern.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3 text-success" />}
                                </Button>
                                <Button size="sm" variant="ghost" className="h-6 w-6 p-0" title="Abbrechen" aria-label="Bearbeiten abbrechen" onClick={() => setBearbeitet(null)}>
                                  <X className="h-3 w-3 text-destructive" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ) : (
                          <TableRow key={entry.id} className="group text-xs">
                            <TableCell className="px-2 py-0.5 tabular-nums" title={entry.erstellt_am ? `Erfasst am ${format(new Date(entry.erstellt_am), "dd.MM.yyyy")}` : undefined}>{datumText(entry.datum)}</TableCell>
                            <TableCell className="px-2 py-0.5 text-right tabular-nums">{entry.stand != null ? zaehlerstandAnzeige(entry.stand) : "–"}</TableCell>
                            <TableCell className="px-2 py-0.5 text-right tabular-nums"><VerbrauchZelle entry={entry} vorige={eigene[index + 1]} zaehler={zaehler} /></TableCell>
                            <TableCell className="whitespace-nowrap px-2 py-0.5"><HerkunftBadge quelle={entry.quelle} /><Belege entry={entry} /></TableCell>
                            <TableCell className="px-1 py-0.5">
                              {/* Ohne Maus gibt es kein Überfahren: dort immer sichtbar */}
                              <div className="flex items-center gap-0.5 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-within:opacity-100">
                                <Button size="sm" variant="ghost" className="h-6 w-6 p-0" title="Ablesung bearbeiten" aria-label={`Ablesung vom ${datumText(entry.datum)} bearbeiten`}
                                  onClick={() => setBearbeitet({ id: entry.id, stand: entry.stand == null ? "" : String(entry.stand).replace(".", ","), datum: entry.datum.slice(0, 10), zaehlerId: entry.zaehler_id })}>
                                  <Pencil className="h-3 w-3 text-muted-foreground" />
                                </Button>
                                <Popover open={loeschId === entry.id} onOpenChange={(offen) => setLoeschId(offen ? entry.id : null)}>
                                  <PopoverTrigger asChild>
                                    <Button size="sm" variant="ghost" className="h-6 w-6 p-0" title="Ablesung löschen" aria-label={`Ablesung vom ${datumText(entry.datum)} löschen`}><Trash2 className="h-3 w-3 text-destructive" /></Button>
                                  </PopoverTrigger>
                                  <PopoverContent className="w-60 p-3" side="left">
                                    <p className="mb-2 text-xs font-medium">Ablesung löschen?</p>
                                    <p className="mb-3 text-xs text-muted-foreground">
                                      {datumText(entry.datum)} · {zaehlerTypName(entry.zaehler_typ)} · {entry.stand != null ? zaehlerstandAnzeige(entry.stand) : "–"}
                                      {entry.mietvertrag_id && ["einzug", "auszug"].includes(ablesungAnlass(entry.quelle) ?? "") && (
                                        <span className="mt-1 block text-warning">Das ist der {ablesungAnlass(entry.quelle) === "einzug" ? "Einzugsstand" : "Auszugsstand"} eines Mietvertrags. Er fehlt danach dort.</span>
                                      )}
                                    </p>
                                    <div className="flex gap-2">
                                      <Button size="sm" variant="destructive" className="h-7 flex-1 text-xs" onClick={() => loeschen.mutate(entry.id)} disabled={loeschen.isPending}>
                                        {loeschen.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : "Löschen"}
                                      </Button>
                                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setLoeschId(null)}>Abbrechen</Button>
                                    </div>
                                  </PopoverContent>
                                </Popover>
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      )}
                    </TableBody>
                  );
                })}
              </Table>
              <div className="border-t p-2">
                {nachtrag ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-[13rem] flex-1">{zaehlerAuswahl(nachtrag.zaehlerId, (zaehlerId) => setNachtrag({ ...nachtrag, zaehlerId }), gruppen)}</div>
                    <Input type="date" aria-label="Ablesedatum" value={nachtrag.datum} max={format(new Date(), "yyyy-MM-dd")} onChange={(e) => setNachtrag({ ...nachtrag, datum: e.target.value })} className="h-8 w-36 px-1.5 text-base md:text-xs" />
                    <Input type="text" inputMode="decimal" placeholder="Stand" aria-label="Stand" value={nachtrag.stand} onChange={(e) => setNachtrag({ ...nachtrag, stand: e.target.value })} className="h-8 w-24 px-1.5 text-base md:text-xs" />
                    <Button size="sm" className="h-8 text-xs" onClick={nachtragSpeichern} disabled={nachtragen.isPending}>
                      {nachtragen.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : "Speichern"}
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setNachtrag(null)}>Abbrechen</Button>
                  </div>
                ) : (
                  <Button size="sm" variant="ghost" className="h-6 gap-1 px-1.5 text-xs text-muted-foreground" onClick={() => setNachtrag({ zaehlerId: gruppen.length === 1 ? gruppen[0].id : "", stand: "", datum: "" })}>
                    <Plus className="h-3 w-3" /> Ablesung nachtragen
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </CollapsibleContent>
      {dialog && ort && <ZaehlerDialog ort={ort} typ={dialog.typ} zaehlerId={dialog.zaehlerId} onClose={() => setDialog(null)} />}
    </Collapsible>
  );
};
