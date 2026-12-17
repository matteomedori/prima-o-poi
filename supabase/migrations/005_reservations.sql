-- =====================================================================
-- Prima o poi — 005: prenotazione dei regali ("Lo prendo io")
-- Da eseguire nel SQL Editor di Supabase DOPO 001, 002, 003 e 004.
-- Si può rieseguire senza problemi.
--
-- REGOLA FONDAMENTALE: il proprietario di un desiderio non deve MAI sapere
-- se qualcuno l'ha prenotato (è una sorpresa). Gli amici del proprietario
-- invece lo vedono, così non lo regalano in due.
--
-- Come è garantito:
-- - ogni lettura di public.reservations (policy e funzioni) esclude per prima
--   cosa le righe in cui chi legge è il proprietario del desiderio;
-- - le funzioni usabili via RPC restituiscono false o nessuna riga quando
--   chi chiama è il proprietario;
-- - la tabella wishes non cambia: la sincronizzazione dei desideri non porta
--   con sé niente delle prenotazioni;
-- - gli errori non dicono nulla: il proprietario che prova a prenotare un suo
--   desiderio riceve sempre lo stesso errore di permesso, che il desiderio sia
--   prenotato o no (la policy viene controllata prima del vincolo unico),
--   e nessuna modifica ai propri desideri fallisce perché sono prenotati.
--
-- Annullare una prenotazione = eliminare la riga: ogni riga è una
-- prenotazione attiva, quindi il vincolo unico su wish_id basta a impedire
-- due prenotazioni sullo stesso desiderio.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tabella
-- ---------------------------------------------------------------------
create table if not exists public.reservations (
  id            uuid primary key default gen_random_uuid(),
  -- "on update cascade": se il proprietario cambiasse l'id di un suo desiderio,
  -- un vincolo senza azione darebbe errore solo per quelli prenotati (e glielo rivelerebbe)
  wish_id       uuid not null references public.wishes (id) on delete cascade on update cascade,
  wish_owner_id uuid not null references auth.users (id) on delete cascade, -- impostato dal trigger
  reserved_by   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status        text not null default 'reserved'
                constraint reservations_status_values check (status in ('reserved', 'purchased')),
  note          text constraint reservations_note_length check (note is null or char_length(note) <= 500),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint reservations_one_per_wish unique (wish_id),
  constraint reservations_not_owner check (reserved_by <> wish_owner_id)
);

create index if not exists reservations_reserved_by_idx on public.reservations (reserved_by);
create index if not exists reservations_owner_idx on public.reservations (wish_owner_id, reserved_by);

