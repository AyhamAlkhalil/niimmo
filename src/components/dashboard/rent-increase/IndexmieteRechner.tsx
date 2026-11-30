import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useUserRole } from "@/hooks/useUserRole";
import { useActivityLog } from "@/hooks/useActivityLog";
import { useVpiReihe } from "@/hooks/useVpiReihe";
import { vereinbarteMieterhoehungKey } from "@/hooks/useVereinbarteMieterhoehung";
import { EURO_BETRAG_HINWEIS, leseEuroBetrag } from "@/utils/euroBetrag";
import { erhoehungsMeldung, indexanpassungAlsVorgangAnlegen } from "@/utils/mieterhoehungVorgang";
import {
  berechneIndexmiete,
  euroText,
  fruehesteIndexanpassung,
  indexBasisVorschlag,
  indexText,
  monatText,
  prozentText,
  pruefeIndexanpassung,
  tagText,
  vpiImMonat,
  type IndexBasisVorgang,
} from "@/utils/indexmiete";

/** Der Vertrag, aus dem der Rechner vorbelegt; ohne ihn rechnet er frei (Startseite). */
export interface IndexmieteRechnerVertrag {
  id: string;
  kaltmiete: number;
  betriebskosten: number;
  startDatum: string | null;
  letzteMieterhoehungAm: string | null;
  mietanpassungArt: string | null;
  indexBasisMonat: string | null;
  /** getVertragsende() */
  vertragsende: string | null;
}

interface IndexmieteRechnerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vertrag?: IndexmieteRechnerVertrag | null;
}

const indexVorgaengeKey = (vertragId: string) => ["mieterhoehungen-index", vertragId] as const;

const betragFeld = (betrag: number) => betrag.toFixed(2);

/**
 * Indexmiete-Rechner (30.11.2026, Vorbild: Rechner auf immocloud.de): neue Miete aus zwei Indexständen und der
 * aktuellen Nettokaltmiete. Am Vertrag vorbelegt und für Admins mit „Indexanpassung erfassen“: Der Vorgang
 * stellt die Miete zum Wirksamkeitstag um (utils/mieterhoehungVorgang.ts). Das Schreiben an den Mieter entsteht
 * weiter außerhalb der App. Fachlogik in utils/indexmiete.ts.
 */
