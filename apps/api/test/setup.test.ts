import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { connectionTo, migrationUrl } from '../src/connection.ts';
import { networkOf, readIp } from '../src/proxy.ts';
import { readSettings } from '../src/settings.ts';

const LONG = 'x'.repeat(32);

describe('the settings', () => {
  it('need no secrets on a developer computer', () => {
    expect(readSettings({})).toMatchObject({ secureCookie: false, proxySecret: null });
    expect(readSettings({ PROXY_SECRET: 'short' }).proxySecret).toBe('short');
  });

  it('stop the start in production when a secret is missing or short, without repeating it', () => {
    const env = { NODE_ENV: 'production', PROXY_SECRET: LONG, IP_HASH_KEY: LONG };
    expect(readSettings(env)).toEqual({ secureCookie: true, proxySecret: LONG, ipHashKey: LONG });
    for (const name of ['PROXY_SECRET', 'IP_HASH_KEY']) {
      for (const value of [undefined, '', ' '.repeat(40), 'too-short']) {
        expect(() => readSettings({ ...env, [name]: value })).toThrow(`${name} must be set, with at least 32 characters.`);
      }
    }
  });
});

describe('the database connection', () => {
  const HOSTED = 'postgresql://postgres.abc:p%40ss@aws-0-x.pooler.supabase.com:5432/postgres';
  // Not a real certificate. Only its shape matters here.
  const BODY = 'QUJD'.repeat(40);
  const FILE = `-----BEGIN CERTIFICATE-----\n${BODY.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;

  it('uses no encryption on this computer', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(connectionTo(`postgresql://u:p@${host}:5432/db`, undefined).ssl).toBe(false);
    }
  });

  it('always checks who answers anywhere else, whatever the copied address says', () => {
    for (const extra of ['', '?sslmode=disable', '?sslmode=no-verify', '?sslmode=require&channel_binding=require']) {
      for (const none of [undefined, '', ' none ']) {
        expect(connectionTo(HOSTED + extra, none)).toEqual({ connectionString: HOSTED, ssl: { rejectUnauthorized: true } });
      }
    }
  });

  it('repairs a certificate whose lines were joined by a form', () => {
    for (const pasted of [FILE, FILE.replaceAll('\n', ' '), FILE.replaceAll('\n', ''), FILE.replaceAll('\n', '\r\n'), FILE.replaceAll('\n', '\\n')]) {
      expect(connectionTo(HOSTED, pasted).ssl).toEqual({ rejectUnauthorized: true, ca: FILE });
    }
    expect(() => connectionTo(HOSTED, 'prod-ca.crt')).toThrow(/Paste the whole file/);
  });

  it('gives the migration tool the same checks', () => {
    const url = new URL(migrationUrl(`${HOSTED}?sslmode=disable`, FILE));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ sslmode: 'require', sslaccept: 'strict' });
    expect(readFileSync(url.searchParams.get('sslcert')!, 'utf8')).toBe(FILE);
    expect(migrationUrl('postgresql://u:p@localhost:5432/db', undefined)).toBe('postgresql://u:p@localhost:5432/db');
  });

  it('never repeats the address in an error, because it holds the password', () => {
    expect(() => connectionTo('postgresql://u:hunter2@bad host/db', undefined)).toThrow(/^(?!.*hunter2).*not a valid address/);
    expect(() => connectionTo('', undefined)).toThrow(/DATABASE_URL is not set/);
  });
});

describe('visitor addresses', () => {
  it.each([
    ['203.0.113.9', '203.0.113.9'],
    [' 203.0.113.9 ', '203.0.113.9'],
    ['::ffff:203.0.113.9', '203.0.113.9'],
    ['2001:db8::1', '2001:db8::1'],
    ['', null],
    ['unknown', null],
    ['203.0.113.9:4711', null],
  ])('reads %j as %j', (text, expected) => {
    expect(readIp(text)).toBe(expected);
  });

  it.each([
    ['203.0.113.9', '203.0.113.9'],
    ['2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:db8::9', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
  ])('counts %s as %s', (ip, expected) => {
    expect(networkOf(ip)).toBe(expected);
  });
});
