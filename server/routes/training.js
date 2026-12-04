import express from 'express';
import { query, withTransaction } from '../db/pool.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { isPrivilegedRole } from '../services/permissions.js';
import { createNotification, logActivity } from '../services/notifications.js';
import { emitWorkspace } from '../services/realtime.js';
import {
  getPlannerEntryKey,
  getPlannerMatches as matchPlannerForSession,
  getTimetableSlotTimeKey,
  getTrainingProgramKey as getProgramKey,
  resolveTimetableBatchCode,
  normalizeSlotSection,
} from '../services/trainingSchedule.js';
import { calculateAttendancePercentage } from '../services/trainingMetrics.js';

const router = express.Router();
router.use(authenticate);

const WEEKDAY_MAP = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function normalizeDateStr(v) {
  if (!v) return '';
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
}

export function nextWeekPlanForSession(session, requestedPlan) {
  return Number(session.session_number) === 3 ? requestedPlan : session.next_week_plan || '';
}

function isValidISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function computeEffectiveStatus(row, referenceToday) {
  if (row.is_week_off || row.status === 'week_off') return 'week_off';
  if (row.status === 'cancelled') return 'cancelled';
  if (row.reported_at || row.status === 'reported') return 'reported';

  const sessionDate = normalizeDateStr(row.session_date);
  const isPast = sessionDate && referenceToday && sessionDate < referenceToday;

  if (row.planned_at || row.status === 'planned' || row.plan_topics) {
    return isPast ? 'planned_not_reported' : 'planned';
  }
  return isPast ? 'nothing_posted' : 'not_planned';
}

function parseMinutesFromTimeRange(startTime, endTime) {
  const toMins = (t) => {
    const clean = String(t || '').trim().replace('.', ':');
    const [h, m] = clean.split(':').map((n) => parseInt(n, 10));
    if (Number.isNaN(h)) return null;
    return h * 60 + (Number.isNaN(m) ? 0 : m);
  };
  const s = toMins(startTime);
  const e = toMins(endTime);
  if (s !== null && e !== null && e > s) return e - s;
  return 0;
}

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(`${normalizeDateStr(iso)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function formatFullDateRange(startIso, endIso) {
  const s = new Date(`${normalizeDateStr(startIso)}T12:00:00`);
  const e = new Date(`${normalizeDateStr(endIso)}T12:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return `${startIso} – ${endIso}`;
  return `${s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} – ${e.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

// ============================================================================
// TRAINING SESSIONS & PLANNER TIMELINE
// ============================================================================

// GET /api/training/sessions
router.get('/sessions', async (req, res) => {
  try {
    const { startDate, endDate, trainerId, batchCode, status, today } = req.query;
    const privileged = isPrivilegedRole(req.user.role);
    const referenceToday = normalizeDateStr(today) || new Date().toISOString().slice(0, 10);

    const params = [];
    const conditions = [];

    if (!privileged) {
      params.push(req.user.id);
      conditions.push(`ts.trainer_id = $${params.length}`);
    } else if (trainerId && trainerId !== 'all') {
      params.push(trainerId);
      conditions.push(`ts.trainer_id = $${params.length}`);
    }

    if (startDate) {
      params.push(startDate);
      conditions.push(`ts.session_date >= $${params.length}::date`);
    }
    if (endDate) {
      params.push(endDate);
      conditions.push(`ts.session_date <= $${params.length}::date`);
    }
    if (batchCode && batchCode !== 'all') {
      params.push(batchCode);
      conditions.push(`ts.batch_code = $${params.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [result, plannerRes, batchRes] = await Promise.all([
      query(
        `SELECT ts.*,
                u.name AS trainer_name, u.email AS trainer_email, u.avatar_url AS trainer_avatar,
                u.specialty AS trainer_specialty,
                COALESCE((
                  SELECT json_agg(sa ORDER BY sa.created_at DESC)
                  FROM session_assessments sa
                  WHERE sa.session_id = ts.id
                ), '[]'::json) AS assessments
         FROM training_sessions ts
         JOIN users u ON u.id = ts.trainer_id
         ${whereClause}
         ORDER BY ts.session_date ASC, ts.start_time ASC, ts.slot_section ASC`,
        params
      ),
      startDate && endDate
        ? query(
            `SELECT * FROM program_planner
             WHERE end_date >= $1::date AND start_date <= $2::date
             ORDER BY start_date ASC, session_number ASC`,
            [startDate, endDate]
          )
        : query(`SELECT * FROM program_planner ORDER BY start_date ASC, session_number ASC`),
      query(
        `SELECT DISTINCT batch_code, program_name, institution, course_name
         FROM training_sessions
         ${!privileged ? 'WHERE trainer_id = $1' : ''}
         ORDER BY batch_code ASC`,
        !privileged ? [req.user.id] : []
      ),
    ]);

    const plannerRows = plannerRes.rows.map((p) => ({
      ...p,
      start_date: normalizeDateStr(p.start_date),
      end_date: normalizeDateStr(p.end_date),
      session_date: p.session_date ? normalizeDateStr(p.session_date) : null,
      planned_hours: Number(p.planned_hours || 1.5),
    }));

    const counts = {
      reported: 0,
      planned: 0,
      planned_not_reported: 0,
      nothing_posted: 0,
      not_planned: 0,
    };

    let totalMinutes = 0;

    const allSessions = result.rows.map((row) => {
      const matchedPlans = matchPlannerForSession(row, plannerRows);
      const primaryPlan = matchedPlans[0] || null;
      const mergedModule =
        row.plan_module ||
        (primaryPlan ? `${primaryPlan.week_label} · ${primaryPlan.topic_area || `Session ${primaryPlan.session_number}`}` : '');
      const mergedTopics =
        row.plan_topics ||
        (matchedPlans.length > 0 ? matchedPlans.map((p) => `S${p.session_number}: ${p.topics_to_cover}`).join(' | ') : '');

      const enriched = {
        ...row,
        session_date: normalizeDateStr(row.session_date),
        plan_module: mergedModule,
        plan_topics: mergedTopics,
        week_label: row.week_label || primaryPlan?.week_label || '',
        planner_items: matchedPlans,
      };

      const effectiveStatus = computeEffectiveStatus(enriched, referenceToday);
      if (effectiveStatus in counts) counts[effectiveStatus] += 1;
      if (effectiveStatus === 'reported') {
        totalMinutes += Number(row.actual_minutes || 0);
      }

      return {
        ...enriched,
        effective_status: effectiveStatus,
      };
    });

    const filteredSessions =
      status && status !== 'all'
        ? allSessions.filter((s) => s.effective_status === status)
        : allSessions;

    res.json({
      sessions: filteredSessions,
      planner: plannerRows,
      counts,
      totalMinutes,
      batches: batchRes.rows,
    });
  } catch (err) {
    console.error('[Training] Fetch sessions error:', err);
    res.status(500).json({ error: 'Failed to load training sessions.' });
  }
});

// ============================================================================
// PROGRAM PLANNER IMPORT & MANAGEMENT
// ============================================================================

