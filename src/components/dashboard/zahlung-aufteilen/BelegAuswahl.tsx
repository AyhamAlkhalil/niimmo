import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, FileText, Loader2, Paperclip, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { supabase } from "@/integrations/supabase/client";
import { useDocumentUpload } from "@/hooks/useDocumentUpload";
import { cn } from "@/lib/utils";
import { formatIsoDatum } from "@/utils/zahlungenAnsicht";

/**
 * Beleg eines Teils (Rechnung, Zahlungsavis): ein Dokument des Vertrags oder Objekts wählen oder hier hochladen.
 * Hochgeladen wird wie überall über useDocumentUpload (Kategorie „Rechnung“), damit die Datei im Reiter Dokumente
 * erscheint (eine Datei ohne Zeile in `dokumente` wäre unsichtbar).
 */

interface BelegAuswahlProps {
  belegId: string | null;
  mietvertragId: string | null;
  immobilieId: string | null;
  onWahl: (id: string | null) => void;
  nummer: number;
}

interface DokumentZeile {
  id: string;
  titel: string | null;
  kategorie: string | null;
  hochgeladen_am: string | null;
}

export function BelegAuswahl({ belegId, mietvertragId, immobilieId, onWahl, nummer }: BelegAuswahlProps) {
  const [offen, setOffen] = useState(false);
  const dateiRef = useRef<HTMLInputElement>(null);
  const { uploadDocument, uploading } = useDocumentUpload();
  const ziel = mietvertragId ? { spalte: "mietvertrag_id", id: mietvertragId } : immobilieId ? { spalte: "immobilie_id", id: immobilieId } : null;

  const { data: dokumente = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["belege-fuer-aufteilung", ziel?.spalte, ziel?.id],
    queryFn: async (): Promise<DokumentZeile[]> => {
      if (!ziel) return [];
      const { data, error } = await supabase
        .from("dokumente")
        .select("id, titel, kategorie, hochgeladen_am")
        .eq(ziel.spalte as "mietvertrag_id", ziel.id)
        .or("geloescht.is.null,geloescht.eq.false")
        .order("hochgeladen_am", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as DokumentZeile[];
    },
    enabled: offen && !!ziel,
    staleTime: 30 * 1000,
  });

  // Der gewählte Beleg (auch wenn er an einem anderen Ziel hängt, etwa nach einem Wechsel des Teils)
  const { data: gewaehlt } = useQuery({
    queryKey: ["beleg-titel", belegId],
    queryFn: async () => {
      const { data, error } = await supabase.from("dokumente").select("id, titel").eq("id", belegId as string).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!belegId,
    staleTime: 60 * 1000,
  });

  const hochladen = async (datei: File) => {
    if (!ziel) return;
    try {
      const doc = await uploadDocument(datei, {
        kategorie: "Rechnung",
        mietvertragId: mietvertragId ?? undefined,
        immobilieId: mietvertragId ? undefined : (immobilieId ?? undefined),
      });
      if (doc?.id) {
        onWahl(doc.id);
        await refetch();
        setOffen(false);
      }
    } catch {
      // useDocumentUpload meldet den Fehler selbst
    }
  };

  return (
    <Popover open={offen} onOpenChange={setOffen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("h-8 max-w-[14rem] justify-start gap-1.5 px-2 text-xs", belegId ? "text-foreground" : "text-muted-foreground")}
          aria-label={`Beleg zu Teil ${nummer}`}
        >
          <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{belegId ? gewaehlt?.titel || "Beleg" : "Beleg"}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-medium">Beleg zu Teil {nummer}</p>
          {belegId && (
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onWahl(null)}>
              <X className="mr-1 h-3.5 w-3.5" />
              Lösen
            </Button>
          )}
        </div>
        {!ziel ? (
          <p className="p-3 text-sm text-muted-foreground">Erst einen Vertrag oder ein Objekt wählen — der Beleg wird dort abgelegt.</p>
        ) : (
          <>
            <ScrollArea className="max-h-64">
              {isLoading ? (
                <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Lädt …
                </p>
              ) : isError ? (
                <p className="p-3 text-sm text-destructive">Dokumente konnten nicht geladen werden.</p>
              ) : dokumente.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">Noch keine Dokumente an diesem {mietvertragId ? "Vertrag" : "Objekt"}.</p>
              ) : (
                <ul className="py-1">
                  {dokumente.map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                        onClick={() => {
                          onWahl(d.id);
                          setOffen(false);
                        }}
                      >
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{d.titel || "Ohne Titel"}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[d.kategorie, formatIsoDatum(d.hochgeladen_am)].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        {belegId === d.id && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </ScrollArea>
            <div className="border-t p-2">
              <input
                ref={dateiRef}
                type="file"
                accept="application/pdf,image/*"
                className="hidden"
                onChange={(e) => {
                  const datei = e.target.files?.[0];
                  e.target.value = "";
                  if (datei) void hochladen(datei);
                }}
              />
              <Button type="button" variant="outline" size="sm" className="w-full" disabled={uploading} onClick={() => dateiRef.current?.click()}>
                {uploading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
                Rechnung oder Avis hochladen
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
