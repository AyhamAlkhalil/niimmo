-- Korrespondenzanschriften der Mieter (17.12.2026).
--
-- Anlass: Bei der Betriebskostenabrechnung ließ sich für ausgezogene Mieter keine neue Anschrift hinterlegen. Es gab nur
-- das Freitextfeld mietvertrag.neue_anschrift, sichtbar allein bei Status „beendet“/„gekündigt“ (ein abgelaufener
-- Vertrag mit Status „aktiv“ zeigte es nie), und nur die Abrechnung las es; Mahnung, Kündigung und eigene Schreiben
-- gingen immer an die Mietsache.
--
-- Fachlich getrennt sind jetzt:
--   * Anschrift der Mietsache — kommt aus Objekt und Einheit, bleibt am Vertrag und wird nie überschrieben;
--   * Anschrift bei Vertragsschluss — mieter.strasse/plz/ort, steht im Mietvertrag, bleibt unverändert;
--   * Korrespondenzanschrift — diese Tabelle: wohin Post an den Mieter geht, mit Gültigkeitsbeginn. Eine neue Anschrift
--     ist eine neue Zeile; frühere bleiben stehen, damit nachvollziehbar ist, wohin ein Schreiben damals ging.
-- Welche Anschrift ein Schreiben bekommt, entscheidet supabase/functions/_shared/korrespondenzanschrift.ts.

create table if not exists public.mieter_korrespondenzanschriften (
  id uuid primary key default gen_random_uuid(),
  mieter_id uuid not null references public.mieter(id) on delete cascade,
  -- Ab diesem Tag geht Post an diese Anschrift (beim Auszug: Tag der Übergabe)
  gueltig_ab date not null,
  -- c/o, Postfach-Zusatz, Wohnungsnummer
  zusatz text,
  -- Straße und Hausnummer in der Schreibweise des Landes, oder „Postfach …“
  strasse text not null,
  plz text,
  ort text not null,
  -- Bundesstaat, Provinz, County (nur im Ausland)
  region text,
  -- ISO 3166-1 alpha-2
  land text not null default 'DE',
  anlass text not null default 'nachtrag',
  -- Vertrag, bei dessen Auszug die Anschrift erfasst wurde (nur Herkunft)
  mietvertrag_id uuid references public.mietvertrag(id) on delete set null,
  bemerkung text,
  kanal text not null default 'app',
  erstellt_von uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mieter_korrespondenzanschriften_je_tag unique (mieter_id, gueltig_ab),
  constraint mieter_korrespondenzanschriften_anlass check (anlass in ('auszug', 'nachtrag', 'altbestand')),
  constraint mieter_korrespondenzanschriften_kanal check (kanal in ('app', 'claude')),
  constraint mieter_korrespondenzanschriften_land check (land ~ '^[A-Z]{2}$'),
  constraint mieter_korrespondenzanschriften_plz_de check (land <> 'DE' or plz ~ '^[0-9]{5}$'),
  constraint mieter_korrespondenzanschriften_laengen check (
    char_length(btrim(strasse)) between 1 and 120
    and char_length(btrim(ort)) between 1 and 120
    and coalesce(char_length(zusatz), 0) <= 120
    and coalesce(char_length(plz), 0) <= 12
    and coalesce(char_length(region), 0) <= 60
    and coalesce(char_length(bemerkung), 0) <= 500
  ),
  -- Jede Angabe ist eine Zeile der Anschrift: kein Umbruch darin
  constraint mieter_korrespondenzanschriften_einzeilig check (
    concat_ws('|', zusatz, strasse, plz, ort, region) !~ '[\r\n]'
  )
);

comment on table public.mieter_korrespondenzanschriften is
  'Postanschriften der Mieter mit Gültigkeitsbeginn (17.12.2026). Getrennt von der Mietsache (Objekt) und der Anschrift bei Vertragsschluss (mieter.strasse …). Auswahl für Schreiben: _shared/korrespondenzanschrift.ts.';
