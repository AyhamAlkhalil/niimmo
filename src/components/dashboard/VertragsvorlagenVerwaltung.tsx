/**
 * Mietvertragsvorlage (30.11.2026): Versionen auflisten, neue Version hochladen, herunterladen, aktive Version wählen.
 * Die Vorlage wird extern (mit Claude) als DOCX oder PDF erstellt und hier zentral hinterlegt; Claude ruft sie über den
 * Konnektor ab (vorlagen_auflisten, vorlage_link) und kann neue Versionen ablegen. Der Mietvertrags-Generator füllt
 * diese Datei nicht aus; er druckt seit 06.12.2026 das Vertragsgerüst (Bereich darunter, VertragsgeruestBereich).
 */
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Download, FileText, FileUp, Loader2 } from 'lucide-react';

import { Seitenkopf } from '@/components/dashboard/Seitenkopf';
import { VertragsgeruestBereich } from '@/components/dashboard/VertragsgeruestBereich';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { dokumentHerunterladen } from '@/lib/dokumentOeffnen';
import { aktiviereVorlage, ladeVorlagen, legeVorlageAb, VORLAGE_TYPEN_TEXT, vorlageTyp, type Vertragsvorlage } from '@/services/vertragsvorlagen';
import { downloadDateiname } from '@/utils/dokumentDateiname';
import { kurzHash } from '@/utils/mietvertrag/fassungen';

interface Props {
  onBack: () => void;
}

