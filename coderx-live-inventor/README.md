# CodeRx live catalogue snapshot

These five JSON snapshots were supplied by the user for this redesign and are preserved verbatim. They are useful catalogue evidence, but they were not freshly fetched from the live origin by the agent in this session, so their currentness has not been independently verified. They are an audit snapshot, not a runtime catalogue fixture. The homepage continues to read the live API and does not import these files.

## Files

- `catalogue-status.json` — public catalogue status counts.
- `categories.json` — seven public categories and their published descriptions/audience.
- `products.json` — public product records.
- `products-gallery.json` — published public product photos.
- `products-models.json` — published public 3D model listings.

## Snapshot inventory

- 44 published product records in 7 categories.
- 0 products with a confirmed public price; do not add pricing promises.
- 1 product with specifications.
- 1 product has published photography (2 images, 593 × 487 pixels each): Touch POS Terminal (computer).
- 1 public 3D model is listed for that same terminal (3,812,248 bytes; 81,406 triangles).
- No software product photographs or interface screenshots are listed in the supplied gallery.

Use product details, media URLs, and publication state from the live endpoints at runtime. Never treat this snapshot as a substitute for a current API response.