import test from 'node:test';
import assert from 'node:assert/strict';
import { nightStack } from '../docs/js/kern/nachtfoto.mjs';

test('A faint real point survives averaging and stays centered and red', () => {
  const stack = nightStack(9, 9);
  const pixels = new Uint8ClampedArray(9 * 9 * 4);
  const center = 40 * 4;
  for (const level of [12, 14, 16, 14]) {
    pixels.fill(4);
    pixels.fill(level, center, center + 3);
    stack.add(pixels);
  }
  stack.compose(pixels);
  assert.equal(stack.count, 4);
  assert.ok(pixels[center] > 110 && pixels[0] < 12);
  assert.ok(pixels[center] > pixels[center - 4]);
  assert.equal(pixels[center - 4], pixels[center + 4]);
  for (let i = 0; i < pixels.length; i += 4) {
    assert.equal(pixels[i + 1] + pixels[i + 2], 0);
    assert.equal(pixels[i + 3], 255);
  }
});

test('A light on one edge never spills across to the next row', () => {
  const stack = nightStack(5, 5);
  const pixels = new Uint8ClampedArray(100);
  pixels[9 * 4] = 255;
  stack.add(pixels);
  stack.compose(pixels);
  assert.ok(pixels[9 * 4] > 190);
  assert.equal(pixels[10 * 4], pixels[0]);
});
