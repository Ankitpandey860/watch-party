import { assertAdapterModule, assertProviderInstance, ProviderContractError } from "./contract.js";
import { PROVIDER_ID_RE } from "./normalize.js";

export class DuplicateProviderError extends Error {
  constructor(id) { super(`A media provider with id "${id}" is already registered`); this.name = "DuplicateProviderError"; this.code = "DUPLICATE_PROVIDER"; }
}

const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,48}$/;
const RETRY_AFTER_FAILED_INIT_MS = 30_000;

/**
 * The central registry of media providers. Everything provider-related funnels through here:
 *   - registration (duplicates are refused), removal, enable/disable, ordering by priority;
 *   - environment checks and lazy, isolated initialisation (a throwing create() marks ONE provider "failed");
 *   - invocation with a timeout and error isolation, so one slow or broken provider never affects another.
 *
 * It is deliberately ignorant of what a "movie" is: MediaService decides what to ask and how to merge.
 */
export class ProviderRegistry {
  /**
   * @param {object} opts
   * @param {object} [opts.env]        - environment to read provider settings from (filtered per provider)
   * @param {Function} [opts.fetchImpl]
   * @param {number} [opts.timeoutMs]  - per-call timeout
   * @param {object} [opts.logger]
   * @param {Function} [opts.now]
   */
  constructor({ env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 6000, logger = console, now = Date.now } = {}) {
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.logger = logger;
    this.now = now;
    /** @type {Map<string, {id, adapter, config, state}>} */
    this.entries = new Map();
  }

  /**
   * @param {{ adapter: object, config: { id: string, displayName: string, enabled?: boolean, priority?: number } }} registration
   */
  register({ adapter, config } = {}) {
    const id = config?.id;
    if (typeof id !== "string" || !PROVIDER_ID_RE.test(id)) throw new ProviderContractError(`invalid provider id "${id}" (lowercase letters, digits, underscore)`);
    if (this.entries.has(id)) throw new DuplicateProviderError(id);
    if (typeof config.displayName !== "string" || !config.displayName.trim()) throw new ProviderContractError(`${id}: config.displayName is required`);
    assertAdapterModule(adapter, id);
    const priority = Number.isFinite(config.priority) ? config.priority : 100;
    this.entries.set(id, {
      id, adapter,
      config: Object.freeze({ id, displayName: config.displayName.trim(), enabled: config.enabled !== false, priority }),
      state: { status: "idle", instance: null, error: null, failedAt: 0, missingEnv: [] },
    });
    return this;
  }

  /** Removes a provider completely (its adapter file can then be deleted). */
  unregister(id) {
    return this.entries.delete(id);
  }

  has(id) { return this.entries.has(id); }

  setEnabled(id, enabled) {
    const e = this.entries.get(id);
    if (!e) return false;
    e.config = Object.freeze({ ...e.config, enabled: Boolean(enabled) });
    if (!enabled) e.state = { status: "idle", instance: null, error: null, failedAt: 0, missingEnv: [] };
    return true;
  }

  isEnabled(id) { return Boolean(this.entries.get(id)?.config.enabled); }

  /** Enabled entries ordered by priority (lower first), then registration order. */
  enabled() {
    return [...this.entries.values()].filter((e) => e.config.enabled).sort((a, b) => a.config.priority - b.config.priority);
  }

  /** Public description of every registered provider (never includes env values). */
  list() {
    return [...this.entries.values()]
      .sort((a, b) => a.config.priority - b.config.priority)
      .map((e) => this.describe(e));
  }

