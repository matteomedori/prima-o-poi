-- =====================================================================
-- Prima o poi — 006: Secret Santa
-- Da eseguire nel SQL Editor di Supabase DOPO 001, 002, 003, 004 e 005.
-- Si può rieseguire senza problemi.
--
-- Gruppi in cui ognuno fa il regalo a un altro partecipante estratto a sorte.
--
-- REGOLA FONDAMENTALE: nessuno, nemmeno l'organizzatore, vede gli abbinamenti
-- degli altri. Come è garantito:
-- - santa_assignments si legge (e si modifica) SOLO nella riga in cui chi
--   legge è chi fa il regalo (giver): la RLS nasconde tutte le altre anche a
--   count, join e sottoquery;
-- - l'estrazione (draw_santa) è una funzione security definer che restituisce
--   solo true o un errore, mai gli abbinamenti;
-- - le funzioni che restituiscono dati del gruppo mostrano solo l'abbinamento
--   di chi chiama, e nulla che dipenda da quelli degli altri.
--
-- Il giver vede la lista dei desideri del suo destinatario (solo quelli
-- visibili agli amici, non eliminati e non comprati, ed eventualmente di una
-- sola categoria scelta dal destinatario), le relative foto e l'avatar, anche
-- se non sono amici nell'app. Le policy esistenti non cambiano: se ne
-- aggiungono di nuove, limitate a questo caso.
--
-- Gli errori sono codici brevi (es. santa_already_drawn) che l'app traduce.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Tabelle
-- ---------------------------------------------------------------------
create table if not exists public.santa_groups (
  id            uuid primary key default gen_random_uuid(),
  name          text not null constraint santa_groups_name_length check (char_length(btrim(name)) between 1 and 60),
  emoji         text not null default '🎁' constraint santa_groups_emoji_length check (char_length(emoji) between 1 and 16),
  budget        numeric(10, 2) constraint santa_groups_budget_range check (budget is null or (budget >= 0 and budget <= 100000)),
  exchange_date date,
  location      text not null default '' constraint santa_groups_location_length check (char_length(location) <= 120),
  notes         text not null default '' constraint santa_groups_notes_length check (char_length(notes) <= 1000),
  organizer_id  uuid not null references auth.users (id) on delete cascade,
  status        text not null default 'open'
                constraint santa_groups_status_values check (status in ('open', 'drawn', 'archived')),
  drawn_at      timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint santa_groups_drawn_at check (
    (status <> 'open' or drawn_at is null) and (status <> 'drawn' or drawn_at is not null)
  )
);

create index if not exists santa_groups_organizer_idx on public.santa_groups (organizer_id);

