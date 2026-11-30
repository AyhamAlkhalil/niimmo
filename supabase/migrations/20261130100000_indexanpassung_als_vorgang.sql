-- 30.11.2026: Indexanpassung nach § 557b BGB als Erhöhungsvorgang (Indexmiete-Rechner in der App).
--
-- Bis dahin rechnete der Kunde Indexmieten von Hand und trug die neue Miete in der Vertragsbearbeitung ein; die
-- Datenbank lehnte jeden Vorgang an einem Vertrag mit mietanpassung_art = 'index' ab (STAFFEL_ODER_INDEX). Jetzt:
-- - begruendungsart 'index' mit den beiden Indexständen am Vorgang. Die nächste Anpassung rechnet vom neuen Stand
--   der letzten (utils/indexmiete.ts, indexBasisVorschlag); mietvertrag.index_basis_* bleibt der Stand bei
--   Vertragsschluss.
-- - Die Datenbank sichert die beiden harten Regeln: höchstens im Verhältnis der Indexstände (§ 557b Abs. 1 BGB) und
--   frühestens ab Beginn des übernächsten Monats nach Zugang (Abs. 3 Satz 3; verlangt_am ist der Zugang).
--   Die Jahresfrist (Abs. 2) prüft die App, wie die Sperrfrist des § 558.
-- - An einem Indexvertrag ist nur noch die Indexanpassung möglich, an einem Staffelvertrag weiter nichts. Verträge
--   mit 'keine' tragen in der Vorlage des Kunden die Indexklausel (§ 5 Ziff. 1.3) und dürfen beides.
-- Sonst unverändert gegenüber der Live-Fassung vom 30.11.2026 (pg_get_functiondef).

alter table public.mieterhoehungen
  add column index_alt_monat date,
  add column index_alt_wert  numeric,
  add column index_neu_monat date,
  add column index_neu_wert  numeric;

comment on column public.mieterhoehungen.index_alt_monat is
  'Indexanpassung (§ 557b BGB): Monat des Indexstands der letzten Mietfestsetzung (Monatserster)';
comment on column public.mieterhoehungen.index_alt_wert is
  'Indexanpassung: VPI-Stand dieses Monats';
comment on column public.mieterhoehungen.index_neu_monat is
  'Indexanpassung: Monat des neuen Indexstands (Monatserster); Basis der nächsten Anpassung';
comment on column public.mieterhoehungen.index_neu_wert is
  'Indexanpassung: VPI-Stand dieses Monats';

alter table public.mieterhoehungen drop constraint mieterhoehungen_begruendungsart_bekannt;
alter table public.mieterhoehungen add constraint mieterhoehungen_begruendungsart_bekannt
  check (begruendungsart = any (array['mietspiegel', 'mietdatenbank', 'gutachten', 'vergleichswohnungen', 'vereinbarung', 'index']));

alter table public.mieterhoehungen add constraint mieterhoehungen_index_angaben check (
  case when begruendungsart = 'index' then
        index_alt_monat is not null and index_neu_monat is not null
    and index_alt_wert > 0 and index_neu_wert > 0
    and index_alt_monat = date_trunc('month', index_alt_monat::timestamp)::date
    and index_neu_monat = date_trunc('month', index_neu_monat::timestamp)::date
    and index_neu_monat > index_alt_monat
    -- § 557b Abs. 1 BGB: höchstens im Verhältnis der Indexstände (weniger ist immer erlaubt)
    and neue_kaltmiete * index_alt_wert <= alte_kaltmiete * index_neu_wert
    -- § 557b Abs. 3 Satz 3 BGB: ab Beginn des übernächsten Monats nach Zugang der Erklärung
    and wirksam_ab >= (date_trunc('month', verlangt_am::timestamp) + interval '2 months')::date
  else num_nonnulls(index_alt_monat, index_alt_wert, index_neu_monat, index_neu_wert) = 0
  end
);

-- Die Prüfung kennt jetzt die Begründungsart; die alte Fassung mit drei Argumenten entfällt
drop function public.mieterhoehung_zustimmung_pruefen(uuid, date, uuid);

