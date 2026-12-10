-- =====================================================================
-- Sensei · configuración de Supabase
-- Ejecutar UNA vez en Supabase > SQL Editor > New query > Run.
-- Se puede volver a ejecutar sin romper nada.
--
-- Sobre el inicio de sesión con contraseña:
--   Supabase ya lo trae hecho (Authentication). No hace falta SQL para eso.
--   Tú creas los usuarios desde Authentication > Users > Add user, y este
--   script prepara lo que necesita cada usuario ya identificado:
--   sus datos, su límite diario de IA y su carpeta de archivos.
-- =====================================================================

-- 1) Datos de cada usuario (todo el estado de la app, sin imágenes del juego ni notas de voz)
create table if not exists public.estado (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  datos       jsonb not null default '{}'::jsonb,
  actualizado timestamptz not null default now()
);
alter table public.estado enable row level security;
grant select, insert, update, delete on public.estado to authenticated;

drop policy if exists "estado: ver lo propio"      on public.estado;
drop policy if exists "estado: crear lo propio"    on public.estado;
drop policy if exists "estado: cambiar lo propio"  on public.estado;
drop policy if exists "estado: borrar lo propio"   on public.estado;
create policy "estado: ver lo propio"     on public.estado for select to authenticated using (auth.uid() = user_id);
create policy "estado: crear lo propio"   on public.estado for insert to authenticated with check (auth.uid() = user_id);
create policy "estado: cambiar lo propio" on public.estado for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "estado: borrar lo propio"  on public.estado for delete to authenticated using (auth.uid() = user_id);

-- 2) Uso diario de la IA (límite por usuario)
create table if not exists public.uso_ia (
  user_id uuid not null references auth.users(id) on delete cascade,
  dia     date not null default current_date,
  n       integer not null default 0,
  primary key (user_id, dia)
);
alter table public.uso_ia enable row level security;
grant select on public.uso_ia to authenticated;
drop policy if exists "uso_ia: ver lo propio" on public.uso_ia;
create policy "uso_ia: ver lo propio" on public.uso_ia for select to authenticated using (auth.uid() = user_id);
-- Solo el servidor (clave service_role) puede escribir: lo hace la función de abajo.

create or replace function public.usar_ia(p_user uuid, p_max integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v integer;
begin
  insert into public.uso_ia (user_id, dia, n) values (p_user, current_date, 1)
  on conflict (user_id, dia) do update set n = public.uso_ia.n + 1
  returning n into v;
  if v > p_max then return -1; end if;
  return v;
end;
$$;
revoke all on function public.usar_ia(uuid, integer) from public, anon, authenticated;
grant execute on function public.usar_ia(uuid, integer) to service_role;

-- 3) Almacén privado para los originales (PDF, Word, texto). Máximo 20 MB por archivo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'apuntes', 'apuntes', false, 20971520,
  array['application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/plain', 'text/markdown']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Cada usuario solo ve y gestiona los archivos de su carpeta (la primera parte de la ruta es su id)
drop policy if exists "apuntes: ver los propios"    on storage.objects;
drop policy if exists "apuntes: subir los propios"  on storage.objects;
drop policy if exists "apuntes: borrar los propios" on storage.objects;
create policy "apuntes: ver los propios" on storage.objects for select to authenticated
  using (bucket_id = 'apuntes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "apuntes: subir los propios" on storage.objects for insert to authenticated
  with check (bucket_id = 'apuntes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "apuntes: borrar los propios" on storage.objects for delete to authenticated
  using (bucket_id = 'apuntes' and (storage.foldername(name))[1] = auth.uid()::text);

-- 4) Bot de Telegram: copia de horario/avisos que manda la app y marcas de lo ya enviado.
-- Solo la usa la función /api/bot con la clave de servicio; nadie más tiene acceso.
create table if not exists public.bot_datos (
  clave text primary key,
  datos jsonb,
  avisos jsonb not null default '{}'::jsonb,
  actualizado timestamptz not null default now()
);
alter table public.bot_datos enable row level security;
revoke all on public.bot_datos from anon, authenticated;
