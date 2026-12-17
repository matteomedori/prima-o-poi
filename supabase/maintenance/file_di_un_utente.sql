-- =====================================================================
-- Prima o poi — manutenzione: dati e file di un utente (SOLA LETTURA)
--
-- Da eseguire nel SQL Editor PRIMA di eliminare un account di prova da
-- Authentication → Users. Non modifica nulla.
--
-- Perché serve: le righe delle tabelle (profilo, desideri, amicizie, inviti,
-- prenotazioni) spariscono da sole quando si elimina l'utente (ON DELETE
-- CASCADE). I file di Storage invece no, e non vanno cancellati con SQL:
-- togliere righe da storage.objects lascia i file veri nello spazio di
-- archiviazione (orfani, che occupano spazio) e Supabase lo blocca.
-- Inoltre Supabase può rifiutare l'eliminazione di un utente che risulta
-- proprietario di file in Storage.
--
-- Quindi, per ogni account di prova:
--   1. esegui questa query (cambia il nome utente qui sotto);
--   2. in Storage elimina le cartelle indicate in "cartella" (bucket
--      wish-photos e avatars): seleziona la cartella → Delete;
--   3. elimina l'utente da Authentication → Users;
--   4. esegui controllo_orfani.sql.
-- =====================================================================

with target as (
  select p.id, p.username
  from public.profiles p
  where p.username = 'nome_utente_di_prova'   -- ← cambia qui
)
-- Riepilogo: cosa verrà cancellato a cascata e quali cartelle svuotare a mano
select 'riepilogo' as tipo,
       t.username as dettaglio,
       t.id::text as cartella,
       (select count(*) from public.wishes w where w.user_id = t.id) as desideri,
       (select count(*) from public.friendships f where t.id in (f.requester_id, f.addressee_id)) as amicizie,
       (select count(*) from public.friend_invites i where i.created_by = t.id) as inviti,
       (select count(*) from public.reservations r where t.id in (r.reserved_by, r.wish_owner_id)) as prenotazioni,
       (select count(*) from storage.objects o
         where o.bucket_id in ('wish-photos', 'avatars') and split_part(o.name, '/', 1) = t.id::text) as file
from target t

union all

-- Elenco dei file da eliminare in Storage (bucket/cartella/file)
select 'file' as tipo,
       o.bucket_id || '/' || o.name as dettaglio,
       o.bucket_id || '/' || t.id::text as cartella,
       null, null, null, null, null
from target t
join storage.objects o
  on o.bucket_id in ('wish-photos', 'avatars')
 and split_part(o.name, '/', 1) = t.id::text

order by tipo desc, dettaglio;
