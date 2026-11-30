-- 30.11.2026 (Abnahmeprüfung, Befunde 3.1 und 3.2): Sollstellung für nachträglich erfasste, schon beendete
-- Verträge und für von Hand vorab angelegte Monatsmieten.
--
-- 1. mietforderungen_nachholen stellte nur Verträge mit Status aktiv oder gekündigt soll. Ein Vertrag, dessen
--    Ende beim Erfassen schon zurückliegt (Direkterfassung „Bestehenden Vertrag erfassen“ oder Vermietung mit
--    vergangenem Ende), steht nach dem Trigger auto_set_beendet_status aber sofort auf „beendet“ — er bekam keine
--    einzige Forderung. Beginn 01.03.2025, Ende 31.08.2026: 0 statt 18 Monatsmieten, die Meldung sagte trotzdem
--    „erfolgreich erstellt“, und seine Zahlungen wurden zu Guthaben. Jetzt gilt auch ein beendeter Vertrag bis zu
--    seinem Ende (frühestens ab 01/2025, anteilig, Staffel und sollstellung_monate wie bisher). Ohne Ende stellt
--    ein beendeter Vertrag weiter nichts soll — wie Teil B in update_forderungen_on_rent_change.
--
-- 2. Eine von Hand für einen künftigen Monat angelegte Monatsmiete (CreateForderungModal, MCP forderung_anlegen,
--    Typ „Miete“, z. B. eine geminderte Dezembermiete von 450 €) stand am Monatsersten neben der automatischen
--    Miete (650 €): generate_monthly_mietforderungen überspringt nur bei gleichem Betrag. Der Mieter hatte 650 €
--    falschen Rückstand. Jetzt trägt ein Trigger den Monat beim Anlegen in sollstellung_monate ein — die
--    Sollstellung legt für ihn dann keine zweite Miete an (sie bleibt unverändert, siehe Umsetzer R1). Vergangene
--    Monate bleiben außen vor: Dort hat die Sollstellung schon entschieden, und mietforderungen_nachholen prüft für
--    sie ohnehin, ob eine Miete steht. Eine Rücklastschriftgebühr (ruecklastschrift_am gesetzt) ist keine
--    Monatsmiete und merkt nichts vor — sonst entfiele die Miete eines Monats mit Rücklastschrift. Ebenso eine
--    Forderung über 0 € oder darunter (Gutschrift, Minderung als negative Miete): Sie ersetzt die Monatsmiete nicht,
--    sonst unterdrückte eine Gutschrift von −100 € die ganze Dezembermiete (Review 30.11.2026, M1).
--
-- 3. Wird die Handforderung wieder gelöscht, entfällt ihr Vermerk, solange der Monat nicht vor dem laufenden liegt
--    und keine andere Monatsmiete über 0 € übrig ist — sonst bekäme der Monat nie eine Miete (Review 30.11.2026,
--    M2). Dafür merkt sich sollstellung_monate die Herkunft: „sollstellung“ (Vorgabe, alle bisherigen Einträge und
--    alle Funktionen, die nur mietvertrag_id und sollmonat schreiben: generate_monthly_mietforderungen,
--    mietforderungen_nachholen, update_forderungen_on_rent_change) oder „handforderung“ (nur dieser Trigger).
--    Entfernt wird nur ein Vermerk mit Herkunft „handforderung“: Eine gelöschte Sollstellungsmiete bleibt gelöscht,
--    wie seit 27.10.2026 (Migration 20261027130000). Damit das hält, merkt der Einfüge-Trigger Forderungen, die eine
--    dieser drei Funktionen selbst anlegt, nicht vor (Aufrufkette per pg_context) — sie vermerken den Monat danach
--    selbst mit Herkunft „sollstellung“.
--
-- Wichtig für jede Funktion, die sollstellung_monate beschreibt: Einträge immer mit „on conflict do nothing“, denn
-- der Monat kann durch diesen Trigger schon vermerkt sein.

alter table public.sollstellung_monate
  add column if not exists herkunft text not null default 'sollstellung';

alter table public.sollstellung_monate drop constraint if exists sollstellung_monate_herkunft_check;
alter table public.sollstellung_monate
  add constraint sollstellung_monate_herkunft_check check (herkunft in ('sollstellung', 'handforderung'));

