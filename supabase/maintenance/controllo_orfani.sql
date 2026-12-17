-- =====================================================================
-- Prima o poi — manutenzione: controllo di righe e file orfani (SOLA LETTURA)
--
-- Da eseguire nel SQL Editor DOPO aver eliminato degli account.
-- Non modifica nulla. Una riga per controllo: "orfani" deve essere 0.
-- Se un controllo dei file non è 0, "esempi" mostra fino a 10 percorsi:
-- eliminali da Storage (bucket → cartella → Delete), non con SQL.
-- =====================================================================

with users as (select id from auth.users),
checks as (
  -- Righe delle tabelle (con le chiavi ON DELETE CASCADE dovrebbero essere sempre 0)
  select 1 as n, 'profiles senza utente' as controllo,
         count(*) as orfani, (array_agg(p.id::text order by p.id))[1:10] as esempi
  from public.profiles p
  where not exists (select 1 from users u where u.id = p.id)

  union all
  select 2, 'wishes senza utente', count(*), (array_agg(w.id::text order by w.id))[1:10]
  from public.wishes w
  where not exists (select 1 from users u where u.id = w.user_id)

  union all
  select 3, 'friendships con un utente inesistente', count(*), (array_agg(f.id::text order by f.id))[1:10]
  from public.friendships f
  where not exists (select 1 from users u where u.id = f.requester_id)
     or not exists (select 1 from users u where u.id = f.addressee_id)

  union all
  select 4, 'friend_invites senza creatore', count(*), (array_agg(i.code order by i.code))[1:10]
  from public.friend_invites i
  where not exists (select 1 from users u where u.id = i.created_by)

  union all
  select 5, 'reservations con utente o desiderio inesistente', count(*), (array_agg(r.id::text order by r.id))[1:10]
  from public.reservations r
  where not exists (select 1 from users u where u.id = r.reserved_by)
     or not exists (select 1 from users u where u.id = r.wish_owner_id)
     or not exists (select 1 from public.wishes w where w.id = r.wish_id)

  -- File di Storage nella cartella di un utente che non esiste più
  -- (o con un nome che non inizia con un id utente)
  union all
  select 6, 'file wish-photos di utenti inesistenti', count(*), (array_agg(o.name order by o.name))[1:10]
  from storage.objects o
  where o.bucket_id = 'wish-photos'
    and not exists (select 1 from users u where u.id::text = split_part(o.name, '/', 1))

  union all
  select 7, 'file avatars di utenti inesistenti', count(*), (array_agg(o.name order by o.name))[1:10]
  from storage.objects o
  where o.bucket_id = 'avatars'
    and not exists (select 1 from users u where u.id::text = split_part(o.name, '/', 1))
)
select controllo, orfani, coalesce(esempi, '{}') as esempi
from checks
order by n;
