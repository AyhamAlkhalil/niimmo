-- 30.11.2026 (Abnahmeprüfung, Befund 2.3): Von Hand festgestellte Betriebskosten-Vorauszahlung je Vertrag und Monat.
--
-- Die Betriebskostenabrechnung rechnet je Monat die Vorauszahlung an, die das Mietkonto verlangt hat. Änderungen am
-- Vertrag stehen erst seit 30.10.2026 in betriebskosten_verlauf; für ältere Monate galt still der heutige Betrag. Live
-- wichen bei 24 von 92 Verträgen mit Vorauszahlung volle Monate 2025 von Kaltmiete + heutiger Vorauszahlung ab.
-- Schritt 3 sperrt solche Verträge jetzt, bis die Verwaltung die Vorauszahlung der betroffenen Monate festgestellt hat
-- (NebenkostenVorauszahlungDialog, utils/nebenkostenVorauszahlungPruefung.ts). Die Feststellung geht dem Verlauf vor.
--
-- Bewusst nicht in betriebskosten_verlauf: Der Verlauf ist ein Änderungsprotokoll, das der Trigger
-- update_forderungen_on_rent_change schreibt und das in der Reihenfolge der Erfassung gilt („ab gueltig_ab der neue
-- Betrag“). Eine nachträgliche Angabe für einen zurückliegenden Monat würde dort alle späteren Änderungen überdecken,
-- und das alte Frontend liest die Tabelle ohne Unterscheidung. Hier gilt eine Zeile genau für ihren Monat.

create table if not exists public.betriebskosten_vorauszahlung_monate (
  id             uuid primary key default gen_random_uuid(),
  mietvertrag_id uuid not null references public.mietvertrag(id) on delete cascade,
  -- Monatserster wie sollmonat und betriebskosten_verlauf.gueltig_ab
  monat          date not null check (extract(day from monat) = 1),
  betrag         numeric(12, 2) not null check (betrag >= 0),
  erfasst_von    uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint betriebskosten_vorauszahlung_monate_eindeutig unique (mietvertrag_id, monat)
);

comment on table public.betriebskosten_vorauszahlung_monate is
  'Von der Verwaltung festgestellte Betriebskosten-Vorauszahlung je Vertrag und Monat; geht in der Betriebskostenabrechnung dem Verlauf und dem heutigen Vertragsbetrag vor.';

alter table public.betriebskosten_vorauszahlung_monate enable row level security;

-- Wie nebenkosten_abrechnungen: nur die Verwaltung
drop policy if exists "Nur Admins: festgestellte Vorauszahlungen" on public.betriebskosten_vorauszahlung_monate;
create policy "Nur Admins: festgestellte Vorauszahlungen"
  on public.betriebskosten_vorauszahlung_monate for all to authenticated
  using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

-- Eigene Funktion: update_updated_at_column() setzt live aktualisiert_am
create or replace function public.set_updated_at_betriebskosten_vorauszahlung_monate()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  new.updated_at = now();
  new.erfasst_von = coalesce(auth.uid(), new.erfasst_von);
  return new;
end;
$function$;

drop trigger if exists betriebskosten_vorauszahlung_monate_updated_at on public.betriebskosten_vorauszahlung_monate;
create trigger betriebskosten_vorauszahlung_monate_updated_at
  before update on public.betriebskosten_vorauszahlung_monate
  for each row execute function public.set_updated_at_betriebskosten_vorauszahlung_monate();