function datum(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

export function VertragsvorlagenVerwaltung({ onBack }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const vorlagen = useQuery({ queryKey: ['vertragsvorlagen'], queryFn: ladeVorlagen });
  const [dialog, setDialog] = useState(false);
  const [datei, setDatei] = useState<File | null>(null);
  const [titel, setTitel] = useState('');
  const [beschreibung, setBeschreibung] = useState('');
  const [alsAktiv, setAlsAktiv] = useState(true);
  const [beschaeftigt, setBeschaeftigt] = useState<string | null>(null);
  const eingabe = useRef<HTMLInputElement>(null);

  const neuLaden = () => void queryClient.invalidateQueries({ queryKey: ['vertragsvorlagen'] });

  function oeffneDialog() {
    setDatei(null);
    setTitel('');
    setBeschreibung('');
    setAlsAktiv(true);
    setDialog(true);
  }

  async function hochladen() {
    if (!datei) return;
    setBeschaeftigt('hochladen');
    try {
      const e = await legeVorlageAb({ datei, titel, beschreibung, alsAktiv });
      toast({
        title: e.neu ? `Version ${e.version} abgelegt` : 'Schon vorhanden',
        description: e.neu
          ? e.aktiv ? 'Sie ist jetzt die aktive Vorlage.' : 'Die aktive Vorlage bleibt unverändert.'
          : `Genau diese Datei ist schon als Version ${e.version} hinterlegt; es ist keine neue Version entstanden.`,
      });
      setDialog(false);
    } catch (err) {
      toast({ title: 'Nicht abgelegt', description: err instanceof Error ? err.message : 'Unbekannter Fehler', variant: 'destructive' });
    } finally {
      setBeschaeftigt(null);
      neuLaden();
    }
  }

  async function aktivieren(v: Vertragsvorlage) {
    setBeschaeftigt(v.id);
    try {
      await aktiviereVorlage(v.id);
      toast({ title: `Version ${v.version} ist aktiv`, description: v.titel });
    } catch (err) {
      toast({ title: 'Nicht geändert', description: err instanceof Error ? err.message : 'Unbekannter Fehler', variant: 'destructive' });
    } finally {
      setBeschaeftigt(null);
      neuLaden();
    }
  }

  async function herunterladen(v: Vertragsvorlage) {
    if (!(await dokumentHerunterladen(v.pfad, downloadDateiname(`${v.titel} – Version ${v.version}`, v.pfad)))) {
      toast({ title: 'Nicht heruntergeladen', description: 'Die Datei ließ sich nicht laden. Bitte erneut versuchen.', variant: 'destructive' });
    }
  }

  const typFehler = datei && !vorlageTyp(datei) ? `Bitte ein ${VORLAGE_TYPEN_TEXT}-Dokument wählen.` : null;

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 sm:px-6 lg:px-10">
      <Seitenkopf
        bereich="Verwaltung"
        titel="Mietvertragsvorlage"
        beschreibung="Das Vertragsgerüst, nach dem Mietverträge erzeugt werden, und die hinterlegte Vorlage als Datei (DOCX oder PDF). Claude kann beides über den Konnektor pflegen."
        onZurueck={onBack}
        aktionen={
          <Button onClick={oeffneDialog} disabled={beschaeftigt !== null}>
            <FileUp className="h-4 w-4" />
            Vorlagendatei hochladen
          </Button>
        }
      />

      <VertragsgeruestBereich />

      <section className="mt-12 space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-medium">Vorlage als Datei</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Eine Vorlage zum Herunterladen und Weitergeben. „Mietvertrag erstellen“ füllt diese Datei nicht aus, sondern
            druckt das Vertragsgerüst oben.
          </p>
        </div>
        {vorlagen.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Vorlagen werden geladen …
          </p>
        ) : vorlagen.isError ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-destructive" role="alert">
            <AlertCircle className="h-4 w-4" aria-hidden />
            Die Vorlagen konnten nicht geladen werden.
            <Button variant="outline" size="sm" onClick={() => void vorlagen.refetch()}>
              Erneut laden
            </Button>
          </div>
        ) : (vorlagen.data?.length ?? 0) === 0 ? (
          <div className="border-t border-border py-10 text-center text-sm text-muted-foreground">
            <FileText className="mx-auto mb-3 h-8 w-8" aria-hidden />
            Noch keine Vorlage hinterlegt. Die erste Version wird automatisch die aktive.
          </div>
        ) : (
          <ul className="divide-y divide-border border-t border-foreground">
            {vorlagen.data?.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    Version {v.version} · {v.titel}
                    {v.aktiv && (
                      <Badge variant="outline" className="gap-1 text-xs">
                        <CheckCircle2 className="h-3 w-3 text-success" aria-hidden />
                        aktiv
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {datum(v.created_at)} · {v.dateityp === 'application/pdf' ? 'PDF' : 'DOCX'} · {Math.max(1, Math.round(v.groesse_bytes / 1024))} KB ·
                    Prüfsumme {kurzHash(v.sha256)}
                  </p>
                  {v.beschreibung && <p className="text-sm text-muted-foreground">{v.beschreibung}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => void herunterladen(v)}>
                    <Download className="h-4 w-4" />
                    Herunterladen
                  </Button>
                  {!v.aktiv && (
                    <Button variant="outline" size="sm" disabled={beschaeftigt !== null} onClick={() => void aktivieren(v)}>
                      {beschaeftigt === v.id && <Loader2 className="h-4 w-4 animate-spin" />}
                      Als aktiv setzen
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Dialog open={dialog} onOpenChange={(o) => !beschaeftigt && setDialog(o)}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Neue Version der Mietvertragsvorlage</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="vorlage-datei">Datei ({VORLAGE_TYPEN_TEXT})</Label>
              <Input
                id="vorlage-datei"
                ref={eingabe}
                type="file"
                accept=".docx,.pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setDatei(f);
                  if (f && !titel.trim()) setTitel(f.name.replace(/\.[^.]+$/, ''));
                }}
              />
              {typFehler && <p className="text-sm text-destructive">{typFehler}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="vorlage-titel">Titel</Label>
              <Input id="vorlage-titel" value={titel} onChange={(e) => setTitel(e.target.value)} placeholder="z. B. Mietvertrag Wohnraum 2027" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vorlage-beschreibung">Was ist neu? (optional)</Label>
              <Textarea id="vorlage-beschreibung" value={beschreibung} onChange={(e) => setBeschreibung(e.target.value)} rows={3} />
            </div>
            <div className="flex items-start gap-2">
              <Checkbox id="vorlage-aktiv" checked={alsAktiv} onCheckedChange={(c) => setAlsAktiv(c === true)} />
              <Label htmlFor="vorlage-aktiv" className="text-sm font-normal leading-snug">
                Gleich als aktive Vorlage setzen
              </Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(false)} disabled={beschaeftigt !== null}>
              Abbrechen
            </Button>
            <Button onClick={() => void hochladen()} disabled={!datei || !!typFehler || beschaeftigt !== null}>
              {beschaeftigt === 'hochladen' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
              Hochladen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
