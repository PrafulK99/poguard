import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
/** What a copied address says about encryption is ignored, because "require" alone does not check who answers. */
const TLS_SETTINGS = ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'sslaccept', 'uselibpqcompat', 'channel_binding'];

export interface Connection {
  readonly connectionString: string;
  readonly ssl: false | { readonly rejectUnauthorized: true; readonly ca?: string };
}

/**
 * A database on this computer needs no encryption. Any other one is always encrypted, and must prove who it
 * is: with the given certificate, or with one that every computer trusts when it is empty or "none".
 */
export function connectionTo(url: string | undefined, certificate: string | undefined): Connection {
  if (!url) throw new Error('DATABASE_URL is not set. Add it to .env.');
  // The address holds the password, so an error must never repeat it.
  if (!URL.canParse(url)) throw new Error('DATABASE_URL is not a valid address. Check for a [YOUR-PASSWORD] placeholder or a space.');
  const address = new URL(url);
  for (const setting of TLS_SETTINGS) address.searchParams.delete(setting);
  const connectionString = address.href;
  if (LOCAL.includes(address.hostname)) return { connectionString, ssl: false };
  const given = certificate?.trim() ?? '';
  return { connectionString, ssl: { rejectUnauthorized: true, ...(given === '' || given === 'none' ? {} : { ca: readCertificate(given) }) } };
}

/** The same connection for Prisma's migration tool, which reads everything from the address. */
export function migrationUrl(url: string | undefined, certificate: string | undefined): string {
  const { connectionString, ssl } = connectionTo(url, certificate);
  if (ssl === false) return connectionString;
  const address = new URL(connectionString);
  address.searchParams.set('sslmode', 'require');
  address.searchParams.set('sslaccept', 'strict');
  if (ssl.ca !== undefined) {
    const file = join(mkdtempSync(join(tmpdir(), 'poguard-')), 'database.crt');
    writeFileSync(file, ssl.ca);
    address.searchParams.set('sslcert', file);
  }
  return address.href;
}

/** Some forms join the lines of a pasted file, so the lines are made again. */
function readCertificate(text: string): string {
  const bodies = [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)];
  if (bodies.length === 0) {
    throw new Error('DATABASE_CA_CERT is not a certificate. Paste the whole file, with its BEGIN and END lines.');
  }
  return bodies
    .map(([, body = '']) => {
      const lines = body.replace(/\\n|\s/g, '').match(/.{1,64}/g) ?? [];
      return ['-----BEGIN CERTIFICATE-----', ...lines, '-----END CERTIFICATE-----', ''].join('\n');
    })
    .join('');
}
