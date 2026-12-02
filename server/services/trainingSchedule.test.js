import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPlannerMatches,
  getTrainingProgramKey,
  getTimetableSlotTimeKey,
  normalizeSlotSection,
  resolveTimetableBatchCode,
} from './trainingSchedule.js';

const session = {
  program_name: 'VIT Bhopal – Winter 2026-27',
  institution: 'VIT Bhopal',
  course_name: 'CSD3009 – Data Structures and Analysis of Algorithms',
  session_date: '2026-11-23',
  weekday: 'Monday',
  batch_code: 'BL2026270500878',
  class_id: '878',
};

const matchingPlan = {
  program_name: 'VIT Bhopal | Winter 2026-27',
  institution: 'VIT Bhopal',
  track_name: 'Data Structures & Analysis of Algorithms (CSD3009)',
  start_date: '2026-11-22',
  end_date: '2026-11-26',
  weekday: 'Monday',
  batch_code: '',
};

test('matches planner rows by program, course code, date range, and weekday', () => {
  assert.equal(getPlannerMatches(session, [matchingPlan]).length, 1);
});

test('does not attach a plan from another program or course', () => {
  const otherProgram = { ...matchingPlan, program_name: 'Different program' };
  const otherCourse = { ...matchingPlan, track_name: 'Different course' };
  assert.deepEqual(getPlannerMatches(session, [otherProgram, otherCourse]), []);
});

test('does not guess between multiple planner rows for the same occurrence', () => {
  assert.equal(getPlannerMatches(session, [matchingPlan, { ...matchingPlan, session_number: 2 }]).length, 2);
});

test('honors an explicit planner batch code', () => {
  const wrongBatch = { ...matchingPlan, batch_code: 'BL2026270500999' };
  assert.deepEqual(getPlannerMatches(session, [wrongBatch]), []);
});

test('normalizes program punctuation while retaining course identity', () => {
  assert.equal(
    getTrainingProgramKey('VIT Bhopal – Winter 2026-27', 'VIT Bhopal', 'CSD3009 – Data Structures'),
    getTrainingProgramKey('VIT Bhopal | Winter 2026-27', 'VIT Bhopal', 'Data Structures (CSD3009)')
  );
});

test('preserves the stored uppercase course code in program keys', () => {
  assert.equal(
    getTrainingProgramKey('VIT Bhopal – Winter 2026-27', 'VIT Bhopal', 'CSD3009 – Data Structures'),
    'vit bhopal winter 2026 27|vit bhopal|CSD3009'
  );
});

test('prefers a matching class-specific planner row over a generic row', () => {
  const classPlan = {
    ...matchingPlan,
    batch_code: 'BL2026270500878',
    session_date: '2026-11-23',
  };
  assert.deepEqual(getPlannerMatches(session, [matchingPlan, classPlan]), [classPlan]);
});

test('matches PostgreSQL date values without shifting them across time zones', () => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = 'Asia/Kolkata';
  try {
    const databaseDate = new Date(2026, 10, 16);
    const classPlan = {
      ...matchingPlan,
      batch_code: 'BL2026270500878',
      session_date: databaseDate,
    };
    assert.deepEqual(
      getPlannerMatches({ ...session, session_date: '2026-11-16' }, [classPlan]),
      [classPlan]
    );
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test('accepts slot labels with one letter and two digits only', () => {
  assert.equal(normalizeSlotSection('a12'), 'A12');
  assert.equal(normalizeSlotSection('A1'), '');
  assert.equal(normalizeSlotSection('AA12'), '');
  assert.equal(normalizeSlotSection('A123'), '');
});

test('preserves full timetable class IDs as distinct batch codes', () => {
  assert.equal(
    resolveTimetableBatchCode({
      batchCode: 'BL2026270500',
      classId: 'BL2026270500878',
    }),
    'BL2026270500878'
  );
  assert.equal(
    resolveTimetableBatchCode({
      batchCode: 'BL2026270500',
      classId: '878',
    }),
    'BL2026270500878'
  );
  assert.equal(
    resolveTimetableBatchCode({
      batchCode: 'Program',
      classId: '',
      entryBatchCode: 'Batch-A',
    }),
    'Batch-A'
  );
});

test('identifies same-user same-hour timetable slots regardless of section or class id', () => {
  const firstSlot = {
    trainerId: 'trainer-1',
    sessionDate: '2026-11-30',
    startTime: '08:30',
    endTime: '10:00',
    slotSection: 'A11',
    classId: '875',
  };
  const duplicateHour = { ...firstSlot, slotSection: 'B12', classId: '876' };
  assert.equal(getTimetableSlotTimeKey(firstSlot), getTimetableSlotTimeKey(duplicateHour));
});
