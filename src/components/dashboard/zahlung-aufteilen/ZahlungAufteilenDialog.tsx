import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownToLine, Calculator, Layers, Loader2, Plus, Split, Trash2, Undo2 } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useZuordnungsZiele } from "@/hooks/useZuordnungsZiele";
import { cn } from "@/lib/utils";
import {
  AufteilungFehler,
  AufteilungUnklar,
  aufteilungAufheben,
  aufteilungLesen,
  aufteilungPruefen,
  aufteilungSpeichern,
} from "@/services/zahlungAufteilung";
import { kategorieLabel } from "@/utils/zahlungKategorie";
import { formatEuro, formatIsoDatum } from "@/utils/zahlungenAnsicht";
import { alleSeiten } from "@/utils/supabaseSeiten";
import { zahlungenInvalidieren } from "@/utils/zahlungenInvalidieren";
import {
  type Auswertung,
  type Teil,
  type TeilKategorie,
  STAND_TEXT,
  abrechnungsHinweis,
  erlaubteKategorien,
  istVertragsKategorie,
  kostenartenMoeglich,
  mitKategorie,
  mitZiel,
  neueKennung,
  neueKostenposition,
  pruefeTeile,
  restBetrag,
  restTeil,
  summeTeile,
  teileFuerDatenbank,
  teileKopie,
  zielDesTeils,
} from "@/utils/zahlungAufteilen";
import { type ArtDesObjekts, KostenartenZeilen } from "./KostenartenZeilen";
import { BelegAuswahl } from "./BelegAuswahl";
import { ZielAuswahl } from "./ZielAuswahl";

/**
 * „Zahlung aufteilen“ — ein Dialog für jede Zahlung, unabhängig davon, ob und wie sie schon zugeordnet ist
 * (17.12.2026). Ein Bankumsatz wird in Teile mit eigenem Vertrag oder Objekt, Kategorie, Monat, Beleg und Kostenarten
 * zerlegt; mit nur einem Teil ist es eine Zuordnung in einem Schritt. Geschrieben wird in einer Transaktion über
 * zahlung_aufteilung_speichern — dieselbe Funktion nutzt Claude. Die Datenbank prüft vorab (zahlung_aufteilung_pruefen),
 * was entfällt und welche schon erstellten Betriebskostenabrechnungen die Änderung berührt.
 *
 * Beträge stehen ohne Vorzeichen da; das Vorzeichen des Umsatzes (Eingang/Ausgang) gilt für alle Teile.
 */

interface ZahlungAufteilenDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Die Zahlung — ein Bankumsatz oder ein Teil einer bestehenden Aufteilung */
  zahlungId: string | null;
}

const PRUEF_VERZOEGERUNG_MS = 400;

