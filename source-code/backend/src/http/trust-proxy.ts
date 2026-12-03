import type { Application } from 'express';

/**
 * The client IP behind our own reverse proxy. Deployments put nginx in front of the API
 * (nginx/nginx.conf, deploy/nginx-demo.conf), which sends `X-Forwarded-For
 * $proxy_add_x_forwarded_for`. Without this, `req.ip` was nginx's container address for every
 * request, so each per-IP limit (the sign-in throttle, medium/long before sign-in, the register
 * limit) was shared by everyone.
 *
 * Only proxies on the loopback or a private network (`uniquelocal`: 10/8, 172.16/12,
 * 192.168/16, fc00::/7) are trusted, so a public client's own X-Forwarded-For is ignored; through
 * nginx, Express takes the right-most untrusted address in the chain — the real peer nginx saw.
 * Residual: a machine inside the same private network could still spoof the header. A load
 * balancer or gateway in front of nginx would need adding here.
 */
export const TRUSTED_PROXIES = ['loopback', 'uniquelocal'];

export function trustPrivateProxies(app: Application): void {
  app.set('trust proxy', TRUSTED_PROXIES);
}
