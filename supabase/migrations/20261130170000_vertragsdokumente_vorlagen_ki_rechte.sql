-- 30.11.2026: Vertragsdokumente mit fachlicher Art, Zuordnung und Inhalts-Hash; eine gemeinsame Ablage für App und
-- Claude (MCP-Konnektor); versionierte Mietvertragsvorlage; Rechte für Claude je Admin-Konto.
--
-- Bis heute ließ sich eine Fassung des Mietvertrags nur am Storage-Pfad erkennen (src/utils/mietvertrag/fassungen.ts),
-- und die Logik zum Ablegen der unterschriebenen Fassung steckte im Browser. Deshalb schloss der MCP-Server die
-- Kategorie Mietvertrag aus. Jetzt:
--   1. dokumente.dokumentart (entwurf | unterschrieben | anlage | ergaenzend, nur Kategorie Mietvertrag), aus dem Pfad
--      zurückgefüllt; mieter_id und einheit_id als Zuordnung; sha256 als Inhalts-Hash.
--   2. Regeln per Trigger (dokumente_regeln): Anker, Zuordnung, Ablageort; eine unterschriebene Fassung wird nie
--      überschrieben, verschoben oder umgewidmet. Die Speicherregeln sperren zusätzlich das Ersetzen der Datei.
--   3. vertragsdokument_ablegen(): die eine Funktion, über die App und Claude ein Vertragsdokument eintragen —
--      Dedupe nach Hash, Versionsnummer, Aufheben des Merkers unterschrift_ausstehend, Eintrag in activity_logs.
--      unterschrift_nachreichen() (alte App) läuft darüber.
--   4. vertragsvorlagen (versioniert, eine aktiv) mit vertragsvorlage_ablegen() / vertragsvorlage_aktivieren().
--   5. ki_rechte: vier Rechte je Admin für Claude; heutige und neue Admins (Trigger auf user_roles) bekommen alle
--      vier, einzeln entziehbar. Schreibt ein Token aus dem OAuth-Ablauf (Claim client_id, also Claude), prüft die
--      Datenbank das Recht selbst.
--   6. mcp_dokument_uploads kennt Dokumentart, Zuordnung, Vorlagen und Hash; mcp_dokument_upload_abschliessen() nimmt
--      den Hash und ruft für Vertragsdokumente und Vorlagen die gemeinsamen Funktionen.
-- Wiederholbar: if not exists / drop … if exists / create or replace.

-- ─── 1. Spalten an dokumente ────────────────────────────────────────────────

alter table public.dokumente add column if not exists dokumentart text;
alter table public.dokumente add column if not exists mieter_id uuid;
alter table public.dokumente add column if not exists einheit_id uuid;
alter table public.dokumente add column if not exists sha256 text;

comment on column public.dokumente.dokumentart is
  'Fachliche Art eines Vertragsdokuments (nur Kategorie Mietvertrag): entwurf, unterschrieben, anlage, ergaenzend. Leer = Altbestand, dann gilt der Pfad (utils/mietvertrag/fassungen.ts).';
comment on column public.dokumente.mieter_id is 'Optionale Zuordnung zu einem Mieter; am Vertrag nur eine Vertragspartei.';
comment on column public.dokumente.einheit_id is 'Optionale Zuordnung zu einer Einheit; muss zum Vertrag bzw. Objekt passen.';
comment on column public.dokumente.sha256 is 'SHA-256 des Dateiinhalts (Hex). Gleiche Datei am gleichen Anker mit gleicher Art wird nicht doppelt abgelegt.';

alter table public.dokumente drop constraint if exists dokumente_mieter_id_fkey;
alter table public.dokumente add constraint dokumente_mieter_id_fkey
  foreign key (mieter_id) references public.mieter(id) on delete set null;
alter table public.dokumente drop constraint if exists dokumente_einheit_id_fkey;
alter table public.dokumente add constraint dokumente_einheit_id_fkey
  foreign key (einheit_id) references public.einheiten(id) on delete set null;

alter table public.dokumente drop constraint if exists dokumente_sha256_check;
alter table public.dokumente add constraint dokumente_sha256_check check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$');

create index if not exists dokumente_pfad_idx on public.dokumente (pfad);
create index if not exists dokumente_sha256_idx on public.dokumente (sha256) where sha256 is not null;
create index if not exists dokumente_mieter_id_idx on public.dokumente (mieter_id) where mieter_id is not null;
create index if not exists dokumente_einheit_id_idx on public.dokumente (einheit_id) where einheit_id is not null;