// GET /api/training/planner
router.get('/planner', async (_req, res) => {
  try {
    const result = await query(
      `SELECT * FROM program_planner ORDER BY start_date ASC, week_number ASC, session_number ASC`
    );
    res.json({
      planner: result.rows.map((p) => ({
        ...p,
        start_date: normalizeDateStr(p.start_date),
        end_date: normalizeDateStr(p.end_date),
        session_date: p.session_date ? normalizeDateStr(p.session_date) : null,
        planned_hours: Number(p.planned_hours || 1.5),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load program planner.' });
  }
});

// POST /api/training/planner/import (Super Admin & Project Manager)
router.post('/planner/import', requireRole('super_admin', 'project_manager'), async (req, res) => {
  try {
    const {
      entries = [],
      programName = '',
      institution = '',
      trackName = '',
      replaceExisting = false,
    } = req.body || {};

    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'No planner rows found to import.' });
    }
    if (!programName.trim() || !institution.trim() || !trackName.trim()) {
      return res.status(400).json({ error: 'Program name, institution, and track/course are required.' });
    }
    if (entries.some((item) => !item.startDate || !item.topicsToCover || !item.weekLabel || !Number(item.weekNumber) || !Number(item.sessionNumber) || (!item.weekday && !item.sessionDate))) {
      return res.status(400).json({ error: 'Planner rows must include dates, weekday or exact session date, week, session number, and topics.' });
    }

    const programKey = getProgramKey(programName, institution, trackName);
    const preparedEntries = entries.map((item) => {
      const startDate = normalizeDateStr(item.startDate || item.sessionDate);
      const endDate = normalizeDateStr(item.endDate || item.sessionDate || startDate);
      const sessionDate = item.sessionDate ? normalizeDateStr(item.sessionDate) : null;
      const start = new Date(`${startDate}T12:00:00Z`);
      const end = new Date(`${endDate}T12:00:00Z`);
      if (!isValidISODate(startDate) || !isValidISODate(endDate) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
        throw Object.assign(new Error('Planner rows must have a valid start and end date.'), { statusCode: 400 });
      }

      const entry = {
        ...item,
        startDate,
        endDate,
        sessionDate,
        weekday: String(item.weekday || '').trim(),
        batchCode: String(item.batchCode || '').trim(),
      };
      return { ...entry, plannerKey: getPlannerEntryKey(programKey, entry) };
    });

    if (new Set(preparedEntries.map((entry) => entry.plannerKey)).size !== preparedEntries.length) {
      return res.status(400).json({ error: 'The planner file contains duplicate session rows. Remove duplicates and try again.' });
    }

    const inserted = await withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('training-program'), hashtext($1))", [programKey]);

      if (replaceExisting) {
        await client.query(`DELETE FROM program_planner WHERE program_key = $1`, [programKey]);
        await client.query(
          `UPDATE training_sessions SET
             week_label = '',
             plan_module = '',
             plan_topics = '',
             session_number = 0,
             planned_at = NULL,
             status = 'not_planned',
             updated_at = NOW()
           WHERE program_key = $1
             AND source_type = 'excel_import'
             AND reported_at IS NULL`,
          [programKey]
        );
      }

      const plannerData = preparedEntries.map((item) => ({
        week_label: item.weekLabel,
        week_number: Number(item.weekNumber),
        start_date: item.startDate,
        end_date: item.endDate,
        session_number: Number(item.sessionNumber),
        session_date: item.sessionDate ? normalizeDateStr(item.sessionDate) : null,
        weekday: item.weekday || '',
        topic_area: item.topicArea || '',
        topics_to_cover: String(item.topicsToCover).trim(),
        next_week_topics: String(item.nextWeekTopics || '').trim(),
        planned_hours: Number(item.plannedHours || 0),
        batch_code: item.batchCode,
        planner_key: item.plannerKey,
      }));
      const plannerInsert = await client.query(
        `INSERT INTO program_planner (
           program_name, institution, track_name, week_label, week_number,
           start_date, end_date, session_number, session_date, weekday,
           topic_area, topics_to_cover, next_week_topics, planned_hours, batch_code,
           program_key, planner_key, created_by
         )
         SELECT $1,$2,$3,item.week_label,item.week_number,item.start_date::date,item.end_date::date,
                item.session_number,item.session_date::date,item.weekday,item.topic_area,item.topics_to_cover,
                item.next_week_topics,item.planned_hours,item.batch_code,$4,item.planner_key,$5
         FROM jsonb_to_recordset($6::jsonb) AS item(
           week_label TEXT,week_number INTEGER,start_date TEXT,end_date TEXT,session_number INTEGER,
           session_date TEXT,weekday TEXT,topic_area TEXT,topics_to_cover TEXT,next_week_topics TEXT,
           planned_hours NUMERIC,batch_code TEXT,planner_key TEXT
         )
         ON CONFLICT (planner_key) WHERE planner_key <> '' DO UPDATE SET
           program_name = EXCLUDED.program_name,
           institution = EXCLUDED.institution,
           track_name = EXCLUDED.track_name,
           week_label = EXCLUDED.week_label,
           start_date = EXCLUDED.start_date,
           end_date = EXCLUDED.end_date,
           session_date = EXCLUDED.session_date,
           weekday = EXCLUDED.weekday,
           topic_area = EXCLUDED.topic_area,
           topics_to_cover = EXCLUDED.topics_to_cover,
           next_week_topics = EXCLUDED.next_week_topics,
           planned_hours = EXCLUDED.planned_hours,
           updated_at = NOW()
         RETURNING *`,
        [programName, institution, trackName, programKey, req.user.id, JSON.stringify(plannerData)]
      );
      const rows = plannerInsert.rows;

      const minDate = preparedEntries.reduce((min, item) => item.startDate < min ? item.startDate : min, preparedEntries[0].startDate);
      const maxDate = preparedEntries.reduce((max, item) => item.endDate > max ? item.endDate : max, preparedEntries[0].endDate);
      const [plannerRes, sessionsRes] = await Promise.all([
        client.query(
          `SELECT * FROM program_planner
           WHERE program_key = $1 AND end_date >= $2::date AND start_date <= $3::date
           ORDER BY start_date, session_number`,
          [programKey, minDate, maxDate]
        ),
        client.query(
          `SELECT id,program_key,program_name,institution,course_name,batch_code,class_id,
                  session_date,weekday,start_time,session_number,reported_at
           FROM training_sessions
           WHERE program_key = $1 AND session_date >= $2::date AND session_date <= $3::date
           FOR UPDATE`,
          [programKey, minDate, maxDate]
        ),
      ]);

      const updates = [];
      const ambiguous = [];
      for (const session of sessionsRes.rows) {
        if (session.reported_at) continue;
        const matches = matchPlannerForSession(session, plannerRes.rows);
        if (matches.length > 1) {
          ambiguous.push(`${normalizeDateStr(session.session_date)} ${session.weekday}`);
          continue;
        }
        if (matches.length === 1) {
          const plan = matches[0];
          updates.push({
            id: session.id,
            week_label: plan.week_label,
            plan_module: `${plan.week_label} · ${plan.topic_area || `Session ${plan.session_number}`}`,
            plan_topics: plan.topics_to_cover,
            session_number: Number(plan.session_number),
          });
        }
      }
      if (ambiguous.length > 0) {
        throw Object.assign(
          new Error(`Planner import has ambiguous matches for ${ambiguous.length} existing timetable slots. Resolve duplicate planner dates before publishing.`),
          { statusCode: 409 }
        );
      }

      if (updates.length > 0) {
        await client.query(
          `UPDATE training_sessions AS session SET
             week_label = mapped.week_label,
             plan_module = mapped.plan_module,
             plan_topics = mapped.plan_topics,
             session_number = mapped.session_number,
             planned_at = COALESCE(session.planned_at, NOW()),
             status = 'planned',
             updated_at = NOW()
           FROM jsonb_to_recordset($1::jsonb) AS mapped(
             id UUID, week_label TEXT, plan_module TEXT, plan_topics TEXT, session_number INTEGER
           )
           WHERE session.id = mapped.id`,
          [JSON.stringify(updates)]
        );
      }

      return { rows, updatedSessions: updates.length };
    });

    await logActivity({
      userId: req.user.id,
      action: 'planner_imported',
      details: { programName, count: inserted.rows.length },
    });

    emitWorkspace('training:updated', { action: 'planner_imported', count: inserted.rows.length });
    res.status(200).json({
      message: `Synced ${inserted.rows.length} planner topic(s) to ${inserted.updatedSessions} matching calendar slot(s).`,
      count: inserted.rows.length,
      updatedSessions: inserted.updatedSessions,
    });
  } catch (err) {
    console.error('[Training] Planner import error:', err);
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to import program planner.' });
  }
});

// DELETE /api/training/planner/:id
router.delete('/planner/:id', requireRole('super_admin', 'project_manager'), async (req, res) => {
  try {
    await query('DELETE FROM program_planner WHERE id = $1', [req.params.id]);
    emitWorkspace('training:updated', { action: 'planner_deleted' });
    res.json({ message: 'Planner entry deleted.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete planner entry.' });
  }
});

// ============================================================================
// TIMETABLE IMPORT & SINGLE SESSION CRUD
// ============================================================================

