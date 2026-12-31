CREATE OR REPLACE FUNCTION clinic.storefront(hostname text, root_host text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH site AS (
    SELECT e.id, v.id AS version_id, v.version, v.published_at
    FROM public.establishments e LEFT JOIN public.tariff_versions v
      ON v.establishment_id=e.id AND v.status='published'
    WHERE e.slug=clinic.site(hostname,root_host)
  ), profile AS (
    SELECT e.slug,e.name_en,e.name_mr,e.name_hi,e.facility_type,e.medicine_system,
      e.registration_status,e.registration_number,e.registration_issued_on,e.registration_valid_until,
      NULL::text AS certificate_file_url,e.address,e.district,e.municipal_body,e.opening_hours,
      e.phone,e.whatsapp,e.emergency_phone,e.grievance_officer_name,e.grievance_officer_contact,
      e.grievance_instructions,
      COALESCE((SELECT jsonb_object_agg(lang,jsonb_strip_nulls(jsonb_build_object(
        'address',t->'address','district',t->'district','municipal_body',t->'municipal_body',
        'opening_hours',t->'opening_hours','grievance_officer_name',t->'grievance_officer_name',
        'grievance_instructions',t->'grievance_instructions',
        'medicine_system',t->'medicine_system','facility_type',t->'facility_type')))
        FROM jsonb_each(e.translations) AS l(lang,t) WHERE lang IN ('mr','hi')), '{}') AS translations
    FROM public.establishments e JOIN site ON site.id=e.id
  ), doctors AS (
    SELECT d.full_name,d.qualifications,d.council_name,d.council_reg_number,d.specialization,
      d.consultation_timings,d.display_order,
      COALESCE((SELECT jsonb_object_agg(lang,jsonb_strip_nulls(jsonb_build_object(
        'full_name',t->'full_name','qualifications',t->'qualifications','council_name',t->'council_name',
        'specialization',t->'specialization','consultation_timings',t->'consultation_timings')))
        FROM jsonb_each(d.translations) AS l(lang,t) WHERE lang IN ('mr','hi')), '{}') AS translations
    FROM public.practitioners d JOIN site ON site.id=d.establishment_id WHERE d.is_active
  ), rates AS (
    SELECT i.category,i.code,i.name_en,i.name_mr,i.name_hi,
      i.description_en,i.description_mr,i.description_hi,
      (i.standard_rate_paise / 100.0)::numeric(12,2)::text AS standard_rate_inr
    FROM public.tariff_items i JOIN site
      ON site.id=i.establishment_id AND site.version_id=i.version_id WHERE i.is_active
  ), localized(en,mr,hi) AS (
    SELECT to_jsonb(p)->>field,p.translations->'mr'->>field,p.translations->'hi'->>field
    FROM profile p CROSS JOIN unnest(ARRAY['address','district','municipal_body','opening_hours',
      'grievance_officer_name','grievance_instructions','medicine_system','facility_type']) AS f(field)
    UNION ALL
    SELECT to_jsonb(d)->>field,d.translations->'mr'->>field,d.translations->'hi'->>field
    FROM doctors d CROSS JOIN unnest(ARRAY['full_name','qualifications','council_name','specialization']) AS f(field)
    UNION ALL
    SELECT description_en,description_mr,description_hi FROM rates
  )
  SELECT jsonb_build_object(
    'establishment',to_jsonb(p),
    'practitioners',COALESCE((SELECT jsonb_agg(d ORDER BY d.display_order,d.full_name) FROM doctors d),'[]'),
    'tariffs',COALESCE((SELECT jsonb_agg(i ORDER BY i.category,i.code) FROM rates i),'[]'),
    'tariff_version',s.version,'published_at',s.published_at,
    'compliance',jsonb_build_object('registration_status',CASE
      WHEN p.registration_status='applied' THEN 'applied'
      WHEN p.registration_valid_until < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'expired'
      ELSE 'valid' END,
      'translations_complete',s.version_id IS NOT NULL
        AND trim(p.name_en)<>'' AND trim(p.name_mr)<>'' AND trim(p.name_hi)<>''
        AND NOT EXISTS (SELECT FROM rates WHERE trim(name_en)='' OR trim(name_mr)='' OR trim(name_hi)='')
        -- Optional copy may be absent entirely; populated copy needs all three languages.
        AND NOT EXISTS (SELECT FROM localized WHERE
          num_nonnulls(nullif(trim(en),''),nullif(trim(mr),''),nullif(trim(hi),'')) NOT IN (0,3))
        AND NOT EXISTS (SELECT FROM doctors d CROSS JOIN (VALUES ('mr'),('hi')) AS l(lang)
          WHERE jsonb_array_length(d.consultation_timings) <>
            COALESCE(jsonb_array_length(d.translations->lang->'consultation_timings'),0))))
  FROM site s CROSS JOIN profile p
$$
