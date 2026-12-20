import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { addDays, formatDueDate, toDateString } from '../../frontend/js/dates.js';

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

// West of UTC, UTC, a +05:45 offset and the furthest zone east.
for (const zone of ['America/Los_Angeles', 'UTC', 'Asia/Kathmandu', 'Pacific/Kiritimati']) {
  test(`today changes exactly at local midnight in ${zone}`, () => {
    process.env.TZ = zone;
    assert.equal(toDateString(new Date(2026, 0, 31, 23, 59, 59)), '2026-01-31');
    assert.equal(toDateString(new Date(2026, 1, 1, 0, 0, 0)), '2026-02-01');
  });

  test(`a due date is displayed as the same calendar day in ${zone}`, () => {
    process.env.TZ = zone;
    assert.match(formatDueDate('2026-03-08', '2026-01-01'), /\b8\b/);
    assert.equal(formatDueDate('2026-03-08', '2026-03-08'), 'Today');
    assert.equal(formatDueDate('2026-03-08', '2026-03-07'), 'Tomorrow');
    assert.equal(formatDueDate('2026-03-08', '2026-03-09'), 'Yesterday');
  });

  test(`addDays crosses months, leap days and clock changes in ${zone}`, () => {
    process.env.TZ = zone;
    assert.equal(addDays('2025-12-31', 1), '2026-01-01');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addDays('2026-03-07', 2), '2026-03-09');
  });
}
