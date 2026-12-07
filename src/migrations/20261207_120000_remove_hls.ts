import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Removes LL-HLS. Listeners connect over WebRTC, with an optional Icecast URL
 * as compatibility mode. No channel used HLS: its latency made it unusable.
 *
 * The down migration restores the columns so the schema can be rolled back,
 * but not the values in them — this drops data, as any column removal does.
 */

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "channels"
      DROP COLUMN IF EXISTS "hls_enabled",
      DROP COLUMN IF EXISTS "hls_playback_url",
      DROP COLUMN IF EXISTS "hls_egress_status",
      DROP COLUMN IF EXISTS "hls_egress_id";

    ALTER TABLE "site_settings"
      DROP COLUMN IF EXISTS "hls_public_base_url",
      DROP COLUMN IF EXISTS "hls_mode",
      DROP COLUMN IF EXISTS "hls_segment_duration";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "channels"
      ADD COLUMN IF NOT EXISTS "hls_enabled" boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS "hls_playback_url" varchar,
      ADD COLUMN IF NOT EXISTS "hls_egress_status" varchar DEFAULT 'idle',
      ADD COLUMN IF NOT EXISTS "hls_egress_id" varchar;

    ALTER TABLE "site_settings"
      ADD COLUMN IF NOT EXISTS "hls_public_base_url" varchar,
      ADD COLUMN IF NOT EXISTS "hls_mode" varchar DEFAULT 'low-latency',
      ADD COLUMN IF NOT EXISTS "hls_segment_duration" numeric DEFAULT 1;
  `)
}
