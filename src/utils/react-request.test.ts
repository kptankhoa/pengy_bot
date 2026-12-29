import assert from 'node:assert';
import { test } from 'node:test';
import { getReactRequest } from './react-request.ts';

test('detects requests with or without accents', () => {
  for (const text of ['bot thả sticker đi', 'bot gui nhan dan coi', 'react this with a sticker']) {
    assert.strictEqual(getReactRequest(text), 'sticker', text);
  }
  for (const text of ['Bot thả emoji đi', 'bot tha cam xuc', 'bot react đi', 'bot, react!', 'thả tim']) {
    assert.strictEqual(getReactRequest(text), 'emoji', text);
  }
});

test('leaves other messages and commands alone', () => {
  for (const text of ['bot React js là gì', 'emoji là gì', 'cho tôi tìm quán ăn', '/c gửi sticker']) {
    assert.strictEqual(getReactRequest(text), undefined, text);
  }
});
