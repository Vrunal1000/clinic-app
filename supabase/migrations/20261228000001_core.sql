-- Core schema: tenancy, compliance content, tariff.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.member_role as enum ('owner', 'admin', 'doctor', 'receptionist');
create type public.facility_type as enum ('single_doctor_clinic', 'polyclinic', 'diagnostic_centre', 'day_care_centre', 'hospital');
create type public.facility_subtype as enum ('clinic', 'dispensary', 'mobile_dispensary', 'medical_laboratory', 'radio_diagnostic_centre', 'sample_collection_centre', 'day_care_centre', 'hospital', 'nursing_home', 'maternity_home', 'sanatorium');
create type public.medicine_system as enum ('allopathy', 'ayurveda', 'homoeopathy', 'unani', 'siddha', 'yoga_naturopathy');
create type public.plan_code as enum ('trial', 'starter', 'practice', 'hospital');
create type public.registration_kind as enum ('provisional', 'permanent', 'prior_law');
create type public.tariff_category as enum ('opd', 'procedure', 'lab_test', 'bed_room');
create type public.tariff_status as enum ('draft', 'published', 'superseded');

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'
    and slug not in ('app', 'www', 'api', 'admin', 'mail', 'static', 'status', 'support', 'help', 'gov')),
  name_en text not null check (length(btrim(name_en)) between 2 and 160),
  name_mr text not null default '',
  name_hi text not null default '',
  facility_type public.facility_type not null,
  facility_subtype public.facility_subtype not null,
  systems public.medicine_system[] not null check (cardinality(systems) > 0),
  bed_count integer not null default 0 check (bed_count between 0 and 10000),
  address text not null default '',
  district text not null default '',
  pincode text not null default '' check (pincode = '' or pincode ~ '^[1-9][0-9]{5}$'),
  phone text not null default '',
  whatsapp text not null default '' check (whatsapp = '' or whatsapp ~ '^[1-9][0-9]{9,14}$'),
  emergency_phone text not null default '',
  grievance_name text not null default '',
  grievance_phone text not null default '',
  grievance_email text not null default '',
  opening_hours text not null default '',
  published boolean not null default false,
  plan public.plan_code not null default 'trial',
  plan_expires_at timestamptz default now() + interval '30 days',
  poster_tariff_version integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subtype_matches_type check (
    (facility_type in ('single_doctor_clinic', 'polyclinic') and facility_subtype in ('clinic', 'dispensary', 'mobile_dispensary'))
    or (facility_type = 'diagnostic_centre' and facility_subtype in ('medical_laboratory', 'radio_diagnostic_centre', 'sample_collection_centre'))
    or (facility_type = 'day_care_centre' and facility_subtype = 'day_care_centre')
    or (facility_type = 'hospital' and facility_subtype in ('hospital', 'nursing_home', 'maternity_home', 'sanatorium'))),
  constraint beds_match_type check ((facility_type = 'hospital') = (bed_count > 0))
);

create table public.memberships (
  tenant_id uuid not null references public.tenants on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role public.member_role not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  email text not null check (email = lower(email)),
  role public.member_role not null check (role <> 'owner'),
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index invites_tenant_idx on public.invites (tenant_id);

create table public.domains (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  hostname text not null check (hostname = lower(hostname) and hostname ~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'),
  verification_token text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, hostname)
);
-- Only a verified claim is exclusive, so nobody can block a domain they do not control.
create unique index domains_verified_hostname on public.domains (hostname) where verified_at is not null;

create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  kind public.registration_kind not null,
  number text not null check (length(btrim(number)) between 1 and 100),
  issued_on date not null,
  expires_on date not null,
  certificate_path text,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  check (expires_on > issued_on),
  check (certificate_path is null or certificate_path like tenant_id::text || '/%')
);
create unique index one_current_registration on public.registrations (tenant_id) where is_current;

create table public.practitioners (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 160),
  qualification text not null check (length(btrim(qualification)) between 2 and 240),
  council text not null check (length(btrim(council)) between 2 and 160),
  registration_number text not null check (length(btrim(registration_number)) between 1 and 80),
  speciality text not null default '',
  schedule jsonb not null default '[]' check (jsonb_typeof(schedule) = 'array'),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, council, registration_number)
);

create table public.tariff_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  version integer not null check (version > 0),
  status public.tariff_status not null default 'draft',
  published_at timestamptz,
  published_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, version),
  unique (tenant_id, id)
);
create unique index one_draft_tariff on public.tariff_versions (tenant_id) where status = 'draft';
create unique index one_published_tariff on public.tariff_versions (tenant_id) where status = 'published';