// POST /api/training/import - Super Admin & Project Manager bulk Excel/CSV timetable import
router.post('/import', requireRole('super_admin', 'project_manager'), async (req, res) => {
  try {
    const {
      entries = [],
      startDate,
      endDate,
      batchCode = '',
      programName = '',
      institution = '',
      courseName = '',
      replaceExisting = false,
    } = req.body || {};

    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'No timetable session entries provided.' });
    }
    if (typeof batchCode !== 'string' || typeof programName !== 'string' || typeof institution !== 'string' || typeof courseName !== 'string' ||
        !batchCode.trim() || !programName.trim() || !institution.trim() || !courseName.trim()) {
      return res.status(400).json({ error: 'Batch code prefix, program name, institution, and track/course are required.' });
    }
    if (entries.some((entry) => {
      if (!entry || !entry.trainerId || !entry.startTime || !entry.endTime || !entry.slotSection) return true;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(entry.startTime)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(entry.endTime))) return true;
      if (!normalizeSlotSection(entry.slotSection)) return true;
      if (parseMinutesFromTimeRange(entry.startTime, entry.endTime) <= 0) return true;
      const weekday = String(entry.weekday || '').trim().toLowerCase();
      const exactDate = entry.sessionDate ? normalizeDateStr(entry.sessionDate) : '';
      return (!exactDate && WEEKDAY_MAP[weekday] === undefined) || (exactDate && !isValidISODate(exactDate));
    })) {
      return res.status(400).json({ error: 'Each timetable row must include a mapped trainer, valid time range, slot, and weekday or exact date.' });
    }
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'Start date and end date are required to schedule the timetable.' });
    }

    const normalizedStartDate = normalizeDateStr(startDate);
    const normalizedEndDate = normalizeDateStr(endDate);
    const start = new Date(`${normalizedStartDate}T12:00:00Z`);
    const end = new Date(`${normalizedEndDate}T12:00:00Z`);
    if (!isValidISODate(normalizedStartDate) || !isValidISODate(normalizedEndDate) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
      return res.status(400).json({ error: 'Invalid schedule date range.' });
    }

    const diffDays = Math.round((end - start) / 86400000);
    if (diffDays > 180) {
      return res.status(400).json({ error: 'Date range cannot exceed 180 days per import.' });
    }

    const programKey = getProgramKey(programName, institution, courseName);
    const trainerIds = [...new Set(entries.map((entry) => entry.trainerId))];
    const duplicateSlotTimes = new Set();
    for (const entry of entries) {
      const key = getTimetableSlotTimeKey({
        trainerId: entry.trainerId,
        sessionDate: entry.sessionDate ? normalizeDateStr(entry.sessionDate) : '',
        weekday: entry.weekday,
        startTime: String(entry.startTime).trim(),
        endTime: String(entry.endTime).trim(),
      });
      if (duplicateSlotTimes.has(key)) {
        return res.status(400).json({ error: 'The timetable assigns more than one slot to the same user at the same time. Remove the duplicate hour entry and try again.' });
      }
      duplicateSlotTimes.add(key);
    }

    const inserted = await withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('training-program'), hashtext($1))", [programKey]);

      const validTrainers = await client.query(
        `SELECT u.id
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = ANY($1::uuid[])
           AND r.name IN ('freelancer', 'internal_trainer', 'project_manager', 'super_admin')
           AND u.status = 'active'`,
        [trainerIds]
      );
      if (validTrainers.rowCount !== trainerIds.length) {
        throw Object.assign(new Error('Every timetable row must map to an active trainer, Project Manager, or Super Admin account.'), { statusCode: 400 });
      }

      const locks = await client.query(
        `SELECT trainer_id FROM training_timetable_locks
         WHERE program_key = $1 AND trainer_id = ANY($2::uuid[])
         FOR UPDATE`,
        [programKey, trainerIds]
      );
      if (locks.rowCount > 0 && !replaceExisting) {
        throw Object.assign(
          new Error(`A timetable is already locked for ${locks.rowCount} selected trainer(s) in this program. Use the explicit replace option to update it.`),
          { statusCode: 409 }
        );
      }

      if (locks.rowCount > 0) {
        const reported = await client.query(
          `SELECT COUNT(*)::int AS count
           FROM training_sessions session
           WHERE session.trainer_id = ANY($1::uuid[])
             AND session.program_key = $2
             AND session.source_type = 'excel_import'
             AND (
               session.reported_at IS NOT NULL OR session.reported_by IS NOT NULL
               OR COALESCE(session.actual_minutes, 0) <> 0
               OR COALESCE(session.topics_covered, '') <> ''
               OR COALESCE(session.report_summary, '') <> ''
               OR EXISTS (SELECT 1 FROM session_assessments assessment WHERE assessment.session_id = session.id)
             )`,
          [trainerIds, programKey]
        );
        if (reported.rows[0].count > 0) {
          throw Object.assign(
            new Error('This timetable has reported sessions or assessment data and cannot be replaced without losing records.'),
            { statusCode: 409 }
          );
        }
        await client.query(
          `DELETE FROM training_sessions
           WHERE trainer_id = ANY($1::uuid[]) AND program_key = $2 AND source_type = 'excel_import'`,
          [trainerIds, programKey]
        );
      }

      const batchRes = await client.query(
        `INSERT INTO training_batches (batch_code, program_name, institution, course_name, created_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (batch_code) DO UPDATE SET
           program_name = EXCLUDED.program_name,
           institution = EXCLUDED.institution,
           course_name = EXCLUDED.course_name,
           updated_at = NOW()
         RETURNING id`,
        [batchCode, programName, institution, courseName, req.user.id]
      );
      const batchId = batchRes.rows[0].id;

      const plannerRes = await client.query(
        `SELECT * FROM program_planner
         WHERE program_key = $1 AND end_date >= $2::date AND start_date <= $3::date
         ORDER BY start_date, session_number`,
        [programKey, normalizedStartDate, normalizedEndDate]
      );
      const plannerRows = plannerRes.rows;
      const occurrences = [];
      const invalidMatches = [];
      const occurrenceKeys = new Set();
      const trainerSessionCounts = new Map();
      let scheduledRows = 0;

      for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        const dayIdx = d.getUTCDay();
        const weekdayName = WEEKDAY_NAMES[dayIdx];
        const dateStr = d.toISOString().slice(0, 10);

        for (const entry of entries) {
          const entryDate = entry.sessionDate ? normalizeDateStr(entry.sessionDate) : '';
          const targetIdx = WEEKDAY_MAP[String(entry.weekday || '').trim().toLowerCase()];
          const matchesDate = entryDate ? entryDate === dateStr : targetIdx === dayIdx;
          if (!matchesDate) continue;
          scheduledRows += 1;

          const startTime = String(entry.startTime).trim();
          const endTime = String(entry.endTime).trim();
          const timeLabel = String(entry.timeLabel || `${startTime} - ${endTime}`).trim();
          const durationMinutes = parseMinutesFromTimeRange(startTime, endTime);
          const slotSection = normalizeSlotSection(entry.slotSection);
          const classId = String(entry.classId || '').trim();
          const venue = String(entry.venue || '').trim();
          const resolvedBatchCode = resolveTimetableBatchCode({
            batchCode,
            classId,
            entryBatchCode: entry.batchCode,
          });
          const session = {
            program_key: programKey,
            program_name: String(entry.programName || programName).trim(),
            institution: String(entry.institution || institution).trim(),
            course_name: String(entry.courseName || courseName).trim(),
            batch_code: resolvedBatchCode,
            class_id: classId,
            session_date: dateStr,
            weekday: weekdayName,
          };
          const matchedPlans = matchPlannerForSession(session, plannerRows);
          if (matchedPlans.length !== 1 || !matchedPlans[0].topics_to_cover) {
            invalidMatches.push(`${dateStr} ${weekdayName} ${slotSection}${matchedPlans.length > 1 ? ' (ambiguous)' : ''}`);
            continue;
          }

          const occurrenceKey = getTimetableSlotTimeKey({
            trainerId: entry.trainerId,
            sessionDate: dateStr,
            startTime,
            endTime,
          });
          if (occurrenceKeys.has(occurrenceKey)) {
            throw Object.assign(new Error('The timetable assigns more than one slot to the same user at the same time. No sessions were added.'), { statusCode: 400 });
          }
          occurrenceKeys.add(occurrenceKey);

          const primaryPlan = matchedPlans[0];
          occurrences.push({
            trainer_id: entry.trainerId,
            trainer_code: String(entry.trainerCode || '').trim(),
            batch_code: resolvedBatchCode,
            program_name: session.program_name,
            institution: session.institution,
            course_name: session.course_name,
            program_key: programKey,
            session_date: dateStr,
            weekday: weekdayName,
            start_time: startTime,
            end_time: endTime,
            time_label: timeLabel,
            period: String(entry.period || (parseInt(startTime, 10) < 15 ? 'Forenoon' : 'Evening')),
            slot_section: slotSection,
            class_id: classId,
            venue,
            duration_minutes: durationMinutes,
            week_label: primaryPlan.week_label,
            plan_module: `${primaryPlan.week_label} · ${primaryPlan.topic_area || `Session ${primaryPlan.session_number}`}`,
            plan_topics: primaryPlan.topics_to_cover,
            session_number: Number(primaryPlan.session_number),
          });
          trainerSessionCounts.set(entry.trainerId, (trainerSessionCounts.get(entry.trainerId) || 0) + 1);
        }
      }

      if (scheduledRows === 0) {
        throw Object.assign(
          new Error('No timetable slots fall within the selected schedule date range. Check the weekdays and dates in the workbook.'),
          { statusCode: 400 }
        );
      }
      if (occurrences.length === 0 || invalidMatches.length > 0) {
        const examples = invalidMatches.slice(0, 5).join(', ');
        const plannerStart = plannerRows.length
          ? plannerRows.reduce((earliest, plan) => normalizeDateStr(plan.start_date) < earliest ? normalizeDateStr(plan.start_date) : earliest, normalizeDateStr(plannerRows[0].start_date))
          : '';
        const plannerEnd = plannerRows.length
          ? plannerRows.reduce((latest, plan) => normalizeDateStr(plan.end_date) > latest ? normalizeDateStr(plan.end_date) : latest, normalizeDateStr(plannerRows[0].end_date))
          : '';
        const plannerCoverage = plannerRows.length
          ? `Matching planner rows cover ${plannerStart} to ${plannerEnd} (${plannerRows.length} rows); the timetable range is ${normalizedStartDate} to ${normalizedEndDate}.`
          : `No planner rows for ${programName} / ${courseName} overlap the selected date range.`;
        throw Object.assign(
          new Error(`No timetable was added. ${invalidMatches.length} slot occurrence(s) did not match exactly one planner row${examples ? `: ${examples}` : ''}. ${plannerCoverage} Check program, institution, and track/course details, then upload planner rows covering the full timetable.`),
          { statusCode: 422 }
        );
      }

      const existingSlotConflicts = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM training_sessions existing
         JOIN jsonb_to_recordset($1::jsonb) AS scheduled(
           trainer_id UUID,session_date DATE,start_time VARCHAR(16),end_time VARCHAR(16)
         )
           ON existing.trainer_id = scheduled.trainer_id
          AND existing.session_date = scheduled.session_date
          AND existing.start_time = scheduled.start_time
          AND existing.end_time = scheduled.end_time
         WHERE existing.source_type <> 'seed'`,
        [JSON.stringify(occurrences)]
      );
      if (existingSlotConflicts.rows[0].count > 0) {
        throw Object.assign(
          new Error('At least one selected user already has a slot at the same date and hours. No timetable was added.'),
          { statusCode: 409 }
        );
      }

      const insertedRows = await client.query(
        `INSERT INTO training_sessions (
           batch_id, trainer_id, trainer_code, batch_code, program_name, institution, course_name, program_key,
           session_date, weekday, start_time, end_time, time_label, period,
           slot_section, class_id, venue, duration_minutes, week_label,
           plan_module, plan_topics, planned_at, planned_by, status, session_number, source_type, created_by
         )
         SELECT $1::uuid,item.trainer_id,item.trainer_code,item.batch_code,item.program_name,item.institution,item.course_name,item.program_key,
                item.session_date,item.weekday,item.start_time,item.end_time,item.time_label,item.period,
                item.slot_section,item.class_id,item.venue,item.duration_minutes,item.week_label,
                item.plan_module,item.plan_topics,NOW(),$3,'planned',item.session_number,'excel_import',$3
         FROM jsonb_to_recordset($2::jsonb) AS item(
           trainer_id UUID,trainer_code VARCHAR(40),batch_code VARCHAR(60),program_name VARCHAR(200),
           institution VARCHAR(160),course_name VARCHAR(200),program_key TEXT,session_date DATE,weekday VARCHAR(20),
           start_time VARCHAR(16),end_time VARCHAR(16),time_label VARCHAR(40),period VARCHAR(20),
           slot_section VARCHAR(40),class_id VARCHAR(40),venue VARCHAR(160),duration_minutes INTEGER,
           week_label VARCHAR(40),plan_module VARCHAR(240),plan_topics TEXT,session_number INTEGER
         )
         RETURNING trainer_id`,
        [batchId, JSON.stringify(occurrences), req.user.id]
      );

      for (const trainerId of trainerIds) {
        await client.query(
          `INSERT INTO training_timetable_locks (
             trainer_id,program_key,program_name,institution,course_name,batch_code,start_date,end_date,created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8::date,$9)
           ON CONFLICT (trainer_id,program_key) DO UPDATE SET
             program_name = EXCLUDED.program_name,
             institution = EXCLUDED.institution,
             course_name = EXCLUDED.course_name,
             batch_code = EXCLUDED.batch_code,
             start_date = EXCLUDED.start_date,
             end_date = EXCLUDED.end_date,
             created_by = EXCLUDED.created_by,
             updated_at = NOW()`,
          [trainerId, programKey, programName, institution, courseName, batchCode, normalizedStartDate, normalizedEndDate, req.user.id]
        );
      }

      return { count: insertedRows.rowCount, trainerSessionCounts };
    });

    for (const [tid, count] of inserted.trainerSessionCounts.entries()) {
      if (tid !== req.user.id) {
        await createNotification({
          userId: tid,
          actorId: req.user.id,
          type: 'timetable_assigned',
          title: 'Training Timetable Published',
          message: `${req.user.name} published ${count} training slot${count === 1 ? '' : 's'} from ${normalizedStartDate} to ${normalizedEndDate}.`,
          link: '/calendar',
        });
      }
    }

    await logActivity({
      userId: req.user.id,
      action: 'timetable_imported',
      details: { batchCode, startDate: normalizedStartDate, endDate: normalizedEndDate, sessionsCreated: inserted.count },
    });

    emitWorkspace('training:updated', { action: 'imported', count: inserted.count });

    res.status(200).json({
      message: `Successfully imported ${inserted.count} planner-matched training sessions.`,
      count: inserted.count,
    });
  } catch (err) {
    console.error('[Training] Import error:', err);
    res.status(err.statusCode || (err.code === '23505' ? 409 : 500)).json({ error: err.message || 'Failed to import timetable.' });
  }
});

// POST /api/training/sessions - Add single session block
router.post('/sessions', requireRole('super_admin', 'project_manager'), async (req, res) => {
  try {
    const {
      trainerId,
      trainerCode = '',
      batchCode = '',
      programName = '',
      institution = '',
      courseName = '',
      sessionDate,
      startTime = '',
      endTime = '',
      slotSection = '',
      classId = '',
      venue = '',
      planModule = '',
      planTopics = '',
    } = req.body || {};
    const normalizedSlotSection = normalizeSlotSection(slotSection);

    if (!trainerId || !sessionDate || !batchCode.trim() || !programName.trim() || !institution.trim() || !slotSection.trim() || !startTime || !endTime) {
      return res.status(400).json({ error: 'Trainer, date, time, slot, batch code, program, and institution are required.' });
    }
    if (!normalizedSlotSection) {
      return res.status(400).json({ error: 'Slot number must contain one letter followed by two digits, such as A12.' });
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(startTime)) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(endTime))) {
      return res.status(400).json({ error: 'Start and end times must use 24-hour HH:mm format.' });
    }
    if (parseMinutesFromTimeRange(startTime, endTime) <= 0) {
      return res.status(400).json({ error: 'End time must be after start time.' });
    }

    const trainer = await query(
      `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1 AND u.status = 'active'
         AND r.name IN ('freelancer', 'internal_trainer', 'project_manager', 'super_admin')`,
      [trainerId]
    );
    if (trainer.rowCount === 0) {
      return res.status(400).json({ error: 'Select an active trainer, Project Manager, or Super Admin.' });
    }

    const duplicate = await query(
      `SELECT 1 FROM training_sessions
       WHERE trainer_id = $1 AND session_date = $2::date
         AND start_time = $3 AND end_time = $4 AND source_type <> 'seed'
       LIMIT 1`,
      [trainerId, sessionDate, startTime, endTime]
    );
    if (duplicate.rowCount > 0) {
      return res.status(409).json({ error: 'This user already has a slot at the same date and hours.' });
    }

    const d = new Date(`${sessionDate}T12:00:00Z`);
    const weekday = WEEKDAY_NAMES[d.getUTCDay()];
    const timeLabel = `${startTime.replace(':', '.')} - ${endTime.replace(':', '.')}`;
    const durationMinutes = parseMinutesFromTimeRange(startTime, endTime);
    const period = parseInt(startTime, 10) < 15 ? 'Forenoon' : 'Evening';
    const hasPlan = Boolean(planTopics.trim());

    const ins = await query(
      `INSERT INTO training_sessions (
         trainer_id, trainer_code, batch_code, program_name, institution, course_name,
         session_date, weekday, start_time, end_time, time_label, period,
         slot_section, class_id, venue, duration_minutes,
         status, plan_module, plan_topics, planned_at, planned_by, source_type, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'manual',$22)
       RETURNING *`,
      [
        trainerId,
        trainerCode,
        batchCode,
        programName,
        institution,
        courseName,
        sessionDate,
        weekday,
        startTime,
        endTime,
        timeLabel,
        period,
        normalizedSlotSection,
        classId,
        venue,
        durationMinutes,
        hasPlan ? 'planned' : 'not_planned',
        planModule,
        planTopics,
        hasPlan ? new Date().toISOString() : null,
        hasPlan ? req.user.id : null,
        req.user.id,
      ]
    );

    emitWorkspace('training:updated', { action: 'created', id: ins.rows[0].id });
    res.status(201).json({ session: ins.rows[0] });
  } catch (err) {
    console.error('[Training] Create session error:', err);
    res.status(err.code === '23505' ? 409 : 500).json({
      error: err.code === '23505' ? 'This user already has a slot at the same date and hours.' : 'Failed to create training session.',
    });
  }
});

// PATCH /api/training/sessions/:id/plan - Save Plan of Execution (P)
router.patch('/sessions/:id/plan', async (req, res) => {
  try {
    const existing = await query('SELECT * FROM training_sessions WHERE id = $1', [req.params.id]);
    if (existing.rowCount === 0) return res.status(404).json({ error: 'Training session not found.' });
    const session = existing.rows[0];
    if (!isPrivilegedRole(req.user.role) && session.trainer_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only update plans for your own training sessions.' });
    }

    const { planModule = '', planTopics = '', portalExerciseStatus = '' } = req.body || {};
    if (!String(planTopics).trim()) {
      return res.status(400).json({ error: 'Topics planned are required.' });
    }
    if (!['Yes', 'No'].includes(portalExerciseStatus)) {
      return res.status(400).json({ error: 'Select the planned portal exercise status.' });
    }

    const nextStatus = session.reported_at ? 'reported' : 'planned';
    const upd = await query(
      `UPDATE training_sessions SET
         plan_module = $1,
         plan_topics = $2,
         portal_exercise_status = $3,
         planned_at = COALESCE(planned_at, NOW()),
         planned_by = $4,
         status = $5,
         updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [planModule, planTopics, portalExerciseStatus, req.user.id, nextStatus, req.params.id]
    );

    emitWorkspace('training:updated', { action: 'planned', id: req.params.id });
    res.json({ session: upd.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save Plan of Execution.' });
  }
});

