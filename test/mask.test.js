import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskSecret } from '../src/mask.js';

test('长 key:ccs 风格星号掩码,保留前4后3', () => {
  assert.equal(maskSecret('sk-1234567890abcdef'), 'sk-1****def');
});
test('短值全遮蔽', () => {
  assert.equal(maskSecret('abc'), '***');
});
test('空值提示', () => {
  assert.equal(maskSecret(''), '(空)');
  assert.equal(maskSecret(undefined), '(空)');
});
test('$ENV 与 !command 引用原样显示(不是明文秘密)', () => {
  assert.equal(maskSecret('$MY_KEY'), '$MY_KEY');
  assert.equal(maskSecret('!op read x'), '!op read x');
});