export function ZahlungAufteilenDialog({ open, onOpenChange, zahlungId }: ZahlungAufteilenDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { vertraege, immobilien } = useZuordnungsZiele(open);

  const gelesen = useQuery({
    queryKey: ["zahlung-aufteilung", zahlungId],
    queryFn: () => aufteilungLesen(zahlungId as string),
    enabled: open && !!zahlungId,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    // Fachliche Fehler („gibt es nicht mehr“) ändern sich durch Wiederholen nicht
    retry: (anzahl, fehler) => !(fehler instanceof AufteilungFehler) && anzahl < 2,
  });
  const daten = gelesen.data;
  const original = daten?.original.betrag ?? 0;
  const vorzeichen: 1 | -1 = original < 0 ? -1 : 1;
  const bearbeiten = daten?.modus === "bearbeiten";

  const [teile, setTeile] = useState<Teil[]>([]);
  // Teil, der den Rest automatisch aufnimmt, bis der Nutzer seinen Betrag selbst ändert
  const [ausgleichId, setAusgleichId] = useState<string | null>(null);
  // Die Bestätigung gilt genau den angezeigten Abrechnungen; ändert sich die Eingabe so, dass andere berührt sind, ist
  // sie erneut nötig (Review 17.12.2026)
  const [bestaetigtFuer, setBestaetigtFuer] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [aufhebenOffen, setAufhebenOffen] = useState(false);

  useEffect(() => {
    if (!open || !daten) return;
    setTeile(teileKopie(daten.teile));
    setAusgleichId(daten.modus === "neu" ? (daten.teile[0]?.id ?? null) : null);
    setBestaetigtFuer(null);
  }, [open, daten]);

  // ---------- Nebenkostenarten der gewählten Objekte ----------
  const objektIds = useMemo(
    () => [...new Set(teile.map((t) => t.immobilie_id).filter((x): x is string => !!x))].sort(),
    [teile]
  );
  const artenAbfrage = useQuery({
    queryKey: ["nebenkostenarten-aufteilung", objektIds],
    queryFn: (): Promise<ArtDesObjekts[]> =>
      alleSeiten((von, bis, mitZaehlung) =>
        supabase
          .from("nebenkostenarten")
          .select("id, name, immobilie_id", { count: mitZaehlung ? "exact" : undefined })
          .in("immobilie_id", objektIds)
          .order("id")
          .range(von, bis)
      ),
    enabled: open && objektIds.length > 0,
    staleTime: 60 * 1000,
    placeholderData: (vorher) => vorher,
  });
  const arten = artenAbfrage.data ?? [];
  // Erst mit den Arten aller gewählten Objekte lässt sich eine Kostenart auflösen — sonst entstünde eine zweite Art
  // gleicher Bedeutung unter anderem Namen (Review 17.12.2026)
  const artenBereit = objektIds.length === 0 || (artenAbfrage.isSuccess && !artenAbfrage.isPlaceholderData);

  const objektDesVertrags = (vertragId: string | null) =>
    vertragId ? (vertraege.data?.find((v) => v.id === vertragId)?.objektId ?? null) : null;

  // ---------- Prüfen: sofort hier, dann in der Datenbank ----------
  const lokaleFehler = useMemo(
    () => (daten ? pruefeTeile(original, teile, { bearbeiten: !!bearbeiten }) : []),
    [daten, original, teile, bearbeiten]
  );
  const eingabe = useMemo(() => JSON.stringify(teileFuerDatenbank(teile)), [teile]);
  const [geprueft, setGeprueft] = useState<string | null>(null);
  useEffect(() => {
    if (lokaleFehler.length > 0) return;
    const t = window.setTimeout(() => setGeprueft(eingabe), PRUEF_VERZOEGERUNG_MS);
    return () => window.clearTimeout(t);
  }, [eingabe, lokaleFehler.length]);

  const pruefung = useQuery({
    queryKey: ["zahlung-aufteilung-pruefen", zahlungId, daten?.version ?? null, geprueft],
    queryFn: (): Promise<Auswertung> => aufteilungPruefen(zahlungId as string, teile, daten?.version ?? null),
    enabled: open && !!zahlungId && !!daten && lokaleFehler.length === 0 && geprueft === eingabe,
    staleTime: Infinity,
    gcTime: 30 * 1000,
    retry: false,
  });
  const auswertung = pruefung.data && geprueft === eingabe && lokaleFehler.length === 0 ? pruefung.data : undefined;
  const abrechnungen = auswertung?.betroffene_abrechnungen ?? [];
  const entfallend = (auswertung?.geaenderte_kostenpositionen ?? []).filter((k) => k.aenderung === "entfällt");
  const abrechnungsSchluessel = abrechnungen.map((a) => a.abrechnung_id).sort().join(",");
  const abrechnungBestaetigt = abrechnungen.length > 0 && bestaetigtFuer === abrechnungsSchluessel;

  // ---------- Bearbeiten ----------
  const rest = restBetrag(original, teile);
  const verteiltAnteil = original === 0 ? 0 : Math.min(100, Math.max(0, (summeTeile(teile) / original) * 100));

  const ausgleichen = (liste: Teil[], ausgleich: string | null): Teil[] => {
    if (!ausgleich || !liste.some((t) => t.id === ausgleich)) return liste;
    const andere = liste.filter((t) => t.id !== ausgleich);
    const betrag = restBetrag(original, andere);
    return liste.map((t) => (t.id === ausgleich ? { ...t, betrag } : t));
  };

  // Immer auf dem aktuellen Stand des Teils ändern: Ein Belegupload dauert Sekunden, währenddessen kann sich der Teil
  // ändern (Review 17.12.2026)
  const aendereTeil = (id: string, aenderung: (t: Teil) => Teil) =>
    setTeile((liste) => liste.map((t) => (t.id === id ? aenderung(t) : t)));

  const setzeBetrag = (id: string, ohneVorzeichen: number) => {
    const betrag = vorzeichen * Math.abs(ohneVorzeichen);
    const ausgleich = id === ausgleichId ? null : ausgleichId;
    if (id === ausgleichId) setAusgleichId(null);
    setTeile((liste) => ausgleichen(liste.map((t) => (t.id === id ? { ...t, betrag } : t)), ausgleich));
  };

  const teilHinzufuegen = () => {
    setTeile((liste) => {
      const neu = restTeil(neueKennung(), original, liste);
      // Gleicht ein Teil aus, startet der neue leer — sein Betrag geht dann vom ausgleichenden ab
      return [...liste, ausgleichId ? { ...neu, betrag: 0 } : neu];
    });
  };

  const teilEntfernen = (id: string) => {
    const ausgleich = id === ausgleichId ? null : ausgleichId;
    if (id === ausgleichId) setAusgleichId(null);
    setTeile((liste) => ausgleichen(liste.filter((t) => t.id !== id), ausgleich));
  };

  const restHierher = (id: string) => {
    setAusgleichId(id);
    setTeile((liste) => ausgleichen(liste, id));
  };

  // ---------- Speichern / Aufheben ----------
  const nachAenderung = async () => {
    // Erst die eigene Abfrage entfernen: Nach dem Aufheben gibt es den Teil, mit dem der Dialog geöffnet wurde, nicht mehr
    queryClient.removeQueries({ queryKey: ["zahlung-aufteilung", zahlungId] });
    await Promise.allSettled([
      zahlungenInvalidieren(queryClient),
      queryClient.invalidateQueries({ queryKey: ["kostenpositionen"] }),
      queryClient.invalidateQueries({ queryKey: ["nebenkostenarten"] }),
      queryClient.invalidateQueries({ queryKey: ["nebenkostenarten-aufteilung"] }),
      queryClient.invalidateQueries({ queryKey: ["kostenpositionen-der-zahlung"] }),
    ]);
  };

  const meldeFehler = (titel: string, e: unknown) => {
    toast({
      title: e instanceof AufteilungUnklar ? "Ergebnis unklar" : titel,
      description: e instanceof Error ? e.message : "Unbekannter Fehler.",
      variant: "destructive",
      duration: 30000,
    });
    // Unklarer Ausgang oder ein anderer Stand in der Datenbank: neu laden, statt mit veralteten Teilen weiterzumachen
    if (e instanceof AufteilungUnklar || (e instanceof AufteilungFehler && /inzwischen/.test(e.message))) {
      void zahlungenInvalidieren(queryClient);
      void gelesen.refetch();
    }
  };

  const speichern = async () => {
    if (!zahlungId || !daten) return;
    setSpeichert(true);
    try {
      const erg = await aufteilungSpeichern(zahlungId, teile, daten.version, abrechnungBestaetigt);
      onOpenChange(false);
      void nachAenderung();
      toast({
        title: erg.unveraendert
          ? "Keine Änderung"
          : erg.modus === "zuordnung"
            ? "Zahlung zugeordnet"
            : erg.modus === "neu"
              ? "Zahlung aufgeteilt"
              : "Aufteilung gespeichert",
        description: erg.unveraendert
          ? "Diese Aufteilung war schon so gespeichert."
          : erg.modus === "zuordnung"
            ? "Zuordnung und Kostenarten sind gespeichert."
            : `${formatEuro(Math.abs(original))} in ${teile.length} Teile aufgeteilt. Der Bankumsatz bleibt hinterlegt.`,
      });
    } catch (e) {
      meldeFehler("Nicht gespeichert", e);
    } finally {
      setSpeichert(false);
    }
  };

  const aufhebenPruefung = useQuery({
    queryKey: ["zahlung-aufteilung-aufheben-pruefen", zahlungId, daten?.version ?? null],
    queryFn: () => aufteilungPruefen(zahlungId as string, null, daten?.version ?? null),
    enabled: aufhebenOffen && !!zahlungId && bearbeiten,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const [aufhebenBestaetigt, setAufhebenBestaetigt] = useState(false);
  const aufhebenAbrechnungen = aufhebenPruefung.data?.betroffene_abrechnungen ?? [];

  const aufheben = async () => {
    if (!zahlungId || !daten?.version) return;
    setSpeichert(true);
    try {
      const erg = await aufteilungAufheben(zahlungId, daten.version, aufhebenBestaetigt);
      setAufhebenOffen(false);
      onOpenChange(false);
      void nachAenderung();
      toast({
        title: "Aufteilung aufgehoben",
        description:
          `Der Bankumsatz über ${formatEuro(Math.abs(original))} steht wieder als eine Zahlung da.` +
          (erg.entfernte_kostenpositionen > 0 ? ` ${erg.entfernte_kostenpositionen} Kostenposition(en) der Teile sind entfallen.` : ""),
      });
    } catch (e) {
      meldeFehler("Nicht aufgehoben", e);
    } finally {
      setSpeichert(false);
    }
  };

  const serverFehler = auswertung ? [...auswertung.fehler, ...auswertung.sperren] : [];
  const kannSpeichern =
    !!auswertung &&
    !speichert &&
    lokaleFehler.length === 0 &&
    serverFehler.length === 0 &&
    artenBereit &&
    !auswertung.unveraendert &&
    (abrechnungen.length === 0 || abrechnungBestaetigt);

  const speichernText = bearbeiten ? "Änderungen speichern" : teile.length === 1 ? "Zuordnen" : `In ${teile.length} Teile aufteilen`;

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !speichert && onOpenChange(o)}>
        <DialogContent className="flex max-h-[92vh] max-w-5xl flex-col gap-0 p-0">
          <DialogHeader className="shrink-0 space-y-1 border-b px-5 py-4 text-left">
            <DialogTitle className="flex items-center gap-2">
              <Split className="h-5 w-5 text-primary" aria-hidden="true" />
              {bearbeiten ? "Aufteilung bearbeiten" : "Zahlung aufteilen"}
            </DialogTitle>
            <DialogDescription>
              Teile mit eigenem Vertrag oder Objekt, Kategorie, Monat, Beleg und Kostenarten. Die Summe muss auf den Cent
              dem Bankumsatz entsprechen; der Umsatz selbst bleibt unverändert hinterlegt.
            </DialogDescription>
          </DialogHeader>

          {gelesen.isLoading || (!daten && !gelesen.isError) ? (
            <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Zahlung wird geladen …
            </div>
          ) : gelesen.isError || !daten ? (
            <div className="p-8 text-center">
              <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-destructive" aria-hidden="true" />
              <p className="font-medium text-destructive">Die Zahlung konnte nicht geladen werden.</p>
              <p className="mt-1 text-sm text-muted-foreground">{gelesen.error instanceof Error ? gelesen.error.message : ""}</p>
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {/* Bankumsatz */}
                <section aria-label="Bankumsatz" className="grid gap-3 border-b bg-muted/30 px-5 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div className="min-w-0">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      Bankumsatz · {formatIsoDatum(daten.original.buchungsdatum)} · {original < 0 ? "Ausgang" : "Eingang"}
                      {bearbeiten && daten.version ? ` · aufgeteilt, Stand ${daten.version}` : ""}
                    </p>
                    <p className="truncate text-sm font-medium">{daten.original.empfaengername || "Ohne Auftraggeber"}</p>
                    {daten.original.verwendungszweck && (
                      <p className="line-clamp-2 break-words text-xs text-muted-foreground" title={daten.original.verwendungszweck}>
                        {daten.original.verwendungszweck}
                      </p>
                    )}
                  </div>
                  <p className={cn("text-2xl font-semibold tabular-nums", original < 0 ? "text-destructive" : "text-success")}>
                    {formatEuro(original)}
                  </p>
                </section>

                {/* Fortschritt */}
                <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-background px-5 py-2.5">
                  <div className="min-w-[10rem] flex-1">
                    <Progress value={verteiltAnteil} className="h-1.5" aria-label="Anteil verteilt" />
                  </div>
                  <p className="text-sm tabular-nums">
                    <span className="text-muted-foreground">Verteilt </span>
                    {formatEuro(Math.abs(summeTeile(teile)))}
                    <span className="text-muted-foreground"> von {formatEuro(Math.abs(original))}</span>
                  </p>
                  <p
                    className={cn(
                      "rounded-md px-2 py-0.5 text-sm font-medium tabular-nums",
                      rest === 0 ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
                    )}
                    aria-live="polite"
                  >
                    {rest === 0 ? "Summe stimmt" : `${vorzeichen * rest > 0 ? "Rest" : "Zu viel"}: ${formatEuro(Math.abs(rest))}`}
                  </p>
                  <Button type="button" size="sm" variant="outline" onClick={teilHinzufuegen} disabled={teile.length >= 50}>
                    <Plus className="mr-1 h-4 w-4" />
                    Teil hinzufügen
                  </Button>
                </div>

                {/* Teile */}
                <ol className="space-y-3 px-5 py-4" aria-label="Teile">
                  {teile.map((t, i) => {
                    const ziel = zielDesTeils(t);
                    const kostenMoeglich = kostenartenMoeglich(t);
                    return (
                      <li key={t.id} className="space-y-2 rounded-md border bg-card p-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                            Teil {i + 1}
                            {ausgleichId === t.id && teile.length > 1 && (
                              <span className="rounded border border-primary/30 bg-primary/5 px-1.5 text-[11px] font-normal text-primary">nimmt den Rest auf</span>
                            )}
                          </p>
                          <div className="flex items-center gap-1">
                            {rest !== 0 && ausgleichId !== t.id && (
                              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => restHierher(t.id)}>
                                <ArrowDownToLine className="mr-1 h-3.5 w-3.5" />
                                Rest hierher
                              </Button>
                            )}
                            {teile.length > 1 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                aria-label={`Teil ${i + 1} entfernen`}
                                onClick={() => teilEntfernen(t.id)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)_11rem_9.5rem] sm:items-center">
                          <div className="relative">
                            <DecimalInput
                              value={Math.abs(t.betrag)}
                              onValueChange={(w) => setzeBetrag(t.id, w ?? 0)}
                              className="h-9 pr-6 text-right tabular-nums"
                              aria-label={`Betrag Teil ${i + 1} in Euro`}
                            />
                            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">€</span>
                          </div>
                          <ZielAuswahl
                            label={`Zuordnung Teil ${i + 1}`}
                            mietvertragId={t.mietvertrag_id}
                            immobilieId={t.immobilie_id}
                            vertraege={vertraege.data ?? []}
                            immobilien={immobilien.data ?? []}
                            laedt={vertraege.isLoading || immobilien.isLoading}
                            fehler={vertraege.isError || immobilien.isError}
                            onWahl={(z, id) => aendereTeil(t.id, (x) => mitZiel(x, z, id))}
                          />
                          <Select
                            value={t.kategorie}
                            onValueChange={(k) => aendereTeil(t.id, (x) => mitKategorie(x, k as TeilKategorie, objektDesVertrags(x.mietvertrag_id)))}
                          >
                            <SelectTrigger className="h-9" aria-label={`Kategorie Teil ${i + 1}`}>
                              <SelectValue placeholder="Kategorie" />
                            </SelectTrigger>
                            <SelectContent>
                              {erlaubteKategorien(ziel).map((k) => (
                                <SelectItem key={k} value={k}>
                                  {kategorieLabel(k)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Input
                            type="month"
                            value={t.zugeordneter_monat ?? ""}
                            onChange={(e) => {
                              const monat = e.target.value || null;
                              aendereTeil(t.id, (x) => ({ ...x, zugeordneter_monat: monat }));
                            }}
                            className="h-9"
                            aria-label={`Verrechnungsmonat Teil ${i + 1}`}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            value={t.notiz ?? ""}
                            onChange={(e) => {
                              const notiz = e.target.value;
                              aendereTeil(t.id, (x) => ({ ...x, notiz }));
                            }}
                            placeholder="Notiz, z. B. „Rechnung 4711 Wasser“"
                            className="h-8 min-w-[12rem] flex-1 text-sm"
                            maxLength={300}
                            aria-label={`Notiz Teil ${i + 1}`}
                          />
                          <BelegAuswahl
                            nummer={i + 1}
                            belegId={t.beleg_dokument_id ?? null}
                            mietvertragId={t.mietvertrag_id}
                            immobilieId={t.immobilie_id}
                            onWahl={(id) => aendereTeil(t.id, (x) => ({ ...x, beleg_dokument_id: id }))}
                          />
                          {kostenMoeglich && t.kostenpositionen.length === 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 px-2 text-xs"
                              onClick={() =>
                                aendereTeil(t.id, (x) => ({ ...x, kostenpositionen: [neueKostenposition(x, daten.original.buchungsdatum)] }))
                              }
                            >
                              <Layers className="mr-1 h-3.5 w-3.5" />
                              Kostenarten
                            </Button>
                          )}
                        </div>

                        {kostenMoeglich && t.kostenpositionen.length > 0 && (
                          <KostenartenZeilen
                            teil={t}
                            nummer={i + 1}
                            buchungsdatum={daten.original.buchungsdatum}
                            arten={arten}
                            artenBereit={artenBereit}
                            onAenderung={(kp) => aendereTeil(t.id, (x) => ({ ...x, kostenpositionen: kp }))}
                          />
                        )}

                        {ziel === "vertrag" && istVertragsKategorie(t.kategorie) && t.kategorie !== "Mietkaution" && (
                          <p className="text-xs text-muted-foreground">Zählt im Mietkonto des Vertrags.</p>
                        )}
                        {ziel === "objekt" && kostenMoeglich && t.kostenpositionen.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            Ohne Kostenart erscheint der Teil in der Betriebskostenabrechnung (Schritt 1) als offene Ausgabe.
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>

                {/* Prüfung */}
                <section aria-label="Prüfung" aria-live="polite" className="space-y-2 px-5 pb-4">
                  {daten.hinweise.length > 0 && (
                    <ul className="space-y-1 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning">
                      {daten.hinweise.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  )}
                  {artenAbfrage.isError && (
                    <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                      Die Kostenarten der Objekte konnten nicht geladen werden. Bitte den Dialog neu öffnen.
                    </p>
                  )}
                  {lokaleFehler.length > 0 && (
                    <ul className="space-y-1 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-warning">
                      {lokaleFehler.slice(0, 6).map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                      {lokaleFehler.length > 6 && <li>… und {lokaleFehler.length - 6} weitere</li>}
                    </ul>
                  )}
                  {lokaleFehler.length === 0 && (pruefung.isFetching || geprueft !== eingabe) && (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" /> Prüfe …
                    </p>
                  )}
                  {lokaleFehler.length === 0 && pruefung.isError && geprueft === eingabe && (
                    <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                      {pruefung.error instanceof Error ? pruefung.error.message : "Die Prüfung ist fehlgeschlagen."}
                    </p>
                  )}
                  {serverFehler.length > 0 && (
                    <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                      {serverFehler.map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                  )}
                  {auswertung?.unveraendert && (
                    <p className="text-sm text-muted-foreground">Keine Änderung gegenüber dem gespeicherten Stand.</p>
                  )}
                  {entfallend.length > 0 && (
                    <div className="rounded-md border p-3 text-sm">
                      <p className="font-medium">Diese Kostenpositionen entfallen bzw. ändern sich:</p>
                      <ul className="mt-1 space-y-0.5 text-muted-foreground">
                        {entfallend.map((k) => (
                          <li key={k.id}>
                            {k.kostenart ?? "Ohne Kostenart"} · {formatIsoDatum(k.zeitraum_von)}–{formatIsoDatum(k.zeitraum_bis)} ·{" "}
                            {formatEuro(Math.abs(k.betrag))}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {abrechnungen.length > 0 && (
                    <div className="space-y-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                      <p className="flex items-start gap-2 text-warning">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        {abrechnungsHinweis(abrechnungen)}
                      </p>
                      <ul className="ml-6 list-disc text-muted-foreground">
                        {abrechnungen.map((a) => (
                          <li key={a.abrechnung_id}>
                            {a.abrechnungsjahr}: {immobilien.data?.find((o) => o.id === a.objekt_id)?.name ?? "Objekt"} —{" "}
                            {vertraege.data?.find((v) => v.id === a.mietvertrag_id)?.mieter ?? "Vertrag"}, {STAND_TEXT[a.stand] ?? a.stand}
                          </li>
                        ))}
                      </ul>
                      <label className="flex items-center gap-2">
                        <Checkbox
                          checked={abrechnungBestaetigt}
                          onCheckedChange={(c) => setBestaetigtFuer(c === true ? abrechnungsSchluessel : null)}
                        />
                        Verstanden — ich prüfe die Abrechnung danach.
                      </label>
                    </div>
                  )}
                </section>
              </div>

              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-5 py-3">
                <div className="flex items-center gap-2">
                  {bearbeiten && (
                    <Button
                      type="button"
                      variant="outline"
                      className="border-destructive/30 text-destructive hover:bg-destructive/5 hover:text-destructive"
                      disabled={speichert}
                      onClick={() => {
                        setAufhebenBestaetigt(false);
                        setAufhebenOffen(true);
                      }}
                    >
                      <Undo2 className="mr-1.5 h-4 w-4" />
                      Aufteilung aufheben
                    </Button>
                  )}
                  {rest !== 0 && teile.length > 0 && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => restHierher(teile[teile.length - 1].id)}>
                      <Calculator className="mr-1.5 h-4 w-4" />
                      Rest auf letzten Teil
                    </Button>
                  )}
                </div>
                <div className="ml-auto flex gap-2">
                  <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={speichert}>
                    Abbrechen
                  </Button>
                  <Button type="button" onClick={speichern} disabled={!kannSpeichern} className="min-w-[10rem]">
                    {speichert ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                    {speichernText}
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={aufhebenOffen} onOpenChange={(o) => !speichert && setAufhebenOffen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Aufteilung aufheben?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>
                  Die {daten?.teile.length ?? 0} Teile entfallen; der Bankumsatz über {formatEuro(Math.abs(original))} steht wieder als
                  eine Zahlung mit seiner ursprünglichen Zuordnung und den Kostenpositionen da, die er vor dem Aufteilen hatte.
                </p>
                {aufhebenPruefung.isLoading ? (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Prüfe die Folgen …
                  </p>
                ) : aufhebenPruefung.isError ? (
                  <p className="text-destructive">
                    {aufhebenPruefung.error instanceof Error ? aufhebenPruefung.error.message : "Die Prüfung ist fehlgeschlagen."}
                  </p>
                ) : (
                  <>
                    {(aufhebenPruefung.data?.fehler.length ?? 0) + (aufhebenPruefung.data?.sperren.length ?? 0) > 0 && (
                      <p className="text-destructive">{[...(aufhebenPruefung.data?.fehler ?? []), ...(aufhebenPruefung.data?.sperren ?? [])].join(" ")}</p>
                    )}
                    {(aufhebenPruefung.data?.geaenderte_kostenpositionen.length ?? 0) > 0 && (
                      <p>
                        {aufhebenPruefung.data?.geaenderte_kostenpositionen.length} Kostenposition(en) ändern sich: Die der Teile
                        entfallen, die des Bankumsatzes kommen zurück.
                      </p>
                    )}
                    {aufhebenAbrechnungen.length > 0 && (
                      <div className="space-y-2 rounded-md border border-warning/40 bg-warning/5 p-2 text-warning">
                        <p>{abrechnungsHinweis(aufhebenAbrechnungen)}</p>
                        <label className="flex items-center gap-2 text-foreground">
                          <Checkbox checked={aufhebenBestaetigt} onCheckedChange={(c) => setAufhebenBestaetigt(c === true)} />
                          Verstanden — ich prüfe die Abrechnung danach.
                        </label>
                      </div>
                    )}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={speichert}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void aufheben();
              }}
              disabled={
                speichert ||
                !aufhebenPruefung.data ||
                aufhebenPruefung.data.fehler.length + aufhebenPruefung.data.sperren.length > 0 ||
                (aufhebenAbrechnungen.length > 0 && !aufhebenBestaetigt)
              }
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {speichert ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Aufheben
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
