-- Keep storefront visibility consistent with the six-hour event booking fallback.
create or replace function public.public_business_storefront(business_key uuid)
returns jsonb language sql stable security definer set search_path = public as $$
 select jsonb_build_object(
  'business', jsonb_build_object(
    'id', b.id,
    'name', coalesce(nullif(trim(b.business_name),''), nullif(trim(b.full_name),''), b.username),
    'username', b.username,
    'avatarUrl', b.avatar_url,
    'description', coalesce(nullif(trim((to_jsonb(b)->>'business_description')),''), b.bio),
    'address', (to_jsonb(b)->>'business_address'),
    'city', b.location_city,
    'website', (to_jsonb(b)->>'business_website'),
    'hours', (to_jsonb(b)->'business_hours'),
    'currency', upper(coalesce(nullif(trim(b.currency),''),'USD'))),
  'menu', coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'price',p.price,
      'currency',upper(coalesce(nullif(trim(p.currency),''),nullif(trim(b.currency),''),'USD')),'type',p.type,
      'imageUrl',p.image_url,'available',p.available_quantity,'section',p.menu_section)
      order by p.menu_position nulls last, p.menu_section nulls last, p.name)
    from public.products p
    where p.business_id=b.id and p.event_id is null and p.is_active and p.price>0 and p.available_quantity>0), '[]'::jsonb),
  'events', coalesce((
    select jsonb_agg(ev order by (ev->>'startDate'))
    from (
      select jsonb_build_object('id',e.id,'name',e.event_name,'startDate',e.start_date,'endDate',e.end_date,
        'locationName',e.location_name,'imageUrl',e.image_url,'currency',upper(coalesce(nullif(trim(e.currency),''),'USD')),
        'hasTables', exists(select 1 from public.event_tables t where t.event_id=e.id and t.is_active and t.seat_price>0),
        'products', coalesce((
          select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'price',p.price,
            'type',p.type,'imageUrl',p.image_url,'available',p.available_quantity) order by (p.type='ticket') desc, p.price)
          from public.products p
          where p.event_id=e.id and p.is_active and p.price>0 and p.available_quantity>0), '[]'::jsonb)) as ev
      from public.events e
      where coalesce(e.business_id,e.user_id)=b.id and e.is_public and e.status in ('open','published')
        and coalesce(e.end_date,e.start_date + interval '6 hours') > now()
      order by e.start_date
      limit 20) upcoming), '[]'::jsonb))
 from public.profiles b
 where b.id=business_key and b.user_type='business';
$$;
