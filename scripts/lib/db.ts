import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { Client } from "pg"

/** Minimal .env.local loader so scripts don't depend on Next. */
export function loadEnvLocal(): void {
  let raw: string
  try {
    raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8")
  } catch {
    return
  }
  for (const line of raw.split("\n")) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "")
    }
  }
}

/**
 * Connect to Supabase Postgres, trying the session pooler first (IPv4) and
 * falling back to the direct connection (IPv6-only on free tier networks).
 */
export async function connectDb(): Promise<Client> {
  loadEnvLocal()
  const candidates = [
    process.env.SUPABASE_DB_URL,
    process.env.SUPABASE_DB_URL?.replace("aws-0-", "aws-1-"),
    process.env.SUPABASE_DB_URL_DIRECT,
  ].filter((c): c is string => Boolean(c))

  if (candidates.length === 0) {
    throw new Error(
      "SUPABASE_DB_URL / SUPABASE_DB_URL_DIRECT not set (see .env.local)"
    )
  }

  const errors: string[] = []
  for (const connectionString of candidates) {
    const client = new Client({
      connectionString,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10_000,
    })
    try {
      await client.connect()
      return client
    } catch (err) {
      errors.push(
        `${new URL(connectionString).host}: ${(err as Error).message}`
      )
      await client.end().catch(() => {})
    }
  }
  throw new Error(
    `Could not connect to Supabase Postgres:\n${errors.join("\n")}`
  )
}
