import { ShellApp } from '@tpg-kit/shell';
import { render } from 'solid-js/web';
import { backendMode, READ_ONLY_NOTICE } from './backend';
import './main.css';
import site from './site.config';

// The passport game isn't on this site (D57): it's still on the old one. _redirects says the same to
// the edge, and this catches a visit the service worker answers with the cached shell.
if (/^\/passport\/?$/.test(location.pathname)) location.replace('https://tpg-old.odder.dev/passport');

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element.');

// The preview's banner (D69): its Worker refuses every write, so the site says so up front.
const preview = backendMode(import.meta.env.MODE) === 'preview';

render(
  () =>
    preview ? (
      <>
        <ShellApp site={site} />
        <div
          role="status"
          class="pointer-events-none fixed bottom-3 left-1/2 z-[1000] w-[min(36rem,calc(100%-2rem))] -translate-x-1/2 rounded-lg bg-accent-orange px-4 py-2 text-center text-sm font-medium text-white shadow-lg"
        >
          {READ_ONLY_NOTICE}
        </div>
      </>
    ) : (
      <ShellApp site={site} />
    ),
  root,
);
