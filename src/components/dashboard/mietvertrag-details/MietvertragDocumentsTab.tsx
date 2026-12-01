import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FileText, Download, Loader2, ArrowUpDown, ArrowUp, ArrowDown, Edit3, X, Eye, Plus, Upload, Trash2, AlertCircle, Mail, FilePenLine } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useState, useMemo } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDocumentUpload } from "@/hooks/useDocumentUpload";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DocumentDragDropZone } from "../DocumentDragDropZone";
import { dokumentOeffnen } from "@/lib/dokumentOeffnen";
import { downloadDateiname } from "@/utils/dokumentDateiname";
import type { Database } from "@/integrations/supabase/types";
import { istProtokollPdf, protokollArt } from "@/utils/uebergabeProtokolle";
import { UebergabeProtokollVersand } from "../handover/UebergabeProtokollVersand";
import { ablageMeldung, einordenbar, istAltbestand, legeVertragsdokumentAb, ordneVertragsdokumentEin } from "@/services/vertragsdokumentAblage";
import { DOKUMENTART_TEXT, DOKUMENTARTEN, type Dokumentart } from "@/utils/mietvertrag/fassungen";
import { mieterName } from "@/utils/benutzerName";

type DokumentKategorie = Database["public"]["Enums"]["kategorie"];

/**
 * Übergabeprotokolle lassen sich seit 28.10.2026 auch hier versenden — vorher nur direkt
 * nach dem Speichern im Übergabe-Dialog. Fotos derselben Kategorie gehen nicht als Anhang.
 */
const protokollVersendbar = (dok: { kategorie?: string | null; pfad?: string | null; titel?: string | null; dateityp?: string | null }) =>
  dok.kategorie === "Übergabeprotokoll" && !!dok.pfad && istProtokollPdf({ pfad: dok.pfad, titel: dok.titel ?? null, dateityp: dok.dateityp ?? null });

interface MietvertragDocumentsTabProps {
  /** undefined, solange nichts geladen ist */
  dokumente: any[] | undefined;
  /** Erstes Laden läuft */
  isLoading?: boolean;
  /** Letztes Laden ist gescheitert */
  ladeFehler?: boolean;
  /** Ein Neuladen läuft — „Erneut laden“ zeigt das, statt wie tot zu wirken */
  laedtNeu?: boolean;
  onErneutLaden?: () => void;
  formatDatum: (datum: string) => string;
  onDocumentsChange?: () => void;
  mietvertragId: string;
  /**
   * Der Vertrag wartet auf die unterschriebene Fassung (`unterschrift_ausstehend`). Wer sie hier als „Mietvertrag“
   * hochlädt, legt sie wie im Abschnitt „Mietvertrag“ ab — sonst bliebe der Vertrag als nicht unterschrieben stehen
   * (12.11.2026: überall derselbe Stand).
   */
  unterschriftAusstehend?: boolean;
}

type SortBy = 'kategorie' | 'titel' | 'datum';

/** Kurzform der Dokumentart für die Liste (30.11.2026) */
const ART_KURZ: Record<Dokumentart, string> = {
  entwurf: 'Entwurf',
  unterschrieben: 'unterschrieben',
  anlage: 'Anlage',
  ergaenzend: 'Ergänzung',
};

interface Partei {
  id: string;
  name: string;
}

