// The vector-tile Writer's protobuf encoding, written out by hand: varints, tags, length-delimited
// and packed fields, and a buffer that grows. @tpg-kit/geo's and @tpg-kit/explorer's golden tiles
// pin the tiles it writes against their recordings; these pin the writer on its own.
import { describe, expect, it } from 'vitest';
import { Writer } from './mvt-writer';

const bytesOf = (fill: (w: Writer) => void) => {
  const w = new Writer();
  fill(w);
  return Array.from(w.finish());
};

describe('Writer', () => {
  it('starts empty, with a 1 KB buffer', () => {
    const w = new Writer();
    expect(w.pos).toBe(0);
    expect(w.buf.length).toBe(1024);
    expect(w.finish().length).toBe(0);
  });

  it('writes varints seven bits at a time, low bits first', () => {
    expect(bytesOf((w) => w.varint(0))).toEqual([0]);
    expect(bytesOf((w) => w.varint(1))).toEqual([1]);
    expect(bytesOf((w) => w.varint(127))).toEqual([0x7f]);
    expect(bytesOf((w) => w.varint(128))).toEqual([0x80, 0x01]);
    expect(bytesOf((w) => w.varint(300))).toEqual([0xac, 0x02]);
    expect(bytesOf((w) => w.varint(16383))).toEqual([0xff, 0x7f]);
    expect(bytesOf((w) => w.varint(16384))).toEqual([0x80, 0x80, 0x01]);
    expect(bytesOf((w) => w.varint(2 ** 31))).toEqual([0x80, 0x80, 0x80, 0x80, 0x08]);
    expect(bytesOf((w) => w.varint(2 ** 32 + 5))).toEqual([0x85, 0x80, 0x80, 0x80, 0x10]);
    expect(bytesOf((w) => w.varint(2 ** 53 - 1))).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x0f]);
  });

  it('writes a tag as the field number and the wire type', () => {
    expect(bytesOf((w) => w.tag(1, 0))).toEqual([0x08]);
    expect(bytesOf((w) => w.tag(3, 2))).toEqual([0x1a]);
    expect(bytesOf((w) => w.tag(15, 0))).toEqual([0x78]);
    expect(bytesOf((w) => w.tag(16, 2))).toEqual([0x82, 0x01]);
  });

  it('writes length-delimited bytes and packed varints', () => {
    expect(bytesOf((w) => w.bytes(1, Uint8Array.of(7, 8, 9)))).toEqual([0x0a, 3, 7, 8, 9]);
    expect(bytesOf((w) => w.bytes(4, new Uint8Array(0)))).toEqual([0x22, 0]);
    expect(bytesOf((w) => w.packed(2, [0, 1, 300]))).toEqual([0x12, 4, 0, 1, 0xac, 0x02]);
    expect(bytesOf((w) => w.packed(4, []))).toEqual([0x22, 0]);
  });

  it('grows past its first buffer as often as it needs, keeping what it wrote', () => {
    const w = new Writer();
    for (let i = 0; i < 1015; i++) w.varint(i & 0x7f);
    expect(w.buf.length).toBe(1024);
    w.varint(2 ** 40); // 6 bytes would fit, but it makes room for 10
    expect(w.buf.length).toBe(2048);
    const big = Uint8Array.from({ length: 9000 }, (_, i) => (i * 31) & 0xff);
    w.bytes(5, big);
    expect(w.buf.length).toBe(16384);
    const out = w.finish();
    expect(out.length).toBe(1015 + 6 + 1 + 2 + 9000);
    expect(Array.from(out.subarray(0, 4))).toEqual([0, 1, 2, 3]);
    expect(Array.from(out.subarray(1015, 1024))).toEqual([0x80, 0x80, 0x80, 0x80, 0x80, 0x20, 0x2a, 0xa8, 0x46]);
    expect(out.subarray(1024)).toEqual(big);
  });

  it('grows to exactly what it needs when that is a power of two', () => {
    const w = new Writer();
    w.bytes(1, new Uint8Array(2045)); // a tag, a 2-byte length and 2,045 bytes: 2,048
    expect(w.pos).toBe(2048);
    expect(w.buf.length).toBe(2048);
  });

  it('finishes with a view of its own buffer, not a copy', () => {
    const w = new Writer();
    w.varint(5);
    const out = w.finish();
    expect(out.buffer).toBe(w.buf.buffer);
    expect(out.byteOffset).toBe(0);
    expect(out.length).toBe(1);
  });
});
