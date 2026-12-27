import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, csvRows } from '../../src/shared/csv.js';

test('CSV text cells neutralize formula prefixes after optional leading whitespace', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('  -42'), "'  -42");
  assert.equal(csvCell('\t@SUM(A1)'), "'\t@SUM(A1)");
  assert.equal(csvCell('+cmd'), "'+cmd");
});

test('CSV quoting follows RFC4180 and rows use CRLF', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line one\nline two'), '"line one\nline two"');
  assert.equal(csvRows([['a', 'b'], ['x,y', 'z']]), 'a,b\r\n"x,y",z');
});

test('numeric columns allow negative finite coordinates but reject nonfinite values', () => {
  assert.equal(csvRows([['x', 'y'], [-74.123, 40.7]], [0, 1]), 'x,y\r\n-74.123,40.7');
  assert.throws(() => csvRows([['value'], [Infinity]], [0]), /finite/i);
  assert.throws(() => csvRows([['value'], ['-4']], [0]), /number/i);
});

test('headers remain text even when a numeric column name starts with a formula character', () => {
  assert.equal(csvRows([['-coordinate'], [-1]], [0]), "'-coordinate\r\n-1");
});
