// D62: for a single-round draw, ManualBeacon takes a bare value only when the paste names no
// round, so a pasted drand page from another round is refused with a message that says which round
// the draw needs. One test per kind of paste: the right round, the wrong round, no round tag (a bare
// value, or a JSON block with no numeric round). And a bare value in a draw of several rounds is
// refused. The pilots' equivalence cases never paste a wrong round for one round, so their goldens
// don't cover this. The drand values are the pilots': QuickNet's round 29168212 and its public
// signature, as in @tpg-kit/fairdraw's tests.
import { bytesToHex, hexToBytes, sha256 } from '@tpg-kit/fairdraw';
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { $, $$, click, typeInto } from '../equiv.test-utils';
import { ManualBeacon } from './ManualBeacon';

const CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const ROUND = 29168212;
const SIGNATURE = 'a0ed66451bb6fe6ab626cac2bbbe4bea66e70e8fc7f6bd1138aef8a1e0cab8a9d6f0c2b240e24f54be805c31fd719c13';
/** The round's randomness: SHA-256 of its signature (QuickNet is unchained). */
const RANDOMNESS = bytesToHex(sha256(hexToBytes(SIGNATURE)));
/** A made-up randomness (64 hex digits, no long digit runs). */
const HEX = 'ab'.repeat(32);

const page = (round: number) => JSON.stringify({ round, signature: SIGNATURE });

afterEach(() => {
  document.body.innerHTML = '';
});

/** A ManualBeacon (one round unless told), a paste typed into it, and what it showed and handed on. */
function pasteInto(text: string, rounds = [ROUND]) {
  const verified: string[][] = [];
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => <ManualBeacon rounds={rounds} chainHash={CHAIN_HASH} onVerify={(r) => verified.push(r)} />, root);
  typeInto($('textarea'), text);
  flush(); // the notes and the button follow the paste at the flush
  const button = $('button') as HTMLButtonElement; // its only button
  const shown = {
    notes: $$('p').map((p) => p.textContent),
    enabled: !button.disabled,
  };
  click(button);
  flush();
  dispose();
  return { ...shown, verified };
}

describe('ManualBeacon, one round: what a paste gives (D62)', () => {
  it("the right round: its page is read, and verify hands on that round's randomness", () => {
    const got = pasteInto(page(ROUND));
    expect(got.notes).toEqual(['✓ Got it — ready to verify.']);
    expect(got.enabled).toBe(true);
    expect(got.verified).toEqual([[RANDOMNESS]]);
  });

  it('the right round beside another: the right one is read, the other ignored', () => {
    const got = pasteInto(`${page(ROUND + 1)}\n${page(ROUND)}`);
    expect(got.notes).toEqual([`Ignoring round ${ROUND + 1} — not needed for this draw.`, '✓ Got it — ready to verify.']);
    expect(got.verified).toEqual([[RANDOMNESS]]);
  });

  it('the wrong round: refused, with a message that says which round the draw needs', () => {
    const got = pasteInto(page(ROUND + 1));
    expect(got.notes).toEqual([`This draw needs round ${ROUND}, not round ${ROUND + 1}. Open round ${ROUND} above and paste that one.`]);
    expect(got.enabled).toBe(false);
    expect(got.verified).toEqual([]);
  });

  it('two wrong rounds: refused, naming both', () => {
    const got = pasteInto(`${page(ROUND - 1)} ${page(ROUND + 2)}`);
    expect(got.notes).toEqual([`This draw needs round ${ROUND}, not rounds ${ROUND - 1}, ${ROUND + 2}. Open round ${ROUND} above and paste that one.`]);
    expect(got.enabled).toBe(false);
    expect(got.verified).toEqual([]);
  });

  it('no round tag: a bare signature, or the randomness itself, is read as this round', () => {
    const signature = pasteInto(SIGNATURE);
    expect(signature.notes).toEqual(['✓ Got it — ready to verify.']);
    expect(signature.verified).toEqual([[RANDOMNESS]]);
    const randomness = pasteInto(`  ${HEX.toUpperCase()}  `);
    expect(randomness.notes).toEqual(['✓ Got it — ready to verify.']);
    expect(randomness.verified).toEqual([[HEX]]);
  });

  it('a JSON block with no numeric round is no round tag either: its randomness, or its signature, is read as this round', () => {
    const randomness = pasteInto(JSON.stringify({ randomness: HEX }));
    expect(randomness.notes).toEqual(['✓ Got it — ready to verify.']);
    expect(randomness.verified).toEqual([[HEX]]);
    const signature = pasteInto(JSON.stringify({ round: String(ROUND), signature: SIGNATURE }));
    expect(signature.notes).toEqual(['✓ Got it — ready to verify.']);
    expect(signature.verified).toEqual([[RANDOMNESS]]);
  });
});

describe('ManualBeacon, several rounds', () => {
  it("a bare value names no round, so it is none of the draw's: refused", () => {
    const got = pasteInto(SIGNATURE, [ROUND, ROUND + 1]);
    expect(got.notes).toEqual([
      "Open each one and paste them all into the box below — order doesn't matter, we match them up.",
      'Found 0 of 2 rounds.',
      "Hmm, couldn't spot a round in that. Copy the whole thing from the links above and try again.",
    ]);
    expect(got.enabled).toBe(false);
    expect(got.verified).toEqual([]);
  });
});
