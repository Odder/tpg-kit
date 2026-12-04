// The CSV editor's parse client (D37, D60: a tool writes its own Worker entries): one client for the
// page, @tpg-kit/import's createParseClient around this tool's Worker (./parse.worker.ts), made as an
// ES-module Worker at the first parse. Where making it throws (no Workers), imports parse on the main
// thread. editor.ts imports parseInBackground from here.
import { createParseClient } from '@tpg-kit/import';

const client = createParseClient(() => new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' }));

/** Parse an import in the Worker (on the main thread where there is none). */
export const parseInBackground = client.parseInBackground;
