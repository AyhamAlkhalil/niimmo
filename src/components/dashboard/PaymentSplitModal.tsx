import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Trash2, Plus, ArrowRightLeft, Pencil, Undo2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loeschSperrgrund, umbuchungSperrMeldung } from "@/utils/nebenkostenUmbuchung";
import { zahlungenInvalidieren } from "@/utils/zahlungenInvalidieren";
import { aufteilungEntfaellt, aufteilungsEintrag } from "@/utils/zahlungsAufteilung";

// zahlungen_aufteilungen (Migration 20261130130100) steht erst nach dem Neuerzeugen in types.ts — bis dahin ohne Tabellentyp
const aufteilungenTabelle = () => (supabase as unknown as SupabaseClient).from("zahlungen_aufteilungen");

/**
 * Fingerabdruck der Originalbuchung merken, damit process-payments sie beim nächsten, überlappenden Kontoauszug als
 * vorhanden erkennt (Abnahmeprüfung 30.11.2026, 3.5). Eine erneute Aufteilung behält die Kennung und schreibt nur
 * die Teilzahlungen neu. Liefert false, wenn das nicht gelang — die Aufteilung selbst steht dann trotzdem.
 */
async function aufteilungMerken(
  splitGruppe: string,
  original: Parameters<typeof aufteilungsEintrag>[1],
  teilzahlungIds: string[]
): Promise<boolean> {
  // Die Aufteilung ist hier schon gespeichert: Ein Fehler darf sie nicht als gescheitert melden
  try {
    const eintrag = aufteilungsEintrag(splitGruppe, original, teilzahlungIds);
    if (!eintrag) return false;
    const { data, error } = await aufteilungenTabelle().upsert(eintrag, { onConflict: "split_gruppe" }).select("id");
    if (error || !data?.length) {
      console.error("[Aufteilen] Fingerabdruck nicht gespeichert:", error?.message ?? "keine Zeile");
      return false;
    }
    return true;
  } catch (e: unknown) {
    console.error("[Aufteilen] Fingerabdruck nicht gespeichert:", e instanceof Error ? e.message : e);
    return false;
  }
}

/**
 * Fingerabdruck beim Aufheben der Aufteilung (3.5, Review 30.11.2026 S2): Entspricht die zusammengeführte Summe der
 * Originalbuchung, steht diese wieder in zahlungen und der Eintrag entfällt. Weicht sie ab (eine Teilzahlung wurde
 * inzwischen gelöscht oder geändert, beim Aufteilen sind 2 Cent Rundung zugelassen), bleibt er und zeigt auf die
 * zusammengeführte Zahlung — sonst käme die Originalbuchung beim nächsten Import doppelt herein.
 */
async function aufteilungAufheben(
  splitGruppe: string | null,
  zusammengefuehrt: number,
  neueZahlungId: string
): Promise<{ status: "entfernt" | "behalten" | "ohne" | "fehler"; originalBetrag?: number }> {
  if (!splitGruppe) return { status: "ohne" };
  try {
    const { data: eintrag, error } = await aufteilungenTabelle()
      .select("id, betrag")
      .eq("split_gruppe", splitGruppe)
      .maybeSingle();
    if (error) throw error;
    if (!eintrag) return { status: "ohne" };
    const originalBetrag = Number(eintrag.betrag);
    if (aufteilungEntfaellt(zusammengefuehrt, eintrag.betrag)) {
      const { error: loeschFehler } = await aufteilungenTabelle().delete().eq("id", eintrag.id);
      if (loeschFehler) throw loeschFehler;
      return { status: "entfernt", originalBetrag };
    }
    const { data: geaendert, error: aenderFehler } = await aufteilungenTabelle()
      .update({ teilzahlung_ids: [neueZahlungId] })
      .eq("id", eintrag.id)
      .select("id");
    if (aenderFehler) throw aenderFehler;
    if (!geaendert?.length) throw new Error("keine Zeile geändert");
    return { status: "behalten", originalBetrag };
  } catch (e: unknown) {
    console.error("[Aufteilung aufheben] Fingerabdruck nicht bereinigt:", e instanceof Error ? e.message : e);
    return { status: "fehler" };
  }
}

