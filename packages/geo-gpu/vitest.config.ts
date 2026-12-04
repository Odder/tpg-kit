import { defineProject } from 'vitest/config';

// An adapter, tested in the node environment, which has no WebGPU: the tests run the code on a
// fake GPUDevice (src/fake-gpu.test-utils.ts) that records every call and runs the two shaders
// on the CPU in f32. A real GPU is the browser's job (README, "Known limits").
export default defineProject({
  test: {
    name: 'geo-gpu',
    environment: 'node',
    // The golden scenarios emulate the shaders on the CPU, a few seconds' work under ci:local's
    // parallel load; leave them room.
    testTimeout: 60_000,
  },
});
