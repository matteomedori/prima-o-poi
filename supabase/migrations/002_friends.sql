-- =====================================================================
-- Prima o poi · 002_friends
-- Amici: richieste di amicizia, link d'invito e liste dei desideri
-- visibili agli amici in sola lettura.
--
-- Da eseguire DOPO 001_init.sql: incolla tutto nel SQL Editor di
-- Supabase ed esegui (Run). Lo script si può rieseguire senza errori.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Amicizie
-- ---------------------------------------------------------------------
-- Una riga per coppia di utenti, in qualunque direzione:
--   pending  = richiesta inviata da requester_id, in attesa di addressee_id
--   accepted = amici (si vedono a vicenda)
-- Rifiutare, annullare o rimuovere un'amicizia = eliminare la riga.
create table if not exists public.friendships (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  status       text not null default 'pending'
               constraint friendships_status_values check (status in ('pending', 'accepted')),
  created_at   timestamptz not null default now(),
  accepted_at  timestamptz,
  constraint friendships_not_self check (requester_id <> addressee_id),
  constraint friendships_accepted_at check ((status = 'accepted') = (accepted_at is not null))
);

-- Una sola riga per coppia, in entrambe le direzioni (A→B e B→A sono la stessa coppia)
create unique index if not exists friendships_pair_uidx
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_requester_idx on public.friendships (requester_id);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);

-- Regole di scrittura:
--  - i partecipanti e la data di creazione non cambiano mai
--  - accepted_at è sempre l'ora del server, impostata all'accettazione
--  - un'amicizia accettata non torna "pending" (per chiuderla la si elimina)
create or replace function public.friendships_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.id           := old.id;
    new.requester_id := old.requester_id;
    new.addressee_id := old.addressee_id;
    new.created_at   := old.created_at;
    if old.status = 'accepted' then
      if new.status <> 'accepted' then
        raise exception 'friendship_already_accepted';
      end if;
      new.accepted_at := old.accepted_at;
      return new;
    end if;
  else
    new.created_at := now();
  end if;
  new.accepted_at := case when new.status = 'accepted' then now() end;
  return new;
end;
$$;

drop trigger if exists friendships_before_write on public.friendships;
create trigger friendships_before_write
  before insert or update on public.friendships
  for each row execute function public.friendships_before_write();


-- ---------------------------------------------------------------------
-- 2. Link d'invito
-- ---------------------------------------------------------------------
-- Il codice è generato dal server (122 bit casuali): non si può indovinare.
-- Ogni invito vale una volta sola e scade dopo 7 giorni.
create table if not exists public.friend_invites (
  code       text primary key constraint friend_invites_code_format check (code ~ '^[0-9a-f]{32}$'),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at    timestamptz,
  used_by    uuid references auth.users (id) on delete set null
);

create index if not exists friend_invites_created_by_idx on public.friend_invites (created_by);


-- ---------------------------------------------------------------------
-- 3. Desideri: visibilità agli amici
-- ---------------------------------------------------------------------
alter table public.wishes
  add column if not exists visible_to_friends boolean not null default true;

-- Serve alla policy delle foto (trova il desiderio a cui appartiene un file)
create index if not exists wishes_foto_path_idx on public.wishes (foto_path) where foto_path is not null;


-- ---------------------------------------------------------------------
-- 4. Chi può vedere chi
-- ---------------------------------------------------------------------
-- Vero se target è l'utente stesso oppure un amico (amicizia accettata).
-- Le richieste "pending" non danno accesso a niente.
create or replace function public.can_view_user(target uuid)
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
         where f.status = 'accepted'
           and (
             (f.requester_id = target and f.addressee_id = (select auth.uid()))
             or (f.addressee_id = target and f.requester_id = (select auth.uid()))
           )
       )
     );
$$;

-- Una foto di Storage è visibile a un amico solo se appartiene a un desiderio
-- visibile agli amici e non eliminato.
create or replace function public.can_view_photo(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.wishes w
    where w.foto_path = object_name
      and w.user_id = public.photo_owner(object_name)
      and w.deleted_at is null
      and w.visible_to_friends
      and public.can_view_user(w.user_id)
  );
$$;


-- ---------------------------------------------------------------------
-- 5. Funzioni (RPC) per l'app
-- ---------------------------------------------------------------------
-- Tutte security definer con search_path vuoto, utilizzabili solo da utenti
-- collegati e limitate all'utente che le chiama (auth.uid()).
-- Gli errori sono codici brevi (es. invite_expired) che l'app traduce in italiano.

