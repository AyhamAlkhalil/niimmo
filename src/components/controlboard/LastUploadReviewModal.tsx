import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CheckCircle2, AlertTriangle, FileText, Loader2, Split } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ZahlungAufteilenDialog } from "@/components/dashboard/zahlung-aufteilen/ZahlungAufteilenDialog";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { alleSeiten } from "@/utils/supabaseSeiten";
import type { ProtokollEintrag } from "@/utils/bankimportUebernahme";
import { format } from "date-fns";

interface LastUploadReviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  upload: {
    id: string;
    dateiname: string;
    hochgeladen_am: string;
    anzahl_datensaetze: number | null;
    /** Seit 17.12.2026 gesetzt: Die Buchungen tragen dann csv_upload_id. */
    abgeschlossen_am?: string | null;
    status?: string | null;
    /** Protokoll je Dateizeile (utils/bankimportUebernahme.ts, ProtokollEintrag). */
    protokoll?: unknown;
  };
}

/** Was im Protokoll nicht „gespeichert“ ist: übersprungen, vielleicht vorhanden, nicht lesbar, Fehler (17.12.2026). */
const PROTOKOLL_LABEL: Record<string, string> = {
  vorhanden: "schon im Bestand",
  vorhanden_abweichend: "im Bestand, anders geschrieben",
  schon_vorhanden: "inzwischen im Bestand",
  unsicher_nicht_uebernommen: "vielleicht vorhanden, nicht übernommen",
  nicht_lesbar: "nicht lesbar",
  fehler: "Fehler",
};

function protokollHinweise(protokoll: unknown): ProtokollEintrag[] {
  if (!Array.isArray(protokoll)) return [];
  return (protokoll as ProtokollEintrag[]).filter((e) => e && e.status !== "gespeichert");
}

