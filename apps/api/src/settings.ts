import { randomUUID } from 'node:crypto';

export interface Settings {
  /** True wherever the site is served over HTTPS. */
  readonly secureCookie: boolean;
  /** The web host adds this to every request it passes on. Null when nothing is in front of the API. */
  readonly proxySecret: string | null;
  /** Turns visitor addresses into codes that nobody can turn back without it. */
  readonly ipHashKey: string;
}

const MIN_LENGTH = 32;

/** In production a missing or short secret stops the start. The error names the setting, never its value. */
export function readSettings(env: Readonly<Record<string, string | undefined>>): Settings {
  const isProduction = env['NODE_ENV'] === 'production';
  const secret = (name: string): string | null => {
    const value = env[name]?.trim() ?? '';
    if (isProduction && value.length < MIN_LENGTH) throw new Error(`${name} must be set, with at least ${MIN_LENGTH} characters.`);
    return value || null;
  };
  return {
    secureCookie: isProduction,
    proxySecret: secret('PROXY_SECRET'),
    ipHashKey: secret('IP_HASH_KEY') ?? randomUUID(),
  };
}
