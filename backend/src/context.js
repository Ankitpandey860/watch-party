import { config as defaultConfig } from "./config/env.js";
import { createDb } from "./db/index.js";
import { deriveKey } from "./infra/crypto.js";
import { createMailer } from "./infra/mailer.js";
import { WindowLimiter } from "./infra/rateLimiter.js";
import { createSessionService } from "./services/sessionService.js";
import { createUserService } from "./services/userService.js";
import { createOtpService } from "./services/otpService.js";
import { createTicketService } from "./services/ticketService.js";
import { createExtensionService } from "./services/extensionService.js";
import { createGoogleAuthService } from "./services/googleAuthService.js";
import { providerRegistry } from "./providers/registry.js";
import { setDirectMediaHosts } from "./providers/direct.js";
import { createMediaModule } from "./media/index.js";
import { roomManager } from "./services/roomManager.js";
import { roomEvents } from "./services/roomEvents.js";
import { createCallService } from "./calls/index.js";
import { logger } from "./utils/logger.js";

/**
 * Composition root: builds every service once and wires dependencies. Anything that touches the
 * outside world (database, SMTP transport, Google fetch/JWKS, clock) can be injected, which is
 * how the test-suite runs the whole stack without network access.
 */
export async function createContext({
  config = defaultConfig,
  db = null,
  mailerTransport = null,
  googleFetch = undefined,
  googleJwks = null,
  mediaManifest = undefined, // tests (or a fork) can supply a different provider manifest
  mediaEnv = process.env,
  mediaFetch = undefined,
  sfu = undefined, // tests inject a fake media server; production builds LiveKit from config.calls
  now = Date.now,
} = {}) {
  const database = db || (await createDb(config.databaseUrl));
  const mailer = createMailer({ smtp: config.smtp, emailApi: config.emailApi, transport: mailerTransport });
  const sessions = createSessionService({ db: database, config, now });
  const users = createUserService({ db: database, now });
  const otp = createOtpService({
    db: database, config, mailer, now, hmacKey: deriveKey(config.sessionSecret, "otp-hmac"),
  });
  const tickets = createTicketService({ ttlMs: config.socket.ticketTtlMs, now });
  const extensions = createExtensionService({ db: database, config, sessions, now });
  const google = createGoogleAuthService({ config, fetchImpl: googleFetch, jwks: googleJwks, now });

  // Media discovery: the registry is built from media/providers.manifest.js and only ever used through MediaService.
  const media = createMediaModule({
    manifest: mediaManifest, env: mediaEnv, fetchImpl: mediaFetch, logger,
    timeoutMs: config.media.timeoutMs, cacheTtlMs: config.media.cacheTtlMs, now,
  });
  await media.registry.initialize();
  // Direct-video playback is limited to hosts the enabled media providers declared (+ DIRECT_MEDIA_HOSTS).
  const syncDirectHosts = () => setDirectMediaHosts([...config.media.directHosts, ...media.registry.playbackHosts()]);
  syncDirectHosts();

  const calls = createCallService({ config, rooms: roomManager, events: roomEvents, logger, sfu });

  const L = config.limits;
  const mk = (max, windowMs = L.windowMs) => new WindowLimiter({ windowMs, max });
  const limiters = {
    otpRequestIp: mk(L.otpRequestPerIp),
    otpRequestEmail: mk(L.otpRequestPerEmail),
    otpVerifyIp: mk(L.otpVerifyPerIp),
    otpVerifyEmail: mk(L.otpVerifyPerEmail),
    guestIp: mk(L.guestPerIp),
    roomCreateUser: mk(L.roomCreatePerUser),
    roomCreateIp: mk(L.roomCreatePerIp),
    roomLookupIp: mk(L.roomLookupPerIp, 60_000),
    ticketSession: mk(L.ticketPerSession, 60_000),
    oauthIp: mk(L.oauthStartPerIp),
    apiIp: mk(L.apiPerIp, 60_000),
    mediaPrincipal: mk(L.mediaPerPrincipal, 60_000),
    extPairCreate: mk(L.extPairCreatePerSession),
    extPairRedeemIp: mk(L.extPairRedeemPerIp),
    extPairRedeemGlobal: mk(L.extPairRedeemGlobal),
    extTicket: mk(L.extTicketPerCredential, 60_000),
  };

  let maintenance = null;
  return {
    config, db: database, sessions, users, otp, tickets, extensions, google, mailer, limiters,
    rooms: roomManager,
    companions: new Map(), // credentialId -> live companion socket (maintained by the socket layer)
    providers: providerRegistry, // PLAYBACK providers (how a link is played), not media discovery
    media: media.service, // movie/TV discovery use-cases
    mediaRegistry: media.registry,
    calls,
    syncDirectHosts,
    startMaintenance() {
      roomManager.startSweeper();
      maintenance = setInterval(() => {
        tickets.sweep();
        extensions.cleanupExpired().catch((err) => logger.warn(`Extension cleanup failed (${err?.code || "error"})`));
        sessions.cleanupExpired().catch((err) => logger.warn(`Session cleanup failed (${err?.code || "error"})`));
      }, 60 * 60_000);
      maintenance.unref?.();
    },
    async close() {
      roomManager.stopSweeper();
      calls.dispose();
      if (maintenance) clearInterval(maintenance);
      await database.end();
    },
  };
}
