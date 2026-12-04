// @tpg-kit/browser/photos: Pinpoint's photo opening, decoding client, orientation, annotated
// export and saved lens and camera profiles.
//
// The HEIC/TIFF decode Worker is the app's (D37): its entry routes messages to ./workers'
// createDecodeHandler, and createDecodeClient makes one per photo.

export { openPhoto, PhotoLoadError, type OpenedPhoto } from './open-photo';
export {
  createDecodeClient,
  type DecodeClient,
  type DecodeRequest,
  type DecodeResponse,
  type DecodeWorkerLike,
} from './decode-client';
export { applyOrientation } from './orientation';
export {
  downloadBlob,
  renderAnnotatedPhoto,
  type AnnotateMapView,
  type AnnotateOptions,
  type AnnotatePin,
} from './annotate';
export { clearLensProfile, lensProfileKey, loadLensProfile, saveLensProfile, type LensProfile } from './lens-profile';
export {
  deleteCameraProfile,
  describeProfile,
  loadCameraProfiles,
  profileHfov,
  saveCameraProfile,
  type CameraProfile,
} from './camera-profiles';
