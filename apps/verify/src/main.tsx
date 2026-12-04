/* Entry for the standalone, single-file offline Fair Draw verifier. */
import { render } from 'solid-js/web';
import { setBoundariesLoader } from '@tpg-kit/targets';
import './main.css';
import { loadBoundaries } from './boundaries';
import { OfflineVerify } from './OfflineVerify';

setBoundariesLoader(loadBoundaries);
render(() => <OfflineVerify />, document.getElementById('root')!);
