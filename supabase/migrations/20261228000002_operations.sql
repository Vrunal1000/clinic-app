-- Estimates, bills, appointments and complaints. Patient data: never readable by anon.
create type public.estimate_status as enum ('draft', 'issued', 'consented', 'declined');
create type public.bill_status as enum ('draft', 'finalized', 'cancelled');
create type public.line_kind as enum ('tariff', 'additional', 'emergency');
create type public.appointment_status as enum ('new', 'contacted', 'confirmed', 'closed');
create type public.complaint_status as enum ('open', 'in_progress', 'resolved');

create table public.counters (
  tenant_id uuid not null references public.tenants on delete cascade,
  name text not null,
  value bigint not null default 0,
  primary key (tenant_id, name)
);

create table public.estimates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete restrict,
  number bigint,
  patient_name text not null check (length(btrim(patient_name)) between 1 and 160),
  patient_phone text not null default '',
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  status public.estimate_status not null default 'draft',
  consent_name text,
  consent_relation text,
  consent_method text check (consent_method in ('signed_paper', 'signed_screen')),
  decided_at timestamptz,
  recorded_by uuid references auth.users on delete set null,
  issued_at timestamptz,
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  check (status <> 'consented' or (length(btrim(coalesce(consent_name, ''))) > 1 and consent_method is not null and decided_at is not null))
);

create table public.estimate_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  estimate_id uuid not null,
  description text not null check (length(btrim(description)) between 2 and 300),
  quantity integer not null check (quantity between 1 and 10000),
  unit_price_paise bigint not null check (unit_price_paise between 0 and 10000000000),
  foreign key (tenant_id, estimate_id) references public.estimates (tenant_id, id) on delete cascade,
  unique (tenant_id, id)
);
create index estimate_lines_parent on public.estimate_lines (tenant_id, estimate_id);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete restrict,
  number bigint,
  tariff_version_id uuid not null,
  patient_name text not null check (length(btrim(patient_name)) between 1 and 160),
  patient_phone text not null default '',
  practitioner_name text not null default '',
  status public.bill_status not null default 'draft',
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  total_paise bigint not null default 0 check (total_paise >= 0),
  replaces_bill_id uuid,
  cancel_reason text,
  finalized_at timestamptz,
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, tariff_version_id) references public.tariff_versions (tenant_id, id),
  foreign key (tenant_id, replaces_bill_id) references public.bills (tenant_id, id)
);
create index bills_recent on public.bills (tenant_id, created_at desc);

create table public.bill_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  bill_id uuid not null,
  kind public.line_kind not null default 'tariff',
  tariff_version_id uuid,
  tariff_item_id uuid,
  estimate_line_id uuid,
  emergency_reason text,
  description text not null check (length(btrim(description)) between 2 and 300),
  quantity integer not null check (quantity between 1 and 10000),
  unit_price_paise bigint not null check (unit_price_paise between 0 and 10000000000),
  amount_paise bigint generated always as (quantity * unit_price_paise) stored,
  foreign key (tenant_id, bill_id) references public.bills (tenant_id, id) on delete cascade,
  foreign key (tenant_id, tariff_version_id, tariff_item_id) references public.tariff_items (tenant_id, version_id, id),
  foreign key (tenant_id, estimate_line_id) references public.estimate_lines (tenant_id, id),
  check ((tariff_item_id is null) = (tariff_version_id is null)),
  check (kind <> 'tariff' or (tariff_item_id is not null and estimate_line_id is null)),
  check (kind <> 'additional' or (estimate_line_id is not null and tariff_item_id is null)),
  check (kind <> 'emergency' or (tariff_item_id is null and estimate_line_id is null and length(btrim(coalesce(emergency_reason, ''))) >= 5))
);
create index bill_lines_parent on public.bill_lines (tenant_id, bill_id);
create index bill_lines_estimate on public.bill_lines (estimate_line_id) where estimate_line_id is not null;

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 120),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  preferred_date date,
  preferred_time text not null default '' check (length(preferred_time) <= 40),
  practitioner_id uuid references public.practitioners on delete set null,
  kind text not null default 'appointment' check (kind in ('appointment', 'callback')),
  consent_at timestamptz not null,
  status public.appointment_status not null default 'new',
  created_at timestamptz not null default now()
);
create index appointments_recent on public.appointments (tenant_id, created_at desc);

create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete restrict,
  number bigint,
  complainant_name text not null check (length(btrim(complainant_name)) between 1 and 160),
  phone text not null default '',
  details text not null check (length(btrim(details)) between 5 and 4000),
  status public.complaint_status not null default 'open',
  resolution text not null default '',
  received_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (status <> 'resolved' or length(btrim(resolution)) >= 3),
  unique (tenant_id, number)
);

create table private.rate_limits (
  key text primary key, hits integer not null, resets_at timestamptz not null
);

-- Numbering -------------------------------------------------------------------
create function private.next_number(t uuid, n text) returns bigint
language sql security definer set search_path = '' as $$
  insert into public.counters values (t, n, 1)
  on conflict (tenant_id, name) do update set value = public.counters.value + 1 returning value;
