import { createHash } from "node:crypto";

/**
 * SQL der Zählerreparatur (23.12.2026). Getrennt vom Aufruf, damit Vitest Plan und Schutzregeln prüfen kann.
 *
 * Repariert wird nur, was sich aus den Daten oder einem unterschriebenen Übergabeprotokoll eindeutig ergibt
 * (Kategorie A). Kein Stand einer vorhandenen Ablesung wird verändert, ein Ablesetag nur mit Beleg, gelöscht wird nichts.
 * Alles andere meldet pruefung.sql.
 */

/** Prüfsumme des Plans: Ausgeführt wird genau, was der Probelauf gezeigt hat */
export const planPruefsumme = (plan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex");

/** JSON als SQL-Text. Die Dollar-Marke kommt in keinem Plan vor; täte sie es, wäre der Text zu Ende — deshalb die Prüfung. */
export function alsJson(wert) {
  const text = JSON.stringify(wert);
  if (text.includes("$plan$")) throw new Error("Ungültiges Zeichen im Plan.");
  return `$plan$${text}$plan$::jsonb`;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Probelauf: liest nur und liefert die geplanten Änderungen mit dem heutigen und dem neuen Wert.
 * `belege`: { ablesungen, ablesetage } aus einer Datei wie belege-2026-12-23.json
 */
export const planSql = ({ ablesungen = [], ablesetage = [] } = {}) => `
with spiegel as (
  select 'einheiten' as tabelle, e.id as zeile, e.id as einheit_id, null::uuid as immobilie_id, s.* from public.einheiten e cross join lateral (values
    ('kaltwasser', 'kaltwasser_zaehler', e.kaltwasser_zaehler), ('warmwasser', 'warmwasser_zaehler', e.warmwasser_zaehler), ('strom', 'strom_zaehler', e.strom_zaehler), ('gas', 'gas_zaehler', e.gas_zaehler)) s(typ, spalte, nummer)
  union all
  select 'immobilien', i.id, null, i.id, s.* from public.immobilien i cross join lateral (values
    ('wasser', 'allgemein_wasser_zaehler', i.allgemein_wasser_zaehler), ('wasser_2', 'allgemein_wasser_zaehler_2', i.allgemein_wasser_zaehler_2), ('strom', 'allgemein_strom_zaehler', i.allgemein_strom_zaehler),
    ('strom_2', 'allgemein_strom_zaehler_2', i.allgemein_strom_zaehler_2), ('gas', 'allgemein_gas_zaehler', i.allgemein_gas_zaehler), ('gas_2', 'allgemein_gas_zaehler_2', i.allgemein_gas_zaehler_2)) s(typ, spalte, nummer)
), vertragswert as (
  select m.id as vertrag_id, m.einheit_id, w.* from public.mietvertrag m cross join lateral (values
    ('kaltwasser', 'einzug', m.kaltwasser_einzug), ('warmwasser', 'einzug', m.warmwasser_einzug), ('strom', 'einzug', m.strom_einzug), ('gas', 'einzug', m.gas_einzug),
    ('kaltwasser', 'auszug', m.kaltwasser_auszug), ('warmwasser', 'auszug', m.warmwasser_auszug), ('strom', 'auszug', m.strom_auszug), ('gas', 'auszug', m.gas_auszug)) w(typ, anlass, wert)
), beleg as (
  select b.*, m.einheit_id, d.pfad, w.wert as am_vertrag,
         not exists (select 1 from public.zaehler z where z.einheit_id = m.einheit_id and z.zaehler_typ = b.zaehler_typ) as platz_leer
  from jsonb_to_recordset(${alsJson(ablesungen)}) b(mietvertrag_id uuid, zaehler_typ text, anlass text, stand numeric, datum date, dokument_id uuid, ersetzt numeric, zaehlernummer text, anmerkung text)
  left join public.mietvertrag m on m.id = b.mietvertrag_id
  left join public.dokumente d on d.id = b.dokument_id and d.mietvertrag_id = b.mietvertrag_id
  left join vertragswert w on w.vertrag_id = b.mietvertrag_id and w.typ = b.zaehler_typ and w.anlass = b.anlass
), plan as (
  -- 1) Übersicht zeigt eine andere Nummer als der eingebaute Zähler (Kundenmeldung B)
  select 1 as rang, 'nummer_uebersicht' as schritt, s.tabelle, s.zeile, s.spalte, to_jsonb(s.nummer) as vorher, to_jsonb(z.nummer) as nachher, z.id as zaehler_id, s.einheit_id, s.immobilie_id, s.typ, null::jsonb as neu,
         'Zähler der jüngsten Ablesung' as beleg
  from spiegel s join public.zaehler z on z.zaehler_typ = s.typ and z.status = 'eingebaut' and z.einheit_id is not distinct from s.einheit_id and z.immobilie_id is not distinct from s.immobilie_id
  where z.nummer is not null and s.nummer is distinct from z.nummer
  union all
  -- 2) Dieselbe Nummer in anderer Schreibweise an der Ablesung
  select 2, 'schreibweise', 'zaehlerstand_historie', h.id, 'zaehler_nummer', to_jsonb(h.zaehler_nummer), to_jsonb(z.nummer), z.id, z.einheit_id, z.immobilie_id, z.zaehler_typ, null, 'Nummer des zugeordneten Zählers'
  from public.zaehlerstand_historie h join public.zaehler z on z.id = h.zaehler_id
  where h.zaehler_nummer is distinct from z.nummer and h.zaehler_nummer is not null and public.zaehlernummer_norm(h.zaehler_nummer) = z.nummer_norm
  union all
  -- 3) Ein- oder Auszugsablesung ohne Vertrag, die genau einem Vertragswert der Einheit entspricht
  select 3, 'verknuepfung', 'zaehlerstand_historie', h.id, 'mietvertrag_id', null, to_jsonb(min(w.vertrag_id::text)), h.zaehler_id, h.einheit_id, null, h.zaehler_typ, null, 'Gleicher Stand, gleicher Anlass, nur ein passender Vertrag'
  from public.zaehlerstand_historie h join vertragswert w on w.einheit_id = h.einheit_id and w.typ = h.zaehler_typ and w.anlass = public.zaehlerablesung_anlass(h.quelle) and w.wert = h.stand
  where h.mietvertrag_id is null
    and not exists (select 1 from public.zaehlerstand_historie x where x.mietvertrag_id = w.vertrag_id and x.zaehler_typ = h.zaehler_typ and public.zaehlerablesung_anlass(x.quelle) = w.anlass)
  group by h.id having count(*) = 1
  union all
  -- 4) Ablesetag, den ein Protokoll widerlegt (Auszug vom 27.01.2026 stand unter dem Tag der Erfassung, 03.07.2026)
  select 4, 'ablesetag', 'zaehlerstand_historie', t.ablesung_id, 'datum', to_jsonb(h.datum), to_jsonb(t.auf), h.zaehler_id, h.einheit_id, null, h.zaehler_typ, null,
         case when h.datum = t.von and d.id is not null then 'Übergabeprotokoll, Dokument ' || t.dokument_id end
  from jsonb_to_recordset(${alsJson(ablesetage)}) t(ablesung_id uuid, von date, auf date, dokument_id uuid)
  left join public.zaehlerstand_historie h on h.id = t.ablesung_id
  left join public.dokumente d on d.id = t.dokument_id and exists (select 1 from public.mietvertrag m where m.id = d.mietvertrag_id and m.einheit_id = h.einheit_id)
  where h.datum is distinct from t.auf
  union all
  -- 5) Stand aus dem Übergabeprotokoll, der bisher nur am Vertrag steht (Kundenmeldung A)
  select 5, 'protokollstand', 'zaehlerstand_historie', gen_random_uuid(), null, null, null, public.zaehler_am_tag(b.einheit_id, null, b.zaehler_typ, b.datum), b.einheit_id, null, b.zaehler_typ,
         jsonb_build_object('einheit_id', b.einheit_id, 'zaehler_typ', b.zaehler_typ, 'stand', b.stand, 'datum', b.datum, 'mietvertrag_id', b.mietvertrag_id, 'protokoll_pfad', b.pfad,
           'quelle', case b.anlass when 'einzug' then 'Übergabe (Einzug)' else 'Übergabe (Auszug)' end, 'am_vertrag', b.am_vertrag, 'ersetzt', b.ersetzt, 'platz_leer', b.platz_leer, 'zaehlernummer', b.zaehlernummer),
         'Übergabeprotokoll, Dokument ' || b.dokument_id || coalesce('; ' || b.anmerkung, '')
  from beleg b
  where not exists (select 1 from public.zaehlerstand_historie x where x.mietvertrag_id = b.mietvertrag_id and x.zaehler_typ = b.zaehler_typ and public.zaehlerablesung_anlass(x.quelle) = b.anlass)
)
select coalesce(jsonb_agg(jsonb_build_object('schritt', p.schritt, 'tabelle', p.tabelle, 'zeile', p.zeile, 'spalte', p.spalte, 'vorher', p.vorher, 'nachher', p.nachher, 'zaehler_id', p.zaehler_id, 'zaehler_typ', p.typ,
  'einheit_id', p.einheit_id, 'immobilie_id', p.immobilie_id, 'neu', p.neu, 'beleg', p.beleg, 'objekt_id', i.id, 'objekt', i.name, 'ort', coalesce(right(p.einheit_id::text, 4), 'Hausanschluss'))
  order by p.rang, i.name, p.einheit_id, p.typ, p.zeile), '[]'::jsonb) as ergebnis
from plan p left join public.einheiten e on e.id = p.einheit_id left join public.immobilien i on i.id = coalesce(e.immobilie_id, p.immobilie_id);`;

const SPALTEN = {
  einheiten: /^(kaltwasser|warmwasser|strom|gas)_zaehler$/,
  immobilien: /^allgemein_(wasser|strom|gas)_zaehler(_2)?$/,
  zaehlerstand_historie: /^(zaehler_nummer|mietvertrag_id|datum)$/,
};

/** Was an einem Plan nicht stimmt; leer = ausführbar. Der Plan ist eine Datei und könnte bearbeitet worden sein. */
export function planFehler(plan) {
  const fehler = [];
  plan.forEach((p, i) => {
    const wo = `Nr. ${i + 1} (${p.objekt ?? "?"} ${p.ort ?? ""} ${p.zaehler_typ ?? ""})`;
    if (!UUID.test(p.zeile ?? "")) fehler.push(`${wo}: Zeile fehlt`);
    if (!p.beleg) fehler.push(`${wo}: Der Beleg passt nicht zum Bestand (anderer Vertrag oder schon geändert)`);
    // Ohne Zähler am Platz legt die erste Ablesung ihn an (Trigger zaehlerablesung_zuordnen)
    if (!UUID.test(p.zaehler_id ?? "") && !p.neu?.platz_leer) fehler.push(`${wo}: Welcher Zähler eingebaut war, ist nicht eindeutig`);
    if ((p.schritt === "protokollstand") !== !!p.neu) {
      fehler.push(`${wo}: Ein neuer Stand gehört nur zum Schritt protokollstand`);
    } else if (p.schritt === "protokollstand") {
      const n = p.neu ?? {};
      if (!n.protokoll_pfad) fehler.push(`${wo}: Das Protokoll gehört nicht zu diesem Vertrag oder fehlt`);
      if (n.ersetzt !== null && n.ersetzt !== undefined && Number(n.ersetzt) !== 0) fehler.push(`${wo}: Ersetzt wird nur eine Null, kein erfasster Stand`);
      const erwartet = n.ersetzt ?? n.stand;
      if (n.am_vertrag === null || n.am_vertrag === undefined || Number(n.am_vertrag) !== Number(erwartet)) fehler.push(`${wo}: Vertrag nennt ${n.am_vertrag ?? "keinen Stand"}, erwartet ${erwartet}`);
    } else if (!["nummer_uebersicht", "schreibweise", "verknuepfung", "ablesetag"].includes(p.schritt)) {
      fehler.push(`${wo}: Unbekannter Schritt ${p.schritt}`);
    } else if (!SPALTEN[p.tabelle]?.test(p.spalte ?? "")) {
      fehler.push(`${wo}: ${p.tabelle}.${p.spalte} darf nicht geändert werden`);
    }
  });
  return fehler;
}

/** Nur die Einträge eines Objekts (ID oder Name) */
export function fuerObjekt(plan, objekt) {
  if (!objekt) return plan;
  const gesucht = objekt.trim().toLowerCase();
  return plan.filter((p) => p.objekt_id === gesucht || (p.objekt ?? "").trim().toLowerCase() === gesucht);
}

const TABELLE = `
create schema if not exists sicherung;
create table if not exists sicherung.zaehler_reparatur (
  lauf uuid not null, nr integer not null, schritt text not null, tabelle text not null, zeile uuid not null, spalte text,
  vorher jsonb, nachher jsonb not null, zaehler_id uuid, beleg text not null,
  erstellt_am timestamptz not null default now(), aktualisiert_am timestamptz not null default now(), zurueckgenommen_am timestamptz,
  primary key (lauf, nr));
alter table sicherung.zaehler_reparatur enable row level security;
revoke all on sicherung.zaehler_reparatur from public, anon, authenticated;`;

/** Fingerabdruck über alles, was die Reparatur nicht anfassen darf; ausgenommen ist nur, was der Plan ausdrücklich nennt */
const UNBERUEHRT = `(select md5(string_agg(t, '|' order by t)) from (
    select 'v' || md5(to_jsonb(v)::text) as t from public.nebenkosten_verbrauch v
    union all select 'a' || md5(to_jsonb(a)::text) from public.nebenkosten_abrechnungen a
    union all select 'm' || md5((to_jsonb(m) - coalesce(array(select (x -> 'neu' ->> 'zaehler_typ') || '_' || public.zaehlerablesung_anlass(x -> 'neu' ->> 'quelle')
        from jsonb_array_elements(v_plan) x where x -> 'neu' ->> 'mietvertrag_id' = m.id::text and x -> 'neu' ->> 'ersetzt' is not null), '{}'::text[]))::text) from public.mietvertrag m
    union all select 'h' || h.id || coalesce(h.stand::text, '') || case when h.id = any (v_tage) then '' else h.datum::text end || coalesce(h.quelle, '') || h.zaehler_id from public.zaehlerstand_historie h where not (h.id = any (v_neue))) x)`;

/** Führt genau den freigegebenen Plan aus: alles oder nichts; schon erledigte Einträge bleiben unberührt */
export const ausfuehrenSql = (plan, lauf) => `
begin;
set local lock_timeout = '10s';
set local client_min_messages = warning;
${TABELLE}
lock table sicherung.zaehler_reparatur in exclusive mode;
do $reparatur$
declare
  v_plan jsonb := ${alsJson(plan)};
  v_lauf uuid := '${lauf}';
  p jsonb; n jsonb; v_nr integer := 0; v_alt jsonb; v_neu jsonb; v_soll jsonb; v_vorher text; v_nachher text;
  v_neue uuid[] := coalesce((select array_agg((x ->> 'zeile')::uuid) from jsonb_array_elements(v_plan) x where jsonb_typeof(x -> 'neu') = 'object'), '{}');
  v_tage uuid[] := coalesce((select array_agg((x ->> 'zeile')::uuid) from jsonb_array_elements(v_plan) x where x ->> 'schritt' = 'ablesetag'), '{}');
  v_spalte text; v_wert numeric; v_zaehler uuid;
begin
  v_vorher := ${UNBERUEHRT};
  for p in select value from jsonb_array_elements(v_plan) loop
    v_nr := v_nr + 1; n := p -> 'neu';
    execute format('select to_jsonb(t) from public.%I t where id = $1 for update', p ->> 'tabelle') into v_alt using (p ->> 'zeile')::uuid;
    if jsonb_typeof(n) = 'object' then
      if v_alt is not null then continue; end if;
      if exists (select 1 from public.zaehlerstand_historie h where h.mietvertrag_id = (n ->> 'mietvertrag_id')::uuid and h.zaehler_typ = n ->> 'zaehler_typ'
                 and public.zaehlerablesung_anlass(h.quelle) = public.zaehlerablesung_anlass(n ->> 'quelle')) then
        raise exception 'Nr. %: Dieser Stand wurde seit dem Probelauf schon erfasst. Bitte einen neuen Probelauf machen.', v_nr;
      end if;
      v_spalte := (n ->> 'zaehler_typ') || '_' || public.zaehlerablesung_anlass(n ->> 'quelle');
      execute format('select %I from public.mietvertrag where id = $1 for update', v_spalte) into v_wert using (n ->> 'mietvertrag_id')::uuid;
      if v_wert is distinct from (n ->> 'am_vertrag')::numeric then raise exception 'Nr. %: Der Wert am Vertrag wurde seit dem Probelauf geändert. Bitte einen neuen Probelauf machen.', v_nr; end if;
      insert into public.zaehlerstand_historie (id, einheit_id, zaehler_typ, zaehler_id, zaehler_nummer, stand, datum, quelle, mietvertrag_id, protokoll_pfad)
      values ((p ->> 'zeile')::uuid, (n ->> 'einheit_id')::uuid, n ->> 'zaehler_typ', (p ->> 'zaehler_id')::uuid, n ->> 'zaehlernummer', (n ->> 'stand')::numeric, (n ->> 'datum')::date, n ->> 'quelle', (n ->> 'mietvertrag_id')::uuid, n ->> 'protokoll_pfad')
      returning zaehler_id into v_zaehler;
      execute format('select %I from public.mietvertrag where id = $1', v_spalte) into v_wert using (n ->> 'mietvertrag_id')::uuid;
      if v_wert is distinct from (n ->> 'stand')::numeric then raise exception 'Nr. %: Am Vertrag steht % statt %', v_nr, v_wert, n ->> 'stand'; end if;
      v_alt := jsonb_build_object('mietvertrag_id', n -> 'mietvertrag_id', 'spalte', v_spalte, 'wert', n -> 'am_vertrag', 'zaehler_angelegt', p ->> 'zaehler_id' is null and v_zaehler is not null and (n ->> 'platz_leer')::boolean
        and not exists (select 1 from public.zaehlerstand_historie h where h.zaehler_id = v_zaehler and h.id <> (p ->> 'zeile')::uuid));
    else
      if v_alt is null then raise exception 'Nr. %: Die Zeile gibt es nicht mehr. Bitte einen neuen Probelauf machen.', v_nr; end if;
      v_soll := p -> 'nachher';
      if v_alt -> (p ->> 'spalte') = v_soll then continue; end if;
      if v_alt -> (p ->> 'spalte') is distinct from coalesce(p -> 'vorher', 'null'::jsonb) then
        raise exception 'Nr. %: Der Wert wurde seit dem Probelauf geändert. Bitte einen neuen Probelauf machen.', v_nr;
      end if;
      if p ->> 'schritt' = 'nummer_uebersicht' then
        perform public.zaehlerstand_aktuell_nachziehen((p ->> 'einheit_id')::uuid, (p ->> 'immobilie_id')::uuid, p ->> 'zaehler_typ');
        execute format('select to_jsonb(t) from public.%I t where id = $1', p ->> 'tabelle') into v_neu using (p ->> 'zeile')::uuid;
        if v_neu - array[p ->> 'spalte', 'aktualisiert_am', 'updated_at'] is distinct from v_alt - array[p ->> 'spalte', 'aktualisiert_am', 'updated_at'] then
          raise exception 'Nr. %: Mit der Nummer hätte sich auch der Stand der Übersicht geändert. Das zeigt der Plan nicht.', v_nr;
        end if;
      else
        execute format('update public.zaehlerstand_historie set %1$I = ($1 #>> ''{}'')::%2$s where id = $2', p ->> 'spalte', case p ->> 'spalte' when 'mietvertrag_id' then 'uuid' when 'datum' then 'date' else 'text' end)
          using v_soll, (p ->> 'zeile')::uuid;
      end if;
    end if;
    execute format('select to_jsonb(t) from public.%I t where id = $1', p ->> 'tabelle') into v_neu using (p ->> 'zeile')::uuid;
    if v_soll is not null and jsonb_typeof(n) is distinct from 'object' and v_neu -> (p ->> 'spalte') is distinct from v_soll then
      raise exception 'Nr. %: Ergebnis % statt %', v_nr, v_neu -> (p ->> 'spalte'), v_soll;
    end if;
    insert into sicherung.zaehler_reparatur (lauf, nr, schritt, tabelle, zeile, spalte, vorher, nachher, zaehler_id, beleg)
    values (v_lauf, v_nr, p ->> 'schritt', p ->> 'tabelle', (p ->> 'zeile')::uuid, p ->> 'spalte', v_alt, v_neu, coalesce((p ->> 'zaehler_id')::uuid, v_zaehler), p ->> 'beleg');
    insert into public.activity_logs (action, entity_type, entity_id, details)
    values ('zaehler_reparatur', 'zaehler', coalesce(p ->> 'zaehler_id', v_zaehler::text), jsonb_build_object('kanal', 'skript', 'lauf', v_lauf, 'schritt', p ->> 'schritt', 'zeile', p ->> 'zeile', 'vorher', p -> 'vorher', 'nachher', coalesce(v_soll, n - 'protokoll_pfad'), 'beleg', p ->> 'beleg'));
    v_soll := null; v_zaehler := null;
  end loop;
  v_nachher := ${UNBERUEHRT};
  if v_vorher is distinct from v_nachher then
    raise exception 'Abbruch: Ein Stand, ein Datum, ein Vertrag oder eine Abrechnung hätte sich mitgeändert.';
  end if;
end $reparatur$;
commit;
select coalesce(jsonb_agg(jsonb_build_object('nr', nr, 'schritt', schritt, 'zeile', zeile) order by nr), '[]'::jsonb) as ergebnis from sicherung.zaehler_reparatur where lauf = '${lauf}';`;

/** Nimmt einen Lauf zurück. Bricht ab, wenn eine der Zeilen danach anders geändert wurde. */
export const zuruecknehmenSql = (lauf) => `
begin;
set local lock_timeout = '10s';
set local client_min_messages = warning;
do $zurueck$
declare r record; v_ist jsonb; v_wert numeric; v_anzahl integer := 0;
begin
  for r in select * from sicherung.zaehler_reparatur where lauf = '${lauf}' and zurueckgenommen_am is null and spalte is null order by nr desc loop
    select to_jsonb(t) into v_ist from public.zaehlerstand_historie t where id = r.zeile for update;
    if v_ist is distinct from r.nachher then raise exception 'Nr. %: Die Ablesung wurde seit der Reparatur geändert.', r.nr; end if;
    execute format('select %I from public.mietvertrag where id = $1 for update', r.vorher ->> 'spalte') into v_wert using (r.vorher ->> 'mietvertrag_id')::uuid;
    if v_wert is distinct from (r.nachher ->> 'stand')::numeric or exists (select 1 from public.zaehlerstand_historie h where h.id <> r.zeile
         and h.mietvertrag_id = (r.vorher ->> 'mietvertrag_id')::uuid and h.zaehler_typ = r.nachher ->> 'zaehler_typ' and public.zaehlerablesung_anlass(h.quelle) = public.zaehlerablesung_anlass(r.nachher ->> 'quelle')) then
      raise exception 'Nr. %: Der Stand am Vertrag wurde seit der Reparatur geändert.', r.nr;
    end if;
    delete from public.zaehlerstand_historie where id = r.zeile;
    execute format('update public.mietvertrag set %1$I = $1 where id = $2 and %1$I is distinct from $1', r.vorher ->> 'spalte') using (r.vorher ->> 'wert')::numeric, (r.vorher ->> 'mietvertrag_id')::uuid;
    if (r.vorher ->> 'zaehler_angelegt')::boolean then delete from public.zaehler where id = r.zaehler_id; end if;
    v_anzahl := v_anzahl + 1;
  end loop;
  set constraints all immediate;
  -- Die alten Werte sind für die Trigger Eingaben (eine andere Nummer hieße dort: anderer Zähler). Hier sollen sie nur zurück.
  alter table public.einheiten disable trigger zaehlernummer_direkt_uebernehmen;
  alter table public.immobilien disable trigger zaehlernummer_direkt_uebernehmen;
  alter table public.zaehlerstand_historie disable trigger zaehlerablesung_zuordnen;
  alter table public.zaehlerstand_historie disable trigger zaehlerstand_historie_nachziehen;
  for r in select * from sicherung.zaehler_reparatur where lauf = '${lauf}' and zurueckgenommen_am is null and spalte is not null order by nr desc loop
    execute format('select to_jsonb(t) from public.%I t where id = $1 for update', r.tabelle) into v_ist using r.zeile;
    if v_ist -> r.spalte is distinct from r.nachher -> r.spalte then raise exception 'Nr. %: Der Wert wurde seit der Reparatur geändert.', r.nr; end if;
    execute format('update public.%I set %I = ($1 ->> $2)::%s where id = $3', r.tabelle, r.spalte, case r.spalte when 'mietvertrag_id' then 'uuid' when 'datum' then 'date' else 'text' end) using r.vorher, r.spalte, r.zeile;
    v_anzahl := v_anzahl + 1;
  end loop;
  -- Der aktuelle Stand folgt wieder der Historie; über den Trigger ginge die alte Nummer gleich wieder verloren
  for r in select distinct case when tabelle = 'einheiten' then zeile else (nachher ->> 'einheit_id')::uuid end as einheit_id,
                  case when tabelle = 'einheiten' then replace(spalte, '_zaehler', '') else nachher ->> 'zaehler_typ' end as typ
    from sicherung.zaehler_reparatur where lauf = '${lauf}' and zurueckgenommen_am is null and tabelle in ('einheiten', 'zaehlerstand_historie') loop
    if r.einheit_id is null then continue; end if;
    execute format('update public.einheiten e set %1$I = (select h.stand from public.zaehlerstand_historie h join public.zaehler z on z.id = h.zaehler_id where z.einheit_id = e.id and z.zaehler_typ = $2 and z.status = ''eingebaut'' and h.stand is not null order by h.datum desc, h.erstellt_am desc nulls last, h.id desc limit 1),
      %2$I = (select h.datum from public.zaehlerstand_historie h join public.zaehler z on z.id = h.zaehler_id where z.einheit_id = e.id and z.zaehler_typ = $2 and z.status = ''eingebaut'' and h.stand is not null order by h.datum desc, h.erstellt_am desc nulls last, h.id desc limit 1) where e.id = $1',
      r.typ || '_stand_aktuell', r.typ || '_stand_datum') using r.einheit_id, r.typ;
  end loop;
  alter table public.einheiten enable trigger zaehlernummer_direkt_uebernehmen;
  alter table public.immobilien enable trigger zaehlernummer_direkt_uebernehmen;
  alter table public.zaehlerstand_historie enable trigger zaehlerablesung_zuordnen;
  alter table public.zaehlerstand_historie enable trigger zaehlerstand_historie_nachziehen;
  if v_anzahl = 0 then raise exception 'Diesen Lauf gibt es nicht oder er ist schon zurückgenommen.'; end if;
  update sicherung.zaehler_reparatur set zurueckgenommen_am = now(), aktualisiert_am = now() where lauf = '${lauf}' and zurueckgenommen_am is null;
  insert into public.activity_logs (action, entity_type, entity_id, details)
  values ('zaehler_reparatur_zurueckgenommen', 'zaehler', '${lauf}', jsonb_build_object('kanal', 'skript', 'lauf', '${lauf}', 'anzahl', v_anzahl));
end $zurueck$;
commit;
select jsonb_agg(jsonb_build_object('nr', nr, 'schritt', schritt, 'zeile', zeile) order by nr) as ergebnis from sicherung.zaehler_reparatur where lauf = '${lauf}' and zurueckgenommen_am is not null;`;
