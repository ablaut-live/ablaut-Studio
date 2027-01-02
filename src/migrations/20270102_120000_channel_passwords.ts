import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "channels"
      ADD COLUMN IF NOT EXISTS "listener_password_exempt" boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS "listener_own_password_enabled" boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS "listener_password_hash" varchar,
      ADD COLUMN IF NOT EXISTS "speaker_password_exempt" boolean DEFAULT false;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Without the channel's own password, fall back to closed rather than to the event password or to open.
  await db.execute(sql`
    UPDATE "channels"
      SET "listener_token_mode" = 'private'
      WHERE "listener_own_password_enabled" = true AND "listener_token_mode" = 'password';

    ALTER TABLE "channels"
      DROP COLUMN IF EXISTS "listener_password_exempt",
      DROP COLUMN IF EXISTS "listener_own_password_enabled",
      DROP COLUMN IF EXISTS "listener_password_hash",
      DROP COLUMN IF EXISTS "speaker_password_exempt";
  `)
}