$$;
create function private.number_complaint() returns trigger
language plpgsql security definer set search_path = '' as $$
begin new.number := private.next_number(new.tenant_id, 'complaint'); return new; end $$;
create trigger number_complaint before insert on public.complaints for each row execute function private.number_complaint();

-- Integrity guards ------------------------------------------------------------
create function private.guard_bill() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not private.has_paid_feature(new.tenant_id) then
      raise exception 'Billing is not included in the current plan' using errcode = 'P0001';
    end if;
    if new.status <> 'draft' then raise exception 'Bills start as drafts' using errcode = 'P0001'; end if;
    return new;
  end if;
  if old.status <> 'draft' and (tg_op = 'DELETE' or not (old.status = 'finalized' and new.status = 'cancelled'
      and (to_jsonb(new) - array['status', 'cancel_reason']) = (to_jsonb(old) - array['status', 'cancel_reason'])))
     -- Deleting a staff account may clear the author reference only.
     and (tg_op = 'DELETE' or (to_jsonb(new) - 'created_by') <> (to_jsonb(old) - 'created_by')) then
    raise exception 'Finalised bills cannot be changed' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
create trigger guard_bill before insert or update or delete on public.bills for each row execute function private.guard_bill();

create function private.guard_bill_line() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b public.bills; cap bigint; e record; used bigint;
begin
  if tg_op = 'UPDATE' and (new.bill_id, new.tenant_id) is distinct from (old.bill_id, old.tenant_id) then
    raise exception 'Bill lines cannot be moved' using errcode = 'P0001';
  end if;
  select * into b from public.bills where id = coalesce(new.bill_id, old.bill_id) for update;
  if b.id is not null and b.status <> 'draft' then
    raise exception 'Finalised bills cannot be changed' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then return old; end if;

  if new.kind = 'tariff' then
    if new.tariff_version_id is distinct from b.tariff_version_id then
      raise exception 'Rate does not belong to the tariff used for this bill' using errcode = 'P0001';
    end if;
    select price_paise, name_en into cap, new.description from public.tariff_items where id = new.tariff_item_id;
    if new.unit_price_paise > cap then
      raise exception 'Price exceeds the displayed rate' using errcode = 'P0001';
    end if;
  elsif new.kind = 'additional' then
    select l.quantity, l.unit_price_paise, l.description, s.status into e
    from public.estimate_lines l join public.estimates s on s.id = l.estimate_id
    where l.id = new.estimate_line_id and l.tenant_id = new.tenant_id for update of l;
    if e.status is distinct from 'consented' then
      raise exception 'Additional charges need a written estimate with recorded consent' using errcode = 'P0001';
    end if;
    new.description := e.description;
    select coalesce(sum(bl.quantity), 0) into used from public.bill_lines bl join public.bills x on x.id = bl.bill_id
    where bl.estimate_line_id = new.estimate_line_id and bl.id <> new.id and x.status <> 'cancelled';
    if new.unit_price_paise > e.unit_price_paise or used + new.quantity > e.quantity then
      raise exception 'Charge exceeds the consented estimate' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger guard_bill_line before insert or update or delete on public.bill_lines
  for each row execute function private.guard_bill_line();

create function private.guard_estimate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not private.has_paid_feature(new.tenant_id) then
      raise exception 'Estimates are not included in the current plan' using errcode = 'P0001';
    end if;
    if new.status <> 'draft' then raise exception 'Estimates start as drafts' using errcode = 'P0001'; end if;
  elsif tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Issued estimates cannot be deleted' using errcode = 'P0001'; end if;
  elsif old.status in ('consented', 'declined')
    and (to_jsonb(new) - array['created_by', 'recorded_by']) <> (to_jsonb(old) - array['created_by', 'recorded_by']) then
    raise exception 'A decided estimate cannot be changed' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;
create trigger guard_estimate before insert or update or delete on public.estimates for each row execute function private.guard_estimate();

create function private.guard_estimate_line() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v uuid; s public.estimate_status;
begin
  foreach v in array array_remove(array[
    case when tg_op <> 'INSERT' then old.estimate_id end,
    case when tg_op <> 'DELETE' then new.estimate_id end], null) loop
    select status into s from public.estimates where id = v for share;
    if s is not null and s <> 'draft' then
      raise exception 'Issued estimates cannot be changed' using errcode = 'P0001';
    end if;
  end loop;
  return coalesce(new, old);
end $$;
create trigger guard_estimate_line before insert or update or delete on public.estimate_lines
  for each row execute function private.guard_estimate_line();

