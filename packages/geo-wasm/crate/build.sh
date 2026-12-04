#!/bin/bash
set -e

cd "$(dirname "$0")"

# D36: no machine paths in the binary. Rust's panic locations point into the cargo registry and
# into the toolchain's rust-src, so both are mapped to fixed prefixes: the same toolchain then
# builds the same bytes on any machine. --config appends these flags to .cargo/config.toml's.
RUSTC_BIN="${RUSTC:-rustc}"
CARGO_ROOT="$(cd "${CARGO_HOME:-$HOME/.cargo}" && pwd)"
RUST_SRC="$("$RUSTC_BIN" --print sysroot)/lib/rustlib/src/rust"
RUSTC_COMMIT="$("$RUSTC_BIN" -vV | sed -n 's/^commit-hash: //p')"
REMAP="target.wasm32-unknown-unknown.rustflags=[\"--remap-path-prefix=$CARGO_ROOT=/cargo\", \"--remap-path-prefix=$RUST_SRC=/rustc/$RUSTC_COMMIT\"]"

echo "[build] Building geo-wasm with thread support (rayon)..."
# --no-opt: the committed .wasm is wasm-bindgen's output, unoptimised. (It always was: without
# this flag, wasm-pack runs whatever wasm-opt it finds, and an old one fails on this module.)
wasm-pack build --target web --out-dir ../src/wasm/ --release --no-opt -- --config "$REMAP"

# wasm-pack also writes a .gitignore of "*", which would hide the committed output from git.
rm -f ../src/wasm/.gitignore

# wasm-pack writes package.json with "sideEffects": false (or omits the file
# entirely depending on version), which breaks the rayon workerHelpers
# `import('../../..')` directory import under Vite. The committed package.json
# is hand-patched with "sideEffects": ["./snippets/*"] — restore it.
git checkout -- ../src/wasm/package.json

echo "[build] Done! Output in src/wasm/"
