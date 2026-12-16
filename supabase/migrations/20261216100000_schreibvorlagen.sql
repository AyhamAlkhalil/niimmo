-- Schreibvorlagen (16.12.2026, Nutzer: „Claude hat keine Berechtigung, Vorlagen für Nebenkostenabrechnungen etc. zu
-- erstellen — es gibt dazu noch einige Formatierungsfehler … komplett im Claude-Konnektor hinzufügen“).
--
-- Bis hierher stand der Text jedes Schreibens fest im Code. Jetzt steht er als Vorlage (JSON: Betreff, Anrede,
-- Abschnitte mit Platzhaltern und Bedingungen, Blöcke, Schlusssatz, Gruß, Anlagen, feste Texte, Schalter, bei eigenen
-- Vorlagen Felder) versioniert in dieser Tabelle; der Generator druckt die aktive Fassung. Aufbau und Prüfung:
-- supabase/functions/_shared/schreibvorlage.ts, Kataloge in bkaVorlage.ts und eigenesSchreiben.ts.
--
-- Je Vorlage (schluessel) eine eigene Versionsfolge, wie mietvertrag_gerueste:
--   * höchstens eine aktive Fassung und höchstens ein offener Entwurf je Schlüssel;
--   * aktive und abgelöste Fassungen sind unveränderlich, gelöscht wird nur ein Entwurf;
--   * aktiv wird ein Entwurf nur über schreibvorlage_aktivieren(); eine eigene Vorlage legt
--     schreibvorlage_stilllegen() still (dann hat sie keine aktive Fassung mehr);
--   * Vorlagen fester Art (betriebskostenabrechnung) tragen die Art als Schlüssel; eigene Vorlagen (art = 'eigen')
--     einen freien Schlüssel, der keine feste Art belegt;
--   * Claude braucht das Recht vorlagen_pflegen (ki_rechte), für jeden Schreibvorgang.
-- Den Inhalt prüft die Datenbank nur in der Form; den Text prüfen App und Konnektor vor dem Speichern (pruefeVorlage).

create table if not exists public.schreibvorlagen (
  id            uuid primary key default gen_random_uuid(),
  schluessel    text not null check (schluessel ~ '^[a-z][a-z0-9_]{0,49}$'),
  art           text not null check (art in ('betriebskostenabrechnung', 'eigen')),
  version       integer not null check (version > 0),
  status        text not null default 'entwurf' check (status in ('entwurf', 'aktiv', 'abgeloest')),
  inhalt        jsonb not null check (
                  jsonb_typeof(inhalt) = 'object'
                  and inhalt ->> 'format' = '1'
                  and jsonb_typeof(inhalt -> 'abschnitte') = 'array'
                  and octet_length(inhalt::text) <= 400000
                ),
  name          text generated always as (inhalt ->> 'name') stored,
  notiz         text check (notiz is null or char_length(notiz) <= 2000),
  basis_version integer,
  kanal         text not null default 'app' check (kanal in ('app', 'claude')),
  erstellt_von  uuid default auth.uid(),
  aktiviert_am  timestamptz,
  aktiviert_von uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint schreibvorlagen_version_key unique (schluessel, version),
  constraint schreibvorlagen_aktiviert check ((status = 'entwurf') = (aktiviert_am is null)),
  constraint schreibvorlagen_art_im_inhalt check (inhalt ->> 'art' = art),
  -- Feste Arten heißen wie ihre Art; eigene Vorlagen belegen keinen Schlüssel einer festen oder geplanten Art
  constraint schreibvorlagen_schluessel_zur_art check (
    (art <> 'eigen' and schluessel = art)
    or (art = 'eigen' and schluessel not in ('betriebskostenabrechnung', 'mahnung', 'mieterhoehung', 'kuendigung', 'kuendigungsbestaetigung', 'mietvertrag'))
  )
);

comment on table public.schreibvorlagen is
  'Versionen der Schreibvorlagen (Text der Schreiben als JSON) je Schlüssel. Höchstens eine aktiv, höchstens ein Entwurf je Schlüssel. Format: supabase/functions/_shared/schreibvorlage.ts.';

create unique index if not exists schreibvorlagen_ein_aktives on public.schreibvorlagen (schluessel) where status = 'aktiv';
create unique index if not exists schreibvorlagen_ein_entwurf on public.schreibvorlagen (schluessel) where status = 'entwurf';

alter table public.schreibvorlagen enable row level security;

drop policy if exists "Admins lesen Schreibvorlagen" on public.schreibvorlagen;
create policy "Admins lesen Schreibvorlagen"
  on public.schreibvorlagen for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists "Admins legen Vorlagenentwuerfe an" on public.schreibvorlagen;