const OHNE_FINGERABDRUCK_HINWEIS =
  "Für den nächsten Kontoauszug ist sie aber nicht vorgemerkt: Enthält ein späterer Import diesen Buchungstag noch einmal, " +
  "erscheint die Originalbuchung erneut — dann bitte in der Prüfmaske abwählen.";

interface PaymentSplit {
  id: string;
  dbId?: string;
  betrag: number;
  kategorie: "Miete" | "Mietkaution" | "Nichtmiete" | "Ignorieren" | "Rücklastschrift";
  verwendungszweck: string;
  zugeordneter_monat: string;
}

interface PaymentSplitModalProps {
  isOpen: boolean;
  onClose: () => void;
  payment: any;
  vertragId: string;
  formatBetrag: (betrag: number) => string;
  availableMonths?: string[];
  editMode?: boolean;
  existingSplitPayments?: any[];
}

const PAYMENT_CATEGORIES = [
  "Miete",
  "Mietkaution",
  "Nichtmiete",
  "Ignorieren",
  "Rücklastschrift"
] as const;

function formatMonthLabel(ym: string): string {
  if (!ym || ym.length < 7) return ym;
  const [year, month] = ym.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("de-DE", { month: "long", year: "numeric" });
}

function extractCleanVerwendungszweck(raw: string): string {
  if (!raw) return "";
  const idx = raw.indexOf(" | SPLIT_GROUP_");
  if (idx !== -1) return raw.slice(0, idx);
  const idx2 = raw.indexOf("SPLIT_GROUP_");
  if (idx2 !== -1) return raw.slice(0, idx2).trim();
  return raw;
}

function extractSplitMeta(payment: any): { timestamp: string | null; originalData: any | null } {
  const vz = payment?.verwendungszweck || "";
  const match = vz.match(/SPLIT_GROUP_(\d+)_ORIGINAL_(.+)/);
  if (!match) return { timestamp: null, originalData: null };
  try {
    return {
      timestamp: match[1],
      originalData: JSON.parse(decodeURIComponent(match[2])),
    };
  } catch {
    return { timestamp: match[1], originalData: null };
  }
}

function buildInitialSplits(
  payment: any,
  editMode: boolean,
  existingSplitPayments?: any[]
): PaymentSplit[] {
  if (editMode && existingSplitPayments && existingSplitPayments.length > 0) {
    return existingSplitPayments.map((p) => ({
      id: p.id,
      dbId: p.id,
      betrag: Number(p.betrag),
      kategorie: p.kategorie || "Miete",
      verwendungszweck: extractCleanVerwendungszweck(p.verwendungszweck || ""),
      zugeordneter_monat: (p.zugeordneter_monat || p.buchungsdatum || "").slice(0, 7),
    }));
  }
  return [
    {
      id: "1",
      betrag: Number(payment?.betrag || 0),
      kategorie: payment?.kategorie || "Miete",
      verwendungszweck: payment?.verwendungszweck || "",
      zugeordneter_monat: (payment?.zugeordneter_monat || payment?.buchungsdatum || "").slice(0, 7),
    },
  ];
}

