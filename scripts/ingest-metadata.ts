/**
 * Joins published_images.csv (primary views) with objects.csv and upserts
 * artwork metadata rows into Supabase Postgres.
 *
 * Usage:
 *   pnpm data:ingest              # full dataset (~120k rows)
 *   pnpm data:ingest -- --limit 2000   # pilot subset
 */
import { createReadStream } from "node:fs"

import { parse } from "csv-parse"
import type { Client } from "pg"

import { connectDb } from "./lib/db"

interface ImageRow {
  iiif_url: string
  iiif_thumb_url: string
  width: number | null
  height: number | null
}

interface ArtworkRow extends ImageRow {
  object_id: number
  title: string | null
  attribution: string | null
  display_date: string | null
  medium: string | null
  classification: string | null
}

function parseArgs(): { limit: number | null } {
  const idx = process.argv.indexOf("--limit")
  if (idx !== -1 && process.argv[idx + 1]) {
    return { limit: parseInt(process.argv[idx + 1], 10) }
  }
  return { limit: null }
}

async function readPrimaryImages(
  limit: number | null
): Promise<Map<number, ImageRow>> {
  const images = new Map<number, ImageRow>()
  const parser = createReadStream("data/published_images.csv").pipe(
    parse({ columns: true, relax_quotes: false })
  )
  for await (const row of parser) {
    if (row.viewtype !== "primary") continue
    const objectId = parseInt(row.depictstmsobjectid, 10)
    if (!Number.isFinite(objectId) || !row.iiifurl) continue
    if (images.has(objectId)) continue
    images.set(objectId, {
      iiif_url: row.iiifurl,
      iiif_thumb_url: row.iiifthumburl || null,
      width: row.width ? parseInt(row.width, 10) : null,
      height: row.height ? parseInt(row.height, 10) : null,
    })
    // published_images.csv is sorted by uuid, so the first N rows are an
    // effectively random sample -- good enough for the pilot.
    if (limit !== null && images.size >= limit) break
  }
  return images
}

async function joinObjects(
  images: Map<number, ImageRow>
): Promise<ArtworkRow[]> {
  const rows: ArtworkRow[] = []
  const parser = createReadStream("data/objects.csv").pipe(
    parse({ columns: true, relax_quotes: false })
  )
  for await (const row of parser) {
    const objectId = parseInt(row.objectid, 10)
    const image = images.get(objectId)
    if (!image) continue
    rows.push({
      object_id: objectId,
      title: row.title || null,
      attribution: row.attribution || null,
      display_date: row.displaydate || null,
      medium: row.medium || null,
      classification: row.classification || null,
      ...image,
    })
  }
  return rows
}

async function upsertBatch(db: Client, batch: ArtworkRow[]): Promise<void> {
  const cols = 10
  const values: unknown[] = []
  const tuples = batch.map((r, i) => {
    values.push(
      r.object_id,
      r.title,
      r.attribution,
      r.display_date,
      r.medium,
      r.classification,
      r.iiif_url,
      r.iiif_thumb_url,
      r.width,
      r.height
    )
    const base = i * cols
    return `(${Array.from({ length: cols }, (_, j) => `$${base + j + 1}`).join(",")})`
  })
  await db.query(
    `insert into artworks
       (object_id, title, attribution, display_date, medium, classification,
        iiif_url, iiif_thumb_url, width, height)
     values ${tuples.join(",")}
     on conflict (object_id) do update set
       title = excluded.title,
       attribution = excluded.attribution,
       display_date = excluded.display_date,
       medium = excluded.medium,
       classification = excluded.classification,
       iiif_url = excluded.iiif_url,
       iiif_thumb_url = excluded.iiif_thumb_url,
       width = excluded.width,
       height = excluded.height`,
    values
  )
}

async function main() {
  const { limit } = parseArgs()
  console.log(
    `reading published_images.csv${limit ? ` (limit ${limit})` : ""}...`
  )
  const images = await readPrimaryImages(limit)
  console.log(`  ${images.size} primary images`)

  console.log("joining objects.csv...")
  const rows = await joinObjects(images)
  console.log(`  ${rows.length} artworks matched`)

  const db = await connectDb()
  try {
    const BATCH = 500
    for (let i = 0; i < rows.length; i += BATCH) {
      await upsertBatch(db, rows.slice(i, i + BATCH))
      if ((i / BATCH) % 20 === 0 || i + BATCH >= rows.length) {
        console.log(
          `  upserted ${Math.min(i + BATCH, rows.length)}/${rows.length}`
        )
      }
    }
    const { rows: count } = await db.query(
      "select count(*)::int as n from artworks"
    )
    console.log(`done. artworks table now has ${count[0].n} rows`)
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