create policy "Admins legen Vorlagenentwuerfe an"
  on public.schreibvorlagen for insert to authenticated
  with check (public.is_admin((select auth.uid())) and status = 'entwurf');
drop policy if exists "Admins aendern Vorlagenentwuerfe" on public.schreibvorlagen;
create policy "Admins aendern Vorlagenentwuerfe"
  on public.schreibvorlagen for update to authenticated
  using (public.is_admin((select auth.uid())) and status = 'entwurf')
  with check (public.is_admin((select auth.uid())) and status = 'entwurf');
drop policy if exists "Admins verwerfen Vorlagenentwuerfe" on public.schreibvorlagen;
create policy "Admins verwerfen Vorlagenentwuerfe"
  on public.schreibvorlagen for delete to authenticated
  using (public.is_admin((select auth.uid())) and status = 'entwurf');

drop trigger if exists schreibvorlagen_updated_at on public.schreibvorlagen;
create trigger schreibvorlagen_updated_at before update on public.schreibvorlagen
  for each row execute function public.setze_updated_at_spalte();

-- Versionsnummer je Schlüssel vergibt die Datenbank (unter Sperre); festgeschriebene Fassungen bleiben, wie sie sind.
-- Übergänge entwurf → aktiv und aktiv → abgeloest nur aus den RPCs unten (Schalter niimmo.schreibvorlage_aktivieren).
create or replace function public.schreibvorlagen_regeln()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('schreibvorlagen:' || new.schluessel));
    -- Woher der Entwurf kommt, sagt das Token, nicht der Aufrufer
    new.kanal := case when public.ki_zugriff() then 'claude' else 'app' end;
    new.version := coalesce((select max(version) from public.schreibvorlagen where schluessel = new.schluessel), 0) + 1;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'entwurf' then
      raise exception 'Version % der Vorlage „%“ ist festgeschrieben und bleibt stehen. Verworfen werden kann nur ein Entwurf.', old.version, old.schluessel;
    end if;
    return old;
  end if;
  if new.version <> old.version or new.id <> old.id or new.created_at <> old.created_at
     or new.schluessel <> old.schluessel or new.art <> old.art
     or new.erstellt_von is distinct from old.erstellt_von then
    raise exception 'Schlüssel, Art, Version, Kennung und Herkunft einer Vorlage ändern sich nicht.';
  end if;
  if old.status = 'entwurf' and new.status = 'entwurf' then
    return new;
  end if;
  if coalesce(current_setting('niimmo.schreibvorlage_aktivieren', true), '') = 'an'
     and new.inhalt is not distinct from old.inhalt then
    if old.status = 'entwurf' and new.status = 'aktiv' then
      return new;
    end if;
    if old.status = 'aktiv' and new.status = 'abgeloest' and new.notiz is not distinct from old.notiz then
      return new;
    end if;
  end if;
  raise exception 'Version % der Vorlage „%“ (%) ist festgeschrieben. Änderungen gehen über einen neuen Entwurf.', old.version, old.schluessel, old.status;
end;
$function$;

drop trigger if exists schreibvorlagen_regeln on public.schreibvorlagen;
create trigger schreibvorlagen_regeln before insert or update or delete on public.schreibvorlagen
  for each row execute function public.schreibvorlagen_regeln();

create or replace function public.schreibvorlagen_ki_recht()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if public.ki_zugriff() and not public.hat_ki_recht('vorlagen_pflegen') then
    raise exception '%', public.ki_recht_meldung('vorlagen_pflegen');
  end if;
  return coalesce(new, old);
end;
$function$;

drop trigger if exists schreibvorlagen_ki_recht on public.schreibvorlagen;
create trigger schreibvorlagen_ki_recht before insert or update or delete on public.schreibvorlagen
  for each row execute function public.schreibvorlagen_ki_recht();

