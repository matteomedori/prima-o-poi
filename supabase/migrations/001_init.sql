-- =====================================================================
-- Prima o poi · 001_init
-- Account, profili, desideri sincronizzati e foto su Storage.
--
-- Incolla tutto nel SQL Editor di Supabase ed esegui (Run).
-- Lo script si può rieseguire senza errori: crea solo ciò che manca
-- e ricrea funzioni, trigger e policy.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Visibilità: CHI può vedere i dati di CHI
-- ---------------------------------------------------------------------
-- Tutte le policy di LETTURA passano da questa funzione.
-- Fase 1: ognuno vede solo se stesso.
-- Fase amici: basterà aggiungere qui una condizione, per esempio
--   or exists (select 1 from public.friendships f
--              where f.status = 'accepted'
--                and ((f.user_a = target and f.user_b = auth.uid())
--                  or (f.user_b = target and f.user_a = auth.uid())))
-- senza toccare le policy di tabelle e Storage.
create or replace function public.can_view_user(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target is not null and target = (select auth.uid());
$$;

-- Ricava il proprietario dal percorso di una foto "{user_id}/{wish_id}.jpg"
create or replace function public.photo_owner(object_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when split_part(object_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(object_name, '/', 1)::uuid
  end;
$$;


-- ---------------------------------------------------------------------
-- 2. Profili
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null unique
               constraint profiles_username_format check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text constraint profiles_display_name_length check (char_length(display_name) <= 60),
  created_at   timestamptz not null default now()
);

-- Alla registrazione crea il profilo, con il nome utente passato nei metadata
-- (supabase.auth.signUp({ options: { data: { username, display_name } } })).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    lower(trim(new.raw_user_meta_data ->> 'username')),
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
      lower(trim(new.raw_user_meta_data ->> 'username'))
    )
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Controllo del nome utente prima della registrazione (usabile anche da non loggati).
-- Dice solo se il nome è libero, non restituisce altri dati.
create or replace function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.profiles where username = lower(trim(p_username))
  );
$$;


-- ---------------------------------------------------------------------
-- 3. Desideri
-- ---------------------------------------------------------------------
-- Stessi campi del modello locale (IndexedDB) + campi per la sincronizzazione.
create table if not exists public.wishes (
  id              uuid primary key,                       -- generato dal dispositivo
  user_id         uuid not null default auth.uid()
                  references auth.users (id) on delete cascade,
  nome            text not null constraint wishes_nome_length check (char_length(nome) between 1 and 300),
  link            text not null default '',
  prezzo          numeric(12, 2) constraint wishes_prezzo_positive check (prezzo >= 0),
  foto_path       text,                                   -- "{user_id}/{id}.jpg" nel bucket wish-photos
  foto_updated_at timestamptz,                            -- versione della foto (per la cache sui dispositivi)
  categoria       text not null default '',
  priorita        text not null default 'media'
                  constraint wishes_priorita_values check (priorita in ('bassa', 'media', 'alta')),
  note            text not null default '',
  stato           text not null default 'desiderato'
                  constraint wishes_stato_values check (stato in ('desiderato', 'comprato')),
  data_aggiunta   timestamptz not null default now(),
  data_acquisto   timestamptz,
  updated_at      timestamptz not null default now(),     -- ora della modifica sul dispositivo
  deleted_at      timestamptz,                            -- eliminazione "soft", si propaga
  synced_at       timestamptz not null default now()      -- ora di arrivo sul server (impostata dal trigger)
);

-- Richiesto: ricerca per utente e data di modifica
create index if not exists wishes_user_updated_idx on public.wishes (user_id, updated_at);
-- Usato dalla sincronizzazione per scaricare "ciò che è arrivato dopo l'ultima volta"
create index if not exists wishes_user_synced_idx on public.wishes (user_id, synced_at);

