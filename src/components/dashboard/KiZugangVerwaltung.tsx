/**
 * Claude-Zugang (30.11.2026): je Admin vier Schalter, was Claude über den MCP-Konnektor im Namen dieses Kontos ablegen
 * darf — zusätzlich zur Rolle. Die Datenbank setzt die Rechte bei jedem Schreibvorgang aus Claude selbst durch
 * (Trigger dokumente_ki_recht, vertragsvorlagen_ki_recht); der MCP-Server meldet ein fehlendes Recht mit Verweis
 * hierher. Heutige Admins bekamen mit der Migration 20261130170000 alle vier, neue Admins bekommen sie beim Anlegen
 * der Rolle von selbst (Trigger ki_rechte_fuer_neuen_admin) — entzogen wird hier einzeln.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Bot, Loader2 } from 'lucide-react';

import { Seitenkopf } from '@/components/dashboard/Seitenkopf';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { useActivityLog } from '@/hooks/useActivityLog';
import { KI_RECHT_TEXT, KI_RECHTE, ladeKiRechte, setzeKiRecht, type KiRecht } from '@/services/kiRechte';

interface Props {
  onBack: () => void;
}

export function KiZugangVerwaltung({ onBack }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { logActivity } = useActivityLog();
  const [speichert, setSpeichert] = useState<string | null>(null);
  const rechte = useQuery({ queryKey: ['ki-rechte'], queryFn: ladeKiRechte });

  async function umschalten(userId: string, name: string, recht: KiRecht, erteilt: boolean) {
    setSpeichert(`${userId}:${recht}`);
    try {
      await setzeKiRecht(userId, recht, erteilt);
      logActivity(erteilt ? 'ki_recht_erteilt' : 'ki_recht_entzogen', 'benutzer', userId, { recht });
      toast({ title: erteilt ? 'Recht erteilt' : 'Recht entzogen', description: `${KI_RECHT_TEXT[recht].titel} für ${name}.` });
    } catch (e) {
      toast({ title: 'Nicht gespeichert', description: e instanceof Error ? e.message : 'Unbekannter Fehler', variant: 'destructive' });
    } finally {
      setSpeichert(null);
      void queryClient.invalidateQueries({ queryKey: ['ki-rechte'] });
    }
  }

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 sm:px-6 lg:px-10">
      <Seitenkopf
        bereich="System"
        titel="Claude-Zugang"
        beschreibung="Was Claude über den Konnektor im Namen eines Admin-Kontos ablegen darf. Lesen darf Claude alles, was das Konto sieht; diese Rechte gelten zusätzlich für das Ablegen."
        onZurueck={onBack}
      />

      <section className="mt-8 space-y-4">
        {rechte.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Rechte werden geladen …
          </p>
        ) : rechte.isError ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-destructive" role="alert">
            <AlertCircle className="h-4 w-4" aria-hidden />
            Die Rechte konnten nicht geladen werden.
            <Button variant="outline" size="sm" onClick={() => void rechte.refetch()}>
              Erneut laden
            </Button>
          </div>
        ) : (rechte.data?.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">Es gibt kein Konto mit der Rolle Admin.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-t border-foreground text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th scope="col" className="py-3 pr-4 font-medium">Konto</th>
                  {KI_RECHTE.map((r) => (
                    <th key={r} scope="col" className="px-3 py-3 font-medium">
                      <span className="block">{KI_RECHT_TEXT[r].titel}</span>
                      <span className="block text-xs font-normal text-muted-foreground">{KI_RECHT_TEXT[r].beschreibung}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rechte.data?.map((admin) => (
                  <tr key={admin.userId} className="border-b border-border">
                    <th scope="row" className="py-3 pr-4 text-left font-normal">
                      <span className="flex items-center gap-2">
                        <Bot className="h-4 w-4 text-muted-foreground" aria-hidden />
                        {admin.name}
                      </span>
                    </th>
                    {KI_RECHTE.map((r) => (
                      <td key={r} className="px-3 py-3">
                        <Switch
                          checked={admin.rechte[r]}
                          disabled={speichert !== null}
                          onCheckedChange={(an) => void umschalten(admin.userId, admin.name, r, an)}
                          aria-label={`${KI_RECHT_TEXT[r].titel} für ${admin.name}`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="max-w-3xl text-xs text-muted-foreground">
          Eine unterschriebene Fassung hebt „Unterschrift ausstehend“ am Vertrag auf und wird nie überschrieben; jede Ablage
          ist eine neue Version. Claude selbst kann diese Rechte nicht ändern.
        </p>
      </section>
    </div>
  );
}