// PATCH /api/training/sessions/:id/report - Directly Report a Calendar Slot
router.patch('/sessions/:id/report', async (req, res) => {
  try {
    const existing = await query('SELECT * FROM training_sessions WHERE id = $1', [req.params.id]);
    if (existing.rowCount === 0) return res.status(404).json({ error: 'Training session not found.' });
    const session = existing.rows[0];
    if (!isPrivilegedRole(req.user.role) && session.trainer_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only report your own training slots.' });
    }

    const {
      dayOutcome = '',
      topicsCovered = '',
      topicsNotCovered = '',
      reasonIfDifferent = '',
      reportSummary = '',
      reportedPortalExerciseStatus = '',
      studentsPresent = null,
      studentsTotal = null,
      learnersBelow75 = null,
      passRatePct = null,
      testCompletedCount = null,
      testAvgPercentage = null,
      flaggedLearners = [],
      nextWeekPlan = '',
      supportNeeded = '',
      blockers = '',
      actualMinutes = null,
      slotsLabel = session.slots_label || '',
    } = req.body || {};

    if (!String(topicsCovered).trim() && !String(reportSummary).trim()) {
      return res.status(400).json({ error: 'Please enter the topics covered or what happened in this slot.' });
    }
    if (!['conducted', 'partial', 'rescheduled', 'cancelled'].includes(dayOutcome)) {
      return res.status(400).json({ error: 'Select a valid outcome for this slot.' });
    }
    if (actualMinutes === null || actualMinutes === '' || !Number.isFinite(Number(actualMinutes)) || Number(actualMinutes) < 0 || Number(actualMinutes) > 480) {
      return res.status(400).json({ error: 'Enter delivered minutes between 0 and 480.' });
    }
    if (!['Yes', 'No'].includes(reportedPortalExerciseStatus)) {
      return res.status(400).json({ error: 'Select the actual portal exercise status.' });
    }

    const presentCount = studentsPresent === null || studentsPresent === '' ? null : Number(studentsPresent);
    const classStrength = studentsTotal === null || studentsTotal === '' ? null : Number(studentsTotal);
    const hasAttendanceCounts = presentCount !== null || classStrength !== null;
    if (hasAttendanceCounts && calculateAttendancePercentage(presentCount, classStrength) === null) {
      return res.status(400).json({ error: 'Enter whole-number attendance counts with students present between 0 and class strength.' });
    }
    if (['conducted', 'partial'].includes(dayOutcome) && !hasAttendanceCounts) {
      return res.status(400).json({ error: 'Enter students present and class strength to calculate attendance for a conducted class.' });
    }
    const computedAttendance = calculateAttendancePercentage(presentCount, classStrength);

    const upd = await query(
      `UPDATE training_sessions SET
         day_outcome = $1,
         topics_covered = $2,
         topics_not_covered = $3,
         reason_if_different = $4,
         report_summary = $5,
         reported_portal_exercise_status = $6,
         students_present = $7,
         students_total = $8,
         avg_attendance_pct = $9,
         learners_below_75 = $10,
         pass_rate_pct = $11,
         test_completed_count = $12,
         test_avg_percentage = $13,
         flagged_learners = $14::jsonb,
         next_week_plan = $15,
         support_needed = $16,
         blockers = $17,
         actual_minutes = $18,
         slots_label = $19,
         reported_at = NOW(),
         reported_by = $20,
         status = 'reported',
         updated_at = NOW()
       WHERE id = $21
       RETURNING *`,
      [
        dayOutcome,
        topicsCovered,
        topicsNotCovered,
        reasonIfDifferent,
        reportSummary || topicsCovered,
        reportedPortalExerciseStatus,
        presentCount,
        classStrength,
        computedAttendance,
        learnersBelow75 !== null && learnersBelow75 !== '' ? Number(learnersBelow75) : null,
        passRatePct !== null && passRatePct !== '' ? Number(passRatePct) : null,
        testCompletedCount !== null && testCompletedCount !== '' ? Number(testCompletedCount) : null,
        testAvgPercentage !== null && testAvgPercentage !== '' ? Number(testAvgPercentage) : null,
        JSON.stringify(Array.isArray(flaggedLearners) ? flaggedLearners : []),
        nextWeekPlanForSession(session, nextWeekPlan),
        supportNeeded,
        blockers,
        Number(actualMinutes),
        slotsLabel,
        req.user.id,
        req.params.id,
      ]
    );

    await logActivity({
      userId: req.user.id,
      action: 'session_slot_reported',
      details: {
        sessionId: req.params.id,
        batchCode: session.batch_code,
        slotSection: session.slot_section,
        dayOutcome,
        sessionDate: normalizeDateStr(session.session_date),
      },
    });

    if (!isPrivilegedRole(req.user.role)) {
      const mgrs = await query(
        `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.name IN ('super_admin', 'project_manager') AND u.status = 'active'`
      );
      for (const m of mgrs.rows) {
        await createNotification({
          userId: m.id,
          actorId: req.user.id,
          type: 'slot_reported',
          title: `Slot Reported: ${session.slot_section} (${session.batch_code})`,
          message: `${req.user.name} reported ${normalizeDateStr(session.session_date)} (${session.time_label}).`,
          link: '/calendar',
        });
      }
    }

    emitWorkspace('training:updated', { action: 'reported', id: req.params.id });
    res.json({ session: upd.rows[0] });
  } catch (err) {
    console.error('[Training] Save slot report error:', err);
    res.status(500).json({ error: 'Failed to submit slot report.' });
  }
});

