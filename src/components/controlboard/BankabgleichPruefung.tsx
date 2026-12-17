import { useMemo, useState } from "react";
import { AlertTriangle, Download, FileSearch, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { alleSeiten } from "@/utils/supabaseSeiten";
import { kontoauszugLesen, textAusCsvDatei } from "@/utils/kontoauszugCsv";
import { formatEuro, formatIsoDatum } from "@/utils/zahlungenAnsicht";
import {
  BERICHT_ARTEN,
  berichtArtLabel,
  berichtCsv,
  pruefeDateien,
  pruefZeitraum,
  type BerichtArt,
  type BerichtBestand,
  type PruefBericht,
  type PruefDatei,
} from "@/utils/bankabgleichBericht";
import type { AufteilungsBuchung } from "../../../supabase/functions/_shared/bankabgleich.ts";

/**
 * Prüfmodus des Bankimports (17.12.2026): eine oder mehrere Bankdateien gegen den Bestand abgleichen.
 * Schreibt nichts — weder Zahlungen noch Importprotokoll. Gleiche Regeln wie der Import (utils/bankabgleichBericht.ts).
 */

type Sicht = BerichtArt | "nicht_lesbar" | "alle";

const MAX_ZEILEN_ANZEIGE = 2000;

const ART_KLASSE: Record<BerichtArt | "nicht_lesbar", string> = {
  fehlt: "text-destructive",
  nicht_eindeutig: "text-warning",
  moeglicherweise_doppelt: "text-warning",
  vorhanden_abweichend: "text-muted-foreground",
  vorhanden: "text-success",
  nur_im_bestand: "text-muted-foreground",
  nicht_lesbar: "text-destructive",
};

/** Wie process-payments (aufteilungenFehlen): nur „gibt es nicht“, nie z. B. eine verweigerte Berechtigung. */
function istFehlendeTabelle(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    (/zahlungen_aufteilungen/.test(error.message ?? "") && /does not exist|schema cache/.test(error.message ?? ""))
  );
}

async function ladeBestand(zeitraum: { von: string; bis: string }): Promise<BerichtBestand[]> {
  return alleSeiten<BerichtBestand>((von, bis, mitZaehlung) =>
    supabase
      .from("zahlungen")
      .select("*", { count: mitZaehlung ? "exact" : undefined })
      .gte("buchungsdatum", zeitraum.von)
      .lte("buchungsdatum", zeitraum.bis)
      .order("id")
      .range(von, bis)
      .then((a) => ({ data: a.data as unknown as BerichtBestand[] | null, error: a.error, count: a.count }))
  );
}

async function ladeAufteilungen(zeitraum: { von: string; bis: string }): Promise<AufteilungsBuchung[] | null> {
  try {
    return await alleSeiten<AufteilungsBuchung>((von, bis, mitZaehlung) =>
      supabase
        .from("zahlungen_aufteilungen")
        .select("*", { count: mitZaehlung ? "exact" : undefined })
        .gte("buchungsdatum", zeitraum.von)
        .lte("buchungsdatum", zeitraum.bis)
        .order("id")
        .range(von, bis)
        .then((a) => ({ data: a.data as unknown as AufteilungsBuchung[] | null, error: a.error, count: a.count }))
    );
  } catch (e: unknown) {
    // Ohne die Tabelle (vor Migration 20261217100000) gibt es keine Aufteilungen; jeder andere Fehler zählt
    if (e && typeof e === "object" && istFehlendeTabelle(e as { code?: string; message?: string })) return null;
    throw e;
  }
}

