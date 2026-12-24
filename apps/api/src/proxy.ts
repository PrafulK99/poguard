import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { ForbiddenException } from '@nestjs/common';

export const PROXY_HEADER = 'x-poguard-proxy';

export type ApiRequest = IncomingMessage & { originalUrl?: string; visitorIp?: string | null };

/**
 * The visitor's address decides the limits, so it must be the real one. The web host overwrites
 * X-Forwarded-For with the address it saw, and proves with a secret that the request came through it.
 * Without the secret anyone could call the API directly and claim any address, so those requests are refused.
 */
export const onlyThroughProxy =
  (secret: string | null) =>
  (request: ApiRequest, response: ServerResponse, next: () => void): void => {
    // The web host may store answers that do not say otherwise.
    response.setHeader('Cache-Control', 'no-store');
    if (secret === null) {
      request.visitorIp = readIp(request.socket.remoteAddress);
    } else if (isSecret(request.headers[PROXY_HEADER], secret)) {
      // Hosts behind the first one add their own addresses to the end, so only the first entry is the visitor.
      request.visitorIp = readIp(String(request.headers['x-forwarded-for'] ?? '').split(',')[0]);
    } else if ((request.originalUrl ?? request.url)?.split('?')[0] !== '/health') {
      throw new ForbiddenException('Use the POGuard website. This address does not answer directly.');
    }
    next();
  };

const digest = (text: string) => createHash('sha256').update(text).digest();
const isSecret = (value: string | string[] | undefined, secret: string) =>
  typeof value === 'string' && timingSafeEqual(digest(value), digest(secret));

/** Null when it is not an address. IPv4 written as IPv6 becomes plain IPv4. */
export function readIp(text = ''): string | null {
  const address = text.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  return isIP(address) === 0 ? null : address;
}

/** One home or office usually has a whole /64 block of IPv6 addresses, so the block counts as one address. */
export function networkOf(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head = '', tail] = ip.toLowerCase().replace(/%.*$/, '').split('::');
  const start = head === '' ? [] : head.split(':');
  const end = tail ? tail.split(':') : [];
  const groups = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end];
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}
