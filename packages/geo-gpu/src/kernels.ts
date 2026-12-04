// The kernel @tpg-kit/geo's capability slot takes (D31). Install it once with
// setGeoBackend({ gpu: gpuKernels, … }): geo asks for it only while isReady() says so, so it can go
// in before initGpu() has resolved, and findTopMidpointsAsync takes it up once the device is ready.
import type { GpuKernels } from '@tpg-kit/geo';
import { isGpuReady } from './gpu-geo';
import { gpuFindTopMidpoints } from './gpu-midpoints';

/** The WebGPU kernel, for setGeoBackend({ gpu }). */
export const gpuKernels: GpuKernels = {
  isReady: isGpuReady,
  findTopMidpoints: gpuFindTopMidpoints,
};
