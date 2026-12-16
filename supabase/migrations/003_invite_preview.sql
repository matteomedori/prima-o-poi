-- =====================================================================
-- Prima o poi — 003: anteprima del link d'invito
-- Da eseguire nel SQL Editor di Supabase DOPO 001 e 002.
-- Si può rieseguire senza problemi.
--
-- Chi apre un link d'invito (spesso in Safari, senza aver ancora fatto
-- l'accesso) vede chi l'ha invitato prima di creare l'account.
-- La funzione è utilizzabile anche senza login (ruolo anon) ma restituisce
-- solo nome utente e nome visualizzato di chi invita e lo stato dell'invito:
-- niente email, id, date o codici. Non modifica nulla.
-- Senza il codice (32 caratteri casuali) non si scopre niente.
-- =====================================================================

create or replace function public.get_invite_preview(p_code text)
returns table (username text, display_name text, status text)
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
      end as status
    from public.friend_invites i
    join public.profiles p on p.id = i.created_by
    where i.code = lower(btrim(p_code))
  )
  select invite.username, invite.display_name, invite.status from invite
  union all
  -- Sempre una riga: codice inesistente, malformato o vuoto
  select null::text, null::text, 'not_found'::text
  where not exists (select 1 from invite);
$$;

revoke all on function public.get_invite_preview(text) from public, anon, authenticated;
grant execute on function public.get_invite_preview(text) to anon, authenticated;
