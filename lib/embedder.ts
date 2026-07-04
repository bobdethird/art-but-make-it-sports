import {
  AutoModel,
  AutoProcessor,
  RawImage,
  env,
  type PreTrainedModel,
  type Processor,
} from "@huggingface/transformers"

import {
  EMBEDDING_DIM,
  EMBEDDING_DTYPE,
  EMBEDDING_MODEL_ID,
} from "./embedding-model"

// On Vercel only /tmp is writable; model files are downloaded there on cold
// start and reused across warm invocations (Fluid keeps the instance alive).
if (process.env.VERCEL) {
  env.cacheDir = "/tmp/transformers-cache"
}

let loaderPromise: Promise<{
  model: PreTrainedModel
  processor: Processor
}> | null = null

function getEmbedder() {
  loaderPromise ??= (async () => {
    const [model, processor] = await Promise.all([
      AutoModel.from_pretrained(EMBEDDING_MODEL_ID, { dtype: EMBEDDING_DTYPE }),
      AutoProcessor.from_pretrained(EMBEDDING_MODEL_ID),
    ])
    return { model, processor }
  })()
  return loaderPromise
}

/** Pre-download / warm the model so the first request doesn't pay for it. */
export async function warmupEmbedder(): Promise<void> {
  await getEmbedder()
}

function l2Normalize(vec: Float32Array): Float32Array {
  let norm = 0
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i]
  norm = Math.sqrt(norm) || 1
  const out = new Float32Array(vec.length)
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm
  return out
}

/**
 * Embed a batch of images into L2-normalized DINOv3 CLS vectors.
 * Order of results matches order of inputs.
 */
export async function embedImages(images: RawImage[]): Promise<Float32Array[]> {
  if (images.length === 0) return []
  const { model, processor } = await getEmbedder()
  const inputs = await processor(images)
  const output = await model(inputs)

  // Prefer the model's pooled output (CLS after final norm); fall back to the
  // raw CLS token (index 0) of last_hidden_state.
  const pooled = output.pooler_output
  if (pooled && pooled.dims.length === 2 && pooled.dims[1] === EMBEDDING_DIM) {
    const data = pooled.data as Float32Array
    return images.map((_, b) =>
      l2Normalize(data.slice(b * EMBEDDING_DIM, (b + 1) * EMBEDDING_DIM))
    )
  }

  const hidden = output.last_hidden_state
  if (!hidden) {
    throw new Error(
      `Unexpected model outputs: ${Object.keys(output).join(", ")} (no pooler_output/last_hidden_state)`
    )
  }
  const [, tokens, dim] = hidden.dims as [number, number, number]
  if (dim !== EMBEDDING_DIM) {
    throw new Error(
      `Embedding dim mismatch: model produced ${dim}, expected ${EMBEDDING_DIM}`
    )
  }
  const data = hidden.data as Float32Array
  return images.map((_, b) => {
    const start = b * tokens * dim
    return l2Normalize(data.slice(start, start + dim))
  })
}

export async function embedImageFromBytes(
  bytes: Uint8Array,
  mimeType: string
): Promise<Float32Array> {
  const image = await RawImage.fromBlob(
    new Blob([bytes as BlobPart], { type: mimeType })
  )
  const [embedding] = await embedImages([image])
  return embedding
}

/** Rotate an interleaved-channel image by 90° steps (1=CW, 2=180°, 3=CCW). */
export function rotateQuarterTurns(
  image: RawImage,
  quarterTurns: 1 | 2 | 3
): RawImage {
  const { width: w, height: h, channels: c } = image
  const data = image.data
  const dstW = quarterTurns === 2 ? w : h
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx: number
      let dy: number
      if (quarterTurns === 1) {
        dx = h - 1 - y
        dy = x
      } else if (quarterTurns === 2) {
        dx = w - 1 - x
        dy = h - 1 - y
      } else {
        dx = y
        dy = w - 1 - x
      }
      const src = (y * w + x) * c
      const dst = (dy * dstW + dx) * c
      for (let ch = 0; ch < c; ch++) out[dst + ch] = data[src + ch]
    }
  }
  return new RawImage(out, dstW, quarterTurns === 2 ? h : w, c)
}

/**
 * Embed a query image at 0/90/180/270 degrees in one batched forward pass.
 * DINO training includes crops and flips but not large rotations, so corpus
 * vectors (upright museum photography) won't match sideways queries; merging
 * searches over all four orientations makes retrieval rotation-invariant.
 * Returns 4 L2-normalized vectors, upright first.
 */
export async function embedImageRotationsFromBytes(
  bytes: Uint8Array,
  mimeType: string
): Promise<Float32Array[]> {
  const decoded = await RawImage.fromBlob(
    new Blob([bytes as BlobPart], { type: mimeType })
  )
  const upright = decoded.rgb()
  return embedImages([
    upright,
    rotateQuarterTurns(upright, 1),
    rotateQuarterTurns(upright, 2),
    rotateQuarterTurns(upright, 3),
  ])
}

export { RawImage }