// DELETE /api/training/sessions/:id
router.delete('/sessions/:id', requireRole('super_admin', 'project_manager'), async (req, res) => {
  try {
    const del = await query('DELETE FROM training_sessions WHERE id = $1 RETURNING id', [req.params.id]);
    if (del.rowCount === 0) return res.status(404).json({ error: 'Training session not found.' });
    emitWorkspace('training:updated', { action: 'deleted', id: req.params.id });
    res.json({ message: 'Training session deleted.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete session.' });
  }
});

// POST /api/training/assessments
router.post('/assessments', async (req, res) => {
  try {
    const {
      sessionId = null,
      batchCode = '',
      uploadName = 'Assessment Roster.csv',
      totalStudents = 0,
      completedCount = 0,
      notCompletedCount = 0,
      avgScore = 0,
      avgPercentage = 0,
      deptBreakdown = {},
      topPerformers = [],
    } = req.body || {};

    const ins = await query(
      `INSERT INTO session_assessments (
         session_id, trainer_id, batch_code, upload_name, total_students,
         completed_count, not_completed_count, avg_score, avg_percentage,
         dept_breakdown, top_performers, uploaded_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12)
       RETURNING *`,
      [
        sessionId || null,
        req.user.id,
        batchCode,
        uploadName,
        Number(totalStudents || 0),
        Number(completedCount || 0),
        Number(notCompletedCount || 0),
        Number(avgScore || 0),
        Number(avgPercentage || 0),
        JSON.stringify(deptBreakdown || {}),
        JSON.stringify(Array.isArray(topPerformers) ? topPerformers : []),
        req.user.id,
      ]
    );

    if (sessionId) {
      await query(
        `UPDATE training_sessions SET
           students_total = COALESCE(students_total, $1),
           test_completed_count = $2,
           test_avg_percentage = $3,
           pass_rate_pct = COALESCE(pass_rate_pct, $3),
           updated_at = NOW()
         WHERE id = $4`,
        [Number(totalStudents || 0), Number(completedCount || 0), Number(avgPercentage || 0), sessionId]
      );
      emitWorkspace('training:updated', { action: 'assessment', id: sessionId });
    }

    res.status(201).json({ assessment: ins.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save assessment metrics.' });
  }
});

// ============================================================================
// WEEKLY TRAINING REPORT (TRAINER & SUPER ADMIN) + TEAM WEEKLY REPORT (SUPER ADMIN ONLY)
// ============================================================================

export function computeTrainerReportPayload({ trainer, sessions, plannerRows, startDate, endDate, weekLabel }) {
  const track = sessions[0]?.course_name || plannerRows[0]?.track_name || '';
  const program = sessions[0]?.program_name || plannerRows[0]?.program_name || '';
  const getClassId = (session) => String(session.class_id || '').trim() || 'N/A';

  let plannedTotalHrs = 0;
  let deliveredTotalHrs = 0;

  const sessionRows = sessions.map((s) => {
    const plannedHrs = Number((Number(s.duration_minutes || 0) / 60).toFixed(1));
    const isReported = Boolean(s.reported_at || s.status === 'reported');
    const deliveredHrs = isReported ? Number((Number(s.actual_minutes || 0) / 60).toFixed(1)) : 0;
    plannedTotalHrs += plannedHrs;
    deliveredTotalHrs += deliveredHrs;

    return {
      id: s.id,
      date: formatShortDate(s.session_date),
      rawDate: normalizeDateStr(s.session_date),
      classId: getClassId(s),
      slotSection: s.slot_section,
      topicCovered: isReported ? (s.topics_covered || s.report_summary || 'Not entered') : (s.plan_topics || 'Pending report'),
      plannedHrs,
      deliveredHrs,
      reasonIfDifferent: s.reason_if_different || s.topics_not_covered || s.blockers || 'N/A',
      isReported,
    };
  });

  // Group by class ID -> Section 2: Students by class
  const byClassMap = new Map();
  for (const s of sessions) {
    const key = getClassId(s);
    if (!byClassMap.has(key)) {
      byClassMap.set(key, {
        classId: key,
        slots: new Set(),
        enrolled: 0,
        attendancePresent: 0,
        attendanceStrength: 0,
        below75Max: 0,
        hasBelow75Data: false,
        passSamples: [],
        remarksList: [],
      });
    }
    const g = byClassMap.get(key);
    if (s.slot_section) g.slots.add(s.slot_section);
    if (s.students_total) g.enrolled = Math.max(g.enrolled, Number(s.students_total));
    if (calculateAttendancePercentage(s.students_present, s.students_total) !== null) {
      g.attendancePresent += Number(s.students_present);
      g.attendanceStrength += Number(s.students_total);
    }
    if (s.learners_below_75 !== null && s.learners_below_75 !== undefined) {
      g.hasBelow75Data = true;
      g.below75Max = Math.max(g.below75Max, Number(s.learners_below_75));
    }
    if (s.pass_rate_pct !== null && s.pass_rate_pct !== undefined) {
      g.passSamples.push(Number(s.pass_rate_pct));
    } else if (s.test_avg_percentage !== null && s.test_avg_percentage !== undefined) {
      g.passSamples.push(Number(s.test_avg_percentage));
    }
    if (s.report_summary) g.remarksList.push(s.report_summary);
  }

  let totalEnrolled = 0;
  let attendancePresent = 0;
  let attendanceStrength = 0;
  let totalBelow75 = 0;
  let below75Enrolled = 0;
  let passSum = 0;
  let passCount = 0;

  const classRows = [...byClassMap.values()].map((c) => {
    const avgAtt = calculateAttendancePercentage(c.attendancePresent, c.attendanceStrength);
    const passPct =
      c.passSamples.length > 0
        ? Number((c.passSamples.reduce((a, b) => a + b, 0) / c.passSamples.length).toFixed(1))
        : null;

    totalEnrolled += c.enrolled;
    attendancePresent += c.attendancePresent;
    attendanceStrength += c.attendanceStrength;
    if (c.hasBelow75Data && c.enrolled > 0) below75Enrolled += c.enrolled;
    totalBelow75 += c.below75Max;
    if (passPct !== null) {
      passSum += passPct;
      passCount++;
    }

    return {
      classId: c.classId,
      slots: [...c.slots].sort().join(' + ') || 'N/A',
      enrolled: c.enrolled || 'N/A',
      avgAttendancePct: avgAtt !== null ? `${avgAtt}%` : 'N/A',
      learnersBelow75: c.enrolled > 0 ? c.below75Max : 'N/A',
      passPct: passPct !== null ? `${passPct}%` : 'N/A',
      remarks: c.below75Max > 0 ? `${c.below75Max} students are below the attendance threshold.` : c.remarksList[0] || 'Not entered',
    };
  });

  const overallAtt = calculateAttendancePercentage(attendancePresent, attendanceStrength);
  const overallPass = passCount > 0 ? Number((passSum / passCount).toFixed(1)) : null;
  const pctBelow75 = below75Enrolled > 0 ? Number(((totalBelow75 / below75Enrolled) * 100).toFixed(1)) : null;
  const hoursPct = plannedTotalHrs > 0 ? Math.round((deliveredTotalHrs / plannedTotalHrs) * 100) : null;

  // Section 3: Learners needing attention
  const learnersNeedingAttention = [];
  for (const s of sessions) {
    if (Array.isArray(s.flagged_learners)) {
      for (const fl of s.flagged_learners) {
        learnersNeedingAttention.push({
          rollNo: fl.rollNo || fl.roll_no || '',
          classId: getClassId(s),
          slotSection: s.slot_section || 'N/A',
          concern: fl.concern || 'Not entered',
          actionTaken: fl.actionTaken || fl.action || 'Not entered',
        });
      }
    }
  }

  // Only Session 3 may provide the next-week plan for its class.
  const nextWeekRows = [...byClassMap.keys()].map((classId) => {
    const classSessions = sessions.filter((s) => getClassId(s) === classId);
    const sessionThree = classSessions
      .filter((s) => Number(s.session_number) === 3)
      .sort((a, b) => `${normalizeDateStr(a.session_date)} ${a.start_time}`.localeCompare(`${normalizeDateStr(b.session_date)} ${b.start_time}`))
      .slice(-1)[0];
    const hrs = Number(
      classSessions.reduce((sum, s) => sum + Number(s.duration_minutes || 0) / 60, 0).toFixed(1)
    );
    return {
      classId,
      slotSection: sessionThree?.slot_section || 'N/A',
      topicsToCover: sessionThree?.next_week_plan || 'Not entered.',
      plannedHrs: hrs,
    };
  });

  const helpNeeded =
    sessions.map((s) => s.support_needed || s.blockers).filter(Boolean).join(' | ') ||
    'No support notes entered.';

  return {
    meta: {
      trainerName: trainer.name,
      track,
      universityAndProgram: program,
      week: weekLabel || sessions[0]?.week_label || '',
      reportingPeriod: formatFullDateRange(startDate, endDate),
    },
    atAGlance: {
      hoursPct,
      deliveredHrs: Number(deliveredTotalHrs.toFixed(1)),
      plannedHrs: Number(plannedTotalHrs.toFixed(1)),
      attendanceAvg: overallAtt !== null ? `${overallAtt}%` : 'N/A',
      attendanceNum: overallAtt,
      passRateAvg: overallPass !== null ? `${overallPass}%` : 'N/A',
      passRateNum: overallPass,
      learnersAttentionPct: pctBelow75 !== null ? `${pctBelow75}%` : 'N/A',
      learnersAttentionNum: pctBelow75,
    },
    hoursRows: sessionRows,
    classRows,
    overallStudents: {
      enrolled: totalEnrolled || 'N/A',
      avgAttendancePct: overallAtt !== null ? `${overallAtt}%` : 'N/A',
      learnersBelow75: totalEnrolled > 0 ? totalBelow75 : 'N/A',
      passPct: overallPass !== null ? `${overallPass}%` : 'N/A',
      remarks: attendanceStrength > 0
        ? 'Calculated from students present ÷ class strength across reported sessions'
        : 'No attendance counts recorded',
    },
    learnersNeedingAttention,
    nextWeekRows,
    nextWeekTotalHrs: Number(nextWeekRows.reduce((s, r) => s + Number(r.plannedHrs || 0), 0).toFixed(1)),
    anythingWeShouldKnow: helpNeeded,
  };
}

export function mergeSavedTrainerReport(generated, saved, sessions) {
  if (!saved || typeof saved !== 'object') return generated;

  const savedHours = new Map((Array.isArray(saved.hoursRows) ? saved.hoursRows : []).map((row) => [row.id, row]));
  const savedLearners = new Map(
    (Array.isArray(saved.learnersNeedingAttention) ? saved.learnersNeedingAttention : []).map((row) => [row.rollNo, row])
  );
  const savedClassRows = Array.isArray(saved.classRows) ? saved.classRows : [];

  const classRows = generated.classRows.map((row) => {
    const batchCodes = new Set(
      sessions
        .filter((session) => String(session.class_id || '').trim() === row.classId)
        .map((session) => session.batch_code)
    );
    const previous = savedClassRows.find(
      (item) => item.classId === row.classId || item.classCode === row.classId || batchCodes.has(item.classCode)
    );
    return { ...row, remarks: previous?.remarks ?? row.remarks };
  });

  const learnersNeedingAttention = generated.learnersNeedingAttention.map((row) => {
    const previous = savedLearners.get(row.rollNo);
    return previous
      ? { ...row, concern: previous.concern ?? row.concern, actionTaken: previous.actionTaken ?? row.actionTaken }
      : row;
  });
  const reportedRollNumbers = new Set(learnersNeedingAttention.map((row) => row.rollNo));
  for (const previous of Array.isArray(saved.learnersNeedingAttention) ? saved.learnersNeedingAttention : []) {
    if (previous.rollNo && !reportedRollNumbers.has(previous.rollNo)) {
      learnersNeedingAttention.push({
        rollNo: previous.rollNo,
        classId: 'N/A',
        slotSection: 'N/A',
        concern: previous.concern || 'Not entered',
        actionTaken: previous.actionTaken || 'Not entered',
      });
    }
  }

  return {
    ...generated,
    meta: { ...generated.meta, ...(saved.meta || {}) },
    hoursRows: generated.hoursRows.map((row) => {
      const previous = savedHours.get(row.id);
      return previous
        ? { ...row, topicCovered: previous.topicCovered ?? row.topicCovered, reasonIfDifferent: previous.reasonIfDifferent ?? row.reasonIfDifferent }
        : row;
    }),
    classRows,
    learnersNeedingAttention,
    anythingWeShouldKnow: saved.anythingWeShouldKnow ?? generated.anythingWeShouldKnow,
  };
}

// GET /api/training/weekly-report
router.get('/weekly-report', async (req, res) => {
  try {
    const { startDate, endDate, trainerId, weekLabel = 'Current Week' } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required.' });
    }

    const targetTrainerId =
      isPrivilegedRole(req.user.role) && trainerId && trainerId !== 'all' ? trainerId : req.user.id;

    const [trainerRes, sessionsRes, plannerRes, savedRes] = await Promise.all([
      query(`SELECT id, name, email, specialty FROM users WHERE id = $1`, [targetTrainerId]),
      query(
        `SELECT * FROM training_sessions
         WHERE trainer_id = $1 AND session_date >= $2::date AND session_date <= $3::date
         ORDER BY session_date ASC, start_time ASC`,
        [targetTrainerId, startDate, endDate]
      ),
      query(
        `SELECT * FROM program_planner
         WHERE end_date >= $1::date AND start_date <= $2::date
         ORDER BY start_date ASC, session_number ASC`,
        [startDate, endDate]
      ),
      query(
        `SELECT * FROM weekly_reports
         WHERE report_type = 'trainer' AND trainer_id = $1 AND start_date = $2::date AND end_date = $3::date
         ORDER BY updated_at DESC LIMIT 1`,
        [targetTrainerId, startDate, endDate]
      ),
    ]);

    if (trainerRes.rowCount === 0) return res.status(404).json({ error: 'Trainer not found.' });

    const generated = computeTrainerReportPayload({
      trainer: trainerRes.rows[0],
      sessions: sessionsRes.rows,
      plannerRows: plannerRes.rows,
      startDate,
      endDate,
      weekLabel,
    });

    res.json({
      generated,
      saved: savedRes.rows[0] || null,
      report: mergeSavedTrainerReport(generated, savedRes.rows[0]?.payload, sessionsRes.rows),
    });
  } catch (err) {
    console.error('[Training] Weekly report error:', err);
    res.status(500).json({ error: 'Failed to generate weekly report.' });
  }
});

// PUT /api/training/weekly-report - Save edited Weekly Report
router.put('/weekly-report', async (req, res) => {
  try {
    const { startDate, endDate, trainerId, weekLabel = 'Week', payload } = req.body || {};
    if (!startDate || !endDate || !payload) {
      return res.status(400).json({ error: 'startDate, endDate, and payload are required.' });
    }
    const targetTrainerId = isPrivilegedRole(req.user.role) && trainerId ? trainerId : req.user.id;

    const existing = await query(
      `SELECT id FROM weekly_reports WHERE report_type = 'trainer' AND trainer_id = $1 AND start_date = $2::date AND end_date = $3::date`,
      [targetTrainerId, startDate, endDate]
    );

    let row;
    if (existing.rowCount > 0) {
      const upd = await query(
        `UPDATE weekly_reports SET payload = $1::jsonb, week_label = $2, updated_by = $3, updated_at = NOW() WHERE id = $4 RETURNING *`,
        [JSON.stringify(payload), weekLabel, req.user.id, existing.rows[0].id]
      );
      row = upd.rows[0];
    } else {
      const ins = await query(
        `INSERT INTO weekly_reports (report_type, trainer_id, week_label, start_date, end_date, payload, created_by, updated_by)
         VALUES ('trainer', $1, $2, $3::date, $4::date, $5::jsonb, $6, $6) RETURNING *`,
        [targetTrainerId, weekLabel, startDate, endDate, JSON.stringify(payload), req.user.id]
      );
      row = ins.rows[0];
    }

    res.json({ saved: row, report: row.payload });
  } catch (err) {
    console.error('[Training] Save weekly report error:', err);
    res.status(500).json({ error: 'Failed to save weekly report.' });
  }
});

// GET /api/training/weekly-team-report (SUPER ADMIN ONLY)
router.get('/weekly-team-report', requireRole('super_admin'), async (req, res) => {
  try {
    const { startDate, endDate, weekLabel = 'Current Week' } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required.' });
    }

    const [sessionsRes, plannerRes, savedRes] = await Promise.all([
      query(
        `SELECT ts.*, u.name AS trainer_name, u.email AS trainer_email
         FROM training_sessions ts
         JOIN users u ON u.id = ts.trainer_id
         WHERE ts.session_date >= $1::date AND ts.session_date <= $2::date
         ORDER BY u.name ASC, ts.session_date ASC, ts.start_time ASC`,
        [startDate, endDate]
      ),
      query(
        `SELECT * FROM program_planner
         WHERE end_date >= $1::date AND start_date <= $2::date
         ORDER BY start_date ASC, session_number ASC`,
        [startDate, endDate]
      ),
      query(
        `SELECT * FROM weekly_reports
         WHERE report_type = 'team' AND start_date = $1::date AND end_date = $2::date
         ORDER BY updated_at DESC LIMIT 1`,
        [startDate, endDate]
      ),
    ]);

    const sessions = sessionsRes.rows;
    const plannerRows = plannerRes.rows;

    // Group sessions by trainer
    const byTrainer = new Map();
    for (const s of sessions) {
      if (!byTrainer.has(s.trainer_id)) {
        byTrainer.set(s.trainer_id, {
          trainerId: s.trainer_id,
          trainerName: s.trainer_name,
          sessions: [],
        });
      }
      byTrainer.get(s.trainer_id).sessions.push(s);
    }

    const trainerList = [...byTrainer.values()];

    // 0. This week at a glance
    let teamClassesTotal = 0;
    let teamSessionsTotal = 0;
    let teamPlannedTotal = 0;
    let teamDeliveredTotal = 0;

    const atAGlance = trainerList.map((t) => {
      const uniqueClasses = new Set(t.sessions.map((s) => String(s.class_id || '').trim()).filter(Boolean));
      const planned = Number(t.sessions.reduce((sum, s) => sum + Number(s.duration_minutes || 0) / 60, 0).toFixed(1));
      const delivered = Number(
        t.sessions
          .filter((s) => s.reported_at || s.status === 'reported')
          .reduce((sum, s) => sum + Number(s.actual_minutes || 0) / 60, 0)
          .toFixed(1)
      );
      teamClassesTotal += uniqueClasses.size;
      teamSessionsTotal += t.sessions.length;
      teamPlannedTotal += planned;
      teamDeliveredTotal += delivered;
      return {
        trainerId: t.trainerId,
        trainer: t.trainerName,
        classesHandled: uniqueClasses.size,
        sessions: t.sessions.length,
        plannedHrs: planned,
        deliveredHrs: delivered,
      };
    });

    // 1. Trainer and class allocation
    const allocations = [];
    for (const t of trainerList) {
      const classMap = new Map();
      for (const s of t.sessions) {
        const classId = String(s.class_id || '').trim() || 'N/A';
        const slot = s.slot_section || 'N/A';
        const key = `${classId}\u0000${slot}`;
        if (!classMap.has(key)) classMap.set(key, { classId, slot, sessions: [] });
        classMap.get(key).sessions.push(s);
      }
      for (const { classId, slot, sessions: cSessions } of classMap.values()) {
        const hrs = Number(cSessions.reduce((sum, s) => sum + Number(s.duration_minutes || 0) / 60, 0).toFixed(1));
        allocations.push({
          trainer: t.trainerName,
          classId,
          slot,
          sessions: cSessions.length,
          hours: hrs,
        });
      }
    }

    // 2. Topics covered this week
    const weekPlan = plannerRows.map((p) => ({
      sessionLabel: `Session ${p.session_number}`,
      topicArea: p.topic_area || `Session ${p.session_number}`,
      topicsToCover: p.topics_to_cover,
    }));

    const trainerBreakdowns = trainerList.map((t) => {
      const classMap = new Map();
      for (const s of t.sessions) {
        const classId = String(s.class_id || '').trim() || 'N/A';
        const slot = s.slot_section || 'N/A';
        const key = `${classId}\u0000${slot}`;
        if (!classMap.has(key)) classMap.set(key, { classId, slot, sessions: [] });
        classMap.get(key).sessions.push(s);
      }
      const rows = [...classMap.values()].map(({ classId, slot, sessions: cSessions }) => {
        const covered = [...new Set(cSessions.filter((s) => s.reported_at || s.status === 'reported').map((s) => s.topics_covered).filter(Boolean))].join('; ') || 'Pending report';
        const notCovered = [...new Set(cSessions.map((s) => s.topics_not_covered || s.reason_if_different).filter(Boolean))].join('; ') || '—';
        const deliveredHrs = Number(
          cSessions
            .filter((s) => s.reported_at || s.status === 'reported')
            .reduce((sum, s) => sum + Number(s.actual_minutes || 0) / 60, 0)
            .toFixed(1)
        );
        return { classId, slot, coveredThisWeek: covered, notCovered, deliveredHrs };
      });
      return {
        trainer: t.trainerName,
        classCount: new Set([...classMap.values()].map((item) => item.classId)).size,
        rows,
      };
    });

    // 3. Trainer comparison matrix across planner topic areas
    const topicAreas =
      plannerRows.length > 0
        ? plannerRows.map((p) => ({
            area: p.topic_area || `Session ${p.session_number}`,
            keywords: String(p.topics_to_cover || p.topic_area || '')
              .toLowerCase()
              .split(/[\s,;()]+/)
              .filter((w) => w.length >= 4),
          }))
        : [];

    const trainerComparison = topicAreas.map((ta) => {
      const cells = {};
      for (const t of trainerList) {
        const totalClasses = new Set(t.sessions.map((s) => String(s.class_id || '').trim()).filter(Boolean)).size;
        const reportedSessions = t.sessions.filter((s) => s.reported_at || s.status === 'reported');
        if (reportedSessions.length === 0) {
          cells[t.trainerName] = { status: 'grey', text: 'Not reported yet' };
          continue;
        }
        const matchedClasses = new Set(
          reportedSessions
            .filter((s) => {
              const txt = `${s.topics_covered || ''} ${s.report_summary || ''}`.toLowerCase();
              return ta.keywords.length === 0 || ta.keywords.some((kw) => txt.includes(kw));
            })
            .map((s) => String(s.class_id || '').trim())
            .filter(Boolean)
        );
        const count = matchedClasses.size;
        if (count >= totalClasses && totalClasses > 0) {
          cells[t.trainerName] = { status: 'green', text: `Covered in ${count} of ${totalClasses} classes` };
        } else if (count > 0) {
          cells[t.trainerName] = { status: 'amber', text: `Covered in ${count} of ${totalClasses} classes` };
        } else {
          cells[t.trainerName] = { status: 'red', text: `Not covered in ${totalClasses} classes` };
        }
      }
      return { topicArea: ta.area, cells };
    });

    // 4. Attendance & Learners needing attention
    let teamEnrolled = 0;
    let teamAttendancePresent = 0;
    let teamAttendanceStrength = 0;
    let teamBelow75 = 0;
    const learnersToFollowUp = [];

    const attendanceSummary = trainerList.map((t) => {
      const classMaxEnrolled = new Map();
      const classAttendance = new Map();
      const classBelow = new Map();

      for (const s of t.sessions) {
        if (s.students_total) {
          const classId = String(s.class_id || '').trim() || 'N/A';
          classMaxEnrolled.set(classId, Math.max(classMaxEnrolled.get(classId) || 0, Number(s.students_total)));
        }
        if (calculateAttendancePercentage(s.students_present, s.students_total) !== null) {
          const classId = String(s.class_id || '').trim() || 'N/A';
          if (!classAttendance.has(classId)) {
            classAttendance.set(classId, { present: 0, strength: 0 });
          }
          const attendance = classAttendance.get(classId);
          attendance.present += Number(s.students_present);
          attendance.strength += Number(s.students_total);
        }
        if (s.learners_below_75 !== null && s.learners_below_75 !== undefined) {
          const classId = String(s.class_id || '').trim() || 'N/A';
          classBelow.set(classId, Math.max(classBelow.get(classId) || 0, Number(s.learners_below_75)));
        }
        if (Array.isArray(s.flagged_learners)) {
          for (const fl of s.flagged_learners) {
            learnersToFollowUp.push({
              trainer: t.trainerName,
              classId: String(s.class_id || '').trim() || 'N/A',
              slot: s.slot_section || 'N/A',
              rollNo: fl.rollNo || fl.roll_no || '',
              concern: fl.concern || 'Attendance concern',
            });
          }
        }
      }

      const enrolled = [...classMaxEnrolled.values()].reduce((a, b) => a + b, 0);
      const below75 = [...classBelow.values()].reduce((a, b) => a + b, 0);
      const attendancePresent = [...classAttendance.values()].reduce((sum, item) => sum + item.present, 0);
      const attendanceStrength = [...classAttendance.values()].reduce((sum, item) => sum + item.strength, 0);
      const avgAtt = calculateAttendancePercentage(attendancePresent, attendanceStrength);
      const pctBelow = enrolled > 0 ? Number(((below75 / enrolled) * 100).toFixed(1)) : null;

      teamEnrolled += enrolled;
      teamAttendancePresent += attendancePresent;
      teamAttendanceStrength += attendanceStrength;
      teamBelow75 += below75;

      return {
        trainer: t.trainerName,
        enrolled: enrolled || 0,
        avgAttendancePct: avgAtt,
        learnersBelow75: below75,
        pctBelow75: pctBelow,
      };
    });

    const teamAvgAtt = calculateAttendancePercentage(teamAttendancePresent, teamAttendanceStrength);
    const teamPctBelow = teamEnrolled > 0 ? Number(((teamBelow75 / teamEnrolled) * 100).toFixed(1)) : null;

    // 5. Next week plan and carry-over
    const nextWeekPlanRows = trainerList.map((t) => {
      const carry = [...new Set(t.sessions.map((s) => s.topics_not_covered).filter(Boolean))].join('; ') || 'Continue planned curriculum';
      const nextWeekPlan = [...new Set(
        t.sessions.filter((s) => Number(s.session_number) === 3).map((s) => s.next_week_plan).filter(Boolean)
      )].join('; ') || 'Not entered';
      const notes = [...new Set(t.sessions.map((s) => s.support_needed || s.blockers).filter(Boolean))].join('; ') || 'No support notes entered';
      const plannedHrs = Number(t.sessions.reduce((sum, s) => sum + Number(s.duration_minutes || 0) / 60, 0).toFixed(1));
      return {
        trainer: t.trainerName,
        carryOver: carry,
        nextWeekPlan,
        notesSupport: notes,
        plannedHrs,
      };
    });

    const generated = {
      meta: {
        preparedBy: req.user.name,
        track: sessions[0]?.course_name || plannerRows[0]?.track_name || '',
        universityAndProgram: sessions[0]?.program_name || plannerRows[0]?.program_name || '',
        week: weekLabel,
        reportingPeriod: formatFullDateRange(startDate, endDate),
      },
      atAGlance,
      teamTotal: {
        classesHandled: teamClassesTotal,
        sessions: teamSessionsTotal,
        plannedHrs: Number(teamPlannedTotal.toFixed(1)),
        deliveredHrs: Number(teamDeliveredTotal.toFixed(1)),
      },
      allocations,
      weekPlan,
      trainerBreakdowns,
      trainerComparison,
      trainerNames: trainerList.map((t) => t.trainerName),
      attendanceSummary,
      attendanceTeamTotal: {
        enrolled: teamEnrolled,
        avgAttendancePct: teamAvgAtt,
        learnersBelow75: teamBelow75,
        pctBelow75: teamPctBelow,
      },
      learnersToFollowUp,
      nextWeekPlanRows,
    };

    const savedPayload = savedRes.rows[0]?.payload;
    const savedBreakdowns = new Map((savedPayload?.trainerBreakdowns || []).map((item) => [item.trainer, item]));
    const savedNextWeekRows = new Map((savedPayload?.nextWeekPlanRows || []).map((item) => [item.trainer, item]));
    const report = savedPayload && typeof savedPayload === 'object'
      ? {
          ...generated,
          meta: { ...generated.meta, ...(savedPayload.meta || {}) },
          trainerBreakdowns: generated.trainerBreakdowns.map((trainer) => {
            const previous = savedBreakdowns.get(trainer.trainer);
            return {
              ...trainer,
              rows: trainer.rows.map((row) => {
                const oldRow = (Array.isArray(previous?.rows) ? previous.rows : []).find(
                  (item) => item.classId === row.classId && item.slot === row.slot ||
                    item.slot === undefined && String(item.slots || '').split(' + ').includes(row.slot)
                );
                return oldRow
                  ? { ...row, coveredThisWeek: oldRow.coveredThisWeek ?? row.coveredThisWeek, notCovered: oldRow.notCovered ?? row.notCovered }
                  : row;
              }),
            };
          }),
          nextWeekPlanRows: generated.nextWeekPlanRows.map((row) => {
            const previous = savedNextWeekRows.get(row.trainer);
            return previous
              ? { ...row, carryOver: previous.carryOver ?? row.carryOver, notesSupport: previous.notesSupport ?? row.notesSupport }
              : row;
          }),
        }
      : generated;

    res.json({
      generated,
      saved: savedRes.rows[0] || null,
      report,
    });
  } catch (err) {
    console.error('[Training] Team weekly report error:', err);
    res.status(500).json({ error: 'Failed to generate team weekly report.' });
  }
});

