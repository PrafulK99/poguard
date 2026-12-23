import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { z } from 'zod';

export const VISITOR_COOKIE = 'poguard_visitor';

type VisitorRequest = IncomingMessage & { visitorId?: string };

/**
 * Gives every browser a random ID in a session cookie. It holds nothing about the person. A missing
 * or damaged cookie is replaced, so it can only ever show an empty history, never someone else's.
 */
export const identifyVisitor =
  (secure: boolean) =>
  (request: VisitorRequest, response: ServerResponse, next: () => void): void => {
    // Answers differ for each visitor, so nothing in between may store them.
    response.setHeader('Cache-Control', 'private, no-store');
    const known = readVisitorId(request.headers.cookie);
    const visitorId = known ?? randomUUID();
    request.visitorId = visitorId;
    if (known === undefined) {
      // Lax also stops other websites from sending reviews in the visitor's name.
      const cookie = `${VISITOR_COOKIE}=${visitorId}; Path=/; HttpOnly; SameSite=Lax`;
      response.setHeader('Set-Cookie', secure ? `${cookie}; Secure` : cookie);
    }
    next();
  };

function readVisitorId(header = ''): string | undefined {
  return header
    .split(';')
    .map((pair) => pair.trim().split('='))
    .flatMap(([name, value]) => (name === VISITOR_COOKIE ? [z.uuid().safeParse(value).data] : []))
    .find((id) => id !== undefined);
}

export const VisitorId = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const { visitorId } = context.switchToHttp().getRequest<VisitorRequest>();
  if (visitorId === undefined) throw new Error('identifyVisitor did not run for this route');
  return visitorId;
});
