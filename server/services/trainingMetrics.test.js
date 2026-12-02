import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAttendancePercentage } from './trainingMetrics.js';

test('calculates attendance percentage from present count and class strength', () => {
  assert.equal(calculateAttendancePercentage(63, 80), 78.75);
});

test('preserves zero attendance and full attendance', () => {
  assert.equal(calculateAttendancePercentage(0, 80), 0);
  assert.equal(calculateAttendancePercentage(80, 80), 100);
});

test('returns no percentage for incomplete or invalid counts', () => {
  assert.equal(calculateAttendancePercentage(null, 80), null);
  assert.equal(calculateAttendancePercentage(12, 0), null);
  assert.equal(calculateAttendancePercentage(81, 80), null);
});
