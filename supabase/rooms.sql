begin;
create schema if not exists cinema;
revoke all on schema cinema from public, anon, authenticated;
create table if not exists cinema.rooms (
 id uuid primary key default gen_random_uuid(), host uuid not null default gen_random_uuid(),
 url text not null default '', pos double precision not null default 0,
 playing boolean not null default false, stamp bigint not null
);
create table if not exists cinema.messages (
 id bigint generated always as identity primary key, room uuid not null references cinema.rooms(id) on delete cascade,
 nick text not null, body text not null, stamp bigint not null
);
create index if not exists cinema_room_messages on cinema.messages(room,id);
alter table cinema.rooms enable row level security;
alter table cinema.messages enable row level security;
create or replace function public.cinema_request(op text, rid uuid, secret uuid, payload jsonb, after_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 t bigint := floor(extract(epoch from clock_timestamp())*1000);
 r cinema.rooms%rowtype;
 msgs jsonb := '[]'; last_id bigint;
begin
 if op='create' then
  insert into cinema.rooms(stamp) values(t) returning * into r;
  return jsonb_build_object('id',r.id,'host',r.host);
 end if;
 select * into strict r from cinema.rooms where id=rid;
 if op='state' and payload <> '{}'::jsonb then
  if secret is distinct from r.host then raise exception 'Host required'; end if;
  if coalesce(payload->>'url','') !~ '^https://' or length(payload->>'url')>16000 or
   jsonb_typeof(payload->'pos') is distinct from 'number' or (payload->>'pos')::float8 < 0 or
   jsonb_typeof(payload->'playing') is distinct from 'boolean' then raise exception 'Invalid state'; end if;
  update cinema.rooms set url=payload->>'url', pos=(payload->>'pos')::float8,
    playing=(payload->>'playing')::boolean,stamp=t where id=rid;
  return '{}';
 elsif op='state' then
  if after_id is null then select coalesce(max(id),0) into last_id from cinema.messages where room=rid;
  else
   select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]'),coalesce(max(m.id),after_id)
    into msgs,last_id from (select id,nick,body from cinema.messages where room=rid and id>after_id and stamp>t-60000 order by id limit 100) m;
  end if;
  return jsonb_build_object('room',to_jsonb(r)-'host'-'id','now',t,'messages',msgs,'last',last_id);
 elsif op='chat' then
  if length(trim(coalesce(payload->>'nick',''))) not between 1 and 40 or length(trim(coalesce(payload->>'body',''))) not between 1 and 1000 then raise exception 'Invalid message'; end if;
  delete from cinema.messages where stamp<t-60000;
  insert into cinema.messages(room,nick,body,stamp) values(rid,payload->>'nick',payload->>'body',t);
  return '{}';
 end if;
 raise exception 'Unknown operation';
end $$;
revoke all on function public.cinema_request(text,uuid,uuid,jsonb,bigint) from public;
grant execute on function public.cinema_request(text,uuid,uuid,jsonb,bigint) to anon,authenticated;
commit;
