// Postgres in memoria (PGlite) con le parti di Supabase usate dalle migrazioni:
// ruoli anon/authenticated, auth.uid() dal JWT, auth.users, Storage.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const migration = (name) =>
  readFileSync(fileURLToPath(new URL(`../../supabase/migrations/${name}`, import.meta.url)), 'utf8')

export const MIGRATIONS = ['001_init.sql', '002_friends.sql', '003_invite_preview.sql', '004_avatars.sql', '005_reservations.sql', '006_secret_santa.sql']

export async function createDb() {
  const db = new PGlite()
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(),
      bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated;
    grant select, insert, update, delete on storage.objects to anon, authenticated;
    -- come Supabase: privilegi ampi di default sulle nuove tabelle e funzioni,
    -- così si verifica che le migrazioni li restringano davvero
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `)
  return db
}

/**
 * Esegue le migrazioni in ordine; ognuna due volte di fila (deve essere rieseguibile).
 * Alla fine riesegue tutto tranne 003, che dopo 004 non può cambiare il tipo restituito
 * da get_invite_preview (Postgres dà errore senza modificare nulla).
 */
export async function migrate(db, { twice = true } = {}) {
  for (const name of MIGRATIONS) {
    await db.exec(migration(name))
    if (twice) await db.exec(migration(name))
  }
  if (twice) for (const name of MIGRATIONS.filter((n) => n !== '003_invite_preview.sql')) await db.exec(migration(name))
}

/** Le query successive girano come `role` con l'utente `uid` (come una richiesta con JWT). */
export async function as(db, role, uid = '') {
  await db.exec(
    `reset role; select set_config('request.jwt.claim.sub', '${uid}', false); ${role ? `set role ${role};` : ''}`,
  )
}

export const asAdmin = (db) => as(db, null)
