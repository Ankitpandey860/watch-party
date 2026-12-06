import { ProviderRegistry } from "./ProviderRegistry.js";
import { MediaService } from "./MediaService.js";
import { MEDIA_PROVIDERS } from "./providers.manifest.js";

const list = (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

/**
 * Builds the registry from a manifest (default: providers.manifest.js) and applies the deploy-time
 * overrides from the environment. Returns { registry, service }. Tests pass their own manifest.
 */
export function createMediaModule({ manifest = MEDIA_PROVIDERS, env = process.env, fetchImpl, logger, timeoutMs, cacheTtlMs, now } = {}) {
  const registry = new ProviderRegistry({ env, fetchImpl, logger, timeoutMs, now });
  for (const registration of manifest) registry.register(registration);

  const only = list(env.MEDIA_PROVIDERS);
  if (only.length) for (const e of registry.list()) registry.setEnabled(e.id, only.includes(e.id));
  for (const id of list(env.MEDIA_PROVIDERS_DISABLED)) registry.setEnabled(id, false);

  return { registry, service: new MediaService({ registry, cacheTtlMs, now }) };
}

export { ProviderRegistry, MediaService, MEDIA_PROVIDERS };
