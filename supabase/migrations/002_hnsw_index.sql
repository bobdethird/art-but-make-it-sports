-- Applied AFTER the full embedding run (building HNSW on a loaded table is
-- much faster than maintaining it during bulk writes).

set local maintenance_work_mem = '256MB';

create index artworks_embedding_hnsw
  on public.artworks
  using hnsw (embedding extensions.halfvec_cosine_ops)
  with (m = 16, ef_construction = 64);

analyze public.artworks;