-- RPCs ------------------------------------------------------------------------
create function public.issue_estimate(p_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare e public.estimates; n bigint;
begin
  select * into e from public.estimates where id = p_id for update;
  if e.id is null or not private.is_member(e.tenant_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if e.status <> 'draft' or not exists (select 1 from public.estimate_lines where estimate_id = p_id) then
    raise exception 'Only a draft with at least one line can be issued' using errcode = 'P0001';
  end if;
  n := private.next_number(e.tenant_id, 'estimate');
  update public.estimates set status = 'issued', number = n, issued_at = now() where id = p_id;
  return n;
end $$;

create function public.decide_estimate(p_id uuid, p_consented boolean, p_name text, p_relation text, p_method text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.estimates;
begin
  select * into e from public.estimates where id = p_id for update;
  if e.id is null or not private.is_member(e.tenant_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if e.status <> 'issued' then raise exception 'Issue the written estimate first' using errcode = 'P0001'; end if;
  update public.estimates set status = case when p_consented then 'consented' else 'declined' end::public.estimate_status,
    consent_name = p_name, consent_relation = p_relation, consent_method = p_method, decided_at = now(), recorded_by = auth.uid()
  where id = p_id;
end $$;

create function public.finalize_bill(p_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare b public.bills; subtotal bigint; n bigint;
begin
  select * into b from public.bills where id = p_id for update;
  if b.id is null or not private.is_member(b.tenant_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if b.status <> 'draft' then raise exception 'Bill is already finalised' using errcode = 'P0001'; end if;
  perform 1 from public.tariff_versions where id = b.tariff_version_id and status = 'published' for share;
  if not found then raise exception 'Rates have changed. Create a new bill from the current tariff' using errcode = 'P0001'; end if;
  select sum(amount_paise) into subtotal from public.bill_lines where bill_id = p_id;
  if subtotal is null then raise exception 'Add at least one line' using errcode = 'P0001'; end if;
  if b.discount_paise > subtotal then raise exception 'Discount exceeds the bill amount' using errcode = 'P0001'; end if;
  n := private.next_number(b.tenant_id, 'bill');
  update public.bills set status = 'finalized', number = n, total_paise = subtotal - b.discount_paise, finalized_at = now() where id = p_id;
  return n;
end $$;

create function public.cancel_bill(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bills;
begin
  select * into b from public.bills where id = p_id for update;
  if b.id is null or not private.is_manager(b.tenant_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if b.status <> 'finalized' or length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'A finalised bill and a reason are required' using errcode = 'P0001';
  end if;
  update public.bills set status = 'cancelled', cancel_reason = p_reason where id = p_id;
end $$;

-- Server-only: called after bot checks. Limits are applied atomically here.
create function public.hit_rate_limit(p_key text, p_max integer, p_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare h integer;
begin
  insert into private.rate_limits as r values (p_key, 1, now() + make_interval(secs => p_seconds))
  on conflict (key) do update set
    hits = case when r.resets_at < now() then 1 else r.hits + 1 end,
    resets_at = case when r.resets_at < now() then excluded.resets_at else r.resets_at end
  returning hits into h;
  return h <= p_max;
end $$;

create function public.purge_expired(p_days integer default 180) returns void
language sql security definer set search_path = '' as $$
  delete from public.appointments where created_at < now() - make_interval(days => greatest(p_days, 30));
  delete from private.rate_limits where resets_at < now();
  delete from public.invites where expires_at < now() - interval '30 days';
$$;

-- Grants and RLS --------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['counters', 'estimates', 'estimate_lines', 'bills', 'bill_lines', 'appointments', 'complaints'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('grant all on public.%I to service_role', t);
    if t <> 'counters' then
      execute format('create policy member on public.%I for all to authenticated using (private.is_member(tenant_id)) with check (private.is_member(tenant_id))', t);
      execute format('grant select on public.%I to authenticated', t);
      execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
    end if;
  end loop;
end $$;
-- Status, numbers, totals and consent change only through the RPCs above.
grant insert (tenant_id, patient_name, patient_phone, reason), update (patient_name, patient_phone, reason), delete on public.estimates to authenticated;
grant insert, update, delete on public.estimate_lines to authenticated;
grant insert (tenant_id, tariff_version_id, patient_name, patient_phone, practitioner_name, discount_paise, replaces_bill_id),
  update (patient_name, patient_phone, practitioner_name, discount_paise), delete on public.bills to authenticated;
grant insert (tenant_id, bill_id, kind, tariff_version_id, tariff_item_id, estimate_line_id, emergency_reason, description, quantity, unit_price_paise),
  update (quantity, unit_price_paise), delete on public.bill_lines to authenticated;
grant update (status) on public.appointments to authenticated;
grant insert (tenant_id, complainant_name, phone, details, received_at), update (status, resolution, resolved_at) on public.complaints to authenticated;

revoke execute on function public.issue_estimate(uuid), public.decide_estimate(uuid, boolean, text, text, text), public.finalize_bill(uuid),
  public.cancel_bill(uuid, text), public.hit_rate_limit(text, integer, integer), public.purge_expired(integer) from public, anon, authenticated;
grant execute on function public.issue_estimate(uuid), public.decide_estimate(uuid, boolean, text, text, text),
  public.finalize_bill(uuid), public.cancel_bill(uuid, text) to authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer), public.purge_expired(integer) to service_role;
revoke execute on all functions in schema private from public;
