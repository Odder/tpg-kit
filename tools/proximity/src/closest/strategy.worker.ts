// The classic Closest's strategy Worker (D37, D60): @tpg-kit/strategy's handler as its listener, with
// @tpg-kit/geo-wasm installed in this thread: the kernel, compute_strategy, is its Rust.
// strategy-client.ts spawns it as an ES-module Worker. The thread pool starts on the first message,
// with navigator.hardwareConcurrency ?? 4 threads; where it can't (no cross-origin isolation), geo-wasm
// warns and the kernel runs on one thread (D35). Every message waits for that one load.
import { init, wasmComputeStrategy, wasmThreadCount } from '@tpg-kit/geo-wasm';
import { createStrategyHandler, type WorkerInput } from '@tpg-kit/strategy';

const handle = createStrategyHandler(
  {
    init: () => init(undefined, { threads: self.navigator?.hardwareConcurrency ?? 4 }),
    computeStrategy: wasmComputeStrategy,
    threadCount: wasmThreadCount,
  },
  (msg) => self.postMessage(msg),
);
self.onmessage = (event: MessageEvent<WorkerInput>) => {
  void handle(event.data);
};
