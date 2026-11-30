-- 30.11.2026, Review zu 20261130100000: Fehlte bei einer Indexanpassung ein Indexstand (NULL), wurde die Prüfung
-- NULL statt false — und ein CHECK lässt NULL durch. Die Höhe nach § 557b Abs. 1 BGB wäre dann ungeprüft geblieben.
-- coalesce(…, false) schließt das; sonst unverändert.

alter table public.mieterhoehungen drop constraint mieterhoehungen_index_angaben;
alter table public.mieterhoehungen add constraint mieterhoehungen_index_angaben check (
  case when begruendungsart = 'index' then coalesce(
        index_alt_monat is not null and index_neu_monat is not null
    and index_alt_wert > 0 and index_neu_wert > 0
    and index_alt_monat = date_trunc('month', index_alt_monat::timestamp)::date
    and index_neu_monat = date_trunc('month', index_neu_monat::timestamp)::date
    and index_neu_monat > index_alt_monat
    -- § 557b Abs. 1 BGB: höchstens im Verhältnis der Indexstände (weniger ist immer erlaubt)
    and neue_kaltmiete * index_alt_wert <= alte_kaltmiete * index_neu_wert
    -- § 557b Abs. 3 Satz 3 BGB: ab Beginn des übernächsten Monats nach Zugang der Erklärung
    and wirksam_ab >= (date_trunc('month', verlangt_am::timestamp) + interval '2 months')::date,
    false)
  else num_nonnulls(index_alt_monat, index_alt_wert, index_neu_monat, index_neu_wert) = 0
  end
);
