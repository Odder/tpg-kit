/// <reference types="@webgpu/types" />
// The WebGPU declarations (GPUDevice, GPUBufferUsage, navigator.gpu …) that TypeScript's DOM lib
// doesn't have, referenced here so every program that compiles this package has them.

// @tpg-kit/geo-gpu: the optional WebGPU accelerator (an adapter). Importing it touches nothing:
// the device is asked for by initGpu().
export { getGpuDevice, getGpuLimits, initGpu, isGpuAvailable, isGpuReady } from './gpu-geo';
export { gpuFindTopMidpoints } from './gpu-midpoints';
export { gpuKernels } from './kernels';
