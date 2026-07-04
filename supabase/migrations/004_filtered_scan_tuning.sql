-- Filtered searches (e.g. Photographs only) walk the HNSW graph iteratively
-- until enough matching rows are found; asking for the full 200-candidate
-- diversity pool there can blow past the anon statement timeout on a cold
-- cache. The pool is only needed for the unfiltered diversified mix, so:
--   * filtered mode fetches just match_count rows,
--   * iterative scans are capped via hnsw.max_scan_tuples,
--   * anon gets a 15s statement timeout as a safety net (this database
--     serves only this app's read-only RPC).

alter role anon set statement_timeout = '15s';

create or replace function public.match_artworks(
  query_embedding extensions.halfvec(768),
  match_count int default 24,
  filter_classifications text[] default null,
  per_class_cap int default 8,
  pool int default 200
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
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  fetch_limit int;
begin
  -- Force the pgvector library to load so its GUCs exist, then tune the
  -- HNSW scan for this transaction (function-level SET clauses are not
  -- permitted for extension GUCs on managed Postgres).
  perform '[1,1]'::extensions.vector;
  perform set_config('hnsw.ef_search', '200', true);
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
  perform set_config('hnsw.max_scan_tuples', '20000', true);

  fetch_limit := case
    when filter_classifications is null then greatest(pool, match_count)
    else least(greatest(match_count, 1), 100)
  end;

  return query
  with candidates as (
    select
      a.object_id, a.title, a.attribution, a.display_date, a.medium,
      a.classification, a.iiif_url, a.iiif_thumb_url, a.width, a.height,
      a.embedding <=> query_embedding as distance
    from public.artworks a
    where a.embedding is not null
      and (filter_classifications is null
           or a.classification = any (filter_classifications))
    order by a.embedding <=> query_embedding
    limit fetch_limit
  ),
  ranked as (
    select c.*,
           row_number() over (
             partition by c.classification order by c.distance
           ) as class_rank
    from candidates c
  )
  select
    r.object_id, r.title, r.attribution, r.display_date, r.medium,
    r.classification, r.iiif_url, r.iiif_thumb_url, r.width, r.height,
    1 - r.distance as similarity
  from ranked r
  where filter_classifications is not null
     or r.class_rank <= greatest(per_class_cap, 1)
  order by r.distance
  limit least(greatest(match_count, 1), 100);
end;
$$;
