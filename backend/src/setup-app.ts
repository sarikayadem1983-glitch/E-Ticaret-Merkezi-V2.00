import type { NestExpressApplication } from '@nestjs/platform-express';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { JwtService } from '@nestjs/jwt';
import helmet from 'helmet';
import {
  bodyParserErrorHandler,
  HttpExceptionFilter,
} from './common/http-exception.filter.js';
import { validationPipe } from './common/validation.pipe.js';
import {
  loadSecurityConfig,
  type SecurityConfig,
} from './config/security.config.js';

const API_PREFIX = 'api/v1';
/** IMP-02 queued import body (CSV up to ASYNC_MAX_BYTES plus JSON escaping). */
const IMPORT_BODY_LIMIT = '2mb';
/** 5 MB of files as base64 (~6.7 MB) plus the rest of the body. */
const CLAIM_REJECT_BODY_LIMIT = '7mb';
/** FKC-04: desktop FaturaKes backup up to 16 MB raw (~21.4 MB base64) + metadata. */
const DESKTOP_MIGRATION_BODY_LIMIT = '22mb';
function hasValidAccessToken(jwt: JwtService, req: Request): boolean {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return false;
  try {
    jwt.verify(token);
    return true;
  } catch {
    return false;
  }
}
const CLAIM_REJECT_PATH = new RegExp(
  `^/${API_PREFIX}/companies/[0-9a-f-]{36}/channel-accounts/[0-9a-f-]{36}/trendyol/claims/[A-Za-z0-9-]{1,40}/reject$`,
);
const DESKTOP_MIGRATION_PATH = new RegExp(
  `^/${API_PREFIX}/companies/[0-9a-f-]{36}/e-invoices/desktop-migration/(preview|import)$`,
  'i',
);
/** Load balancer probes often use plain HTTP inside the private network. */
const HTTPS_EXEMPT = new Set([`/${API_PREFIX}/health`]);

/**
 * Shared by main.ts and e2e tests so both run the same pipeline.
 * The app must be created with `bodyParser: false`; parsers and limits are set here.
 */
export function setupApp(
  app: NestExpressApplication,
  security: SecurityConfig = loadSecurityConfig(process.env),
): void {
  // Decides req.ip, req.protocol and req.secure; never trusts X-Forwarded-* from unknown peers.
  app.set('trust proxy', security.trustProxy);

  app.use(
    helmet({
      // JSON API: nothing should ever be rendered or framed.
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      strictTransportSecurity: security.production
        ? { maxAge: 31_536_000, includeSubDomains: true }
        : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );

  if (security.enforceHttps) {
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.secure || HTTPS_EXEMPT.has(req.path)) return next();
      // 426 Upgrade Required
      res.status(426).json({
        error: {
          code: 'HTTPS_REQUIRED',
          message: 'Bu API yalnızca HTTPS üzerinden kullanılabilir',
          details: [],
        },
      });
    });
  }

  // Registered directly (not via useBodyParser) so parser errors are answered
  // here in the standard format, before Nest turns them into raw messages.
  // IMP-02: only the queued import takes a larger body (CSV up to ~1.9 MB); every other
  // route keeps BODY_LIMIT. Registered first so the general parser sees a parsed body.
  const importJson = express.json({ limit: IMPORT_BODY_LIMIT });
  // Only POST to the collection itself; sub-paths and other methods keep BODY_LIMIT.
  app.use(
    `/${API_PREFIX}/imports/products/jobs`,
    (req: Request, res: Response, next: NextFunction) =>
      req.method === 'POST' && (req.path === '/' || req.path === '')
        ? importJson(req, res, next)
        : next(),
  );
  // INT-TY-03c-2: a claim rejection carries up to 5 MB of files as base64.
  // The larger limit applies only with a valid access token, so an anonymous
  // caller cannot make the API buffer 7 MB (it gets BODY_LIMIT, then 401/413).
  const claimRejectJson = express.json({ limit: CLAIM_REJECT_BODY_LIMIT });
  const desktopMigrationJson = express.json({ limit: DESKTOP_MIGRATION_BODY_LIMIT });
  const jwt = app.get(JwtService, { strict: false });
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.method === 'POST' &&
    CLAIM_REJECT_PATH.test(req.path) &&
    hasValidAccessToken(jwt, req)
      ? claimRejectJson(req, res, next)
      : next(),
  );
  // FKC-04: larger JSON limit for desktop FaturaKes backup only with a valid access token.
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.method === 'POST' &&
    DESKTOP_MIGRATION_PATH.test(req.path) &&
    hasValidAccessToken(jwt, req)
      ? desktopMigrationJson(req, res, next)
      : next(),
  );
  app.use(
    express.json({
      limit: security.bodyLimit,
      verify: (req: Request & { rawBody?: Buffer }, _res: Response, buf: Buffer) => {
        if (buf.length > 0) req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(express.urlencoded({ limit: security.bodyLimit, extended: false }));
  app.use(bodyParserErrorHandler);

  app.enableCors({
    origin: security.corsOrigins.length > 0 ? security.corsOrigins : false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    credentials: false,
    maxAge: 600,
  });

  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(validationPipe);
  app.useGlobalFilters(new HttpExceptionFilter(security.production));
}
