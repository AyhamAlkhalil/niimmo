-- Zähler als eigener Datensatz mit stabiler ID (Kundenmeldungen Dezember 2026)
--
-- Bis hierher gab es keinen Zähler, nur seine Nummer als Text: einmal an Einheit bzw. Objekt und noch einmal an jeder
-- Ablesung. Zwei Fehler folgten daraus:
--   1. Wer die Nummer in der Historie berichtigte (Leerzeichen), änderte genau eine Ablesung; Übersicht und alle
--      anderen Ablesungen behielten die alte Schreibweise.
--   2. Die Masken kannten nur ein Nummernfeld. Wer nach einem Zählerwechsel einen alten Stand nachtrug, musste dafür die
--      alte Nummer eintragen und überschrieb damit die Nummer des eingebauten Zählers. Am 22.12.2026 zeigten 15
--      Zählerplätze den Stand des neuen Zählers unter der Nummer des alten.
--
-- Seither:
--   - Tabelle `zaehler`: ein physischer Zähler an einer Einheit oder am Hausanschluss. Die ID ist die Identität, die
--     Nummer nur eine Eigenschaft. Je Platz und Art ist höchstens einer eingebaut.
--   - `zaehlerstand_historie.zaehler_id`: Jede Ablesung gehört zu genau einem Zähler.
--   - Die Nummer steht führend am Zähler. `einheiten.<art>_zaehler`, `immobilien.allgemein_*_zaehler*` und
--     `zaehlerstand_historie.zaehler_nummer` sind Spiegel und werden hier nachgezogen, ebenso Stand und Datum.
--   - Drei Vorgänge statt eines Felds: Nummer berichtigen (zaehlernummer_korrigieren), Ablesung ändern (die Zeile),
--     Zähler wechseln (zaehler_wechseln). Eine unbekannte Nummer über den alten Weg wird abgelehnt, nicht gedeutet.
--   - Einzugs- und Auszugsstand am Mietvertrag folgen ihrer Ablesung (Vertrag + Anlass), nicht umgekehrt.
--
-- Diese Migration ändert keinen angezeigten Wert: Sie legt die Zähler aus dem Bestand an und verknüpft die Ablesungen.
-- Abweichungen im Bestand berichtigt scripts/zaehler/reparatur.mjs, mit Probelauf und Sicherung.
begin;

