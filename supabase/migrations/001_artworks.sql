-- Artworks table with DINOv3 embeddings for visual similarity search.
-- Vector search uses pgvector halfvec (fp16) to halve storage vs vector.

create extension if not exists vector with schema extensions;

create table public.artworks (
  object_id integer primary key,
  title text,
  attribution text,
  display_date text,
  medium text,
  classification text,
  iiif_url text not null,
  iiif_thumb_url text,
  width integer,
  height integer,
  embedding extensions.halfvec(768)
);

-- No direct reads for anon: RLS on with no policies. All access goes
-- through the security-definer RPC below (read-only, capped).
alter table public.artworks enable row level security;

create or replace function public.match_artworks(
  query_embedding extensions.halfvec(768),
  match_count int default 24
)
returns table (
  object_id integer,
  title text,
  attribution text,
  display_date text,
  medium text,
  classification text,
  iiif_url text,
  iiif_thumb_url text,
  width integer,
  height integer,
  similarity double precision
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select
    a.object_id,
    a.title,
    a.attribution,
    a.display_date,
    a.medium,
    a.classification,
    a.iiif_url,
    a.iiif_thumb_url,
    a.width,
    a.height,
    1 - (a.embedding <=> query_embedding) as similarity
  from public.artworks a
  where a.embedding is not null
  order by a.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 100);
$$;

revoke all on function public.match_artworks(extensions.halfvec, int) from public;
grant execute on function public.match_artworks(extensions.halfvec, int)
  to anon, authenticated, service_role;
