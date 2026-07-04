/**
 * Measures retrieval robustness to cropping and rotation: queries the corpus
 * with altered versions of known artworks and reports where the source
 * artwork ranks.
 *
 *   pnpm exec node --import tsx scripts/robustness-check.ts
 */
import {
  RawImage,
  embedImages,
  rotateQuarterTurns,
  warmupEmbedder,
} from "../lib/embedder"
import {
  IIIF_EMBED_SIZE,
  iiifImageUrl,
  toPgVector,
} from "../lib/embedding-model"
import { connectDb } from "./lib/db"

import type { Client } from "pg"

async function rankOfSource(
  db: Client,
  vector: Float32Array,
  objectId: number
): Promise<number | null> {
  const { rows } = await db.query(
    `select rank::int from (
       select object_id,
              row_number() over (
                order by embedding operator(extensions.<=>) $1::extensions.halfvec(768)
              ) as rank
       from artworks
       where embedding is not null
       order by embedding operator(extensions.<=>) $1::extensions.halfvec(768)
       limit 100
     ) ranked
     where object_id = $2`,
    [toPgVector(vector), objectId]
  )
  return rows[0]?.rank ?? null
}

const fmt = (rank: number | null) => (rank === null ? ">100" : `#${rank}`)

async function main() {
  await warmupEmbedder()
  const db = await connectDb()
  try {
    await db.query("select set_config('hnsw.ef_search', '200', false)")

    const { rows: seeds } = await db.query(`
      select object_id, title, classification, iiif_url
      from artworks
      where embedding is not null
        and classification in ('Painting', 'Photograph', 'Print')
      order by object_id in (103, 12241) desc, random()
      limit 3
    `)

    for (const seed of seeds) {
      console.log(
        `\n=== [${seed.classification}] ${String(seed.title).slice(0, 55)} (#${seed.object_id})`
      )
      const res = await fetch(iiifImageUrl(seed.iiif_url, IIIF_EMBED_SIZE))
      const blob = await res.blob()
      const image = (await RawImage.fromBlob(blob)).rgb()
      const w = image.width
      const h = image.height

      const variants: [string, RawImage][] = [
        ["original", image],
        [
          "center 60% crop",
          await image.crop([
            Math.round(w * 0.2),
            Math.round(h * 0.2),
            Math.round(w * 0.8) - 1,
            Math.round(h * 0.8) - 1,
          ]),
        ],
        [
          "top-left 50% crop",
          await image.crop([
            0,
            0,
            Math.round(w * 0.5) - 1,
            Math.round(h * 0.5) - 1,
          ]),
        ],
        ["rotated 90°", rotateQuarterTurns(image, 1)],
      ]

      const vectors = await embedImages(variants.map(([, img]) => img))
      for (const [i, [name]] of variants.entries()) {
        const rank = await rankOfSource(db, vectors[i], seed.object_id)
        console.log(`  ${name.padEnd(18)} source ranks ${fmt(rank)}`)
      }

      // New API behavior for the rotated query: embed all 4 orientations of
      // it and take the best rank (equivalent to the max-similarity merge).
      const rotated = variants[3][1]
      const rotVectors = await embedImages([
        rotated,
        rotateQuarterTurns(rotated, 1),
        rotateQuarterTurns(rotated, 2),
        rotateQuarterTurns(rotated, 3),
      ])
      let bestRank: number | null = null
      for (const vec of rotVectors) {
        const rank = await rankOfSource(db, vec, seed.object_id)
        if (rank !== null && (bestRank === null || rank < bestRank)) {
          bestRank = rank
        }
      }
      console.log(
        `  ${"rotated + TTA merge".padEnd(18)} source ranks ${fmt(bestRank)}`
      )
    }
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
