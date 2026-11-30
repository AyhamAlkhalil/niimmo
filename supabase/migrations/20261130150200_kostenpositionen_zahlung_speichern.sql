-- 30.11.2026 (Abnahmeprüfung, Befund 2.5): Aufteilen einer Zahlung auf Kostenpositionen in einer Transaktion.
--
-- NebenkostenSplitDialog löschte, änderte und legte die Positionen einer Zahlung bisher in einzelnen Anfragen an.
-- Brach eine mittendrin ab, war ein Teil gespeichert; der zweite Klick auf „Speichern“ legte die schon angelegten
-- Positionen noch einmal an — die Zahlung wurde doppelt umgelegt. Jetzt geht alles in einem Aufruf: ganz oder gar nicht.
-- Neue Positionen bringen ihre ID aus dem Dialog mit; ging nur die Antwort verloren, überschreibt ein zweiter Aufruf
-- dieselben Zeilen, statt neue anzulegen.
--
-- Läuft mit den Rechten des Aufrufers (RLS auf kostenpositionen: nur Admins). Die Nebenkostenarten legt der Dialog
-- vorher an (findeOderErstelleNebenkostenart, wiederholbar). Meldungen sind für den Nutzer bestimmt (P0001).

create or replace function public.kostenpositionen_zahlung_speichern(
  p_immobilie_id uuid,
  p_zahlung_id uuid,
  p_loeschen uuid[],
  p_positionen jsonb
)
returns integer
language plpgsql
set search_path = public
as $function$
declare
  v_anzahl integer;
begin
  if not public.is_admin(auth.uid()) then
    raise exception 'Nur die Verwaltung darf Kostenpositionen speichern.' using errcode = 'P0001';
  end if;
  if p_immobilie_id is null then
    raise exception 'Objekt fehlt.' using errcode = 'P0001';
  end if;
  if p_positionen is null or jsonb_typeof(p_positionen) <> 'array' or jsonb_array_length(p_positionen) = 0 then
    raise exception 'Keine Kostenposition übergeben.' using errcode = 'P0001';
  end if;

  -- Eine übergebene ID darf nur eine Position dieser Zahlung (bzw. dieser manuellen Erfassung) in diesem Objekt sein
  if exists (
    select 1
      from jsonb_to_recordset(p_positionen) as e(id uuid)
      join public.kostenpositionen kp on kp.id = e.id
     where kp.immobilie_id <> p_immobilie_id
        or kp.zahlung_id is distinct from p_zahlung_id
  ) then
    raise exception 'Eine Kostenposition gehört zu einer anderen Zahlung oder einem anderen Objekt.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_positionen) as e(id uuid, nebenkostenart_id uuid, gesamtbetrag numeric,
                                                zeitraum_von date, zeitraum_bis date)
     where e.id is null
        or e.gesamtbetrag is null or e.gesamtbetrag = 0
        or e.zeitraum_von is null or e.zeitraum_bis is null or e.zeitraum_bis < e.zeitraum_von
        or e.nebenkostenart_id is null
        or not exists (
          select 1 from public.nebenkostenarten na
           where na.id = e.nebenkostenart_id and na.immobilie_id = p_immobilie_id
        )
  ) then
    raise exception 'Eine Kostenposition ist unvollständig (Betrag, Zeitraum oder Kostenart).' using errcode = 'P0001';
  end if;

  delete from public.kostenpositionen kp
   where kp.id = any(coalesce(p_loeschen, '{}'::uuid[]))
     and kp.immobilie_id = p_immobilie_id
     and kp.zahlung_id is not distinct from p_zahlung_id;

  insert into public.kostenpositionen as kp (
    id, immobilie_id, zahlung_id, nebenkostenart_id, gesamtbetrag, zeitraum_von, zeitraum_bis,
    bezeichnung, ist_umlagefaehig, quelle, erstellt_von
  )
  select e.id, p_immobilie_id, p_zahlung_id, e.nebenkostenart_id, e.gesamtbetrag, e.zeitraum_von, e.zeitraum_bis,
         e.bezeichnung, coalesce(e.ist_umlagefaehig, true), coalesce(e.quelle, 'zahlung'), auth.uid()
    from jsonb_to_recordset(p_positionen) as e(
      id uuid, nebenkostenart_id uuid, gesamtbetrag numeric, zeitraum_von date, zeitraum_bis date,
      bezeichnung text, ist_umlagefaehig boolean, quelle text
    )
  -- Der Urheber bleibt beim Ändern stehen, wie bisher im Dialog
  on conflict (id) do update
     set nebenkostenart_id = excluded.nebenkostenart_id,
         gesamtbetrag      = excluded.gesamtbetrag,
         zeitraum_von      = excluded.zeitraum_von,
         zeitraum_bis      = excluded.zeitraum_bis,
         bezeichnung       = excluded.bezeichnung,
         ist_umlagefaehig  = excluded.ist_umlagefaehig,
         quelle            = excluded.quelle;
  get diagnostics v_anzahl = row_count;
  return v_anzahl;
end;
$function$;

revoke all on function public.kostenpositionen_zahlung_speichern(uuid, uuid, uuid[], jsonb) from public, anon;
grant execute on function public.kostenpositionen_zahlung_speichern(uuid, uuid, uuid[], jsonb) to authenticated;
