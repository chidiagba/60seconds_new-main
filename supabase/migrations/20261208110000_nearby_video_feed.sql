-- RLS remains in force; distance filtering and pagination happen on the server.
-- Support both deployed WKT text and the repository's PostgreSQL point column.
create or replace function public.video_location_axis(coordinates text, axis integer)
returns double precision language plpgsql immutable strict set search_path=public as $$
declare parts text[]; value double precision;
begin
 if axis not in (0,1) then return null; end if;
 parts:=regexp_match(trim(coordinates),'^(?:POINT\s*)?\(\s*([-+0-9.eE]+)[,\s]+([-+0-9.eE]+)\s*\)$','i');
 if parts is null then return null; end if;
 value:=parts[axis+1]::double precision;
 if not (value between case when axis=0 then -180 else -90 end and case when axis=0 then 180 else 90 end) then return null; end if;
 return value;
exception when numeric_value_out_of_range or invalid_text_representation then return null;
end $$;

alter table public.videos add column if not exists location_latitude double precision,
 add column if not exists location_longitude double precision;
create index if not exists videos_nearby_latitude on public.videos ((coalesce(location_latitude,public.video_location_axis(location_coordinates::text,1))));
create or replace function public.nearby_video_feed(latitude double precision, longitude double precision, radius_km double precision, page_limit integer default 20, page_offset integer default 0)
returns setof public.videos language plpgsql stable security invoker set search_path=public as $$
begin
 if latitude is null or longitude is null or radius_km is null or not (latitude between -90 and 90) or not (longitude between -180 and 180) or not (radius_km>0 and radius_km<=500) or page_limit is null or page_offset is null or page_limit not between 1 and 100 or page_offset<0 then raise exception 'Invalid nearby feed parameters'; end if;
 return query select v.* from public.videos v
 cross join lateral (select coalesce(v.location_latitude,public.video_location_axis(v.location_coordinates::text,1)) as lat,coalesce(v.location_longitude,public.video_location_axis(v.location_coordinates::text,0)) as lon) position
 where position.lat between greatest(-90.0,latitude-radius_km/110.0) and least(90.0,latitude+radius_km/110.0) and position.lon is not null
 and 6371 * 2 * asin(sqrt(least(1.0,greatest(0.0,
   power(sin(radians(position.lat-latitude)/2),2) + cos(radians(latitude))*cos(radians(position.lat))*power(sin(radians(position.lon-longitude)/2),2)))))<=radius_km
 order by v.created_at desc,v.id limit page_limit offset page_offset;
end $$;
revoke all on function public.nearby_video_feed(double precision,double precision,double precision,integer,integer) from public;
grant execute on function public.nearby_video_feed(double precision,double precision,double precision,integer,integer) to anon,authenticated;