-- Regole di scrittura:
--  - updated_at viene dal dispositivo, ma non può essere nel futuro (oltre 5 minuti)
--  - conflitto: se arriva una versione PIÙ VECCHIA di quella salvata, viene ignorata
--  - il proprietario non può cambiare
--  - synced_at è sempre l'ora del server
create or replace function public.wishes_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := least(coalesce(new.updated_at, now()), now() + interval '5 minutes');
  if tg_op = 'UPDATE' then
    if new.updated_at < old.updated_at then
      return null; -- vince l'updated_at più recente: la riga resta com'è
    end if;
    new.user_id := old.user_id;
  end if;
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists wishes_before_write on public.wishes;
create trigger wishes_before_write
  before insert or update on public.wishes
  for each row execute function public.wishes_before_write();


-- ---------------------------------------------------------------------
-- 4. Permessi (GRANT espliciti)
-- ---------------------------------------------------------------------
-- anon (non loggato): nessun accesso alle tabelle, solo il controllo del nome utente.
-- authenticated: solo le operazioni che servono; le righe accessibili le decide la RLS.
grant usage on schema public to anon, authenticated;

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.wishes   from anon, authenticated;

grant select on table public.profiles to authenticated;
grant update (username, display_name) on table public.profiles to authenticated;
-- niente insert (lo fa il trigger) né delete (si cancella con l'account)

grant select, insert, update on table public.wishes to authenticated;
-- niente delete: le eliminazioni sono "soft" (deleted_at)

revoke all on function public.can_view_user(uuid)       from public, anon, authenticated;
revoke all on function public.photo_owner(text)         from public, anon, authenticated;
revoke all on function public.username_available(text)  from public, anon, authenticated;
revoke all on function public.handle_new_user()         from public, anon, authenticated;
revoke all on function public.wishes_before_write()     from public, anon, authenticated;

grant execute on function public.can_view_user(uuid)      to authenticated;
grant execute on function public.photo_owner(text)        to authenticated;
grant execute on function public.username_available(text) to anon, authenticated;


-- ---------------------------------------------------------------------
-- 5. Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.wishes   enable row level security;

-- Profili
drop policy if exists "profiles: lettura" on public.profiles;
create policy "profiles: lettura"
  on public.profiles for select
  to authenticated
  using (public.can_view_user(id));

drop policy if exists "profiles: modifica del proprio" on public.profiles;
create policy "profiles: modifica del proprio"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Desideri: lettura tramite can_view_user (estendibile agli amici),
-- scrittura SOLO sui propri.
drop policy if exists "wishes: lettura" on public.wishes;
create policy "wishes: lettura"
  on public.wishes for select
  to authenticated
  using (public.can_view_user(user_id));

drop policy if exists "wishes: inserimento dei propri" on public.wishes;
create policy "wishes: inserimento dei propri"
  on public.wishes for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "wishes: modifica dei propri" on public.wishes;
create policy "wishes: modifica dei propri"
  on public.wishes for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- 6. Storage: bucket privato per le foto
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wish-photos', 'wish-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- La RLS su storage.objects è già attiva in ogni progetto Supabase
-- (la tabella appartiene a Supabase: non serve, e non si può, riattivarla qui).

-- Lettura: tramite can_view_user, come per i desideri (estendibile agli amici)
drop policy if exists "wish-photos: lettura" on storage.objects;
create policy "wish-photos: lettura"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'wish-photos'
    and public.can_view_user(public.photo_owner(name))
  );

-- Scrittura: solo nella propria cartella e solo con il formato {user_id}/{wish_id}.jpg
drop policy if exists "wish-photos: caricamento nella propria cartella" on storage.objects;
create policy "wish-photos: caricamento nella propria cartella"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'wish-photos'
    and public.photo_owner(name) = (select auth.uid())
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
  );

drop policy if exists "wish-photos: sostituzione delle proprie" on storage.objects;
create policy "wish-photos: sostituzione delle proprie"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'wish-photos' and public.photo_owner(name) = (select auth.uid()))
  with check (
    bucket_id = 'wish-photos'
    and public.photo_owner(name) = (select auth.uid())
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
  );

drop policy if exists "wish-photos: eliminazione delle proprie" on storage.objects;
create policy "wish-photos: eliminazione delle proprie"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'wish-photos' and public.photo_owner(name) = (select auth.uid()));
