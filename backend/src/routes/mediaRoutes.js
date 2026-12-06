import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middlewares/auth.js";
import { createRateLimitMiddleware } from "../infra/rateLimiter.js";

/**
 * Media discovery HTTP API. Thin by design: parse the request, call MediaService, return JSON.
 * Nothing here knows which providers exist.
 *
 *   GET /api/media/providers                       which sources are enabled / available
 *   GET /api/media/search?q=&type=&page=&limit=&providers=a,b
 *   GET /api/media/:providerId/:mediaId            details of one title
 *   GET /api/media/:providerId/:mediaId/sources    authorized, playable sources for it
 */
export function createMediaRoutes(ctx) {
  const { media, config, limiters } = ctx;
  const router = Router();
  router.use(requireAuth); // guests may browse; sharing to a room is still host/moderator-only (change_video)
  router.use(createRateLimitMiddleware({ name: "media", limiter: limiters.mediaPrincipal, keyFn: (req) => req.principal?.id || req.ip, disabled: config.limits.disabled }));

  router.get("/providers", (_req, res) => res.json({ providers: media.providers().map(({ id, displayName, status, available, capabilities }) => ({ id, displayName, status, available, capabilities })) }));

  router.get("/search", asyncHandler(async (req, res) => {
    res.json(await media.search({ query: req.query.q, type: req.query.type, page: req.query.page, limit: req.query.limit, providers: req.query.providers }));
  }));

  router.get("/:providerId/:mediaId", asyncHandler(async (req, res) => {
    res.json({ item: await media.getDetails(req.params.providerId, req.params.mediaId) });
  }));

  router.get("/:providerId/:mediaId/sources", asyncHandler(async (req, res) => {
    res.json({ sources: await media.getSources(req.params.providerId, req.params.mediaId) });
  }));

  return router;
}
