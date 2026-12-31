begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test');

create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated, anon;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","email":"b@example.test"}';
insert into ids values ('b', create_tenant('clinic-b', 'Clinic B', 'polyclinic', 'clinic', '{ayurveda}', 0));

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","email":"a@example.test"}';
insert into ids values ('a', create_tenant('clinic-a', 'Clinic A', 'single_doctor_clinic', 'clinic', '{allopathy}', 0));

-- Tenant isolation
select is((select count(*)::int from tenants), 1, 'member sees only own tenant');
select is((select count(*)::int from tariff_versions), 1, 'member sees only own tariff');
select throws_ok($$insert into practitioners (tenant_id, name, qualification, council, registration_number)
  values ((select v from ids where k = 'b'), 'Dr X', 'MBBS', 'MMC', '1')$$, '42501', null, 'cannot write to another tenant');
update tenants set name_en = 'Hacked' where id = (select v from ids where k = 'b');
reset role;
select is((select name_en from tenants where slug = 'clinic-b'), 'Clinic B', 'cross-tenant update has no effect');
set local role authenticated;
select throws_ok($$update tenants set plan = 'hospital'$$, '42501', null, 'tenant cannot change its own plan');
select throws_ok($$select publish_tariff((select v from ids where k = 'b'))$$, '42501', null, 'cannot publish another tenant tariff');

-- Tariff publishing
insert into tariff_items (tenant_id, version_id, category, code, name_en, price_paise)
  select tenant_id, id, 'opd', 'C1', 'Consultation', 50000 from tariff_versions;
select throws_ok($$select publish_tariff((select v from ids where k = 'a'))$$, 'P0001', null, 'untranslated tariff cannot be published');
update tariff_items set name_mr = 'सल्लामसलत', name_hi = 'परामर्श';
select is(publish_tariff((select v from ids where k = 'a')), 1, 'translated tariff publishes');
select throws_ok($$update tariff_items set price_paise = 1 where version_id = (select id from tariff_versions where status = 'published')$$,
  'P0001', null, 'published rates are immutable');

-- Billing cap
insert into bills (tenant_id, tariff_version_id, patient_name) select tenant_id, id, 'Patient' from tariff_versions where status = 'published';
select throws_ok($$insert into bill_lines (tenant_id, bill_id, tariff_version_id, tariff_item_id, description, quantity, unit_price_paise)
  select b.tenant_id, b.id, i.version_id, i.id, 'x', 1, 50001 from bills b join tariff_items i on i.version_id = b.tariff_version_id$$,
  'P0001', 'Price exceeds the displayed rate', 'one paisa above the displayed rate is rejected');
select lives_ok($$insert into bill_lines (tenant_id, bill_id, tariff_version_id, tariff_item_id, description, quantity, unit_price_paise)
  select b.tenant_id, b.id, i.version_id, i.id, 'xx', 1, 50000 from bills b join tariff_items i on i.version_id = b.tariff_version_id$$,
  'displayed rate is accepted');

-- Additional charges
insert into estimates (tenant_id, patient_name, reason) values ((select v from ids where k = 'a'), 'Patient', 'Extra dressing');
insert into estimate_lines (tenant_id, estimate_id, description, quantity, unit_price_paise) select tenant_id, id, 'Dressing', 1, 20000 from estimates;
create temp view add_line as select b.tenant_id, b.id bill_id, l.id line_id from bills b, estimate_lines l;
select throws_ok($$insert into bill_lines (tenant_id, bill_id, kind, estimate_line_id, description, quantity, unit_price_paise)
  select tenant_id, bill_id, 'additional', line_id, 'xx', 1, 20000 from add_line$$, 'P0001', null, 'additional charge without consent is rejected');
select throws_ok($$update estimates set status = 'consented'$$, '42501', null, 'consent cannot be set directly');
select is(issue_estimate((select id from estimates)), 1::bigint, 'estimate is issued');
select throws_ok($$select decide_estimate((select id from estimates), true, null, 'self', 'signed_paper')$$, '23514', null, 'consent needs a name');
select throws_ok($$select decide_estimate((select id from estimates), true, 'Patient', 'self', null)$$, '23514', null, 'consent needs a method');
select lives_ok($$select decide_estimate((select id from estimates), true, 'Patient', 'self', 'signed_paper')$$, 'consent is recorded');
select throws_ok($$insert into bill_lines (tenant_id, bill_id, kind, estimate_line_id, description, quantity, unit_price_paise)
  select tenant_id, bill_id, 'additional', line_id, 'xx', 2, 20000 from add_line$$, 'P0001', null, 'charge above estimate is rejected');
select throws_ok($$insert into bill_lines (tenant_id, bill_id, kind, description, quantity, unit_price_paise)
  select tenant_id, bill_id, 'emergency', 'Oxygen', 1, 100 from add_line$$, '23514', null, 'emergency charge needs a reason');
select is(finalize_bill((select id from bills)), 1::bigint, 'bill is finalised and numbered');
select throws_ok($$update bills set patient_name = 'Other'$$, 'P0001', null, 'finalised bill is immutable');
select throws_ok($$delete from bill_lines$$, 'P0001', null, 'finalised lines are immutable');

-- Anonymous access
set local role anon;
select throws_ok('select * from bills', '42501', null, 'anonymous visitors cannot read bills');
select is(get_storefront('clinic-a.example.test', 'example.test'), null, 'unpublished storefront is hidden');

select * from finish();
rollback;