comment on column public.sollstellung_monate.herkunft is
  'sollstellung: von Sollstellung, Nachholen oder Vertragsänderung vermerkt; handforderung: von einer vorab angelegten Monatsmiete (Trigger handforderung_sollmonat_vormerken), entfällt mit ihr.';

create or replace function public.mietforderungen_nachholen(p_mietvertrag_id uuid)
 returns integer
 language plpgsql
 set search_path to ''
as $function$
declare
  v_vertrag   record;
  v_monat     date;
  v_bis       date;
  v_ende      date;
  v_betrag    numeric;
  v_kalt      numeric;
  v_tage      int;
  v_von_tag   int;
  v_bis_tag   int;
  v_angelegt  int := 0;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur Admins duerfen Forderungen anlegen';
  end if;

  select id, kaltmiete, betriebskosten, start_datum, ende_datum, kuendigungsdatum, status,
         mietanpassung_art, staffelplan
    into v_vertrag
    from public.mietvertrag
   where id = p_mietvertrag_id;

  if not found then
    raise exception 'Mietvertrag % nicht gefunden', p_mietvertrag_id;
  end if;

  -- Vertragsende wie getVertragsende() im Frontend
  v_ende  := coalesce(v_vertrag.ende_datum, v_vertrag.kuendigungsdatum);

  -- Abnahmeprüfung 30.11.2026 (3.1): auch „beendet“, sonst bekam ein nachträglich erfasster Vertrag mit
  -- vergangenem Ende keine Forderung. Ein beendeter Vertrag ohne Ende hat keine Laufzeit, die sich stellen ließe.
  if v_vertrag.start_datum is null
     or v_vertrag.status::text not in ('aktiv', 'gekuendigt', 'beendet')
     or (v_vertrag.status::text = 'beendet' and v_ende is null) then
    return 0;
  end if;

  -- Frühestens ab Beginn der Buchhaltung in dieser Datenbank (Migration 20261028130000)
  v_monat := greatest(date_trunc('month', v_vertrag.start_datum)::date, date '2025-01-01');
  v_bis   := date_trunc('month', public.heute_berlin())::date;
  if v_ende is not null then
    v_bis := least(v_bis, date_trunc('month', v_ende)::date);
  end if;

  while v_monat <= v_bis loop
    -- Schon sollgestellt: nicht noch einmal (gelöschte oder geminderte Forderung bleibt so)
    if exists (
      select 1 from public.sollstellung_monate sm
       where sm.mietvertrag_id = v_vertrag.id
         and sm.sollmonat = v_monat
    ) then
      v_monat := (v_monat + interval '1 month')::date;
      continue;
    end if;

    -- Staffel: die Stufe, die in diesem Monat gilt (vom Monat ihres gueltig_ab an, wie
    -- staffelmieten_anwenden). kaltmiete ist beim Aktivieren noch die Anfangsmiete.
    v_kalt := v_vertrag.kaltmiete;
    if v_vertrag.mietanpassung_art::text = 'staffel' then
      select st.kaltmiete into v_kalt
        from public.staffelstufen(v_vertrag.staffelplan) st
       where st.gueltig_ab <= (v_monat + interval '1 month' - interval '1 day')::date
       order by st.gueltig_ab desc
       limit 1;
      v_kalt := coalesce(v_kalt, v_vertrag.kaltmiete);
    end if;

    v_betrag := coalesce(v_kalt, 0) + coalesce(v_vertrag.betriebskosten, 0);

    -- Anteilig im Start- und im Endmonat (taggenau)
    v_tage    := extract(day from (v_monat + interval '1 month' - interval '1 day'))::int;
    v_von_tag := 1;
    v_bis_tag := v_tage;
    if v_monat = date_trunc('month', v_vertrag.start_datum)::date then
      v_von_tag := extract(day from v_vertrag.start_datum)::int;
    end if;
    if v_ende is not null and v_monat = date_trunc('month', v_ende)::date then
      v_bis_tag := extract(day from v_ende)::int;
    end if;
    if v_von_tag > 1 or v_bis_tag < v_tage then
      v_betrag := round((v_betrag / v_tage::numeric) * greatest(v_bis_tag - v_von_tag + 1, 0), 2);
    end if;

    if not exists (
      select 1 from public.mietforderungen
       where mietvertrag_id = v_vertrag.id
         and sollmonat = v_monat
         and coalesce(typ, 'Miete') = 'Miete'
         and ruecklastschrift_am is null  -- eine Rücklastschriftgebühr ist keine Monatsmiete (30.10.2026, L4)
    ) then
      insert into public.mietforderungen (mietvertrag_id, sollmonat, sollbetrag)
      values (v_vertrag.id, v_monat, v_betrag);
      v_angelegt := v_angelegt + 1;
    end if;

    insert into public.sollstellung_monate (mietvertrag_id, sollmonat)
    values (v_vertrag.id, v_monat)
    on conflict do nothing;

    v_monat := (v_monat + interval '1 month')::date;
  end loop;

  return v_angelegt;
