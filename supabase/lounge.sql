begin;
create table if not exists cinema.guests (
 room uuid references cinema.rooms(id) on delete cascade, token uuid not null,
 seat smallint not null check(seat between 1 and 20), nick text not null, avatar text not null,
 seen timestamptz not null default now(), primary key(room,token),unique(room,seat)
);
alter table cinema.guests enable row level security;
alter table cinema.messages add column if not exists avatar text;
create table if not exists cinema.reactions (
 message bigint references cinema.messages(id) on delete cascade, token uuid not null,
 emoji text not null, primary key(message,token,emoji)
);
alter table cinema.reactions enable row level security;
create or replace function public.cinema_lounge(rid uuid, ticket uuid, op text, p jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 g cinema.guests%rowtype;
 recipient text;
 txt text;
 face text;
 symbol text := p->>'emoji';
 mid bigint;
 members jsonb;
 totals jsonb;
begin
 if ticket is null then raise exception 'Нет билета'; end if;
 if op='join' then
  perform 1 from cinema.rooms where id=rid for update;
  if not found then raise exception 'Комната не найдена'; end if;
  delete from cinema.guests where room=rid and seen < now()-interval '3 minutes';
  txt:=trim(p->>'nick'); face:=p->>'avatar';
  if coalesce(length(txt),0) not between 1 and 40 or coalesce((p->>'seat')::int,0) not between 1 and 20
    or face is null or not (face=any(array['🦊','🐈','🐼','🦉','🐸','🐰','🐻','🐧']) or
     (length(face)<12000 and face ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')) then raise exception 'Проверь ник, аватар и место'; end if;
  begin
   insert into cinema.guests(room,token,seat,nick,avatar) values(rid,ticket,(p->>'seat')::int,txt,face)
    on conflict(room,token) do update set seat=excluded.seat,nick=excluded.nick,avatar=excluded.avatar,seen=now();
  exception when unique_violation then raise exception 'Это место уже заняли. Выбери другое кресло.'; end;
 elsif op='leave' then
  delete from cinema.guests where room=rid and token=ticket;
 elsif op<>'seats' then
  select * into g from cinema.guests where room=rid and token=ticket;
  if not found then raise exception 'Выбери место заново'; end if;
  if op='presence' then
   update cinema.guests set seen=now() where room=rid and token=ticket;
  elsif op in ('gift','chat') then
   if op='gift' then
    select nick into recipient from cinema.guests where room=rid and seat=(p->>'seat')::int and token<>ticket
      and nick=p->>'recipient' and seen>now()-interval '3 minutes';
    if recipient is null then raise exception 'Выбери зрителя, который сейчас в зале'; end if;
    txt:=case p->>'item' when 'cola' then '🥤 Кола' when 'popcorn' then '🍿 Попкорн' when 'glasses' then '🕶️ 3D-очки' end || ' → ' || recipient;
   else txt:=trim(p->>'body'); end if;
   if coalesce(length(txt),0) not between 1 and 1000 then raise exception 'Проверь сообщение'; end if;
   delete from cinema.messages where room=rid and stamp<extract(epoch from now()-interval '12 hours')*1000;
   insert into cinema.messages(room,nick,body,stamp,avatar) values(rid,g.nick,txt,floor(extract(epoch from now())*1000),g.avatar);
  elsif op='react' then
   if symbol is null or symbol<>all(array['💛','😂','😍','😮','😢','😱','👏','🔥','🍿','👍']) then raise exception 'Выбери реакцию'; end if;
   select id into mid from cinema.messages where room=rid and id=(p->>'id')::bigint for update;
   if mid is null then raise exception 'Сообщение уже недоступно'; end if;
   delete from cinema.reactions where message=mid and token=ticket and emoji=symbol;
   if not found then insert into cinema.reactions values(mid,ticket,symbol); end if;
  else raise exception 'Неизвестное действие'; end if;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('seat',seat,'nick',nick,'avatar',avatar,'mine',token=ticket) order by seat),'[]') into members
 from cinema.guests where room=rid and seen>now()-interval '3 minutes';
 if op in ('presence','react') then
 select coalesce(jsonb_agg(to_jsonb(x)),'[]') into totals from (
 select m.id,r.emoji,count(*) as n,bool_or(r.token=ticket) as mine from cinema.messages m join cinema.reactions r on r.message=m.id
 where m.room=rid and m.id>coalesce((p->>'since')::bigint,0) group by m.id,r.emoji) x;
 end if;
 return jsonb_build_object('members',members,'reactions',totals);
end $$;
revoke all on function public.cinema_lounge(uuid,uuid,text,jsonb) from public;
grant execute on function public.cinema_lounge(uuid,uuid,text,jsonb) to anon,authenticated;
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
    into msgs,last_id from (select id,nick,body,avatar from cinema.messages where room=rid and id>after_id and stamp>t-60000 order by id limit 100) m;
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
