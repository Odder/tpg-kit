// @tpg-kit/browser: the small browser helpers. The areas have entries of their own (D39), so their
// name clashes and import-time side effects stay out of an import that wants a download:
// ./storage, ./datasets, ./players, ./caches, ./photos and ./workers.

export { downloadBlob, downloadFile } from './download';
export { downloadTSV } from './download-tsv';
export { copyToClipboard } from './clipboard';
export { clearURLParams } from './url-params';
export { googleMapsKey, hasGoogleMaps, loadGoogleMaps, setGoogleMapsKey } from './google-maps';
export { parseThreadHtml } from './thread-html';
