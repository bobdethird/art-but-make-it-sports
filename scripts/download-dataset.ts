/**
 * Downloads the NGA opendata CSVs we need into data/ (gitignored).
 * Usage: pnpm data:download
 */
import { createWriteStream } from "node:fs"
import { mkdir, stat } from "node:fs/promises"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"

const BASE =
  "https://raw.githubusercontent.com/NationalGalleryOfArt/opendata/main/data"
const FILES = ["objects.csv", "published_images.csv"]

async function download(file: string): Promise<void> {
  const dest = `data/${file}`
  const existing = await stat(dest).catch(() => null)
  if (existing && existing.size > 1_000_000) {
    console.log(
      `skip ${file} (already downloaded, ${(existing.size / 1e6).toFixed(1)}MB)`
    )
    return
  }

  const url = `${BASE}/${file}`
  console.log(`downloading ${url}`)
  const res = await fetch(url)
  if (!res.ok || !res.body) {
    throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`)
  }

  let bytes = 0
  let lastLog = 0
  const progress = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes - lastLog > 20_000_000) {
        lastLog = bytes
        console.log(`  ${file}: ${(bytes / 1e6).toFixed(0)}MB...`)
      }
      controller.enqueue(chunk)
    },
  })

  await pipeline(
    Readable.fromWeb(
      res.body.pipeThrough(progress) as import("node:stream/web").ReadableStream
    ),
    createWriteStream(dest)
  )
  console.log(`done ${file}: ${(bytes / 1e6).toFixed(1)}MB`)
}

async function main() {
  await mkdir("data", { recursive: true })
  for (const file of FILES) {
    await download(file)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
