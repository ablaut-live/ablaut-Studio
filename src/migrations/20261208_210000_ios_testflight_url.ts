import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * AltStore is gone, so the column it was added for becomes the TestFlight
 * public link.
 *
 * A rename rather than a drop and add: the two hold the same kind of value
 * (one URL, iOS, set by hand) and renaming keeps anything already entered.
 * In practice the column is empty everywhere, because the AltStore route was
 * abandoned before any link existed to put in it.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "site_settings"
      ADD COLUMN IF NOT EXISTS "ios_app_testflight_url" varchar;
  `)

  await db.execute(sql`
    UPDATE "site_settings"
      SET "ios_app_testflight_url" = "ios_app_source_url"
      WHERE "ios_app_testflight_url" IS NULL
        AND "ios_app_source_url" IS NOT NULL;
  `)

  await db.execute(sql`
    ALTER TABLE "site_settings"
      DROP COLUMN IF EXISTS "ios_app_source_url";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "site_settings"
      ADD COLUMN IF NOT EXISTS "ios_app_source_url" varchar;
  `)

  await db.execute(sql`
    UPDATE "site_settings"
      SET "ios_app_source_url" = "ios_app_testflight_url"
      WHERE "ios_app_source_url" IS NULL
        AND "ios_app_testflight_url" IS NOT NULL;
  `)

  await db.execute(sql`
    ALTER TABLE "site_settings"
      DROP COLUMN IF EXISTS "ios_app_testflight_url";
  `)
}
