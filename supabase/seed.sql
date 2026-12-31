-- LOCAL DEVELOPMENT ONLY. Fictional data and a known password: never load this into a hosted project.
-- Sign in at http://app.localhost:3000/login with owner@demo.test / demo-password-123
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email,
  extensions.crypt('demo-password-123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from (values ('10000000-0000-4000-8000-000000000001', 'owner@demo.test'), ('10000000-0000-4000-8000-000000000002', 'desk@demo.test')) u (id, email);
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text, 'email', jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now()
from auth.users where email like '%@demo.test';

insert into public.tenants (id, slug, name_en, name_mr, name_hi, facility_type, facility_subtype, systems, address, district, pincode, phone, whatsapp,
  emergency_phone, grievance_name, grievance_phone, grievance_email, opening_hours, published)
values ('20000000-0000-4000-8000-000000000001', 'demo', 'Demo Polyclinic', 'डेमो पॉलिक्लिनिक', 'डेमो पॉलीक्लिनिक', 'polyclinic', 'clinic',
  '{allopathy,ayurveda}', '12 Example Road', 'Pune', '411001', '020 0000 0000', '910000000000', '020 0000 0001', 'Reception manager', '020 0000 0002',
  'grievance@demo.test', E'Mon to Sat: 9 am to 1 pm, 5 pm to 9 pm', true);
insert into public.memberships (tenant_id, user_id, role) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'owner'),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'receptionist');
insert into public.registrations (tenant_id, kind, number, issued_on, expires_on)
values ('20000000-0000-4000-8000-000000000001', 'provisional', 'DEMO-0001', current_date - 30, current_date + 150);
insert into public.practitioners (tenant_id, name, qualification, council, registration_number, speciality, schedule, sort_order) values
  ('20000000-0000-4000-8000-000000000001', 'Dr. Demo Patil', 'MBBS, MD (Medicine)', 'Maharashtra Medical Council', 'DEMO-1001', 'General medicine',
   '[{"days":"Mon to Sat","hours":"9 am to 1 pm"}]', 1),
  ('20000000-0000-4000-8000-000000000001', 'Vaidya Demo Kulkarni', 'BAMS', 'Maharashtra Council of Indian Medicine', 'DEMO-2001', 'Ayurveda',
   '[{"days":"Mon, Wed, Fri","hours":"5 pm to 9 pm"}]', 2);

insert into public.tariff_versions (id, tenant_id, version) values ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1);
insert into public.tariff_items (tenant_id, version_id, category, code, name_en, name_mr, name_hi, unit, price_paise, sort_order)
select '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', c::public.tariff_category, code, en, mr, hi, unit, paise, ord
from (values
  ('opd', 'OPD-1', 'First consultation', 'पहिली सल्लामसलत', 'पहला परामर्श', 'per visit', 50000, 1),
  ('opd', 'OPD-2', 'Follow-up consultation', 'पुढील सल्लामसलत', 'अनुवर्ती परामर्श', 'per visit', 30000, 2),
  ('procedure', 'PRO-1', 'Wound dressing', 'जखमेची मलमपट्टी', 'घाव की ड्रेसिंग', 'per sitting', 25000, 1),
  ('procedure', 'PRO-2', 'Nebulisation', 'नेब्युलायझेशन', 'नेबुलाइज़ेशन', 'per sitting', 15000, 2),
  ('lab_test', 'LAB-1', 'Complete blood count (CBC)', 'संपूर्ण रक्त तपासणी (सीबीसी)', 'पूर्ण रक्त गणना (सीबीसी)', 'per test', 35000, 1),
  ('lab_test', 'LAB-2', 'Fasting blood sugar', 'उपाशीपोटी रक्तातील साखर', 'खाली पेट रक्त शर्करा', 'per test', 10050, 2)
) v (c, code, en, mr, hi, unit, paise, ord);
update public.tariff_versions set status = 'published', published_at = now() where id = '30000000-0000-4000-8000-000000000001';
insert into public.tariff_versions (id, tenant_id, version) values ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 2);
insert into public.tariff_items (tenant_id, version_id, category, code, name_en, name_mr, name_hi, unit, price_paise, sort_order)
select tenant_id, '30000000-0000-4000-8000-000000000002', category, code, name_en, name_mr, name_hi, unit, price_paise, sort_order
from public.tariff_items where version_id = '30000000-0000-4000-8000-000000000001';
