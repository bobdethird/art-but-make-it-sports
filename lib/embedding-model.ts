/**
 * Single source of truth for the visual embedding model.
 *
 * CONSISTENCY RULE: the batch embed script and the /api/search route MUST use
 * the exact same model id + dtype + preprocessing so query vectors live in the
 * same space as the corpus index. Changing anything here requires re-running
 * the full embed (scripts/embed.ts).
 *
 * DINOv3 ViT-B/16 (self-supervised): matches visual character (palette,
 * composition, texture) rather than semantic subject. The onnx-community
 * conversion is ungated. fp32 ONNX is ~343MB (external data format).
 */
export const EMBEDDING_MODEL_ID =
  "onnx-community/dinov3-vitb16-pretrain-lvd1689m-ONNX"
export const EMBEDDING_DTYPE = "fp32" as const
export const EMBEDDING_DIM = 768

/** Size requested from the NGA IIIF service for corpus images. */
export const IIIF_EMBED_SIZE = 512

export function iiifImageUrl(iiifBaseUrl: string, size: number): string {
  return `${iiifBaseUrl}/full/!${size},${size}/0/default.jpg`
}

/** Serialize a vector into pgvector's text format. */
export function toPgVector(vec: Float32Array): string {
  return `[${Array.from(vec, (v) => v.toFixed(6)).join(",")}]`
}
