# @tpg-kit/pinpoint

Where a photo was taken, worked out from the landmarks in it: the core of Pinpoint. A core
package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The solver** (`src/solver.ts`): exact analytic geometry, not a grid search. The angle between
  two landmarks puts the camera on a circular arc; three or more arcs meet at the camera, and a
  least-squares fit over the bearings refines it. `solvePinpoint` returns the camera, its heading,
  an uncertainty, the construction arcs, the sight lines and the field-of-view wedge (or, with two
  landmarks, the arc the camera is on). `calibrateFov`, `explainPinpoint`, `predictLandmarkCone`
  and the compass helpers sit on the same model.
- **Field of view** (`src/fov.ts`, `src/sensor-db.ts`): the horizontal FOV from EXIF, through the
  35mm-equivalent focal length, the focal-plane tags, or a camera model → sensor size table, with
  editor crops and digital zoom taken into account.
- **Reading photos** (`src/exif.ts`, `src/bmff.ts`, `src/photo-format.ts`,
  `src/photo-metadata.ts`, `src/raw-preview.ts`): the format from a file's first bytes, the EXIF
  the solver needs (through exifr, with the EXIF pulled out of HEIC/AVIF/JPEG XL/WebP containers
  and Canon CR3 boxes first, because exifr mishandles them), every metadata block for display,
  and a camera RAW's embedded JPEG preview. These take a `Blob` or an `ArrayBuffer`.
- **Rectification** (`src/rectify.ts`): the homography that levels a tilted photo, and the tilt
  that makes two drawn verticals vertical.

Decoding photos for display (the HEIC/TIFF worker, canvas rotation), the annotated-photo export
and the saved lens and camera profiles (`localStorage`) are browser-bound, so they aren't here.
They live in `@tpg-kit/browser/photos` and `@tpg-kit/browser/workers`.

Entry point: `.` (`src/index.ts`).

```ts
import { estimateHfov, readPhotoExif, solvePinpoint } from '@tpg-kit/pinpoint';

const exif = await readPhotoExif(photo); // a Blob (a File in the browser); null when it has none
const fov = exif ? estimateHfov(exif, 4032, 3024) : null; // the size as displayed (upright)

const solution = solvePinpoint({
  hfovDeg: fov?.hfovDeg ?? 65,
  imageWidthPx: 4032,
  imageHeightPx: 3024,
  observations: [
    { id: 'a', px: 512, coord: { lat: 10.1, lng: 20.2 } },
    { id: 'b', px: 2016, coord: { lat: 10.15, lng: 20.3 } },
    { id: 'c', px: 3600, coord: { lat: 10.05, lng: 20.4 } },
  ],
});
if (solution.status === 'solved') console.log(solution.camera, solution.headingDeg);
```

## exifr's types

exifr's own `index.d.ts` references Node's types, which a core program may not see
(`pnpm check:core-types`). `tsconfig.json` and `tsconfig.test.json` map `exifr` to
`src/types/exifr.d.ts` through `paths`: it declares only what this package uses (`parse`,
`tagKeys`, `tagValues`), and the import still loads the real exifr. A package that compiles this
one's source (as `@tpg-kit/sky` does) maps `exifr` to the same file.