create table public.tariff_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  version_id uuid not null,
  category public.tariff_category not null,
  code text not null check (length(btrim(code)) between 1 and 40),
  name_en text not null default '',
  name_mr text not null default '',
  name_hi text not null default '',
  unit text not null default '',
  price_paise bigint not null check (price_paise between 0 and 10000000000),
  sort_order integer not null default 0,
  foreign key (tenant_id, version_id) references public.tariff_versions (tenant_id, id) on delete cascade,
  unique (version_id, code),
  unique (tenant_id, version_id, id)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  created_at timestamptz not null default now()
);
create index audit_tenant_idx on public.audit_log (tenant_id, created_at desc);

-- Authorisation helpers -------------------------------------------------------
create function private.has_role(t uuid, roles public.member_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m
    where m.tenant_id = t and m.user_id = (select auth.uid()) and m.role = any (roles));
$$;
create function private.is_member(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m
    where m.tenant_id = t and m.user_id = (select auth.uid()));
$$;
create function private.is_manager(t uuid) returns boolean
language sql stable set search_path = '' as $$
  select private.has_role(t, array['owner', 'admin']::public.member_role[]);
$$;
create function private.has_paid_feature(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tenants x where x.id = t
    and x.plan in ('trial', 'practice', 'hospital')
    and (x.plan_expires_at is null or x.plan_expires_at > now()));
$$;

-- Triggers --------------------------------------------------------------------
create function private.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger tenants_touch before update on public.tenants for each row execute function private.touch();

