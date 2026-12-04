import { perfConfig } from '@tpg-kit/base';
import { ShellApp } from '@tpg-kit/shell';
import { render } from 'solid-js/web';
import './main.css';
import site from './site.config';

// The gallery measures no performance (window.__perf's config is meant to be set per page).
// Under load (the browser run's parallel pages, an entry page's iframes each
// starting the WASM thread pool) an operation passes perf's 1 s line, which it logs with
// console.error, and the browser run fails on any console error. Here a slow one stays a warning.
perfConfig.errorThresholdMs = Number.POSITIVE_INFINITY;

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element.');

render(() => <ShellApp site={site} />, root);
