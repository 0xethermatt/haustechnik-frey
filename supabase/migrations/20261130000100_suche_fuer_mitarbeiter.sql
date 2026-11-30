-- Suche nach Kunden und offenen Aufträgen für alle Mitarbeiter: „Benz“ findet „Karl Benz“, auch wenn der
-- Mitarbeiter dem Auftrag noch nicht zugewiesen ist. Die Suche liefert nur Name, Ort und Auftragstitel.
-- Beim Auswählen eines Auftrags wird der Mitarbeiter ihm zugewiesen (auftrag_beitreten); erst dann sieht er
-- alle Details (Kontaktdaten, Berichte …). Toleriert Tippfehler („Bens“) und mehrere Wörter („Karl Mannheim“).

-- Wortvergleich: Alle Suchwörter müssen vorkommen (exakt oder bei Wörtern ab 4 Zeichen ähnlich).
create or replace function public.suchtext_passt(p_haystack text, p_query text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(
    strpos(lower(p_haystack), w) > 0
    or (length(w) >= 4 and extensions.word_similarity(w, lower(p_haystack)) >= 0.55)
  ), false)
  from (
    select lower(x) as w from unnest(regexp_split_to_array(trim(coalesce(p_query, '')), '\s+')) as x where x <> '' limit 5
  ) t
$$;

create or replace function public.kunden_suchen(p_query text)
returns table (
  id uuid,
  customer_number integer,
  display_name text,
  postal_code text,
  city text,
  einsatzorte jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.customer_number,
    coalesce(nullif(c.company_name, ''), trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, ''))),
    c.billing_postal_code, c.billing_city,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'label', l.label, 'street', l.street,
        'postal_code', l.postal_code, 'city', l.city) order by l.created_at)
      from public.einsatzorte l where l.customer_id = c.id and l.archived_at is null
    ), '[]'::jsonb)
  from public.kunden c
  where public.ist_mitglied()
    and length(trim(coalesce(p_query, ''))) >= 2
    and c.archived_at is null
    and public.suchtext_passt(c.search_text, p_query)
  order by (strpos(c.search_text, lower(trim(p_query))) > 0) desc, c.last_name nulls last, c.company_name
  limit 10
$$;

create or replace function public.auftraege_suchen(p_query text)
returns table (
  id uuid,
  job_number integer,
  title text,
  status public.auftragsstatus,
  category public.auftragskategorie,
  start_date date,
  customer_id uuid,
  customer_number integer,
  first_name text,
  last_name text,
  company_name text,
  street text,
  postal_code text,
  city text,
  assigned boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select j.id, j.job_number, j.title, j.status, j.category, j.start_date,
    c.id, c.customer_number, c.first_name, c.last_name, c.company_name,
    e.street, e.postal_code, e.city,
    public.darf_auftrag_sehen(j.id)
  from public.auftraege j
  join public.kunden c on c.id = j.customer_id
  left join public.einsatzorte e on e.id = j.service_location_id
  where public.ist_mitglied()
    and length(trim(coalesce(p_query, ''))) >= 2
    and j.archived_at is null
    and j.status <> 'abgerechnet'
    and public.suchtext_passt(
      concat_ws(' ', c.search_text, j.title, 'a-' || j.job_number::text, e.street, e.postal_code, e.city), p_query)
  order by public.darf_auftrag_sehen(j.id) desc, j.start_date desc
  limit 15
$$;

-- Mitarbeiter übernimmt einen offenen Auftrag (z. B. um beim gleichen Kunden weiterzuarbeiten).
create or replace function public.auftrag_beitreten(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.auftraege%rowtype;
  v_employee uuid := public.aktuelle_mitarbeiter_id();
begin
  if not public.ist_mitglied() then
    perform public.app_fehler('FORBIDDEN', 'Keine Berechtigung.');
  end if;
  select * into v_job from public.auftraege where id = p_job_id;
  if not found then
    perform public.app_fehler('NOT_FOUND', 'Auftrag nicht gefunden.');
  end if;
  if v_job.archived_at is not null or v_job.status = 'abgerechnet' then
    perform public.app_fehler('LOCKED', 'Dieser Auftrag ist abgeschlossen oder abgerechnet.');
  end if;
  if public.ist_buero() and v_employee is null then
    return jsonb_build_object('id', p_job_id, 'joined', false);
  end if;
  if v_employee is null then
    perform public.app_fehler('FORBIDDEN', 'Kein Mitarbeiterdatensatz mit diesem Konto verknüpft.');
  end if;
  insert into public.auftragszuweisungen (job_id, employee_id) values (p_job_id, v_employee) on conflict do nothing;
  return jsonb_build_object('id', p_job_id, 'joined', true);
end;
$$;

grant execute on function public.suchtext_passt(text, text), public.kunden_suchen(text), public.auftraege_suchen(text),
  public.auftrag_beitreten(uuid) to authenticated;
