import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useActivityLog } from "@/hooks/useActivityLog";
import type { Database } from "@/integrations/supabase/types";
import { dateiendung } from "@/utils/storagePfad";
import { nachDokumentFehlerText, raeumeNachDokumentFehlerAuf } from "@/services/dokumentZeile";

type DokumentKategorie = Database["public"]["Enums"]["kategorie"];

interface UploadMetadata {
  immobilieId?: string;
  mietvertragId?: string;
  kategorie?: DokumentKategorie;
  titel?: string;
}

export const useDocumentUpload = () => {
  const { toast } = useToast();
  const { logActivity } = useActivityLog();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const uploadDocument = async (file: File, metadata: UploadMetadata) => {
    setUploading(true);
    setProgress(0);

    try {
      // 1. Upload to Storage
      // Endung nur aus sicheren Zeichen — ein Umlaut im Pfad lässt den Upload scheitern
      const fileExt = dateiendung(file.name, file.type, 'bin');
      const fileName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
      const filePath = `${metadata.mietvertragId || metadata.immobilieId || 'general'}/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('dokumente')
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      setProgress(50);

      // 2. Create entry in dokumente table
      const { data: eingefuegt, error: dbError } = await supabase
        .from('dokumente')
        .insert([{
          pfad: filePath,
          titel: metadata.titel || file.name,
          dateityp: file.type || fileExt,
          groesse_bytes: file.size,
          immobilie_id: metadata.immobilieId || null,
          mietvertrag_id: metadata.mietvertragId || null,
          kategorie: (metadata.kategorie ?? 'Sonstiges') as DokumentKategorie,
        }])
        .select()
        .single();

      let doc = eingefuegt;
      if (dbError) {
        // Ohne Zeile in dokumente ist die Datei in der Oberfläche unsichtbar. Bis zum
        // 28.10.2026 blieb sie dann verwaist im Bucket (z. B. bei einer Kategorie, die das
        // Enum nicht kannte, 22P02). Deshalb die eben hochgeladene Datei wieder entfernen —
        // seit 30.11.2026 erst nach der Prüfung, ob die Zeile nicht doch steht (nur die Antwort
        // verloren): Sonst zeigte das Dokument auf eine gelöschte Datei (Abnahmeprüfung, 3.7).
        console.error("[Dokument-Upload] Eintrag in dokumente fehlgeschlagen", dbError.code);
        const nach = await raeumeNachDokumentFehlerAuf(filePath);
        if (nach.art === 'steht') {
          doc = nach.zeile;
        } else {
          if (nach.art === 'datei_liegt_noch') console.error("[Dokument-Upload] Aufräumen im Speicher fehlgeschlagen", filePath);
          const grund = dbError.code === '22P02'
            ? `Die Kategorie „${metadata.kategorie ?? 'Sonstiges'}“ ist in der Datenbank nicht bekannt.`
            : 'Der Dokumenteintrag konnte nicht angelegt werden.';
          throw new Error(`${grund} ${nachDokumentFehlerText(nach)}`);
        }
      }

      setProgress(100);

      toast({
        title: "Upload erfolgreich",
        description: `${file.name} wurde hochgeladen.`,
      });

      logActivity('dokument_hochgeladen', 'dokument', doc?.id, {
        dateiname: file.name,
        kategorie: metadata.kategorie ?? 'Sonstiges',
        mietvertragId: metadata.mietvertragId ?? null,
        immobilieId: metadata.immobilieId ?? null,
      });

      return doc;
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Dokument konnte nicht hochgeladen werden.";
      toast({
        title: "Upload fehlgeschlagen",
        description: msg,
        variant: "destructive",
      });
      throw error;
    } finally {
      setUploading(false);
      setProgress(0);
    }
  };

  return { uploadDocument, uploading, progress };
};
