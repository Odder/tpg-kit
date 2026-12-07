# @tpg-kit/fairdraw

Provably fair round generation. A host commits to a **draw contract** before the round: the full
generation settings, the draw time, the drand beacon, a note and the Natural Earth dataset's
version, canonicalised (RFC 8785) and hashed. At the draw time, the public randomness of the
drand round(s) after that moment seeds the target generator from `@tpg-kit/targets` through a
deterministic stream, so anyone can re-run the draw and check it. A core package: it runs
anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The contract** (`src/contract.ts`). `buildContract({ drawTimeUtc, seed, generation })`,
  `contractHash` (the commitment), the rounds it mixes (`contractRounds`, `contractAnchorRound`,
  sized by `requiredRounds` from the draw's entropy), `fetchContractBeacon`,
  `deriveContractSeed` and `runContract`: the one function the host and every verifier share.
  `KNOWN_ALGO_VERSIONS` are the generator algorithms a contract may pin (`tpg-gen.v1` to `v5`);
  `buildContract` writes v5 (`ALGO_VERSION`).
- **The pipeline** (`src/jcs.ts`, `src/hash.ts`, `src/mixer.ts`, `src/expand.ts`, `src/rng.ts`).
  Canonical JSON, the synchronous SHA-256 (`@noble/hashes`), DeriveSeed
  (`SHA-256(domainSep ‖ 0 ‖ specHash ‖ 0 ‖ seed ‖ 0 ‖ randomness)`), the Expand.v1 byte stream
  (`SHA-256(seed ‖ uint32_be(i))`) and `createSeededRng`, the generator's `() => number`.
- **drand** (`src/drand.ts`, `src/beacon.ts`). The quicknet chain, the round rule
  (`timeToRound`, `roundToTime`, `verifyRoundForTime`), fetching a round with agreement between
  relays (`fetchRound`, `fetchRoundWithWait`), and reading a round pasted by hand
  (`extractRandomness`, `roundUrl`).
- **In words** (`src/describe.ts`). `describeContract`: what a draw generates, as both
  verifiers show it.
- **Before a verifier takes a contract** (`src/work-out.ts`). `workOutContract(contract)` works out
  what both verifiers show of one (its commitment and canonical form, its rounds and draw time, its
  description, its chain) and throws for a value that isn't a contract. A verifier calls it on a
  pasted or stored contract in the same `try` as the parse or the read, so it can say what's wrong
  in its own words: found later, while a page renders, the same error has nobody to catch it.

Entry point: `.` (`src/index.ts`).

```ts
import { buildContract, contractHash, fetchContractBeacon, runContract } from '@tpg-kit/fairdraw';

const contract = buildContract({ drawTimeUtc: '2030-03-14T19:00:00Z', seed: 'round 3', generation });
const commitment = contractHash(contract).hex; // publish this before the draw
// At the draw time, the host and every verifier:
const { randomness } = await fetchContractBeacon(contract, { fetch });
const targets = await runContract(contract, randomness);
```

## What the app passes in

The package fetches nothing on its own:

- **`fetch`**, an option of `fetchRound`, `fetchRoundWithWait` and `fetchContractBeacon`
  (`RelayFetch`: one URL, no options; the platform's `fetch` is one). It's called as a plain
  function, never as a method of the options, so a browser's `fetch` works as it is.
- **The Natural Earth boundaries**, for draws over land, water or countries: targets'
  `setBoundariesLoader` (decision D31), installed in every thread that runs `runContract`. Fair
  Draw always draws on Natural Earth, the version `contract.dataset.countriesVersion` pins
  (`COUNTRIES_VERSION`, served from `@tpg-kit/geodata`).

`DEFAULT_RELAYS`, `QUICKNET` and `roundUrl`'s default relay are hard-coded on purpose, an
explicit exception to "no hard-coded URLs": they're drand's public protocol values, and
`buildContract` writes the relays into every contract, so they're part of what a commitment
hashes.

## A published draw verifies forever

For every published contract, this code gives what the code that drew it gave, byte for byte: the same canonical
JSON, the same hashes, the same seed stream and the same targets. A change to the generator's draw
order or to the stream needs a new algorithm id (`GEN_ALGO_*` in `@tpg-kit/targets`), and old
contracts keep running the one they pinned. The tests hold it (below).

The newest id is **v5**: its Natural Earth draws keep the file's own country order instead of
sorting by name, and it changes nothing else. New contracts get v5. A verifier that knows only
v1–v4 (an older `/verify`, or a `verify.html` downloaded from it) refuses a v5 contract ("pins
generation algorithm … which this verifier doesn't know"), rather than drawing it with the sorted
order.

## Known limits

- **v1–v4 draws follow the default collation.** A contract that pins `tpg-gen.v1` to `v4`
  draws from the Natural Earth countries sorted by name with `localeCompare` under the machine's
  default locale, and that order feeds the region pick: land draws, and countries draws whose
  selection holds two names the collation orders differently (water, outside, world and custom
  draws don't depend on it). So such a draw verifies only on a machine whose default collation
  orders the Natural Earth names like the drawing machine's did. For every existing contract that
  means en-equivalent: they were all drawn on an en-DK machine, which orders them like en-US.
  Measured on ICU 77.1 (CLDR 47), 117 of 145 locales order the names like en-US (among them da,
  de, en-DK, es, fi, fr, is, nb, pl, sv and tr). These order them differently (positions out of
  258 that differ from en-US): **cs, sk, dsb, hsb 57; fy, lt 163; lv 150; et 48; cy 43; sq 39;
  az 115; uz 211; om 211; haw 248; ig 44; ee 41; ha 25; th 10; fil, to 5; br 14**, plus
  collations a default rarely carries: es-u-co-trad 14, sv-u-co-trad and fi-u-co-trad 4,
  ln-u-co-phonetic 40, and en-US-u-va-posix (the POSIX locale: code-unit order) 228. The sort also
  reads geo's country name table, so renaming a country there would move v1–v4 draws;
  `locale.test.ts` pins both orders of the real file as a tripwire. It stays this way, so every
  existing contract draws exactly as it did. **v5 removes the limit**: it keeps the file's own
  order (pinned by `dataset.countriesVersion`), with no sort, no collation and no name table, so
  a v5 contract draws the same on every machine. Verifier files that predate v5 keep the
  default-locale behaviour for v1–v4 (and refuse v5).
- The verifier trusts agreement between relays; it doesn't check the BLS signature against
  `QUICKNET.publicKey`.

## Not here

- Storing and fetching contracts on the Worker: `@tpg-kit/client`.
- The verify page (`tools/verify`) and the offline single-file verifier (`apps/verify`).
  Before any countries rebuild, the verifier must ask for the contract's dataset version
  ([D34](../../docs/decisions.md)).