comment on column public.mietvertrag.neue_anschrift is
  'Abgelöst am 17.12.2026 durch mieter_korrespondenzanschriften (Bestand übernommen). Wird nicht mehr geschrieben, nur noch als Rückfall gelesen.';

alter table public.mieter_korrespondenzanschriften enable row level security;

-- Wie die Mieter selbst: nur Admins. Der Hausmeister (externe Firma) liest keine Mieterdaten (30.11.2026).
drop policy if exists "Admins lesen Korrespondenzanschriften" on public.mieter_korrespondenzanschriften;
create policy "Admins lesen Korrespondenzanschriften"
  on public.mieter_korrespondenzanschriften for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists "Admins legen Korrespondenzanschriften an" on public.mieter_korrespondenzanschriften;
create policy "Admins legen Korrespondenzanschriften an"
  on public.mieter_korrespondenzanschriften for insert to authenticated with check (public.is_admin((select auth.uid())));
drop policy if exists "Admins korrigieren Korrespondenzanschriften" on public.mieter_korrespondenzanschriften;
create policy "Admins korrigieren Korrespondenzanschriften"
  on public.mieter_korrespondenzanschriften for update to authenticated
  using (public.is_admin((select auth.uid()))) with check (public.is_admin((select auth.uid())));
drop policy if exists "Admins entfernen Korrespondenzanschriften" on public.mieter_korrespondenzanschriften;
create policy "Admins entfernen Korrespondenzanschriften"
  on public.mieter_korrespondenzanschriften for delete to authenticated using (public.is_admin((select auth.uid())));

drop trigger if exists mieter_korrespondenzanschriften_updated_at on public.mieter_korrespondenzanschriften;
create trigger mieter_korrespondenzanschriften_updated_at before update on public.mieter_korrespondenzanschriften
  for each row execute function public.setze_updated_at_spalte();

-- Schreibweise vereinheitlichen, Herkunft aus dem Token, Mieter und Herkunft unveränderlich
create or replace function public.mieter_korrespondenzanschriften_regeln()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.zusatz := nullif(btrim(regexp_replace(coalesce(new.zusatz, ''), '\s+', ' ', 'g')), '');
  new.strasse := btrim(regexp_replace(coalesce(new.strasse, ''), '\s+', ' ', 'g'));
  new.plz := nullif(btrim(regexp_replace(coalesce(new.plz, ''), '\s+', ' ', 'g')), '');
  new.ort := btrim(regexp_replace(coalesce(new.ort, ''), '\s+', ' ', 'g'));
  new.region := nullif(btrim(regexp_replace(coalesce(new.region, ''), '\s+', ' ', 'g')), '');
  new.land := upper(btrim(coalesce(new.land, 'DE')));
  new.bemerkung := nullif(btrim(coalesce(new.bemerkung, '')), '');
  if tg_op = 'INSERT' then
    new.kanal := case when public.ki_zugriff() then 'claude' else 'app' end;
    new.erstellt_von := (select auth.uid());
    return new;
  end if;
  if new.mieter_id <> old.mieter_id or new.id <> old.id or new.created_at <> old.created_at
     or new.kanal <> old.kanal or new.erstellt_von is distinct from old.erstellt_von then
    raise exception 'Eine Korrespondenzanschrift wechselt weder den Mieter noch ihre Herkunft. Für einen anderen Mieter bitte neu anlegen.';
  end if;
  return new;
end;
$function$;

drop trigger if exists mieter_korrespondenzanschriften_regeln on public.mieter_korrespondenzanschriften;
create trigger mieter_korrespondenzanschriften_regeln before insert or update on public.mieter_korrespondenzanschriften
  for each row execute function public.mieter_korrespondenzanschriften_regeln();

