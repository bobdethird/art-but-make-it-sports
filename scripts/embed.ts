/**
 * Computes DINOv3 embeddings for all artworks that don't have one yet.
 * Fetches images from the NGA IIIF service, embeds locally, writes vectors
 * back to Supabase in batches. Resumable: re-run to retry failures/continue.
 *
 * Usage:
 *   pnpm data:embed                  # everything missing an embedding
 *   pnpm data:embed -- --limit 2000  # pilot subset
 */
import type { Client } from "pg"

import { RawImage, embedImages, warmupEmbedder } from "../lib/embedder"
import {
  IIIF_EMBED_SIZE,
  iiifImageUrl,
  toPgVector,
} from "../lib/embedding-model"
import { connectDb } from "./lib/db"

const PAGE_SIZE = 256
const FETCH_CONCURRENCY = 8
const EMBED_BATCH = 8
const FETCH_RETRIES = 3

interface PendingRow {
  object_id: number
  iiif_url: string
}

function parseArgs(): { limit: number | null } {
  const idx = process.argv.indexOf("--limit")
  if (idx !== -1 && process.argv[idx + 1]) {
    return { limit: parseInt(process.argv[idx + 1], 10) }
  }
  return { limit: null }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function fetchImage(iiifBaseUrl: string): Promise<RawImage | null> {
  const url = iiifImageUrl(iiifBaseUrl, IIIF_EMBED_SIZE)
  for (let attempt = 0; attempt < FETCH_RETRIES; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (res.status === 429 || res.status >= 500) {
        await sleep(1000 * (attempt + 1) ** 2)
        continue
      }
      if (!res.ok) return null // 4xx: image genuinely unavailable
      const blob = await res.blob()
      return await RawImage.fromBlob(blob)
    } catch {
      await sleep(1000 * (attempt + 1) ** 2)
    }
  }
  return null
}

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        results[i] = await fn(items[i])
      }
    })
  )
  return results
}

async function writeEmbeddings(
  db: Client,
  rows: { object_id: number; vector: string }[]
): Promise<void> {
  if (rows.length === 0) return
  await db.query(
    `update artworks a
       set embedding = v.embedding::extensions.halfvec(768)
     from (
       select unnest($1::int[]) as object_id, unnest($2::text[]) as embedding
     ) v
     where a.object_id = v.object_id`,
    [rows.map((r) => r.object_id), rows.map((r) => r.vector)]
  )
}

async function main() {
  const { limit } = parseArgs()
  console.log("loading model (first run downloads ~340MB)...")
  const t0 = Date.now()
  await warmupEmbedder()
  console.log(`model ready in ${((Date.now() - t0) / 1000).toFixed(1)}s`)

  const db = await connectDb()
  try {
    const { rows: pendingCount } = await db.query(
      "select count(*)::int as n from artworks where embedding is null"
    )
    const total =
      limit !== null ? Math.min(limit, pendingCount[0].n) : pendingCount[0].n
    console.log(
      `${pendingCount[0].n} artworks without embeddings; processing ${total}`
    )

    let processed = 0
    let failed = 0
    let cursor = -1
    const started = Date.now()

    while (processed + failed < total) {
      const pageSize = Math.min(PAGE_SIZE, total - processed - failed)
      const { rows } = await db.query<PendingRow>(
        `select object_id, iiif_url from artworks
         where embedding is null and object_id > $1
         order by object_id limit $2`,
        [cursor, pageSize]
      )
      if (rows.length === 0) break
      cursor = rows[rows.length - 1].object_id

      const images = await mapConcurrent(
        rows,
        FETCH_CONCURRENCY,
        async (row) => ({
          object_id: row.object_id,
          image: await fetchImage(row.iiif_url),
        })
      )

      const ok = images.filter((r) => r.image !== null) as {
        object_id: number
        image: RawImage
      }[]
      failed += images.length - ok.length

      for (let i = 0; i < ok.length; i += EMBED_BATCH) {
        const chunk = ok.slice(i, i + EMBED_BATCH)
        const vectors = await embedImages(chunk.map((c) => c.image))
        await writeEmbeddings(
          db,
          chunk.map((c, j) => ({
            object_id: c.object_id,
            vector: toPgVector(vectors[j]),
          }))
        )
        processed += chunk.length
      }

      const elapsed = (Date.now() - started) / 1000
      const rate = processed / elapsed
      const remaining = total - processed - failed
      console.log(
        `${processed}/${total} embedded (${failed} failed) | ${rate.toFixed(1)}/s | ETA ${(remaining / Math.max(rate, 0.1) / 60).toFixed(0)}min`
      )
    }

    console.log(`finished: ${processed} embedded, ${failed} failed`)
    if (failed > 0) console.log("re-run pnpm data:embed to retry failures")
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