export function LastUploadReviewModal({ open, onOpenChange, upload }: LastUploadReviewModalProps) {
  // Direkt nach dem Import aufteilen, ohne vorherige Zuordnung (17.12.2026)
  const [aufteilenId, setAufteilenId] = useState<string | null>(null);
  // Fetch payments imported around the upload time
  const { data: payments, isLoading } = useQuery({
    queryKey: ['last-upload-payments', upload.id],
    queryFn: async () => {
      // Seit 17.12.2026 trägt jede Buchung ihren Import (csv_upload_id). Ältere Importe nur über das
      // Zeitfenster: Die Buchungen entstanden vor dem Protokolleintrag, daher ~5 Minuten zurück.
      const mitBezug = Boolean(upload.abgeschlossen_am) || upload.status === 'laeuft';
      const uploadTime = new Date(upload.hochgeladen_am);
      const fromTime = new Date(uploadTime.getTime() - 5 * 60 * 1000).toISOString();
      const toTime = new Date(uploadTime.getTime() + 60 * 1000).toISOString();

      // Seitenweise: Ein Kontoauszug mit mehr als 1000 Buchungen zeigte bis zum 27.10.2026 still nur 1000
      const data = await alleSeiten<any>((von, bis, mitZaehlung) => {
        const abfrage = supabase.from('zahlungen').select('*', { count: mitZaehlung ? 'exact' : undefined });
        const gefiltert = mitBezug
          ? abfrage.eq('csv_upload_id', upload.id)
          : abfrage.gte('import_datum', fromTime).lte('import_datum', toTime);
        return gefiltert.order('buchungsdatum', { ascending: false }).order('id').range(von, bis);
      });

      // Enrich with contract/mieter info
      const contractIds = [...new Set((data || []).filter(z => z.mietvertrag_id).map(z => z.mietvertrag_id!))];
      const immobilieIds = [...new Set((data || []).filter(z => z.immobilie_id && !z.mietvertrag_id).map(z => z.immobilie_id!))];

      const contractMap = new Map<string, { mieter_name: string; immobilie_name: string }>();
      if (contractIds.length > 0) {
        const { data: contracts } = await supabase
          .from('mietvertrag')
          .select(`
            id, einheit_id,
            einheiten:einheit_id (etage, immobilien:immobilie_id (name)),
            mietvertrag_mieter (mieter:mieter_id (vorname, nachname))
          `)
          .in('id', contractIds);

        contracts?.forEach((c: any) => {
          const mieterNames = c.mietvertrag_mieter?.map((mm: any) =>
            `${mm.mieter?.vorname || ''} ${mm.mieter?.nachname || ''}`.trim()
          ).filter(Boolean).join(', ') || '';
          const immobilie = c.einheiten?.immobilien;
          contractMap.set(c.id, {
            mieter_name: mieterNames,
            immobilie_name: `${immobilie?.name || ''} ${c.einheiten?.etage || ''}`.trim(),
          });
        });
      }

      const immobilieMap = new Map<string, string>();
      if (immobilieIds.length > 0) {
        const { data: immobilien } = await supabase
          .from('immobilien')
          .select('id, name')
          .in('id', immobilieIds);
        immobilien?.forEach((i: any) => immobilieMap.set(i.id, i.name));
      }

      return (data || []).map(z => ({
        ...z,
        mieter_name: z.mietvertrag_id ? contractMap.get(z.mietvertrag_id)?.mieter_name || null : null,
        immobilie_name: z.mietvertrag_id
          ? contractMap.get(z.mietvertrag_id)?.immobilie_name || null
          : z.immobilie_id ? immobilieMap.get(z.immobilie_id) || null : null,
      }));
    },
    enabled: open,
  });

  const formatBetrag = (betrag: number) =>
    new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(betrag);

  const getKategorieBadge = (kategorie: string | null) => {
    const colors: Record<string, string> = {
      Miete: "bg-blue-100 text-blue-800 border-blue-200",
      Mietkaution: "bg-purple-100 text-purple-800 border-purple-200",
      Rücklastschrift: "bg-red-100 text-red-800 border-red-200",
      Nichtmiete: "bg-gray-100 text-gray-800 border-gray-200",
      Nebenkosten: "bg-teal-100 text-teal-800 border-teal-200",
      Ignorieren: "bg-gray-100 text-gray-500 border-gray-200",
    };
    if (!kategorie) return <Badge variant="outline">Keine</Badge>;
    return <Badge className={colors[kategorie] || "bg-gray-100"}>{kategorie}</Badge>;
  };

  const zugeordnet = payments?.filter(p => p.mietvertrag_id || p.immobilie_id).length || 0;
  const nichtZugeordnet = payments?.filter(p => !p.mietvertrag_id && !p.immobilie_id).length || 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[90vw] w-[1200px] h-[80vh] flex flex-col overflow-hidden">
        <DialogHeader className="flex-shrink-0">
          <DialogTitle className="flex items-center gap-2 text-xl">
            <FileText className="h-5 w-5 text-primary" />
            Upload-Ergebnis: {upload.dateiname}
          </DialogTitle>
          <p className="text-sm text-muted-foreground">
            Hochgeladen am {format(new Date(upload.hochgeladen_am), 'dd.MM.yyyy HH:mm')}
            {upload.anzahl_datensaetze != null && ` • ${upload.anzahl_datensaetze} gespeichert`}
          </p>
          {protokollHinweise(upload.protokoll).length > 0 && (
            <details className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium">
                Importprotokoll: {protokollHinweise(upload.protokoll).length} Zeile(n) nicht angelegt
              </summary>
              <ul className="mt-2 max-h-40 space-y-0.5 overflow-auto tabular-nums">
                {protokollHinweise(upload.protokoll).map((e, i) => (
                  <li key={i}>
                    {e.zeile != null ? `Zeile ${e.zeile}` : "–"} · {PROTOKOLL_LABEL[e.status] ?? e.status}
                    {e.datum && ` · ${e.datum}`}
                    {e.betrag != null && ` · ${e.betrag} €`}
                    {e.grund && <span className="text-muted-foreground"> · {e.grund}</span>}
                    {e.text && <span className="text-muted-foreground"> · {e.text}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </DialogHeader>

        {/* Stats */}
        {payments && (
          <div className="grid grid-cols-3 gap-2 py-2 border-b flex-shrink-0">
            <div className="bg-muted/50 rounded-lg p-2 text-center">
              <div className="text-xl font-bold">{payments.length}</div>
              <div className="text-xs text-muted-foreground">Gesamt</div>
            </div>
            <div className="bg-green-50 rounded-lg p-2 text-center">
              <div className="text-xl font-bold text-green-700">{zugeordnet}</div>
              <div className="text-xs text-green-600">Zugeordnet</div>
            </div>
            <div className="bg-amber-50 rounded-lg p-2 text-center">
              <div className="text-xl font-bold text-amber-700">{nichtZugeordnet}</div>
              <div className="text-xs text-amber-600">Nicht zugeordnet</div>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {isLoading ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : payments && payments.length > 0 ? (
            <ScrollArea className="h-full">
              <Table>
                <TableHeader className="sticky top-0 bg-background z-10">
                  <TableRow>
                    <TableHead className="w-[40px]">Status</TableHead>
                    <TableHead className="w-[90px]">Datum</TableHead>
                    <TableHead className="text-right w-[100px]">Betrag</TableHead>
                    <TableHead className="w-[150px]">Empfänger/Absender</TableHead>
                    <TableHead className="min-w-[200px]">Verwendungszweck</TableHead>
                    <TableHead className="w-[100px]">Kategorie</TableHead>
                    <TableHead className="w-[180px]">Mieter</TableHead>
                    <TableHead className="w-[150px]">Immobilie</TableHead>
                    <TableHead className="w-[44px]"><span className="sr-only">Aktion</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((payment) => (
                    <TableRow
                      key={payment.id}
                      className={!payment.mietvertrag_id && !payment.immobilie_id && (payment.kategorie === 'Miete' || payment.kategorie === 'Betriebskostenabrechnung') ? "bg-amber-50/50" : ""}
                    >
                      <TableCell className="py-2">
                        {payment.mietvertrag_id || payment.immobilie_id ? (
                          <CheckCircle2 className="h-4 w-4 text-green-600" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-500" />
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap py-2 text-sm">
                        {format(new Date(payment.buchungsdatum), 'dd.MM.yy')}
                      </TableCell>
                      <TableCell className={`text-right py-2 font-medium ${payment.betrag < 0 ? 'text-red-600' : 'text-green-600'}`}>
                        {formatBetrag(payment.betrag)}
                      </TableCell>
                      <TableCell className="py-2 text-sm truncate max-w-[150px]">
                        {payment.empfaengername || '–'}
                      </TableCell>
                      <TableCell className="py-2 text-sm truncate max-w-[200px]" title={[payment.notiz, payment.verwendungszweck].filter(Boolean).join(' · ')}>
                        {payment.aufteilung_id && <Badge variant="outline" className="mr-1 px-1 py-0 text-[11px]">Teil</Badge>}
                        {payment.notiz ? `${payment.notiz} · ` : ''}
                        {payment.verwendungszweck || '–'}
                      </TableCell>
                      <TableCell className="py-2">
                        {getKategorieBadge(payment.kategorie)}
                      </TableCell>
                      <TableCell className="py-2 text-sm">
                        {payment.mieter_name || '–'}
                      </TableCell>
                      <TableCell className="py-2 text-sm truncate max-w-[150px]">
                        {payment.immobilie_name || '–'}
                      </TableCell>
                      <TableCell className="py-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          title={payment.aufteilung_id ? 'Aufteilung bearbeiten' : 'Zahlung aufteilen'}
                          aria-label={payment.aufteilung_id ? 'Aufteilung bearbeiten' : 'Zahlung aufteilen'}
                          onClick={() => setAufteilenId(payment.id)}
                        >
                          <Split className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground">
              Keine Zahlungen für diesen Upload gefunden.
            </div>
          )}
        </div>
      </DialogContent>
      <ZahlungAufteilenDialog
        open={aufteilenId !== null}
        onOpenChange={(offen) => !offen && setAufteilenId(null)}
        zahlungId={aufteilenId}
      />
    </Dialog>
  );
}
