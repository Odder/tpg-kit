// Mint a service key (see src/lib/service-keys.ts).
//
//   npm run service-key -- <name>
//
// Prints the key, which goes to the service and nowhere else, and the
// SHA-256 hash, which goes on the Worker as SERVICE_KEY_<NAME>. Nothing is
// stored or sent anywhere by this script. Run it again with the same name to
// rotate (put the new hash; the old key stops working at once).

import { createHash, randomBytes } from 'node:crypto';

const raw = process.argv[2] ?? '';
const name = raw
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '');
if (!name) {
  console.error('Usage: npm run service-key -- <name>   (e.g. npm run service-key -- kml-digest)');
  process.exit(1);
}

const key = 'tpgsk_' + randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(key).digest('hex');
const secret = `SERVICE_KEY_${name}`;

console.log(`
Service key for ${name}. Shown once, so hand it over privately:

  ${key}

They send it as a header on every KML request:

  Authorization: Bearer ${key}

Store its hash on the Worker (paste this when wrangler asks for the value):

  npx wrangler secret put ${secret} --env production
  ${hash}

Revoke later with:

  npx wrangler secret delete ${secret} --env production
`);