-- Partecipanti. Chi esce dal gruppo viene tolto (la riga si elimina);
-- chi rifiuta un invito resta come 'declined' (l'organizzatore lo vede).
create table if not exists public.santa_members (
  group_id        uuid not null references public.santa_groups (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  status          text not null default 'invited'
                  constraint santa_members_status_values check (status in ('invited', 'joined', 'declined')),
  -- null = tutti i desideri visibili agli amici; altrimenti solo quelli di questa categoria
  wishlist_filter text constraint santa_members_filter_length
                  check (wishlist_filter is null or char_length(wishlist_filter) between 1 and 60),
  joined_at       timestamptz,
  created_at      timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists santa_members_user_idx on public.santa_members (user_id);

-- Link d'invito al gruppo: codice casuale (122 bit), valido 14 giorni,
-- usabile da più persone finché non si fa l'estrazione.
create table if not exists public.santa_invites (
  code       text primary key constraint santa_invites_code_format check (code ~ '^[0-9a-f]{32}$'),
  group_id   uuid not null references public.santa_groups (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);

create index if not exists santa_invites_group_idx on public.santa_invites (group_id);

-- Coppie che non possono pescarsi (in nessuna delle due direzioni).
-- Salvate una volta sola, con user_a < user_b.
create table if not exists public.santa_exclusions (
  group_id uuid not null,
  user_a   uuid not null,
  user_b   uuid not null,
  primary key (group_id, user_a, user_b),
  constraint santa_exclusions_ordered check (user_a < user_b),
  constraint santa_exclusions_member_a foreign key (group_id, user_a)
    references public.santa_members (group_id, user_id) on delete cascade,
  constraint santa_exclusions_member_b foreign key (group_id, user_b)
    references public.santa_members (group_id, user_id) on delete cascade
);

-- Abbinamenti: un regalo dato e uno ricevuto a testa.
create table if not exists public.santa_assignments (
  group_id    uuid not null references public.santa_groups (id) on delete cascade,
  giver_id    uuid not null references auth.users (id) on delete cascade,
  receiver_id uuid not null references auth.users (id) on delete cascade,
  gift_status text not null default 'todo'
              constraint santa_assignments_gift_status_values check (gift_status in ('todo', 'bought', 'given')),
  gift_note   text constraint santa_assignments_note_length check (gift_note is null or char_length(gift_note) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (group_id, giver_id),
  constraint santa_assignments_one_receiver unique (group_id, receiver_id),
  constraint santa_assignments_not_self check (giver_id <> receiver_id),
  constraint santa_assignments_giver_member foreign key (group_id, giver_id)
    references public.santa_members (group_id, user_id) on delete cascade,
  constraint santa_assignments_receiver_member foreign key (group_id, receiver_id)
    references public.santa_members (group_id, user_id) on delete cascade
);

create index if not exists santa_assignments_receiver_idx on public.santa_assignments (receiver_id);


-- ---------------------------------------------------------------------
-- 2. Trigger
-- ---------------------------------------------------------------------
-- Gruppo: organizzatore, id e data di creazione non cambiano; updated_at del server.
create or replace function public.santa_groups_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id           := old.id;
  new.organizer_id := old.organizer_id;
  new.created_at   := old.created_at;
  new.updated_at   := now();
  return new;
end;
$$;

drop trigger if exists santa_groups_before_update on public.santa_groups;
create trigger santa_groups_before_update
  before update on public.santa_groups
  for each row execute function public.santa_groups_before_update();

-- Abbinamento: cambiano solo stato del regalo e nota (lo garantiscono anche i GRANT).
create or replace function public.santa_assignments_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.group_id    := old.group_id;
  new.giver_id    := old.giver_id;
  new.receiver_id := old.receiver_id;
  new.created_at  := old.created_at;
  new.updated_at  := now();
  return new;
end;
$$;

drop trigger if exists santa_assignments_before_update on public.santa_assignments;
create trigger santa_assignments_before_update
  before update on public.santa_assignments
  for each row execute function public.santa_assignments_before_update();

-- Un partecipante esce (o smette di partecipare, o il suo account viene
-- eliminato) dopo l'estrazione: gli abbinamenti non valgono più. Si cancellano
-- tutti e il gruppo torna 'open': l'organizzatore deve rifare l'estrazione.
create or replace function public.santa_members_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'joined' and (tg_op = 'DELETE' or new.status <> 'joined') then
    delete from public.santa_assignments a where a.group_id = old.group_id;
    update public.santa_groups g
       set status = 'open', drawn_at = null
     where g.id = old.group_id and g.status = 'drawn';
  end if;
  return null;
end;
$$;

drop trigger if exists santa_members_after_change on public.santa_members;
create trigger santa_members_after_change
  after update or delete on public.santa_members
  for each row execute function public.santa_members_after_change();


-- ---------------------------------------------------------------------
-- 3. Controlli usati dalle policy
-- ---------------------------------------------------------------------
-- Chi chiama è nel gruppo (invitato o partecipante).
create or replace function public.santa_is_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1 from public.santa_members m
       where m.group_id = p_group_id
         and m.user_id = (select auth.uid())
         and m.status in ('invited', 'joined')
     );
$$;

-- Chi chiama è l'organizzatore del gruppo.
create or replace function public.santa_is_organizer(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1 from public.santa_groups g
       where g.id = p_group_id and g.organizer_id = (select auth.uid())
     );
$$;

-- Chi chiama e target sono nello stesso gruppo (non archiviato): per gli avatar.
create or replace function public.santa_shares_group(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target is not null
     and (select auth.uid()) is not null
     and exists (
       select 1
       from public.santa_members me
       join public.santa_members other on other.group_id = me.group_id
       join public.santa_groups g on g.id = me.group_id
       where me.user_id = (select auth.uid())
         and other.user_id = target
         and me.status in ('invited', 'joined')
         and other.status in ('invited', 'joined')
         and g.status <> 'archived'
     );
$$;

-- Chi chiama deve fare il regalo a owner in un gruppo estratto, e la categoria
-- rientra nella lista scelta da owner per quel gruppo.
-- Riguarda SOLO l'abbinamento di chi chiama.
create or replace function public.santa_can_view_wish(owner uuid, p_categoria text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select owner is not null
     and (select auth.uid()) is not null
     and owner <> (select auth.uid())
     and exists (
       select 1
       from public.santa_assignments a
       join public.santa_groups g on g.id = a.group_id and g.status = 'drawn'
       join public.santa_members m on m.group_id = a.group_id and m.user_id = a.receiver_id and m.status = 'joined'
       where a.giver_id = (select auth.uid())
         and a.receiver_id = owner
         and (m.wishlist_filter is null or m.wishlist_filter = coalesce(p_categoria, ''))
     );
$$;

-- Foto di un desiderio che chi chiama può vedere come Secret Santa.
create or replace function public.santa_can_view_photo(object_name text)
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
      and w.stato = 'desiderato'
      and public.santa_can_view_wish(w.user_id, w.categoria)
  );
$$;


-- ---------------------------------------------------------------------
-- 4. Estrazione
-- ---------------------------------------------------------------------
-- Abbinamento casuale tra i partecipanti 'joined':
-- - nessuno pesca sé stesso, le esclusioni valgono nei due sensi;
-- - un regalo dato e uno ricevuto a testa;
-- - casualità crittografica: l'ordine casuale viene da gen_random_uuid()
--   (122 bit da pg_strong_random), non da random();
-- - ricerca con backtracking (prima chi ha meno possibilità): se le esclusioni
--   rendono impossibile l'estrazione lo dice (santa_draw_impossible);
-- - tutto in una transazione: o i nuovi abbinamenti o niente.
-- Restituisce solo true: MAI gli abbinamenti.
create or replace function public.draw_santa(p_group_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_group   public.santa_groups;
  v_members uuid[];
  n         integer;
  v_ok      boolean[];  -- v_ok[(a-1)*n+b]: il membro a può fare il regalo al membro b
  v_cand    integer[];  -- v_cand[(a-1)*n+k]: k-esimo destinatario possibile di a, in ordine casuale
  v_count   integer[];  -- quanti destinatari possibili ha a
  v_order   integer[];  -- v_order[i]: chi sceglie per i-esimo (prima chi ha meno scelte)
  v_pos     integer[];  -- per ogni posizione, l'ultimo candidato provato
  v_to      integer[];  -- v_to[a]: destinatario scelto per a (0 = nessuno)
  v_used    boolean[];  -- v_used[b]: b riceve già un regalo
  v_ex      record;
  ia        integer;
  ib        integer;
  i         integer;
  k         integer;
  a         integer;
  b         integer;
  v_found   boolean;
  v_steps   integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_group from public.santa_groups g where g.id = p_group_id for update;
  if not found or v_group.organizer_id <> v_uid then
    raise exception 'santa_not_organizer';
  end if;
  if v_group.status = 'archived' then
    raise exception 'santa_group_archived';
  end if;

  select array_agg(m.user_id order by gen_random_uuid())
    into v_members
  from public.santa_members m
  where m.group_id = p_group_id and m.status = 'joined';
  n := coalesce(array_length(v_members, 1), 0);
  if n < 3 then
    raise exception 'santa_not_enough_members';
  end if;

  -- Chi può fare il regalo a chi
  v_ok := array_fill(true, array[n * n]);
  for a in 1 .. n loop
    v_ok[(a - 1) * n + a] := false;
  end loop;
  for v_ex in select x.user_a, x.user_b from public.santa_exclusions x where x.group_id = p_group_id loop
    ia := array_position(v_members, v_ex.user_a);
    ib := array_position(v_members, v_ex.user_b);
    if ia is not null and ib is not null then
      v_ok[(ia - 1) * n + ib] := false;
      v_ok[(ib - 1) * n + ia] := false;
    end if;
  end loop;

  -- Qualcuno che nessuno può pescare: impossibile, senza nemmeno provare
  for b in 1 .. n loop
    v_found := false;
    for a in 1 .. n loop
      if v_ok[(a - 1) * n + b] then
        v_found := true;
        exit;
      end if;
    end loop;
    if not v_found then
      raise exception 'santa_draw_impossible';
    end if;
  end loop;

  -- Destinatari possibili di ognuno, in ordine casuale
  v_cand  := array_fill(0, array[n * n]);
  v_count := array_fill(0, array[n]);
  for a in 1 .. n loop
    k := 0;
    for b in select s.b from generate_series(1, n) as s(b) order by gen_random_uuid() loop
      if v_ok[(a - 1) * n + b] then
        k := k + 1;
        v_cand[(a - 1) * n + k] := b;
      end if;
    end loop;
    if k = 0 then
      raise exception 'santa_draw_impossible';
    end if;
    v_count[a] := k;
  end loop;

  -- Prima chi ha meno possibilità (a parità, in ordine casuale)
  select array_agg(s.a order by v_count[s.a], gen_random_uuid())
    into v_order
  from generate_series(1, n) as s(a);

  -- Backtracking
  v_pos  := array_fill(0, array[n]);
  v_to   := array_fill(0, array[n]);
  v_used := array_fill(false, array[n]);
  i := 1;
  while i between 1 and n loop
    v_steps := v_steps + 1;
    if v_steps > 200000 then
      raise exception 'santa_draw_too_complex';
    end if;
    a := v_order[i];
    if v_to[a] > 0 then
      v_used[v_to[a]] := false; -- si torna su questa scelta: si libera il destinatario
      v_to[a] := 0;
    end if;
    v_found := false;
    k := v_pos[i] + 1;
    while k <= v_count[a] loop
      b := v_cand[(a - 1) * n + k];
      if not v_used[b] then
        v_found := true;
        exit;
      end if;
      k := k + 1;
    end loop;
    if v_found then
      v_pos[i] := k;
      v_to[a] := b;
      v_used[b] := true;
      i := i + 1;
    else
      v_pos[i] := 0;
      i := i - 1;
    end if;
  end loop;
  if i < 1 then
    raise exception 'santa_draw_impossible';
  end if;

  delete from public.santa_assignments x where x.group_id = p_group_id;
  insert into public.santa_assignments (group_id, giver_id, receiver_id)
  select p_group_id, v_members[s.a], v_members[v_to[s.a]]
  from generate_series(1, n) as s(a);

  update public.santa_groups g
     set status = 'drawn', drawn_at = clock_timestamp()
   where g.id = p_group_id;
  return true;
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Funzioni (RPC) per l'app
-- ---------------------------------------------------------------------
-- Tutte security definer con search_path vuoto, solo per utenti collegati
-- (tranne l'anteprima dell'invito) e limitate a chi chiama (auth.uid()).

-- Gruppo modificabile dall'organizzatore (non archiviato): lo blocca e lo restituisce.
create or replace function public.santa_lock_own_group(p_group_id uuid)
returns public.santa_groups
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_group public.santa_groups;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_group from public.santa_groups g where g.id = p_group_id for update;
  if not found or v_group.organizer_id <> auth.uid() then
    raise exception 'santa_not_organizer';
  end if;
  if v_group.status = 'archived' then
    raise exception 'santa_group_archived';
  end if;
  return v_group;
end;
$$;

-- Crea un gruppo: chi lo crea è l'organizzatore e partecipa.
create or replace function public.create_santa_group(
  p_name text,
  p_emoji text default null,
  p_budget numeric default null,
  p_exchange_date date default null,
  p_location text default null,
  p_notes text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if (select count(*) from public.santa_groups g
      where g.organizer_id = v_uid and g.status <> 'archived') >= 30 then
    raise exception 'too_many_groups';
  end if;
  insert into public.santa_groups (name, emoji, budget, exchange_date, location, notes, organizer_id)
  values (
    btrim(coalesce(p_name, '')),
    coalesce(nullif(btrim(p_emoji), ''), '🎁'),
    p_budget,
    p_exchange_date,
    btrim(coalesce(p_location, '')),
    btrim(coalesce(p_notes, '')),
    v_uid
  )
  returning id into v_id;
  insert into public.santa_members (group_id, user_id, status, joined_at)
  values (v_id, v_uid, 'joined', now());
  return v_id;
end;
$$;

-- Modifica i dati del gruppo (anche dopo l'estrazione: data, budget…).
create or replace function public.update_santa_group(
  p_group_id uuid,
  p_name text,
  p_emoji text default null,
  p_budget numeric default null,
  p_exchange_date date default null,
  p_location text default null,
  p_notes text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.santa_lock_own_group(p_group_id);
  update public.santa_groups g
     set name = btrim(coalesce(p_name, '')),
         emoji = coalesce(nullif(btrim(p_emoji), ''), '🎁'),
         budget = p_budget,
         exchange_date = p_exchange_date,
         location = btrim(coalesce(p_location, '')),
         notes = btrim(coalesce(p_notes, ''))
   where g.id = p_group_id;
end;
$$;

-- Archivia (a scambio fatto): resta visibile in sola lettura.
create or replace function public.archive_santa_group(p_group_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.santa_lock_own_group(p_group_id);
  update public.santa_groups g set status = 'archived' where g.id = p_group_id;
end;
$$;

-- Elimina il gruppo con tutto ciò che contiene (anche se archiviato).
create or replace function public.delete_santa_group(p_group_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  delete from public.santa_groups g where g.id = p_group_id and g.organizer_id = auth.uid();
  if not found then
    raise exception 'santa_not_organizer';
  end if;
end;
$$;

-- Invita amici (amicizia accettata con l'organizzatore). Solo prima dell'estrazione.
-- Chi aveva rifiutato torna invitato; chi è già nel gruppo resta com'è.
create or replace function public.invite_santa_members(p_group_id uuid, p_user_ids uuid[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_group public.santa_groups;
  v_id    uuid;
  v_count integer := 0;
begin
  v_group := public.santa_lock_own_group(p_group_id);
  if v_group.status = 'drawn' then
    raise exception 'santa_already_drawn';
  end if;
  foreach v_id in array coalesce(p_user_ids, '{}') loop
    if v_id = auth.uid() then
      continue;
    end if;
    if not public.can_view_user(v_id) then
      raise exception 'santa_not_friend';
    end if;
    insert into public.santa_members as m (group_id, user_id, status)
    values (p_group_id, v_id, 'invited')
    on conflict (group_id, user_id) do update
      set status = 'invited', wishlist_filter = null, joined_at = null
      where m.status = 'declined';
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  if (select count(*) from public.santa_members m
      where m.group_id = p_group_id and m.status <> 'declined') > 100 then
    raise exception 'santa_group_full';
  end if;
  return v_count;
end;
$$;

-- Toglie un partecipante (solo l'organizzatore, non sé stesso).
create or replace function public.remove_santa_member(p_group_id uuid, p_user_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.santa_lock_own_group(p_group_id);
  if p_user_id = auth.uid() then
    raise exception 'santa_organizer_cannot_leave';
  end if;
  delete from public.santa_members m where m.group_id = p_group_id and m.user_id = p_user_id;
end;
$$;

-- Risponde a un invito: partecipa o rifiuta.
create or replace function public.respond_santa_invite(p_group_id uuid, p_accept boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_group  public.santa_groups;
  v_member public.santa_members;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_group from public.santa_groups g where g.id = p_group_id for update;
  select * into v_member from public.santa_members m
   where m.group_id = p_group_id and m.user_id = v_uid for update;
  if v_group.id is null or v_member.user_id is null or v_member.status = 'declined' then
    raise exception 'santa_invite_not_found';
  end if;
  if v_member.status = 'joined' then
    if p_accept then
      return; -- già dentro
    end if;
    raise exception 'santa_already_joined';
  end if;
  if v_group.status = 'archived' then
    raise exception 'santa_group_archived';
  end if;
  if p_accept then
    if v_group.status = 'drawn' then
      raise exception 'santa_already_drawn';
    end if;
    update public.santa_members m
       set status = 'joined', joined_at = now()
     where m.group_id = p_group_id and m.user_id = v_uid;
  else
    update public.santa_members m
       set status = 'declined', wishlist_filter = null, joined_at = null
     where m.group_id = p_group_id and m.user_id = v_uid;
  end if;
end;
$$;

-- Esce dal gruppo. Se l'estrazione era fatta, il trigger la annulla.
create or replace function public.leave_santa_group(p_group_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  perform 1 from public.santa_groups g where g.id = p_group_id for update;
  if exists (select 1 from public.santa_groups g where g.id = p_group_id and g.organizer_id = v_uid) then
    raise exception 'santa_organizer_cannot_leave';
  end if;
  delete from public.santa_members m where m.group_id = p_group_id and m.user_id = v_uid;
  if not found then
    raise exception 'santa_not_member';
  end if;
end;
$$;

-- Quale lista mostrare a chi mi fa il regalo: null = tutti i desideri, oppure una categoria.
create or replace function public.set_santa_wishlist_filter(p_group_id uuid, p_filter text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  update public.santa_members m
     set wishlist_filter = nullif(btrim(coalesce(p_filter, '')), '')
   where m.group_id = p_group_id and m.user_id = auth.uid() and m.status = 'joined';
  if not found then
    raise exception 'santa_not_member';
  end if;
end;
$$;

-- Sostituisce tutte le esclusioni del gruppo. p_pairs: [[uuid, uuid], …].
-- Solo prima dell'estrazione (per cambiarle dopo va annullata: reset_santa_draw).
create or replace function public.set_santa_exclusions(p_group_id uuid, p_pairs jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_group public.santa_groups;
  v_pair  jsonb;
  v_a     uuid;
  v_b     uuid;
begin
  v_group := public.santa_lock_own_group(p_group_id);
  if v_group.status = 'drawn' then
    raise exception 'santa_already_drawn';
  end if;
  if p_pairs is null or jsonb_typeof(p_pairs) <> 'array' or jsonb_array_length(p_pairs) > 500 then
    raise exception 'santa_bad_exclusions';
  end if;
  delete from public.santa_exclusions x where x.group_id = p_group_id;
  for v_pair in select * from jsonb_array_elements(p_pairs) loop
    begin
      v_a := (v_pair ->> 0)::uuid;
      v_b := (v_pair ->> 1)::uuid;
    exception when others then
      raise exception 'santa_bad_exclusions';
    end;
    if v_a is null or v_b is null or v_a = v_b
       or jsonb_typeof(v_pair) <> 'array' or jsonb_array_length(v_pair) <> 2 then
      raise exception 'santa_bad_exclusions';
    end if;
    if (select count(*) from public.santa_members m
        where m.group_id = p_group_id and m.user_id in (v_a, v_b) and m.status <> 'declined') <> 2 then
      raise exception 'santa_bad_exclusions';
    end if;
    insert into public.santa_exclusions (group_id, user_a, user_b)
    values (p_group_id, least(v_a, v_b), greatest(v_a, v_b))
    on conflict do nothing;
  end loop;
  return (select count(*)::integer from public.santa_exclusions x where x.group_id = p_group_id);
end;
$$;

-- Annulla l'estrazione: via gli abbinamenti, il gruppo torna 'open'
-- (per cambiare partecipanti o esclusioni, poi si rifà).
create or replace function public.reset_santa_draw(p_group_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.santa_lock_own_group(p_group_id);
  delete from public.santa_assignments a where a.group_id = p_group_id;
  update public.santa_groups g set status = 'open', drawn_at = null where g.id = p_group_id and g.status = 'drawn';
end;
$$;

-- Link d'invito al gruppo (riusa quello valido ancora per almeno un giorno).
create or replace function public.create_santa_invite(p_group_id uuid)
returns table (code text, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_group public.santa_groups;
  v_code  text;
  v_exp   timestamptz;
begin
  v_group := public.santa_lock_own_group(p_group_id);
  if v_group.status = 'drawn' then
    raise exception 'santa_already_drawn';
  end if;
  select i.code, i.expires_at into v_code, v_exp
  from public.santa_invites i
  where i.group_id = p_group_id and i.expires_at > now() + interval '1 day'
  order by i.expires_at desc
  limit 1;
  if v_code is null then
    v_code := replace(gen_random_uuid()::text, '-', '');
    insert into public.santa_invites as i (code, group_id, created_by)
    values (v_code, p_group_id, auth.uid())
    returning i.expires_at into v_exp;
  end if;
  return query select v_code, v_exp;
end;
$$;

-- Anteprima del link d'invito, anche senza accesso (ruolo anon): nome del
-- gruppo, organizzatore, data, budget e stato. Niente id, codici o membri.
-- status: valid | expired | drawn | archived | not_found
create or replace function public.get_santa_invite_preview(p_code text)
returns table (
  group_name       text,
  emoji            text,
  organizer_name   text,
  organizer_avatar text,
  exchange_date    date,
  budget           numeric,
  member_count     integer,
  status           text
)
language sql
stable
security definer
set search_path = ''
as $$
  with invite as (
    select g.name,
           g.emoji,
           coalesce(nullif(p.display_name, ''), p.username) as organizer_name,
           case when p.avatar_path is not null then p.avatar_thumb end as organizer_avatar,
           g.exchange_date,
           g.budget,
           (select count(*)::integer from public.santa_members m
             where m.group_id = g.id and m.status = 'joined') as member_count,
           case
             when g.status = 'archived' then 'archived'
             when g.status = 'drawn' then 'drawn'
             when i.expires_at <= now() then 'expired'
             else 'valid'
           end as status
    from public.santa_invites i
    join public.santa_groups g on g.id = i.group_id
    join public.profiles p on p.id = g.organizer_id
    where i.code = lower(btrim(coalesce(p_code, '')))
  )
  select * from invite
  union all
  select null, null, null, null, null, null, null, 'not_found'
  where not exists (select 1 from invite);
$$;

-- Entra nel gruppo con il link d'invito. Restituisce l'id del gruppo.
create or replace function public.join_santa_invite(p_code text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_invite public.santa_invites;
  v_group  public.santa_groups;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_code is null or lower(btrim(p_code)) !~ '^[0-9a-f]{32}$' then
    raise exception 'santa_invite_not_found';
  end if;
  select * into v_invite from public.santa_invites i where i.code = lower(btrim(p_code));
  if not found then
    raise exception 'santa_invite_not_found';
  end if;
  select * into v_group from public.santa_groups g where g.id = v_invite.group_id for update;
  -- Già dentro: nessun errore (può riaprire il link)
  if exists (select 1 from public.santa_members m
             where m.group_id = v_group.id and m.user_id = v_uid and m.status = 'joined') then
    return v_group.id;
  end if;
  if v_group.status = 'archived' then
    raise exception 'santa_group_archived';
  end if;
  if v_group.status = 'drawn' then
    raise exception 'santa_already_drawn';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'santa_invite_expired';
  end if;
  if (select count(*) from public.santa_members m
      where m.group_id = v_group.id and m.status <> 'declined') >= 100 then
    raise exception 'santa_group_full';
  end if;
  insert into public.santa_members as m (group_id, user_id, status, joined_at)
  values (v_group.id, v_uid, 'joined', now())
  on conflict (group_id, user_id) do update set status = 'joined', joined_at = now();
  return v_group.id;
end;
$$;

-- I miei gruppi (invitato o partecipante), con i conteggi.
create or replace function public.list_santa_groups()
returns table (
  id                 uuid,
  name               text,
  emoji              text,
  budget             numeric,
  exchange_date      date,
  location           text,
  notes              text,
  status             text,
  drawn_at           timestamptz,
  created_at         timestamptz,
  organizer_id       uuid,
  organizer_name     text,
  is_organizer       boolean,
  my_status          text,
  my_wishlist_filter text,
  joined_count       integer,
  invited_count      integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, g.name, g.emoji, g.budget, g.exchange_date, g.location, g.notes,
         g.status, g.drawn_at, g.created_at, g.organizer_id,
         coalesce(nullif(p.display_name, ''), p.username),
         g.organizer_id = me.user_id,
         me.status,
         me.wishlist_filter,
         (select count(*)::integer from public.santa_members m where m.group_id = g.id and m.status = 'joined'),
         (select count(*)::integer from public.santa_members m where m.group_id = g.id and m.status = 'invited')
  from public.santa_members me
  join public.santa_groups g on g.id = me.group_id
  left join public.profiles p on p.id = g.organizer_id
  where me.user_id = (select auth.uid())
    and me.status in ('invited', 'joined')
  order by g.exchange_date nulls last, g.created_at;
$$;

-- Un gruppo: dati, partecipanti (con avatar), esclusioni e il MIO abbinamento.
-- null se chi chiama non è nel gruppo.
create or replace function public.get_santa_group(p_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select m.* from public.santa_members m
    where m.group_id = p_group_id and m.user_id = (select auth.uid()) and m.status in ('invited', 'joined')
  ),
  grp as (
    select g.* from public.santa_groups g join me on me.group_id = g.id
  )
  select jsonb_build_object(
    'group', (
      select jsonb_build_object(
        'id', g.id, 'name', g.name, 'emoji', g.emoji, 'budget', g.budget,
        'exchange_date', g.exchange_date, 'location', g.location, 'notes', g.notes,
        'status', g.status, 'drawn_at', g.drawn_at, 'created_at', g.created_at,
        'organizer_id', g.organizer_id,
        'is_organizer', g.organizer_id = (select auth.uid()),
        'my_status', (select me.status from me),
        'my_wishlist_filter', (select me.wishlist_filter from me)
      )
      from grp g
    ),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', m.user_id,
               'username', p.username,
               'display_name', coalesce(nullif(p.display_name, ''), p.username),
               'avatar_path', p.avatar_path,
               'avatar_updated_at', p.avatar_updated_at,
               'status', m.status,
               'is_organizer', m.user_id = g.organizer_id,
               'joined_at', m.joined_at
             ) order by (m.user_id = g.organizer_id) desc,
                        case m.status when 'joined' then 0 when 'invited' then 1 else 2 end,
                        coalesce(nullif(p.display_name, ''), p.username))
      from grp g
      join public.santa_members m on m.group_id = g.id
      left join public.profiles p on p.id = m.user_id
      -- chi ha rifiutato lo vede solo l'organizzatore
      where m.status <> 'declined' or g.organizer_id = (select auth.uid())
    ), '[]'::jsonb),
    'exclusions', coalesce((
      select jsonb_agg(jsonb_build_array(x.user_a, x.user_b))
      from grp g join public.santa_exclusions x on x.group_id = g.id
    ), '[]'::jsonb),
    'assignment', (
      select jsonb_build_object(
        'receiver_id', a.receiver_id,
        'username', p.username,
        'display_name', coalesce(nullif(p.display_name, ''), p.username),
        'avatar_path', p.avatar_path,
        'avatar_updated_at', p.avatar_updated_at,
        'wishlist_filter', r.wishlist_filter,
        'gift_status', a.gift_status,
        'gift_note', a.gift_note
      )
      from grp g
      join public.santa_assignments a on a.group_id = g.id and a.giver_id = (select auth.uid())
      left join public.santa_members r on r.group_id = a.group_id and r.user_id = a.receiver_id
      left join public.profiles p on p.id = a.receiver_id
      where g.status <> 'open'
    )
  )
  where exists (select 1 from grp);
$$;

-- Desideri del mio destinatario in un gruppo (filtrati per la lista che ha scelto).
-- SECURITY INVOKER: valgono le policy, comprese quelle qui sotto.
create or replace function public.list_santa_wishes(p_group_id uuid)
returns table (
  id              uuid,
  nome            text,
  link            text,
  prezzo          numeric,
  foto_path       text,
  foto_updated_at timestamptz,
  categoria       text,
  priorita        text,
  note            text,
  data_aggiunta   timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select w.id, w.nome, w.link, w.prezzo, w.foto_path, w.foto_updated_at,
         w.categoria, w.priorita, w.note, w.data_aggiunta
  from public.santa_assignments a
  join public.santa_groups g on g.id = a.group_id and g.status = 'drawn'
  join public.santa_members r on r.group_id = a.group_id and r.user_id = a.receiver_id
  join public.wishes w on w.user_id = a.receiver_id
  where a.group_id = p_group_id
    and a.giver_id = (select auth.uid())
    and w.deleted_at is null
    and w.visible_to_friends
    and w.stato = 'desiderato'
    and (r.wishlist_filter is null or w.categoria = r.wishlist_filter)
  order by w.data_aggiunta desc;
$$;


-- ---------------------------------------------------------------------
-- 6. Permessi (GRANT espliciti)
-- ---------------------------------------------------------------------
-- anon: niente (solo l'anteprima dell'invito). authenticated: lettura dove
-- la RLS lo permette; le modifiche passano dalle funzioni, tranne stato e
-- nota del proprio regalo.
revoke all on table public.santa_groups      from anon, authenticated;
revoke all on table public.santa_members     from anon, authenticated;
revoke all on table public.santa_invites     from anon, authenticated;
revoke all on table public.santa_exclusions  from anon, authenticated;
revoke all on table public.santa_assignments from anon, authenticated;

grant select on table public.santa_groups     to authenticated;
grant select on table public.santa_members    to authenticated;
grant select on table public.santa_exclusions to authenticated;
grant select (code, group_id, created_at, expires_at) on table public.santa_invites to authenticated;
grant select (group_id, giver_id, receiver_id, gift_status, gift_note, created_at, updated_at)
  on table public.santa_assignments to authenticated;
grant update (gift_status, gift_note) on table public.santa_assignments to authenticated;

revoke all on function public.santa_groups_before_update()                     from public, anon, authenticated;
revoke all on function public.santa_assignments_before_update()                from public, anon, authenticated;
revoke all on function public.santa_members_after_change()                     from public, anon, authenticated;
revoke all on function public.santa_is_member(uuid)                            from public, anon, authenticated;
revoke all on function public.santa_is_organizer(uuid)                         from public, anon, authenticated;
revoke all on function public.santa_shares_group(uuid)                         from public, anon, authenticated;
revoke all on function public.santa_can_view_wish(uuid, text)                  from public, anon, authenticated;
revoke all on function public.santa_can_view_photo(text)                       from public, anon, authenticated;
revoke all on function public.santa_lock_own_group(uuid)                       from public, anon, authenticated;
revoke all on function public.draw_santa(uuid)                                 from public, anon, authenticated;
revoke all on function public.create_santa_group(text, text, numeric, date, text, text)       from public, anon, authenticated;
revoke all on function public.update_santa_group(uuid, text, text, numeric, date, text, text) from public, anon, authenticated;
revoke all on function public.archive_santa_group(uuid)                        from public, anon, authenticated;
revoke all on function public.delete_santa_group(uuid)                         from public, anon, authenticated;
revoke all on function public.invite_santa_members(uuid, uuid[])               from public, anon, authenticated;
revoke all on function public.remove_santa_member(uuid, uuid)                  from public, anon, authenticated;
revoke all on function public.respond_santa_invite(uuid, boolean)              from public, anon, authenticated;
revoke all on function public.leave_santa_group(uuid)                          from public, anon, authenticated;
revoke all on function public.set_santa_wishlist_filter(uuid, text)            from public, anon, authenticated;
revoke all on function public.set_santa_exclusions(uuid, jsonb)                from public, anon, authenticated;
revoke all on function public.reset_santa_draw(uuid)                           from public, anon, authenticated;
revoke all on function public.create_santa_invite(uuid)                        from public, anon, authenticated;
revoke all on function public.get_santa_invite_preview(text)                   from public, anon, authenticated;
revoke all on function public.join_santa_invite(text)                          from public, anon, authenticated;
revoke all on function public.list_santa_groups()                              from public, anon, authenticated;
revoke all on function public.get_santa_group(uuid)                            from public, anon, authenticated;
revoke all on function public.list_santa_wishes(uuid)                          from public, anon, authenticated;

-- usate dalle policy (rispondono solo su chi chiama)
grant execute on function public.santa_is_member(uuid)           to authenticated;
grant execute on function public.santa_is_organizer(uuid)        to authenticated;
grant execute on function public.santa_shares_group(uuid)        to authenticated;
grant execute on function public.santa_can_view_wish(uuid, text) to authenticated;
grant execute on function public.santa_can_view_photo(text)      to authenticated;
-- per l'app
grant execute on function public.draw_santa(uuid)                                 to authenticated;
grant execute on function public.create_santa_group(text, text, numeric, date, text, text)       to authenticated;
grant execute on function public.update_santa_group(uuid, text, text, numeric, date, text, text) to authenticated;
grant execute on function public.archive_santa_group(uuid)                        to authenticated;
grant execute on function public.delete_santa_group(uuid)                         to authenticated;
grant execute on function public.invite_santa_members(uuid, uuid[])               to authenticated;
grant execute on function public.remove_santa_member(uuid, uuid)                  to authenticated;
grant execute on function public.respond_santa_invite(uuid, boolean)              to authenticated;
grant execute on function public.leave_santa_group(uuid)                          to authenticated;
grant execute on function public.set_santa_wishlist_filter(uuid, text)            to authenticated;
grant execute on function public.set_santa_exclusions(uuid, jsonb)                to authenticated;
grant execute on function public.reset_santa_draw(uuid)                           to authenticated;
grant execute on function public.create_santa_invite(uuid)                        to authenticated;
grant execute on function public.get_santa_invite_preview(text)                   to anon, authenticated;
grant execute on function public.join_santa_invite(text)                          to authenticated;
grant execute on function public.list_santa_groups()                              to authenticated;
grant execute on function public.get_santa_group(uuid)                            to authenticated;
grant execute on function public.list_santa_wishes(uuid)                          to authenticated;


-- ---------------------------------------------------------------------
-- 7. Row Level Security
-- ---------------------------------------------------------------------
alter table public.santa_groups      enable row level security;
alter table public.santa_members     enable row level security;
alter table public.santa_invites     enable row level security;
alter table public.santa_exclusions  enable row level security;
alter table public.santa_assignments enable row level security;

-- Gruppo, partecipanti ed esclusioni: li vedono i membri (invitati o partecipanti)
drop policy if exists "santa_groups: lettura (membri)" on public.santa_groups;
create policy "santa_groups: lettura (membri)"
  on public.santa_groups for select
  to authenticated
  using (organizer_id = (select auth.uid()) or public.santa_is_member(id));

drop policy if exists "santa_members: lettura (membri)" on public.santa_members;
create policy "santa_members: lettura (membri)"
  on public.santa_members for select
  to authenticated
  using (public.santa_is_member(group_id) or public.santa_is_organizer(group_id));

drop policy if exists "santa_exclusions: lettura (membri)" on public.santa_exclusions;
create policy "santa_exclusions: lettura (membri)"
  on public.santa_exclusions for select
  to authenticated
  using (public.santa_is_member(group_id));

-- Inviti: solo l'organizzatore
drop policy if exists "santa_invites: lettura (organizzatore)" on public.santa_invites;
create policy "santa_invites: lettura (organizzatore)"
  on public.santa_invites for select
  to authenticated
  using (public.santa_is_organizer(group_id));

-- Abbinamenti: SOLO la riga di chi fa il regalo. Nessun altro, organizzatore compreso.
drop policy if exists "santa_assignments: lettura (solo il giver)" on public.santa_assignments;
create policy "santa_assignments: lettura (solo il giver)"
  on public.santa_assignments for select
  to authenticated
  using (giver_id = (select auth.uid()));

drop policy if exists "santa_assignments: modifica (solo il giver)" on public.santa_assignments;
create policy "santa_assignments: modifica (solo il giver)"
  on public.santa_assignments for update
  to authenticated
  using (giver_id = (select auth.uid()))
  with check (giver_id = (select auth.uid()));

-- Desideri: in più, il giver vede quelli del suo destinatario (visibili agli
-- amici, non eliminati, non comprati, della lista scelta). Le policy di 001 e
-- 002 restano: le policy di lettura si sommano.
drop policy if exists "wishes: lettura (Secret Santa)" on public.wishes;
create policy "wishes: lettura (Secret Santa)"
  on public.wishes for select
  to authenticated
  using (
    deleted_at is null
    and visible_to_friends
    and stato = 'desiderato'
    and public.santa_can_view_wish(user_id, categoria)
  );

-- Foto di quei desideri
drop policy if exists "wish-photos: lettura (Secret Santa)" on storage.objects;
create policy "wish-photos: lettura (Secret Santa)"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'wish-photos' and public.santa_can_view_photo(name));

-- Avatar di chi è nello stesso gruppo (non archiviato)
drop policy if exists "avatars: lettura (Secret Santa)" on storage.objects;
create policy "avatars: lettura (Secret Santa)"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'avatars'
    and name = public.photo_owner(name)::text || '/avatar.jpg'
    and public.santa_shares_group(public.photo_owner(name))
  );