-- Ricerca profili per nome utente esatto o per prefisso (almeno 2 caratteri).
-- Restituisce solo id, nome utente e nome visualizzato (mai l'email)
-- e il rapporto con chi cerca: none | friend | outgoing | incoming.
create or replace function public.search_profiles(p_query text)
returns table (
  id            uuid,
  username      text,
  display_name  text,
  relation      text,
  friendship_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid),
       q  as (select lower(btrim(coalesce(p_query, ''), ' @')) as s)
  select p.id,
         p.username,
         p.display_name,
         case
           when f.id is null then 'none'
           when f.status = 'accepted' then 'friend'
           when f.requester_id = me.uid then 'outgoing'
           else 'incoming'
         end,
         f.id
  from me, q, public.profiles p
  left join public.friendships f
    on (f.requester_id = p.id and f.addressee_id = (select auth.uid()))
    or (f.addressee_id = p.id and f.requester_id = (select auth.uid()))
  where me.uid is not null
    and p.id <> me.uid
    and char_length(q.s) between 2 and 20
    and q.s ~ '^[a-z0-9_.]+$'
    -- "_" è un jolly di LIKE: va protetto
    and (p.username = q.s or p.username like replace(q.s, '_', '\_') || '%')
  order by (p.username = q.s) desc, p.username
  limit 20;
$$;

-- Amici e richieste dell'utente collegato, con il profilo dell'altra persona.
-- direction: friend | incoming (da accettare) | outgoing (in attesa).
-- wish_count: desideri visibili ancora da comprare (solo per gli amici).
create or replace function public.list_friendships()
returns table (
  id           uuid,
  status       text,
  direction    text,
  friend_id    uuid,
  username     text,
  display_name text,
  created_at   timestamptz,
  accepted_at  timestamptz,
  wish_count   integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid)
  select f.id,
         f.status,
         case
           when f.status = 'accepted' then 'friend'
           when f.requester_id = me.uid then 'outgoing'
           else 'incoming'
         end,
         p.id,
         p.username,
         p.display_name,
         f.created_at,
         f.accepted_at,
         case when f.status = 'accepted' then (
           select count(*)::integer
           from public.wishes w
           where w.user_id = p.id
             and w.visible_to_friends
             and w.deleted_at is null
             and w.stato = 'desiderato'
         ) end
  from me
  join public.friendships f on me.uid in (f.requester_id, f.addressee_id)
  join public.profiles p
    on p.id = case when f.requester_id = me.uid then f.addressee_id else f.requester_id end
  where me.uid is not null
  order by f.created_at desc;
$$;

-- Crea un link d'invito (codice casuale generato qui, non dal dispositivo).
create or replace function public.create_invite()
returns table (code text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid  uuid := auth.uid();
  v_code text;
  v_exp  timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  -- Limite contro gli abusi: al massimo 20 inviti attivi per persona
  if (select count(*) from public.friend_invites i
      where i.created_by = v_uid and i.used_at is null and i.expires_at > now()) >= 20 then
    raise exception 'too_many_invites';
  end if;
  v_code := replace(gen_random_uuid()::text, '-', '');
  insert into public.friend_invites as i (code, created_by)
  values (v_code, v_uid)
  returning i.expires_at into v_exp;
  return query select v_code, v_exp;
end;
$$;

-- Accetta un invito: crea (o conferma) l'amicizia con chi l'ha creato.
-- Restituisce il profilo del nuovo amico.
create or replace function public.accept_invite(p_code text)
returns table (friend_id uuid, username text, display_name text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid    uuid := auth.uid();
  v_invite public.friend_invites;
  v_friend public.friendships;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' then
    raise exception 'invite_not_found';
  end if;

  select * into v_invite from public.friend_invites i where i.code = p_code for update;
  if not found then
    raise exception 'invite_not_found';
  end if;
  if v_invite.created_by = v_uid then
    raise exception 'invite_own';
  end if;

  select * into v_friend
  from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(v_uid, v_invite.created_by)
    and greatest(f.requester_id, f.addressee_id) = greatest(v_uid, v_invite.created_by)
  for update;

  -- Già amici: l'invito non viene consumato (può riaprire il link senza errori)
  if not (found and v_friend.status = 'accepted') then
    if v_invite.used_at is not null then
      raise exception 'invite_used';
    end if;
    if v_invite.expires_at <= now() then
      raise exception 'invite_expired';
    end if;

    if v_friend.id is not null then
      update public.friendships f set status = 'accepted' where f.id = v_friend.id;
    else
      insert into public.friendships (requester_id, addressee_id, status)
      values (v_invite.created_by, v_uid, 'accepted');
    end if;

    update public.friend_invites i set used_at = now(), used_by = v_uid where i.code = p_code;
  end if;

  return query
    select p.id, p.username, p.display_name
    from public.profiles p
    where p.id = v_invite.created_by;
end;
$$;


-- ---------------------------------------------------------------------
-- 6. Permessi (GRANT espliciti)
-- ---------------------------------------------------------------------
revoke all on table public.friendships    from anon, authenticated;
revoke all on table public.friend_invites from anon, authenticated;

-- Amicizie: leggere le proprie, inviare una richiesta (solo il destinatario:
-- il mittente è sempre chi chiama), accettare (solo lo stato), eliminare.
grant select, delete            on table public.friendships to authenticated;
grant insert (addressee_id)     on table public.friendships to authenticated;
grant update (status)           on table public.friendships to authenticated;

-- Inviti: si creano e si accettano solo con le funzioni; si possono vedere
-- e revocare i propri.
grant select (code, created_at, expires_at, used_at) on table public.friend_invites to authenticated;
grant delete on table public.friend_invites to authenticated;

revoke all on function public.can_view_user(uuid)            from public, anon, authenticated;
revoke all on function public.can_view_photo(text)           from public, anon, authenticated;
revoke all on function public.friendships_before_write()     from public, anon, authenticated;
revoke all on function public.search_profiles(text)          from public, anon, authenticated;
revoke all on function public.list_friendships()             from public, anon, authenticated;
revoke all on function public.create_invite()                from public, anon, authenticated;
revoke all on function public.accept_invite(text)            from public, anon, authenticated;

grant execute on function public.can_view_user(uuid)  to authenticated;
grant execute on function public.can_view_photo(text) to authenticated;
grant execute on function public.search_profiles(text) to authenticated;
grant execute on function public.list_friendships()    to authenticated;
grant execute on function public.create_invite()       to authenticated;
grant execute on function public.accept_invite(text)   to authenticated;


-- ---------------------------------------------------------------------
-- 7. Row Level Security
-- ---------------------------------------------------------------------
alter table public.friendships    enable row level security;
alter table public.friend_invites enable row level security;

-- Amicizie: ognuno vede solo quelle in cui è coinvolto
drop policy if exists "friendships: lettura delle proprie" on public.friendships;
create policy "friendships: lettura delle proprie"
  on public.friendships for select
  to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

-- Inviare una richiesta: solo a nome proprio e solo "pending"
drop policy if exists "friendships: invio richiesta" on public.friendships;
create policy "friendships: invio richiesta"
  on public.friendships for insert
  to authenticated
  with check (
    requester_id = (select auth.uid())
    and addressee_id <> (select auth.uid())
    and status = 'pending'
  );

-- Accettare: solo il destinatario, solo una richiesta in attesa
drop policy if exists "friendships: accettazione (destinatario)" on public.friendships;
create policy "friendships: accettazione (destinatario)"
  on public.friendships for update
  to authenticated
  using (addressee_id = (select auth.uid()) and status = 'pending')
  with check (addressee_id = (select auth.uid()) and status = 'accepted');

-- Rifiutare (destinatario), annullare (mittente) o rimuovere un amico (entrambi)
drop policy if exists "friendships: rifiuto, annullamento o rimozione" on public.friendships;
create policy "friendships: rifiuto, annullamento o rimozione"
  on public.friendships for delete
  to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

-- Inviti: solo i propri
drop policy if exists "friend_invites: lettura dei propri" on public.friend_invites;
create policy "friend_invites: lettura dei propri"
  on public.friend_invites for select
  to authenticated
  using (created_by = (select auth.uid()));

drop policy if exists "friend_invites: revoca dei propri" on public.friend_invites;
create policy "friend_invites: revoca dei propri"
  on public.friend_invites for delete
  to authenticated
  using (created_by = (select auth.uid()));

-- Desideri: il proprietario vede tutto (anche gli eliminati, per la
-- sincronizzazione); gli amici solo quelli visibili e non eliminati.
-- Le policy di scrittura di 001 restano invariate: solo sui propri.
drop policy if exists "wishes: lettura" on public.wishes;
create policy "wishes: lettura"
  on public.wishes for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (
      visible_to_friends
      and deleted_at is null
      and public.can_view_user(user_id)
    )
  );

-- Profili: "profiles: lettura" di 001 usa can_view_user, quindi ora include
-- gli amici. Per gli altri c'è solo search_profiles (nome utente e nome).

-- Foto: il proprietario vede la propria cartella; gli amici solo le foto
-- dei desideri visibili e non eliminati.
drop policy if exists "wish-photos: lettura" on storage.objects;
create policy "wish-photos: lettura"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'wish-photos'
    and (
      public.photo_owner(name) = (select auth.uid())
      or public.can_view_photo(name)
    )
  );
