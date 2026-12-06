import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "channels"
      ADD COLUMN IF NOT EXISTS "video_enabled" boolean DEFAULT false;

    UPDATE "channels"
      SET "video_enabled" = false
      WHERE "video_enabled" IS NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "channels"
      DROP COLUMN IF EXISTS "video_enabled";
  `)
}
