"use client"

import { ImageUp, LoaderCircle, RotateCcw, X } from "lucide-react"
import Image from "next/image"
import * as React from "react"

import { Button } from "@/components/ui/button"
import type { ArtworkMatch, SearchResponse } from "@/lib/types"
import { cn } from "@/lib/utils"

const MAX_QUERY_EDGE = 512

interface MediaFilter {
  id: string
  label: string
  /** null = no filter (diversified mix across all media) */
  classifications: string[] | null
}

const MEDIA_FILTERS: MediaFilter[] = [
  { id: "all", label: "All media", classifications: null },
  { id: "paintings", label: "Paintings", classifications: ["Painting"] },
  { id: "drawings", label: "Drawings", classifications: ["Drawing"] },
  {
    id: "prints",
    label: "Prints",
    classifications: ["Print", "Portfolio", "Volume"],
  },
  { id: "photographs", label: "Photographs", classifications: ["Photograph"] },
  {
    id: "american-design",
    label: "American design",
    classifications: ["Index of American Design"],
  },
  {
    id: "objects",
    label: "Sculpture & objects",
    classifications: ["Sculpture", "Decorative Art"],
  },
]

type SearchState =
  | { status: "idle" }
  | { status: "searching"; previewUrl: string }
  | { status: "results"; previewUrl: string; results: ArtworkMatch[] }
  | { status: "error"; previewUrl: string | null; message: string }

/** Downscale to <=512px JPEG so uploads stay small; falls back to raw file. */
async function prepareImage(file: File): Promise<Blob> {
  try {
    // "from-image" bakes EXIF orientation in, so phone photos arrive upright.
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    })
    const scale = Math.min(
      1,
      MAX_QUERY_EDGE / Math.max(bitmap.width, bitmap.height)
    )
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("no 2d context")
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85)
    )
    if (!blob) throw new Error("toBlob failed")
    return blob
  } catch {
    return file
  }
}

