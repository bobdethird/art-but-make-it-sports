/**
 * Pilot sanity check:
 * 1. verifies a re-fetched, re-embedded image matches its stored vector (~1.0)
 * 2. prints nearest neighbors for a few diverse artworks
 * 3. downloads query + top matches to .tmp/sanity/ for visual inspection
 */
import { mkdir, writeFile } from "node:fs/promises"

import { RawImage, embedImages, warmupEmbedder } from "../lib/embedder"
import {
  IIIF_EMBED_SIZE,
  iiifImageUrl,
  toPgVector,
} from "../lib/embedding-model"
import { connectDb } from "./lib/db"

async function main() {
  await warmupEmbedder()
  const db = await connectDb()
  await mkdir(".tmp/sanity", { recursive: true })

  try {
    const { rows: seeds } = await db.query(`
      select distinct on (classification) object_id, title, classification, iiif_url
      from artworks where embedding is not null
      order by classification, object_id
      limit 4
    `)

    for (const [i, seed] of seeds.entries()) {
      console.log(
        `\n=== QUERY ${i}: [${seed.classification}] ${seed.title} (#${seed.object_id})`
      )

      // Re-fetch + re-embed to exercise the full query path
      const url = iiifImageUrl(seed.iiif_url, IIIF_EMBED_SIZE)
      const res = await fetch(url)
      const buf = new Uint8Array(await res.arrayBuffer())
      await writeFile(`.tmp/sanity/q${i}_query.jpg`, buf)
      const image = await RawImage.fromBlob(
        new Blob([buf as BlobPart], { type: "image/jpeg" })
      )
      const [vec] = await embedImages([image])

      const { rows: matches } = await db.query(
        `select object_id, title, classification, iiif_url,
                1 - (embedding operator(extensions.<=>) $1::extensions.halfvec(768)) as similarity
         from artworks where embedding is not null
         order by embedding operator(extensions.<=>) $1::extensions.halfvec(768)
         limit 5`,
        [toPgVector(vec)]
      )

      for (const [j, m] of matches.entries()) {
        const self = m.object_id === seed.object_id ? " <-- SELF" : ""
        console.log(
          `  ${j}. sim=${Number(m.similarity).toFixed(4)} [${m.classification}] ${String(m.title).slice(0, 60)}${self}`
        )
        if (j > 0 && j <= 3) {
          const mres = await fetch(iiifImageUrl(m.iiif_url, 256))
          await writeFile(
            `.tmp/sanity/q${i}_match${j}.jpg`,
            new Uint8Array(await mres.arrayBuffer())
          )
        }
      }
    }
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
