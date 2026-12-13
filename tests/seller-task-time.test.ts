import test from 'node:test';
import assert from 'node:assert/strict';
import {sellerTaskTimestamp} from '../lib/seller/task-presentation';
void test('task targets display the Nepal date and time, including across midnight', () => {
  assert.equal(sellerTaskTimestamp(Date.UTC(2026, 10, 3, 8, 15)), '3 Nov 2026 at 2:00 pm Nepal time');
  assert.equal(sellerTaskTimestamp(Date.UTC(2026, 11, 31, 18, 16)), '1 Jan 2027 at 12:01 am Nepal time');
});
