import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Droplet, Flame, Gauge, Loader2, Pencil, Thermometer, Zap } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useZaehler } from "@/lib/zaehler";
import { getVertragsende } from "@/utils/contractUtils";
import { ablesungHerkunft, juengsteAblesung, verbrauchGrundText, vertragsstand, vertragsverbrauch, type Vertragsstand } from "@/utils/zaehler";
import { vertragZaehlerarten, type ObjektZaehlerKonfiguration } from "@/utils/zaehlerarten";
import { zaehlerstandAnzeige } from "@/utils/zaehlerstandUtils";
import { ZaehlerHistorie } from "../ZaehlerHistorie";
import { ZaehlerDialog } from "../zaehler/ZaehlerDialog";
import { datumText, zaehlerMasseinheit, zaehlerTypName } from "../zaehler/zaehlerDarstellung";
import { VertragszaehlerstandDialog } from "./VertragszaehlerstandDialog";

type Zaehlerart = "kaltwasser" | "warmwasser" | "strom" | "gas";
type Anlass = "einzug" | "auszug";

/** Vom Vertrag gelesene Felder */
type VertragMitStaenden = {
  id: string;
  start_datum?: string | null;
  ende_datum?: string | null;
  kuendigungsdatum?: string | null;
} & Partial<Record<`${Zaehlerart}_${Anlass}`, number | string | null>>;

interface MietvertragMeterReadingsProps {
  vertrag: VertragMitStaenden;
  einheit?: { id: string } | null;
  /** Objekt der Einheit: bestimmt, welche Zählerarten erscheinen (utils/zaehlerarten.ts) */
  immobilie?: ObjektZaehlerKonfiguration | null;
}

const DARSTELLUNG: Record<Zaehlerart, { symbol: typeof Zap; farbe: string; chip: string }> = {
  kaltwasser: { symbol: Droplet, farbe: "text-navy-600", chip: "bg-navy-50 ring-navy-100" },
  warmwasser: { symbol: Thermometer, farbe: "text-terracotta-600", chip: "bg-terracotta-50 ring-terracotta-100" },
  strom: { symbol: Zap, farbe: "text-gold-600", chip: "bg-gold-50 ring-gold-100" },
  gas: { symbol: Flame, farbe: "text-crimson-600", chip: "bg-crimson-50 ring-crimson-100" },
};

const mengeText = (menge: number) => menge.toLocaleString("de-DE", { maximumFractionDigits: 3 });

/**
 * Zählerstände und Verbrauch eines Mietverhältnisses. Seit dem 23.12.2026 aus Zählern und Ablesungen: Ein- und
 * Auszugsstand zeigen Ablesetag, Zähler und Herkunft; ein fehlender oder unbelegter Stand steht als solcher da. Bis dahin
 * rechnete die Karte „aktueller Stand minus Einzugsstand“, auch wenn beide zu verschiedenen Zählern gehörten.
 */
