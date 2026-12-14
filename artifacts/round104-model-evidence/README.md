# Phase 1 GLB models — evidence

Photographs of the running system, not descriptions of it.

| File | What it shows |
| --- | --- |
| `01-room-with-model.png` | A real uploaded GLB (orange tent) standing on the Computers desk in the showroom. The host element reported `modelCount=1`. |
| `03-saved-for-offline.png` | The same product's inspection panel after pressing "Save for offline": "Available offline · 656 bytes" and "Remove download". The worker confirmed the cache entry; nothing is guessed from `navigator.onLine`. |
| `05-admin-3d-models-tab.png` | Business Centre → Inventory → 3D models, with the product picker, dropzone, limit notice and draft wording. |
| `06-admin-model-preview.png` | The preview modal drawing that model: "2 triangles drawn", after the CSP conflict was fixed. |

These were produced by `scripts/showroom-models-visual.mjs` and
`scripts/admin-models-panel-shot.mjs`, both of which assert the state before
saving the image.
