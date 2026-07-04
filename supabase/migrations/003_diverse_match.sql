-- Diversified search: the corpus is ~76% monochrome works on paper (prints,
-- photographs, drawings), so plain top-K tends to look uniform. Over-fetch a
-- candidate pool, cap results per classification (unless the caller filters
-- to specific classifications), and return the best matches.

drop function if exists public.match_artworks(extensions.halfvec, int);

create function public.match_artworks(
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
begin
  -- Force the pgvector library to load so its GUCs exist, then widen the
  -- HNSW scan for this transaction: ef_search covers the candidate pool and
  -- iterative scan keeps filtered queries from starving. (Function-level SET
  -- clauses are not permitted for these on managed Postgres.)
  perform '[1,1]'::extensions.vector;
  perform set_config('hnsw.ef_search', '200', true);
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);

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
    limit greatest(pool, match_count)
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

revoke all on function public.match_artworks(extensions.halfvec, int, text[], int, int) from public;
grant execute on function public.match_artworks(extensions.halfvec, int, text[], int, int)
  to anon, authenticated, service_role;