-- Regole di scrittura:
--  - il proprietario è sempre quello vero del desiderio (non lo sceglie l'app)
--  - proprietario, chi prenota e data di creazione non cambiano più
--  - updated_at è sempre l'ora del server
-- Il trigger non dà mai errori: se qualcosa non va ci pensano policy e vincoli,
-- così nessuno può usarlo per scoprire se un desiderio esiste.
create or replace function public.reservations_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.wish_owner_id := (select w.user_id from public.wishes w where w.id = new.wish_id);
    new.created_at := now();
  else
    -- wish_id resta libero solo per la cascata dalla tabella wishes:
    -- gli utenti non possono cambiarlo (permessi solo su status e note)
    new.id            := old.id;
    new.wish_owner_id := old.wish_owner_id;
    new.reserved_by   := old.reserved_by;
    new.created_at    := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists reservations_before_write on public.reservations;
create trigger reservations_before_write
  before insert or update on public.reservations
  for each row execute function public.reservations_before_write();


-- ---------------------------------------------------------------------
-- 2. Amicizia rimossa: spariscono le prenotazioni tra i due
-- ---------------------------------------------------------------------
-- Vale in entrambe le direzioni: le prenotazioni di A sui desideri di B
-- e quelle di B sui desideri di A.
create or replace function public.friendships_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.reservations r
  where (r.reserved_by = old.requester_id and r.wish_owner_id = old.addressee_id)
     or (r.reserved_by = old.addressee_id and r.wish_owner_id = old.requester_id);
  return old;
end;
$$;

drop trigger if exists friendships_after_delete on public.friendships;
create trigger friendships_after_delete
  after delete on public.friendships
  for each row execute function public.friendships_after_delete();


-- ---------------------------------------------------------------------
-- 3. Controlli usati dalle policy
-- ---------------------------------------------------------------------
-- Vero se chi chiama può prenotare il desiderio: è amico (accepted) del
-- proprietario, il desiderio è visibile agli amici, non eliminato, non
-- comprato dal proprietario e nessuno l'ha già prenotato.
-- Per il proprietario è SEMPRE falso (anche se il desiderio è prenotato),
-- quindi chiamarla non gli dice nulla.
create or replace function public.can_reserve_wish(p_wish_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.wishes w
       where w.id = p_wish_id
         and w.user_id <> (select auth.uid())
         and w.deleted_at is null
         and w.visible_to_friends
         and w.stato = 'desiderato'
         and public.can_view_user(w.user_id)
         and not exists (select 1 from public.reservations r where r.wish_id = w.id)
     );
$$;


-- ---------------------------------------------------------------------
-- 4. Funzioni (RPC) per l'app
-- ---------------------------------------------------------------------

-- I miei regali: le prenotazioni fatte da chi chiama, con i dati del desiderio.
-- available = il desiderio si può ancora regalare (non eliminato, non comprato
-- dal proprietario, ancora visibile agli amici). Se non lo è, restano nome e
-- prezzo (chi ha prenotato li conosceva già) ma non link e foto.
-- La nota privata si legge solo da qui: la tabella non la mostra a nessuno.
create or replace function public.list_my_reservations()
returns table (
  id                 uuid,
  wish_id            uuid,
  owner_id           uuid,
  owner_username     text,
  owner_display_name text,
  status             text,
  note               text,
  created_at         timestamptz,
  updated_at         timestamptz,
  available          boolean,
  nome               text,
  prezzo             numeric,
  categoria          text,
  link               text,
  foto_path          text,
  foto_updated_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid),
       mine as (
         select r.*,
                w.nome as w_nome,
                w.prezzo as w_prezzo,
                w.categoria as w_categoria,
                w.link as w_link,
                w.foto_path as w_foto_path,
                w.foto_updated_at as w_foto_updated_at,
                coalesce(
                  w.user_id = r.wish_owner_id
                  and w.deleted_at is null
                  and w.visible_to_friends
                  and w.stato = 'desiderato'
                  and public.can_view_user(r.wish_owner_id),
                  false
                ) as is_available
         from me
         join public.reservations r on r.reserved_by = me.uid
         left join public.wishes w on w.id = r.wish_id
         where me.uid is not null
           and r.wish_owner_id <> me.uid
       )
  select m.id,
         m.wish_id,
         m.wish_owner_id,
         p.username,
         p.display_name,
         m.status,
         m.note,
         m.created_at,
         m.updated_at,
         m.is_available,
         m.w_nome,
         m.w_prezzo,
         m.w_categoria,
         case when m.is_available then m.w_link end,
         case when m.is_available then m.w_foto_path end,
         case when m.is_available then m.w_foto_updated_at end
  from mine m
  left join public.profiles p on p.id = m.wish_owner_id
  order by m.created_at;
$$;

-- Prenotazioni sui desideri di un amico (per il dettaglio e la griglia).
-- Solo desideri che chi chiama può vedere; nessuna riga se p_friend_id è
-- chi chiama. reserved_by si vede solo se è chi chiama o un suo amico:
-- altrimenti l'app mostra "da un altro amico". Mai la nota.
create or replace function public.list_friend_reservations(p_friend_id uuid)
returns table (wish_id uuid, status text, mine boolean, reserved_by uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid)
  select r.wish_id,
         r.status,
         r.reserved_by = me.uid,
         case when r.reserved_by = me.uid or public.can_view_user(r.reserved_by) then r.reserved_by end
  from me
  join public.reservations r on r.wish_owner_id = p_friend_id
  join public.wishes w on w.id = r.wish_id and w.user_id = r.wish_owner_id
  where me.uid is not null
    and p_friend_id is not null
    and p_friend_id <> me.uid
    and r.wish_owner_id <> me.uid
    and w.deleted_at is null
    and w.visible_to_friends
    and public.can_view_user(p_friend_id);
$$;


-- ---------------------------------------------------------------------
-- 5. Permessi (GRANT espliciti)
-- ---------------------------------------------------------------------
-- anon: niente. authenticated: solo le colonne che servono.
-- - lettura: mai la nota (solo da list_my_reservations) né chi ha prenotato
--   (solo da list_friend_reservations, e solo se è un amico di chi legge)
-- - inserimento: solo il desiderio e la nota (chi prenota è sempre chi
--   chiama, il proprietario lo imposta il trigger, lo stato parte da 'reserved')
-- - modifica: solo stato e nota
revoke all on table public.reservations from anon, authenticated;

grant select (id, wish_id, wish_owner_id, status, created_at, updated_at)
  on table public.reservations to authenticated;
grant insert (wish_id, note) on table public.reservations to authenticated;
grant update (status, note)  on table public.reservations to authenticated;
grant delete                 on table public.reservations to authenticated;

revoke all on function public.reservations_before_write()      from public, anon, authenticated;
revoke all on function public.friendships_after_delete()       from public, anon, authenticated;
revoke all on function public.can_reserve_wish(uuid)           from public, anon, authenticated;
revoke all on function public.list_my_reservations()           from public, anon, authenticated;
revoke all on function public.list_friend_reservations(uuid)   from public, anon, authenticated;

grant execute on function public.can_reserve_wish(uuid)         to authenticated;
grant execute on function public.list_my_reservations()         to authenticated;
grant execute on function public.list_friend_reservations(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 6. Row Level Security
-- ---------------------------------------------------------------------
alter table public.reservations enable row level security;

-- Lettura: MAI il proprietario del desiderio. Gli altri solo se hanno
-- prenotato loro oppure se vedono il desiderio come amici del proprietario.
drop policy if exists "reservations: lettura (mai il proprietario)" on public.reservations;
create policy "reservations: lettura (mai il proprietario)"
  on public.reservations for select
  to authenticated
  using (
    wish_owner_id <> (select auth.uid())
    and (
      reserved_by = (select auth.uid())
      or exists (
        select 1
        from public.wishes w
        where w.id = reservations.wish_id
          and w.user_id = reservations.wish_owner_id
          and w.deleted_at is null
          and w.visible_to_friends
          and public.can_view_user(w.user_id)
      )
    )
  );

-- Prenotare: a proprio nome, solo se can_reserve_wish lo permette
drop policy if exists "reservations: prenotazione (amici)" on public.reservations;
create policy "reservations: prenotazione (amici)"
  on public.reservations for insert
  to authenticated
  with check (
    reserved_by = (select auth.uid())
    and status = 'reserved'
    and public.can_reserve_wish(wish_id)
  );

-- Modificare (stato, nota) e annullare: solo chi ha prenotato
drop policy if exists "reservations: modifica (chi ha prenotato)" on public.reservations;
create policy "reservations: modifica (chi ha prenotato)"
  on public.reservations for update
  to authenticated
  using (reserved_by = (select auth.uid()))
  with check (reserved_by = (select auth.uid()));

drop policy if exists "reservations: annullamento (chi ha prenotato)" on public.reservations;
create policy "reservations: annullamento (chi ha prenotato)"
  on public.reservations for delete
  to authenticated
  using (reserved_by = (select auth.uid()));
