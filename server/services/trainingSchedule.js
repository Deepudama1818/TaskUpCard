function normalizeTrainingText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function getCourseKey(value) {
  const code = String(value || '').match(/[A-Z]{2,}[0-9]{3,}/i)?.[0];
  return code ? code.toUpperCase() : normalizeTrainingText(value);
}

function normalizeDate(value) {
  if (!value) return '';
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

export function normalizeSlotSection(value) {
  const slot = String(value ?? '').trim();
  return /^[A-Za-z]\d{2}$/.test(slot) ? slot.toUpperCase() : '';
}

export function resolveTimetableBatchCode({ batchCode, classId, entryBatchCode }) {
  const classValue = String(classId ?? '').trim();
  const prefix = String(batchCode ?? '').trim();
  if (/^\d{3}$/.test(classValue) && prefix.startsWith('BL')) {
    return `${prefix}${classValue}`;
  }
  return String(entryBatchCode || classValue || prefix).trim();
}

export function getTimetableSlotTimeKey({ trainerId, sessionDate, weekday, startTime, endTime }) {
  const dayKey = sessionDate
    ? `date:${normalizeDate(sessionDate)}`
    : `weekday:${String(weekday || '').trim().toLowerCase()}`;
  return [trainerId, dayKey, startTime, endTime].join('|');
}

export function getTrainingProgramKey(programName, institution, courseName) {
  return [
    normalizeTrainingText(programName),
    normalizeTrainingText(institution),
    getCourseKey(courseName),
  ].join('|');
}

export function getPlannerEntryKey(programKey, entry) {
  return [
    programKey,
    normalizeTrainingText(entry.batchCode),
    Number(entry.weekNumber),
    Number(entry.sessionNumber),
    normalizeTrainingText(entry.weekday),
    normalizeDate(entry.sessionDate || entry.startDate),
  ].join('|');
}

export function getPlannerMatches(session, plannerRows) {
  const sessionDate = normalizeDate(session.session_date);
  const weekday = String(session.weekday || '').toLowerCase();
  const sessionProgramKey =
    session.program_key || getTrainingProgramKey(session.program_name, session.institution, session.course_name);
  const programRows = plannerRows.filter((plan) => {
    const planProgramKey =
      plan.program_key || getTrainingProgramKey(plan.program_name, plan.institution, plan.track_name);
    return planProgramKey === sessionProgramKey;
  });
  const sessionBatches = [session.batch_code, session.class_id]
    .map(normalizeTrainingText)
    .filter(Boolean);
  const batchSpecificRows = programRows.filter((plan) => {
    const planBatch = normalizeTrainingText(plan.batch_code);
    return planBatch && sessionBatches.some((batch) =>
      batch === planBatch || batch.startsWith(planBatch) || planBatch.startsWith(batch)
    );
  });
  const applicableRows = batchSpecificRows.length > 0
    ? batchSpecificRows
    : programRows.filter((plan) => !normalizeTrainingText(plan.batch_code));

  const exactDateMatches = applicableRows.filter((plan) => {
    if (!plan.session_date || normalizeDate(plan.session_date) !== sessionDate) return false;
    return !plan.weekday || plan.weekday.toLowerCase() === weekday;
  });
  if (exactDateMatches.length > 0) return exactDateMatches;

  return applicableRows.filter((plan) =>
    !plan.session_date &&
    normalizeDate(plan.start_date) <= sessionDate &&
    sessionDate <= normalizeDate(plan.end_date) &&
    plan.weekday &&
    plan.weekday.toLowerCase() === weekday
  );
}
