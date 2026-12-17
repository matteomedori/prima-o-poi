-- =====================================================================
-- Prima o poi — 004: immagine del profilo (avatar)
-- Da eseguire nel SQL Editor di Supabase DOPO 001, 002 e 003.
-- Si può rieseguire senza problemi.
-- (Nota: ridefinisce get_invite_preview con una colonna in più; se in
-- futuro rieseguissi 003, Postgres darebbe errore senza cambiare nulla:
-- basta rieseguire anche questo file.)
--
-- - profiles.avatar_path ("{user_id}/avatar.jpg" nel bucket privato "avatars"),
--   profiles.avatar_updated_at (versione: cambia a ogni nuova foto) e
--   profiles.avatar_thumb (miniatura 96x96 in JPEG, come data URL di pochi KB,
--   usata solo nell'anteprima del link d'invito: vedi sotto)
-- - Chi vede l'avatar: l'utente stesso, gli amici (accepted) e chi ha una
--   richiesta di amicizia in attesa con lui (in entrambe le direzioni), così
--   si riconosce chi chiede l'amicizia. Gli estranei no (vedono l'iniziale).
-- - Ognuno scrive solo il proprio avatar.
--
-- Anteprima dell'invito (get_invite_preview): chi apre il link non ha ancora
-- un account, quindi non può scaricare l'avatar dal bucket privato. Un URL
-- firmato di Storage non si può creare da SQL (la firma la fa il servizio
-- Storage con la chiave segreta del progetto), quindi la funzione restituisce
-- la miniatura salvata nel profilo, già pronta da mostrare (data URL).
-- Nessun percorso, id o altro dato viene esposto.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Colonne del profilo
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists avatar_path       text;
alter table public.profiles add column if not exists avatar_updated_at timestamptz;
alter table public.profiles add column if not exists avatar_thumb      text;

-- L'avatar può stare solo nella cartella del proprietario
alter table public.profiles drop constraint if exists profiles_avatar_path_format;
alter table public.profiles add constraint profiles_avatar_path_format
  check (avatar_path is null or avatar_path = id::text || '/avatar.jpg');

-- Miniatura: solo JPEG in base64, al massimo ~24 KB
alter table public.profiles drop constraint if exists profiles_avatar_thumb_format;
alter table public.profiles add constraint profiles_avatar_thumb_format
  check (
    avatar_thumb is null
    or (
      char_length(avatar_thumb) <= 32000
      and avatar_thumb ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
    )
  );

-- Senza avatar non restano versione o miniatura
alter table public.profiles drop constraint if exists profiles_avatar_consistent;
alter table public.profiles add constraint profiles_avatar_consistent
  check (avatar_path is not null or (avatar_updated_at is null and avatar_thumb is null));


-- ---------------------------------------------------------------------
-- 2. Chi può vedere l'avatar di chi
-- ---------------------------------------------------------------------
-- Vero se target è l'utente stesso oppure se tra i due c'è un'amicizia,
-- accettata o in attesa (in qualunque direzione).
create or replace function public.can_view_avatar(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target is not null
     and (select auth.uid()) is not null
     and (
       target = (select auth.uid())
       or exists (
         select 1
         from public.friendships f
         where f.status in ('pending', 'accepted')
           and (
             (f.requester_id = target and f.addressee_id = (select auth.uid()))
             or (f.addressee_id = target and f.requester_id = (select auth.uid()))
           )
       )
     );
$$;


-- ---------------------------------------------------------------------
-- 3. Storage: bucket privato "avatars", percorso {user_id}/avatar.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: lettura" on storage.objects;
create policy "avatars: lettura"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatars'
    and name = public.photo_owner(name)::text || '/avatar.jpg'
    and public.can_view_avatar(public.photo_owner(name))
  );

drop policy if exists "avatars: caricamento del proprio" on storage.objects;
create policy "avatars: caricamento del proprio"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and name = (select auth.uid())::text || '/avatar.jpg'
  );

drop policy if exists "avatars: sostituzione del proprio" on storage.objects;
create policy "avatars: sostituzione del proprio"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg')
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');

drop policy if exists "avatars: eliminazione del proprio" on storage.objects;
create policy "avatars: eliminazione del proprio"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');


-- ---------------------------------------------------------------------
-- 4. Funzioni (RPC)
-- ---------------------------------------------------------------------

-- Avatar delle persone con cui c'è un'amicizia (accettata o in attesa).
-- Solo percorso e versione: i byte si scaricano da Storage, con le policy sopra.
create or replace function public.list_friend_avatars()
returns table (friend_id uuid, avatar_path text, avatar_updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid)
  select p.id, p.avatar_path, p.avatar_updated_at
  from me
  join public.friendships f on me.uid in (f.requester_id, f.addressee_id)
  join public.profiles p
    on p.id = case when f.requester_id = me.uid then f.addressee_id else f.requester_id end
  where me.uid is not null
    and f.status in ('pending', 'accepted');
$$;

-- Anteprima dell'invito, ora con la miniatura dell'avatar di chi invita.
-- Cambia il tipo restituito: va eliminata e ricreata.
drop function if exists public.get_invite_preview(text);
create function public.get_invite_preview(p_code text)
returns table (username text, display_name text, status text, avatar_url text)
language sql
stable
security definer
set search_path = ''
as $$
  with invite as (
    select
      p.username,
      p.display_name,
      case
        when i.used_at is not null then 'used'
        when i.expires_at <= now() then 'expired'
        else 'valid'
      end as status,
      case when p.avatar_path is not null then p.avatar_thumb end as avatar_url
    from public.friend_invites i
    join public.profiles p on p.id = i.created_by
    where i.code = lower(btrim(p_code))
  )
  select invite.username, invite.display_name, invite.status, invite.avatar_url from invite
  union all
  select null::text, null::text, 'not_found'::text, null::text
  where not exists (select 1 from invite);
$$;


-- ---------------------------------------------------------------------
-- 5. Permessi (GRANT espliciti)
-- ---------------------------------------------------------------------
-- Profili: oltre a nome utente e nome visualizzato, ognuno aggiorna il proprio
-- avatar (la policy "profiles: modifica del proprio" limita alla propria riga,
-- il vincolo profiles_avatar_path_format alla propria cartella).
grant update (avatar_path, avatar_updated_at, avatar_thumb) on table public.profiles to authenticated;

revoke all on function public.can_view_avatar(uuid)       from public, anon, authenticated;
revoke all on function public.list_friend_avatars()       from public, anon, authenticated;
revoke all on function public.get_invite_preview(text)    from public, anon, authenticated;

grant execute on function public.can_view_avatar(uuid)    to authenticated;
grant execute on function public.list_friend_avatars()    to authenticated;
grant execute on function public.get_invite_preview(text) to anon, authenticated;
