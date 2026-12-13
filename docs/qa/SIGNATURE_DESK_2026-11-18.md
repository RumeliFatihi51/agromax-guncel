# Signature 3D desk · local verification · 2026-11-18

## Scope

The approved compact signature-screen reference was applied to the live FieldStudio view. Shared SceneCards/StudioReference are preserved for the illustrative panorama. The live map now uses an icon tool spine, one inspector, a compact weather band and a metric/date dock. The initial view uses the recorded index raster. The landscape camera accepts optional pitch and zoom framing overrides; other callers retain their defaults.

Source, index, season, tasks, geolocated observations, water balance, date change and zone panels remain connected to their existing loaders and actions. Zone-rate editing moved from floating cards to the zones inspector, retaining version checks and the existing API. Lab and optional Google 3D are accessible in the ellipsis menu. The removed in-map title remains available as an accessible region label. Closing a tool panel returns keyboard focus to its opener. Reduced motion disables the inspector entrance animation.

## Verification

- `npm run typecheck`: passed.
- `npm test`: 101 passed, zero failed.
- `npm run build`: passed.
- `npm run build:commercial`: passed.
- Local browser harness: `node scripts/qa-signature-desk.mjs` (requires the existing isolated local guest fixtures).
- Exercised all six tool drawers, Escape/close, parcel changes, NDVI/NDMI, observation dates and the date slider, natural/index/columns/change/zones modes, and navigation to drone files.
- Responsive checks: 1440, 768, 390 and 360 CSS pixels; no horizontal document overflow. Screenshots in local `data/signature-{width}.png`.
- WebGL disabled explicitly: Leaflet 2D fallback remains available, task panel works, Escape returns focus to its toolbar button.
- A fresh desktop capture confirms real Mapbox satellite imagery with terrain and the registered field boundary. `data/signature-final-desktop.png`.

## Limits

The local workspace contains synthetic educational analysis records. Their source remains visible; they are not claimed as real field measurements. Mapbox imagery is a visual basemap, separate from the date-specific index raster. No new satellite processing or scientific model was added. No physical-device frame-time benchmark or Google photorealistic-provider validation was performed. Existing build warnings concerning Ground Station font resolution, third-party module directives and bundle sizes remain. No remote publication is part of this change.

A browser rerun concurrent with the asset build was interrupted by Vite reload; browser verification is run after builds complete.
