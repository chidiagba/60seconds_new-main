\set ON_ERROR_STOP on
begin;
create function pg_temp.check_result(ok boolean,label text) returns void language plpgsql as $$ begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
insert into auth.users(id,email) values('de730000-0000-0000-0000-000000000001','nearby-review@example.test');
insert into profiles(id,email,user_type,country_code) values('de730000-0000-0000-0000-000000000001','nearby-review@example.test','business','NG');
insert into videos(id,user_id,title,video_url,location_latitude,location_longitude,created_at)
values
('de730000-0000-0000-0000-000000000002','de730000-0000-0000-0000-000000000001','West of dateline','https://example.test/a.mp4',0,179.95,now()),
('de730000-0000-0000-0000-000000000003','de730000-0000-0000-0000-000000000001','East of dateline','https://example.test/b.mp4',0,-179.95,now()-interval '1 second'),
('de730000-0000-0000-0000-000000000004','de730000-0000-0000-0000-000000000001','Zero coordinates','https://example.test/c.mp4',0,0,now()-interval '2 seconds');
update videos set location_coordinates=point(location_longitude,location_latitude),location_latitude=null,location_longitude=null where id='de730000-0000-0000-0000-000000000002';
select pg_temp.check_result((select count(*)=2 from nearby_video_feed(0,180,30,20,0)),'dateline distance includes both hemispheres');
select pg_temp.check_result((select id='de730000-0000-0000-0000-000000000002' from nearby_video_feed(0,180,30,1,0)),'first nearby page is bounded and ordered');
select pg_temp.check_result((select id='de730000-0000-0000-0000-000000000003' from nearby_video_feed(0,180,30,1,1)),'second nearby page advances');
select pg_temp.check_result((select id='de730000-0000-0000-0000-000000000004' from nearby_video_feed(0,0,30,20,0)),'zero coordinates remain valid');
do $$ begin
 begin
  perform * from nearby_video_feed(91,0,30,20,0);
  raise exception 'FAILED: invalid latitude accepted';
 exception when raise_exception then if sqlerrm like 'FAILED:%' then raise; end if; end;
end $$;
select pg_temp.check_result((select not prosecdef from pg_proc where oid='public.nearby_video_feed(double precision,double precision,double precision,integer,integer)'::regprocedure),'nearby RPC retains caller RLS');
rollback;
