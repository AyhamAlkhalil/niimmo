-- Prüfung der Zählerdaten über den gesamten Bestand (23.12.2026). Liest nur; setzt Migration 20261223180000 voraus.
--
--   supabase db query --linked -f scripts/zaehler/pruefung.sql
--
-- Je Befund eine Zeile. kategorie: A = eindeutig, behebt scripts/zaehler/reparatur.mjs · B = braucht eine fachliche
-- Entscheidung oder einen Blick auf den Zähler · C = ohne weiteren Beleg nicht wiederherstellbar · I = nur Hinweis.
-- `ort` nennt die letzten vier Stellen der Einheit (wie in den Adressen der App), keine Mieternamen.
with z as (
  select z.*, coalesce(e.immobilie_id, z.immobilie_id) as objekt_id, h.erste, h.letzte, h.anzahl
  from public.zaehler z
  left join public.einheiten e on e.id = z.einheit_id
  left join lateral (select min(datum) as erste, max(datum) as letzte, count(*) as anzahl from public.zaehlerstand_historie where zaehler_id = z.id and stand is not null) h on true
), spiegel as (
  select e.id as einheit_id, null::uuid as immobilie_id, s.* from public.einheiten e cross join lateral (values
    ('kaltwasser', e.kaltwasser_zaehler, e.kaltwasser_stand_aktuell, e.kaltwasser_stand_datum), ('warmwasser', e.warmwasser_zaehler, e.warmwasser_stand_aktuell, e.warmwasser_stand_datum),
    ('strom', e.strom_zaehler, e.strom_stand_aktuell, e.strom_stand_datum), ('gas', e.gas_zaehler, e.gas_stand_aktuell, e.gas_stand_datum)) s(typ, nummer, stand, datum)
  union all
  select null, i.id, s.* from public.immobilien i cross join lateral (values
    ('wasser', i.allgemein_wasser_zaehler, i.allgemein_wasser_stand, i.allgemein_wasser_datum), ('wasser_2', i.allgemein_wasser_zaehler_2, i.allgemein_wasser_stand_2, i.allgemein_wasser_datum_2),
    ('strom', i.allgemein_strom_zaehler, i.allgemein_strom_stand, i.allgemein_strom_datum), ('strom_2', i.allgemein_strom_zaehler_2, i.allgemein_strom_stand_2, i.allgemein_strom_datum_2),
    ('gas', i.allgemein_gas_zaehler, i.allgemein_gas_stand, i.allgemein_gas_datum), ('gas_2', i.allgemein_gas_zaehler_2, i.allgemein_gas_stand_2, i.allgemein_gas_datum_2)) s(typ, nummer, stand, datum)
), eingebaut as (
  select z.*, l.stand as letzter_stand, l.datum as letzter_tag, s.nummer as sp_nummer, s.stand as sp_stand, s.datum as sp_datum
  from z
  join spiegel s on s.typ = z.zaehler_typ and s.einheit_id is not distinct from z.einheit_id and s.immobilie_id is not distinct from z.immobilie_id
  left join lateral (select stand, datum from public.zaehlerstand_historie h where h.zaehler_id = z.id and h.stand is not null and h.datum <= public.heute_berlin()
                     order by datum desc, erstellt_am desc nulls last, id desc limit 1) l on true
  where z.status = 'eingebaut'
), folge as (
  select h.*, lag(h.stand) over w as davor, lag(h.datum) over w as davor_tag
  from public.zaehlerstand_historie h where h.stand is not null
  window w as (partition by h.zaehler_id order by h.datum, h.stand)
), rueck as (
  select h.*, max(h.stand) over (partition by h.zaehler_id order by h.datum range between unbounded preceding and interval '1 day' preceding) as hoechster_davor
  from public.zaehlerstand_historie h where h.stand is not null
), vertragswert as (
  select m.id as vertrag_id, m.einheit_id, m.start_datum, m.ende_datum, m.status::text <> 'beendet' and coalesce(m.ende_datum, 'infinity') >= public.heute_berlin() as laeuft, w.typ, w.anlass, w.wert, a.id as ablesung_id, a.stand, a.datum, a.erstellt_am, a.quelle, a.zaehler_id,
         exists (select 1 from public.dokumente d where d.mietvertrag_id = m.id and (d.kategorie::text = 'Übergabeprotokoll' or d.pfad ilike '%bergabe%')) as hat_protokoll
  from public.mietvertrag m
  cross join lateral (values ('kaltwasser', 'einzug', m.kaltwasser_einzug), ('warmwasser', 'einzug', m.warmwasser_einzug), ('strom', 'einzug', m.strom_einzug), ('gas', 'einzug', m.gas_einzug),
    ('kaltwasser', 'auszug', m.kaltwasser_auszug), ('warmwasser', 'auszug', m.warmwasser_auszug), ('strom', 'auszug', m.strom_auszug), ('gas', 'auszug', m.gas_auszug)) w(typ, anlass, wert)
  left join lateral (select h.* from public.zaehlerstand_historie h where h.mietvertrag_id = m.id and h.zaehler_typ = w.typ and public.zaehlerablesung_anlass(h.quelle) = w.anlass and h.stand is not null
                     order by (h.protokoll_pfad is not null) desc, h.erstellt_am desc nulls last, h.id desc limit 1) a on true
), befund as (
  select 'NUMMER_UEBERSICHT' as klasse, 'A' as kategorie, einheit_id, immobilie_id, zaehler_typ, id as zaehler_id, null::uuid as ablesung_id, null::uuid as mietvertrag_id,
         format('Übersicht zeigt „%s“, eingebaut ist laut jüngster Ablesung „%s“', coalesce(sp_nummer, '–'), coalesce(nummer, '–')) as befund,
         'Nummer und Stand der Übersicht gehören zu verschiedenen Zählern' as auswirkung, 'Übersicht auf den eingebauten Zähler setzen' as vorschlag
  from eingebaut where sp_nummer is distinct from nummer and nummer is not null
  union all
  select 'STAND_UEBERSICHT', 'A', einheit_id, immobilie_id, zaehler_typ, id, null, null, format('Übersicht %s am %s, jüngste Ablesung %s am %s', sp_stand, sp_datum, letzter_stand, letzter_tag),
         'Übersicht zeigt einen falschen aktuellen Stand', 'Übersicht nachziehen'
  from eingebaut where letzter_stand is not null and (sp_stand is distinct from letzter_stand or sp_datum::date is distinct from letzter_tag)
  union all
  select 'SCHREIBWEISE', 'A', h.einheit_id, case when h.einheit_id is null then h.immobilie_id end, h.zaehler_typ, z.id, h.id, h.mietvertrag_id, format('Ablesung vom %s trägt „%s“, der Zähler heißt „%s“', h.datum, coalesce(h.zaehler_nummer, 'keine Nummer'), z.nummer),
         'Dieselbe Nummer erscheint in zwei Schreibweisen', 'Nummer des Zählers übernehmen'
  from public.zaehlerstand_historie h join z on z.id = h.zaehler_id where h.zaehler_nummer is distinct from z.nummer
  union all
  select 'VERTRAGSSTAND_OHNE_ABLESUNG', case when hat_protokoll then 'B' else 'C' end, einheit_id, null, typ, null, null, vertrag_id,
         format('%s %s steht nur am Vertrag, ohne Ablesetag und Zähler', case anlass when 'einzug' then 'Einzugsstand' else 'Auszugsstand' end, wert),
         'Fehlt in der Historie; Verbrauch über einen Zählerwechsel nicht prüfbar', case when hat_protokoll then 'Tag und Stand aus dem Übergabeprotokoll übernehmen' else 'Kein Protokoll hinterlegt: Beleg beschaffen oder so stehen lassen' end
  from vertragswert where wert is not null and ablesung_id is null
  union all
  -- Ein laufender Vertrag ohne jeden Einzugsstand, obwohl die Einheit Zähler hat
  select 'EINZUGSSTAND_FEHLT', case when bool_or(w.hat_protokoll) then 'B' else 'C' end, w.einheit_id, null, null, null, null, w.vertrag_id, format('Kein Einzugsstand erfasst (Mietbeginn %s)', w.start_datum),
         'Verbrauch seit Einzug nicht berechenbar', case when bool_or(w.hat_protokoll) then 'Stände aus dem hinterlegten Übergabeprotokoll nachtragen' else 'Kein Protokoll hinterlegt' end
  from vertragswert w where w.anlass = 'einzug' and w.laeuft and exists (select 1 from z where z.einheit_id = w.einheit_id)
  group by w.vertrag_id, w.einheit_id, w.start_datum having bool_and(w.wert is null and w.ablesung_id is null)
  union all
  select 'VERTRAGSSTAND_WEICHT_AB', 'B', einheit_id, null, typ, zaehler_id, ablesung_id, vertrag_id, format('%s am Vertrag %s, Ablesung %s', anlass, wert, stand), 'Zwei verschiedene Ein- oder Auszugsstände', 'Beleg prüfen'
  from vertragswert where ablesung_id is not null and wert is distinct from stand
  union all
  select 'ABLESETAG_FRAGLICH', 'B', einheit_id, null, typ, zaehler_id, ablesung_id, vertrag_id,
         format('%s abgelesen am %s, %s %s, erfasst am %s', anlass, datum, case anlass when 'einzug' then 'Mietbeginn' else 'Vertragsende' end, coalesce(case anlass when 'einzug' then start_datum else ende_datum end::text, '–'), (erstellt_am at time zone 'Europe/Berlin')::date),
         'Tag der Ablesung ist vermutlich der Tag der Erfassung oder der Mietbeginn', 'Tag aus dem Protokoll übernehmen'
  from vertragswert where ablesung_id is not null and (
    (datum = (erstellt_am at time zone 'Europe/Berlin')::date and abs(datum - case anlass when 'einzug' then start_datum else ende_datum end) > 60)
    or (anlass = 'einzug' and quelle = 'einzug' and datum = start_datum and (erstellt_am at time zone 'Europe/Berlin')::date <> datum))
  union all
  select 'STAND_RUECKLAEUFIG', 'B', einheit_id, case when einheit_id is null then immobilie_id end, zaehler_typ, zaehler_id, id, mietvertrag_id, format('%s am %s, davor schon %s am selben Zähler', stand, datum, hoechster_davor),
         'Verbrauch würde negativ und bleibt deshalb leer', 'Stand am Zähler oder auf dem Foto prüfen'
  from rueck where stand < hoechster_davor
  union all
  select 'GLEICHER_TAG_ZWEI_STAENDE', 'B', einheit_id, case when einheit_id is null then immobilie_id end, zaehler_typ, zaehler_id, id, mietvertrag_id, format('%s und %s am %s', davor, stand, datum),
         'Unklar, welcher Stand gilt', 'Den falschen korrigieren'
  from folge where davor_tag = datum and davor <> stand
  union all
  select 'GLEICHER_TAG_DOPPELT', 'I', einheit_id, case when einheit_id is null then immobilie_id end, zaehler_typ, zaehler_id, id, mietvertrag_id, format('%s am %s mehrfach erfasst', stand, datum), 'Keine: gleicher Stand (z. B. Aus- und Einzug am selben Tag)', '–'
  from folge where davor_tag = datum and davor = stand
  union all
  select 'WECHSEL_UNVOLLSTAENDIG', 'B', einheit_id, immobilie_id, zaehler_typ, id, null, null,
         format('„%s“ ausgebaut %s, letzter Stand vom %s', nummer, coalesce(ausgebaut_am::text, '– Tag unbekannt'), coalesce(letzte::text, '–')),
         'Verbrauch über den Wechsel nicht berechenbar', 'Tag des Wechsels und Endstand nachtragen'
  from z where status = 'ausgebaut' and (ausgebaut_am is null or letzte is null or ausgebaut_am - letzte > 1)
  union all
  select 'ZAEHLER_VERSCHRAENKT', 'B', a.einheit_id, a.immobilie_id, a.zaehler_typ, a.id, null, null, format('„%s“ (%s–%s) liegt zwischen Ablesungen von „%s“ (%s–%s)', a.nummer, a.erste, a.letzte, b.nummer, b.erste, b.letzte),
         'Welcher Zähler eingebaut ist, lässt sich aus den Daten nicht sagen', 'Vor Ort nachsehen, dann Wechsel eintragen oder Ablesung umhängen'
  from z a join z b on b.id <> a.id and b.zaehler_typ = a.zaehler_typ and b.einheit_id is not distinct from a.einheit_id and b.immobilie_id is not distinct from a.immobilie_id and a.erste > b.erste and a.letzte < b.letzte
  union all
  select 'GLEICHE_SERIENNUMMER', 'B', a.einheit_id, a.immobilie_id, a.zaehler_typ, a.id, null, null, format('„%s“ und „%s“ unterscheiden sich nur am Anfang', a.nummer, b.nummer),
         'Wahrscheinlich ein Gerät mit zwei Einträgen; Verbrauch bricht dazwischen ab', 'Nummer am Gerät ablesen, dann Einträge zusammenführen'
  from z a join z b on b.id > a.id and b.zaehler_typ = a.zaehler_typ and b.einheit_id is not distinct from a.einheit_id and b.immobilie_id is not distinct from a.immobilie_id and right(b.nummer_norm, 8) = right(a.nummer_norm, 8)
  union all
  select 'KALT_WARM_VERDACHT', 'B', k.einheit_id, null, 'kaltwasser', k.id, null, null, format('Kaltwasser „%s“, Warmwasser „%s“: Kennziffern sprechen für das Gegenteil (6/9 = warm, 7/8 = kalt)', k.nummer, w.nummer),
         'Verbrauch von Kalt- und Warmwasser womöglich vertauscht', 'Vor Ort prüfen'
  from z k join z w on w.einheit_id = k.einheit_id and w.zaehler_typ = 'warmwasser' and w.status = k.status
  where k.zaehler_typ = 'kaltwasser' and k.nummer_norm ~ '^0?[69]DWZ' and w.nummer_norm ~ '^0?[78]DWZ'
  union all
  select 'NULL_STATT_ENDSTAND', 'B', h.einheit_id, case when h.einheit_id is null then h.immobilie_id end, h.zaehler_typ, z.id, h.id, h.mietvertrag_id, format('Endstand 0 am %s an „%s“', h.datum, z.nummer), 'Platzhalter statt Ablesung; der Verbrauch bis zum Wechsel fehlt', 'Endstand aus dem Austauschprotokoll nachtragen'
  from public.zaehlerstand_historie h join z on z.id = h.zaehler_id where h.stand = 0 and z.status = 'ausgebaut' and h.datum = z.letzte
  union all
  select 'ZAEHLER_OHNE_NUMMER', 'B', einheit_id, immobilie_id, zaehler_typ, id, null, null, 'Zähler mit Ablesung, aber ohne Nummer', 'Nicht zuzuordnen, wenn er gewechselt wird', 'Nummer vor Ort ablesen' from z where nummer is null
  union all
  select 'ABLESUNG_UNGUELTIG', 'B', einheit_id, case when einheit_id is null then immobilie_id end, zaehler_typ, zaehler_id, id, mietvertrag_id, format('Stand %s am %s', stand, datum), 'Ohne Stand, in der Zukunft oder außerhalb der Einbauzeit', 'Prüfen'
  from public.zaehlerstand_historie h where stand is null or datum > public.heute_berlin() or exists (select 1 from z where z.id = h.zaehler_id and (h.datum > z.ausgebaut_am or h.datum < z.eingebaut_am))
)
select b.klasse, b.kategorie, i.name as objekt, coalesce(right(b.einheit_id::text, 4), 'Hausanschluss') as ort, b.zaehler_typ, b.befund, b.auswirkung, b.vorschlag, i.id as objekt_id, b.einheit_id, b.zaehler_id, b.ablesung_id, b.mietvertrag_id
from befund b
left join public.einheiten e on e.id = b.einheit_id
left join public.immobilien i on i.id = coalesce(e.immobilie_id, b.immobilie_id)
order by b.kategorie, b.klasse, i.name, ort, b.zaehler_typ, b.befund;