-- Den Entwurf einer Vorlage aktivieren. security definer, weil RLS nur Entwürfe ändern lässt; Rolle, Recht für Claude
-- und Übergänge prüfen Funktion und Regel-Trigger. p_version und p_stand (updated_at aus der Vorschau) schützen davor,
-- einen Entwurf zu aktivieren, der seit der Vorschau gewechselt oder sich geändert hat. Den Kanal sagt das Token.
create or replace function public.schreibvorlage_aktivieren(p_schluessel text, p_version integer, p_stand timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_entwurf public.schreibvorlagen%rowtype;
  v_vorher integer;
  v_kanal text := case when public.ki_zugriff() then 'claude' else 'app' end;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Schreibvorlagen aktivieren.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht('vorlagen_pflegen') then
    raise exception '%', public.ki_recht_meldung('vorlagen_pflegen');
  end if;

  perform pg_advisory_xact_lock(hashtext('schreibvorlagen:' || coalesce(p_schluessel, '')));
  select * into v_entwurf from public.schreibvorlagen where schluessel = p_schluessel and status = 'entwurf' for update;
  if not found then
    raise exception 'Die Vorlage „%“ hat keinen offenen Entwurf.', p_schluessel;
  end if;
  if p_version is distinct from v_entwurf.version then
    raise exception 'Der offene Entwurf ist Version %, nicht %. Bitte die Vorschau erneut ansehen.', v_entwurf.version, p_version;
  end if;
  if p_stand is distinct from v_entwurf.updated_at then
    raise exception 'Der Entwurf (Version %) wurde nach der Vorschau noch geändert. Bitte die Vorschau erneut ansehen.', v_entwurf.version;
  end if;

  perform set_config('niimmo.schreibvorlage_aktivieren', 'an', true);
  update public.schreibvorlagen set status = 'abgeloest' where schluessel = p_schluessel and status = 'aktiv' returning version into v_vorher;
  update public.schreibvorlagen
     set status = 'aktiv', aktiviert_am = now(), aktiviert_von = (select auth.uid())
   where id = v_entwurf.id;
  perform set_config('niimmo.schreibvorlage_aktivieren', '', true);

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values ((select auth.uid()), (select auth.jwt()) ->> 'email', 'schreibvorlage_aktiviert', 'schreibvorlage',
          v_entwurf.id::text, jsonb_build_object('kanal', v_kanal, 'schluessel', p_schluessel, 'version', v_entwurf.version, 'abgeloest', v_vorher));

  return jsonb_build_object('vorlage_id', v_entwurf.id, 'schluessel', p_schluessel, 'version', v_entwurf.version, 'abgeloest', v_vorher);
end;
$function$;

-- Eine eigene Vorlage stilllegen: Die aktive Fassung wird abgelöst, ohne Nachfolger; aus ihr entsteht kein Schreiben
-- mehr. Wieder in Gebrauch kommt sie über einen neuen Entwurf. Vorlagen fester Art lassen sich nicht stilllegen.
create or replace function public.schreibvorlage_stilllegen(p_schluessel text, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_aktiv public.schreibvorlagen%rowtype;
  v_kanal text := case when public.ki_zugriff() then 'claude' else 'app' end;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur die Verwaltung darf Schreibvorlagen stilllegen.';
  end if;
  if public.ki_zugriff() and not public.hat_ki_recht('vorlagen_pflegen') then
    raise exception '%', public.ki_recht_meldung('vorlagen_pflegen');
  end if;

  perform pg_advisory_xact_lock(hashtext('schreibvorlagen:' || coalesce(p_schluessel, '')));
  select * into v_aktiv from public.schreibvorlagen where schluessel = p_schluessel and status = 'aktiv' for update;
  if not found then
    raise exception 'Die Vorlage „%“ hat keine aktive Fassung.', p_schluessel;
  end if;
  if p_version is distinct from v_aktiv.version then
    raise exception 'Aktiv ist Version % der Vorlage „%“, nicht %.', v_aktiv.version, p_schluessel, p_version;
  end if;
  if v_aktiv.art <> 'eigen' then
    raise exception 'Die Vorlage „%“ gehört zu einem festen Schreiben und bleibt aktiv. Ändern geht über einen neuen Entwurf.', p_schluessel;
  end if;

  perform set_config('niimmo.schreibvorlage_aktivieren', 'an', true);
  update public.schreibvorlagen set status = 'abgeloest' where id = v_aktiv.id;
  perform set_config('niimmo.schreibvorlage_aktivieren', '', true);

  insert into public.activity_logs (user_id, user_email, action, entity_type, entity_id, details)
  values ((select auth.uid()), (select auth.jwt()) ->> 'email', 'schreibvorlage_stillgelegt', 'schreibvorlage',
          v_aktiv.id::text, jsonb_build_object('kanal', v_kanal, 'schluessel', p_schluessel, 'version', v_aktiv.version));

  return jsonb_build_object('vorlage_id', v_aktiv.id, 'schluessel', p_schluessel, 'version', v_aktiv.version);
end;
$function$;

revoke all on function public.schreibvorlage_aktivieren(text, integer, timestamptz) from public, anon;
grant execute on function public.schreibvorlage_aktivieren(text, integer, timestamptz) to authenticated;
revoke all on function public.schreibvorlage_stilllegen(text, integer) from public, anon;
grant execute on function public.schreibvorlage_stilllegen(text, integer) to authenticated;
revoke all on function public.schreibvorlagen_regeln() from public, anon, authenticated;
revoke all on function public.schreibvorlagen_ki_recht() from public, anon, authenticated;

-- Startfassung der Betriebskostenabrechnung als Version 1, aktiv (nur wenn es sie noch nicht gibt). Inhalt =
-- BKA_STARTVORLAGE in supabase/functions/_shared/bkaVorlage.ts (ein Test vergleicht beide).
insert into public.schreibvorlagen (schluessel, art, status, inhalt, notiz, kanal, erstellt_von, aktiviert_am)
select 'betriebskostenabrechnung', 'betriebskostenabrechnung', 'aktiv', $vorlage${"format":1,"art":"betriebskostenabrechnung","name":"Betriebskostenabrechnung","beschreibung":"Anschreiben der jährlichen Betriebskostenabrechnung an einen Mieter, mit Kostenübersicht; Gesamtaufstellung und Einzelabrechnung als Anlagen.","betreff":"Betriebskostenabrechnung {{jahr}} – {{objekt_adresse}}, {{einheit}}","anrede":"Sehr geehrte Damen und Herren,","abschnitte":[{"id":"einleitung","text":"anbei erhalten Sie die Betriebskostenabrechnung {{jahr}} für {{mietobjekt}} {{objekt_adresse}}, {{einheit}} (Abrechnungszeitraum {{zeitraum_von}} bis {{zeitraum_bis}}{{#unterjaehrig}}, Ihre Nutzung {{nutzung_von}} bis {{nutzung_bis}}{{/unterjaehrig}}). Sie ergibt:"},{"id":"kosten","block":"kostenuebersicht"},{"id":"zahlung","text":"{{#nachzahlung_voll}}Bitte überweisen Sie die Nachzahlung von {{nachzahlung}} bis spätestens {{zahlungsfrist}} auf das bekannte Mietkonto.{{/nachzahlung_voll}}{{#nachzahlung_teilweise}}Die Abrechnung weist eine Nachzahlung von {{nachzahlung}} aus. Wir fordern davon nur {{gefordert}}{{#forderung_hinweis}} ({{forderung_hinweis}}){{/forderung_hinweis}} und bitten um Ausgleich bis spätestens {{zahlungsfrist}} auf das bekannte Mietkonto.{{/nachzahlung_teilweise}}{{#nachzahlung_entfaellt}}Die Abrechnung weist eine Nachzahlung von {{nachzahlung}} aus. Diese machen wir nicht geltend{{#forderung_hinweis}} ({{forderung_hinweis}}){{/forderung_hinweis}}.{{/nachzahlung_entfaellt}}{{#guthaben}}Das Guthaben von {{guthaben}} überweisen wir Ihnen umgehend.{{/guthaben}}{{#ausgeglichen}}Kosten und Vorauszahlungen gleichen sich aus, es ergibt sich kein Saldo.{{/ausgeglichen}}"},{"id":"zusatz","text":"{{zusatztext}}","wenn":"zusatztext"}],"schlusssatz":"Die Belege können Sie nach Terminvereinbarung bei uns einsehen. Für Rückfragen stehen wir Ihnen gerne zur Verfügung.","anlagen":["Gesamtaufstellung der Betriebskosten {{jahr}}","Einzelabrechnung {{jahr}}"],"texte":{"hinweis_gesamtaufstellung":"Jahresübergreifende Rechnungen (z. B. Heizperioden) sind zeitanteilig mit dem auf diesen Abrechnungszeitraum entfallenden Anteil berücksichtigt.","fussnote_einzelabrechnung":"{{#wohnraum}}Umlage nach § 2 Betriebskostenverordnung. {{/wohnraum}}{{#gewerbe}}Umlage nach den Vereinbarungen des Mietvertrags. {{/gewerbe}}Der Verteilerschlüssel ist je Kostenart in der Spalte „Verteil.“ ausgewiesen; bei unterjährigem Nutzungswechsel erfolgt die Umlage zeitanteilig. {{#gutschriften}}Gutschriften der Versorger sind in „Betrag ges.“ bereits abgezogen; die Gesamtaufstellung weist sie je Kostenart aus. {{/gutschriften}}{{#wohnraum}}Gemäß § 556 BGB haben Sie das Recht, die Belege einzusehen. Einwendungen sind innerhalb von 12 Monaten nach Zugang dieser Abrechnung geltend zu machen (§ 556 Abs. 3 BGB).{{/wohnraum}}{{#gewerbe}}Die Belege können Sie nach Terminvereinbarung einsehen.{{/gewerbe}}"},"einstellungen":{"gesamtaufstellung":true,"alle_kostenarten":false,"einzelabrechnung":true}}$vorlage$::jsonb,
       'Startfassung: Briefbogen der Kundenvorlage, Kostenübersicht im Brief, Gewerbe ohne § 556 BGB.', 'app', null, now()
where not exists (select 1 from public.schreibvorlagen where schluessel = 'betriebskostenabrechnung');
