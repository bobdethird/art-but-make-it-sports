import { createClient } from "@supabase/supabase-js"

import { embedImageRotationsFromBytes } from "@/lib/embedder"
import { iiifImageUrl, toPgVector } from "@/lib/embedding-model"
import type { ArtworkMatch, SearchResponse } from "@/lib/types"

export const maxDuration = 120

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024
const MATCH_COUNT = 24

/** Classification values present in the NGA dataset. */
const KNOWN_CLASSIFICATIONS = new Set([
  "Painting",
  "Print",
  "Drawing",
  "Photograph",
  "Sculpture",
  "Index of American Design",
  "Decorative Art",
  "Portfolio",
  "Volume",
  "Technical Material",
  "Time-Based Media Art",
  "Ephemera (non-NGA)",
])

function parseClassifications(raw: FormDataEntryValue | null): string[] | null {
  if (typeof raw !== "string" || !raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const valid = parsed.filter(
      (v): v is string => typeof v === "string" && KNOWN_CLASSIFICATIONS.has(v)
    )
    return valid.length > 0 ? valid : null
  } catch {
    return null
  }
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
)

interface MatchRow {
  object_id: number
  title: string | null
  attribution: string | null
  display_date: string | null
  medium: string | null
  classification: string | null
  iiif_url: string
  iiif_thumb_url: string | null
  width: number | null
  height: number | null
  similarity: number
}

export async function POST(request: Request): Promise<Response> {
  const formData = await request.formData().catch(() => null)
  const file = formData?.get("image")
  if (!(file instanceof File)) {
    return Response.json(
      { error: "Send an image as multipart form field 'image'" },
      { status: 400 }
    )
  }
  if (!file.type.startsWith("image/")) {
    return Response.json(
      { error: `Unsupported file type: ${file.type || "unknown"}` },
      { status: 400 }
    )
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return Response.json(
      { error: "Image too large (max 8MB)" },
      { status: 413 }
    )
  }

  const classifications = parseClassifications(formData!.get("classifications"))

  // Embed the query at all four 90-degree orientations (single batched
  // forward pass) so sideways/upside-down inputs still match the upright
  // corpus. Results are merged by max similarity per artwork.
  let embeddings: Float32Array[]
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    embeddings = await embedImageRotationsFromBytes(bytes, file.type)
  } catch (err) {
    console.error("embedding failed:", err)
    return Response.json(
      { error: "Could not decode that image" },
      { status: 422 }
    )
  }

  const searches = await Promise.all(
    embeddings.map((embedding) =>
      supabase.rpc("match_artworks", {
        query_embedding: toPgVector(embedding),
        match_count: MATCH_COUNT,
        filter_classifications: classifications,
      })
    )
  )
  const failure = searches.find((s) => s.error)
  if (failure?.error) {
    console.error("match_artworks failed:", failure.error)
    return Response.json({ error: "Search failed" }, { status: 500 })
  }

  const best = new Map<number, MatchRow>()
  for (const { data } of searches) {
    for (const row of (data ?? []) as MatchRow[]) {
      const seen = best.get(row.object_id)
      if (!seen || row.similarity > seen.similarity) {
        best.set(row.object_id, row)
      }
    }
  }
  const merged = [...best.values()]
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, MATCH_COUNT)

  const results: ArtworkMatch[] = merged.map((row) => ({
    objectId: row.object_id,
    title: row.title,
    attribution: row.attribution,
    displayDate: row.display_date,
    medium: row.medium,
    classification: row.classification,
    imageUrl: iiifImageUrl(row.iiif_url, 400),
    thumbUrl: row.iiif_thumb_url,
    pageUrl: `https://www.nga.gov/collection/art-object-page.${row.object_id}.html`,
    width: row.width,
    height: row.height,
    similarity: row.similarity,
  }))

  return Response.json({ results } satisfies SearchResponse)
}
