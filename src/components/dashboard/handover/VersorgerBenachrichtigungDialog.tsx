import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Loader2, Zap, Flame, Droplets, Mail, Copy, Check, Send, CheckCircle2, AlertCircle, AlertTriangle, RotateCcw, ChevronDown } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import { COMPANY } from '@/config/company';
import { mailadressen, versandAuswerten, versorgerVorauswahl } from '@/utils/uebergabeMail';
import { anhangAusAntwort } from '@/utils/uebergabePdfGroesse';
import { offenText, uebergabeMailSenden } from '@/lib/uebergabeMailSenden';
import { cn } from '@/lib/utils';
import { AnhangHinweis } from './AnhangHinweis';

interface VersorgerInfo {
  typ: 'strom' | 'gas' | 'wasser';
  label: string;
  icon: typeof Zap;
  name: string;
  email: string;
}

interface VersorgerBenachrichtigungDialogProps {
  isOpen: boolean;
  onClose: () => void;
  immobilieId: string;
  mieterName: string;
  uebergabeDatum: Date;
  zaehlerstaende: {
    strom?: string;
    gas?: string;
    wasser?: string;
  };
  adresse: string;
  einheitBezeichnung?: string;
  isEinzug?: boolean;
  contractIds?: string[];
  initialSelected?: Set<string>;
  /** Storage-Pfad des gespeicherten Protokolls — der Dialog öffnet erst nach dem Speichern */
  pdfPfad: string;
  /** Größe des Protokolls in Byte, wenn bekannt — für den Hinweis vor dem Versand (Abnahmeprüfung 30.11.2026) */
  pdfBytes?: number | null;
  /** Meldet die Versorger (typ), die tatsächlich benachrichtigt wurden */
  onVersendet?: (typen: string[]) => void;
  /**
   * Meldet je Versorger (typ) den Grund, aus dem er beim letzten Versuch nicht benachrichtigt wurde —
   * damit es im Abschluss auch nach dem Schließen sichtbar bleibt (seit 30.11.2026)
   */
  onFehlgeschlagen?: (gruende: Record<string, string>) => void;
  /**
   * Je Versorger (typ) die Adressen, die die Benachrichtigung laut Mail-Protokoll schon
   * haben (nachträglicher Versand, 28.10.2026) — ein neuer Versuch geht nur an die übrigen.
   */
  bereitsZugestellt?: Record<string, string[]>;
}

const VERSORGER_BEZEICHNUNG: Record<string, string> = { strom: "Strom", gas: "Gas", wasser: "Wasser" };

type Ladezustand = "offen" | "laedt" | "fertig" | "fehler";

/**
 * Versorger über Ein- oder Auszug benachrichtigen.
 *
 * Umbau 30.11.2026 nach zwei Übergaben am iPhone (26. und 30.11.), bei denen die Mail an den
 * Mieter rausging, aber kein Versorger benachrichtigt wurde: Es war keiner angehakt, die
 * Haken waren 16 px groß, und jeder angehakte Versorger klappte Betreff und ein 150 px hohes
 * Textfeld auf. Bei drei Versorgern war der Dialog dreimal so hoch wie der Bildschirm, jede
 * Wischgeste landete in einem Textfeld, „Senden“ lag außer Sicht, und ein Tipp in die
 * Felder (14 px Schrift) ließ iOS in die Seite zoomen. Jetzt:
 * - alle mit gültiger Adresse und ohne Zustellung sind angehakt (versorgerVorauswahl),
 * - die ganze Zeile ist die Tippfläche,
 * - Betreff und Text sind eingeklappt und bei Bedarf zu öffnen,
 * - „Senden“ steht in einer festen Fußleiste,
 * - der Versand endet nach einem Zeitlimit; ohne Antwort zählt das Mail-Protokoll
 *   (lib/uebergabeMailSenden.ts).
 */
