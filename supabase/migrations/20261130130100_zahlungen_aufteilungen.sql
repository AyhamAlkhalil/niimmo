-- 30.11.2026 (Abnahmeprüfung, Befund 3.5; befundliste.md:151): Aufgeteilte Zahlungen beim erneuten Import.
--
-- Beim Aufteilen (PaymentSplitModal) wird die Originalbuchung gelöscht und durch Teilzahlungen mit anderem Betrag
-- und markiertem Verwendungszweck ersetzt. Alle drei Duplikatstufen in process-payments suchen aber nach gleichem
-- Betrag — ein späterer Kontoauszug, der den Tag noch einmal enthält (36 überlappende Upload-Paare live), legte die
-- Originalbuchung ein zweites Mal an: Die Zahlung zählte doppelt, der Rückstand des Mieters war zu niedrig.
--
-- Diese Tabelle hält den Fingerabdruck der Originalbuchung fest — Buchungstag, Betrag, IBAN, Verwendungszweck und
-- Empfänger —, solange sie aufgeteilt ist. process-payments bildet daraus denselben Hash wie für jede Bestandsbuchung
-- (computePaymentHash) und meldet eine passende Importzeile als vorhanden. Ein gespeicherter Hash entfällt bewusst
-- (Review 30.11.2026): Er müsste in JavaScript und SQL (Rückfüllung unten) gleich gerechnet werden — Zahlformat und
-- Trimmen weichen dort ab —, die Felder sind dagegen eindeutig, und die Bestandsprüfung rechnet ebenso aus Feldern.
-- Beim Aufheben der Aufteilung kommt die Originalbuchung zurück, der Eintrag entfällt. Ohne Eintrag bleibt alles wie
-- bisher. Die Migration ist wiederholbar.