-- Art aus dem Pfad — dieselben Muster in derselben Reihenfolge wie PFAD_MUSTER in
-- supabase/functions/_shared/vertragsdokumente.ts (dokumentartAusPfad; ein Test vergleicht beide). Erkennt alles, was
-- vertragsdokumentPfad erzeugt, und die Altmuster (Generator, Vermietung, Generator-Anlagen „Anlage1_…“): Wird ein
-- Dokument aus der Kategorie Mietvertrag heraus- und wieder hineinsortiert, bekommt es seine Art zurück — sonst gälte
-- eine Anlage danach als hochgeladene Altfassung und damit als hinterlegter Vertrag (Review 30.11.2026).
create or replace function public.dokumentart_aus_pfad(p_pfad text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_pfad ~ '/Mietvertrag_unterschrieben_' then 'unterschrieben'
    when p_pfad ~ '^mietvertraege/[^/]+/Mietvertrag_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}(_[a-z0-9]{4,16})?\.[a-z0-9]{1,5}$' then 'entwurf'
    when p_pfad ~ '^mietvertrag-entwuerfe/[^/]+/Mietvertrag_Entwurf_' then 'entwurf'
    when p_pfad ~ '^objekte/[^/]+/einheiten/[^/]+/Mietvertrag_Entwurf_' then 'entwurf'
    when p_pfad ~ '^mietvertraege/[^/]+/Anlage[0-9]*_' then 'anlage'
    when p_pfad ~ '^mietvertraege/[^/]+/Ergaenzung_' then 'ergaenzend'
  end
$function$;

-- Rückfüllung vor den Regeln: live am 30.11.2026 3 unterschriebene, 4 Generator- und 2 Vermietungs-PDFs (davon 7
-- gelöscht); die übrigen 638 Mietvertrags-Dokumente sind eingescannte Altfassungen und bleiben ohne Art (Pfad gilt)
update public.dokumente
   set dokumentart = public.dokumentart_aus_pfad(pfad)
 where kategorie = 'Mietvertrag'
   and dokumentart is null
   and public.dokumentart_aus_pfad(pfad) is not null;

alter table public.dokumente drop constraint if exists dokumente_dokumentart_check;
alter table public.dokumente add constraint dokumente_dokumentart_check check (
  dokumentart is null
  or (dokumentart in ('entwurf', 'unterschrieben', 'anlage', 'ergaenzend') and kategorie = 'Mietvertrag')
);

-- ─── 2. Regeln für Zuordnung und Ablageort ──────────────────────────────────

-- Eine Quelle für die Regeln: der Trigger auf dokumente und die Vorprüfung des MCP-Servers (vor dem Upload, damit
-- Claude keine Datei umsonst hochlädt) rufen diese Funktion. Meldungen sind für den Nutzer bestimmt (P0001).
create or replace function public.dokument_zuordnung_pruefen(
  p_kategorie text,
  p_dokumentart text,
  p_mietvertrag_id uuid,
  p_immobilie_id uuid,
  p_einheit_id uuid,
  p_mieter_id uuid,
  p_pfad text
)
returns void
language plpgsql
stable
set search_path = ''
as $function$
declare
  v_einheit uuid;
begin
  if p_dokumentart is not null and p_dokumentart not in ('entwurf', 'unterschrieben', 'anlage', 'ergaenzend') then
    raise exception 'Die Dokumentart „%“ gibt es nicht. Möglich sind: entwurf, unterschrieben, anlage, ergaenzend.', p_dokumentart;
  end if;
  if num_nonnulls(p_mietvertrag_id, p_immobilie_id) <> 1 then
    raise exception 'Ein Dokument hängt an genau einer Stelle: an einem Mietvertrag oder an einem Objekt.';
  end if;
  if p_dokumentart is not null and p_kategorie is distinct from 'Mietvertrag' then
    raise exception 'Eine Dokumentart (Entwurf, unterschriebene Fassung, Anlage, Ergänzung) gibt es nur in der Kategorie Mietvertrag.';
  end if;
  if p_dokumentart in ('unterschrieben', 'anlage', 'ergaenzend') and p_mietvertrag_id is null then
    raise exception 'Eine unterschriebene Fassung, Anlage oder Ergänzung gehört an einen Mietvertrag. Bitte den Vertrag angeben — an einem Objekt geht nur der Entwurf für eine Vermietung, zu der es noch keinen Vertrag gibt.';
  end if;
  if p_dokumentart = 'entwurf' and p_immobilie_id is not null and p_einheit_id is null then
    raise exception 'Ein Vertragsentwurf an einem Objekt braucht die Einheit, die vermietet werden soll. Gibt es schon einen Vertrag, bitte den Entwurf dort ablegen.';
  end if;

  if p_mietvertrag_id is not null then
    select einheit_id into v_einheit from public.mietvertrag where id = p_mietvertrag_id;
    if not found then
      raise exception 'Den Mietvertrag gibt es nicht oder dieses Konto sieht ihn nicht.';
    end if;
    if p_einheit_id is not null and p_einheit_id is distinct from v_einheit and not exists (
      select 1 from public.mietvertrag_einheiten me where me.mietvertrag_id = p_mietvertrag_id and me.einheit_id = p_einheit_id
    ) then
      raise exception 'Die gewählte Einheit gehört nicht zu diesem Mietvertrag. Bitte die Einheit des Vertrags wählen oder die Zuordnung zur Einheit weglassen.';
    end if;
    if p_mieter_id is not null and not exists (
      select 1 from public.mietvertrag_mieter mm where mm.mietvertrag_id = p_mietvertrag_id and mm.mieter_id = p_mieter_id
    ) then
      raise exception 'Der gewählte Mieter ist keine Vertragspartei dieses Mietvertrags. Bitte einen der Mieter des Vertrags wählen oder die Zuordnung zum Mieter weglassen.';
    end if;
  else
    if p_einheit_id is not null and not exists (
      select 1 from public.einheiten e where e.id = p_einheit_id and e.immobilie_id = p_immobilie_id
    ) then
      raise exception 'Die gewählte Einheit liegt nicht in diesem Objekt. Bitte eine Einheit des Objekts wählen.';
    end if;
    if p_mieter_id is not null and not exists (select 1 from public.mieter m where m.id = p_mieter_id) then
      raise exception 'Den gewählten Mieter gibt es nicht oder dieses Konto sieht ihn nicht.';
    end if;
  end if;

  -- Ablageort: Vertragsdokumente liegen im Ordner ihres Vertrags bzw. ihrer Einheit, und nur unterschriebene
  -- Fassungen tragen „Mietvertrag_unterschrieben_“ im Namen (daran erkennt sie auch die App vor dem 30.11.2026)
  if p_dokumentart is not null then
    if coalesce(btrim(p_pfad), '') = '' then
      raise exception 'Ein Vertragsdokument braucht eine Datei.';
    end if;
    if p_mietvertrag_id is not null
       and p_pfad not like 'mietvertraege/' || p_mietvertrag_id::text || '/%'
       and not (p_dokumentart = 'entwurf' and p_pfad like 'mietvertrag-entwuerfe/%') then
      raise exception 'Die Datei liegt nicht im Ordner dieses Mietvertrags (mietvertraege/%/…). Bitte den Ablageort nicht von Hand bilden.', p_mietvertrag_id;
    end if;
    if p_immobilie_id is not null
       and p_pfad not like 'objekte/' || p_immobilie_id::text || '/einheiten/' || p_einheit_id::text || '/%' then
      raise exception 'Die Datei liegt nicht im Ordner dieser Einheit (objekte/%/einheiten/%/…).', p_immobilie_id, p_einheit_id;
    end if;
    if (p_dokumentart = 'unterschrieben') is distinct from (p_pfad ~ '/Mietvertrag_unterschrieben_') then
      raise exception 'Art und Dateiname passen nicht zusammen: Nur unterschriebene Fassungen heißen „Mietvertrag_unterschrieben_…“.';
    end if;
  end if;
end;
$function$;

revoke all on function public.dokument_zuordnung_pruefen(text, text, uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.dokument_zuordnung_pruefen(text, text, uuid, uuid, uuid, uuid, text) to authenticated;

create or replace function public.dokumente_regeln()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    -- Eine unterschriebene Fassung wird nie überschrieben, verschoben oder umgewidmet; löschen (ausblenden) geht
    if old.dokumentart = 'unterschrieben' then
      if new.dokumentart is distinct from 'unterschrieben' or new.kategorie is distinct from old.kategorie then
        raise exception 'Eine unterschriebene Fassung bleibt eine unterschriebene Fassung in der Kategorie Mietvertrag. Ist es die falsche Datei, bitte löschen und die richtige zusätzlich hochladen.';
      end if;
      if new.pfad is distinct from old.pfad
         or new.mietvertrag_id is distinct from old.mietvertrag_id
         or new.immobilie_id is distinct from old.immobilie_id
         or (old.sha256 is not null and new.sha256 is distinct from old.sha256) then
        raise exception 'Eine unterschriebene Fassung wird nie überschrieben oder verschoben. Eine neue Fassung bitte zusätzlich hochladen.';
      end if;
    end if;

    -- Nichts Maßgebliches geändert, oder nur eine Zuordnung entfernt (auch durch on delete set null beim Löschen
    -- eines Mieters oder einer Einheit): nicht neu prüfen, sonst sperrte ein Altdokument das Löschen
    if (new.kategorie, new.dokumentart, new.mietvertrag_id, new.immobilie_id, new.pfad)
         is not distinct from (old.kategorie, old.dokumentart, old.mietvertrag_id, old.immobilie_id, old.pfad)
       and (new.mieter_id is null or new.mieter_id is not distinct from old.mieter_id)
       and (new.einheit_id is null or new.einheit_id is not distinct from old.einheit_id) then
      return new;
    end if;

    -- Raus aus der Kategorie Mietvertrag: Die Art fällt weg (wie bisher zählt das Dokument dann nicht mehr als Fassung)
    if old.kategorie = 'Mietvertrag' and new.kategorie is distinct from 'Mietvertrag'
       and new.dokumentart is not distinct from old.dokumentart then
      new.dokumentart := null;
    end if;
  end if;

  -- Ohne Angabe die Art aus dem Pfad — so tragen auch Einträge der App vor dem 30.11.2026 (Generator, Nachreichen,
  -- Vermietung) ihre Art
  if new.kategorie = 'Mietvertrag' and new.dokumentart is null
     and (tg_op = 'INSERT' or old.kategorie is distinct from 'Mietvertrag' or new.pfad is distinct from old.pfad) then
    new.dokumentart := public.dokumentart_aus_pfad(new.pfad);
  end if;

  perform public.dokument_zuordnung_pruefen(
    new.kategorie::text, new.dokumentart, new.mietvertrag_id, new.immobilie_id, new.einheit_id, new.mieter_id, new.pfad
  );
  return new;
end;
$function$;

drop trigger if exists dokumente_regeln on public.dokumente;
create trigger dokumente_regeln
  before insert or update of kategorie, dokumentart, mietvertrag_id, immobilie_id, mieter_id, einheit_id, pfad, sha256
  on public.dokumente
  for each row execute function public.dokumente_regeln();

-- ─── 3. Rechte für Claude ───────────────────────────────────────────────────

create table if not exists public.ki_rechte (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  recht       text not null check (recht in ('dokumente_ablegen', 'vertragsentwuerfe_ablegen', 'unterschriebene_vertraege_ablegen', 'vorlagen_pflegen')),
  erteilt_von uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ki_rechte_user_id_recht_key unique (user_id, recht)
);

comment on table public.ki_rechte is
  'Was Claude (MCP-Konnektor) im Namen eines Admin-Kontos ablegen darf, zusätzlich zur Rolle. Gepflegt in der App unter System → Claude-Zugang.';

alter table public.ki_rechte enable row level security;

-- Ein Token aus dem OAuth-Ablauf (Claude) trägt client_id; App-Sitzungen nicht (supabase/functions/mcp/index.ts)
create or replace function public.ki_zugriff()
returns boolean
language sql
stable
set search_path = ''
as $function$
  select coalesce((select auth.jwt()) ->> 'client_id', '') <> ''
$function$;

drop policy if exists "Admins lesen die Rechte fuer Claude" on public.ki_rechte;
create policy "Admins lesen die Rechte fuer Claude"
  on public.ki_rechte for select to authenticated using (public.is_admin((select auth.uid())));
-- Vergeben nur in der App: Claude selbst ändert seine Rechte nie, und Rechte gibt es nur für Admins
drop policy if exists "Admins erteilen Rechte fuer Claude" on public.ki_rechte;
create policy "Admins erteilen Rechte fuer Claude"
  on public.ki_rechte for insert to authenticated
  with check (public.is_admin((select auth.uid())) and not public.ki_zugriff() and public.has_role(user_id, 'admin'));
drop policy if exists "Admins entziehen Rechte fuer Claude" on public.ki_rechte;
create policy "Admins entziehen Rechte fuer Claude"
  on public.ki_rechte for delete to authenticated
  using (public.is_admin((select auth.uid())) and not public.ki_zugriff());

create or replace function public.setze_updated_at_spalte()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

drop trigger if exists ki_rechte_updated_at on public.ki_rechte;
create trigger ki_rechte_updated_at before update on public.ki_rechte
  for each row execute function public.setze_updated_at_spalte();

-- Heutige Admins behalten alles, was Claude ihnen bisher erlaubte — und bekommen die neuen Wege dazu. Nur, solange
-- die Tabelle leer ist: Ein zweiter Lauf der Migration vergibt sonst Rechte neu, die ein Admin inzwischen entzogen hat
-- (Review 30.11.2026).
insert into public.ki_rechte (user_id, recht, erteilt_von)
select ur.user_id, r.recht, null
  from public.user_roles ur
 cross join (values ('dokumente_ablegen'), ('vertragsentwuerfe_ablegen'), ('unterschriebene_vertraege_ablegen'), ('vorlagen_pflegen')) as r(recht)
 where ur.role = 'admin'
   and not exists (select 1 from public.ki_rechte)
on conflict (user_id, recht) do nothing;

-- Neue Admins bekommen die vier Rechte von selbst (Entscheidung 30.11.2026): Sonst scheiterte Claude bei einem neuen
-- Admin unerwartet. Entziehen lassen sie sich einzeln unter System → Claude-Zugang. security definer, weil Rollen auch
-- über das Supabase-Dashboard oder ein Werkzeug ohne Admin-Sitzung vergeben werden (dort griffe die RLS von ki_rechte).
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
      from (values ('dokumente_ablegen'), ('vertragsentwuerfe_ablegen'), ('unterschriebene_vertraege_ablegen'), ('vorlagen_pflegen')) as r(recht)
    on conflict (user_id, recht) do nothing;
  end if;
  return new;
end;
$function$;

revoke all on function public.ki_rechte_fuer_neuen_admin() from public, anon, authenticated;

drop trigger if exists ki_rechte_fuer_neuen_admin on public.user_roles;
create trigger ki_rechte_fuer_neuen_admin after insert or update of role on public.user_roles
  for each row execute function public.ki_rechte_fuer_neuen_admin();

create or replace function public.hat_ki_recht(p_recht text)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (select 1 from public.ki_rechte k where k.user_id = (select auth.uid()) and k.recht = p_recht)
$function$;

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
    else p_recht end
    || '. Ein Admin kann es in der App unter System → Claude-Zugang erteilen.'
$function$;

revoke all on function public.ki_zugriff() from public, anon;
revoke all on function public.hat_ki_recht(text) from public, anon;
revoke all on function public.ki_recht_meldung(text) from public, anon;
grant execute on function public.ki_zugriff() to authenticated;
grant execute on function public.hat_ki_recht(text) to authenticated;
grant execute on function public.ki_recht_meldung(text) to authenticated;

-- Jeder Schreibvorgang an dokumente aus Claude braucht das passende Recht — gleich über welches Werkzeug. Die Art
-- auch aus dem Pfad: Trigger laufen in Namensfolge, dokumente_regeln setzt sie erst danach (Rollback-Test 30.11.2026)
create or replace function public.dokumente_ki_recht()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_art text;
  v_recht text;
begin
  if not public.ki_zugriff() then
    return new;
  end if;
  v_art := coalesce(new.dokumentart, case when new.kategorie = 'Mietvertrag' then public.dokumentart_aus_pfad(new.pfad) end);
  v_recht := case
    when v_art = 'unterschrieben' or (tg_op = 'UPDATE' and old.dokumentart = 'unterschrieben') then 'unterschriebene_vertraege_ablegen'
    when v_art is not null or (tg_op = 'UPDATE' and old.dokumentart is not null) then 'vertragsentwuerfe_ablegen'
    else 'dokumente_ablegen'
  end;
  if not public.hat_ki_recht(v_recht) then
    raise exception '%', public.ki_recht_meldung(v_recht);
  end if;
  return new;
end;
$function$;

drop trigger if exists dokumente_ki_recht on public.dokumente;
create trigger dokumente_ki_recht before insert or update on public.dokumente
  for each row execute function public.dokumente_ki_recht();

-- ─── 4. Gemeinsame Ablage eines Vertragsdokuments ───────────────────────────

-- App (Unterschriebene Fassung hochladen, Generator, Reiter Dokumente) und Claude (dokument_upload_abschliessen) tragen
-- Vertragsdokumente nur hierüber ein. Die Datei liegt vorher im Speicher; Regeln für Zuordnung und Ablageort prüft
-- dokument_zuordnung_pruefen (hier vorab und im Trigger). Liegt dieselbe Datei (sha256) mit derselben Art schon am
-- selben Vertrag bzw. Objekt, entsteht kein zweites Dokument: Die Antwort nennt das vorhandene (bereits_vorhanden),
-- und der Aufrufer entfernt seine eben hochgeladene Datei. Eine unterschriebene Fassung hebt den Merker
-- unterschrift_ausstehend auf — wie bisher unterschrift_nachreichen, jetzt für jeden Weg.
create or replace function public.vertragsdokument_ablegen(
  p_dokumentart text,
  p_pfad text,
  p_titel text,
  p_dateityp text,
  p_groesse_bytes bigint,
  p_sha256 text default null,
  p_mietvertrag_id uuid default null,
  p_immobilie_id uuid default null,
  p_einheit_id uuid default null,
  p_mieter_id uuid default null,
  p_kanal text default 'app'
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_vorhanden public.dokumente%rowtype;
  v_dokument public.dokumente%rowtype;
  v_neu boolean := true;
  v_aufgehoben boolean := false;
  v_version integer;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Vertragsdokumente ablegen.';
  end if;
  if p_kanal is null or p_kanal not in ('app', 'claude') then
    raise exception 'Unbekannter Kanal „%“ (erlaubt: app, claude).', p_kanal;
  end if;
  if p_dokumentart is null or p_dokumentart not in ('entwurf', 'unterschrieben', 'anlage', 'ergaenzend') then
    raise exception 'Bitte die Art des Vertragsdokuments angeben: entwurf, unterschrieben, anlage oder ergaenzend.';
  end if;
  if p_sha256 is not null and p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Der Inhalts-Hash muss SHA-256 als Hex in Kleinbuchstaben sein (64 Zeichen).';
  end if;
  if coalesce(btrim(p_titel), '') = '' then
    raise exception 'Bitte einen Titel angeben.';
  end if;
  if p_groesse_bytes is null or p_groesse_bytes < 1 then
    raise exception 'Die Größe der Datei fehlt.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht(
       case when p_dokumentart = 'unterschrieben' then 'unterschriebene_vertraege_ablegen' else 'vertragsentwuerfe_ablegen' end) then
    raise exception '%', public.ki_recht_meldung(
      case when p_dokumentart = 'unterschrieben' then 'unterschriebene_vertraege_ablegen' else 'vertragsentwuerfe_ablegen' end);
  end if;

  -- Zuerst die Zuordnung: Sonst gäbe eine falsche Angabe über den Hash ein fremdes Dokument zurück
  perform public.dokument_zuordnung_pruefen('Mietvertrag', p_dokumentart, p_mietvertrag_id, p_immobilie_id, p_einheit_id, p_mieter_id, p_pfad);

  -- Zwei gleichzeitige Ablagen am selben Anker nacheinander: Dedupe, Versionsnummer und Merker bleiben eindeutig
  perform pg_advisory_xact_lock(hashtext('vertragsdokument:' || coalesce(p_mietvertrag_id, p_immobilie_id)::text));

  if p_sha256 is not null then
    select * into v_vorhanden
      from public.dokumente d
     where d.sha256 = p_sha256
       and d.dokumentart = p_dokumentart
       and not d.geloescht
       and d.mietvertrag_id is not distinct from p_mietvertrag_id
       and d.immobilie_id is not distinct from p_immobilie_id
     order by d.hochgeladen_am, d.id
     limit 1;
  end if;

  if v_vorhanden.id is not null then
    v_dokument := v_vorhanden;
    v_neu := false;
  else
    -- clock_timestamp: zwei Ablagen in einer Transaktion (unterschrift_nachreichen, Tests) bekommen eigene Zeitpunkte —
    -- daran hängt die Versionsnummer
    insert into public.dokumente (titel, pfad, kategorie, dokumentart, dateityp, groesse_bytes, sha256, mietvertrag_id,
                                  immobilie_id, einheit_id, mieter_id, erstellt_von, geloescht, hochgeladen_am)
    values (btrim(p_titel), p_pfad, 'Mietvertrag'::public.kategorie, p_dokumentart, p_dateityp, p_groesse_bytes, p_sha256,
            p_mietvertrag_id, p_immobilie_id, p_einheit_id, p_mieter_id, (select auth.uid())::text, false, clock_timestamp())
    returning * into v_dokument;
  end if;

  if p_dokumentart = 'unterschrieben' then
    update public.mietvertrag set unterschrift_ausstehend = false where id = p_mietvertrag_id and unterschrift_ausstehend;
    v_aufgehoben := found;
  end if;

  select count(*) into v_version
    from public.dokumente d
   where d.dokumentart = p_dokumentart
     and not d.geloescht
     and d.mietvertrag_id is not distinct from p_mietvertrag_id
     and d.immobilie_id is not distinct from p_immobilie_id
     and (coalesce(d.hochgeladen_am, '-infinity'), d.id) <= (coalesce(v_dokument.hochgeladen_am, '-infinity'), v_dokument.id);

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values (
    (select auth.uid()), (select auth.jwt()) ->> 'email', 'vertragsdokument_abgelegt', 'dokument', v_dokument.id::text,
    jsonb_build_object(
      'kanal', p_kanal, 'dokumentart', p_dokumentart, 'dokument_id', v_dokument.id, 'mietvertrag_id', p_mietvertrag_id,
      'immobilie_id', p_immobilie_id, 'einheit_id', v_dokument.einheit_id, 'mieter_id', v_dokument.mieter_id,
      'version', v_version, 'bereits_vorhanden', not v_neu, 'merker_aufgehoben', v_aufgehoben
    )
  );

  return jsonb_build_object(
    'dokument_id', v_dokument.id,
    'neu', v_neu,
    'bereits_vorhanden', not v_neu,
    'dokumentart', p_dokumentart,
    'version', v_version,
    'merker_aufgehoben', v_aufgehoben,
    'pfad', v_dokument.pfad,
    'titel', v_dokument.titel,
    'mieter_id', v_dokument.mieter_id,
    'einheit_id', v_dokument.einheit_id,
    'hochgeladen_am', v_dokument.hochgeladen_am
  );
end;
$function$;

revoke all on function public.vertragsdokument_ablegen(text, text, text, text, bigint, text, uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.vertragsdokument_ablegen(text, text, text, text, bigint, text, uuid, uuid, uuid, uuid, text) to authenticated;

-- Alte App (vor dem Publish vom 30.11.2026): Nachreichen nur bei gesetztem Merker, sonst wie bisher die Meldung.
-- Dokument und Merker legt jetzt vertragsdokument_ablegen an — keine zweite Kopie dieser Logik.
create or replace function public.unterschrift_nachreichen(p_vertrag_id uuid, p_dokument jsonb)
returns void
language plpgsql
set search_path = ''
as $function$
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur Admins dürfen Verträge ändern';
  end if;
  if not exists (select 1 from public.mietvertrag where id = p_vertrag_id) then
    raise exception 'Den Vertrag gibt es nicht.';
  end if;
  if coalesce(p_dokument ->> 'pfad', '') not like 'mietvertraege/' || p_vertrag_id::text || '/%' then
    raise exception 'Die Datei gehört nicht zu diesem Vertrag.';
  end if;

  -- Nur solange sie aussteht: Zwei Tabs reichen sonst zweimal nach (Review 11.11.2026)
  perform 1 from public.mietvertrag where id = p_vertrag_id and unterschrift_ausstehend for update;
  if not found then
    raise exception 'Die unterschriebene Fassung ist schon nachgereicht.';
  end if;

  perform public.vertragsdokument_ablegen(
    'unterschrieben', p_dokument ->> 'pfad', p_dokument ->> 'titel', p_dokument ->> 'dateityp',
    (p_dokument ->> 'groesse_bytes')::bigint, nullif(p_dokument ->> 'sha256', ''), p_vertrag_id, null, null, null, 'app'
  );
end;
$function$;

-- Unterschriebene Fassungen im Speicher: weder ersetzen (upsert) noch löschen, solange sie sichtbar sind. Auch ein
-- Admin mit eigenem Werkzeug kommt nur über eine neue Datei an eine neue Fassung. Eine ausgeblendete (geloescht) gibt
-- die Datei frei: erst ausblenden, dann lässt sie sich löschen, etwa für eine Löschung nach DSGVO (Review 30.11.2026).
create or replace function public.ist_unterschriebene_fassung(p_pfad text)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (
    select 1 from public.dokumente d where d.pfad = p_pfad and d.dokumentart = 'unterschrieben' and not d.geloescht
  )
$function$;

revoke all on function public.ist_unterschriebene_fassung(text) from public, anon;
grant execute on function public.ist_unterschriebene_fassung(text) to authenticated;

drop policy if exists "Nur Admin darf Dokumente ersetzen" on storage.objects;
create policy "Nur Admin darf Dokumente ersetzen"
  on storage.objects for update to authenticated
  using (bucket_id = 'dokumente' and public.is_admin(auth.uid()) and not public.ist_unterschriebene_fassung(name))
  with check (bucket_id = 'dokumente' and public.is_admin(auth.uid()) and not public.ist_unterschriebene_fassung(name));

drop policy if exists "Nur Admin darf Dokumente loeschen" on storage.objects;
create policy "Nur Admin darf Dokumente loeschen"
  on storage.objects for delete to authenticated
  using (bucket_id = 'dokumente' and public.is_admin(auth.uid()) and not public.ist_unterschriebene_fassung(name));

-- ─── 5. Mietvertragsvorlage ─────────────────────────────────────────────────

-- Die extern (mit Claude) erstellte Vorlage als DOCX oder PDF, versioniert. Der Generator der App bleibt
-- klauselbasiert (utils/mietvertrag/wohnraumKlauseln.ts) und rendert diese Datei nicht — App und Claude legen sie
-- hier ab und rufen sie ab (docs/offene-punkte.md, Abschnitt E: DOCX-Rendering wäre ein eigener Baustein).
create table if not exists public.vertragsvorlagen (
  id            uuid primary key default gen_random_uuid(),
  titel         text not null check (btrim(titel) <> ''),
  version       integer not null check (version > 0),
  pfad          text not null check (pfad ~ '^vorlagen/mietvertrag/[A-Za-z0-9_.-]+$'),
  dateityp      text not null check (dateityp in (
                  'application/pdf',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                )),
  groesse_bytes bigint not null check (groesse_bytes between 1 and 52428800),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  aktiv         boolean not null default false,
  beschreibung  text,
  erstellt_von  uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint vertragsvorlagen_version_key unique (version),
  constraint vertragsvorlagen_pfad_key unique (pfad)
);

comment on table public.vertragsvorlagen is
  'Versionen der Mietvertragsvorlage (DOCX/PDF), höchstens eine aktiv. Abgelegt und abgerufen von App und Claude; der Generator der App rendert sie nicht.';

create unique index if not exists vertragsvorlagen_eine_aktive on public.vertragsvorlagen ((true)) where aktiv;

alter table public.vertragsvorlagen enable row level security;

drop policy if exists "Admins lesen Vertragsvorlagen" on public.vertragsvorlagen;
create policy "Admins lesen Vertragsvorlagen"
  on public.vertragsvorlagen for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists "Admins legen Vertragsvorlagen an" on public.vertragsvorlagen;
create policy "Admins legen Vertragsvorlagen an"
  on public.vertragsvorlagen for insert to authenticated with check (public.is_admin((select auth.uid())));
drop policy if exists "Admins aendern Vertragsvorlagen" on public.vertragsvorlagen;
create policy "Admins aendern Vertragsvorlagen"
  on public.vertragsvorlagen for update to authenticated
  using (public.is_admin((select auth.uid()))) with check (public.is_admin((select auth.uid())));
-- Kein Löschen: Ältere Versionen bleiben als Verlauf stehen

drop trigger if exists vertragsvorlagen_updated_at on public.vertragsvorlagen;
create trigger vertragsvorlagen_updated_at before update on public.vertragsvorlagen
  for each row execute function public.setze_updated_at_spalte();

create or replace function public.vertragsvorlagen_ki_recht()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if public.ki_zugriff() and not public.hat_ki_recht('vorlagen_pflegen') then
    raise exception '%', public.ki_recht_meldung('vorlagen_pflegen');
  end if;
  return new;
end;
$function$;

drop trigger if exists vertragsvorlagen_ki_recht on public.vertragsvorlagen;
create trigger vertragsvorlagen_ki_recht before insert or update on public.vertragsvorlagen
  for each row execute function public.vertragsvorlagen_ki_recht();

-- Neue Version ablegen. Dieselbe Datei (sha256) gibt die vorhandene Version zurück. Die erste Version wird von selbst
-- aktiv; sonst nur auf Wunsch (p_aktiv).
create or replace function public.vertragsvorlage_ablegen(
  p_titel text,
  p_pfad text,
  p_dateityp text,
  p_groesse_bytes bigint,
  p_sha256 text,
  p_beschreibung text default null,
  p_aktiv boolean default false,
  p_kanal text default 'app'
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_vorlage public.vertragsvorlagen%rowtype;
  v_neu boolean := false;
  v_aktiv boolean;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Vorlagen ablegen.';
  end if;
  if p_kanal is null or p_kanal not in ('app', 'claude') then
    raise exception 'Unbekannter Kanal „%“ (erlaubt: app, claude).', p_kanal;
  end if;
  if p_dateityp is null or p_dateityp not in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then
    raise exception 'Eine Vorlage ist ein DOCX- oder PDF-Dokument.';
  end if;
  if coalesce(p_pfad, '') !~ '^vorlagen/mietvertrag/[A-Za-z0-9_.-]+$' then
    raise exception 'Die Vorlage liegt nicht im Ordner vorlagen/mietvertrag/. Bitte den Ablageort nicht von Hand bilden.';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Der Inhalts-Hash fehlt oder ist kein SHA-256 (64 Zeichen Hex).';
  end if;
  if coalesce(btrim(p_titel), '') = '' then
    raise exception 'Bitte einen Titel für die Vorlage angeben.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht('vorlagen_pflegen') then
    raise exception '%', public.ki_recht_meldung('vorlagen_pflegen');
  end if;

  perform pg_advisory_xact_lock(hashtext('vertragsvorlagen'));

  select * into v_vorlage from public.vertragsvorlagen where sha256 = p_sha256 order by version limit 1;
  if v_vorlage.id is null then
    v_neu := true;
    v_aktiv := coalesce(p_aktiv, false) or not exists (select 1 from public.vertragsvorlagen where aktiv);
    if v_aktiv then
      update public.vertragsvorlagen set aktiv = false where aktiv;
    end if;
    insert into public.vertragsvorlagen (titel, version, pfad, dateityp, groesse_bytes, sha256, aktiv, beschreibung)
    values (btrim(p_titel), coalesce((select max(version) from public.vertragsvorlagen), 0) + 1, p_pfad, p_dateityp,
            p_groesse_bytes, p_sha256, v_aktiv, nullif(btrim(coalesce(p_beschreibung, '')), ''))
    returning * into v_vorlage;
  elsif coalesce(p_aktiv, false) and not v_vorlage.aktiv then
    update public.vertragsvorlagen set aktiv = false where aktiv;
    update public.vertragsvorlagen set aktiv = true where id = v_vorlage.id returning * into v_vorlage;
  end if;

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values (
    (select auth.uid()), (select auth.jwt()) ->> 'email', 'vertragsvorlage_abgelegt', 'vertragsvorlage', v_vorlage.id::text,
    jsonb_build_object('kanal', p_kanal, 'version', v_vorlage.version, 'aktiv', v_vorlage.aktiv, 'bereits_vorhanden', not v_neu)
  );

  return jsonb_build_object(
    'vorlage_id', v_vorlage.id, 'version', v_vorlage.version, 'neu', v_neu, 'bereits_vorhanden', not v_neu,
    'aktiv', v_vorlage.aktiv, 'pfad', v_vorlage.pfad, 'titel', v_vorlage.titel
  );
end;
$function$;

create or replace function public.vertragsvorlage_aktivieren(p_vorlage_id uuid, p_kanal text default 'app')
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_vorlage public.vertragsvorlagen%rowtype;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf die aktive Vorlage wählen.';
  end if;
  if p_kanal is null or p_kanal not in ('app', 'claude') then
    raise exception 'Unbekannter Kanal „%“ (erlaubt: app, claude).', p_kanal;
  end if;
  perform pg_advisory_xact_lock(hashtext('vertragsvorlagen'));
  select * into v_vorlage from public.vertragsvorlagen where id = p_vorlage_id;
  if not found then
    raise exception 'Diese Vorlage gibt es nicht.';
  end if;
  if not v_vorlage.aktiv then
    update public.vertragsvorlagen set aktiv = false where aktiv;
    update public.vertragsvorlagen set aktiv = true where id = p_vorlage_id returning * into v_vorlage;
  end if;
  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values ((select auth.uid()), (select auth.jwt()) ->> 'email', 'vertragsvorlage_aktiviert', 'vertragsvorlage', p_vorlage_id::text,
          jsonb_build_object('kanal', p_kanal, 'version', v_vorlage.version));
  return jsonb_build_object('vorlage_id', v_vorlage.id, 'version', v_vorlage.version, 'aktiv', true);
end;
$function$;

revoke all on function public.vertragsvorlage_ablegen(text, text, text, bigint, text, text, boolean, text) from public, anon;
revoke all on function public.vertragsvorlage_aktivieren(uuid, text) from public, anon;
grant execute on function public.vertragsvorlage_ablegen(text, text, text, bigint, text, text, boolean, text) to authenticated;
grant execute on function public.vertragsvorlage_aktivieren(uuid, text) to authenticated;

-- ─── 6. Uploads über Claude ─────────────────────────────────────────────────

alter table public.mcp_dokument_uploads add column if not exists ziel text not null default 'dokument';
alter table public.mcp_dokument_uploads add column if not exists dokumentart text;
alter table public.mcp_dokument_uploads add column if not exists mieter_id uuid;
alter table public.mcp_dokument_uploads add column if not exists einheit_id uuid;
alter table public.mcp_dokument_uploads add column if not exists beschreibung text;
alter table public.mcp_dokument_uploads add column if not exists als_aktiv boolean not null default false;
alter table public.mcp_dokument_uploads add column if not exists vorlage_id uuid;
alter table public.mcp_dokument_uploads add column if not exists sha256 text;
alter table public.mcp_dokument_uploads add column if not exists bereits_vorhanden boolean not null default false;
-- Bei einer Dublette wird die eben hochgeladene Kopie nicht gebraucht. Die Function entfernt sie sofort; gelingt das
-- nicht, holt sie der Aufräumlauf (raeumeAuf) über diese Markierung später nach (Review 30.11.2026)
alter table public.mcp_dokument_uploads add column if not exists kopie_verwerfen boolean not null default false;
-- Eine Vorlage hat keine Kategorie
alter table public.mcp_dokument_uploads alter column kategorie drop not null;

alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_mieter_id_fkey;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_mieter_id_fkey
  foreign key (mieter_id) references public.mieter(id) on delete set null;
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_einheit_id_fkey;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_einheit_id_fkey
  foreign key (einheit_id) references public.einheiten(id) on delete set null;
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_vorlage_id_fkey;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_vorlage_id_fkey
  foreign key (vorlage_id) references public.vertragsvorlagen(id) on delete set null;

alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_ziel_check;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_ziel_check check (ziel in ('dokument', 'vorlage'));
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_dokumentart_check;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_dokumentart_check
  check (dokumentart is null or dokumentart in ('entwurf', 'unterschrieben', 'anlage', 'ergaenzend'));
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_sha256_check;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_sha256_check check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$');

-- Bis heute: kein Mietvertrag. Jetzt: Mietvertrag genau mit Dokumentart; Vorlagen ohne Kategorie und ohne Anker
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_kategorie_check;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_kategorie_check check (
  case ziel
    when 'vorlage' then kategorie is null and dokumentart is null
    else kategorie is not null and ((kategorie = 'Mietvertrag') = (dokumentart is not null))
  end
);
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_genau_ein_ziel;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_genau_ein_ziel check (
  num_nonnulls(mietvertrag_id, immobilie_id) = case ziel when 'vorlage' then 0 else 1 end
);
-- Pfade wie supabase/functions/mcp/werkzeuge/hochladen.ts (uploadPfad) und _shared/vertragsdokumente.ts
alter table public.mcp_dokument_uploads drop constraint if exists mcp_dokument_uploads_pfad_check;
alter table public.mcp_dokument_uploads add constraint mcp_dokument_uploads_pfad_check check (
  pfad ~ '^[0-9a-f-]{36}/[0-9]{13}_[a-z0-9]{4,16}\.(pdf|jpg|png|docx|xlsx)$'
  or pfad ~ '^mietvertraege/[0-9a-f-]{36}/(Mietvertrag_unterschrieben|Mietvertrag|Anlage|Ergaenzung)_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}(_[a-z0-9]{4,16})?\.(pdf|jpg|png|docx|xlsx)$'
  or pfad ~ '^objekte/[0-9a-f-]{36}/einheiten/[0-9a-f-]{36}/Mietvertrag_Entwurf_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}_[a-z0-9]{4,16}\.(pdf|jpg|png|docx|xlsx)$'
  or pfad ~ '^vorlagen/mietvertrag/Mietvertragsvorlage_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}_[a-z0-9]{4,16}\.(pdf|docx)$'
);

-- Die alte Fassung ohne Hash (uuid, bigint) weicht der neuen mit Vorgabewert: Die Edge Function von vor dem
-- 30.11.2026 ruft weiter mit zwei benannten Argumenten und landet hier.
drop function if exists public.mcp_dokument_upload_abschliessen(uuid, bigint);

create or replace function public.mcp_dokument_upload_abschliessen(p_upload_id uuid, p_groesse_bytes bigint, p_sha256 text default null)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  v_upload public.mcp_dokument_uploads;
  v_ergebnis jsonb;
  v_vorhanden public.dokumente%rowtype;
  v_dokument uuid;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Dokumente ablegen.';
  end if;

  select * into v_upload from public.mcp_dokument_uploads u where u.id = p_upload_id for update;
  if not found then
    raise exception 'Diesen Upload gibt es nicht. Bitte die upload_id aus dokument_upload_vorbereiten verwenden.';
  end if;

  -- Zweiter Aufruf mit derselben upload_id: dasselbe Ergebnis, nichts Neues
  if v_upload.abgeschlossen_am is not null then
    return jsonb_build_object('dokument_id', v_upload.dokument_id, 'vorlage_id', v_upload.vorlage_id, 'neu', false,
                              'bereits_abgeschlossen', true, 'bereits_vorhanden', v_upload.bereits_vorhanden,
                              'ziel', v_upload.ziel, 'dokumentart', v_upload.dokumentart);
  end if;

  if v_upload.gueltig_bis < now() then
    raise exception 'Die Upload-URL ist abgelaufen. Bitte dokument_upload_vorbereiten erneut aufrufen.';
  end if;
  if p_groesse_bytes is distinct from v_upload.groesse_bytes then
    raise exception 'Die Größe der hochgeladenen Datei passt nicht zur Angabe aus dokument_upload_vorbereiten.';
  end if;
  if p_sha256 is not null and p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Der Inhalts-Hash muss SHA-256 als Hex in Kleinbuchstaben sein (64 Zeichen).';
  end if;

  if v_upload.ziel = 'vorlage' then
    if p_sha256 is null then
      raise exception 'Für eine Vorlage fehlt der Inhalts-Hash.';
    end if;
    v_ergebnis := public.vertragsvorlage_ablegen(v_upload.titel, v_upload.pfad, v_upload.mime_type, v_upload.groesse_bytes,
                                                 p_sha256, v_upload.beschreibung, v_upload.als_aktiv, 'claude');
    update public.mcp_dokument_uploads
       set vorlage_id = (v_ergebnis ->> 'vorlage_id')::uuid, sha256 = p_sha256, abgeschlossen_am = now(),
           bereits_vorhanden = (v_ergebnis ->> 'bereits_vorhanden')::boolean,
           kopie_verwerfen = coalesce((v_ergebnis ->> 'bereits_vorhanden')::boolean, false)
                             and (v_ergebnis ->> 'pfad') is distinct from v_upload.pfad
     where id = v_upload.id;
    return v_ergebnis || jsonb_build_object('ziel', 'vorlage', 'bereits_abgeschlossen', false);
  end if;

  if v_upload.dokumentart is not null then
    v_ergebnis := public.vertragsdokument_ablegen(v_upload.dokumentart, v_upload.pfad, v_upload.titel, v_upload.mime_type,
                                                  v_upload.groesse_bytes, p_sha256, v_upload.mietvertrag_id,
                                                  v_upload.immobilie_id, v_upload.einheit_id, v_upload.mieter_id, 'claude');
    v_dokument := (v_ergebnis ->> 'dokument_id')::uuid;
  else
    -- Allgemeine Dokumente: dieselbe Datei in derselben Kategorie am selben Ort nicht doppelt (Claude wiederholt
    -- einen Upload gern, wenn eine Antwort ausbleibt)
    if p_sha256 is not null then
      select * into v_vorhanden from public.dokumente d
       where d.sha256 = p_sha256 and d.kategorie = v_upload.kategorie and d.dokumentart is null and not d.geloescht
         and d.mietvertrag_id is not distinct from v_upload.mietvertrag_id
         and d.immobilie_id is not distinct from v_upload.immobilie_id
       order by d.hochgeladen_am, d.id limit 1;
    end if;
    if v_vorhanden.id is not null then
      v_dokument := v_vorhanden.id;
      v_ergebnis := jsonb_build_object('dokument_id', v_dokument, 'neu', false, 'bereits_vorhanden', true, 'pfad', v_vorhanden.pfad,
                                       'titel', v_vorhanden.titel, 'mieter_id', v_vorhanden.mieter_id, 'einheit_id', v_vorhanden.einheit_id);
    else
      insert into public.dokumente (pfad, titel, dateityp, groesse_bytes, sha256, mietvertrag_id, immobilie_id, mieter_id,
                                    einheit_id, kategorie, erstellt_von)
      values (v_upload.pfad, v_upload.titel, v_upload.mime_type, v_upload.groesse_bytes, p_sha256, v_upload.mietvertrag_id,
              v_upload.immobilie_id, v_upload.mieter_id, v_upload.einheit_id, v_upload.kategorie, (select auth.uid())::text)
      returning id into v_dokument;
      v_ergebnis := jsonb_build_object('dokument_id', v_dokument, 'neu', true, 'bereits_vorhanden', false, 'pfad', v_upload.pfad,
                                       'titel', v_upload.titel, 'mieter_id', v_upload.mieter_id, 'einheit_id', v_upload.einheit_id);
    end if;
  end if;

  update public.mcp_dokument_uploads
     set dokument_id = v_dokument, sha256 = p_sha256, abgeschlossen_am = now(),
         bereits_vorhanden = coalesce((v_ergebnis ->> 'bereits_vorhanden')::boolean, false),
         kopie_verwerfen = coalesce((v_ergebnis ->> 'bereits_vorhanden')::boolean, false)
                           and (v_ergebnis ->> 'pfad') is distinct from v_upload.pfad
   where id = v_upload.id;

  return v_ergebnis || jsonb_build_object('ziel', 'dokument', 'bereits_abgeschlossen', false);
end;
$function$;

revoke all on function public.mcp_dokument_upload_abschliessen(uuid, bigint, text) from public, anon;
grant execute on function public.mcp_dokument_upload_abschliessen(uuid, bigint, text) to authenticated;

notify pgrst, 'reload schema';