// PUT /api/training/weekly-team-report (SUPER ADMIN ONLY)
router.put('/weekly-team-report', requireRole('super_admin'), async (req, res) => {
  try {
    const { startDate, endDate, weekLabel = 'Week', payload } = req.body || {};
    if (!startDate || !endDate || !payload) {
      return res.status(400).json({ error: 'startDate, endDate, and payload are required.' });
    }

    const existing = await query(
      `SELECT id FROM weekly_reports WHERE report_type = 'team' AND start_date = $1::date AND end_date = $2::date`,
      [startDate, endDate]
    );

    let row;
    if (existing.rowCount > 0) {
      const upd = await query(
        `UPDATE weekly_reports SET payload = $1::jsonb, week_label = $2, updated_by = $3, updated_at = NOW() WHERE id = $4 RETURNING *`,
        [JSON.stringify(payload), weekLabel, req.user.id, existing.rows[0].id]
      );
      row = upd.rows[0];
    } else {
      const ins = await query(
        `INSERT INTO weekly_reports (report_type, trainer_id, week_label, start_date, end_date, payload, created_by, updated_by)
         VALUES ('team', NULL, $1, $2::date, $3::date, $4::jsonb, $5, $5) RETURNING *`,
        [weekLabel, startDate, endDate, JSON.stringify(payload), req.user.id]
      );
      row = ins.rows[0];
    }

    res.json({ saved: row, report: row.payload });
  } catch (err) {
    console.error('[Training] Save team report error:', err);
    res.status(500).json({ error: 'Failed to save team weekly report.' });
  }
});

export default router;