create table if not exists public.zahlungen_aufteilungen (
  id               uuid primary key default gen_random_uuid(),
  -- Kennung der Aufteilung aus dem Verwendungszweck der Teilzahlungen (SPLIT_GROUP_<Kennung>_ORIGINAL_…);
  -- eine erneute Aufteilung behält sie und schreibt nur die Teilzahlungen neu
  split_gruppe     text not null unique check (split_gruppe ~ '^[0-9]+$'),
  buchungsdatum    date not null,
  betrag           numeric not null,
  iban             text not null default '',
  verwendungszweck text not null default '',
  empfaengername   text not null default '',
  -- Die Teilzahlungen in zahlungen (nach dem Aufheben mit abweichender Summe: die zusammengeführte Zahlung);
  -- ein Fremdschlüssel geht auf ein Array nicht
  teilzahlung_ids  uuid[] not null default '{}',
  erstellt_von     uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.zahlungen_aufteilungen is
  'Fingerabdruck aufgeteilter Originalbuchungen: process-payments erkennt sie beim erneuten Import als vorhanden.';

create index if not exists zahlungen_aufteilungen_buchungsdatum_betrag
  on public.zahlungen_aufteilungen (buchungsdatum, betrag);

alter table public.zahlungen_aufteilungen enable row level security;
revoke all on public.zahlungen_aufteilungen from anon;

-- Wie zahlungen: nur die Verwaltung. process-payments liest mit Service-Role.
drop policy if exists "Admins lesen Aufteilungen" on public.zahlungen_aufteilungen;
create policy "Admins lesen Aufteilungen"
  on public.zahlungen_aufteilungen for select to authenticated
  using (public.is_admin((select auth.uid())));
drop policy if exists "Admins legen Aufteilungen an" on public.zahlungen_aufteilungen;
create policy "Admins legen Aufteilungen an"
  on public.zahlungen_aufteilungen for insert to authenticated
  with check (public.is_admin((select auth.uid())));
drop policy if exists "Admins aendern Aufteilungen" on public.zahlungen_aufteilungen;
create policy "Admins aendern Aufteilungen"
  on public.zahlungen_aufteilungen for update to authenticated
  using (public.is_admin((select auth.uid()))) with check (public.is_admin((select auth.uid())));
drop policy if exists "Admins entfernen Aufteilungen" on public.zahlungen_aufteilungen;
create policy "Admins entfernen Aufteilungen"
  on public.zahlungen_aufteilungen for delete to authenticated
  using (public.is_admin((select auth.uid())));

-- Eigene Funktion wie bei mcp_dokument_uploads: update_updated_at_column() setzt live aktualisiert_am
create or replace function public.set_updated_at_zahlungen_aufteilungen()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

revoke execute on function public.set_updated_at_zahlungen_aufteilungen() from public, anon;

drop trigger if exists zahlungen_aufteilungen_updated_at on public.zahlungen_aufteilungen;
create trigger zahlungen_aufteilungen_updated_at
  before update on public.zahlungen_aufteilungen
  for each row execute function public.set_updated_at_zahlungen_aufteilungen();

-- Bestand: Die schon aufgeteilten Zahlungen (12 Aufteilungen mit 24 Teilzahlungen am 30.11.2026) tragen die
-- Originalbuchung im Verwendungszweck (SPLIT_GROUP_<Kennung>_ORIGINAL_<encodeURIComponent(JSON)>). Je Aufteilung ein
-- Eintrag; eine nicht lesbare Markierung wird übersprungen und gemeldet, statt die Migration scheitern zu lassen.
-- Ein schon vorhandener Eintrag bleibt (wiederholbar).
do $$
declare
  v_gruppe   record;
  v_json     jsonb;
  v_angelegt int := 0;
  v_fehler   int := 0;
begin
  for v_gruppe in
    select substring(z.verwendungszweck from 'SPLIT_GROUP_([0-9]+)_ORIGINAL_') as kennung,
           min(substring(z.verwendungszweck from 'SPLIT_GROUP_[0-9]+_ORIGINAL_(.+)$')) as roh,
           array_agg(z.id order by z.id) as ids
      from public.zahlungen z
     where z.verwendungszweck ~ 'SPLIT_GROUP_[0-9]+_ORIGINAL_'
     group by 1
  loop
    begin
      -- encodeURIComponent rückgängig: %XX sind UTF-8-Bytes, der Rest bleibt
      select convert_from(
               string_agg(case when t.m[1] is not null then decode(t.m[1], 'hex') else convert_to(t.m[2], 'UTF8') end,
                          ''::bytea order by t.n),
               'UTF8')::jsonb
        into v_json
        from regexp_matches(v_gruppe.roh, '%([0-9A-Fa-f]{2})|([^%]+)', 'g') with ordinality as t(m, n);

      if v_json ->> 'buchungsdatum' is null or v_json ->> 'betrag' is null then
        raise exception 'Originalbuchung unvollständig';
      end if;

      insert into public.zahlungen_aufteilungen
        (split_gruppe, buchungsdatum, betrag, iban, verwendungszweck, empfaengername, teilzahlung_ids, erstellt_von)
      values (
        v_gruppe.kennung,
        (v_json ->> 'buchungsdatum')::date,
        (v_json ->> 'betrag')::numeric,
        coalesce(v_json ->> 'iban', ''),
        coalesce(v_json ->> 'verwendungszweck', ''),
        coalesce(v_json ->> 'empfaengername', ''),
        v_gruppe.ids,
        null
      )
      on conflict (split_gruppe) do nothing;
      if found then
        v_angelegt := v_angelegt + 1;
      end if;
    exception when others then
      v_fehler := v_fehler + 1;
      raise warning 'Aufteilung % nicht übernommen: %', v_gruppe.kennung, sqlerrm;
    end;
  end loop;
  raise notice 'zahlungen_aufteilungen: % Aufteilungen übernommen, % nicht lesbar', v_angelegt, v_fehler;
end $$;

notify pgrst, 'reload schema';
