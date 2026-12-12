// Entry point for dev and production. Next.js passes a client-supplied
// X-Forwarded-For through unchanged, so the real client address is decided
// here from the socket and the trusted proxy list, before Next.js sees the request.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import nextEnv from '@next/env';
import proxyaddr from 'proxy-addr';
import {
  parseAllowedRedirectHosts,
  parseTrustedProxies,
  resolveClientMeta,
  resolveSafeHttpsRedirect,
  SPOOFABLE_HEADERS,
} from './proxy-config.mjs';

const dev = process.argv.includes('--dev');
// Must be set before Next.js loads; `node server.mjs` without --dev is production.
process.env.NODE_ENV ??= dev ? 'development' : 'production';
const { default: next } = await import('next');
nextEnv.loadEnvConfig(resolve(import.meta.dirname, '..'), dev);
nextEnv.loadEnvConfig(import.meta.dirname, dev);

const production = process.env.NODE_ENV === 'production';
const port = Number.parseInt(process.env.FRONTEND_PORT ?? '3000', 10);

const trust = proxyaddr.compile(
  parseTrustedProxies(process.env.BFF_TRUST_PROXY, { production }),
);
const allowedRedirectHosts = parseAllowedRedirectHosts(process.env);

const app = next({ dev });
const handle = app.getRequestHandler();
await app.prepare();

createServer((req, res) => {
  const { clientIp, proto } = resolveClientMeta(req, trust);

  for (const name of SPOOFABLE_HEADERS) delete req.headers[name];
  req.headers['x-tm-client-ip'] = clientIp;
  req.headers['x-tm-proto'] = proto;

  if (production) {
    if (proto !== 'https') {
      // Plain HTTP is never served in production: redirect allowlisted hosts, refuse writes & unknown hosts.
      if (req.method === 'GET' || req.method === 'HEAD') {
        const location = resolveSafeHttpsRedirect(
          req.headers.host,
          req.url,
          allowedRedirectHosts,
        );
        if (location) {
          res.writeHead(308, { Location: location });
        } else {
          res.writeHead(421, { 'Content-Type': 'application/json' });
          if (req.method !== 'HEAD') {
            res.write(
              JSON.stringify({
                error: {
                  code: 'MISDIRECTED_HOST',
                  message: 'Geçersiz veya izin verilmeyen alan adı',
                  details: [],
                },
              }),
            );
          }
        }
      } else {
        res.writeHead(426, { 'Content-Type': 'application/json' });
        res.write(
          JSON.stringify({
            error: {
              code: 'HTTPS_REQUIRED',
              message: 'Bu uygulama yalnızca HTTPS üzerinden kullanılabilir',
              details: [],
            },
          }),
        );
      }
      res.end();
      return;
    }
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }

  handle(req, res);
}).listen(port, () => {
  console.log(
    `> E-Ticaret Merkezi V2.00 frontend: http://localhost:${port} (${dev ? 'development' : process.env.NODE_ENV})`,
  );
});