  describe(e) {
    const { capabilities } = e.adapter;
    const status = !e.config.enabled ? "disabled" : e.state.status === "idle" ? this.#envStatus(e) : e.state.status;
    return {
      id: e.id,
      displayName: e.config.displayName,
      enabled: e.config.enabled,
      priority: e.config.priority,
      status, // disabled | idle (configured, not used yet) | ready | unconfigured | failed
      available: status === "idle" || status === "ready",
      capabilities: { search: !!capabilities.search, details: !!capabilities.details, streams: !!capabilities.streams, mediaTypes: [...capabilities.mediaTypes] },
      ...(status === "unconfigured" ? { missingEnv: this.#missing(e) } : {}),
    };
  }

  #missing(e) { return e.adapter.requiredEnv.filter((k) => !this.env[k]); }
  #envStatus(e) { return this.#missing(e).length ? "unconfigured" : "idle"; }

  /** Hosts that enabled, ready providers declared their playable files live on (feeds the playback allowlist). */
  playbackHosts() {
    const hosts = new Set();
    for (const e of this.enabled()) {
      const list = [...(e.adapter.playbackHosts || []), ...(e.state.instance?.playbackHosts?.() || [])];
      for (const h of list) if (typeof h === "string" && h) hosts.add(h.toLowerCase());
    }
    return hosts;
  }

  /** Initialises one provider if needed. Never throws; returns the instance or null. */
  async #ensure(e) {
    if (e.state.status === "ready") return e.state.instance;
    const missing = this.#missing(e);
    if (missing.length) { e.state = { ...e.state, status: "unconfigured", missingEnv: missing, instance: null }; return null; }
    if (e.state.status === "failed" && this.now() - e.state.failedAt < RETRY_AFTER_FAILED_INIT_MS) return null;
    try {
      const allowed = [...e.adapter.requiredEnv, ...(e.adapter.optionalEnv || [])];
      const env = Object.fromEntries(allowed.filter((k) => this.env[k] !== undefined).map((k) => [k, this.env[k]]));
      const instance = await e.adapter.create({ env, fetch: this.fetchImpl, logger: this.logger });
      assertProviderInstance(instance, e.adapter.capabilities, e.id);
      e.state = { status: "ready", instance, error: null, failedAt: 0, missingEnv: [] };
      return instance;
    } catch (err) {
      e.state = { status: "failed", instance: null, error: this.#safeError(err), failedAt: this.now(), missingEnv: [] };
      this.logger.warn?.(`Media provider "${e.id}" failed to initialise: ${e.state.error.code}`);
      return null;
    }
  }

  #safeError(err) {
    const code = typeof err?.code === "string" && SAFE_CODE.test(err.code) ? err.code : typeof err?.name === "string" && SAFE_CODE.test(err.name) ? err.name : "PROVIDER_ERROR";
    return { code };
  }

  /** Eagerly initialises every enabled provider (errors are isolated per provider; never throws). */
  async initialize() {
    await Promise.all(this.enabled().map((e) => this.#ensure(e)));
    return this.list();
  }

  /**
   * Calls `method` on one provider with a timeout. NEVER throws: returns
   * { providerId, ok: true, value, ms } or { providerId, ok: false, error: { code }, ms }.
   * Error codes: NOT_REGISTERED, DISABLED, UNCONFIGURED, INIT_FAILED, UNSUPPORTED, TIMEOUT, PROVIDER_ERROR (or the adapter's own safe code).
   */
  async invoke(id, method, args = [], options = {}) {
    const started = this.now();
    const fail = (code) => ({ providerId: id, ok: false, error: { code }, ms: this.now() - started });
    const e = this.entries.get(id);
    if (!e) return fail("NOT_REGISTERED");
    if (!e.config.enabled) return fail("DISABLED");
    const instance = await this.#ensure(e);
    if (!instance) return fail(e.state.status === "unconfigured" ? "UNCONFIGURED" : "INIT_FAILED");
    if (typeof instance[method] !== "function") return fail("UNSUPPORTED");

    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    let timer;
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => instance[method](...args, { ...options.extra, signal: controller.signal })),
        new Promise((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(Object.assign(new Error("timeout"), { code: "TIMEOUT" })); }, timeoutMs);
        }),
      ]);
      return { providerId: id, ok: true, value, ms: this.now() - started };
    } catch (err) {
      const safe = this.#safeError(err);
      this.logger.warn?.(`Media provider "${id}" ${method} failed: ${safe.code}`);
      return { providerId: id, ok: false, error: safe, ms: this.now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Calls `method` on every enabled provider IN PARALLEL (optionally restricted to `ids`), in priority order.
   * One provider failing or timing out never rejects or delays the others beyond the timeout.
   */
  async invokeAll(method, args = [], { ids, ...options } = {}) {
    const targets = this.enabled().filter((e) => !ids || ids.includes(e.id));
    return Promise.all(targets.map((e) => this.invoke(e.id, method, args, options)));
  }
}