export function MietvertragMeterReadings({ vertrag, einheit, immobilie }: MietvertragMeterReadingsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [standDialog, setStandDialog] = useState<{ typ: Zaehlerart; anlass: Anlass } | null>(null);
  const [zaehlerDialog, setZaehlerDialog] = useState<Zaehlerart | null>(null);
  const ort = einheit?.id ? { einheitId: einheit.id } : null;
  const { data, isLoading, error, refetch } = useZaehler(ort);

  const heute = format(new Date(), "yyyy-MM-dd");
  const ende = getVertragsende(vertrag)?.slice(0, 10) ?? null;
  const beendet = !!ende && ende < heute;
  const zaehler = data?.zaehler ?? [];
  const ablesungen = data?.ablesungen ?? [];

  // Nur Zählerarten, die das Objekt hat (24.11.2026), dazu jede mit erfasstem Ein- oder Auszugsstand
  const karten = (vertragZaehlerarten(immobilie, vertrag) as Zaehlerart[]).map((typ) => {
    const eingebaut = zaehler.find((z) => z.zaehler_typ === typ && z.status === "eingebaut") ?? null;
    return {
      typ,
      eingebaut,
      frueher: zaehler.filter((z) => z.zaehler_typ === typ && z.status === "ausgebaut").length,
      letzte: eingebaut ? juengsteAblesung(eingebaut.id, ablesungen, heute) : null,
      auszug: vertragsstand(vertrag.id, typ, "auszug", vertrag[`${typ}_auszug`], ablesungen),
      verbrauch: vertragsverbrauch({
        vertragId: vertrag.id, typ, beendet, einzugAmVertrag: vertrag[`${typ}_einzug`], auszugAmVertrag: vertrag[`${typ}_auszug`], zaehler, ablesungen, heute,
        mietbeginn: vertrag.start_datum,
      }),
      einheitText: zaehlerMasseinheit(typ),
    };
  });
  // Ohne Zähler und ohne Stand gibt es an diesem Platz nichts, was fehlen könnte
  const ohneEinzug = karten.filter((k) => k.eingebaut && k.verbrauch.einzug.art === "fehlt");
  const juengste = karten.map((k) => k.letzte?.datum).filter((d): d is string => !!d).sort().at(-1);

  const nummerVon = (zaehlerId: string) => zaehler.find((z) => z.id === zaehlerId)?.nummer ?? "ohne Nummer";

  const standFeld = (typ: Zaehlerart, anlass: Anlass, stand: Vertragsstand, mehrereZaehler: boolean) => (
    <div className="rounded-lg border border-border/80 bg-neutral-50/60 p-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
        <span className={`h-1.5 w-1.5 rounded-full ${anlass === "einzug" ? "bg-forest-500" : "bg-brand"}`} aria-hidden="true" />
        {anlass === "einzug" ? "Einzugsstand" : "Auszugsstand"}
        <Button
          type="button" variant="ghost" size="sm" className="-my-1 ml-auto h-7 w-7 p-0"
          aria-label={`${zaehlerTypName(typ)}: ${anlass === "einzug" ? "Einzugsstand" : "Auszugsstand"} bearbeiten`}
          onClick={() => setStandDialog({ typ, anlass })}
        >
          <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </div>
      {stand.art === "fehlt" ? (
        <div className="text-sm text-muted-foreground">Nicht erfasst</div>
      ) : (
        <>
          <div className="font-medium tabular-nums text-foreground">{zaehlerstandAnzeige(stand.stand)}</div>
          {stand.art === "ablesung" ? (
            <div className="text-xs text-muted-foreground">
              am {datumText(stand.ablesung.datum)} · {ablesungHerkunft(stand.ablesung.quelle)}
              {mehrereZaehler && <span className="block tabular-nums">Nr. {nummerVon(stand.ablesung.zaehler_id)}</span>}
            </div>
          ) : (
            <div className="text-xs text-warning">Ablesedatum nicht hinterlegt</div>
          )}
        </>
      )}
    </div>
  );

  return (
    <Card className="overflow-hidden rounded-2xl">
      <Collapsible open={isOpen} onOpenChange={setIsOpen}>
        <CardHeader className="pb-4">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" className="group h-auto w-full justify-between p-0 hover:bg-transparent">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center border border-border/80 bg-muted/60 transition-colors group-hover:bg-muted">
                  <Gauge className="h-4 w-4 text-foreground/70" />
                </div>
                <div className="text-left">
                  <CardTitle className="text-lg">Zählerstände & Verbrauch</CardTitle>
                  {/* Solange nichts geladen ist, nichts behaupten */}
                  {data && (
                    <p className="text-xs font-normal text-muted-foreground">
                      {juengste ? `Letzte Ablesung ${datumText(juengste)}` : "Noch keine Ablesung an der Einheit"}
                      {ohneEinzug.length > 0 && <span className="text-warning"> · Einzugsstand fehlt: {ohneEinzug.map((k) => zaehlerTypName(k.typ)).join(", ")}</span>}
                    </p>
                  )}
                </div>
              </div>
              <div className="rounded-full p-2 transition-colors group-hover:bg-accent">
                {isOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
              </div>
            </Button>
          </CollapsibleTrigger>
        </CardHeader>

        {ort && isLoading && (
          <CardContent className="flex justify-center pt-0"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></CardContent>
        )}
        {error && (
          <CardContent className="flex items-center gap-3 pt-0 text-sm text-destructive">
            Zählerstände konnten nicht geladen werden.
            <Button variant="outline" size="sm" onClick={() => refetch()}>Erneut laden</Button>
          </CardContent>
        )}

        {/* Eingeklappt eine kurze Übersicht je Zähler (26.11.2026) */}
        {!isOpen && data && karten.length > 0 && (
          <CardContent className="pt-0">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {karten.map((k) => {
                const { symbol: Symbol, farbe } = DARSTELLUNG[k.typ];
                return (
                  <button type="button" key={k.typ} onClick={() => setIsOpen(true)} className="rounded-lg border border-border/70 bg-neutral-50/60 px-3 py-2 text-left transition-colors hover:border-neutral-300">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Symbol className={`h-3.5 w-3.5 ${farbe}`} />
                      {zaehlerTypName(k.typ)}
                    </div>
                    <div className="mt-1 font-medium tabular-nums text-foreground">{k.letzte ? zaehlerstandAnzeige(k.letzte.stand) : "—"}</div>
                    <div className="text-xs text-muted-foreground">{k.letzte ? `am ${datumText(k.letzte.datum)}` : "keine Ablesung"}</div>
                    {k.verbrauch.verbrauch !== null && (
                      <div className="mt-1 text-xs tabular-nums text-foreground/80">
                        +{mengeText(k.verbrauch.verbrauch)} {k.einheitText} {k.auszug.art !== "fehlt" ? "Einzug bis Auszug" : "seit Einzug"}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </CardContent>
        )}

        <CollapsibleContent className="animate-accordion-down">
          <CardContent className="space-y-4 border-t border-border/70 pt-5">
            {data && karten.map((k) => {
              const { symbol: Symbol, farbe, chip } = DARSTELLUNG[k.typ];
              const v = k.verbrauch;
              const bis = k.auszug.art !== "fehlt" ? "Verbrauch Einzug bis Auszug" : v.bis ? `Verbrauch seit Einzug (bis ${datumText(v.bis.datum)})` : "Verbrauch seit Einzug";
              return (
                <div key={k.typ} className="rounded-xl border border-border/80 bg-card p-5">
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className={`flex h-10 w-10 items-center justify-center rounded-full ring-1 ${chip}`}><Symbol className={`h-5 w-5 ${farbe}`} /></div>
                      <div>
                        <h3 className="font-semibold text-foreground">{zaehlerTypName(k.typ)}</h3>
                        <p className="text-sm tabular-nums text-muted-foreground">
                          {k.eingebaut?.nummer ? `Nr. ${k.eingebaut.nummer}` : "Zählernummer nicht erfasst"}
                          {k.eingebaut?.eingebaut_am ? ` · seit ${datumText(k.eingebaut.eingebaut_am)}` : ""}
                        </p>
                      </div>
                    </div>
                    {k.eingebaut && <Button type="button" variant="outline" size="sm" onClick={() => setZaehlerDialog(k.typ)}>Nummer / Wechsel</Button>}
                  </div>

                  <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                    {standFeld(k.typ, "einzug", v.einzug, k.frueher > 0)}
                    <div className="rounded-lg border border-border/80 bg-neutral-50/60 p-4">
                      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
                        <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" aria-hidden="true" />
                        Letzte Ablesung
                      </div>
                      {/* Nur Anzeige: erfasst und korrigiert wird in der Historie unten oder in der Zählerliste */}
                      {k.letzte ? (
                        <>
                          <div className="font-medium tabular-nums text-foreground">{zaehlerstandAnzeige(k.letzte.stand)}</div>
                          <div className="text-xs text-muted-foreground">am {datumText(k.letzte.datum)}{ende && k.letzte.datum > ende ? " · nach Vertragsende" : ""}</div>
                        </>
                      ) : (
                        <div className="text-sm text-muted-foreground">Nicht erfasst</div>
                      )}
                    </div>
                    {standFeld(k.typ, "auszug", k.auszug, k.frueher > 0)}
                  </div>

                  {v.verbrauch !== null ? (
                    <div className="flex items-center justify-between gap-4 rounded-lg border border-border/80 bg-muted/50 p-4">
                      <div className="text-sm">
                        <span className="font-medium text-foreground">{bis}</span>
                        {v.wechsel > 0 && <span className="block text-xs text-muted-foreground">über {v.wechsel === 1 ? "einen Zählerwechsel" : `${v.wechsel} Zählerwechsel`} gerechnet</span>}
                        {v.ohneDatum && <span className="block text-xs text-warning">Der genaue Zeitraum ist offen, ein Ablesedatum fehlt.</span>}
                      </div>
                      <div className="text-right">
                        <div className="font-display text-3xl leading-none tabular-nums text-foreground">{mengeText(v.verbrauch)}</div>
                        <div className="text-xs text-muted-foreground">{k.einheitText}</div>
                      </div>
                    </div>
                  ) : (
                    // Warum kein Verbrauch dasteht — bis zum 23.12.2026 fehlte die Zeile einfach
                    k.eingebaut && (
                      <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
                        {!["keine_spaetere_ablesung"].includes(v.gruende[0]?.art ?? "") && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />}
                        <span>
                          Verbrauch nicht berechenbar: {v.gruende.map(verbrauchGrundText).join("; ")}.
                          {v.mindestens !== null && v.mindestens > 0 && ` Belegt sind mindestens ${mengeText(v.mindestens)} ${k.einheitText}.`}
                        </span>
                      </p>
                    )
                  )}
                </div>
              );
            })}

            {/* Alle Ablesungen der Einheit, dieselbe Liste wie „Historie“ in der Zählerliste */}
            {einheit?.id && (
              <div className="rounded-xl border border-border/80 bg-card px-4 py-3">
                <ZaehlerHistorie einheitId={einheit.id} label="Alle Ablesungen der Einheit" />
              </div>
            )}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>

      {standDialog && data && (
        <VertragszaehlerstandDialog
          vertragId={vertrag.id}
          typ={standDialog.typ}
          anlass={standDialog.anlass}
          stand={vertragsstand(vertrag.id, standDialog.typ, standDialog.anlass, vertrag[`${standDialog.typ}_${standDialog.anlass}`], ablesungen)}
          daten={data}
          vertragstag={standDialog.anlass === "einzug" ? vertrag.start_datum ?? null : ende}
          onClose={() => setStandDialog(null)}
        />
      )}
      {zaehlerDialog && ort && <ZaehlerDialog ort={ort} typ={zaehlerDialog} onClose={() => setZaehlerDialog(null)} />}
    </Card>
  );
}