export function BankabgleichPruefung({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [dateien, setDateien] = useState<File[]>([]);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bericht, setBericht] = useState<PruefBericht | null>(null);
  const [ohneAufteilungen, setOhneAufteilungen] = useState(false);
  const [sicht, setSicht] = useState<Sicht>("fehlt");

  const pruefen = async () => {
    setLaeuft(true);
    setFehler(null);
    setBericht(null);
    try {
      const eingelesen: PruefDatei[] = [];
      for (const datei of dateien) {
        const { zahlungen, uebersprungeneZeilen, zeilenNummern } = kontoauszugLesen(textAusCsvDatei(await datei.arrayBuffer()));
        eingelesen.push({ name: datei.name, zeilen: zahlungen, zeilenNummern, nichtLesbar: uebersprungeneZeilen });
      }
      const zeitraum = pruefZeitraum(eingelesen);
      const [bestand, aufteilungen] = zeitraum ? await Promise.all([ladeBestand(zeitraum), ladeAufteilungen(zeitraum)]) : [[], []];
      const ergebnis = pruefeDateien(eingelesen, bestand, aufteilungen);
      setOhneAufteilungen(aufteilungen === null);
      setBericht(ergebnis);
      setSicht(ergebnis.gesamt.fehlt > 0 ? "fehlt" : ergebnis.gesamt.nicht_eindeutig > 0 ? "nicht_eindeutig" : "alle");
    } catch (e: unknown) {
      setFehler(e instanceof Error ? e.message : "Der Abgleich ist fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  };

  const sichtbar = useMemo(
    () => (bericht ? bericht.zeilen.filter((z) => sicht === "alle" || z.art === sicht) : []),
    [bericht, sicht]
  );

  const exportieren = () => {
    if (!bericht) return;
    const blob = new Blob([berichtCsv(bericht.zeilen)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bankabgleich_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sichten: Array<{ wert: Sicht; label: string; anzahl: number }> = bericht
    ? [
        ...BERICHT_ARTEN.map((a) => ({ wert: a.art as Sicht, label: a.label, anzahl: bericht.gesamt[a.art] })),
        { wert: "nicht_lesbar", label: "Nicht lesbar", anzahl: bericht.gesamt.nicht_lesbar },
        { wert: "alle", label: "Alle", anzahl: bericht.zeilen.length },
      ]
    : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="vollbild" aria-describedby={undefined}>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 pr-12">
          <DialogTitle className="text-base font-semibold">Bankdateien abgleichen</DialogTitle>
          <span className="text-xs text-muted-foreground">Prüfmodus — es wird nichts gespeichert</span>
        </div>

        <div className="flex shrink-0 flex-wrap items-end gap-3 border-b bg-card px-4 py-3">
          <div className="min-w-[16rem] flex-1">
            <Label htmlFor="abgleich-dateien">Kontoumsätze (eine oder mehrere CSV-Dateien)</Label>
            <Input
              id="abgleich-dateien"
              type="file"
              accept=".csv"
              multiple
              disabled={laeuft}
              onChange={(e) => setDateien(Array.from(e.target.files ?? []))}
              className="mt-1 cursor-pointer file:cursor-pointer"
            />
          </div>
          <Button onClick={pruefen} disabled={dateien.length === 0 || laeuft}>
            {laeuft ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSearch className="h-4 w-4" />}
            {laeuft ? "Wird abgeglichen …" : `${dateien.length || ""} ${dateien.length === 1 ? "Datei" : "Dateien"} abgleichen`.trim()}
          </Button>
          <Button variant="outline" onClick={exportieren} disabled={!bericht || bericht.zeilen.length === 0}>
            <Download className="h-4 w-4" />
            Differenzbericht (CSV)
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {fehler ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" />
              <p className="text-sm font-medium text-destructive">Abgleich fehlgeschlagen</p>
              <p className="max-w-lg text-xs text-muted-foreground">{fehler}</p>
            </div>
          ) : laeuft ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Bestand wird geladen und abgeglichen …
            </div>
          ) : !bericht ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-medium">Dateien wählen und abgleichen</p>
              <ul className="max-w-xl space-y-1 text-left text-xs text-muted-foreground">
                {BERICHT_ARTEN.map((a) => (
                  <li key={a.art}>
                    <span className="font-medium text-foreground">{a.label}:</span> {a.erklaerung}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="space-y-3 p-4">
              {ohneAufteilungen && (
                <p className="flex items-center gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Aufgeteilte Zahlungen konnten nicht geladen werden — eine schon aufgeteilte Buchung erscheint hier als „Fehlt im Bestand“.
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="h-8 text-xs">Datei</TableHead>
                    <TableHead className="h-8 text-xs">Zeitraum</TableHead>
                    <TableHead className="h-8 text-right text-xs">Zeilen</TableHead>
                    {BERICHT_ARTEN.map((a) => (
                      <TableHead key={a.art} className="h-8 text-right text-xs">{a.label}</TableHead>
                    ))}
                    <TableHead className="h-8 text-right text-xs">Nicht lesbar</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bericht.dateien.map((d, dateiIndex) => (
                    <TableRow key={dateiIndex} className="text-sm">
                      <TableCell className="max-w-[18rem] truncate py-1.5 font-medium" title={d.datei}>{d.datei}</TableCell>
                      <TableCell className="whitespace-nowrap py-1.5 tabular-nums text-muted-foreground">
                        {d.zeitraum ? `${formatIsoDatum(d.zeitraum.von)} – ${formatIsoDatum(d.zeitraum.bis)}` : "–"}
                      </TableCell>
                      <TableCell className="py-1.5 text-right tabular-nums">{d.zeilen_datei}</TableCell>
                      {BERICHT_ARTEN.map((a) => (
                        <TableCell key={a.art} className={cn("py-1.5 text-right tabular-nums", d.zaehler[a.art] > 0 && ART_KLASSE[a.art])}>
                          {d.zaehler[a.art]}
                        </TableCell>
                      ))}
                      <TableCell className={cn("py-1.5 text-right tabular-nums", d.zaehler.nicht_lesbar > 0 && ART_KLASSE.nicht_lesbar)}>
                        {d.zaehler.nicht_lesbar}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <ToggleGroup
                type="single"
                value={sicht}
                onValueChange={(v) => v && setSicht(v as Sicht)}
                aria-label="Nach Ergebnis filtern"
                className="flex-wrap justify-start gap-1"
              >
                {sichten.map((s) => (
                  <ToggleGroupItem key={s.wert} value={s.wert} className="h-8 gap-1.5 border px-2.5 text-xs data-[state=on]:bg-accent">
                    {s.label}
                    <span className="rounded bg-muted px-1 tabular-nums text-muted-foreground">{s.anzahl}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              {sichtbar.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Keine Buchungen in dieser Sicht.</p>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="h-8 text-xs">Ergebnis</TableHead>
                        <TableHead className="h-8 text-xs">Datei · Zeile</TableHead>
                        <TableHead className="h-8 text-xs">Tag</TableHead>
                        <TableHead className="h-8 text-right text-xs">Betrag</TableHead>
                        <TableHead className="h-8 text-xs">Empfänger / Verwendungszweck</TableHead>
                        <TableHead className="h-8 text-xs">Grund</TableHead>
                        <TableHead className="h-8 text-xs">Bestand</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {sichtbar.slice(0, MAX_ZEILEN_ANZEIGE).map((z, i) => (
                        <TableRow key={`${z.datei}-${z.zeile ?? "b"}-${z.bestand_ids[0] ?? i}-${i}`} className="text-xs">
                          <TableCell className={cn("whitespace-nowrap py-1.5 font-medium", ART_KLASSE[z.art])}>{berichtArtLabel(z.art)}</TableCell>
                          <TableCell className="whitespace-nowrap py-1.5 text-muted-foreground">
                            <span className="inline-block max-w-[10rem] truncate align-bottom" title={z.datei}>{z.datei}</span>
                            {z.zeile != null && <> · {z.zeile}</>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-1.5 tabular-nums">{z.buchungsdatum ? formatIsoDatum(z.buchungsdatum) : "–"}</TableCell>
                          <TableCell className="whitespace-nowrap py-1.5 text-right tabular-nums">{z.betrag == null ? "–" : formatEuro(z.betrag)}</TableCell>
                          <TableCell className="max-w-[28rem] py-1.5">
                            <span className="block truncate" title={`${z.empfaengername} · ${z.verwendungszweck}`}>
                              {[z.empfaengername, z.verwendungszweck].filter(Boolean).join(" · ") || "–"}
                            </span>
                          </TableCell>
                          <TableCell className="max-w-[20rem] py-1.5 text-muted-foreground">{z.grund}</TableCell>
                          <TableCell className="whitespace-nowrap py-1.5 text-muted-foreground">
                            {z.bestand_ids.length > 0
                              ? [z.bestand_kategorie, z.bestand_bezug === "vertrag" ? "mit Vertrag" : z.bestand_bezug === "objekt" ? "mit Objekt" : ""]
                                  .filter(Boolean)
                                  .join(" · ") || "ohne Kategorie"
                              : "–"}
                            {z.bestand_ids.length > 1 && <> · {z.bestand_ids.length} Kandidaten</>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {sichtbar.length > MAX_ZEILEN_ANZEIGE && (
                    <p className="text-center text-xs text-muted-foreground">
                      {MAX_ZEILEN_ANZEIGE} von {sichtbar.length} angezeigt — vollständig im Differenzbericht (CSV).
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
