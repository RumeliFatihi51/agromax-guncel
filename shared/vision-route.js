export const visionFieldRoute = /^\/api\/v1\/fields\/([a-f0-9]{32})\/vision(?:\/([a-f0-9]{32})\/(source\.tif|preview\.png|mask\.tif|findings\.geojson))?$/;
export const visionImageMaxBytes = 50_000_000;
export function localVisionOrigin(url) {
  return !process.env.VERCEL && process.env.AGROMAX_VISION_ENABLED === "true" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
}