export function PaymentSplitModal({
  isOpen,
  onClose,
  payment,
  vertragId,
  formatBetrag,
  availableMonths = [],
  editMode = false,
  existingSplitPayments = [],
}: PaymentSplitModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [splits, setSplits] = useState<PaymentSplit[]>(() =>
    buildInitialSplits(payment, editMode, existingSplitPayments)
  );
  const [isLoading, setIsLoading] = useState(false);

  // Nach jeder Änderung an den Zahlungen. Bis zum 28.10.2026 fehlte ['rueckstaende']; bis zum 30.11.2026 die
  // Übersicht im Zahlungsarbeitsplatz, und die Vertragsansicht stand wegen des Tippfehlers 'mietvertrag-details'
  // nie auf der Liste (Abnahmeprüfung 3.8). Jetzt dieselbe Liste wie Zuordnung und Arbeitsplatz.
  const zahlungsAnsichtenNeuLaden = () => zahlungenInvalidieren(queryClient);

  useEffect(() => {
    if (!isOpen) return;
    setSplits(buildInitialSplits(payment, editMode, existingSplitPayments));
  }, [isOpen, editMode]);

  const originalAmount = editMode
    ? existingSplitPayments.reduce((sum, p) => sum + Number(p.betrag), 0)
    : Number(payment?.betrag || 0);

  const totalSplitAmount = splits.reduce((sum, s) => sum + s.betrag, 0);
  const remainingAmount = originalAmount - totalSplitAmount;
  const isBalanced =
    Math.abs(parseFloat(originalAmount.toFixed(2)) - parseFloat(totalSplitAmount.toFixed(2))) <=
    0.02;

  // Combine passed months with the payment's own month, deduplicated, sorted desc
  // Filter to valid YYYY-MM format only to prevent "Invalid Date" display issues
  const monthOptions = Array.from(
    new Set([
      ...availableMonths,
      (payment?.zugeordneter_monat || payment?.buchungsdatum || "").slice(0, 7),
      ...(existingSplitPayments || []).map(p =>
        (p.zugeordneter_monat || p.buchungsdatum || "").slice(0, 7)
      ),
    ])
  )
    .filter(m => /^\d{4}-\d{2}$/.test(m))
    .sort()
    .reverse();

  const addSplit = () => {
    setSplits([
      ...splits,
      {
        id: Date.now().toString(),
        betrag: parseFloat(Math.max(0, remainingAmount).toFixed(2)),
        kategorie: "Miete",
        verwendungszweck: "",
        zugeordneter_monat: monthOptions[0] || "",
      },
    ]);
  };

  const removeSplit = (id: string) => {
    if (splits.length <= 1) return;
    setSplits(splits.filter((s) => s.id !== id));
  };

  const updateSplit = (id: string, field: keyof PaymentSplit, value: string | number) => {
    setSplits(
      splits.map((s) =>
        s.id === id
          ? { ...s, [field]: field === "betrag" ? parseFloat(value.toString()) || 0 : value }
          : s
      )
    );
  };

  /**
   * Sperrgrund, wenn eine der zu löschenden Zahlungen Kostenpositionen trägt, sonst null.
   * Aufteilen und Aufheben löschen die alte Zeile; bis zum 28.10.2026 blieb deren Umlage dann
   * ohne Zahlung stehen (kostenpositionen.zahlung_id ON DELETE SET NULL). Die Datenbank sperrt
   * das per Trigger; hier wird vor dem ersten Schreiben geprüft, damit nichts zurückzunehmen ist.
   */
  const kostenpositionenSperre = async (zahlungIds: string[]): Promise<string | null> => {
    if (zahlungIds.length === 0) return null;
    const { count, error } = await supabase
      .from("kostenpositionen")
      .select("id", { count: "exact", head: true })
      .in("zahlung_id", zahlungIds);
    if (error) {
      console.error("[Aufteilen] Kostenpositionen nicht prüfbar:", error.message);
      throw new Error("Die Zuordnung zur Betriebskostenabrechnung ließ sich nicht prüfen. Es wurde nichts geändert.");
    }
    return loeschSperrgrund(count ?? 0);
  };

  const handleSave = async () => {
    if (!isBalanced) {
      toast({
        title: "Fehler",
        description: `Die Teilbeträge (${formatBetrag(totalSplitAmount)}) müssen dem Gesamtbetrag (${formatBetrag(originalAmount)}) entsprechen.`,
        variant: "destructive",
      });
      return;
    }
    if (splits.length <= 1) {
      toast({
        title: "Fehler",
        description: "Mindestens 2 Teilzahlungen erforderlich.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      const idsToDelete = editMode
        ? existingSplitPayments.map((p) => p.id)
        : [payment.id];
      const sperre = await kostenpositionenSperre(idsToDelete);
      if (sperre) {
        toast({ title: "Aufteilen nicht möglich", description: sperre, variant: "destructive", duration: 15000 });
        return;
      }

      let splitTimestamp: string;
      let originalPaymentData: any;

      if (editMode && existingSplitPayments.length > 0) {
        const meta = extractSplitMeta(existingSplitPayments[0]);
        splitTimestamp = meta.timestamp || Date.now().toString();
        originalPaymentData = meta.originalData || {
          buchungsdatum: payment?.buchungsdatum,
          mietvertrag_id: payment?.mietvertrag_id,
          empfaengername: payment?.empfaengername,
          kategorie: payment?.kategorie,
          betrag: parseFloat(originalAmount.toFixed(2)),
          verwendungszweck: extractCleanVerwendungszweck(payment?.verwendungszweck || ""),
          iban: payment?.iban,
          zugeordneter_monat: payment?.zugeordneter_monat,
          import_datum: payment?.import_datum || new Date().toISOString(),
        };
      } else {
        splitTimestamp = Date.now().toString();
        originalPaymentData = {
          buchungsdatum: payment.buchungsdatum,
          mietvertrag_id: payment.mietvertrag_id,
          empfaengername: payment.empfaengername,
          kategorie: payment.kategorie,
          betrag: parseFloat(originalAmount.toFixed(2)),
          verwendungszweck: payment.verwendungszweck || "",
          iban: payment.iban,
          zugeordneter_monat: payment.zugeordneter_monat,
          import_datum: payment.import_datum || new Date().toISOString(),
        };
      }

      const splitMarker = `SPLIT_GROUP_${splitTimestamp}_ORIGINAL_${encodeURIComponent(
        JSON.stringify(originalPaymentData)
      )}`;

      const newPayments = splits.map((split) => {
        const cleanVz = split.verwendungszweck.trim();
        return {
          buchungsdatum: payment?.buchungsdatum || originalPaymentData.buchungsdatum,
          mietvertrag_id: payment?.mietvertrag_id || originalPaymentData.mietvertrag_id,
          empfaengername: payment?.empfaengername || originalPaymentData.empfaengername,
          kategorie: split.kategorie as
            | "Miete"
            | "Mietkaution"
            | "Nichtmiete"
            | "Ignorieren"
            | "Rücklastschrift",
          betrag: parseFloat(split.betrag.toFixed(2)),
          verwendungszweck: cleanVz ? `${cleanVz} | ${splitMarker}` : splitMarker,
          iban: payment?.iban || originalPaymentData.iban,
          zugeordneter_monat: split.zugeordneter_monat
            || (payment?.zugeordneter_monat || originalPaymentData.zugeordneter_monat || '').slice(0, 7)
            || null,
          import_datum:
            payment?.import_datum ||
            originalPaymentData.import_datum ||
            new Date().toISOString(),
        };
      });

      const { data: insertedPayments, error: insertError } = await supabase
        .from("zahlungen")
        .insert(newPayments)
        .select();

      if (insertError) throw new Error(`Fehler beim Erstellen der Teilzahlungen: ${insertError.message}`);

      const { error: deleteError } = await supabase
        .from("zahlungen")
        .delete()
        .in("id", idsToDelete);

      if (deleteError) {
        if (insertedPayments?.length) {
          // Bis zum 28.10.2026 ungeprueft: Scheiterte auch das Zuruecknehmen, standen Original und
          // Teilzahlungen nebeneinander, die Zahlung zaehlte doppelt -- und die Meldung sagte nur
          // „Fehler beim Aktualisieren“.
          const { error: rueckError } = await supabase
            .from("zahlungen")
            .delete()
            .in("id", insertedPayments.map((p) => p.id));
          if (rueckError) {
            console.error("[Aufteilen] Teilzahlungen nicht zurückgenommen:", rueckError.message);
            await zahlungsAnsichtenNeuLaden();
            throw new Error(
              `Die Zahlung ist jetzt doppelt gebucht: Das Original ließ sich nicht entfernen (${deleteError.message}), ` +
                `und die ${insertedPayments.length} neuen Teilzahlungen ließen sich nicht zurücknehmen. Bitte die Teilzahlungen von Hand löschen.`
            );
          }
        }
        // Die Löschsperre der Datenbank (Kostenpositionen) fachlich weitergeben (28.10.2026)
        throw new Error(umbuchungSperrMeldung(deleteError) ?? `Fehler beim Aktualisieren: ${deleteError.message}`);
      }

      // Erst nach dem Löschen des Originals: Scheitert das Aufteilen, gibt es keinen Fingerabdruck ohne Aufteilung
      const gemerkt = await aufteilungMerken(splitTimestamp, originalPaymentData, (insertedPayments ?? []).map((p) => p.id));

      // Nur ein Toast (TOAST_LIMIT 1): fehlt der Fingerabdruck, ersetzt der Hinweis die Erfolgsmeldung
      toast(
        gemerkt
          ? {
              title: editMode ? "Aufteilung gespeichert" : "Erfolgreich aufgeteilt",
              description: `Zahlung in ${splits.length} Teilzahlungen aufgeteilt.`,
            }
          : {
              title: "Aufgeteilt – bitte beim nächsten Import prüfen",
              description: `Zahlung in ${splits.length} Teilzahlungen aufgeteilt. ${OHNE_FINGERABDRUCK_HINWEIS}`,
              variant: "destructive",
              duration: 30000,
            }
      );

      await zahlungsAnsichtenNeuLaden();

      onClose();
    } catch (error: any) {
      toast({
        title: "Fehler",
        description: error.message || "Unbekannter Fehler.",
        variant: "destructive",
        // Eine Doppelbuchung muss gelesen werden können, nicht nach 5 Sekunden weg sein (28.10.2026)
        duration: 60000,
      });
    } finally {
      setIsLoading(false);
    }
  };

  const resetSplits = () => {
    const fresh = buildInitialSplits(payment, editMode, existingSplitPayments);
    // Neue IDs erzwingen → React remountet alle Split-Cards vollständig
    // (Radix Select würde bei gleichem Key seinen internen State behalten)
    setSplits(fresh.map((s, i) => ({ ...s, id: `reset-${Date.now()}-${i}` })));
  };

  const handleUndoSplit = async () => {
    if (!editMode || existingSplitPayments.length === 0) return;

    setIsLoading(true);
    try {
      const sperre = await kostenpositionenSperre(existingSplitPayments.map((p) => p.id));
      if (sperre) {
        toast({ title: "Aufheben nicht möglich", description: sperre, variant: "destructive", duration: 15000 });
        return;
      }

      // Originaldaten aus dem SPLIT_GROUP-Marker extrahieren
      const meta = extractSplitMeta(existingSplitPayments[0]);
      const originalData = meta.originalData;
      const totalAmount = parseFloat(
        existingSplitPayments.reduce((sum, p) => sum + Number(p.betrag), 0).toFixed(2)
      );
      const ref = existingSplitPayments[0];

      const restoredPayment = {
        buchungsdatum: originalData?.buchungsdatum || ref.buchungsdatum,
        mietvertrag_id: originalData?.mietvertrag_id || ref.mietvertrag_id,
        empfaengername: originalData?.empfaengername || ref.empfaengername,
        kategorie: (originalData?.kategorie || ref.kategorie) as any,
        betrag: totalAmount,
        verwendungszweck:
          originalData?.verwendungszweck ||
          extractCleanVerwendungszweck(ref.verwendungszweck || ""),
        iban: originalData?.iban || ref.iban,
        zugeordneter_monat:
          (originalData?.zugeordneter_monat || ref.zugeordneter_monat || ref.buchungsdatum || "").slice(0, 7) || null,
        import_datum: originalData?.import_datum || ref.import_datum,
      };

      const { data: insertedRow, error: insertError } = await supabase
        .from("zahlungen")
        .insert(restoredPayment)
        .select("id")
        .single();
      if (insertError) throw new Error(`Fehler beim Wiederherstellen: ${insertError.message}`);

      const { error: deleteError } = await supabase
        .from("zahlungen")
        .delete()
        .in("id", existingSplitPayments.map((p) => p.id));
      if (deleteError) {
        // Kompensierender Rollback: neu eingefügte Zahlung wieder löschen. Bis zum 28.10.2026
        // ungeprüft — scheiterte er, zählte die Zahlung doppelt, ohne dass es jemand erfuhr.
        const { error: rueckError } = await supabase.from("zahlungen").delete().eq("id", insertedRow.id);
        if (rueckError) {
          console.error("[Aufteilung aufheben] Zusammengeführte Zahlung nicht zurückgenommen:", rueckError.message);
          await zahlungsAnsichtenNeuLaden();
          throw new Error(
            `Die Zahlung ist jetzt doppelt gebucht: Die Teilzahlungen ließen sich nicht entfernen (${deleteError.message}), ` +
              `und die zusammengeführte Zahlung über ${formatBetrag(totalAmount)} ließ sich nicht zurücknehmen. Bitte eine der beiden Buchungen von Hand löschen.`
          );
        }
        throw new Error(umbuchungSperrMeldung(deleteError) ?? `Fehler beim Löschen der Teilzahlungen: ${deleteError.message}`);
      }

      // Steht die Originalbuchung wieder in zahlungen, entfällt ihr Fingerabdruck (3.5); ein stehengebliebener Eintrag
      // ließe beim Import eine zweite, gleiche Buchung als vorhanden gelten. Weicht die Summe ab, bleibt er (S2).
      const vermerk = await aufteilungAufheben(meta.timestamp, totalAmount, insertedRow.id);
      const zusammengefuehrtText = `${existingSplitPayments.length} Teilzahlungen wurden zu einer Zahlung von ${formatBetrag(totalAmount)} zusammengeführt.`;

      toast(
        vermerk.status === "entfernt" || vermerk.status === "ohne"
          ? { title: "Aufteilung aufgehoben", description: zusammengefuehrtText }
          : vermerk.status === "behalten"
            ? {
                title: "Aufteilung aufgehoben – Betrag weicht ab",
                description:
                  `${zusammengefuehrtText} Die ursprüngliche Buchung lautete auf ${formatBetrag(vermerk.originalBetrag ?? 0)}. ` +
                  "Der Vermerk für den Kontoauszug-Import bleibt deshalb stehen, damit sie beim nächsten Import nicht doppelt erscheint.",
                duration: 30000,
              }
            : {
                title: "Aufteilung aufgehoben – Vermerk bleibt",
                description:
                  `${zusammengefuehrtText} Der Vermerk für den Kontoauszug-Import ließ sich nicht bereinigen; ` +
                  "eine zweite, gleiche Buchung an diesem Tag würde beim Import als vorhanden übersprungen.",
                variant: "destructive",
                duration: 30000,
              }
      );

      await zahlungsAnsichtenNeuLaden();

      onClose();
    } catch (error: any) {
      toast({
        title: "Fehler",
        description: error.message || "Unbekannter Fehler.",
        variant: "destructive",
        // Eine Doppelbuchung muss gelesen werden können, nicht nach 5 Sekunden weg sein (28.10.2026)
        duration: 60000,
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (!payment || !payment.id) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Fehler</DialogTitle>
          </DialogHeader>
          <div className="p-4">
            <p className="text-destructive">Ungültige Zahlungsdaten. Bitte versuchen Sie es erneut.</p>
            <Button onClick={onClose} className="mt-4 w-full">Schließen</Button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2">
            {editMode ? <Pencil className="h-5 w-5" /> : <ArrowRightLeft className="h-5 w-5" />}
            <span>{editMode ? "Aufteilung bearbeiten" : "Zahlung aufteilen"}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          {/* Original Payment Info */}
          <Card className="bg-muted/30">
            <CardContent className="p-4">
              <div className="flex justify-between items-center">
                <div>
                  <p className="font-semibold">
                    {editMode ? "Aufgeteilte Zahlung" : "Ursprüngliche Zahlung"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {payment?.buchungsdatum
                      ? new Date(payment.buchungsdatum).toLocaleDateString("de-DE")
                      : "—"}{" "}
                    • {payment?.kategorie}
                  </p>
                </div>
                <p className="text-2xl font-bold text-primary">{formatBetrag(originalAmount)}</p>
              </div>
            </CardContent>
          </Card>

          {/* Balance Indicator */}
          <div className="flex items-center justify-center space-x-8 p-4 bg-muted/20 rounded-lg">
            <div className="text-center">
              <p className="text-sm text-muted-foreground">Gesamt aufgeteilt</p>
              <p className="text-lg font-semibold">{formatBetrag(totalSplitAmount)}</p>
            </div>
            <div className="text-center">
              <p className="text-sm text-muted-foreground">Verbleibt</p>
              <p className={`text-lg font-semibold ${isBalanced ? "text-green-600" : "text-red-600"}`}>
                {formatBetrag(remainingAmount)}
              </p>
            </div>
          </div>

          {/* Warning: incomplete split group in edit mode */}
          {editMode && existingSplitPayments.length <= 1 && (
            <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
              <p>
                {existingSplitPayments.length === 0
                  ? "Keine Teilzahlungen dieser Gruppe gefunden."
                  : "Nur eine Teilzahlung dieser Gruppe gefunden – eine weitere fehlt oder wurde gelöscht."}
              </p>
              <p className="text-xs">
                Mit „Aufteilung aufheben" können alle gefundenen Teilbeträge ({formatBetrag(originalAmount)}) wieder zu einer einzigen Zahlung zusammengeführt werden.
              </p>
            </div>
          )}

          {/* Split Configuration */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Teilzahlungen ({splits.length})</h3>
              <div className="flex gap-2">
                {(editMode ? existingSplitPayments.length > 1 : splits.length > 1) && (
                  <Button onClick={resetSplits} variant="outline" size="sm">
                    Zurücksetzen
                  </Button>
                )}
                <Button onClick={addSplit} size="sm" disabled={splits.length >= 20}>
                  <Plus className="h-4 w-4 mr-1" />
                  Weitere Teilung
                </Button>
              </div>
            </div>

            {splits.map((split, index) => (
              <Card key={split.id} className="relative">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <Badge variant="outline">Teilzahlung {index + 1}</Badge>
                    {splits.length > 1 && (
                      <Button
                        onClick={() => removeSplit(split.id)}
                        variant="ghost"
                        size="sm"
                        className="text-red-500 hover:text-red-700 h-7 w-7 p-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Betrag</Label>
                      <DecimalInput
                        step="0.01"
                        value={split.betrag}
                        onValueChange={(wert) => updateSplit(split.id, "betrag", wert ?? 0)}
                        className="text-right h-8 text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">Kategorie</Label>
                      <Select
                        value={split.kategorie}
                        onValueChange={(v) => updateSplit(split.id, "kategorie", v)}
                      >
                        <SelectTrigger className="h-8 text-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PAYMENT_CATEGORIES.map((cat) => (
                            <SelectItem key={cat} value={cat}>
                              {cat}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">Monat</Label>
                      {monthOptions.length > 0 ? (
                        <Select
                          value={split.zugeordneter_monat}
                          onValueChange={(v) => updateSplit(split.id, "zugeordneter_monat", v)}
                        >
                          <SelectTrigger className="h-8 text-sm">
                            <SelectValue placeholder="Monat wählen" />
                          </SelectTrigger>
                          <SelectContent>
                            {monthOptions.map((m) => (
                              <SelectItem key={m} value={m}>
                                {formatMonthLabel(m)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          type="month"
                          value={split.zugeordneter_monat}
                          onChange={(e) => updateSplit(split.id, "zugeordneter_monat", e.target.value)}
                          className="h-8 text-sm"
                        />
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">Verwendungszweck (optional)</Label>
                      <Input
                        value={split.verwendungszweck}
                        onChange={(e) => updateSplit(split.id, "verwendungszweck", e.target.value)}
                        placeholder="Beschreibung"
                        className="h-8 text-sm"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap justify-between gap-2 pt-4 border-t">
            {/* Aufteilung aufheben – nur im Edit-Modus */}
            {editMode && existingSplitPayments.length > 0 && (
              <Button
                onClick={handleUndoSplit}
                variant="outline"
                disabled={isLoading}
                className="border-red-200 text-red-700 hover:bg-red-50 hover:border-red-300"
              >
                <Undo2 className="h-4 w-4 mr-2" />
                Aufteilung aufheben
              </Button>
            )}
            <div className="flex gap-2 ml-auto">
              <Button onClick={onClose} variant="outline">
                Abbrechen
              </Button>
              <Button
                onClick={handleSave}
                disabled={!isBalanced || splits.length <= 1 || isLoading}
                className="min-w-[140px]"
              >
                {isLoading
                  ? "Wird gespeichert..."
                  : editMode
                  ? "Änderungen speichern"
                  : "Zahlung aufteilen"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