CREATE FUNCTION public.mieterhoehung_zustimmung_pruefen(p_mietvertrag_id uuid, p_wirksam_ab date, p_id uuid, p_begruendungsart text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_mv record;
begin
  select mietanpassung_art, coalesce(ende_datum, kuendigungsdatum) as vertragsende
    into v_mv
    from public.mietvertrag
   where id = p_mietvertrag_id;
  if not found then
    raise exception 'Mietvertrag nicht gefunden' using hint = 'NICHT_GEFUNDEN';
  end if;
  -- §§ 557a Abs. 2, 557b Abs. 2 BGB: neben Staffel- und Indexmiete keine Erhöhung nach § 558; bei der Indexmiete
  -- nur die Anpassung an den Index (seit 30.11.2026)
  if v_mv.mietanpassung_art::text = 'staffel'
     or (v_mv.mietanpassung_art::text = 'index' and p_begruendungsart is distinct from 'index') then
    raise exception 'Der Vertrag hat eine Staffel- oder Indexmiete' using hint = 'STAFFEL_ODER_INDEX';
  end if;
  -- Vertragsende wie getVertragsende() im Frontend
  if v_mv.vertragsende is not null and v_mv.vertragsende < p_wirksam_ab then
    raise exception 'Der Vertrag endet vor dem Wirksamwerden' using hint = 'VERTRAG_ENDET_VORHER';
  end if;
  -- Statt des rohen Unique-Verstoßes (mieterhoehungen_eine_vereinbarte_je_vertrag) eine klare Meldung
  if exists (
    select 1 from public.mieterhoehungen
     where mietvertrag_id = p_mietvertrag_id
       and status = 'zugestimmt'
       and id is distinct from p_id
  ) then
    raise exception 'Fuer diesen Vertrag ist schon eine Erhoehung vereinbart' using hint = 'SCHON_VEREINBART';
  end if;
end;
$function$;

-- Wie die alte Fassung nur für den Eigentümer (aufgerufen aus Funktionen mit security definer)
revoke all on function public.mieterhoehung_zustimmung_pruefen(uuid, date, uuid, text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mieterhoehung_zustimmen(p_mieterhoehung_id uuid, p_trotz_abweichung boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mh public.mieterhoehungen%rowtype;
  v_n  int;
begin
  if not public.is_admin((select auth.uid())) then
    raise exception 'Nur Admins duerfen Zustimmungen erfassen' using hint = 'NUR_ADMIN';
  end if;
  select * into v_mh from public.mieterhoehungen where id = p_mieterhoehung_id for update;
  if not found then
    raise exception 'Das Verlangen wurde nicht gefunden' using hint = 'NICHT_GEFUNDEN';
  end if;
  if v_mh.status <> 'verlangt' then
    raise exception 'Das Verlangen ist nicht mehr offen' using hint = 'NICHT_OFFEN';
  end if;
  -- Schon vereinbart, Staffel/Index, Vertragsende vor wirksam_ab: vor dem Update ablehnen
  perform public.mieterhoehung_zustimmung_pruefen(v_mh.mietvertrag_id, v_mh.wirksam_ab, v_mh.id, v_mh.begruendungsart);

  -- Kalendertag der Erfassung in deutscher Zeit (nur festgehalten, keine Fristgrenze)
  update public.mieterhoehungen
     set status = 'zugestimmt',
         zugestimmt_am = (now() at time zone 'Europe/Berlin')::date
   where id = v_mh.id;

  if v_mh.wirksam_ab <= public.heute_berlin() then
    v_n := public.mieterhoehung_anwenden_intern(v_mh.id, p_trotz_abweichung);
  end if;

  return jsonb_build_object(
    'status', case when v_n is null then 'zugestimmt' else 'wirksam' end,
    'wirksam_ab', v_mh.wirksam_ab,
    'nachberechnete_monate', coalesce(v_n, 0)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.mieterhoehung_anwenden_intern(p_id uuid, p_trotz_abweichung boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_mh       public.mieterhoehungen%rowtype;
  v_mv       record;
  v_ende     date;
  v_bk       numeric;
  v_schon    boolean;
  v_alt_ges  numeric;
  v_neu_ges  numeric;
  v_f        record;
  v_alt      numeric;
  v_neu      numeric;
  v_n        int := 0;
begin
  select * into v_mh from public.mieterhoehungen where id = p_id for update;
  if not found then
    raise exception 'Mieterhoehung % nicht gefunden', p_id using hint = 'NICHT_GEFUNDEN';
  end if;
  if v_mh.status <> 'zugestimmt' then
    raise exception 'Mieterhoehung % steht auf %, nicht auf zugestimmt', p_id, v_mh.status
      using hint = 'NICHT_ZUGESTIMMT';
  end if;
  -- Dasselbe „heute“ wie update_forderungen_on_rent_change, seit 30.10.2026 für beide deutsche Zeit
  -- (heute_berlin). Mit verschiedenen zöge der Trigger kurz nach Mitternacht am Monatsersten den Vormonat nach.
  if v_mh.wirksam_ab > public.heute_berlin() then
    raise exception 'Mieterhoehung % wird erst am % wirksam', p_id, v_mh.wirksam_ab
      using hint = 'NOCH_NICHT_WIRKSAM';
  end if;

  select id, kaltmiete, betriebskosten, start_datum, ende_datum, kuendigungsdatum, mietanpassung_art
    into v_mv
    from public.mietvertrag
   where id = v_mh.mietvertrag_id
     for update;
  if not found then
    raise exception 'Mietvertrag zur Mieterhoehung % nicht gefunden', p_id using hint = 'NICHT_GEFUNDEN';
  end if;
  -- §§ 557a Abs. 2, 557b Abs. 2 BGB: neben Staffel- und Indexmiete keine Erhöhung nach § 558; bei der Indexmiete
  -- nur die Anpassung an den Index (seit 30.11.2026)
  if v_mv.mietanpassung_art::text = 'staffel'
     or (v_mv.mietanpassung_art::text = 'index' and v_mh.begruendungsart <> 'index') then
    raise exception 'Der Vertrag hat eine Staffel- oder Indexmiete' using hint = 'STAFFEL_ODER_INDEX';
  end if;
  -- Vertragsende wie getVertragsende() im Frontend
  v_ende := coalesce(v_mv.ende_datum, v_mv.kuendigungsdatum);
  if v_ende is not null and v_ende < v_mh.wirksam_ab then
    raise exception 'Der Vertrag endet vor dem Wirksamwerden' using hint = 'VERTRAG_ENDET_VORHER';
  end if;

  -- Betriebskosten nur, wenn das Verlangen sie ändert: Eine Anpassung der Vorauszahlung seit dem
  -- Verlangen (§ 560 BGB) bliebe sonst überschrieben. Bis heute schrieb der Dialog sie immer.
  v_bk := case when v_mh.neue_betriebskosten <> v_mh.alte_betriebskosten
               then v_mh.neue_betriebskosten
               else v_mv.betriebskosten end;
  -- Schon von Hand übernommen (etwa über die Vertragsbearbeitung): nur Status und Datum.
  -- is not distinct from: Eine fehlende Kaltmiete ergab mit „=“ NULL, und die Konfliktprüfung unten
  -- wäre still übersprungen worden (Review 28.10.2026)
  v_schon := v_mv.kaltmiete is not distinct from v_mh.neue_kaltmiete
             and v_mv.betriebskosten is not distinct from v_bk;

  if not v_schon and not p_trotz_abweichung and (
       v_mv.kaltmiete is distinct from v_mh.alte_kaltmiete
       or (v_mh.neue_betriebskosten <> v_mh.alte_betriebskosten
           and v_mv.betriebskosten is distinct from v_mh.alte_betriebskosten)) then
    raise exception 'Die Miete am Vertrag hat sich seit dem Verlangen geaendert'
      using hint = 'MIETE_GEAENDERT';
  end if;

  v_alt_ges := coalesce(v_mv.kaltmiete, 0) + coalesce(v_mv.betriebskosten, 0);
  v_neu_ges := v_mh.neue_kaltmiete + coalesce(v_bk, 0);

  -- Die Vertragsmiete; update_forderungen_on_rent_change zieht den laufenden Monat und spätere nach.
  -- Die Sperrfrist (§ 558 Abs. 1) zählt ab dem Wirksamwerden; ein späteres Datum bleibt.
  update public.mietvertrag
     set kaltmiete = v_mh.neue_kaltmiete,
         betriebskosten = v_bk,
         letzte_mieterhoehung_am = greatest(coalesce(letzte_mieterhoehung_am, v_mh.wirksam_ab), v_mh.wirksam_ab),
         aktualisiert_am = now()
   where id = v_mv.id;

  -- Betriebskostenverlauf (30.10.2026): Zieht die Schleife unten zurückliegende Monate nach, gilt die neue
  -- Vorauszahlung ab wirksam_ab, nicht erst ab dem laufenden Monat, den der Trigger eingetragen hat.
  if not v_schon and v_bk is distinct from v_mv.betriebskosten then
    update public.betriebskosten_verlauf
       set gueltig_ab = v_mh.wirksam_ab,
           updated_at = now()
     where mietvertrag_id = v_mv.id
       and created_at = now()
       and gueltig_ab > v_mh.wirksam_ab;
  end if;

  -- Zurückliegende Monate ab wirksam_ab (späte Zustimmung oder verpasster Lauf): wie der Trigger
  -- nur Monatsmieten, die noch genau so dastehen, wie die Sollstellung sie mit der alten Miete
  -- angelegt hat. Geminderte oder von Hand geänderte bleiben, Gebühren (ruecklastschrift_am) und
  -- BKA ebenso.
  if not v_schon then
    for v_f in
      select f.id, f.sollmonat, f.sollbetrag
        from public.mietforderungen f
       where f.mietvertrag_id = v_mv.id
         and coalesce(f.typ, 'Miete') = 'Miete'
         and f.ruecklastschrift_am is null
         and f.sollmonat >= v_mh.wirksam_ab
         and f.sollmonat < date_trunc('month', public.heute_berlin())::date
    loop
      v_alt := round(public.monatsanteil(v_alt_ges, v_mv.start_datum, v_ende, v_f.sollmonat), 2);
      continue when v_f.sollbetrag is distinct from v_alt;
      v_neu := round(public.monatsanteil(v_neu_ges, v_mv.start_datum, v_ende, v_f.sollmonat), 2);
      continue when v_neu = v_alt;
      update public.mietforderungen set sollbetrag = v_neu where id = v_f.id;
      v_n := v_n + 1;
    end loop;
  end if;

  perform set_config('niimmo.mieterhoehung_anwenden', 'an', true);
  update public.mieterhoehungen set status = 'wirksam' where id = p_id;
  perform set_config('niimmo.mieterhoehung_anwenden', '', true);

  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mieterhoehung_status_waechter()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'wirksam'
     and (tg_op = 'INSERT' or old.status is distinct from 'wirksam')
     and coalesce(current_setting('niimmo.mieterhoehung_anwenden', true), '') <> 'an' then
    raise exception 'Eine Mieterhoehung wird nur durch mieterhoehung_anwenden wirksam'
      using hint = 'NUR_UEBER_ANWENDEN';
  end if;
  if tg_op = 'UPDATE' and old.status = 'wirksam' and new.status <> 'wirksam' then
    raise exception 'Eine wirksame Mieterhoehung laesst sich nicht zuruecksetzen'
      using hint = 'WIRKSAM_ENDGUELTIG';
  end if;
  -- Eine Zustimmung endet nur durch Übernahme ('wirksam', oben) oder Zurücknehmen ('verlangt')
  if tg_op = 'UPDATE' and old.status = 'zugestimmt' and new.status not in ('zugestimmt', 'wirksam')
     and not (new.status = 'verlangt'
              and coalesce(current_setting('niimmo.mieterhoehung_zuruecknehmen', true), '') = 'an') then
    raise exception 'Eine Zustimmung wird nur ueber mieterhoehung_zustimmung_zuruecknehmen zurueckgenommen'
      using hint = 'NUR_UEBER_ZURUECKNEHMEN';
  end if;
  -- Was vereinbart ist, ändert sich nicht mehr still (die Übernahme rechnet damit)
  if tg_op = 'UPDATE' and old.status in ('zugestimmt', 'wirksam')
     and (new.mietvertrag_id, new.wirksam_ab, new.alte_kaltmiete, new.neue_kaltmiete,
          new.alte_betriebskosten, new.neue_betriebskosten, new.begruendungsart,
          new.index_alt_monat, new.index_alt_wert, new.index_neu_monat, new.index_neu_wert)
         is distinct from
         (old.mietvertrag_id, old.wirksam_ab, old.alte_kaltmiete, old.neue_kaltmiete,
          old.alte_betriebskosten, old.neue_betriebskosten, old.begruendungsart,
          old.index_alt_monat, old.index_alt_wert, old.index_neu_monat, old.index_neu_wert) then
    raise exception 'Betraege und Wirksamkeit einer vereinbarten Mieterhoehung sind fest'
      using hint = 'VEREINBART_FEST';
  end if;
  -- Neu zugestimmt (Anlegen mit Haken oder Zustimmung zum Verlangen): erst prüfen
  if new.status = 'zugestimmt' and (tg_op = 'INSERT' or old.status is distinct from 'zugestimmt') then
    perform public.mieterhoehung_zustimmung_pruefen(new.mietvertrag_id, new.wirksam_ab, new.id, new.begruendungsart);
  end if;
  return new;
end;
$function$;
