// The component tests mean something only on Solid's browser build, in a document, on one copy of
// Solid. The checks are shared by the ui packages (tooling/vitest/browser-build.test-utils.ts) and run
// here, in this package's project.
import { browserBuildTests } from '../../../tooling/vitest/browser-build.test-utils';

browserBuildTests();
