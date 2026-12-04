import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTrainerReportPayload,
  mergeSavedTrainerReport,
  nextWeekPlanForSession,
} from './training.js';

test('weekly trainer report identifies classes by class ID and gets next-week plan from Session 3 only', () => {
  const report = computeTrainerReportPayload({
    trainer: { name: 'Trainer' },
    plannerRows: [],
    startDate: '2026-12-01',
    endDate: '2026-12-07',
    weekLabel: 'Week 3',
    sessions: [
      {
        id: 'session-one',
        class_id: '880',
        batch_code: 'batch-123',
        slot_section: 'C1',
        session_number: 1,
        session_date: '2026-12-01',
        start_time: '08:30',
        duration_minutes: 90,
        next_week_plan: 'Must not appear',
      },
      {
        id: 'session-three',
        class_id: '880',
        batch_code: 'batch-123',
        slot_section: 'C3',
        session_number: 3,
        session_date: '2026-12-03',
        start_time: '08:30',
        duration_minutes: 90,
        next_week_plan: 'Stacks and queues',
      },
    ],
  });

  assert.deepEqual(report.hoursRows.map(({ classId, slotSection }) => [classId, slotSection]), [
    ['880', 'C1'],
    ['880', 'C3'],
  ]);
  assert.equal(report.hoursRows.every((row) => !('batchCode' in row)), true);
  assert.deepEqual(report.classRows.map(({ classId, slots }) => [classId, slots]), [['880', 'C1 + C3']]);
  assert.deepEqual(
    report.nextWeekRows.map(({ classId, slotSection, topicsToCover }) => [classId, slotSection, topicsToCover]),
    [['880', 'C3', 'Stacks and queues']]
  );
});

test('slot report updates next-week plan only for Session 3', () => {
  assert.equal(nextWeekPlanForSession({ session_number: 3, next_week_plan: 'Old plan' }, 'New plan'), 'New plan');
  assert.equal(nextWeekPlanForSession({ session_number: 1, next_week_plan: 'Existing value' }, 'Wrong slot'), 'Existing value');
});

test('saved trainer reports refresh class IDs and slot labels without losing editable session details', () => {
  const generated = computeTrainerReportPayload({
    trainer: { name: 'Trainer' },
    plannerRows: [],
    startDate: '2026-12-01',
    endDate: '2026-12-07',
    weekLabel: 'Week 3',
    sessions: [{
      id: 'session-one',
      class_id: '880',
      batch_code: 'batch-123',
      slot_section: 'C1',
      session_number: 1,
      session_date: '2026-12-01',
      start_time: '08:30',
      duration_minutes: 90,
      topics_covered: 'New live topic',
    }],
  });
  const report = mergeSavedTrainerReport(generated, {
    hoursRows: [{
      id: 'session-one',
      classDisplay: 'batch-123 (C1)',
      topicCovered: 'Trainer-edited topic',
      reasonIfDifferent: 'Trainer note',
    }],
    classRows: [{ classCode: 'batch-123', remarks: 'Keep this remark' }],
    nextWeekRows: [{ classCode: 'batch-123', topicsToCover: 'Wrong-slot plan' }],
  }, [{
    id: 'session-one',
    class_id: '880',
    batch_code: 'batch-123',
    slot_section: 'C1',
  }]);

  assert.equal(report.hoursRows[0].classId, '880');
  assert.equal(report.hoursRows[0].slotSection, 'C1');
  assert.equal(report.hoursRows[0].topicCovered, 'Trainer-edited topic');
  assert.equal(report.hoursRows[0].reasonIfDifferent, 'Trainer note');
  assert.equal(report.classRows[0].classId, '880');
  assert.equal(report.classRows[0].remarks, 'Keep this remark');
  assert.equal(report.nextWeekRows[0].topicsToCover, 'Not entered.');
  assert.equal('classDisplay' in report.hoursRows[0], false);
  assert.equal('classCode' in report.classRows[0], false);
});