export const VersorgerBenachrichtigungDialog = ({
  isOpen,
  onClose,
  immobilieId,
  mieterName,
  uebergabeDatum,
  zaehlerstaende,
  adresse,
  einheitBezeichnung,
  isEinzug = false,
  contractIds = [],
  initialSelected,
  pdfPfad,
  pdfBytes = null,
  onVersendet,
  onFehlgeschlagen,
  bereitsZugestellt,
}: VersorgerBenachrichtigungDialogProps) => {
  const [versorger, setVersorger] = useState<VersorgerInfo[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [emailTexte, setEmailTexte] = useState<{ [typ: string]: string }>({});
  const [emailSubjects, setEmailSubjects] = useState<{ [typ: string]: string }>({});
  // Versorger, deren Betreff und Text aufgeklappt sind
  const [textOffen, setTextOffen] = useState<Set<string>>(new Set());
  const [copiedTyp, setCopiedTyp] = useState<string | null>(null);
  // Geladen wird beim ersten Öffnen und nur dann. Der Dialog bleibt nach dem
  // Schließen eingehängt (UebergabeDialog); bis zum 19.10.2026 baute jedes
  // Öffnen die Texte neu und verwarf Bearbeitungen und die Versandanzeige.
  const [ladezustand, setLadezustand] = useState<Ladezustand>("offen");
  const [isSending, setIsSending] = useState(false);
  // ohneAnhang/anhangHinweis: Rückmeldung von send-uebergabe-email zur Größe des Protokolls (seit 30.11.2026)
  const [sentResult, setSentResult] = useState<{ sent: string[]; failed: string[]; ohneAnhang: boolean; anhangHinweis: string | null } | null>(null);
  // Je Versorger die Adressen, die die Mail schon haben — ein zweiter Versuch geht nur an die übrigen
  const [zugestellt, setZugestellt] = useState<Record<string, string[]>>(() => ({ ...(bereitsZugestellt ?? {}) }));

  const datumFormatiert = format(uebergabeDatum, "dd.MM.yyyy", { locale: de });
  const aktion = isEinzug ? "Einzug" : "Auszug";

  useEffect(() => {
    if (!isOpen || !immobilieId || ladezustand !== "offen") return;

    const fetchVersorger = async () => {
      setLadezustand("laedt");
      // Ein Ladefehler ist kein „keine Versorger hinterlegt“ — bis zum
      // 19.10.2026 sah er genau so aus, oder der Kreisel lief endlos
      const { data, error } = await supabase
        .from('immobilien')
        .select('versorger_strom_name, versorger_strom_email, versorger_gas_name, versorger_gas_email, versorger_wasser_name, versorger_wasser_email')
        .eq('id', immobilieId)
        .maybeSingle();

      if (error) {
        setLadezustand("fehler");
        return;
      }
      if (!data) {
        setLadezustand("fertig");
        return;
      }

      const liste: VersorgerInfo[] = [];
      if (data.versorger_strom_name || data.versorger_strom_email) {
        liste.push({ typ: 'strom', label: 'Strom', icon: Zap, name: data.versorger_strom_name || '', email: data.versorger_strom_email || '' });
      }
      if (data.versorger_gas_name || data.versorger_gas_email) {
        liste.push({ typ: 'gas', label: 'Gas', icon: Flame, name: data.versorger_gas_name || '', email: data.versorger_gas_email || '' });
      }
      if (data.versorger_wasser_name || data.versorger_wasser_email) {
        liste.push({ typ: 'wasser', label: 'Wasser', icon: Droplets, name: data.versorger_wasser_name || '', email: data.versorger_wasser_email || '' });
      }

      setVersorger(liste);
      setSelected(versorgerVorauswahl(liste, bereitsZugestellt ?? {}, initialSelected));

      const texte: { [typ: string]: string } = {};
      const subjects: { [typ: string]: string } = {};
      for (const v of liste) {
        const zaehlerstand = zaehlerstaende[v.typ] || 'nicht erfasst';
        subjects[v.typ] = `${aktion}smeldung - ${adresse}${mieterName ? `, ${mieterName}` : ''}`;
        texte[v.typ] = `Sehr geehrte Damen und Herren,

hiermit teilen wir Ihnen mit, dass am ${datumFormatiert} ein ${aktion} in folgender Wohnung stattgefunden hat:

Adresse: ${adresse}${einheitBezeichnung ? `, ${einheitBezeichnung}` : ''}
Mieter: ${mieterName}
Datum: ${datumFormatiert}
Zählerstand ${v.label}: ${zaehlerstand}

Bitte nehmen Sie die ${isEinzug ? 'Anmeldung' : 'Abmeldung'} entsprechend vor.

Mit freundlichen Grüßen
${COMPANY.name}
${COMPANY.ansprechpartner.unterschrift}
${COMPANY.strasse}, ${COMPANY.plzOrt}
Tel. ${COMPANY.ansprechpartner.telefon}`;
      }
      setEmailTexte(texte);
      setEmailSubjects(subjects);
      setLadezustand("fertig");
    };

    fetchVersorger().catch(() => setLadezustand("fehler"));
  }, [isOpen, immobilieId, ladezustand, mieterName, datumFormatiert, aktion, adresse, einheitBezeichnung, zaehlerstaende, isEinzug, initialSelected, bereitsZugestellt]);

  const toggleSelected = (typ: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(typ)) next.delete(typ); else next.add(typ);
      return next;
    });
  };

  const textUmschalten = (typ: string) =>
    setTextOffen((vorher) => {
      const neu = new Set(vorher);
      if (neu.has(typ)) neu.delete(typ); else neu.add(typ);
      return neu;
    });

  const copyToClipboard = async (typ: string) => {
    const v = versorger.find(x => x.typ === typ);
    if (!v) return;
    const text = `An: ${v.email}\nBetreff: ${emailSubjects[typ] || ''}\n\n${emailTexte[typ] || ''}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    // Der Knopf zeigt „Kopiert“ — eine Einblendung lag unten rechts über „Senden“
    setCopiedTyp(typ);
    setTimeout(() => setCopiedTyp(null), 2000);
  };

  /** Hat jede hinterlegte Adresse dieses Versorgers die Mail? */
  const vollZugestellt = (v: VersorgerInfo) => {
    const schon = new Set((zugestellt[v.typ] ?? []).map((a) => a.toLowerCase()));
    const alle = mailadressen(v.email);
    return !!alle && alle.every((a) => schon.has(a.toLowerCase()));
  };

  const handleSend = async () => {
    const selectedVersorger = versorger.filter(v => selected.has(v.typ) && mailadressen(v.email));
    // Der Senden-Knopf ist ohne Auswahl gesperrt
    if (selectedVersorger.length === 0) return;

    setIsSending(true);
    const sent: string[] = [];
    const sentTypen: string[] = [];
    const failed: string[] = [];
    const gruendeJeTyp: Record<string, string> = {};
    let ohneAnhang = false;
    let anhangHinweis: string | null = null;

    try {
      for (const v of selectedVersorger) {
        // Ein Feld kann mehrere Adressen tragen („a@x.de, b@y.de“); wer sie schon hat, bekommt sie nicht noch einmal
        // Haben alle sie schon, ist „Weitere Benachrichtigung senden“ ein ausdrücklicher zweiter Versand
        const schon = (zugestellt[v.typ] ?? []).map((a) => a.toLowerCase());
        const alle = mailadressen(v.email) ?? [];
        const offen = alle.filter((a) => !schon.includes(a.toLowerCase()));
        const adressen = offen.length > 0 ? offen : alle;
        try {
          const ergebnis = await uebergabeMailSenden({
            recipients: adressen.map((email) => ({ mieterId: v.typ, email, name: v.name || v.label })),
            subject: emailSubjects[v.typ] || `${aktion}smeldung`,
            body: emailTexte[v.typ] || '',
            contractIds,
            uebergabeDatum: format(uebergabeDatum, "yyyy-MM-dd"),
            pdfPath: pdfPfad,
          });
          // Den Grund zeigen: Bis zum 23.10.2026 hieß es nur „konnte nicht versendet werden“
          if (ergebnis.art === "fehler") throw new Error(ergebnis.text);
          let gesendet: string[];
          let fehlgeschlagen: string[];
          let gruende: Record<string, string> = {};
          if (ergebnis.art === "offen") {
            // Keine Antwort: Was laut Mail-Protokoll ankam, zählt; der Rest bleibt offen
            gesendet = ergebnis.zugestellt;
            fehlgeschlagen = adressen.filter((a) => !gesendet.some((g) => g.toLowerCase() === a.toLowerCase()));
            gruende = Object.fromEntries(fehlgeschlagen.map((a) => [a, offenText(ergebnis)]));
          } else {
            ({ gesendet, fehlgeschlagen, gruende } = versandAuswerten(ergebnis.daten, adressen));
            // Ab 20 MB ohne Protokoll, mit Hinweis in der Mail. Der Versorger gilt trotzdem als benachrichtigt: Er braucht
            // die Zählerstände, und die stehen im Text (Abnahmeprüfung 30.11.2026)
            const anhang = anhangAusAntwort(ergebnis.daten);
            if (anhang.weggelassen) ohneAnhang = true;
            if (anhang.hinweis) anhangHinweis = anhang.hinweis;
          }
          if (gesendet.length > 0) setZugestellt((vorher) => ({ ...vorher, [v.typ]: [...(vorher[v.typ] ?? []), ...gesendet] }));
          // Teilversand ist kein Erfolg: Der Versorger bleibt offen, bis jede Adresse die Mail hat
          if (fehlgeschlagen.length > 0 || gesendet.length === 0) {
            const nicht = (fehlgeschlagen.length > 0 ? fehlgeschlagen : adressen).map((a) => (gruende[a] ? `${a} (${gruende[a]})` : a));
            throw new Error(`nicht zugestellt an ${nicht.join(", ")}${gesendet.length > 0 ? `; an ${gesendet.join(", ")} zugestellt` : ""}`);
          }
          sent.push(v.label);
          sentTypen.push(v.typ);
        } catch (e) {
          const grund = e instanceof Error ? e.message : "Versand fehlgeschlagen";
          failed.push(`${v.label}: ${grund}`);
          gruendeJeTyp[v.typ] = grund;
        }
      }

      setSentResult({ sent, failed, ohneAnhang, anhangHinweis });
      if (sentTypen.length > 0) {
        // Erfolgreich benachrichtigte abwählen: „Zurück und erneut senden“ schickte
        // sonst auch ihnen ein zweites Mal (bis 23.10.2026)
        setSelected((vorher) => new Set([...vorher].filter((typ) => !sentTypen.includes(typ))));
        onVersendet?.(sentTypen);
      }
      if (Object.keys(gruendeJeTyp).length > 0) onFehlgeschlagen?.(gruendeJeTyp);
    } finally {
      setIsSending(false);
    }
  };

  const selectedWithEmail = versorger.filter(v => selected.has(v.typ) && mailadressen(v.email));
  const bereitsBenachrichtigt = versorger.filter((v) => vollZugestellt(v)).map((v) => v.label);
  // Bezeichnungen aus dem Mail-Protokoll, solange die Liste noch lädt
  const ausProtokoll = Object.entries(bereitsZugestellt ?? {})
    .filter(([, adressen]) => adressen.length > 0)
    .map(([typ]) => VERSORGER_BEZEICHNUNG[typ] ?? typ);

  // Ein Inhaltsbereich, der scrollt, und eine feste Fußleiste: „Senden“ ist immer zu sehen
  let inhalt: React.ReactNode;
  let fuss: React.ReactNode;
  if (sentResult) {
    inhalt = (
      <div className="space-y-4">
        {sentResult.sent.length > 0 && (
          <div className="flex items-start gap-3 rounded-lg border border-success/40 bg-success/10 p-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-success" />
            <div>
              <p className="text-sm font-medium">Erfolgreich versendet</p>
              <p className="text-sm text-muted-foreground">{sentResult.sent.join(", ")}</p>
            </div>
          </div>
        )}
        {sentResult.sent.length > 0 && sentResult.anhangHinweis && (
          <div
            role="status"
            className={cn(
              "flex items-start gap-3 rounded-lg border p-3 text-sm text-foreground",
              sentResult.ohneAnhang ? "border-destructive/40 bg-destructive/10" : "border-warning/40 bg-warning/10"
            )}
          >
            <AlertTriangle className={cn("mt-0.5 h-5 w-5 flex-shrink-0", sentResult.ohneAnhang ? "text-destructive" : "text-warning")} />
            <div className="space-y-1">
              {sentResult.ohneAnhang && <p className="font-medium">Ohne Protokoll versendet — die Zählerstände stehen im Text</p>}
              <p>{sentResult.anhangHinweis}</p>
            </div>
          </div>
        )}
        {sentResult.failed.length > 0 && (
          <div role="alert" className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
            <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-destructive" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-destructive">Nicht benachrichtigt</p>
              {sentResult.failed.map((f) => (
                <p key={f} className="break-words text-sm">{f}</p>
              ))}
            </div>
          </div>
        )}
      </div>
    );
    fuss = (
      <>
        <Button variant="outline" onClick={() => setSentResult(null)} className="h-11 sm:h-10">
          {sentResult.failed.length > 0 ? "Zurück und erneut senden" : "Weitere benachrichtigen"}
        </Button>
        <Button onClick={onClose} className="h-11 sm:h-10">Schließen</Button>
      </>
    );
  } else if (ladezustand === "fehler") {
    inhalt = (
      <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        Die Versorger-Daten konnten nicht geladen werden.
      </div>
    );
    fuss = (
      <>
        <Button variant="outline" onClick={onClose} className="h-11 sm:h-10">Schließen</Button>
        <Button onClick={() => setLadezustand("offen")} className="h-11 sm:h-10">
          <RotateCcw className="mr-2 h-4 w-4" />
          Erneut laden
        </Button>
      </>
    );
  } else if (ladezustand !== "fertig") {
    inhalt = (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
    fuss = <Button variant="outline" onClick={onClose} className="h-11 sm:h-10">Schließen</Button>;
  } else if (versorger.length === 0) {
    inhalt = <p className="py-4 text-sm text-muted-foreground">Keine Versorger-Daten für diese Immobilie hinterlegt.</p>;
    fuss = <Button variant="outline" onClick={onClose} className="h-11 sm:h-10">Schließen</Button>;
  } else {
    inhalt = (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Angehakt sind alle, die noch nichts zum {aktion} haben. Antippen zum Abwählen.
        </p>

        {(bereitsBenachrichtigt.length > 0 || ausProtokoll.length > 0) && (
          <div className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 p-3 text-sm">
            <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-success" />
            Bereits benachrichtigt: {[...new Set([...ausProtokoll, ...bereitsBenachrichtigt])].join(", ")}
          </div>
        )}

        <AnhangHinweis bytes={pdfBytes} />

        <ul className="space-y-2">
          {versorger.map((v) => {
            const Icon = v.icon;
            const gueltig = !!mailadressen(v.email);
            const isSelected = selected.has(v.typ) && gueltig;
            const offenerText = textOffen.has(v.typ);
            const erledigt = vollZugestellt(v);
            return (
              <li key={v.typ} className={cn("rounded-lg border transition-colors", isSelected && "border-primary/60 bg-primary/[0.03]")}>
                <div className="flex items-stretch">
                  {/* Die ganze Zeile ist die Tippfläche — der Haken allein war 16 px groß */}
                  <label
                    htmlFor={`versorger-confirm-${v.typ}`}
                    className={cn("flex min-h-[3.5rem] min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2", gueltig && !isSending ? "cursor-pointer" : "cursor-not-allowed")}
                  >
                    <Checkbox
                      id={`versorger-confirm-${v.typ}`}
                      checked={isSelected}
                      disabled={!gueltig || isSending}
                      onCheckedChange={() => toggleSelected(v.typ)}
                      className="h-5 w-5"
                    />
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {v.label}
                        {v.name && <span className="font-normal text-muted-foreground"> · {v.name}</span>}
                      </span>
                      <span className={cn("block break-all text-xs", gueltig ? "text-muted-foreground" : "text-warning")}>
                        {gueltig
                          ? v.email
                          : !v.email.trim()
                            ? "Keine Mailadresse hinterlegt — Versand nicht möglich"
                            : `Ungültige Adresse „${v.email}“ — bitte beim Objekt korrigieren`}
                      </span>
                    </span>
                    {erledigt && <span className="shrink-0 text-xs font-medium text-success">benachrichtigt</span>}
                  </label>
                  {/* Text bei Bedarf: als eigene Zeile kostete er so viel Platz, dass auf kleinen iPhones
                      nicht alle Versorger zu sehen waren */}
                  {isSelected && (
                    <button
                      type="button"
                      onClick={() => textUmschalten(v.typ)}
                      aria-expanded={offenerText}
                      aria-label={`${offenerText ? "Text ausblenden" : "Betreff und Text ansehen oder ändern"}: ${v.label}`}
                      className="flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 border-l text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <ChevronDown className={cn("h-4 w-4 transition-transform", offenerText && "rotate-180")} />
                      Text
                    </button>
                  )}
                </div>

                {isSelected && offenerText && (
                  <div className="border-t px-4 pt-3">
                    <div className="space-y-3 pb-3">
                      <div>
                        <Label htmlFor={`versorger-betreff-${v.typ}`} className="text-xs text-muted-foreground">Betreff</Label>
                        {/* text-base auf dem Handy: Unter 16 px zoomt iOS Safari beim Antippen in die Seite */}
                        <Input
                          id={`versorger-betreff-${v.typ}`}
                          value={emailSubjects[v.typ] || ''}
                          onChange={(e) => setEmailSubjects(prev => ({ ...prev, [v.typ]: e.target.value }))}
                          className="mt-1 h-10 text-base sm:text-sm"
                        />
                      </div>
                      <div>
                        <Label htmlFor={`versorger-text-${v.typ}`} className="text-xs text-muted-foreground">Nachricht</Label>
                        <Textarea
                          id={`versorger-text-${v.typ}`}
                          value={emailTexte[v.typ] || ''}
                          onChange={(e) => setEmailTexte(prev => ({ ...prev, [v.typ]: e.target.value }))}
                          className="mt-1 min-h-[220px] text-base sm:text-sm"
                        />
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => copyToClipboard(v.typ)} className="h-9 gap-1.5 text-xs">
                        {copiedTyp === v.typ ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedTyp === v.typ ? 'Kopiert' : 'In Zwischenablage kopieren'}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
    fuss = (
      <>
        <Button variant="outline" onClick={onClose} disabled={isSending} className="h-11 sm:h-10">
          Abbrechen
        </Button>
        <Button onClick={handleSend} disabled={isSending || selectedWithEmail.length === 0} className="h-11 sm:h-10">
          {isSending ? (
            <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Wird gesendet …</>
          ) : (
            <><Send className="mr-2 h-4 w-4" />
              {selectedWithEmail.length > 0
                ? `${selectedWithEmail.length} E-Mail${selectedWithEmail.length > 1 ? 's' : ''} senden`
                : 'Keiner ausgewählt'}
            </>
          )}
        </Button>
      </>
    );
  }

  return (
    // Während des Versands nicht schließbar: Sonst bliebe offen, wer benachrichtigt ist
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isSending && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[650px]">
        <DialogHeader className="space-y-1 border-b px-5 py-4 pr-12 text-left sm:px-6">
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            Versorger benachrichtigen
          </DialogTitle>
          <DialogDescription className="text-left">
            {isEinzug ? "Anmeldung" : "Abmeldung"} zum {datumFormatiert} · {adresse}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">{inhalt}</div>
        <DialogFooter className="gap-2 border-t px-5 py-3 sm:gap-2 sm:space-x-0 sm:px-6">{fuss}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
