// Test-only. The generated loader statically imports wasm-bindgen-rayon's workerHelpers.js,
// whose top level listens for a message on `self`. Node has no `self`, so an EventTarget stands
// in; it never fires, because no thread pool starts in these tests.
globalThis.self ??= new EventTarget() as unknown as Window & typeof globalThis;
