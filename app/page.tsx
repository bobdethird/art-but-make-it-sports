import { VisualSearch } from "@/components/visual-search"

export default function Page() {
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-7xl flex-col px-4 sm:px-8">
      <header className="flex items-center justify-between py-6">
        <span className="font-serif text-lg italic">Lookalike</span>
        <a
          href="https://github.com/NationalGalleryOfArt/opendata"
          target="_blank"
          rel="noreferrer"
          className="text-xs text-muted-foreground underline-offset-4 hover:underline"
        >
          NGA Open Data
        </a>
      </header>

      <main className="flex-1 pt-10 pb-16 sm:pt-16">
        <div className="mb-12 space-y-4 text-center">
          <h1 className="mx-auto max-w-2xl font-serif text-4xl leading-tight sm:text-5xl">
            Find art that <em>feels</em> like your image
          </h1>
          <p className="mx-auto max-w-xl text-sm leading-relaxed text-muted-foreground">
            Paste any picture and get the most visually similar artworks from
            the National Gallery of Art&apos;s collection of 100,000+ works —
            matched on look and feel, not on what&apos;s depicted.
          </p>
        </div>
        <VisualSearch />
      </main>

      <footer className="border-t border-border py-6 text-center text-xs leading-relaxed text-muted-foreground/70">
        Images and metadata from the{" "}
        <a
          href="https://github.com/NationalGalleryOfArt/opendata"
          target="_blank"
          rel="noreferrer"
          className="underline-offset-4 hover:underline"
        >
          National Gallery of Art Open Data Program
        </a>{" "}
        (CC0). Similarity via DINOv3 image embeddings. Press{" "}
        <kbd className="rounded-sm border border-border bg-muted px-1 font-mono">
          d
        </kbd>{" "}
        to toggle the lights.
      </footer>
    </div>
  )
}
