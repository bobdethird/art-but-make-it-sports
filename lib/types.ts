export interface ArtworkMatch {
  objectId: number
  title: string | null
  attribution: string | null
  displayDate: string | null
  medium: string | null
  classification: string | null
  /** IIIF image sized for the results grid (~400px bounding box). */
  imageUrl: string
  /** Small IIIF thumb (~200px). */
  thumbUrl: string | null
  /** Artwork page on nga.gov. */
  pageUrl: string
  width: number | null
  height: number | null
  /** Cosine similarity in [-1, 1], higher is more similar. */
  similarity: number
}

export interface SearchResponse {
  results: ArtworkMatch[]
}