/** Optionale Zuordnung zu einer Vertragspartei — beim Hochladen und beim Einordnen dieselbe Auswahl */
function MieterAuswahl({
  id,
  parteien,
  laedt,
  fehler,
  wert,
  onWert,
}: {
  id: string;
  parteien: Partei[] | undefined;
  laedt: boolean;
  fehler: boolean;
  wert: string;
  onWert: (v: string) => void;
}) {
  if (laedt) return <p className="text-sm text-muted-foreground">Mieter werden geladen …</p>;
  if (fehler) return <p className="text-sm text-destructive">Die Mieter ließen sich nicht laden — das Dokument wird ohne Zuordnung abgelegt.</p>;
  if ((parteien?.length ?? 0) === 0) return <p className="text-sm text-muted-foreground">Der Vertrag hat keine Mieter zum Zuordnen.</p>;
  return (
    <Select value={wert || "ohne"} onValueChange={(v) => onWert(v === "ohne" ? "" : v)}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="ohne">Ohne Zuordnung</SelectItem>
        {parteien?.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {m.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ArtMarke({ art }: { art?: string | null }) {
  if (!art || !(art in ART_KURZ)) return null;
  return (
    <Badge variant="outline" className="text-xs">
      {ART_KURZ[art as Dokumentart]}
    </Badge>
  );
}
type SortDirection = 'asc' | 'desc';

const DOCUMENT_CATEGORIES = [
  'Mietvertrag',
  'Kündigung',
  'Übergabeprotokoll',
  'Betriebskostenabrechnung',
  'Mieterunterlagen',
  'Schriftverkehr',
  'Versicherungen',
  'Sonstiges',
];

export function MietvertragDocumentsTab({
  dokumente,
  isLoading = false,
  laedtNeu = false,
  ladeFehler = false,
  onErneutLaden,
  formatDatum,
  onDocumentsChange,
  mietvertragId,
  unterschriftAusstehend = false,
}: MietvertragDocumentsTabProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { uploadDocument, uploading, progress } = useDocumentUpload();
  
  const [downloading, setDownloading] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>('kategorie');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [updatingCategory, setUpdatingCategory] = useState<string | null>(null);
  
  // Upload dialog state
  const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadTitel, setUploadTitel] = useState("");
  const [uploadKategorie, setUploadKategorie] = useState<DokumentKategorie>("Sonstiges");
  // Seit 30.11.2026 wählt man in der Kategorie Mietvertrag die Art (vorher nur der Haken „unterschriebene Fassung“ bei
  // ausstehender Unterschrift); abgelegt wird über dieselbe Datenbankfunktion wie bei Claude
  // Ohne Merker keine Vorbelegung: Die Art bestimmt, ob ein Dokument als Fassung zählt — sie wird bewusst gewählt
  // (Review 30.11.2026). Steht die Unterschrift aus, ist „unterschrieben“ der erwartete Fall.
  const [uploadArt, setUploadArt] = useState<Dokumentart | "">("");
  const [uploadMieter, setUploadMieter] = useState<string>("");
  const [legtAb, setLegtAb] = useState(false);
  const vertragsdokument = uploadKategorie === "Mietvertrag";
  const unterschriebeneFassung = vertragsdokument && uploadArt === "unterschrieben";
  /** Art und Zuordnung gelten je Upload (Review 12.11.2026) — „unterschrieben“ nur bei ausstehender Unterschrift vorbelegt. */
  const oeffneUpload = () => {
    setUploadArt(unterschriftAusstehend ? "unterschrieben" : "");
    setUploadMieter("");
    setIsUploadDialogOpen(true);
  };

  // Vorhandenes Dokument als Vertragsdokument einordnen (01.12.2026): Art bewusst wählen, „unterschrieben“ nur bei
  // ausstehender Unterschrift vorbelegt — wie beim Hochladen
  const [einordnen, setEinordnen] = useState<any | null>(null);
  const [einordnenArt, setEinordnenArt] = useState<Dokumentart | "">("");
  const [einordnenMieter, setEinordnenMieter] = useState<string>("");
  const [ordnetEin, setOrdnetEin] = useState(false);
  // Altbestand (Mietvertrag ohne Art) gilt als hinterlegter Vertrag und wird nur als unterschriebene Fassung eingeordnet
  const einordnenAltbestand = !!einordnen && istAltbestand(einordnen);
  const oeffneEinordnen = (dok: any) => {
    setEinordnenArt(unterschriftAusstehend || istAltbestand(dok) ? "unterschrieben" : "");
    setEinordnenMieter("");
    setEinordnen(dok);
  };

  // Vertragsparteien für die optionale Zuordnung — nur, wenn ein Vertragsdokument hochgeladen oder eingeordnet wird
  const parteien = useQuery({
    queryKey: ['vertragsparteien', mietvertragId],
    enabled: ((isUploadDialogOpen && vertragsdokument) || !!einordnen) && !!mietvertragId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('mietvertrag_mieter')
        .select('mieter_id, position, mieter:mieter_id (vorname, nachname, firmenname)')
        .eq('mietvertrag_id', mietvertragId)
        .order('position');
      if (error) throw error;
      return (data ?? []).map((z) => ({
        id: z.mieter_id,
        name: (z.mieter && (mieterName(z.mieter) || z.mieter.firmenname?.trim())) || 'Mieter ohne Namen',
      }));
    },
  });
  
  // Delete dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [documentToDelete, setDocumentToDelete] = useState<string | null>(null);

  // Übergabeprotokoll, das gerade versendet wird (Pfad)
  const [versandPfad, setVersandPfad] = useState<string | null>(null);
  const versandDok = versandPfad ? dokumente?.find((d) => d.pfad === versandPfad) : null;
  
  // dokumentOeffnen() öffnet das Fenster noch im Klick. Bis 23.10.2026 kam window.open erst
  // nach dem await auf createSignedUrl -- Safari auf iPhone/iPad blockierte das still.
  // Der Aufruf muss vor jedem await in diesem Handler stehen.
  const handlePreview = async (dokument: any) => {
    if (!dokument?.pfad || !(await dokumentOeffnen(dokument.pfad))) {
      toast({
        variant: "destructive",
        title: "Vorschau fehlgeschlagen",
        description: "Das Dokument ließ sich nicht öffnen. Falls der Browser Pop-ups blockiert, bitte für diese Seite erlauben.",
      });
    }
  };

  // Sort documents
  const sortedDokumente = useMemo(() => {
    if (!dokumente || dokumente.length === 0) return [];
    
    const sorted = [...dokumente].sort((a, b) => {
      let comparison = 0;
      
      switch (sortBy) {
        case 'kategorie':
          comparison = (a.kategorie || '').localeCompare(b.kategorie || '');
          break;
        case 'titel':
          comparison = (a.titel || '').localeCompare(b.titel || '');
          break;
        case 'datum': {
          const dateA = new Date(a.hochgeladen_am || 0).getTime();
          const dateB = new Date(b.hochgeladen_am || 0).getTime();
          comparison = dateA - dateB;
          break;
        }
        default:
          return 0;
      }
      
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    
    return sorted;
  }, [dokumente, sortBy, sortDirection]);

  // Group documents by category for better overview
  const groupedDokumente = useMemo(() => {
    const groups: { [key: string]: any[] } = {};
    
    sortedDokumente.forEach(doc => {
      const kategorie = doc.kategorie || 'Sonstiges';
      if (!groups[kategorie]) {
        groups[kategorie] = [];
      }
      groups[kategorie].push(doc);
    });
    
    return groups;
  }, [sortedDokumente]);

  const hatDokumente = (dokumente?.length ?? 0) > 0;
  // Eine Anzahl 0 nur zeigen, wenn die Liste wirklich geladen ist
  const zeigeAnzahl = !isLoading && !(ladeFehler && !hatDokumente);

  const handleSort = (newSortBy: SortBy) => {
    if (sortBy === newSortBy) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(newSortBy);
      setSortDirection('asc');
    }
  };

  const getSortIcon = (field: SortBy) => {
    if (sortBy !== field) return <ArrowUpDown className="h-4 w-4" />;
    return sortDirection === 'asc' ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />;
  };

  const handleCategoryChange = async (dokumentId: string, newCategory: string) => {
    setUpdatingCategory(dokumentId);
    try {
      const { error } = await supabase
        .from('dokumente')
        .update({ kategorie: newCategory as any }) // Cast to avoid TypeScript enum issues
        .eq('id', dokumentId);

      if (error) {
        toast({
          title: "Fehler",
          // Regeln der Datenbank (P0001, etwa: eine unterschriebene Fassung bleibt in der Kategorie Mietvertrag) im Wortlaut
          description: error.code === 'P0001' ? error.message : "Kategorie konnte nicht geändert werden.",
          variant: "destructive",
        });
      } else {
        toast({
          title: "Erfolg",
          description: "Kategorie wurde erfolgreich geändert.",
        });
        // Trigger refresh if callback provided
        onDocumentsChange?.();
      }
    } catch (error) {
      toast({
        title: "Fehler", 
        description: "Ein Fehler ist aufgetreten.",
        variant: "destructive",
      });
    } finally {
      setUpdatingCategory(null);
      setEditingCategory(null);
    }
  };

  const handleDownload = async (dokument: any) => {
    if (!dokument || !dokument.pfad) {
      toast({
        title: "Fehler",
        description: "Dokument-Pfad nicht gefunden.",
        variant: "destructive",
      });
      return;
    }

    setDownloading(dokument.id);
    try {
      const { data: signedUrlData, error: signedUrlError } = await supabase.storage
        .from('dokumente')
        .createSignedUrl(dokument.pfad, 60);

      if (signedUrlError) {
        toast({
          variant: "destructive",
          title: "Download fehlgeschlagen",
          description: `Fehler beim Download: ${signedUrlError.message}`
        });
        return;
      }

      const response = await fetch(signedUrlData.signedUrl);
      if (!response.ok) throw new Error('Download failed');

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // Endung aus dem Storage-Pfad -- ein Titel wie „… – 01.10.2026" hätte sonst „.2026" als Endung
      a.download = downloadDateiname(dokument.titel, dokument.pfad);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast({
        title: "Download erfolgreich",
        description: `${dokument.titel} wurde heruntergeladen.`,
      });
    } catch (error) {
      toast({
        title: "Fehler",
        description: "Dokument konnte nicht heruntergeladen werden.",
        variant: "destructive",
      });
    } finally {
      setDownloading(null);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      setUploadTitel(file.name); // Always update title with new file name
    }
  };

  const handleFileDrop = (file: File) => {
    setSelectedFile(file);
    setUploadTitel(file.name);
    setUploadKategorie("Sonstiges");
    oeffneUpload();
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      toast({
        title: "Fehler",
        description: "Bitte wählen Sie eine Datei aus.",
        variant: "destructive",
      });
      return;
    }

    if (vertragsdokument) {
      if (!uploadArt) {
        toast({ title: "Art fehlt", description: "Bitte wählen, welche Art von Vertragsdokument das ist.", variant: "destructive" });
        return;
      }
      setLegtAb(true);
      try {
        // Ein eigener Titel nur, wenn er vom Dateinamen abweicht — sonst Mieter, Mietsache und Zeitpunkt (vertragsTitel)
        const eigenerTitel = uploadTitel.trim() && uploadTitel.trim() !== selectedFile.name ? uploadTitel.trim() : null;
        const ergebnis = await legeVertragsdokumentAb({
          vertragId: mietvertragId,
          art: uploadArt,
          datei: selectedFile,
          dateiname: selectedFile.name,
          mieterId: uploadMieter || null,
          bezeichnung: unterschriebeneFassung ? null : eigenerTitel,
        });
        toast({
          title: ergebnis.neu ? `${DOKUMENTART_TEXT[uploadArt]} abgelegt` : "Schon vorhanden",
          description: ablageMeldung(ergebnis, uploadArt),
        });
        setSelectedFile(null);
        setUploadTitel("");
        setUploadKategorie("Sonstiges");
        setIsUploadDialogOpen(false);
        onDocumentsChange?.();
      } catch (e) {
        toast({ title: "Nicht abgelegt", description: e instanceof Error ? e.message : "Unbekannter Fehler", variant: "destructive" });
      } finally {
        setLegtAb(false);
        // Vertrag, Einheit und Dokumente hängen am Merker
        void queryClient.invalidateQueries();
      }
      return;
    }

    try {
      await uploadDocument(selectedFile, {
        mietvertragId,
        titel: uploadTitel || selectedFile.name,
        kategorie: uploadKategorie,
      });

      // Refresh documents list
      queryClient.invalidateQueries({ queryKey: ['dokumente-detail', mietvertragId] });
      onDocumentsChange?.();

      // Reset form
      setSelectedFile(null);
      setUploadTitel("");
      setUploadKategorie("Sonstiges");
      setIsUploadDialogOpen(false);
    } catch (error) {
      // Error already handled in hook
    }
  };

  const handleEinordnen = async () => {
    if (!einordnen || !einordnenArt) return;
    setOrdnetEin(true);
    try {
      const e = await ordneVertragsdokumentEin({ quelle: einordnen, vertragId: mietvertragId, art: einordnenArt, mieterId: einordnenMieter || null });
      toast({
        title: e.bereitsEingeordnet ? "Schon eingeordnet" : `Als ${DOKUMENTART_TEXT[einordnenArt]} eingeordnet`,
        description: e.bereitsEingeordnet
          ? "Dieses Dokument wurde schon eingeordnet; das Vertragsdokument steht in der Liste."
          : [
              !e.neu ? "Genau diese Datei lag schon als dieses Vertragsdokument vor." : null,
              einordnenArt === "unterschrieben" && e.merkerAufgehoben ? "Der Mietvertrag gilt jetzt als unterschrieben." : null,
              "Das bisherige Dokument ist ausgeblendet.",
              e.kopieLiegtNoch ? "Eine nicht gebrauchte Kopie der Datei ließ sich nicht entfernen." : null,
            ].filter(Boolean).join(" "),
      });
      setEinordnen(null);
    } catch (err) {
      toast({ title: "Nicht eingeordnet", description: err instanceof Error ? err.message : "Unbekannter Fehler", variant: "destructive" });
    } finally {
      setOrdnetEin(false);
      // Vertrag (Merker), Stand des Mietvertrags und Dokumente hängen daran
      void queryClient.invalidateQueries();
    }
  };

  const handleDeleteClick = (documentId: string) => {
    setDocumentToDelete(documentId);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!documentToDelete) return;

    try {
      const { error } = await supabase
        .from('dokumente')
        .update({ geloescht: true })
        .eq('id', documentToDelete);

      if (error) throw error;

      toast({
        title: "Dokument gelöscht",
        description: "Das Dokument wurde erfolgreich gelöscht.",
      });

      // Refresh documents list
      queryClient.invalidateQueries({ queryKey: ['dokumente-detail', mietvertragId] });
      onDocumentsChange?.();
    } catch (error: any) {
      toast({
        title: "Fehler",
        description: error.message || "Dokument konnte nicht gelöscht werden.",
        variant: "destructive",
      });
    } finally {
      setDeleteDialogOpen(false);
      setDocumentToDelete(null);
    }
  };

  return (
    <>
      <DocumentDragDropZone onFileSelect={handleFileDrop}>
        <div className="space-y-4">
          <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <FileText className="h-5 w-5" />
                <span>Dokumente</span>
                {zeigeAnzahl && (
                  <Badge variant="secondary" className="ml-2">
                    {dokumente?.length || 0}
                  </Badge>
                )}
              </div>
              
              <div className="flex items-center gap-2">
                {/* Upload Button */}
                <Button
                  onClick={() => {
                    // Reset form when opening
                    setSelectedFile(null);
                    setUploadTitel("");
                    setUploadKategorie("Sonstiges");
                    oeffneUpload();
                  }}
                  size="sm"
                  className="gap-2"
                >
                  <Plus className="h-4 w-4" />
                  Hochladen
                </Button>
                
                {/* Sorting Controls */}
                {dokumente && dokumente.length > 0 && (
                  <>
                    <span className="text-sm text-muted-foreground">Sortieren:</span>
                    <Button
                      variant={sortBy === 'kategorie' ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => handleSort('kategorie')}
                      className="gap-1"
                    >
                      Kategorie {getSortIcon('kategorie')}
                    </Button>
                    <Button
                      variant={sortBy === 'titel' ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => handleSort('titel')}
                      className="gap-1"
                    >
                      Titel {getSortIcon('titel')}
                    </Button>
                    <Button
                      variant={sortBy === 'datum' ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => handleSort('datum')}
                      className="gap-1"
                    >
                      Datum {getSortIcon('datum')}
                    </Button>
                  </>
                )}
              </div>
            </CardTitle>
          </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Dokumente werden geladen …</span>
            </div>
          ) : ladeFehler && !hatDokumente ? (
            <div className="text-center py-8">
              <AlertCircle className="h-12 w-12 text-destructive mx-auto mb-4" />
              <p className="text-destructive">Die Dokumente konnten nicht geladen werden.</p>
              {onErneutLaden && (
                <Button variant="outline" size="sm" className="mt-3" onClick={onErneutLaden} disabled={laedtNeu}>
                  {laedtNeu ? "Wird geladen …" : "Erneut laden"}
                </Button>
              )}
            </div>
          ) : hatDokumente ? (
            <div className="space-y-4">
              {/* Ein gescheitertes Neuladen lässt die alte Liste stehen -- das muss sichtbar sein */}
              {ladeFehler && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 p-2 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>Aktualisieren fehlgeschlagen – die Liste ist möglicherweise nicht aktuell.</span>
                  {onErneutLaden && (
                    <Button variant="ghost" size="sm" className="h-7" onClick={onErneutLaden} disabled={laedtNeu}>
                      {laedtNeu ? "Wird geladen …" : "Erneut laden"}
                    </Button>
                  )}
                </div>
              )}
              {sortBy === 'kategorie' ? (
                // Group by category when sorting by category
                Object.entries(groupedDokumente).map(([kategorie, docs]) => (
                  <div key={kategorie} className="space-y-3">
                    <div className="flex items-center gap-2 pb-2 border-b">
                      <Badge variant="outline" className="px-3 py-1">
                        {kategorie}
                      </Badge>
                      <span className="text-sm text-muted-foreground">
                        ({docs.length} Dokument{docs.length !== 1 ? 'e' : ''})
                      </span>
                    </div>
                    
                    {docs.map((dok) => (
                      <div
                        key={dok.id}
                        className="flex items-center justify-between p-4 border rounded-lg hover:bg-muted/50 transition-colors"
                      >
                        <div className="flex items-center space-x-3 flex-1">
                          <FileText className="h-5 w-5 text-muted-foreground" />
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <p className="font-medium">{dok.titel}</p>
                              
                              {/* Editable Category */}
                              <div className="flex items-center gap-1">
                                {editingCategory === dok.id ? (
                                  <div className="flex items-center gap-1">
                                    <Select
                                      value={dok.kategorie}
                                      onValueChange={(value) => handleCategoryChange(dok.id, value)}
                                      disabled={updatingCategory === dok.id}
                                    >
                                      <SelectTrigger className="w-40 h-7">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {DOCUMENT_CATEGORIES.map((cat) => (
                                          <SelectItem key={cat} value={cat}>
                                            {cat}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setEditingCategory(null)}
                                      className="h-7 w-7 p-0"
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1">
                                    <Badge variant="secondary" className="text-xs">
                                      {dok.kategorie}
                                    </Badge>
                                    <ArtMarke art={dok.dokumentart} />
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setEditingCategory(dok.id)}
                                      className="h-6 w-6 p-0 opacity-50 hover:opacity-100"
                                    >
                                      <Edit3 className="h-3 w-3" />
                                    </Button>
                                  </div>
                                )}
                              </div>
                            </div>
                            
                            <p className="text-sm text-muted-foreground">
                              {formatDatum(dok.hochgeladen_am)}
                              {dok.groesse_bytes && ` • ${Math.round(dok.groesse_bytes / 1024)}KB`}
                            </p>
                          </div>
                        </div>
                        
                        <div className="flex items-center gap-2">
                          {protokollVersendbar(dok) && (
                            <Button
                              onClick={() => setVersandPfad(dok.pfad)}
                              size="sm"
                              variant="outline"
                              className="flex items-center space-x-2"
                              aria-label="Übergabeprotokoll versenden"
                            >
                              <Mail className="h-4 w-4" />
                              <span>Versenden</span>
                            </Button>
                          )}
                          <Button
                            onClick={() => handlePreview(dok)}
                            size="sm"
                            variant="outline"
                            disabled={updatingCategory === dok.id}
                            className="flex items-center space-x-2"
                          >
                            <Eye className="h-4 w-4" />
                            <span>Vorschau</span>
                          </Button>
                          
                          <Button
                            onClick={() => handleDownload(dok)}
                            size="sm"
                            variant="outline"
                            disabled={downloading === dok.id || updatingCategory === dok.id}
                            className="flex items-center space-x-2"
                          >
                            {downloading === dok.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                            <span>{downloading === dok.id ? 'Lädt...' : 'Download'}</span>
                          </Button>
                          
                          {einordenbar(dok) && (
                            <Button
                              onClick={() => oeffneEinordnen(dok)}
                              size="sm"
                              variant="outline"
                              className="flex items-center space-x-2"
                              aria-label="Als Vertragsdokument einordnen"
                            >
                              <FilePenLine className="h-4 w-4" />
                              <span className="hidden lg:inline">Als Vertragsdokument</span>
                            </Button>
                          )}

                          <Button
                            onClick={() => handleDeleteClick(dok.id)}
                            size="sm"
                            variant="outline"
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              ) : (
                // Linear list for other sorting
                sortedDokumente.map((dok) => (
                  <div
                    key={dok.id}
                    className="flex items-center justify-between p-4 border rounded-lg hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-center space-x-3 flex-1">
                      <FileText className="h-5 w-5 text-muted-foreground" />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <p className="font-medium">{dok.titel}</p>
                          
                          {/* Editable Category */}
                          <div className="flex items-center gap-1">
                            {editingCategory === dok.id ? (
                              <div className="flex items-center gap-1">
                                <Select
                                  value={dok.kategorie}
                                  onValueChange={(value) => handleCategoryChange(dok.id, value)}
                                  disabled={updatingCategory === dok.id}
                                >
                                  <SelectTrigger className="w-40 h-7">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {DOCUMENT_CATEGORIES.map((cat) => (
                                      <SelectItem key={cat} value={cat}>
                                        {cat}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setEditingCategory(null)}
                                  className="h-7 w-7 p-0"
                                >
                                  <X className="h-3 w-3" />
                                </Button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1">
                                <Badge variant="secondary" className="text-xs">
                                  {dok.kategorie}
                                </Badge>
                                <ArtMarke art={dok.dokumentart} />
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setEditingCategory(dok.id)}
                                  className="h-6 w-6 p-0 opacity-50 hover:opacity-100"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>
                        
                        <p className="text-sm text-muted-foreground">
                          {dok.kategorie} • {formatDatum(dok.hochgeladen_am)}
                          {dok.groesse_bytes && ` • ${Math.round(dok.groesse_bytes / 1024)}KB`}
                        </p>
                      </div>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      {protokollVersendbar(dok) && (
                        <Button
                          onClick={() => setVersandPfad(dok.pfad)}
                          size="sm"
                          variant="outline"
                          className="flex items-center space-x-2"
                          aria-label="Übergabeprotokoll versenden"
                        >
                          <Mail className="h-4 w-4" />
                          <span>Versenden</span>
                        </Button>
                      )}
                      <Button
                        onClick={() => handlePreview(dok)}
                        size="sm"
                        variant="outline"
                        disabled={updatingCategory === dok.id}
                        className="flex items-center space-x-2"
                      >
                        <Eye className="h-4 w-4" />
                        <span>Vorschau</span>
                      </Button>
                      
                      <Button
                        onClick={() => handleDownload(dok)}
                        size="sm"
                        variant="outline"
                        disabled={downloading === dok.id || updatingCategory === dok.id}
                        className="flex items-center space-x-2"
                      >
                        {downloading === dok.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                        <span>{downloading === dok.id ? 'Lädt...' : 'Download'}</span>
                      </Button>
                      
                      {einordenbar(dok) && (
                        <Button
                          onClick={() => oeffneEinordnen(dok)}
                          size="sm"
                          variant="outline"
                          className="flex items-center space-x-2"
                          aria-label="Als Vertragsdokument einordnen"
                        >
                          <FilePenLine className="h-4 w-4" />
                          <span className="hidden lg:inline">Als Vertragsdokument</span>
                        </Button>
                      )}

                      <Button
                        onClick={() => handleDeleteClick(dok.id)}
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="text-center py-8">
              <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
              <p className="text-muted-foreground">Keine Dokumente vorhanden</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>

    {/* Upload Dialog */}
    <Dialog open={isUploadDialogOpen} onOpenChange={setIsUploadDialogOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="h-5 w-5" />
            Dokument hochladen
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="file-upload">Datei auswählen</Label>
            <Input
              id="file-upload"
              type="file"
              onChange={handleFileSelect}
              accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
              className="cursor-pointer"
            />
            {selectedFile && (
              <p className="text-sm text-muted-foreground">
                Ausgewählt: {selectedFile.name}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="titel">{vertragsdokument && !unterschriebeneFassung ? "Bezeichnung (optional)" : "Titel"}</Label>
            <Input
              id="titel"
              value={unterschriebeneFassung ? "Mietvertrag (unterschrieben)" : uploadTitel}
              onChange={(e) => setUploadTitel(e.target.value)}
              placeholder={vertragsdokument ? "z. B. Hausordnung" : "Dokumententitel"}
              disabled={unterschriebeneFassung}
            />
            {vertragsdokument && (
              <p className="text-xs text-muted-foreground">
                Der Titel nennt Art, Mieter, Mietsache und Zeitpunkt; eine Bezeichnung steht dahinter.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="kategorie">Kategorie</Label>
            <Select value={uploadKategorie} onValueChange={(v) => setUploadKategorie(v as DokumentKategorie)}>
              <SelectTrigger id="kategorie">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {vertragsdokument && (
            <>
              <div className="space-y-2">
                <Label htmlFor="dokumentart">Art des Vertragsdokuments</Label>
                <Select value={uploadArt || undefined} onValueChange={(v) => setUploadArt(v as Dokumentart)}>
                  <SelectTrigger id="dokumentart">
                    <SelectValue placeholder="Bitte wählen" />
                  </SelectTrigger>
                  <SelectContent>
                    {DOKUMENTARTEN.map((art) => (
                      <SelectItem key={art} value={art}>
                        {DOKUMENTART_TEXT[art]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {!uploadArt
                    ? "Entscheidet, ob das Dokument als Fassung des Vertrags zählt."
                    : unterschriebeneFassung
                    ? unterschriftAusstehend
                      ? "Danach gilt der Mietvertrag als unterschrieben."
                      : "Kommt als weitere unterschriebene Fassung hinzu; frühere bleiben unverändert."
                    : uploadArt === "entwurf"
                      ? "Ein Entwurf wartet auf die Unterschrift und zählt nicht als hinterlegter Vertrag."
                      : "Anlagen und ergänzende Dokumente zählen nie als Fassung des Vertrags."}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="dokument-mieter">Mieter (optional)</Label>
                <MieterAuswahl
                  id="dokument-mieter"
                  parteien={parteien.data}
                  laedt={parteien.isLoading}
                  fehler={parteien.isError}
                  wert={uploadMieter}
                  onWert={setUploadMieter}
                />
              </div>
            </>
          )}
          {uploading && (
            <div className="space-y-2">
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="text-sm text-muted-foreground text-center">
                Hochladen... {progress}%
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setIsUploadDialogOpen(false)}
            disabled={uploading || legtAb}
          >
            Abbrechen
          </Button>
          <Button onClick={handleUpload} disabled={!selectedFile || uploading || legtAb || (vertragsdokument && !uploadArt)}>
            {uploading || legtAb ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Wird hochgeladen...
              </>
            ) : (
              <>
                <Upload className="mr-2 h-4 w-4" />
                Hochladen
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Als Vertragsdokument einordnen (01.12.2026) */}
    <Dialog open={!!einordnen} onOpenChange={(o) => !o && !ordnetEin && setEinordnen(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FilePenLine className="h-5 w-5" />
            Als Vertragsdokument einordnen
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <p className="text-sm text-muted-foreground">
            „{einordnen?.titel}“ wird als Vertragsdokument abgelegt (Kategorie Mietvertrag, mit Art); das bisherige Dokument
            wird ausgeblendet. Liegt genau diese Datei schon als Vertragsdokument vor, entsteht kein zweites.
          </p>
          <div className="space-y-2">
            <Label htmlFor="einordnen-art">Art des Vertragsdokuments</Label>
            <Select value={einordnenArt || undefined} onValueChange={(v) => setEinordnenArt(v as Dokumentart)}>
              <SelectTrigger id="einordnen-art">
                <SelectValue placeholder="Bitte wählen" />
              </SelectTrigger>
              <SelectContent>
                {(einordnenAltbestand ? (["unterschrieben"] as const) : DOKUMENTARTEN).map((art) => (
                  <SelectItem key={art} value={art}>
                    {DOKUMENTART_TEXT[art]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {einordnenAltbestand && (
              <p className="text-xs text-muted-foreground">
                Ein Mietvertrags-Dokument ohne Art gilt als hinterlegter Vertrag und wird nur als unterschriebene Fassung
                eingeordnet. Ist es eine Anlage oder ein Nachtrag, erst die Kategorie ändern.
              </p>
            )}
            {einordnenArt === "unterschrieben" && (
              <p className="text-xs text-muted-foreground">
                {unterschriftAusstehend
                  ? "Danach gilt der Mietvertrag als unterschrieben."
                  : "Kommt als weitere unterschriebene Fassung hinzu; frühere bleiben unverändert."}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="einordnen-mieter">Mieter (optional)</Label>
            <MieterAuswahl
              id="einordnen-mieter"
              parteien={parteien.data}
              laedt={parteien.isLoading}
              fehler={parteien.isError}
              wert={einordnenMieter}
              onWert={setEinordnenMieter}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setEinordnen(null)} disabled={ordnetEin}>
            Abbrechen
          </Button>
          <Button onClick={() => void handleEinordnen()} disabled={!einordnenArt || ordnetEin}>
            {ordnetEin ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FilePenLine className="mr-2 h-4 w-4" />}
            Einordnen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Delete Confirmation Dialog */}
    <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Dokument löschen?</AlertDialogTitle>
          <AlertDialogDescription>
            Sind Sie sicher, dass Sie dieses Dokument löschen möchten? Diese Aktion kann nicht rückgängig gemacht werden.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Abbrechen</AlertDialogCancel>
          <AlertDialogAction onClick={handleDeleteConfirm} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
            Löschen
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    {versandPfad && (
      <UebergabeProtokollVersand
        isOpen
        onClose={() => setVersandPfad(null)}
        mietvertragId={mietvertragId}
        pfad={versandPfad}
        art={versandDok ? protokollArt(versandDok.titel, versandDok.pfad) : null}
      />
    )}
      </DocumentDragDropZone>
    </>
  );
}