end;
$function$;

revoke execute on function public.mietforderungen_nachholen(uuid) from public, anon;

-- Läuft mit den Rechten des Anlegenden wie mietforderungen_nachholen: Monatsmieten legen nur Admins an (RLS auf
-- mietforderungen), und dieselben dürfen in sollstellung_monate eintragen. Cron und Service-Role umgehen RLS.
create or replace function public.handforderung_sollmonat_vormerken()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare
  v_aufruf text;
begin
  if new.mietvertrag_id is null
     or new.sollmonat is null
     or coalesce(new.typ, 'Miete') <> 'Miete'
     or new.ruecklastschrift_am is not null
     or coalesce(new.sollbetrag, 0) <= 0  -- Gutschrift/Minderung ersetzt die Monatsmiete nicht (M1)
     or date_trunc('month', new.sollmonat)::date < date_trunc('month', public.heute_berlin())::date then
    return null;
  end if;

  -- Monatsmieten der Sollstellung selbst sind keine Handforderung: Sie legen die Forderung an und vermerken den
  -- Monat danach mit Herkunft „sollstellung“. Merkte dieser Trigger sie vorher als „handforderung“, gäbe das Löschen
  -- einer Sollstellungsmiete den Monat frei und der nächste Lauf legte sie neu an (Rollback-Test 30.11.2026).
  get diagnostics v_aufruf = pg_context;
  if v_aufruf ~ '(generate_monthly_mietforderungen|mietforderungen_nachholen|update_forderungen_on_rent_change)\(' then
    return null;
  end if;

  -- Steht der Monat schon (Sollstellung oder Nachholen), bleibt dessen Herkunft
  insert into public.sollstellung_monate (mietvertrag_id, sollmonat, herkunft)
  values (new.mietvertrag_id, date_trunc('month', new.sollmonat)::date, 'handforderung')
  on conflict do nothing;

  return null;
end;
$function$;

revoke execute on function public.handforderung_sollmonat_vormerken() from public, anon;

drop trigger if exists handforderung_sollmonat_vormerken on public.mietforderungen;
create trigger handforderung_sollmonat_vormerken
  after insert on public.mietforderungen
  for each row execute function public.handforderung_sollmonat_vormerken();

-- Security Definer: sollstellung_monate hat für die App bewusst keine Lösch-Policy. Die Funktion löscht nur den einen
-- Vermerk mit Herkunft „handforderung“ zu einer eben gelöschten Forderung, die der Löschende sehen durfte.
create or replace function public.handforderung_sollmonat_freigeben()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_monat date;
begin
  if old.mietvertrag_id is null
     or old.sollmonat is null
     or coalesce(old.typ, 'Miete') <> 'Miete'
     or old.ruecklastschrift_am is not null then
    return null;
  end if;

  v_monat := date_trunc('month', old.sollmonat)::date;
  if v_monat < date_trunc('month', public.heute_berlin())::date then
    return null;
  end if;

  -- Eine andere Monatsmiete des Monats trägt den Vermerk weiter
  if exists (
    select 1 from public.mietforderungen f
     where f.mietvertrag_id = old.mietvertrag_id
       and date_trunc('month', f.sollmonat)::date = v_monat
       and coalesce(f.typ, 'Miete') = 'Miete'
       and f.ruecklastschrift_am is null
       and coalesce(f.sollbetrag, 0) > 0
  ) then
    return null;
  end if;

  delete from public.sollstellung_monate
   where mietvertrag_id = old.mietvertrag_id
     and sollmonat = v_monat
     and herkunft = 'handforderung';

  return null;
end;
$function$;

revoke execute on function public.handforderung_sollmonat_freigeben() from public, anon;

drop trigger if exists handforderung_sollmonat_freigeben on public.mietforderungen;
create trigger handforderung_sollmonat_freigeben
  after delete on public.mietforderungen
  for each row execute function public.handforderung_sollmonat_freigeben();

notify pgrst, 'reload schema';