export function IndexmieteRechner({ open, onOpenChange, vertrag }: IndexmieteRechnerProps) {
  const { toast } = useToast();
  const { isAdmin } = useUserRole();
  const { logActivity } = useActivityLog();
  const queryClient = useQueryClient();
  const reihe = useVpiReihe(open);
  const vertragId = vertrag?.id ?? null;

  // Frühere Vorgänge für den Basismonat und die Jahresfrist; RLS lässt nur Admins lesen, sonst leer
  const vorgaenge = useQuery({
    queryKey: indexVorgaengeKey(vertragId ?? ""),
    enabled: open && !!vertragId,
    queryFn: async (): Promise<IndexBasisVorgang[]> => {
      const { data, error } = await supabase
        .from("mieterhoehungen")
        .select("begruendungsart, status, wirksam_ab, index_neu_monat")
        .eq("mietvertrag_id", vertragId as string)
        .order("wirksam_ab", { ascending: true })
        .range(0, 199);
      if (error) throw error;
      return data ?? [];
    },
  });

  const [basisMonat, setBasisMonat] = useState("");
  const [neuMonat, setNeuMonat] = useState("");
  const [kaltmieteText, setKaltmieteText] = useState("");
  const [zugangAm, setZugangAm] = useState("");
  // null: der Höchstbetrag aus dem Ergebnis; sonst die Eingabe des Nutzers (abrunden, etwa auf volle Euro)
  const [neueKaltmieteEingabe, setNeueKaltmieteEingabe] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  const werte = reihe.data?.werte;
  const juengster = werte && werte.length > 0 ? werte[werte.length - 1] : null;
  const fruehester = werte && werte.length > 0 ? werte[0] : null;

  const vorschlag = useMemo(
    () => vertrag
      ? indexBasisVorschlag({
        mietbeginn: vertrag.startDatum,
        letzteErhoehungAm: vertrag.letzteMieterhoehungAm,
        indexBasisMonat: vertrag.indexBasisMonat,
        vorgaenge: vorgaenge.data ?? [],
      })
      : null,
    [vertrag, vorgaenge.data]
  );

  // Vorbelegen einmal je Öffnen, sobald Reihe (und am Vertrag die Vorgänge) da sind — nicht bei jedem Neuladen,
  // sonst fielen Eingaben still zurück (wie RentIncreaseModal bis 27.10.2026)
  const vorbelegt = useRef<string | null>(null);
  const bereit = reihe.isSuccess && (!vertragId || !vorgaenge.isLoading);
  useEffect(() => {
    if (!open) {
      vorbelegt.current = null;
      return;
    }
    const schluessel = vertragId ?? "frei";
    if (!bereit || vorbelegt.current === schluessel) return;
    vorbelegt.current = schluessel;
    setBasisMonat(vorschlag?.monat ?? "");
    setNeuMonat(juengster?.monat ?? "");
    setKaltmieteText(vertrag && vertrag.kaltmiete > 0 ? betragFeld(vertrag.kaltmiete) : "");
    setZugangAm(format(new Date(), "yyyy-MM-dd"));
    setNeueKaltmieteEingabe(null);
  }, [open, bereit, vertragId, vorschlag, juengster, vertrag]);

  const vpiAlt = werte ? vpiImMonat(werte, basisMonat) : null;
  const vpiNeu = werte ? vpiImMonat(werte, neuMonat) : null;
  const kaltmiete = leseEuroBetrag(kaltmieteText);
  const monateGueltig = !!basisMonat && !!neuMonat && neuMonat > basisMonat;
  const ergebnis = monateGueltig && vpiAlt && vpiNeu && kaltmiete ? berechneIndexmiete(kaltmiete, vpiAlt, vpiNeu) : null;

  // Die neue Kaltmiete folgt dem Ergebnis, bis der Nutzer sie ändert; ein neues Ergebnis setzt sie wieder auf den Höchstbetrag
  const hoechstbetrag = ergebnis?.neueKaltmiete ?? null;
  useEffect(() => {
    setNeueKaltmieteEingabe(null);
  }, [hoechstbetrag]);
  const neueKaltmieteText = neueKaltmieteEingabe ?? (hoechstbetrag !== null ? betragFeld(hoechstbetrag) : "");

  const vorgaengeFehlen = !!vertragId && vorgaenge.isError;
  const basisFehler = basisMonat && vpiAlt === null ? `Für ${monatText(basisMonat)} liegt kein Indexstand vor.` : null;
  // Ist die letzte Festsetzung schon der jüngste veröffentlichte Monat (etwa bei einem neuen Vertrag), ist das kein
  // Eingabefehler: Es gibt nur noch nichts zu rechnen
  const nochKeinNeuerer = !!juengster && basisMonat === juengster.monat && neuMonat === juengster.monat;
  const neuFehler = neuMonat && vpiNeu === null
    ? `Für ${monatText(neuMonat)} liegt kein Indexstand vor.`
    : basisMonat && neuMonat && !monateGueltig && !nochKeinNeuerer
      ? "Der neue Indexstand muss nach dem der letzten Mietfestsetzung liegen."
      : null;
  const kaltmieteFehler = kaltmieteText.trim() === "" ? null : kaltmiete === undefined ? EURO_BETRAG_HINWEIS : kaltmiete === 0 ? "Bitte eine Miete über 0 € eintragen." : null;

  const basisHinweis = vpiAlt !== null
    ? `Indexstand ${indexText(vpiAlt)}`
    : vorschlag?.quelle === "unbekannt" && vorschlag.seit
      ? `Die Miete wurde am ${tagText(vorschlag.seit)} geändert. Den Monat aus dem letzten Erhöhungsschreiben wählen.`
      : "Steht im Mietvertrag oder im letzten Erhöhungsschreiben.";
  const basisHerkunft = vpiAlt === null || !vorschlag || vorschlag.monat !== basisMonat
    ? null
    : vorschlag.quelle === "vorgang"
      ? `Neuer Stand der letzten Indexanpassung (wirksam ab ${tagText(vorschlag.seit as string)})`
      : vorschlag.quelle === "vertrag"
        ? "Stand bei Vertragsschluss laut Vertrag"
        : "Monat des Mietbeginns – bitte mit dem Vertrag abgleichen";

  const letzterVorgangWirksam = (vorgaenge.data ?? [])
    .filter((v) => (v.status === "wirksam" || v.status === "zugestimmt") && v.wirksam_ab)
    .map((v) => v.wirksam_ab as string)
    .sort()
    .pop();
  const frueheste = vertrag ? fruehesteIndexanpassung(vertrag.startDatum, vertrag.letzteMieterhoehungAm, letzterVorgangWirksam) : null;
  const neueKaltmiete = leseEuroBetrag(neueKaltmieteText);
  const pruefung = vertrag && ergebnis
    ? pruefeIndexanpassung({
      alteKaltmiete: kaltmiete as number,
      neueKaltmiete: neueKaltmiete ?? null,
      ergebnis,
      zugangAm,
      heute: format(new Date(), "yyyy-MM-dd"),
      mietbeginn: vertrag.startDatum,
      fruehesteAnpassung: frueheste,
      vertragsende: vertrag.vertragsende,
      mietanpassungArt: vertrag.mietanpassungArt,
    })
    : null;
  // Gerechnet wird von der Miete im Feld; erfasst wird nur von der Miete am Vertrag
  const vonVertragsmiete = !!vertrag && kaltmiete !== null && kaltmiete !== undefined
    && Math.round(kaltmiete * 100) === Math.round(vertrag.kaltmiete * 100);
  const vereinbart = (vorgaenge.data ?? []).find((v) => v.status === "zugestimmt" && v.wirksam_ab);

  // Was das Erfassen sperrt, in dieser Reihenfolge; null, wenn erfasst werden kann (Review 30.11.2026: ohne die
  // früheren Vorgänge fehlten Basismonat und Jahresfrist, deshalb sperrt auch ein Ladefehler)
  const erfassenSperre: string | null = !vertrag || !ergebnis
    ? null
    : vorgaengeFehlen
      ? "Frühere Erhöhungen konnten nicht geladen werden. Bitte den Rechner neu öffnen."
      : vereinbart
        ? `Für diesen Vertrag ist schon eine Erhöhung vereinbart (wirksam ab ${tagText(vereinbart.wirksam_ab as string)}). Eine weitere ist erst danach möglich.`
        : !vonVertragsmiete
          ? `Erfasst wird von der Miete am Vertrag (${euroText(vertrag.kaltmiete)}). Bitte diese oben eintragen.`
          : neueKaltmiete === undefined
            ? EURO_BETRAG_HINWEIS
            : pruefung && "fehler" in pruefung
              ? pruefung.fehler
              : null;
  const erfassbar = !!pruefung && "wirksamAb" in pruefung && !erfassenSperre;

  const erfassen = async () => {
    if (!vertrag || !ergebnis || !pruefung || "fehler" in pruefung || erfassenSperre || !vpiAlt || !vpiNeu || !neueKaltmiete) return;
    setSpeichert(true);
    const angaben = {
      mietvertragId: vertrag.id,
      alteKaltmiete: vertrag.kaltmiete,
      betriebskosten: vertrag.betriebskosten,
      neueKaltmiete,
      zugangAm,
      wirksamAb: pruefung.wirksamAb,
      indexAlt: { monat: basisMonat, wert: vpiAlt },
      indexNeu: { monat: neuMonat, wert: vpiNeu },
      basisjahr: reihe.data?.basisjahr ?? 2020,
    };
    const e = await indexanpassungAlsVorgangAnlegen(angaben);
    setSpeichert(false);
    if (!e.ok) {
      toast({ title: "Indexanpassung nicht erfasst", description: e.meldung, variant: "destructive" });
      return;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: vereinbarteMieterhoehungKey(vertrag.id) }),
      queryClient.invalidateQueries({ queryKey: indexVorgaengeKey(vertrag.id) }),
      queryClient.invalidateQueries({ queryKey: ["rent-increase-eligibility"] }),
      queryClient.invalidateQueries({ queryKey: ["mietvertrag-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["alle-mietvertrag-immobilie"] }),
      queryClient.invalidateQueries({ queryKey: ["rueckstaende"] }),
      queryClient.invalidateQueries({ queryKey: ["mietforderungen", vertrag.id] }),
    ]);
    toast(erhoehungsMeldung(e, pruefung.wirksamAb, neueKaltmiete));
    logActivity("mieterhoehung_dokumentiert", "mietvertrag", vertrag.id, {
      art: "index",
      altKaltmiete: vertrag.kaltmiete,
      neueKaltmiete,
      giltAb: pruefung.wirksamAb,
      zugangAm,
      indexAlt: `${basisMonat} ${vpiAlt}`,
      indexNeu: `${neuMonat} ${vpiNeu}`,
    });
    onOpenChange(false);
  };

  const zeile = (titel: string, wert: string) => (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-2 text-sm">
      <dt className="text-muted-foreground">{titel}</dt>
      <dd className="tabular-nums text-foreground">{wert}</dd>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Indexmiete berechnen</DialogTitle>
          <DialogDescription>
            Neue Nettokaltmiete nach dem Verbraucherpreisindex (§ 557b BGB).
          </DialogDescription>
        </DialogHeader>

        {reihe.isLoading || (reihe.isSuccess && !bereit) ? (
          <p className="text-sm text-muted-foreground">Indexstände werden geladen …</p>
        ) : reihe.isError ? (
          <p className="text-sm text-destructive" role="alert">Die Indexstände konnten nicht geladen werden. Bitte später erneut öffnen.</p>
        ) : !werte || werte.length === 0 ? (
          <p className="text-sm text-muted-foreground">Es sind noch keine Indexstände hinterlegt.</p>
        ) : (
          <div className="space-y-6">
            <div className="grid gap-8 sm:grid-cols-2">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="index-basis-monat">Letzte Mietfestsetzung</Label>
                  <Input
                    id="index-basis-monat"
                    type="month"
                    value={basisMonat}
                    min={fruehester?.monat}
                    max={juengster?.monat}
                    placeholder="JJJJ-MM"
                    onChange={(e) => setBasisMonat(e.target.value)}
                    aria-invalid={!!basisFehler}
                    aria-describedby="index-basis-hinweis"
                  />
                  {basisFehler
                    ? <p id="index-basis-hinweis" className="text-xs text-destructive" role="alert">{basisFehler}</p>
                    : <p id="index-basis-hinweis" className="text-xs text-muted-foreground">{basisHerkunft ? `${basisHinweis} · ${basisHerkunft}` : basisHinweis}</p>}
                  {vorgaengeFehlen && (
                    <p className="text-xs text-warning" role="alert">Frühere Erhöhungen konnten nicht geladen werden. Den Monat bitte mit dem letzten Schreiben abgleichen.</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="index-neu-monat">Neuer Indexstand</Label>
                  <Input
                    id="index-neu-monat"
                    type="month"
                    value={neuMonat}
                    min={fruehester?.monat}
                    max={juengster?.monat}
                    placeholder="JJJJ-MM"
                    onChange={(e) => setNeuMonat(e.target.value)}
                    aria-invalid={!!neuFehler}
                    aria-describedby="index-neu-hinweis"
                  />
                  {neuFehler
                    ? <p id="index-neu-hinweis" className="text-xs text-destructive" role="alert">{neuFehler}</p>
                    : <p id="index-neu-hinweis" className="text-xs text-muted-foreground">
                      {nochKeinNeuerer
                        ? `Seit ${monatText(juengster.monat)} ist noch kein neuerer Indexstand veröffentlicht.`
                        : <>
                          {vpiNeu !== null ? `Indexstand ${indexText(vpiNeu)} · ` : ""}
                          Zuletzt veröffentlicht: {juengster ? monatText(juengster.monat) : "–"}
                        </>}
                    </p>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="index-kaltmiete">Aktuelle Nettokaltmiete (€)</Label>
                  <Input
                    id="index-kaltmiete"
                    type="number"
                    value={kaltmieteText}
                    placeholder="z. B. 800"
                    onChange={(e) => setKaltmieteText(e.target.value)}
                    aria-invalid={!!kaltmieteFehler}
                    aria-describedby="index-kaltmiete-hinweis"
                  />
                  {kaltmieteFehler
                    ? <p id="index-kaltmiete-hinweis" className="text-xs text-destructive" role="alert">{kaltmieteFehler}</p>
                    : <p id="index-kaltmiete-hinweis" className="text-xs text-muted-foreground">Die Miete, die heute gezahlt wird, ohne Betriebskosten.</p>}
                </div>
              </div>

              <div className="border-t border-foreground pt-3" aria-live="polite">
                <p className="eyebrow">Neue Miete</p>
                <p className="mt-1 text-4xl font-light tabular-nums text-foreground">
                  {ergebnis ? euroText(ergebnis.neueKaltmiete) : "–"}
                </p>
                {!ergebnis && (
                  <p className="mt-1 text-xs text-muted-foreground">Beide Monate wählen und die Miete eintragen.</p>
                )}
                <dl className="mt-4">
                  {zeile("Bisherige Miete", kaltmiete ? euroText(kaltmiete) : "–")}
                  {zeile("Veränderung in €", ergebnis
                    ? `${ergebnis.veraenderungEuro > 0 ? "+" : ergebnis.veraenderungEuro < 0 ? "−" : "±"}${euroText(Math.abs(ergebnis.veraenderungEuro))}`
                    : "–")}
                  {zeile("Indexstände", vpiAlt !== null && vpiNeu !== null && monateGueltig ? `${indexText(vpiAlt)} → ${indexText(vpiNeu)}` : "–")}
                  {zeile("VPI-Veränderung", ergebnis ? prozentText(ergebnis.veraenderungProzent) : "–")}
                </dl>
                {ergebnis?.richtung === "senkung" && (
                  <p className="mt-3 text-xs text-warning">
                    Der Index ist gesunken. Der Mieter kann eine Senkung in dieser Höhe verlangen.
                  </p>
                )}
              </div>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              Neue Miete = aktuelle Miete × (neuer Index ÷ alter Index), auf den Cent abgerundet. Die Miete muss seit der
              letzten Änderung ein Jahr unverändert sein. Die Erklärung in Textform nennt die Änderung des Index und die
              neue Miete; diese gilt ab Beginn des übernächsten Monats nach Zugang. Eine Kappungsgrenze gibt es nicht.
            </p>

            {vertrag && isAdmin && (
              <section aria-labelledby="index-erfassen-titel" className="space-y-4 border-t border-border pt-4">
                <div>
                  <h3 id="index-erfassen-titel" className="text-base font-normal text-foreground">Indexanpassung erfassen</h3>
                  <p className="text-xs text-muted-foreground">
                    Die neue Miete gilt ab dem Wirksamkeitstag; bis dahin bleiben Vertragsmiete und Forderungen
                    unverändert. Das Schreiben an den Mieter ist nicht Teil des Vorgangs.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="index-zugang">Erklärung geht zu am</Label>
                    <Input id="index-zugang" type="date" value={zugangAm} onChange={(e) => setZugangAm(e.target.value)} />
                    <p className="text-xs text-muted-foreground">
                      {pruefung && "wirksamAb" in pruefung
                        ? `Neue Miete ab ${tagText(pruefung.wirksamAb)}`
                        : frueheste ? `Frühestens ab ${tagText(frueheste)} (ein Jahr nach der letzten Änderung)` : " "}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="index-neue-kaltmiete">Neue Kaltmiete (€)</Label>
                    <Input
                      id="index-neue-kaltmiete"
                      type="number"
                      value={neueKaltmieteText}
                      onChange={(e) => setNeueKaltmieteEingabe(e.target.value)}
                      disabled={!ergebnis}
                    />
                    <p className="text-xs text-muted-foreground">
                      {hoechstbetrag !== null ? `Höchstens ${euroText(hoechstbetrag)}; abrunden ist erlaubt.` : " "}
                    </p>
                  </div>
                </div>
                {erfassenSperre && (
                  <p className="text-xs text-destructive" role="alert">{erfassenSperre}</p>
                )}
                <div className="flex justify-end">
                  <Button onClick={erfassen} disabled={speichert || !erfassbar}>
                    {speichert ? "Wird erfasst …" : "Indexanpassung erfassen"}
                  </Button>
                </div>
              </section>
            )}

            <p className="text-xs text-muted-foreground">
              Indexstände: Statistisches Bundesamt, Verbraucherpreisindex (Basis {reihe.data?.basisjahr ?? 2020} = 100),
              Stand {juengster ? monatText(juengster.monat) : "–"}.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default IndexmieteRechner;
