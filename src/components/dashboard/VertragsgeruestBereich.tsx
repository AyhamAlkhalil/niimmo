/**
 * Vertragsgerüst (06.12.2026): der Text des Wohnraum-Mietvertrags in seinen Fassungen. Bearbeitet wird er über Claude
 * (Konnektor, Werkzeuge vertragsgeruest_*), hier wird er angesehen: Vorschau als PDF mit erfundenen Daten,
 * Unterschiede des Entwurfs zur aktiven Fassung, Entwurf aktivieren oder verwerfen. „Mietvertrag erstellen“ druckt
 * immer die aktive Fassung.
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Eye, GitCompare, Loader2, Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { AKTIVES_GERUEST_SCHLUESSEL } from '@/hooks/useAktivesVertragsgeruest';
import {
  aktiviereGeruestEntwurf,
  ladeGeruestFassung,
  ladeGeruestFassungen,
  verwerfeGeruestEntwurf,
  type GeruestFassung,
} from '@/services/vertragsgeruest';
import { BEISPIEL_VARIANTEN, beispielVertragsdaten, type BeispielVariante } from '@/utils/mietvertrag/beispielvertrag';
import { generateMietvertragPdf } from '@/utils/mietvertrag/mietvertragPdfGenerator';
import { vergleicheGerueste, type GeruestUnterschied } from '../../../supabase/functions/_shared/mietvertragGeruest.ts';

const FASSUNGEN_SCHLUESSEL = ['vertragsgeruest', 'fassungen'] as const;

function datum(iso: string | null): string {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

const ART_TEXT: Record<GeruestUnterschied['art'], string> = {
  neu: 'neu',
  entfernt: 'entfernt',
  geaendert: 'geändert',
  verschoben: 'verschoben',
};

function textVon(wert: unknown): string | null {
  if (!wert || typeof wert !== 'object') return null;
  const w = wert as { text?: unknown; titel?: unknown; einleitung?: unknown; block?: unknown };
  if (typeof w.text === 'string') return w.text;
  if (typeof w.block === 'string') return `[Block: ${w.block}]`;
  if (typeof w.einleitung === 'string') return `${String(w.titel)} — ${w.einleitung}`;
  if (typeof w.titel === 'string') return w.titel;
  return null;
}

export function VertragsgeruestBereich() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fassungen = useQuery({ queryKey: FASSUNGEN_SCHLUESSEL, queryFn: ladeGeruestFassungen });
  const [vorschauVersion, setVorschauVersion] = useState<number | null>(null);
  const [vergleich, setVergleich] = useState(false);
  const [frage, setFrage] = useState<'aktivieren' | 'verwerfen' | null>(null);
  const [beschaeftigt, setBeschaeftigt] = useState(false);

  const liste = fassungen.data ?? [];
  const aktiv = liste.find((f) => f.status === 'aktiv') ?? null;
  const entwurf = liste.find((f) => f.status === 'entwurf') ?? null;
  const abgeloest = liste.filter((f) => f.status === 'abgeloest');

  function neuLaden() {
    void queryClient.invalidateQueries({ queryKey: FASSUNGEN_SCHLUESSEL });
    void queryClient.invalidateQueries({ queryKey: AKTIVES_GERUEST_SCHLUESSEL });
  }

  async function bestaetigen() {
    if (!entwurf || !frage) return;
    setBeschaeftigt(true);
    try {
      if (frage === 'aktivieren') {
        const e = await aktiviereGeruestEntwurf(entwurf.version, entwurf.updated_at);
        toast({
          title: `Version ${e.version} ist aktiv`,
          description: 'Neue Mietverträge werden ab jetzt nach dieser Fassung erzeugt.',
        });
      } else {
        await verwerfeGeruestEntwurf(entwurf.id);
        toast({ title: 'Entwurf verworfen', description: `Version ${entwurf.version} ist gelöscht; die aktive Fassung bleibt.` });
      }
      setFrage(null);
    } catch (err) {
      toast({ title: 'Nicht geändert', description: err instanceof Error ? err.message : 'Unbekannter Fehler', variant: 'destructive' });
    } finally {
      setBeschaeftigt(false);
      neuLaden();
    }
  }

  return (
    <section className="mt-12 space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-medium">Vertragsgerüst</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Der Text, nach dem „Mietvertrag erstellen“ den Vertrag druckt: Paragraphen, Absätze, Platzhalter für die
          Vertragsdaten und Bedingungen. Bearbeitet wird er über Claude (Konnektor), etwa „Formuliere § 9 Absatz 2 neu“ —
          das ergibt einen Entwurf. Hier ansehen und aktivieren; erst dann gilt er für neue Verträge.
        </p>
      </div>

      {fassungen.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Fassungen werden geladen …
        </p>
      ) : fassungen.isError ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-destructive" role="alert">
          <AlertCircle className="h-4 w-4" aria-hidden />
          Die Fassungen des Vertragsgerüsts konnten nicht geladen werden.
          <Button variant="outline" size="sm" onClick={() => void fassungen.refetch()}>
            Erneut laden
          </Button>
        </div>
      ) : liste.length === 0 ? (
        <div className="flex items-center gap-2 border-t border-border py-6 text-sm text-destructive" role="alert">
          <AlertCircle className="h-4 w-4" aria-hidden />
          Es gibt kein Vertragsgerüst. Ohne Gerüst lässt sich kein Mietvertrag erzeugen.
        </div>
      ) : (
        <ul className="divide-y divide-border border-t border-foreground">
          {!aktiv && (
            <li className="flex items-center gap-2 py-4 text-sm text-destructive" role="alert">
              <AlertCircle className="h-4 w-4" aria-hidden />
              Keine Fassung ist aktiv — „Mietvertrag erstellen“ ist gesperrt, bis ein Entwurf aktiviert ist.
            </li>
          )}
          {entwurf && (
            <FassungZeile fassung={entwurf} onVorschau={() => setVorschauVersion(entwurf.version)}>
              {aktiv && (
                <Button variant="outline" size="sm" onClick={() => setVergleich(true)}>
                  <GitCompare className="h-4 w-4" />
                  Unterschiede
                </Button>
              )}
              <Button variant="outline" size="sm" disabled={beschaeftigt} onClick={() => setFrage('verwerfen')}>
                <Trash2 className="h-4 w-4" />
                Verwerfen
              </Button>
              <Button size="sm" disabled={beschaeftigt} onClick={() => setFrage('aktivieren')}>
                <CheckCircle2 className="h-4 w-4" />
                Aktivieren
              </Button>
            </FassungZeile>
          )}
          {aktiv && <FassungZeile fassung={aktiv} onVorschau={() => setVorschauVersion(aktiv.version)} />}
          {abgeloest.map((f) => (
            <FassungZeile key={f.id} fassung={f} onVorschau={() => setVorschauVersion(f.version)} />
          ))}
        </ul>
      )}

      <GeruestVorschau version={vorschauVersion} onClose={() => setVorschauVersion(null)} />
      {vergleich && aktiv && entwurf && (
        <GeruestVergleich aktiv={aktiv.version} entwurf={entwurf.version} onClose={() => setVergleich(false)} />
      )}

      <AlertDialog open={frage !== null} onOpenChange={(o) => !o && !beschaeftigt && setFrage(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {frage === 'aktivieren' ? `Version ${entwurf?.version} aktivieren?` : `Entwurf (Version ${entwurf?.version}) verwerfen?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {frage === 'aktivieren'
                ? `Neue Mietverträge werden danach nach diesem Text erzeugt${aktiv ? `; Version ${aktiv.version} wird abgelöst und bleibt im Verlauf` : ''}. Schon gespeicherte Verträge ändern sich nicht.`
                : 'Der Entwurf wird gelöscht. Die aktive Fassung und der Verlauf bleiben unverändert.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={beschaeftigt}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              disabled={beschaeftigt}
              onClick={(e) => {
                e.preventDefault();
                void bestaetigen();
              }}
            >
              {beschaeftigt && <Loader2 className="h-4 w-4 animate-spin" />}
              {frage === 'aktivieren' ? 'Aktivieren' : 'Verwerfen'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function FassungZeile({ fassung: f, onVorschau, children }: { fassung: GeruestFassung; onVorschau: () => void; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          Version {f.version}
          {f.status === 'aktiv' && (
            <Badge variant="outline" className="gap-1 text-xs">
              <CheckCircle2 className="h-3 w-3 text-success" aria-hidden />
              aktiv
            </Badge>
          )}
          {f.status === 'entwurf' && (
            <Badge variant="outline" className="text-xs">
              Entwurf
            </Badge>
          )}
          {f.status === 'abgeloest' && <span className="text-xs font-normal text-muted-foreground">abgelöst</span>}
        </p>
        <p className="text-xs text-muted-foreground">
          {f.status === 'entwurf'
            ? `Zuletzt geändert ${datum(f.updated_at)}${f.basis_version ? ` · auf Grundlage von Version ${f.basis_version}` : ''}`
            : `Aktiviert ${datum(f.aktiviert_am)}`}
          {f.kanal === 'claude' ? ' · über Claude' : ''}
        </p>
        {f.notiz && <p className="text-sm text-muted-foreground">{f.notiz}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onVorschau}>
          <Eye className="h-4 w-4" />
          Vorschau
        </Button>
        {children}
      </div>
    </li>
  );
}

/** PDF einer Fassung mit erfundenen Vertragsdaten, wie „Mietvertrag erstellen“ es drucken würde */
function GeruestVorschau({ version, onClose }: { version: number | null; onClose: () => void }) {
  const [variante, setVariante] = useState<BeispielVariante>('standard');
  const [stand, setStand] = useState<{ url: string | null; laedt: boolean; fehler: string | null }>({ url: null, laedt: false, fehler: null });

  useEffect(() => {
    if (version === null) return;
    let abgebrochen = false;
    let url: string | null = null;
    setStand({ url: null, laedt: true, fehler: null });
    (async () => {
      try {
        const g = await ladeGeruestFassung(version);
        const blob = await generateMietvertragPdf(beispielVertragsdaten(variante), g.geruest);
        if (abgebrochen) return;
        url = URL.createObjectURL(blob);
        setStand({ url, laedt: false, fehler: null });
      } catch (e) {
        if (!abgebrochen) setStand({ url: null, laedt: false, fehler: e instanceof Error ? e.message : 'Unbekannter Fehler' });
      }
    })();
    return () => {
      abgebrochen = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [version, variante]);

  return (
    <Dialog open={version !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="vollbild">
        <DialogHeader className="flex flex-col gap-3 border-b py-3 pl-4 pr-12 text-left sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="space-y-1">
            <DialogTitle>Vertragsgerüst Version {version} — Vorschau</DialogTitle>
            <DialogDescription>Mit erfundenen Daten; Anlagen sind nicht Teil des Gerüsts und fehlen hier.</DialogDescription>
          </div>
          <Select value={variante} onValueChange={(v) => setVariante(v as BeispielVariante)}>
            <SelectTrigger className="w-full sm:w-[360px]" aria-label="Beispielvertrag">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BEISPIEL_VARIANTEN.map((v) => (
                <SelectItem key={v.wert} value={v.wert}>
                  {v.text}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DialogHeader>
        <div className="relative flex-1 bg-muted/30">
          {stand.laedt ? (
            <p className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
              Vorschau wird erzeugt …
            </p>
          ) : stand.fehler ? (
            <div className="absolute inset-0 flex items-center justify-center p-8">
              <p className="flex max-w-xl items-start gap-2 text-sm text-destructive" role="alert">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                Die Vorschau ließ sich nicht erzeugen: {stand.fehler}
              </p>
            </div>
          ) : stand.url ? (
            <iframe src={stand.url} className="h-full w-full" title="Vorschau des Vertragsgerüsts" />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GeruestVergleich({ aktiv, entwurf, onClose }: { aktiv: number; entwurf: number; onClose: () => void }) {
  const unterschiede = useQuery({
    queryKey: ['vertragsgeruest', 'vergleich', aktiv, entwurf],
    queryFn: async () => {
      const [a, e] = await Promise.all([ladeGeruestFassung(aktiv), ladeGeruestFassung(entwurf)]);
      return vergleicheGerueste(a.geruest, e.geruest);
    },
    staleTime: 0,
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Entwurf (Version {entwurf}) gegenüber Version {aktiv}
          </DialogTitle>
          <DialogDescription>Geändert, neu, entfernt oder verschoben — nach den Kennungen der Paragraphen und Absätze.</DialogDescription>
        </DialogHeader>
        {unterschiede.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Wird verglichen …
          </p>
        ) : unterschiede.isError ? (
          <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
            <AlertCircle className="h-4 w-4" aria-hidden />
            {unterschiede.error instanceof Error ? unterschiede.error.message : 'Der Vergleich ist fehlgeschlagen.'}
          </p>
        ) : (unterschiede.data?.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">Der Entwurf ist inhaltlich gleich der aktiven Fassung.</p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {unterschiede.data?.map((u, i) => {
              const vorher = textVon(u.vorher);
              const nachher = textVon(u.nachher);
              return (
                <li key={`${u.art}-${u.id}-${i}`} className="space-y-1 py-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {ART_TEXT[u.art]}
                    </Badge>
                    <span className="font-mono text-xs">{u.paragraph ? `${u.paragraph} › ${u.id}` : u.id}</span>
                  </p>
                  {u.art === 'geaendert' && vorher !== null && vorher === nachher ? (
                    <p className="text-muted-foreground">Text gleich; Bedingung oder Darstellung geändert.</p>
                  ) : (
                    <>
                      {vorher && u.art !== 'neu' && (
                        <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-destructive/60">{vorher}</p>
                      )}
                      {nachher && <p className="whitespace-pre-wrap">{nachher}</p>}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
