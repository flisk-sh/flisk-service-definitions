import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canExplode } from '../scripts/lib/pattern-safety.mjs';

test('patterns that can be split in many ways are found', () => {
  for (const pattern of [
    '^(a+)+$', '(x|y*)*z', '^(a+a)+$', '^([a-z]+a)+$', '^(\\w+\\s?)*$', '^((a|b)+)*$', '^(.|a.*b)+$', '^(?:[a-z]+-?)+$',
    '^([^,]+,?)*$', '^(x(a*)*y)$', '^(a{1,})+$', '^([a-z]|-[a-z-]+-)+$',
  ]) assert.equal(canExplode(pattern), true, pattern);
});

test('repeats kept apart by a character of their own are fine', () => {
  for (const pattern of [
    '^[a-z.]+(/[a-z.]+)*$', '^[a-z]+@[0-9]+(\\.[0-9]+){0,2}$', '^([0-9]+(\\.[0-9]+)?(us|ms|s|m|h))+$',
    '^([a-z/]|\\$\\{[A-Z_]+(:?-[a-z/]+)?\\})+$', '^(/(?!\\.{1,2}(/|$))[a-z.]+)*$', '^(foo|bar)+$', '^[^\\u0000-\\u001f]+$',
  ]) assert.equal(canExplode(pattern), false, pattern);
});