export function VisualSearch() {
  const [state, setState] = React.useState<SearchState>({ status: "idle" })
  const [dragging, setDragging] = React.useState(false)
  const [filterId, setFilterId] = React.useState("all")
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const abortRef = React.useRef<AbortController | null>(null)
  const previewUrlRef = React.useRef<string | null>(null)
  const lastFileRef = React.useRef<File | null>(null)

  const search = React.useCallback(
    async (file: File, filterOverride?: string) => {
      if (!file.type.startsWith("image/")) {
        setState({
          status: "error",
          previewUrl: null,
          message: "That doesn't look like an image.",
        })
        return
      }
      lastFileRef.current = file
      const activeFilter =
        MEDIA_FILTERS.find((f) => f.id === (filterOverride ?? filterId)) ??
        MEDIA_FILTERS[0]

      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      const previewUrl = URL.createObjectURL(file)
      previewUrlRef.current = previewUrl
      setState({ status: "searching", previewUrl })

      try {
        const blob = await prepareImage(file)
        const body = new FormData()
        body.append("image", blob, "query.jpg")
        if (activeFilter.classifications) {
          body.append(
            "classifications",
            JSON.stringify(activeFilter.classifications)
          )
        }
        const res = await fetch("/api/search", {
          method: "POST",
          body,
          signal: controller.signal,
        })
        if (!res.ok) {
          const detail = await res.json().catch(() => null)
          throw new Error(detail?.error ?? `Search failed (${res.status})`)
        }
        const data = (await res.json()) as SearchResponse
        setState({ status: "results", previewUrl, results: data.results })
      } catch (err) {
        if (controller.signal.aborted) return
        setState({
          status: "error",
          previewUrl,
          message: err instanceof Error ? err.message : "Something went wrong.",
        })
      }
    },
    [filterId]
  )

  const selectFilter = (id: string) => {
    if (id === filterId) return
    setFilterId(id)
    if (lastFileRef.current) void search(lastFileRef.current, id)
  }

  // Paste or drop anywhere on the page
  React.useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const item = Array.from(event.clipboardData?.items ?? []).find((i) =>
        i.type.startsWith("image/")
      )
      const file = item?.getAsFile()
      if (file) {
        event.preventDefault()
        void search(file)
      }
    }
    function onDragOver(event: DragEvent) {
      event.preventDefault()
    }
    function onWindowDrop(event: DragEvent) {
      if (event.defaultPrevented) return // already handled by a drop zone
      event.preventDefault()
      const file = event.dataTransfer?.files?.[0]
      if (file) void search(file)
    }
    document.addEventListener("paste", onPaste)
    window.addEventListener("dragover", onDragOver)
    window.addEventListener("drop", onWindowDrop)
    return () => {
      document.removeEventListener("paste", onPaste)
      window.removeEventListener("dragover", onDragOver)
      window.removeEventListener("drop", onWindowDrop)
    }
  }, [search])

  const onDrop = React.useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(false)
      const file = event.dataTransfer.files?.[0]
      if (file) void search(file)
    },
    [search]
  )

  const openPicker = () => fileInputRef.current?.click()

  const reset = () => {
    abortRef.current?.abort()
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    lastFileRef.current = null
    setFilterId("all")
    setState({ status: "idle" })
  }

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: () => setDragging(false),
    onDrop,
  }

  return (
    <div className="flex flex-col gap-10">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void search(file)
          e.target.value = ""
        }}
      />

      {state.status === "idle" && (
        <button
          type="button"
          onClick={openPicker}
          {...dropHandlers}
          className={cn(
            "group mx-auto flex min-h-72 w-full max-w-3xl cursor-pointer flex-col items-center justify-center gap-5 border border-dashed border-border bg-card/50 px-8 py-16 text-center transition-colors outline-none",
            "hover:border-foreground/40 focus-visible:border-foreground/60",
            dragging && "border-foreground/60 bg-muted/60"
          )}
        >
          <ImageUp
            className="size-10 text-muted-foreground transition-transform group-hover:-translate-y-0.5"
            strokeWidth={1.25}
          />
          <div className="space-y-2">
            <p className="text-lg">
              Paste an image anywhere{" "}
              <kbd className="ml-1 rounded-sm border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                ⌘V
              </kbd>
            </p>
            <p className="text-sm text-muted-foreground">
              or drop a file here, or click to browse
            </p>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground/70">
            Your image is embedded with DINOv3 and matched against the National
            Gallery of Art collection by visual character — palette,
            composition, texture — not subject matter.
          </p>
        </button>
      )}

      {state.status !== "idle" && (
        <div
          className="mx-auto flex w-full max-w-3xl flex-col gap-4"
          {...dropHandlers}
        >
          <div className="flex w-full items-center gap-4">
            {state.previewUrl ? (
              // Object URL preview of the user's local file; next/image can't optimize it
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={state.previewUrl}
                alt="Your query image"
                className="size-20 shrink-0 border border-border object-cover"
              />
            ) : (
              <div className="size-20 shrink-0 border border-border bg-muted" />
            )}
            <div className="min-w-0 flex-1">
              {state.status === "searching" && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" />
                  Looking for lookalikes…
                </p>
              )}
              {state.status === "results" && (
                <p className="text-sm text-muted-foreground">
                  {state.results.length} closest matches, most similar first
                </p>
              )}
              {state.status === "error" && (
                <p className="text-sm text-destructive">{state.message}</p>
              )}
              <p className="mt-1 text-xs text-muted-foreground/70">
                Paste or drop another image to search again
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {state.status === "error" && (
                <Button variant="outline" size="sm" onClick={openPicker}>
                  <RotateCcw data-icon="inline-start" /> Try again
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={reset}
                aria-label="Clear search"
              >
                <X />
              </Button>
            </div>
          </div>

          <div
            className="flex flex-wrap gap-1.5"
            role="radiogroup"
            aria-label="Filter by media type"
          >
            {MEDIA_FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                role="radio"
                aria-checked={filterId === filter.id}
                onClick={() => selectFilter(filter.id)}
                className={cn(
                  "cursor-pointer border px-2.5 py-1 text-xs transition-colors outline-none focus-visible:border-foreground/60",
                  filterId === filter.id
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {state.status === "searching" && <SkeletonGrid />}
      {state.status === "results" && <ResultsGrid results={state.results} />}
    </div>
  )
}

function ResultsGrid({ results }: { results: ArtworkMatch[] }) {
  if (results.length === 0) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        No matches found — the index may still be filling up.
      </p>
    )
  }
  return (
    <div className="columns-2 gap-4 sm:columns-3 xl:columns-4">
      {results.map((artwork) => (
        <ArtworkCard key={artwork.objectId} artwork={artwork} />
      ))}
    </div>
  )
}

function ArtworkCard({ artwork }: { artwork: ArtworkMatch }) {
  const ratio =
    artwork.width && artwork.height ? artwork.height / artwork.width : 1
  const displayWidth = 400
  const displayHeight = Math.round(displayWidth * ratio)

  return (
    <a
      href={artwork.pageUrl}
      target="_blank"
      rel="noreferrer"
      className="group mb-4 block break-inside-avoid border border-border bg-card transition-colors hover:border-foreground/40"
    >
      <Image
        src={artwork.imageUrl}
        alt={artwork.title ?? "Untitled artwork"}
        width={displayWidth}
        height={displayHeight}
        sizes="(max-width: 640px) 50vw, (max-width: 1280px) 33vw, 25vw"
        className="w-full bg-muted"
      />
      <figcaption className="space-y-1 p-3">
        {artwork.classification && (
          <p className="text-[10px] tracking-wide text-muted-foreground/70 uppercase">
            {artwork.classification}
          </p>
        )}
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="min-w-0 truncate font-serif text-sm italic">
            {artwork.title ?? "Untitled"}
          </h3>
          <span
            className="shrink-0 font-mono text-[10px] text-muted-foreground"
            title="Cosine similarity"
          >
            {artwork.similarity.toFixed(2)}
          </span>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {artwork.attribution ?? "Unknown artist"}
          {artwork.displayDate ? `, ${artwork.displayDate}` : ""}
        </p>
      </figcaption>
    </a>
  )
}

const SKELETON_RATIOS = [
  1.3, 0.8, 1.1, 1.5, 0.9, 1.2, 0.75, 1.4, 1, 1.25, 0.85, 1.15,
]

function SkeletonGrid() {
  return (
    <div className="columns-2 gap-4 sm:columns-3 xl:columns-4">
      {SKELETON_RATIOS.map((ratio, i) => (
        <div
          key={i}
          className="mb-4 animate-pulse break-inside-avoid border border-border bg-muted/60"
          style={{ aspectRatio: `1 / ${ratio}` }}
        />
      ))}
    </div>
  )
}
