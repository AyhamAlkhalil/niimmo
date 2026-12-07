-- Fünftes Recht für Claude: Schreiben versenden (06.12.2026).
--
-- Kundenwunsch 06.12.2026: Claude soll über den Konnektor auch versenden — Mahnungen und Kündigungsbestätigungen per
-- E-Mail an die Mieter, dazu die Buchung „per Post versandt“ (sie erhöht die Mahnstufe). Versendet wird über dieselben
-- Edge Functions wie in der App (send-mahnung, send-kuendigungsbestaetigung); sie prüfen dieses Recht selbst, sobald
-- das Token aus dem OAuth-Ablauf stammt (Claim client_id, public.ki_zugriff()). Das Ablegen eines Schreibens braucht
-- weiter nur dokumente_ablegen.
--
-- Heutige Admins bekommen das Recht dazu (die Anweisung des Kunden gilt für die Verwaltung insgesamt); wer es nicht
-- will, entzieht es unter System → Claude-Zugang. Neue Admins bekommen es mit den übrigen vier (Trigger).

alter table public.ki_rechte drop constraint if exists ki_rechte_recht_check;
alter table public.ki_rechte add constraint ki_rechte_recht_check check (
  recht in ('dokumente_ablegen', 'vertragsentwuerfe_ablegen', 'unterschriebene_vertraege_ablegen', 'vorlagen_pflegen', 'schreiben_versenden')
);

-- Einmalig: Admins, die heute ein Recht für Claude haben, bekommen das neue dazu. Ein zweiter Lauf vergibt es nicht
-- neu, wenn es inzwischen jemand hat (dann gilt die Pflege in der App).
insert into public.ki_rechte (user_id, recht, erteilt_von)
select distinct k.user_id, 'schreiben_versenden', null::uuid
  from public.ki_rechte k
  join public.user_roles ur on ur.user_id = k.user_id and ur.role = 'admin'
 where not exists (select 1 from public.ki_rechte x where x.recht = 'schreiben_versenden')
on conflict (user_id, recht) do nothing;

create or replace function public.ki_rechte_fuer_neuen_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.role = 'admin' and (tg_op = 'INSERT' or old.role is distinct from new.role) then
    insert into public.ki_rechte (user_id, recht, erteilt_von)
    select new.user_id, r.recht, (select auth.uid())
      from (values ('dokumente_ablegen'), ('vertragsentwuerfe_ablegen'), ('unterschriebene_vertraege_ablegen'), ('vorlagen_pflegen'), ('schreiben_versenden')) as r(recht)
    on conflict (user_id, recht) do nothing;
  end if;
  return new;
end;
$function$;

revoke all on function public.ki_rechte_fuer_neuen_admin() from public, anon, authenticated;

-- Wortgleich mit ohneKiRechtMeldung() in supabase/functions/_shared/kiRechte.ts
create or replace function public.ki_recht_meldung(p_recht text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select 'Dieses Konto hat für Claude kein Recht, ' || case p_recht
    when 'dokumente_ablegen' then 'Dokumente abzulegen oder zu ändern'
    when 'vertragsentwuerfe_ablegen' then 'Vertragsentwürfe, Anlagen und ergänzende Dokumente zum Mietvertrag abzulegen'
    when 'unterschriebene_vertraege_ablegen' then 'unterschriebene Mietverträge abzulegen'
    when 'vorlagen_pflegen' then 'Mietvertragsvorlagen zu pflegen'
    when 'schreiben_versenden' then 'Schreiben an Mieter zu versenden oder als per Post versandt zu buchen'
    else p_recht end
    || '. Ein Admin kann es in der App unter System → Claude-Zugang erteilen.'
$function$;
