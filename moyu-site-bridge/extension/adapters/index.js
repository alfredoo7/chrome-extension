import { xiaoheiheAdapter } from "./xiaoheihe.js";

/**
 * Multi-site adapter registry.
 * Future sites (e.g. nga.js, xiaohongshu.js) register here.
 */
export const SITE_ADAPTERS = {
  [xiaoheiheAdapter.id]: xiaoheiheAdapter,
};

export function getSiteAdapter(siteId) {
  if (!siteId || typeof siteId !== "string") return null;
  return SITE_ADAPTERS[siteId] || null;
}
