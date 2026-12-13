# Mapbox production configuration

The deployed AgroMax client reads the Mapbox public browser token from `VITE_MAPBOX_ACCESS_TOKEN` at build time. Configure it in Vercel Production as a public Config variable and rebuild the existing production deployment. Do not commit token values or server credentials.

Account rotation on 2026-11-20: production switched to the existing public token belonging to `mehmetguler5174`. The Mapbox Satellite Styles tile endpoint responded with an actual JPEG (HTTP 200). The account is usage-limited; a separate legacy Raster Tiles endpoint returned HTTP 429. This does not establish unlimited service availability.

For configuration-only changes, redeploy the existing production source, preserving unpublished local UI work. Changing an environment variable alone does not replace the token already embedded in the client bundle. Verify both the published bundle and actual map imagery after redeployment.
