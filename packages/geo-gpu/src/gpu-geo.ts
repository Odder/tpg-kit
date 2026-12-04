import { startTimer } from '@tpg-kit/base';

let gpuDevice: GPUDevice | null = null;
let initPromise: Promise<boolean> | null = null;

/**
 * Check if WebGPU is available in this browser (no initialization, safe for UI gating)
 */
export function isGpuAvailable(): boolean {
  return !!navigator.gpu;
}

/**
 * Check if the GPU device is initialized and ready
 */
export function isGpuReady(): boolean {
  return gpuDevice !== null;
}

/**
 * Get the initialized GPU device
 */
export function getGpuDevice(): GPUDevice | null {
  return gpuDevice;
}

/**
 * Get GPU buffer size limits
 */
export function getGpuLimits(): { maxBufferSize: number; maxStorageBufferBindingSize: number } | null {
  if (!gpuDevice) return null;
  return {
    maxBufferSize: gpuDevice.limits.maxBufferSize,
    maxStorageBufferBindingSize: gpuDevice.limits.maxStorageBufferBindingSize,
  };
}

/**
 * Initialize the WebGPU device (lazy singleton)
 */
export async function initGpu(): Promise<boolean> {
  if (gpuDevice) return true;

  if (!initPromise) {
    initPromise = (async () => {
      const timer = startTimer('GPU', 'initGpu');
      try {
        if (!navigator.gpu) {
          timer.stop({ status: 'not_available' });
          console.warn('[GPU] WebGPU not available in this browser');
          return false;
        }

        const adapter = await navigator.gpu.requestAdapter({
          powerPreference: 'high-performance',
        });

        if (!adapter) {
          timer.stop({ status: 'no_adapter' });
          console.warn('[GPU] No WebGPU adapter found');
          return false;
        }

        const adapterInfo = adapter.info;
        console.log(`[GPU] Adapter: ${adapterInfo.vendor} ${adapterInfo.architecture} (${adapterInfo.description})`);

        const device = await adapter.requestDevice({
          requiredLimits: {
            maxBufferSize: adapter.limits.maxBufferSize,
            maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
          },
        });

        device.lost.then((info) => {
          console.error(`[GPU] Device lost: ${info.reason} - ${info.message}`);
          gpuDevice = null;
          initPromise = null;
        });

        gpuDevice = device;
        timer.stop({
          status: 'success',
          maxBufferSize: device.limits.maxBufferSize,
          maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize,
        });
        console.log(
          `[GPU] Device ready (maxBuffer: ${(device.limits.maxBufferSize / 1024 / 1024).toFixed(0)}MB, maxStorageBinding: ${(device.limits.maxStorageBufferBindingSize / 1024 / 1024).toFixed(0)}MB)`,
        );
        return true;
      } catch (error) {
        timer.stop({ status: 'failed' });
        console.error('[GPU] Failed to initialize:', error);
        return false;
      }
    })();
  }

  return initPromise;
}