-- ---------------------------------------------------------------------------------------------------------------------
-- Zählernummern vergleichen: Leerzeichen (auch geschützte, unsichtbare) und Groß-/Kleinschreibung zählen nicht.
-- Führende Nullen, Bindestriche und Punkte zählen — sie können verschiedene Zähler unterscheiden.
-- Dieselbe Regel in TypeScript: normalisiereZaehlernummer (_shared/zaehler.ts), ein Test vergleicht beide.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.zaehlernummer_norm(p_nummer text)
returns text
language sql
immutable
parallel safe
set search_path to ''
as $function$
  -- translate statt upper(): unabhängig von der Spracheinstellung des Servers
  select nullif(translate(regexp_replace(coalesce(p_nummer, ''), E'[\\s\\u00A0\\u2007\\u202F\\u200B-\\u200D\\u2060\\uFEFF]+', '', 'g'),
    'abcdefghijklmnopqrstuvwxyzäöü', 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ'), '')
$function$;

/** Anlass einer Ablesung aus ihrer Quelle: einzug | auszug | ausbau | einbau | null (einfache Ablesung) */
create or replace function public.zaehlerablesung_anlass(p_quelle text)
returns text
language sql
immutable
parallel safe
set search_path to ''
as $function$
  select case lower(coalesce(p_quelle, ''))
    when 'einzug' then 'einzug'
    when 'übergabe (einzug)' then 'einzug'
    when 'auszug' then 'auszug'
    when 'übergabe (auszug)' then 'auszug'
    when 'zählerwechsel (ausbau)' then 'ausbau'
    when 'zählerwechsel (einbau)' then 'einbau'
  end
$function$;

create table public.zaehler (
  id uuid primary key default gen_random_uuid(),
  einheit_id uuid references public.einheiten(id) on delete cascade,
  immobilie_id uuid references public.immobilien(id) on delete cascade,
  zaehler_typ text not null,
  nummer text,
  nummer_norm text generated always as (public.zaehlernummer_norm(nummer)) stored,
  status text not null default 'eingebaut',
  -- leer = nicht bekannt; es wird nie ein Tag geschätzt
  eingebaut_am date,
  ausgebaut_am date,
  erstellt_am timestamptz not null default now(),
  aktualisiert_am timestamptz not null default now(),
  erstellt_von uuid,
  constraint zaehler_ein_ort check (num_nonnulls(einheit_id, immobilie_id) = 1),
  constraint zaehler_typ_gueltig check (
    (einheit_id is not null and zaehler_typ in ('kaltwasser', 'warmwasser', 'strom', 'gas'))
    or (immobilie_id is not null and zaehler_typ in ('wasser', 'strom', 'gas', 'wasser_2', 'strom_2', 'gas_2'))
  ),
  constraint zaehler_status_gueltig check (status in ('eingebaut', 'ausgebaut')),
  constraint zaehler_ausbau_nur_ausgebaut check (ausgebaut_am is null or status = 'ausgebaut'),
  constraint zaehler_zeitraum check (eingebaut_am is null or ausgebaut_am is null or ausgebaut_am >= eingebaut_am),
  constraint zaehler_nummer_nicht_leer check (nummer is null or btrim(nummer) <> '')
);

comment on table public.zaehler is 'Physischer Zähler an einer Einheit oder am Hausanschluss. Die ID ist die Identität, die Nummer nur eine Eigenschaft.';
comment on column public.zaehler.nummer is 'Führende Zählernummer. Die Spalten an einheiten, immobilien und zaehlerstand_historie sind Spiegel.';
comment on column public.zaehler.eingebaut_am is 'Tag des Einbaus; leer = nicht bekannt';
comment on column public.zaehler.ausgebaut_am is 'Tag des Ausbaus; leer bei Status ausgebaut = nicht bekannt';

create unique index zaehler_eingebaut_je_einheit on public.zaehler (einheit_id, zaehler_typ) where status = 'eingebaut' and einheit_id is not null;
create unique index zaehler_eingebaut_je_objekt on public.zaehler (immobilie_id, zaehler_typ) where status = 'eingebaut' and immobilie_id is not null;
create unique index zaehler_nummer_je_einheit on public.zaehler (einheit_id, zaehler_typ, nummer_norm) where einheit_id is not null and nummer_norm is not null;
create unique index zaehler_nummer_je_objekt on public.zaehler (immobilie_id, zaehler_typ, nummer_norm) where immobilie_id is not null and nummer_norm is not null;

alter table public.zaehler enable row level security;
-- Lesen wie die Ablesungen; geschrieben wird nur über die Funktionen und Trigger dieser Migration
create policy "Angemeldete lesen Zaehler" on public.zaehler for select to authenticated using (true);
revoke all on public.zaehler from anon, authenticated;
grant select on public.zaehler to authenticated;
grant all on public.zaehler to service_role;

alter table public.zaehlerstand_historie add column zaehler_id uuid;

-- ---------------------------------------------------------------------------------------------------------------------
-- Bestand übernehmen: je Platz, Art und verschiedener Nummer ein Zähler
-- ---------------------------------------------------------------------------------------------------------------------
create temporary table zaehler_bestand on commit drop as
with ablesungen as (
  select z.id, z.einheit_id, case when z.einheit_id is null then z.immobilie_id end as immobilie_id, z.zaehler_typ,
         nullif(btrim(z.zaehler_nummer), '') as nummer, public.zaehlernummer_norm(z.zaehler_nummer) as norm,
         -- Nur ein abgelesener, nicht zukunftsdatierter Stand sagt etwas darüber, welcher Zähler eingebaut ist
         case when z.stand is not null and z.datum <= public.heute_berlin() then z.datum end as datum, z.erstellt_am
  from public.zaehlerstand_historie z
), stamm as (
  select e.id as einheit_id, null::uuid as immobilie_id, s.typ as zaehler_typ, nullif(btrim(s.nummer), '') as nummer, public.zaehlernummer_norm(s.nummer) as norm
  from public.einheiten e
  cross join lateral (values ('kaltwasser', e.kaltwasser_zaehler), ('warmwasser', e.warmwasser_zaehler), ('strom', e.strom_zaehler), ('gas', e.gas_zaehler)) s(typ, nummer)
  union all
  select null, i.id, s.typ, nullif(btrim(s.nummer), ''), public.zaehlernummer_norm(s.nummer)
  from public.immobilien i
  cross join lateral (values
    ('wasser', i.allgemein_wasser_zaehler), ('strom', i.allgemein_strom_zaehler), ('gas', i.allgemein_gas_zaehler),
    ('wasser_2', i.allgemein_wasser_zaehler_2), ('strom_2', i.allgemein_strom_zaehler_2), ('gas_2', i.allgemein_gas_zaehler_2)) s(typ, nummer)
), alle as (
  select einheit_id, immobilie_id, zaehler_typ, norm, nummer, true as aus_stamm, null::date as datum, null::timestamptz as erstellt_am from stamm where norm is not null
  union all
  select einheit_id, immobilie_id, zaehler_typ, norm, nummer, false, datum, erstellt_am from ablesungen
), zaehler as (
  select einheit_id, immobilie_id, zaehler_typ, norm,
         -- Schreibweise der Stammdaten, sonst die der jüngsten Ablesung
         (array_agg(nummer order by aus_stamm desc, datum desc nulls last, erstellt_am desc nulls last))[1] as nummer,
         bool_or(aus_stamm) as ist_stamm,
         min(datum) as erste, max(datum) as letzte,
         (array_agg(erstellt_am order by datum desc nulls last, erstellt_am desc nulls last))[1] as letzte_erfasst
  from alle group by einheit_id, immobilie_id, zaehler_typ, norm
)
select gen_random_uuid() as id, z.*,
       -- Eingebaut ist der Zähler mit der jüngsten Ablesung (so zeigt die App schon heute den Stand). Steht in den Stammdaten
       -- eine Nummer, die noch nie abgelesen wurde, ist sie nach allen Ablesungen eingetragen worden: der neue Zähler
       row_number() over (partition by einheit_id, immobilie_id, zaehler_typ
                          order by (ist_stamm and letzte is null) desc, letzte desc nulls last, letzte_erfasst desc nulls last, ist_stamm desc, nummer) as rang,
       count(*) over (partition by einheit_id, immobilie_id, zaehler_typ) as anzahl
from zaehler z
-- Ablesungen ohne Nummer gehören zum einzigen Zähler des Platzes; nur ohne einen solchen entsteht einer ohne Nummer
where z.norm is not null
   or not exists (select 1 from zaehler y where y.norm is not null and y.zaehler_typ = z.zaehler_typ
                  and y.einheit_id is not distinct from z.einheit_id and y.immobilie_id is not distinct from z.immobilie_id);

insert into public.zaehler (id, einheit_id, immobilie_id, zaehler_typ, nummer, status, eingebaut_am, ausgebaut_am)
select b.id, b.einheit_id, b.immobilie_id, b.zaehler_typ, b.nummer,
       case when b.rang = 1 then 'eingebaut' else 'ausgebaut' end,
       -- Ein Wechseltag gilt nur als belegt, wenn der letzte Stand des alten und der erste des neuen Zählers
       -- höchstens einen Tag auseinanderliegen. Sonst bleibt er leer.
       case when v.letzte is not null and b.erste - v.letzte between 0 and 1 then b.erste end,
       case when b.rang > 1 and n.erste is not null and n.erste - b.letzte between 0 and 1 then n.erste end
from zaehler_bestand b
left join zaehler_bestand v on v.rang = b.rang + 1 and v.zaehler_typ = b.zaehler_typ and v.einheit_id is not distinct from b.einheit_id and v.immobilie_id is not distinct from b.immobilie_id
left join zaehler_bestand n on n.rang = b.rang - 1 and n.zaehler_typ = b.zaehler_typ and n.einheit_id is not distinct from b.einheit_id and n.immobilie_id is not distinct from b.immobilie_id;

update public.zaehlerstand_historie h
set zaehler_id = b.id
from zaehler_bestand b
where b.zaehler_typ = h.zaehler_typ
  and b.einheit_id is not distinct from h.einheit_id
  and b.immobilie_id is not distinct from case when h.einheit_id is null then h.immobilie_id end
  and (b.norm = public.zaehlernummer_norm(h.zaehler_nummer)
       or (public.zaehlernummer_norm(h.zaehler_nummer) is null and (b.norm is null or b.anzahl = 1)));

-- Eine Ablesung ohne Nummer an einem Platz mit mehreren Zählern lässt sich nicht zuordnen: abbrechen statt raten
do $$
declare v_offen integer;
begin
  select count(*) into v_offen from public.zaehlerstand_historie where zaehler_id is null;
  if v_offen > 0 then
    raise exception '% Ablesungen lassen sich keinem Zähler zuordnen (ohne Nummer an einem Platz mit mehreren Zählern)', v_offen;
  end if;
end $$;

alter table public.zaehlerstand_historie alter column zaehler_id set not null;
alter table public.zaehlerstand_historie
  -- Erst am Ende der Transaktion prüfen: Beim Löschen einer Einheit fallen Zähler und Ablesungen gemeinsam weg
  add constraint zaehlerstand_historie_zaehler_id_fkey foreign key (zaehler_id) references public.zaehler(id) deferrable initially deferred,
  add constraint zaehlerstand_historie_stand_nicht_negativ check (stand is null or stand >= 0);
create index idx_zaehlerstand_historie_zaehler on public.zaehlerstand_historie (zaehler_id, datum);
create index idx_zaehlerstand_historie_einheit on public.zaehlerstand_historie (einheit_id, zaehler_typ) where einheit_id is not null;
-- Doppelt abgeschickt ist nicht doppelt abgelesen: dieselbe Ablesung (Zähler, Tag, Stand, Anlass, Vertrag) nur einmal
create unique index zaehlerstand_historie_ohne_dubletten on public.zaehlerstand_historie
  (zaehler_id, datum, stand, coalesce(quelle, ''), coalesce(mietvertrag_id, '00000000-0000-0000-0000-000000000000'::uuid))
  -- Ein- und Auszugsstände gelöschter Verträge ausgenommen: Sonst scheiterte das Löschen des zweiten Vertrags mit demselben Stand
  where mietvertrag_id is not null or public.zaehlerablesung_anlass(quelle) is null or public.zaehlerablesung_anlass(quelle) in ('ausbau', 'einbau');

comment on column public.zaehlerstand_historie.zaehler_id is 'Der abgelesene Zähler';
comment on column public.zaehlerstand_historie.zaehler_nummer is 'Spiegel von zaehler.nummer, nie selbst pflegen';

-- ---------------------------------------------------------------------------------------------------------------------
-- Protokoll
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.zaehler_protokollieren(p_aktion text, p_zaehler uuid, p_details jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values ((select auth.uid()), (select auth.jwt()) ->> 'email', p_aktion, 'zaehler', p_zaehler::text,
          p_details || jsonb_build_object('kanal', case when public.ki_zugriff() then 'claude' else 'app' end));
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Spiegel: Nummer, Stand und Datum des eingebauten Zählers an Einheit bzw. Objekt
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.zaehlerstand_aktuell_nachziehen(p_einheit uuid, p_immobilie uuid, p_typ text)
returns void
language plpgsql
set search_path to 'public'
as $function$
declare
  v_zaehler uuid;
  v_nummer text;
  v_stand numeric;
  v_datum date;
  v_heute date := heute_berlin();
  v_tabelle text;
  v_ort uuid := coalesce(p_einheit, p_immobilie);
  v_basis text;
  v_zusatz text := '';
begin
  if p_einheit is not null then
    if p_typ not in ('kaltwasser', 'warmwasser', 'strom', 'gas') then return; end if;
    v_tabelle := 'einheiten';
    v_basis := p_typ;
  elsif p_immobilie is not null then
    if p_typ not in ('wasser', 'strom', 'gas', 'wasser_2', 'strom_2', 'gas_2') then return; end if;
    v_tabelle := 'immobilien';
    v_basis := 'allgemein_' || split_part(p_typ, '_', 1);
    v_zusatz := case when p_typ like '%\_2' then '_2' else '' end;
  else
    return;
  end if;

  select z.id, z.nummer into v_zaehler, v_nummer
  from zaehler z
  where z.zaehler_typ = p_typ and z.status = 'eingebaut'
    and ((p_einheit is not null and z.einheit_id = p_einheit) or (p_einheit is null and z.immobilie_id = p_immobilie));

  -- Der aktuelle Stand ist die jüngste Ablesung des eingebauten Zählers. Bis zum 23.12.2026 zählte die jüngste Ablesung
  -- des Platzes, gleich welchen Zählers; Stand und Nummer konnten so zu zwei Zählern gehören.
  if v_zaehler is not null then
    select h.stand, h.datum into v_stand, v_datum
    from zaehlerstand_historie h
    where h.zaehler_id = v_zaehler and h.stand is not null
    order by (h.datum <= v_heute) desc,
             case when h.datum <= v_heute then h.datum end desc nulls last,
             h.datum asc, h.erstellt_am desc nulls last, h.id desc
    limit 1;
  end if;

  execute format(
    'update %4$I set %1$I = $1, %2$I = $2, %3$I = $3 where id = $4 and (%1$I is distinct from $1 or %2$I is distinct from $2 or %3$I is distinct from $3)',
    case when v_tabelle = 'einheiten' then v_basis || '_stand_aktuell' else v_basis || '_stand' || v_zusatz end,
    case when v_tabelle = 'einheiten' then v_basis || '_stand_datum' else v_basis || '_datum' || v_zusatz end,
    v_basis || '_zaehler' || v_zusatz,
    v_tabelle
  ) using v_stand, v_datum, v_nummer, v_ort;
end;
$function$;

create or replace function public.zaehler_spiegeln()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' and new.nummer is distinct from old.nummer then
    update public.zaehlerstand_historie set zaehler_nummer = new.nummer
    where zaehler_id = new.id and zaehler_nummer is distinct from new.nummer;
  end if;
  if tg_op = 'DELETE' then
    perform public.zaehlerstand_aktuell_nachziehen(old.einheit_id, old.immobilie_id, old.zaehler_typ);
  else
    perform public.zaehlerstand_aktuell_nachziehen(new.einheit_id, new.immobilie_id, new.zaehler_typ);
  end if;
  return null;
end;
$function$;

create trigger zaehler_spiegeln
after insert or delete or update of nummer, status on public.zaehler
for each row execute function public.zaehler_spiegeln();

create or replace function public.zaehler_vorbereiten()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  new.nummer := nullif(btrim(new.nummer), '');
  if tg_op = 'UPDATE' then
    new.aktualisiert_am := now();
    -- Ein Zähler wechselt seinen Platz nicht; dort beginnt eine neue Reihe
    if new.einheit_id is distinct from old.einheit_id or new.immobilie_id is distinct from old.immobilie_id or new.zaehler_typ <> old.zaehler_typ then
      raise exception 'Ein Zähler lässt sich nicht an einen anderen Platz verschieben.';
    end if;
  else
    new.erstellt_von := coalesce(new.erstellt_von, (select auth.uid()));
  end if;
  return new;
end;
$function$;

create trigger zaehler_vorbereiten before insert or update on public.zaehler
for each row execute function public.zaehler_vorbereiten();

-- ---------------------------------------------------------------------------------------------------------------------
-- Ablesungen: jede bekommt ihren Zähler
-- ---------------------------------------------------------------------------------------------------------------------

/** Der an diesem Tag eingebaute Zähler; null, wenn keiner oder mehr als einer in Frage kommt (z. B. am Wechseltag) */
create or replace function public.zaehler_am_tag(p_einheit uuid, p_immobilie uuid, p_typ text, p_datum date)
returns uuid
language sql
stable
security definer
set search_path to ''
as $function$
  with platz as (
    select z.id, z.status, z.eingebaut_am, z.ausgebaut_am,
           (select min(h.datum) from public.zaehlerstand_historie h where h.zaehler_id = z.id) as erste,
           (select max(h.datum) from public.zaehlerstand_historie h where h.zaehler_id = z.id) as letzte,
           count(*) over () as anzahl
    from public.zaehler z
    where z.zaehler_typ = p_typ
      and ((p_einheit is not null and z.einheit_id = p_einheit) or (p_einheit is null and z.immobilie_id = p_immobilie))
  ), passend as (
    select id from platz
    where anzahl = 1
       or (p_datum >= coalesce(eingebaut_am, case when exists (select 1 from platz y where y.id <> platz.id and coalesce(y.letzte, '-infinity') < coalesce(platz.erste, 'infinity')) then
             -- ohne eigene Ablesung frühestens ab dem Ausbau des Vorgängers
             coalesce(erste, (select max(coalesce(y.ausgebaut_am, y.letzte)) from platz y where y.id <> platz.id
               and coalesce(y.ausgebaut_am, y.letzte) < coalesce(platz.ausgebaut_am, 'infinity'))) end, '-infinity'::date)
           and p_datum <= case when status = 'eingebaut' then 'infinity'::date else coalesce(ausgebaut_am, letzte, '-infinity'::date) end)
  )
  select case when count(*) = 1 then (array_agg(id))[1] end from passend
$function$;

create or replace function public.zaehlerablesung_zuordnen()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_einheit uuid := new.einheit_id;
  v_immobilie uuid := case when new.einheit_id is null then new.immobilie_id end;
  v_norm text := public.zaehlernummer_norm(new.zaehler_nummer);
  v_zaehler public.zaehler%rowtype;
  v_nur_schreibweise boolean := false;
  v_text text;
begin
  if v_einheit is null and v_immobilie is null then
    raise exception 'Eine Ablesung braucht eine Einheit oder ein Objekt.';
  end if;

  if tg_op = 'INSERT' then
    -- Ein- und Auszugsstände schreiben den Mietvertrag fort. Der Hausmeister darf Verträge weder lesen noch ändern, also
    -- auch nicht auf diesem Umweg (Review 23.12.2026). Ohne Anmeldung laufen nur Migrationen und Skripte.
    if (new.mietvertrag_id is not null or new.protokoll_pfad is not null or public.zaehlerablesung_anlass(new.quelle) in ('einzug', 'auszug'))
       and (select auth.uid()) is not null and not public.is_admin((select auth.uid())) then
      raise exception 'Ein- und Auszugsstände erfasst nur die Verwaltung.' using errcode = '42501';
    end if;
    -- Nacheinander mit allen Vorgängen am selben Platz; auch zwei erste Ablesungen legten sonst zwei Zähler an
    perform pg_advisory_xact_lock(hashtextextended('zaehler:' || coalesce(v_einheit, v_immobilie)::text || ':' || new.zaehler_typ, 0));
  end if;

  if tg_op = 'UPDATE' and (new.datum is distinct from old.datum or new.zaehler_id is distinct from old.zaehler_id) then
    -- Auch der Ablesetag eines Ein- oder Auszugsstands gehört zum Vertrag, selbst wenn der Hausmeister abgelesen hat
    if new.datum is distinct from old.datum and old.mietvertrag_id is not null
       and (select auth.uid()) is not null and not public.is_admin((select auth.uid())) then
      raise exception 'Ein- und Auszugsstände ändert nur die Verwaltung.' using errcode = '42501';
    end if;
    -- Ein gleichzeitiger Zählerwechsel muss erst fertig sein, sonst bliebe die Ablesung am ausgebauten Zähler
    perform pg_advisory_xact_lock(hashtextextended('zaehler:' || coalesce(v_einheit, v_immobilie)::text || ':' || new.zaehler_typ, 0));
  end if;

  if tg_op = 'UPDATE' and new.zaehler_id is not distinct from old.zaehler_id
     and (new.einheit_id is distinct from old.einheit_id or new.zaehler_typ is distinct from old.zaehler_typ
          or (new.einheit_id is null and new.immobilie_id is distinct from old.immobilie_id)) then
    -- Platz oder Art geändert: Die alte Zuordnung gilt nicht mehr
    new.zaehler_id := null;
  elsif tg_op = 'UPDATE' and new.zaehler_id is not distinct from old.zaehler_id and new.zaehler_nummer is distinct from old.zaehler_nummer and v_norm is not null then
    if v_norm = public.zaehlernummer_norm(old.zaehler_nummer) then
      -- Nur anders geschrieben: gilt für den Zähler, der AFTER-Trigger trägt es weiter
      v_nur_schreibweise := true;
    elsif exists (select 1 from public.zaehler z where z.id = new.zaehler_id and z.nummer is null)
      and not exists (select 1 from public.zaehler z where z.zaehler_typ = new.zaehler_typ and z.nummer_norm = v_norm
                      and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie) then
      -- Der Zähler hatte noch keine Nummer: Der AFTER-Trigger trägt sie ein (hier träfe das diese Zeile ein zweites Mal)
      v_nur_schreibweise := true;
    elsif v_norm is distinct from (select z.nummer_norm from public.zaehler z where z.id = new.zaehler_id) then
      new.zaehler_id := null;
    end if;
  end if;

  if new.zaehler_id is not null then
    select * into v_zaehler from public.zaehler where id = new.zaehler_id;
    if not found then
      raise exception 'Den Zähler gibt es nicht (mehr).';
    end if;
    if v_zaehler.zaehler_typ <> new.zaehler_typ or v_zaehler.einheit_id is distinct from v_einheit or v_zaehler.immobilie_id is distinct from v_immobilie then
      raise exception 'Der Zähler gehört nicht zu diesem Platz.';
    end if;
  else
    perform pg_advisory_xact_lock(hashtextextended('zaehler:' || coalesce(v_einheit, v_immobilie)::text || ':' || new.zaehler_typ, 0));
    if v_norm is not null then
      select * into v_zaehler from public.zaehler z
      where z.zaehler_typ = new.zaehler_typ and z.nummer_norm = v_norm
        and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie;
    end if;
    if v_zaehler.id is null and not exists (
      select 1 from public.zaehler z where z.zaehler_typ = new.zaehler_typ
        and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie) then
      -- Erste Ablesung am Platz: Mit ihr entsteht der Zähler
      insert into public.zaehler (einheit_id, immobilie_id, zaehler_typ, nummer)
      values (v_einheit, v_immobilie, new.zaehler_typ, new.zaehler_nummer) returning * into v_zaehler;
    end if;
    if v_zaehler.id is null and v_norm is not null then
      -- Der eingebaute Zähler hatte noch keine Nummer: Jetzt ist sie bekannt
      update public.zaehler z set nummer = new.zaehler_nummer
      where z.zaehler_typ = new.zaehler_typ and z.status = 'eingebaut' and z.nummer is null
        and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie
      returning * into v_zaehler;
      if v_zaehler.id is null then
        raise exception 'Die Zählernummer „%“ gibt es an diesem Platz noch nicht. Bitte die Seite neu laden und angeben, ob die Nummer berichtigt oder der Zähler gewechselt wurde.', btrim(new.zaehler_nummer)
          using errcode = 'P0001', hint = 'ZAEHLER_UNBEKANNT';
      end if;
      perform public.zaehler_protokollieren('zaehlernummer_korrigiert', v_zaehler.id, jsonb_build_object('vorher', null, 'nachher', v_zaehler.nummer));
    end if;
    if v_zaehler.id is null then
      select z.* into v_zaehler from public.zaehler z where z.id = public.zaehler_am_tag(v_einheit, v_immobilie, new.zaehler_typ, new.datum);
      if v_zaehler.id is null then
        raise exception 'Für den % ist nicht eindeutig, welcher Zähler eingebaut war. Bitte den Zähler auswählen.', to_char(new.datum, 'DD.MM.YYYY')
          using errcode = 'P0001', hint = 'ZAEHLER_UNKLAR';
      end if;
    end if;
    new.zaehler_id := v_zaehler.id;
  end if;

  if v_nur_schreibweise then
    new.zaehler_nummer := btrim(new.zaehler_nummer);
  else
    new.zaehler_nummer := v_zaehler.nummer;
  end if;

  if tg_op = 'INSERT' or new.datum is distinct from old.datum or new.zaehler_id is distinct from old.zaehler_id then
    v_text := coalesce('Zähler ' || v_zaehler.nummer, 'Der Zähler');
    if v_zaehler.ausgebaut_am is not null and new.datum > v_zaehler.ausgebaut_am then
      raise exception '% wurde am % ausgebaut. Eine Ablesung vom % gehört zu einem späteren Zähler.',
        v_text, to_char(v_zaehler.ausgebaut_am, 'DD.MM.YYYY'), to_char(new.datum, 'DD.MM.YYYY') using errcode = 'P0001', hint = 'ZAEHLER_ZEITRAUM';
    end if;
    if v_zaehler.eingebaut_am is not null and new.datum < v_zaehler.eingebaut_am then
      raise exception '% wurde erst am % eingebaut. Eine Ablesung vom % gehört zum vorherigen Zähler.',
        v_text, to_char(v_zaehler.eingebaut_am, 'DD.MM.YYYY'), to_char(new.datum, 'DD.MM.YYYY') using errcode = 'P0001', hint = 'ZAEHLER_ZEITRAUM';
    end if;
  end if;

  if new.mietvertrag_id is not null and new.einheit_id is null then
    raise exception 'Ein Zählerstand am Hausanschluss gehört zu keinem Mietvertrag.';
  end if;
  if new.mietvertrag_id is not null
     and (tg_op = 'INSERT' or new.mietvertrag_id is distinct from old.mietvertrag_id or new.einheit_id is distinct from old.einheit_id)
     and exists (select 1 from public.mietvertrag m where m.id = new.mietvertrag_id and m.einheit_id is distinct from new.einheit_id) then
    raise exception 'Der Mietvertrag gehört nicht zu dieser Einheit.';
  end if;
  return new;
end;
$function$;

-- Vor „nur freigegebene Spalten“ (Triggerreihenfolge nach Namen), damit dort die fertige Zeile geprüft wird
create trigger zaehlerablesung_zuordnen before insert or update of zaehler_id, zaehler_nummer, zaehler_typ, einheit_id, immobilie_id, datum, mietvertrag_id
on public.zaehlerstand_historie for each row execute function public.zaehlerablesung_zuordnen();

/** Ein- bzw. Auszugsstand am Vertrag folgt seiner Ablesung. Ohne Ablesung bleibt der Wert, wie er ist (Altbestand). */
create or replace function public.vertragszaehlerstand_nachziehen(p_vertrag uuid, p_typ text, p_anlass text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_stand numeric;
  v_zaehler uuid;
  v_vorher numeric;
begin
  if p_vertrag is null or p_anlass not in ('einzug', 'auszug') or p_typ not in ('kaltwasser', 'warmwasser', 'strom', 'gas') then
    return;
  end if;
  -- Gibt es mehrere, zählt die mit Protokoll, dann die zuletzt erfasste
  select h.stand, h.zaehler_id into v_stand, v_zaehler
  from public.zaehlerstand_historie h
  where h.mietvertrag_id = p_vertrag and h.zaehler_typ = p_typ and h.stand is not null and public.zaehlerablesung_anlass(h.quelle) = p_anlass
  order by (h.protokoll_pfad is not null) desc, h.erstellt_am desc nulls last, h.id desc
  limit 1;
  if not found then return; end if;
  execute format('select %I from public.mietvertrag where id = $1 for update', p_typ || '_' || p_anlass) into v_vorher using p_vertrag;
  if v_vorher is not distinct from v_stand then return; end if;
  execute format('update public.mietvertrag set %I = $1 where id = $2', p_typ || '_' || p_anlass) using v_stand, p_vertrag;
  if v_vorher is not null then
    perform public.zaehler_protokollieren('vertragszaehlerstand_ersetzt', v_zaehler,
      jsonb_build_object('mietvertrag_id', p_vertrag, 'feld', p_typ || '_' || p_anlass, 'vorher', v_vorher, 'nachher', v_stand));
  end if;
end;
$function$;

create or replace function public.zaehlerstand_historie_nachziehen()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_nummer text;
  -- Eine andere Nummer oder ein anderer Tag ändert keinen Vertragswert. Weicht der Vertrag von seiner Ablesung ab
  -- (Altbestand), entscheidet das ein Mensch und nicht nebenbei das Berichtigen der Nummer (Review 23.12.2026)
  v_vertrag boolean := tg_op <> 'UPDATE' or (new.stand, new.mietvertrag_id, new.quelle, new.zaehler_typ) is distinct from (old.stand, old.mietvertrag_id, old.quelle, old.zaehler_typ);
begin
  -- Nur anders geschriebene Nummer (alter Weg über die Historie): gilt für den Zähler und damit überall
  if tg_op = 'UPDATE' and new.zaehler_nummer is distinct from old.zaehler_nummer and new.zaehler_nummer is not null then
    select z.nummer into v_nummer from zaehler z where z.id = new.zaehler_id;
    if v_nummer is distinct from new.zaehler_nummer and (v_nummer is null or zaehlernummer_norm(v_nummer) = zaehlernummer_norm(new.zaehler_nummer)) then
      update zaehler set nummer = new.zaehler_nummer where id = new.zaehler_id;
      perform zaehler_protokollieren('zaehlernummer_korrigiert', new.zaehler_id, jsonb_build_object('vorher', v_nummer, 'nachher', new.zaehler_nummer));
    end if;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    perform zaehlerstand_aktuell_nachziehen(old.einheit_id, old.immobilie_id, old.zaehler_typ);
    if v_vertrag then perform vertragszaehlerstand_nachziehen(old.mietvertrag_id, old.zaehler_typ, zaehlerablesung_anlass(old.quelle)); end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform zaehlerstand_aktuell_nachziehen(new.einheit_id, new.immobilie_id, new.zaehler_typ);
    if v_vertrag then perform vertragszaehlerstand_nachziehen(new.mietvertrag_id, new.zaehler_typ, zaehlerablesung_anlass(new.quelle)); end if;
  end if;

  -- Geänderte und gelöschte Ablesungen bleiben nachvollziehbar; bis zum 23.12.2026 war der alte Wert weg
  if tg_op = 'DELETE' then
    perform zaehler_protokollieren('zaehlerablesung_geloescht', old.zaehler_id, jsonb_build_object('ablesung', to_jsonb(old)));
  elsif tg_op = 'UPDATE' and (new.stand is distinct from old.stand or new.datum is distinct from old.datum or new.zaehler_id is distinct from old.zaehler_id
        or new.mietvertrag_id is distinct from old.mietvertrag_id or new.quelle is distinct from old.quelle) then
    perform zaehler_protokollieren('zaehlerablesung_geaendert', new.zaehler_id, jsonb_build_object(
      'ablesung_id', new.id,
      'vorher', jsonb_build_object('stand', old.stand, 'datum', old.datum, 'zaehler_id', old.zaehler_id, 'mietvertrag_id', old.mietvertrag_id, 'quelle', old.quelle),
      'nachher', jsonb_build_object('stand', new.stand, 'datum', new.datum, 'zaehler_id', new.zaehler_id, 'mietvertrag_id', new.mietvertrag_id, 'quelle', new.quelle)));
  end if;
  return null;
end;
$function$;

drop trigger zaehlerstand_historie_nachziehen on public.zaehlerstand_historie;
create trigger zaehlerstand_historie_nachziehen
after insert or delete or update of stand, datum, zaehler_typ, einheit_id, immobilie_id, zaehler_id, zaehler_nummer, mietvertrag_id, quelle
on public.zaehlerstand_historie for each row execute function public.zaehlerstand_historie_nachziehen();

-- ---------------------------------------------------------------------------------------------------------------------
-- Nummer direkt an Einheit oder Objekt geschrieben (alte Masken, Anlegen einer Einheit)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.zaehlernummer_direkt_uebernehmen()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_typ text;
  v_spalte text;
  v_neu text;
  v_alt text;
  v_einheit uuid := case when tg_table_name = 'einheiten' then new.id end;
  v_immobilie uuid := case when tg_table_name = 'immobilien' then new.id end;
  v_zaehler public.zaehler%rowtype;
begin
  foreach v_typ in array case when tg_table_name = 'einheiten'
    then array['kaltwasser', 'warmwasser', 'strom', 'gas']
    else array['wasser', 'strom', 'gas', 'wasser_2', 'strom_2', 'gas_2'] end
  loop
    v_spalte := case when tg_table_name = 'einheiten' then v_typ || '_zaehler'
      else 'allgemein_' || split_part(v_typ, '_', 1) || '_zaehler' || case when v_typ like '%\_2' then '_2' else '' end end;
    v_neu := nullif(btrim(to_jsonb(new) ->> v_spalte), '');
    v_alt := case when tg_op = 'UPDATE' then to_jsonb(old) ->> v_spalte end;
    continue when tg_op = 'UPDATE' and (to_jsonb(new) ->> v_spalte) is not distinct from v_alt;

    v_zaehler := null;
    select * into v_zaehler from public.zaehler z
    where z.zaehler_typ = v_typ and z.status = 'eingebaut' and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie;

    -- Der Spiegel selbst (oder nichts zu tun)
    continue when v_neu is not distinct from v_zaehler.nummer and (to_jsonb(new) ->> v_spalte) is not distinct from v_zaehler.nummer;

    if v_zaehler.id is null then
      if v_neu is not null then
        insert into public.zaehler (einheit_id, immobilie_id, zaehler_typ, nummer) values (v_einheit, v_immobilie, v_typ, v_neu);
      else
        perform public.zaehlerstand_aktuell_nachziehen(v_einheit, v_immobilie, v_typ);
      end if;
    elsif v_neu is not null and (v_zaehler.nummer is null or public.zaehlernummer_norm(v_neu) = v_zaehler.nummer_norm
          or (not exists (select 1 from public.zaehlerstand_historie h where h.zaehler_id = v_zaehler.id)
              and not exists (select 1 from public.zaehler z where z.zaehler_typ = v_typ and z.nummer_norm = public.zaehlernummer_norm(v_neu)
                              and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie))) then
      -- Schreibweise, bisher unbekannt oder noch ohne jede Ablesung: eindeutig eine Berichtigung
      update public.zaehler set nummer = v_neu where id = v_zaehler.id;
      perform public.zaehler_protokollieren('zaehlernummer_korrigiert', v_zaehler.id, jsonb_build_object('vorher', v_zaehler.nummer, 'nachher', v_neu));
    elsif v_neu is not null and exists (
      select 1 from public.zaehler z where z.zaehler_typ = v_typ and z.nummer_norm = public.zaehlernummer_norm(v_neu)
        and z.einheit_id is not distinct from v_einheit and z.immobilie_id is not distinct from v_immobilie) then
      -- Nummer eines früheren Zählers: So trugen die alten Masken einen alten Stand nach. Eingebaut bleibt der jetzige.
      perform public.zaehlerstand_aktuell_nachziehen(v_einheit, v_immobilie, v_typ);
    elsif v_neu is null then
      raise exception 'Eine Zählernummer lässt sich nicht leeren, solange Ablesungen dazu vorliegen.' using errcode = 'P0001';
    else
      raise exception 'Die Zählernummer „%“ ist an diesem Platz neu. Bitte die Seite neu laden und angeben, ob die Nummer berichtigt oder der Zähler gewechselt wurde.', v_neu
        using errcode = 'P0001', hint = 'ZAEHLER_UNBEKANNT';
    end if;
  end loop;
  return null;
end;
$function$;

create trigger zaehlernummer_direkt_uebernehmen
after insert or update of kaltwasser_zaehler, warmwasser_zaehler, strom_zaehler, gas_zaehler on public.einheiten
for each row execute function public.zaehlernummer_direkt_uebernehmen();
create trigger zaehlernummer_direkt_uebernehmen
after insert or update of allgemein_wasser_zaehler, allgemein_strom_zaehler, allgemein_gas_zaehler,
  allgemein_wasser_zaehler_2, allgemein_strom_zaehler_2, allgemein_gas_zaehler_2 on public.immobilien
for each row execute function public.zaehlernummer_direkt_uebernehmen();

-- Hausmeister: An Ablesungen nur das Datum — und die Nummer, wenn sie nur dem Zähler folgt (Berichtigung über die Funktion)
create or replace function public.nur_freigegebene_spalten_aendern()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_erlaubt text[];
  v_gesperrt text;
begin
  if (select auth.uid()) is null or public.is_admin((select auth.uid())) then
    return new;
  end if;

  v_erlaubt := case tg_table_name
    when 'einheiten' then array[
      'kaltwasser_zaehler', 'kaltwasser_stand_aktuell', 'kaltwasser_stand_datum',
      'warmwasser_zaehler', 'warmwasser_stand_aktuell', 'warmwasser_stand_datum',
      'strom_zaehler', 'strom_stand_aktuell', 'strom_stand_datum',
      'gas_zaehler', 'gas_stand_aktuell', 'gas_stand_datum',
      'aktualisiert_am']
    when 'immobilien' then array[
      'allgemein_wasser_zaehler', 'allgemein_wasser_stand', 'allgemein_wasser_datum',
      'allgemein_strom_zaehler', 'allgemein_strom_stand', 'allgemein_strom_datum',
      'allgemein_gas_zaehler', 'allgemein_gas_stand', 'allgemein_gas_datum',
      'allgemein_wasser_zaehler_2', 'allgemein_wasser_stand_2', 'allgemein_wasser_datum_2',
      'allgemein_strom_zaehler_2', 'allgemein_strom_stand_2', 'allgemein_strom_datum_2',
      'allgemein_gas_zaehler_2', 'allgemein_gas_stand_2', 'allgemein_gas_datum_2',
      'aktualisiert_am']
    -- Die Hausmeister-Ansicht korrigiert nur das Datum einer Ablesung (lib/zaehlerAblesung.ts, datum_korrigieren)
    when 'zaehlerstand_historie' then array['datum']
    else array[]::text[]
  end;
  if tg_table_name = 'zaehlerstand_historie'
     and (to_jsonb(new) ->> 'zaehler_id') is not distinct from (to_jsonb(old) ->> 'zaehler_id')
     and (to_jsonb(new) ->> 'zaehler_nummer') is not distinct from (select z.nummer from public.zaehler z where z.id = (to_jsonb(new) ->> 'zaehler_id')::uuid) then
    v_erlaubt := v_erlaubt || array['zaehler_nummer'];
  end if;

  select string_agg(n.key, ', ' order by n.key)
    into v_gesperrt
  from jsonb_each(to_jsonb(new)) n
  where n.key <> all (v_erlaubt)
    and n.value is distinct from (to_jsonb(old) -> n.key);

  if v_gesperrt is not null then
    raise exception '%', case tg_table_name
      when 'einheiten' then 'Ohne Admin-Rolle lassen sich an einer Einheit nur Zählernummern und Zählerstände ändern (gesperrt: ' || v_gesperrt || ').'
      when 'immobilien' then 'Ohne Admin-Rolle lassen sich an einem Objekt nur die Hausanschlusszähler ändern (gesperrt: ' || v_gesperrt || ').'
      when 'zaehlerstand_historie' then 'Ohne Admin-Rolle lässt sich an einer Ablesung nur das Datum korrigieren (gesperrt: ' || v_gesperrt || ').'
      else 'Ohne Admin-Rolle lässt sich hier nichts ändern (gesperrt: ' || v_gesperrt || ').'
    end;
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Vorgänge
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.zaehler_recht_pruefen(p_nur_admin boolean default false)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if public.is_admin((select auth.uid())) then return; end if;
  if not p_nur_admin and public.is_hausmeister((select auth.uid())) then return; end if;
  raise exception '%', case when p_nur_admin then 'Das dürfen nur Admins.' else 'Zähler dürfen nur Verwaltung und Hausmeister ändern.' end
    using errcode = '42501';
end;
$function$;

create or replace function public.zaehler_sperren(p_zaehler_id uuid)
returns public.zaehler
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_zaehler public.zaehler%rowtype;
begin
  select * into v_zaehler from public.zaehler where id = p_zaehler_id;
  if not found then raise exception 'Den Zähler gibt es nicht (mehr).'; end if;
  -- Alle Vorgänge am selben Platz nacheinander, auch zwei gleiche Klicks
  perform pg_advisory_xact_lock(hashtextextended('zaehler:' || coalesce(v_zaehler.einheit_id, v_zaehler.immobilie_id)::text || ':' || v_zaehler.zaehler_typ, 0));
  select * into v_zaehler from public.zaehler where id = p_zaehler_id for update;
  if not found then raise exception 'Den Zähler gibt es nicht (mehr).'; end if;
  return v_zaehler;
end;
$function$;

/**
 * Alle Ablesungen eines Zählers im Zeitraum einem anderen zuordnen. Steht dort dieselbe Ablesung schon (Tag, Stand, Anlass,
 * Vertrag), bleibt eine übrig, und zwar die mit Protokoll oder Foto; die gestrichene steht im Protokoll.
 */
create or replace function public.zaehler_ablesungen_umhaengen(p_von uuid, p_nach uuid, p_nach_tag date default '-infinity', p_vor_tag date default 'infinity')
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v record;
begin
  for v in
    select a.id as quelle, b.id as ziel, (a.protokoll_pfad is not null or a.foto_pfad is not null) as quelle_belegt, (b.protokoll_pfad is not null or b.foto_pfad is not null) as ziel_belegt
    from public.zaehlerstand_historie a join public.zaehlerstand_historie b
      on b.zaehler_id = p_nach and b.datum = a.datum and b.stand = a.stand and coalesce(b.quelle, '') = coalesce(a.quelle, '') and b.mietvertrag_id is not distinct from a.mietvertrag_id
    where a.zaehler_id = p_von and a.datum > p_nach_tag and a.datum < p_vor_tag
  loop
    if v.quelle_belegt and v.ziel_belegt then
      raise exception 'Beide Zähler haben dieselbe Ablesung mit eigenem Beleg. Bitte eine davon zuerst in der Historie löschen.';
    end if;
    delete from public.zaehlerstand_historie where id = case when v.quelle_belegt then v.ziel else v.quelle end;
  end loop;
  update public.zaehlerstand_historie set zaehler_id = p_nach where zaehler_id = p_von and datum > p_nach_tag and datum < p_vor_tag;
end;
$function$;

/** Aus- oder Einbaustand am Wechseltag eintragen; ein zweiter Aufruf ergänzt einen fehlenden, ersetzt aber keinen */
create or replace function public.zaehler_wechselstand(p_zaehler uuid, p_datum date, p_stand numeric, p_anlass text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_z public.zaehler%rowtype;
  v_da numeric;
begin
  if p_stand is null or exists (select 1 from public.zaehlerstand_historie h where h.zaehler_id = p_zaehler and h.datum = p_datum and h.stand = p_stand) then return; end if;
  select h.stand into v_da from public.zaehlerstand_historie h where h.zaehler_id = p_zaehler and h.datum = p_datum and public.zaehlerablesung_anlass(h.quelle) = p_anlass limit 1;
  if found then
    raise exception 'Der Wechsel ist schon mit dem Stand % erfasst. Bitte in der Historie berichtigen.', replace(v_da::text, '.', ',');
  end if;
  select * into v_z from public.zaehler where id = p_zaehler;
  insert into public.zaehlerstand_historie (einheit_id, immobilie_id, zaehler_typ, zaehler_id, stand, datum, quelle)
  values (v_z.einheit_id, v_z.immobilie_id, v_z.zaehler_typ, v_z.id, p_stand, p_datum, case p_anlass when 'ausbau' then 'Zählerwechsel (Ausbau)' else 'Zählerwechsel (Einbau)' end);
end;
$function$;

/**
 * Nummer eines Zählers berichtigen. Gilt überall: Übersicht, Einheit, jede Ablesung. Der Zähler bleibt derselbe.
 * Trägt ein anderer Zähler am Platz schon diese Nummer, kommt `konflikt` zurück; erst mit p_zusammenfuehren werden beide
 * zu einem (alle Ablesungen bleiben erhalten).
 */
create or replace function public.zaehlernummer_korrigieren(p_zaehler_id uuid, p_nummer text, p_zusammenfuehren boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_zaehler public.zaehler%rowtype;
  v_anderer public.zaehler%rowtype;
  v_bleibt public.zaehler%rowtype;
  v_geht public.zaehler%rowtype;
  v_dritter public.zaehler%rowtype;
  v_neu text := nullif(btrim(p_nummer), '');
  v_anzahl integer;
begin
  perform public.zaehler_recht_pruefen(p_zusammenfuehren);
  if public.zaehlernummer_norm(v_neu) is null then raise exception 'Bitte eine Zählernummer angeben.'; end if;
  v_zaehler := public.zaehler_sperren(p_zaehler_id);
  if v_zaehler.nummer is not distinct from v_neu then
    return jsonb_build_object('geaendert', false, 'zaehler_id', v_zaehler.id, 'nummer', v_neu);
  end if;

  select * into v_anderer from public.zaehler z
  where z.id <> v_zaehler.id and z.zaehler_typ = v_zaehler.zaehler_typ and z.nummer_norm = public.zaehlernummer_norm(v_neu)
    and z.einheit_id is not distinct from v_zaehler.einheit_id and z.immobilie_id is not distinct from v_zaehler.immobilie_id;
  if found then
    select count(*) into v_anzahl from public.zaehlerstand_historie where zaehler_id = v_anderer.id;
    if not coalesce(p_zusammenfuehren, false) then
      return jsonb_build_object('konflikt', 'nummer_vorhanden', 'zaehler_id', v_anderer.id, 'nummer', v_anderer.nummer, 'ablesungen', v_anzahl, 'status', v_anderer.status);
    end if;
    -- War dazwischen ein dritter Zähler eingebaut, kann es nicht durchgehend derselbe gewesen sein
    select z.* into v_dritter from public.zaehler z
    cross join (select least(min(h.datum), v_zaehler.eingebaut_am, v_anderer.eingebaut_am, v_zaehler.ausgebaut_am, v_anderer.ausgebaut_am) as von,
                       -- Ist einer davon eingebaut, reicht die gemeinsame Zeit bis heute
                       case when 'eingebaut' in (v_zaehler.status, v_anderer.status) then 'infinity'::date
                            else greatest(max(h.datum), v_zaehler.ausgebaut_am, v_anderer.ausgebaut_am) end as bis
                from public.zaehlerstand_historie h where h.zaehler_id in (v_zaehler.id, v_anderer.id)) s
    where z.zaehler_typ = v_zaehler.zaehler_typ and z.id not in (v_zaehler.id, v_anderer.id)
      and z.einheit_id is not distinct from v_zaehler.einheit_id and z.immobilie_id is not distinct from v_zaehler.immobilie_id
      and ((z.ausgebaut_am > s.von and z.ausgebaut_am < s.bis)
           or exists (select 1 from public.zaehlerstand_historie h where h.zaehler_id = z.id and h.datum > s.von and h.datum < s.bis))
    limit 1;
    if v_dritter.id is not null then
      raise exception 'Zwischen den Ablesungen beider Zähler war Zähler % eingebaut. Zusammenführen geht so nicht; bitte erst dessen Ablesungen prüfen.', coalesce(v_dritter.nummer, 'ohne Nummer');
    end if;
    if v_anderer.status = 'eingebaut' then v_bleibt := v_anderer; v_geht := v_zaehler; else v_bleibt := v_zaehler; v_geht := v_anderer; end if;
    -- Zeitraum erst öffnen, dann die Ablesungen umhängen, dann wieder eng setzen
    update public.zaehler set eingebaut_am = null, ausgebaut_am = null where id = v_bleibt.id;
    perform public.zaehler_ablesungen_umhaengen(v_geht.id, v_bleibt.id);
    delete from public.zaehler where id = v_geht.id;
    update public.zaehler z
    set nummer = v_neu,
        eingebaut_am = (select case when v_geht.eingebaut_am is not null or v_bleibt.eingebaut_am is not null then
            case when least(v_geht.eingebaut_am, v_bleibt.eingebaut_am) <= coalesce(min(h.datum), 'infinity') then least(v_geht.eingebaut_am, v_bleibt.eingebaut_am) end end
          from public.zaehlerstand_historie h where h.zaehler_id = z.id),
        ausgebaut_am = case when z.status = 'ausgebaut' then (select case when greatest(v_geht.ausgebaut_am, v_bleibt.ausgebaut_am) >= coalesce(max(h.datum), '-infinity') then greatest(v_geht.ausgebaut_am, v_bleibt.ausgebaut_am) end
          from public.zaehlerstand_historie h where h.zaehler_id = z.id) end
    where z.id = v_bleibt.id;
    perform public.zaehler_protokollieren('zaehler_zusammengefuehrt', v_bleibt.id,
      jsonb_build_object('vorher', jsonb_build_array(to_jsonb(v_zaehler), to_jsonb(v_anderer)), 'nachher', v_neu));
    return jsonb_build_object('geaendert', true, 'zusammengefuehrt', true, 'zaehler_id', v_bleibt.id, 'nummer', v_neu);
  end if;

  update public.zaehler set nummer = v_neu where id = v_zaehler.id;
  select count(*) into v_anzahl from public.zaehlerstand_historie where zaehler_id = v_zaehler.id;
  perform public.zaehler_protokollieren('zaehlernummer_korrigiert', v_zaehler.id, jsonb_build_object('vorher', v_zaehler.nummer, 'nachher', v_neu, 'ablesungen', v_anzahl));
  return jsonb_build_object('geaendert', true, 'zaehler_id', v_zaehler.id, 'nummer', v_neu, 'vorher', v_zaehler.nummer, 'ablesungen', v_anzahl);
end;
$function$;

/**
 * Zählerwechsel: Der eingebaute Zähler geht, ein anderer kommt. Ausbau- und Einbaustand werden Ablesungen des jeweiligen
 * Zählers. Fehlt einer, bleibt er leer — der Verbrauch über den Wechsel gilt dann als unvollständig, geschätzt wird nichts.
 * Ablesungen des alten Zählers nach dem Wechseltag gehören physisch zum neuen: Sie kommen als `konflikt` zurück und
 * wandern erst mit p_spaetere_umhaengen. Derselbe Aufruf ein zweites Mal ändert nichts (`bereits`).
 */
create or replace function public.zaehler_wechseln(
  p_zaehler_id uuid,
  p_neue_nummer text,
  p_datum date,
  p_ausbaustand numeric default null,
  p_einbaustand numeric default null,
  p_spaetere_umhaengen boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_alt public.zaehler%rowtype;
  v_neu public.zaehler%rowtype;
  v_jetzt public.zaehler%rowtype;
  v_nummer text := nullif(btrim(p_neue_nummer), '');
  v_norm text := public.zaehlernummer_norm(p_neue_nummer);
  v_spaeter jsonb;
  v_erste date;
begin
  -- Ablesungen umzuhängen ändert auch fremde Einträge: nur Admins
  perform public.zaehler_recht_pruefen(p_spaetere_umhaengen);
  if v_norm is null then raise exception 'Bitte die Nummer des neuen Zählers angeben.'; end if;
  if p_datum is null then raise exception 'Bitte den Tag des Zählerwechsels angeben.'; end if;
  if p_datum > public.heute_berlin() then raise exception 'Der Zählerwechsel liegt in der Zukunft.'; end if;
  if p_ausbaustand < 0 or p_einbaustand < 0 then raise exception 'Ein Zählerstand kann nicht negativ sein.'; end if;

  v_alt := public.zaehler_sperren(p_zaehler_id);
  if v_alt.status = 'ausgebaut' then
    select * into v_jetzt from public.zaehler z where z.zaehler_typ = v_alt.zaehler_typ and z.status = 'eingebaut'
      and z.einheit_id is not distinct from v_alt.einheit_id and z.immobilie_id is not distinct from v_alt.immobilie_id;
    if v_jetzt.nummer_norm = v_norm and v_jetzt.eingebaut_am = p_datum then
      perform public.zaehler_wechselstand(v_alt.id, p_datum, p_ausbaustand, 'ausbau');
      perform public.zaehler_wechselstand(v_jetzt.id, p_datum, p_einbaustand, 'einbau');
      return jsonb_build_object('bereits', true, 'zaehler_id', v_jetzt.id, 'alter_zaehler_id', v_alt.id);
    end if;
    raise exception 'Dieser Zähler ist schon ausgebaut. Bitte die Seite neu laden.';
  end if;
  if v_alt.nummer_norm = v_norm then
    raise exception 'Das ist die Nummer des eingebauten Zählers, nur anders geschrieben. Zum Berichtigen bitte „Nummer berichtigen“ wählen.';
  end if;
  if v_alt.eingebaut_am is not null and p_datum < v_alt.eingebaut_am then
    raise exception 'Der jetzige Zähler wurde erst am % eingebaut.', to_char(v_alt.eingebaut_am, 'DD.MM.YYYY');
  end if;

  select jsonb_agg(jsonb_build_object('id', h.id, 'datum', h.datum, 'stand', h.stand, 'quelle', h.quelle) order by h.datum)
    into v_spaeter from public.zaehlerstand_historie h where h.zaehler_id = v_alt.id and h.datum > p_datum;
  if v_spaeter is not null and not coalesce(p_spaetere_umhaengen, false) then
    return jsonb_build_object('konflikt', 'spaetere_ablesungen', 'ablesungen', v_spaeter);
  end if;

  select * into v_neu from public.zaehler z where z.zaehler_typ = v_alt.zaehler_typ and z.nummer_norm = v_norm
    and z.einheit_id is not distinct from v_alt.einheit_id and z.immobilie_id is not distinct from v_alt.immobilie_id;
  if found then
    -- Schon mit einer Ablesung angelegt, aber nie als eingebaut geführt (Altbestand). Ein Zähler mit Ablesungen vor
    -- dem Wechsel war schon einmal hier: Das ist kein Wechsel, den man still deuten darf.
    select min(h.datum) into v_erste from public.zaehlerstand_historie h where h.zaehler_id = v_neu.id;
    if v_erste < p_datum then
      raise exception 'Zähler % hat hier schon Ablesungen vom % – vor dem angegebenen Wechsel.', v_neu.nummer, to_char(v_erste, 'DD.MM.YYYY');
    end if;
  end if;

  update public.zaehler set status = 'ausgebaut', ausgebaut_am = null where id = v_alt.id;
  if v_neu.id is null then
    insert into public.zaehler (einheit_id, immobilie_id, zaehler_typ, nummer, eingebaut_am)
    values (v_alt.einheit_id, v_alt.immobilie_id, v_alt.zaehler_typ, v_nummer, p_datum) returning * into v_neu;
  else
    update public.zaehler set status = 'eingebaut', eingebaut_am = p_datum, ausgebaut_am = null, nummer = v_nummer where id = v_neu.id returning * into v_neu;
  end if;
  perform public.zaehler_ablesungen_umhaengen(v_alt.id, v_neu.id, p_datum);
  update public.zaehler set ausgebaut_am = p_datum where id = v_alt.id;

  perform public.zaehler_wechselstand(v_alt.id, p_datum, p_ausbaustand, 'ausbau');
  perform public.zaehler_wechselstand(v_neu.id, p_datum, p_einbaustand, 'einbau');

  perform public.zaehler_protokollieren('zaehler_gewechselt', v_neu.id, jsonb_build_object(
    'alt', jsonb_build_object('zaehler_id', v_alt.id, 'nummer', v_alt.nummer, 'stand', p_ausbaustand),
    'neu', jsonb_build_object('zaehler_id', v_neu.id, 'nummer', v_nummer, 'stand', p_einbaustand),
    'datum', p_datum, 'umgehaengt', coalesce(v_spaeter, '[]'::jsonb)));
  return jsonb_build_object('zaehler_id', v_neu.id, 'alter_zaehler_id', v_alt.id, 'umgehaengt', coalesce(jsonb_array_length(v_spaeter), 0));
end;
$function$;

/** Irrtümlich erfassten Wechsel zurücknehmen: Der vorige Zähler ist wieder eingebaut. Ablesungen gehen dabei nie verloren. */
create or replace function public.zaehlerwechsel_zuruecknehmen(p_zaehler_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_neu public.zaehler%rowtype;
  v_alt public.zaehler%rowtype;
  v_weitere integer;
begin
  perform public.zaehler_recht_pruefen(true);
  v_neu := public.zaehler_sperren(p_zaehler_id);
  if v_neu.status <> 'eingebaut' then raise exception 'Nur der letzte Zählerwechsel lässt sich zurücknehmen.'; end if;
  select z.* into v_alt from public.zaehler z
  where z.id <> v_neu.id and z.zaehler_typ = v_neu.zaehler_typ and z.einheit_id is not distinct from v_neu.einheit_id and z.immobilie_id is not distinct from v_neu.immobilie_id
  order by coalesce(z.ausgebaut_am, (select max(h.datum) from public.zaehlerstand_historie h where h.zaehler_id = z.id)) desc nulls last,
           -- am selben Tag ausgebaut: der zuletzt eingebaute, sonst der ältere Datensatz (ein nachgetragener lag davor)
           z.eingebaut_am desc nulls last, z.erstellt_am, z.id
  limit 1;
  if not found then raise exception 'Vor diesem Zähler war hier keiner eingebaut.'; end if;
  select count(*) into v_weitere from public.zaehlerstand_historie h where h.zaehler_id = v_neu.id and public.zaehlerablesung_anlass(h.quelle) is distinct from 'einbau';
  if v_weitere > 0 then
    raise exception 'Zu Zähler % gibt es schon % weitere Ablesung(en). Bitte sie zuerst dem richtigen Zähler zuordnen.', coalesce(v_neu.nummer, 'ohne Nummer'), v_weitere;
  end if;
  delete from public.zaehlerstand_historie where zaehler_id = v_neu.id;
  delete from public.zaehler where id = v_neu.id;
  update public.zaehler set status = 'eingebaut', ausgebaut_am = null where id = v_alt.id;
  -- Der abgelesene Stand bleibt, nur war es kein Ausbau
  delete from public.zaehlerstand_historie h where h.zaehler_id = v_alt.id and public.zaehlerablesung_anlass(h.quelle) = 'ausbau'
    and exists (select 1 from public.zaehlerstand_historie x where x.zaehler_id = h.zaehler_id and x.datum = h.datum and x.stand = h.stand and x.quelle = 'manuell' and x.mietvertrag_id is null);
  update public.zaehlerstand_historie set quelle = 'manuell' where zaehler_id = v_alt.id and public.zaehlerablesung_anlass(quelle) = 'ausbau';
  perform public.zaehler_protokollieren('zaehlerwechsel_zurueckgenommen', v_alt.id, jsonb_build_object('entfernt', to_jsonb(v_neu), 'wieder_eingebaut', to_jsonb(v_alt)));
  return jsonb_build_object('zaehler_id', v_alt.id, 'nummer', v_alt.nummer);
end;
$function$;

/**
 * Früheren Zähler nachtragen, der vor dem jetzigen eingebaut war — damit sich alte Stände erfassen lassen, ohne die Nummer
 * des eingebauten Zählers anzufassen. Ablesungen des jetzigen Zählers vor dem Ausbautag kommen als `konflikt` zurück und
 * wandern erst mit p_aeltere_umhaengen.
 */
create or replace function public.zaehler_frueheren_nachtragen(
  p_zaehler_id uuid,
  p_nummer text,
  p_ausgebaut_am date default null,
  p_ausbaustand numeric default null,
  p_aeltere_umhaengen boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_jetzt public.zaehler%rowtype;
  v_alt public.zaehler%rowtype;
  v_aeltere jsonb;
  v_dritter public.zaehler%rowtype;
begin
  perform public.zaehler_recht_pruefen(true);
  if public.zaehlernummer_norm(p_nummer) is null then raise exception 'Bitte die Nummer des früheren Zählers angeben.'; end if;
  if p_ausbaustand is not null and p_ausgebaut_am is null then raise exception 'Zum Ausbaustand gehört der Tag des Ausbaus.'; end if;
  if p_ausbaustand < 0 then raise exception 'Ein Zählerstand kann nicht negativ sein.'; end if;
  if p_ausgebaut_am > public.heute_berlin() then raise exception 'Der Ausbau liegt in der Zukunft.'; end if;
  v_jetzt := public.zaehler_sperren(p_zaehler_id);
  select * into v_alt from public.zaehler z where z.zaehler_typ = v_jetzt.zaehler_typ and z.nummer_norm = public.zaehlernummer_norm(p_nummer)
    and z.einheit_id is not distinct from v_jetzt.einheit_id and z.immobilie_id is not distinct from v_jetzt.immobilie_id;
  if found then
    if v_alt.id <> v_jetzt.id and v_alt.status = 'ausgebaut' and v_alt.ausgebaut_am is not distinct from p_ausgebaut_am then
      perform public.zaehler_wechselstand(v_alt.id, p_ausgebaut_am, p_ausbaustand, 'ausbau');
      return jsonb_build_object('bereits', true, 'zaehler_id', v_alt.id);
    end if;
    raise exception 'Zähler % ist hier schon erfasst.', v_alt.nummer;
  end if;
  if v_jetzt.eingebaut_am is not null and p_ausgebaut_am is not null and p_ausgebaut_am > v_jetzt.eingebaut_am then
    raise exception 'Der jetzige Zähler ist seit % eingebaut; der frühere kann nicht später ausgebaut worden sein.', to_char(v_jetzt.eingebaut_am, 'DD.MM.YYYY');
  end if;
  if v_jetzt.ausgebaut_am < p_ausgebaut_am then
    raise exception 'Dieser Zähler wurde selbst schon am % ausgebaut; der frühere muss davor ausgebaut worden sein.', to_char(v_jetzt.ausgebaut_am, 'DD.MM.YYYY');
  end if;
  select z.* into v_dritter from public.zaehler z
  where z.id <> v_jetzt.id and z.zaehler_typ = v_jetzt.zaehler_typ and z.einheit_id is not distinct from v_jetzt.einheit_id and z.immobilie_id is not distinct from v_jetzt.immobilie_id
    and coalesce(z.eingebaut_am, (select min(h.datum) from public.zaehlerstand_historie h where h.zaehler_id = z.id)) < p_ausgebaut_am
    and coalesce(z.ausgebaut_am, (select max(h.datum) from public.zaehlerstand_historie h where h.zaehler_id = z.id)) >= p_ausgebaut_am
  limit 1;
  if v_dritter.id is not null then
    raise exception 'Am % war Zähler % eingebaut. Der frühere Zähler muss davor ausgebaut worden sein.', to_char(p_ausgebaut_am, 'DD.MM.YYYY'), coalesce(v_dritter.nummer, 'ohne Nummer');
  end if;
  if p_ausgebaut_am is not null then
    select jsonb_agg(jsonb_build_object('id', h.id, 'datum', h.datum, 'stand', h.stand, 'quelle', h.quelle) order by h.datum)
      into v_aeltere from public.zaehlerstand_historie h where h.zaehler_id = v_jetzt.id and h.datum < p_ausgebaut_am;
    if v_aeltere is not null and not coalesce(p_aeltere_umhaengen, false) then
      return jsonb_build_object('konflikt', 'aeltere_ablesungen', 'ablesungen', v_aeltere);
    end if;
  end if;

  insert into public.zaehler (einheit_id, immobilie_id, zaehler_typ, nummer, status, ausgebaut_am)
  values (v_jetzt.einheit_id, v_jetzt.immobilie_id, v_jetzt.zaehler_typ, p_nummer, 'ausgebaut', p_ausgebaut_am) returning * into v_alt;
  if p_ausgebaut_am is not null then
    perform public.zaehler_ablesungen_umhaengen(v_jetzt.id, v_alt.id, '-infinity', p_ausgebaut_am);
    update public.zaehler set eingebaut_am = coalesce(eingebaut_am, p_ausgebaut_am) where id = v_jetzt.id;
  end if;
  perform public.zaehler_wechselstand(v_alt.id, p_ausgebaut_am, p_ausbaustand, 'ausbau');
  perform public.zaehler_protokollieren('zaehler_nachgetragen', v_alt.id, jsonb_build_object(
    'nummer', v_alt.nummer, 'ausgebaut_am', p_ausgebaut_am, 'stand', p_ausbaustand, 'umgehaengt', coalesce(v_aeltere, '[]'::jsonb)));
  return jsonb_build_object('zaehler_id', v_alt.id, 'umgehaengt', coalesce(jsonb_array_length(v_aeltere), 0));
end;
$function$;

/**
 * Ein- oder Auszugsstand eines Mietvertrags festhalten: eine Ablesung mit Tag und Zähler, der Wert am Vertrag folgt ihr.
 * Bis zum 23.12.2026 stand der Wert ohne Tag und Zähler am Vertrag, und die Historie bekam den Mietbeginn als Ablesedatum —
 * auch wenn die Übergabe Wochen später war. Ohne Stand wird er vom Vertrag gelöst (nicht der einer Übergabe).
 */
create or replace function public.vertragszaehlerstand_speichern(
  p_vertrag_id uuid,
  p_typ text,
  p_anlass text,
  p_stand numeric,
  p_datum date default null,
  p_zaehler_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_vertrag public.mietvertrag%rowtype;
  v_ablesung public.zaehlerstand_historie%rowtype;
  v_zaehler uuid := p_zaehler_id;
  v_id uuid;
  v_vorher numeric;
begin
  perform public.zaehler_recht_pruefen(true);
  if p_anlass not in ('einzug', 'auszug') or p_typ not in ('kaltwasser', 'warmwasser', 'strom', 'gas') then raise exception 'Unbekannter Zählerstand.'; end if;
  select * into v_vertrag from public.mietvertrag where id = p_vertrag_id for update;
  if not found then raise exception 'Den Vertrag gibt es nicht mehr.'; end if;
  if v_vertrag.einheit_id is null then raise exception 'Der Vertrag hat keine Einheit.'; end if;

  select h.* into v_ablesung from public.zaehlerstand_historie h
  where h.mietvertrag_id = p_vertrag_id and h.zaehler_typ = p_typ and public.zaehlerablesung_anlass(h.quelle) = p_anlass
  order by (h.protokoll_pfad is not null) desc, h.erstellt_am desc nulls last, h.id desc limit 1;

  if p_stand is null then
    if v_ablesung.protokoll_pfad is not null then
      raise exception 'Dieser Stand stammt aus dem Übergabeprotokoll. Bitte korrigieren statt entfernen.';
    end if;
    -- Nur die Verknüpfung lösen: Abgelesen wurde der Stand trotzdem. Löschen geht in der Historie, mit Rückfrage
    for v_ablesung in select h.* from public.zaehlerstand_historie h
      where h.mietvertrag_id = p_vertrag_id and h.zaehler_typ = p_typ and public.zaehlerablesung_anlass(h.quelle) = p_anlass
    loop
      if exists (select 1 from public.zaehlerstand_historie x where x.zaehler_id = v_ablesung.zaehler_id and x.datum = v_ablesung.datum
                 and x.stand = v_ablesung.stand and x.quelle = 'manuell' and x.mietvertrag_id is null) then
        delete from public.zaehlerstand_historie where id = v_ablesung.id;
      else
        update public.zaehlerstand_historie set mietvertrag_id = null, quelle = 'manuell' where id = v_ablesung.id;
      end if;
    end loop;
    -- Der Wert kann nur am Vertrag gestanden haben (Altbestand): dann ist das hier seine einzige Spur
    execute format('select %I from public.mietvertrag where id = $1', p_typ || '_' || p_anlass) into v_vorher using p_vertrag_id;
    execute format('update public.mietvertrag set %1$I = null where id = $1', p_typ || '_' || p_anlass) using p_vertrag_id;
    if v_vorher is not null then
      perform public.zaehler_protokollieren('vertragszaehlerstand_ersetzt', v_ablesung.zaehler_id,
        jsonb_build_object('mietvertrag_id', p_vertrag_id, 'feld', p_typ || '_' || p_anlass, 'vorher', v_vorher, 'nachher', null));
    end if;
    return jsonb_build_object('entfernt', true);
  end if;

  if p_stand < 0 then raise exception 'Ein Zählerstand kann nicht negativ sein.'; end if;
  if p_datum is null then raise exception 'Bitte den Tag der Ablesung angeben.'; end if;
  if p_datum > public.heute_berlin() then raise exception 'Das Ablesedatum liegt in der Zukunft.'; end if;

  if v_ablesung.id is not null then
    update public.zaehlerstand_historie
    set stand = p_stand, datum = p_datum, zaehler_id = coalesce(p_zaehler_id, public.zaehler_am_tag(v_vertrag.einheit_id, null, p_typ, p_datum), zaehler_id)
    where id = v_ablesung.id returning id, zaehler_id into v_id, v_zaehler;
    -- Auch bei unverändertem Stand: Weicht der Vertrag ab, gilt der eben bestätigte Wert
    perform public.vertragszaehlerstand_nachziehen(p_vertrag_id, p_typ, p_anlass);
    return jsonb_build_object('ablesung_id', v_id, 'zaehler_id', v_zaehler, 'geaendert', true);
  end if;

  v_zaehler := coalesce(p_zaehler_id, public.zaehler_am_tag(v_vertrag.einheit_id, null, p_typ, p_datum));
  -- Schon von Hand in der Historie: verknüpfen statt ein zweites Mal eintragen
  update public.zaehlerstand_historie h set mietvertrag_id = p_vertrag_id, quelle = p_anlass
  where h.id = (select x.id from public.zaehlerstand_historie x where x.zaehler_id = v_zaehler and x.datum = p_datum and x.stand = p_stand
                  and x.mietvertrag_id is null and public.zaehlerablesung_anlass(x.quelle) is null order by x.erstellt_am limit 1)
  returning h.id into v_id;
  if v_id is not null then
    return jsonb_build_object('ablesung_id', v_id, 'zaehler_id', v_zaehler, 'verknuepft', true);
  end if;
  insert into public.zaehlerstand_historie (einheit_id, zaehler_typ, zaehler_id, stand, datum, quelle, mietvertrag_id)
  values (v_vertrag.einheit_id, p_typ, v_zaehler, p_stand, p_datum, p_anlass, p_vertrag_id) returning id, zaehler_id into v_id, v_zaehler;
  return jsonb_build_object('ablesung_id', v_id, 'zaehler_id', v_zaehler, 'neu', true);
end;
$function$;

/** Ablesung löschen. War sie der Ein- oder Auszugsstand eines Vertrags, gilt dort die nächste passende oder „nicht erfasst“. */
create or replace function public.zaehlerablesung_loeschen(p_ablesung_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_alt public.zaehlerstand_historie%rowtype;
  v_anlass text;
begin
  perform public.zaehler_recht_pruefen(true);
  delete from public.zaehlerstand_historie where id = p_ablesung_id returning * into v_alt;
  if not found then raise exception 'Die Ablesung gibt es nicht (mehr).'; end if;
  v_anlass := public.zaehlerablesung_anlass(v_alt.quelle);
  if v_alt.mietvertrag_id is not null and v_anlass in ('einzug', 'auszug') and not exists (
    select 1 from public.zaehlerstand_historie h where h.mietvertrag_id = v_alt.mietvertrag_id and h.zaehler_typ = v_alt.zaehler_typ
      and h.stand is not null and public.zaehlerablesung_anlass(h.quelle) = v_anlass) then
    execute format('update public.mietvertrag set %1$I = null where id = $1 and %1$I = $2', v_alt.zaehler_typ || '_' || v_anlass) using v_alt.mietvertrag_id, v_alt.stand;
  end if;
  return jsonb_build_object('geloescht', true, 'zaehler_id', v_alt.zaehler_id);
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Rechte: Vorgänge nur angemeldet, Hilfsfunktionen gar nicht über die Schnittstelle
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function
  public.zaehler_protokollieren(text, uuid, jsonb), public.zaehler_spiegeln(), public.zaehler_vorbereiten(), public.zaehlerablesung_zuordnen(),
  public.vertragszaehlerstand_nachziehen(uuid, text, text), public.zaehlerstand_historie_nachziehen(), public.zaehlernummer_direkt_uebernehmen(),
  public.zaehler_ablesungen_umhaengen(uuid, uuid, date, date), public.zaehler_wechselstand(uuid, date, numeric, text),
  public.zaehler_recht_pruefen(boolean), public.zaehler_sperren(uuid), public.zaehler_am_tag(uuid, uuid, text, date),
  public.zaehlernummer_korrigieren(uuid, text, boolean), public.zaehler_wechseln(uuid, text, date, numeric, numeric, boolean),
  public.zaehlerwechsel_zuruecknehmen(uuid), public.zaehler_frueheren_nachtragen(uuid, text, date, numeric, boolean),
  public.vertragszaehlerstand_speichern(uuid, text, text, numeric, date, uuid), public.zaehlerablesung_loeschen(uuid)
from public, anon, authenticated;
grant execute on function
  public.zaehlernummer_korrigieren(uuid, text, boolean), public.zaehler_wechseln(uuid, text, date, numeric, numeric, boolean),
  public.zaehlerwechsel_zuruecknehmen(uuid), public.zaehler_frueheren_nachtragen(uuid, text, date, numeric, boolean),
  public.vertragszaehlerstand_speichern(uuid, text, text, numeric, date, uuid), public.zaehlerablesung_loeschen(uuid)
to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261223180000', 'zaehler_identitaet') on conflict do nothing;
commit;
