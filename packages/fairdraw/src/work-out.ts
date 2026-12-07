// What a page that shows a contract works out from it, in one call, before the page takes the contract.
//
// A verifier takes a contract from outside: text a person pastes, a draw a Worker stored. Its first look
// asks for two fields, and something with those two that still isn't a contract (no beacon, say) only
// fails when the page works the rest out. Where that happens while a page renders, nothing is there to
// catch it. So a verifier calls this first, in the same `try` as the parse or the read, and says what
// went wrong in its own words.

import { beaconReadyTime, contractHash, contractRounds, type FairDrawContract } from './contract';
import { describeContract } from './describe';
import { type ChainConfig, QUICKNET } from './drand';
import { canonicalize } from './jcs';

/**
 * Works out what both verifiers show of a contract: its commitment and its canonical form, the rounds
 * it mixes and when it draws, what it generates in words, and the chain it names. Returns nothing and
 * changes nothing. Throws what the first of them throws for a value that isn't a contract.
 */
export function workOutContract(contract: FairDrawContract, chain: ChainConfig = QUICKNET): void {
  contractHash(contract);
  contractRounds(contract, chain);
  beaconReadyTime(contract, chain);
  describeContract(contract);
  canonicalize(contract);
  // The chain's hash is shown shortened, and put in the relays' addresses.
  void contract.beacon.chainHash.slice(0, 12);
}