-- Jede Änderung ins Änderungsprotokoll — App und Claude gleich, ohne dass ein Schreibweg es vergessen kann
create or replace function public.mieter_korrespondenzanschriften_protokoll()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_zeile public.mieter_korrespondenzanschriften := coalesce(new, old);
  v_text text := concat_ws(', ', v_zeile.zusatz, v_zeile.strasse, concat_ws(' ', v_zeile.plz, v_zeile.ort), v_zeile.region, v_zeile.land);
  v_alt text;
begin
  if tg_op = 'UPDATE' then
    v_alt := concat_ws(', ', old.zusatz, old.strasse, concat_ws(' ', old.plz, old.ort), old.region, old.land);
    if v_alt = v_text and new.gueltig_ab = old.gueltig_ab and new.anlass = old.anlass
       and new.bemerkung is not distinct from old.bemerkung then
      return new;
    end if;
  end if;
  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values (
    (select auth.uid()),
    (select auth.jwt()) ->> 'email',
    case tg_op when 'INSERT' then 'korrespondenzanschrift_hinterlegt'
               when 'UPDATE' then 'korrespondenzanschrift_korrigiert'
               else 'korrespondenzanschrift_entfernt' end,
    'mieter',
    v_zeile.mieter_id::text,
    jsonb_strip_nulls(jsonb_build_object(
      'kanal', case when public.ki_zugriff() then 'claude' else 'app' end,
      'anschrift_id', v_zeile.id,
      'gueltig_ab', v_zeile.gueltig_ab,
      'anlass', v_zeile.anlass,
      'mietvertrag_id', v_zeile.mietvertrag_id,
      'anschrift', v_text,
      'vorher', v_alt,
      'gueltig_ab_vorher', case when tg_op = 'UPDATE' and new.gueltig_ab <> old.gueltig_ab then old.gueltig_ab end
    ))
  );
  return coalesce(new, old);
end;
$function$;

drop trigger if exists mieter_korrespondenzanschriften_protokoll on public.mieter_korrespondenzanschriften;
create trigger mieter_korrespondenzanschriften_protokoll after insert or update or delete on public.mieter_korrespondenzanschriften
  for each row execute function public.mieter_korrespondenzanschriften_protokoll();

revoke all on function public.mieter_korrespondenzanschriften_regeln() from public, anon, authenticated;
revoke all on function public.mieter_korrespondenzanschriften_protokoll() from public, anon, authenticated;

-- Bestand: mietvertrag.neue_anschrift (Freitext „Straße Nr\nPLZ Ort“) je Mieter des Vertrags übernehmen, gültig ab
-- Vertragsende. Was sich nicht eindeutig als deutsche Anschrift lesen lässt, bleibt stehen und wird weiter als
-- Rückfall gelesen (der Hinweis nennt es dann „Neue Anschrift am Vertrag“).
with alt as (
  select mv.id as vertrag_id,
         coalesce(mv.ende_datum, mv.kuendigungsdatum, (now() at time zone 'Europe/Berlin')::date) as ab,
         regexp_match(btrim(mv.neue_anschrift), '^(.+?)\s*[\n,]\s*([0-9]{5})\s+([^\n,]+)$') as teile
    from public.mietvertrag mv
   where nullif(btrim(mv.neue_anschrift), '') is not null
)
insert into public.mieter_korrespondenzanschriften
  (mieter_id, gueltig_ab, strasse, plz, ort, land, anlass, mietvertrag_id, bemerkung)
select mm.mieter_id, alt.ab, btrim(alt.teile[1]), alt.teile[2], btrim(alt.teile[3]), 'DE', 'altbestand', alt.vertrag_id,
       'Aus „Neue Anschrift“ des Vertrags übernommen (17.12.2026)'
  from alt
  join public.mietvertrag_mieter mm on mm.mietvertrag_id = alt.vertrag_id
 where alt.teile is not null
on conflict (mieter_id, gueltig_ab) do nothing;
