# Lookalike — visual search over the National Gallery of Art

Paste any image and get the most visually similar artworks from the
[National Gallery of Art open dataset](https://github.com/NationalGalleryOfArt/opendata)
(~120k works, CC0).

"Similar" means *visually* similar — palette, composition, texture — not
"same subject". Images are embedded with
[DINOv3 ViT-B/16](https://huggingface.co/onnx-community/dinov3-vitb16-pretrain-lvd1689m-ONNX)
(self-supervised, no text alignment), stored as `halfvec(768)` in Supabase
pgvector, and searched with HNSW cosine similarity. The user's pasted image is
embedded server-side by the same model inside a Vercel function
(transformers.js + onnxruntime), so query and corpus vectors share one space.

## Architecture

- `app/page.tsx` + `components/visual-search.tsx` — paste / drop / browse UI,
  client-side downscale to 512px JPEG, masonry results grid hotlinking NGA's
  IIIF image service.
- `app/api/search/route.ts` — decodes the upload, embeds it with DINOv3
  (model cached in `/tmp` across warm invocations), calls the `match_artworks`
  RPC, returns top 24 matches. Accepts an optional `classifications` form
  field (JSON array) to restrict media types.
- `lib/embedding-model.ts` — single source of truth for model id / dtype /
  dimensions. **Batch script and API route must stay identical**; changing the
  model means re-running the embed.
- `supabase/migrations/` — `artworks` table (RLS on, no anon policies),
  security-definer `match_artworks` RPC, HNSW index.

### Crop and rotation robustness

Cropped queries are handled by the model itself: DINO pretraining uses a
multi-crop objective (local crops are trained to match global views), so a
partial view of a work still lands near the original
(`scripts/robustness-check.ts` measures this against the live index).
Rotations are *not* in DINO's augmentation set, so the API embeds every query
at 0/90/180/270 degrees in one batched forward pass, runs the four searches in
parallel, and merges by max similarity per artwork — sideways or upside-down
inputs match the upright corpus. EXIF orientation is baked in client-side
(`createImageBitmap(..., { imageOrientation: "from-image" })`) before upload.

### Result diversity

The corpus skews heavily toward monochrome works on paper (~48k prints, ~23k
photographs, ~14k drawings vs ~4k paintings), so raw nearest-neighbor output
tends to look like a wall of old etchings. `match_artworks` therefore
over-fetches a 200-candidate pool and caps unfiltered results at 8 per
classification before returning the best 24. The UI also exposes media-type
filter chips (Paintings / Drawings / Prints / Photographs / American design /
Sculpture & objects) which bypass the cap and search within the selected
classifications only.

## Data pipeline (one-time, local)

```bash
pnpm data:download            # fetch objects.csv + published_images.csv (~170MB)
pnpm data:ingest              # join + upsert ~120k artwork rows
pnpm data:embed               # fetch IIIF thumbs, embed, write vectors (~3h)
# optional pilot: append `-- --limit 2000` to ingest/embed
node --import tsx scripts/sanity-check.ts   # eyeball nearest-neighbor quality
```

The embed script is resumable — re-run it to retry failures or continue after
an interrupt. After the full run completes, apply
`supabase/migrations/002_hnsw_index.sql`.

## Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | app (local + Vercel) | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | app (local + Vercel) | public API key (RLS enforced) |
| `SUPABASE_DB_URL` / `SUPABASE_DB_URL_DIRECT` | local scripts only | scoped `ingest_bot` Postgres role |

## Development

```bash
pnpm dev        # next dev
pnpm build      # production build
pnpm typecheck  # tsc --noEmit
```

Images and metadata: National Gallery of Art Open Data Program (CC0).