-- Records who did what, never row contents, so patient data stays out of the log.
create function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (tenant_id, actor_id, action, entity, entity_id)
  values (coalesce(r ->> 'tenant_id', r ->> 'id')::uuid, auth.uid(), lower(tg_op), tg_table_name, coalesce(r ->> 'id', r ->> 'user_id'));
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['tenants', 'memberships', 'invites', 'domains', 'registrations', 'practitioners', 'tariff_versions', 'tariff_items'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;

create function private.guard_tariff_item() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v uuid; s public.tariff_status;
begin
  foreach v in array array_remove(array[
    case when tg_op <> 'INSERT' then old.version_id end,
    case when tg_op <> 'DELETE' then new.version_id end], null) loop
    select status into s from public.tariff_versions where id = v for share;
    if s is distinct from 'draft' and s is not null then
      raise exception 'Published tariffs cannot be changed' using errcode = 'P0001';
    end if;
  end loop;
  return coalesce(new, old);
end $$;
create trigger guard_tariff_item before insert or update or delete on public.tariff_items
  for each row execute function private.guard_tariff_item();

create function private.guard_last_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    -- Serialises concurrent owner changes; absent tenant means a cascading delete.
    perform 1 from public.tenants where id = old.tenant_id for update;
    if found and not exists (select 1 from public.memberships
      where tenant_id = old.tenant_id and role = 'owner' and user_id <> old.user_id) then
      raise exception 'An establishment must keep at least one owner' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger guard_last_owner before update or delete on public.memberships
  for each row execute function private.guard_last_owner();

-- RPCs ------------------------------------------------------------------------
create function public.create_tenant(p_slug text, p_name text, p_type public.facility_type,
  p_subtype public.facility_subtype, p_systems public.medicine_system[], p_beds integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if (select count(*) from public.memberships where user_id = auth.uid() and role = 'owner') >= 5 then
    raise exception 'Establishment limit reached' using errcode = 'P0001';
  end if;
  insert into public.tenants (slug, name_en, facility_type, facility_subtype, systems, bed_count)
  values (lower(p_slug), p_name, p_type, p_subtype, p_systems, p_beds) returning id into t;
  insert into public.memberships values (t, auth.uid(), 'owner');
  insert into public.tariff_versions (tenant_id, version) values (t, 1);
  return t;
end $$;

create function public.accept_invite(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.invites;
begin
  select * into i from public.invites
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and accepted_at is null and expires_at > now() for update;
  if i.id is null or i.email is distinct from lower(auth.jwt() ->> 'email') then
    raise exception 'Invitation is invalid or expired' using errcode = 'P0001';
  end if;
  insert into public.memberships values (i.tenant_id, auth.uid(), i.role) on conflict do nothing;
  update public.invites set accepted_at = now() where id = i.id;
  return i.tenant_id;
end $$;

create function public.publish_tariff(p_tenant uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare d public.tariff_versions; n uuid;
begin
  if not private.is_manager(p_tenant) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into d from public.tariff_versions where tenant_id = p_tenant and status = 'draft' for update;
  if d.id is null or not exists (select 1 from public.tariff_items where version_id = d.id) then
    raise exception 'Add at least one rate before publishing' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.tariff_items where version_id = d.id
    and (btrim(name_en) = '' or btrim(name_mr) = '' or btrim(name_hi) = '')) then
    raise exception 'Every rate needs an English, Marathi and Hindi name' using errcode = 'P0001';
  end if;
  update public.tariff_versions set status = 'superseded' where tenant_id = p_tenant and status = 'published';
  update public.tariff_versions set status = 'published', published_at = now(), published_by = auth.uid() where id = d.id;
  insert into public.tariff_versions (tenant_id, version) values (p_tenant, d.version + 1) returning id into n;
  insert into public.tariff_items (tenant_id, version_id, category, code, name_en, name_mr, name_hi, unit, price_paise, sort_order)
  select tenant_id, n, category, code, name_en, name_mr, name_hi, unit, price_paise, sort_order
  from public.tariff_items where version_id = d.id;
  return d.version;
end $$;

-- The only anonymous read path. Returns published, non-patient data.
create function public.get_storefront(p_host text, p_root text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tenant', to_jsonb(t) - array['plan', 'plan_expires_at', 'poster_tariff_version', 'created_at', 'updated_at', 'published'],
    'registration', (select to_jsonb(r) - array['tenant_id', 'is_current', 'created_at']
      from public.registrations r where r.tenant_id = t.id and r.is_current),
    'practitioners', coalesce((select jsonb_agg(to_jsonb(p) - array['tenant_id', 'active', 'created_at'] order by p.sort_order, p.name)
      from public.practitioners p where p.tenant_id = t.id and p.active), '[]'),
    'tariff', (select jsonb_build_object('version', v.version, 'published_at', v.published_at,
      'items', (select jsonb_agg(to_jsonb(i) - array['tenant_id', 'version_id'] order by i.category, i.sort_order, i.name_en)
        from public.tariff_items i where i.version_id = v.id))
      from public.tariff_versions v where v.tenant_id = t.id and v.status = 'published'))
  from public.tenants t
  where t.published and (
    lower(p_host) = t.slug || '.' || lower(p_root)
    or exists (select 1 from public.domains d where d.tenant_id = t.id and d.hostname = lower(p_host) and d.verified_at is not null))
  limit 1;
$$;

-- Grants and RLS --------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['tenants', 'memberships', 'invites', 'domains', 'registrations', 'practitioners', 'tariff_versions', 'tariff_items', 'audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select on public.tenants, public.memberships, public.domains, public.registrations, public.practitioners,
  public.tariff_versions, public.tariff_items, public.audit_log to authenticated;
-- Plan, slug and identifiers are deliberately not updatable by tenants.
grant update (name_en, name_mr, name_hi, facility_type, facility_subtype, systems, bed_count, address, district, pincode, phone,
  whatsapp, emergency_phone, grievance_name, grievance_phone, grievance_email, opening_hours, published, poster_tariff_version)
  on public.tenants to authenticated;
grant update (role), delete on public.memberships to authenticated;
grant select (id, tenant_id, email, role, expires_at, accepted_at, created_at), insert (tenant_id, email, role, token_hash), delete
  on public.invites to authenticated;
grant insert (tenant_id, hostname), delete on public.domains to authenticated;
grant insert, update, delete on public.registrations, public.practitioners, public.tariff_items to authenticated;

create policy read on public.tenants for select to authenticated using (private.is_member(id));
create policy edit on public.tenants for update to authenticated using (private.is_manager(id)) with check (private.is_manager(id));
create policy read on public.memberships for select to authenticated using (private.is_member(tenant_id));
create policy edit on public.memberships for update to authenticated
  using (private.has_role(tenant_id, '{owner}')) with check (private.has_role(tenant_id, '{owner}'));
create policy remove on public.memberships for delete to authenticated using (private.has_role(tenant_id, '{owner}'));
create policy manage on public.invites for all to authenticated using (private.has_role(tenant_id, '{owner}')) with check (private.has_role(tenant_id, '{owner}'));
create policy manage on public.domains for all to authenticated using (private.has_role(tenant_id, '{owner}')) with check (private.has_role(tenant_id, '{owner}'));
create policy read on public.audit_log for select to authenticated using (private.is_manager(tenant_id));
create policy read on public.tariff_versions for select to authenticated using (private.is_member(tenant_id));
do $$ declare t text; begin
  foreach t in array array['registrations', 'practitioners', 'tariff_items'] loop
    execute format('create policy read on public.%I for select to authenticated using (private.is_member(tenant_id))', t);
    execute format('create policy manage on public.%I for all to authenticated using (private.is_manager(tenant_id)) with check (private.is_manager(tenant_id))', t);
  end loop;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.get_storefront(text, text) to anon, authenticated, service_role;
grant execute on function public.create_tenant(text, text, public.facility_type, public.facility_subtype, public.medicine_system[], integer),
  public.accept_invite(text), public.publish_tariff(uuid) to authenticated;
revoke execute on all functions in schema private from public;
grant execute on function private.has_role(uuid, public.member_role[]), private.is_member(uuid), private.is_manager(uuid),
  private.has_paid_feature(uuid) to authenticated, service_role;

-- Certificates are public documents; writes are limited to the tenant's folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificates', 'certificates', true, 5242880, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
create policy certificates_write on storage.objects for insert to authenticated
  with check (bucket_id = 'certificates' and exists (select 1 from public.memberships m
    where m.user_id = (select auth.uid()) and m.role in ('owner', 'admin') and m.tenant_id::text = (storage.foldername(name))[1]));
