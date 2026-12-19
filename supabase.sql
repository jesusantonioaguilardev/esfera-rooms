-- Esfera Rooms · ejecutar completo en Supabase > SQL Editor (se puede re-ejecutar)

create table if not exists profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null,
  is_admin boolean not null default false
);

create table if not exists rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  max_players int not null check (max_players between 2 and 500),
  status text not null default 'open' check (status in ('open','voting','closed')),
  created_by uuid not null references profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists room_members (
  room_id uuid references rooms on delete cascade,
  user_id uuid references profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table if not exists photos (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  path text not null,
  created_at timestamptz not null default now(),
  unique (room_id, user_id)
);

create table if not exists votes (
  photo_id uuid references photos on delete cascade,
  voter_id uuid references profiles on delete cascade,
  score int not null check (score between 1 and 10),
  primary key (photo_id, voter_id)
);

-- helpers (security definer para evitar recursión en RLS)
create or replace function is_admin() returns boolean
language sql security definer set search_path = public stable as
$$ select coalesce((select is_admin from profiles where id = auth.uid()), false) $$;

create or replace function is_member(r uuid) returns boolean
language sql security definer set search_path = public stable as
$$ select exists (select 1 from room_members where room_id = r and user_id = auth.uid()) $$;

-- perfil automático al registrarse (nunca admin desde el cliente)
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'),''), nullif(split_part(coalesce(new.email,''),'@',1),''), 'Jugador'), 40));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- unirse a una sala por código (valida cupo y estado)
create or replace function join_room(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r rooms; n int;
begin
  select * into r from rooms where code = upper(trim(p_code));
  if not found then raise exception 'Sala no encontrada'; end if;
  if exists (select 1 from room_members where room_id = r.id and user_id = auth.uid()) then return r.id; end if;
  if r.status <> 'open' then raise exception 'La sala ya no acepta jugadores'; end if;
  select count(*) into n from room_members where room_id = r.id;
  if n >= r.max_players then raise exception 'La sala está llena'; end if;
  insert into room_members (room_id, user_id) values (r.id, auth.uid());
  return r.id;
end $$;

-- top 10 (solo con la sala cerrada, o el admin)
create or replace function room_results(p_room uuid)
returns table (photo_id uuid, path text, player text, avg_score numeric, votes int)
language plpgsql security definer set search_path = public stable as $$
begin
  if not (is_admin() or (is_member(p_room) and (select status from rooms where id = p_room) = 'closed')) then
    raise exception 'Resultados no disponibles';
  end if;
  return query
    select p.id, p.path, pr.display_name, round(avg(v.score)::numeric, 2), count(v.score)::int
    from photos p join profiles pr on pr.id = p.user_id
    left join votes v on v.photo_id = p.id
    where p.room_id = p_room
    group by p.id, p.path, pr.display_name
    order by avg(v.score) desc nulls last, count(v.score) desc
    limit 10;
end $$;

-- RLS
alter table profiles enable row level security;
alter table rooms enable row level security;
alter table room_members enable row level security;
alter table photos enable row level security;
alter table votes enable row level security;

drop policy if exists p_profiles_read on profiles;
create policy p_profiles_read on profiles for select to authenticated using (true);

drop policy if exists p_rooms_read on rooms;
create policy p_rooms_read on rooms for select to authenticated using (is_admin() or is_member(id));
drop policy if exists p_rooms_admin on rooms;
create policy p_rooms_admin on rooms for all to authenticated
  using (is_admin()) with check (is_admin() and created_by = auth.uid());

drop policy if exists p_members_read on room_members;
create policy p_members_read on room_members for select to authenticated using (is_admin() or is_member(room_id));

drop policy if exists p_photos_read on photos;
create policy p_photos_read on photos for select to authenticated using (is_admin() or is_member(room_id));
drop policy if exists p_photos_insert on photos;
create policy p_photos_insert on photos for insert to authenticated with check (
  user_id = auth.uid() and is_member(room_id)
  and (select status from rooms where id = room_id) = 'open');
drop policy if exists p_photos_delete on photos;
create policy p_photos_delete on photos for delete to authenticated using (
  is_admin() or (user_id = auth.uid() and (select status from rooms where id = room_id) = 'open'));

-- votos: solo propios, solo en fase de votación, nunca a tu propia foto
drop policy if exists p_votes_read on votes;
create policy p_votes_read on votes for select to authenticated using (voter_id = auth.uid());
drop policy if exists p_votes_write on votes;
create policy p_votes_write on votes for all to authenticated
  using (voter_id = auth.uid())
  with check (
    voter_id = auth.uid()
    and exists (select 1 from photos p join rooms r on r.id = p.room_id
                where p.id = photo_id and p.user_id <> auth.uid()
                  and is_member(r.id) and r.status = 'voting'));

-- Storage: bucket público de lectura; escritura solo en tu carpeta
insert into storage.buckets (id, name, public) values ('spheres','spheres', true)
  on conflict (id) do nothing;
drop policy if exists s_upload on storage.objects;
create policy s_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'spheres' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists s_update on storage.objects;
create policy s_update on storage.objects for update to authenticated
  using (bucket_id = 'spheres' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists s_delete on storage.objects;
create policy s_delete on storage.objects for delete to authenticated
  using (bucket_id = 'spheres' and (storage.foldername(name))[1] = auth.uid()::text);

-- Para volver admin a alguien (después de que se registre):
--   update profiles set is_admin = true where id = (select id from auth.users where email = 'TU_CORREO');
