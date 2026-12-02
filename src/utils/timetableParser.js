import * as XLSX from 'xlsx';

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export function cleanTimeLabel(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[–—]/g, '-');
}

export function normalizeTime24(part) {
  const raw = String(part ?? '')
    .trim()
    .replace('.', ':');
  const [hStr, mStr] = raw.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr || '0', 10);
  if (Number.isNaN(h) || h < 0 || h > 23 || Number.isNaN(m) || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(Number.isNaN(m) ? 0 : m).padStart(2, '0')}`;
}

export function splitTimeRange(timeHeader) {
  const clean = cleanTimeLabel(timeHeader);
  const parts = clean.split('-').map((p) => p.trim());
  const startTime = normalizeTime24(parts[0] || '');
  const endTime = normalizeTime24(parts[1] || '');
  if (parts.length !== 2 || !startTime || !endTime) {
    throw new Error(`Invalid timetable time range: "${clean}".`);
  }
  const startHour = parseInt(startTime.split(':')[0], 10);
  const period = startHour < 15 ? 'Forenoon' : 'Evening';

  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) throw new Error(`End time must be after start time: "${clean}".`);
  const durationMinutes = diff;

  return {
    timeLabel: clean,
    startTime,
    endTime,
    period,
    durationMinutes,
  };
}

export function parseTimetableCell(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  const lines = raw
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const slot = lines[0] || '';
  if (!/^[A-Za-z]\d{2}$/.test(slot)) {
    return null;
  }
  const getField = (label) => {
    const regex = new RegExp(`^${label}\\s*:`, 'i');
    const line = lines.find((x) => regex.test(x));
    return line ? line.split(':').slice(1).join(':').trim() : '';
  };

  let classId = getField('Class ID');
  let venue = getField('Venue');

  // Fallback regex in case Class ID is inline
  if (!classId) {
    const m = raw.match(/Class\s*ID\s*[:\-]\s*([A-Za-z0-9_-]+)/i);
    if (m) classId = m[1];
  }
  if (!venue) {
    const m = raw.match(/Venue\s*[:\-]\s*([^\n]+)/i);
    if (m) venue = m[1].trim();
  }

  if (!slot || (!classId && lines.length === 1 && slot.length > 24)) {
    return null;
  }

  return {
    slotSection: slot.toUpperCase(),
    classId: classId || '',
    venue: venue || '',
    raw,
  };
}

function extractTrainerHeading(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  // Matches: "Sai Deepak D Y (DAA-T01) – Section-wise Timetable"
  const match = raw.match(/^(.+?)\s*\(([A-Za-z0-9_-]+)\)\s*[–—-]/);
  if (match) {
    return {
      trainerName: match[1].trim(),
      trainerCode: match[2].trim(),
    };
  }
  return null;
}

function parseRowsForTimetableBlocks(rows, fallbackTrainerName = '', fallbackTrainerCode = '') {
  const blocks = [];
  let ignoredSlotCells = 0;
  let i = 0;

  while (i < rows.length) {
    const firstCell = String(rows[i]?.[0] ?? '').trim();
    const heading = extractTrainerHeading(firstCell);

    if (heading || firstCell.toLowerCase() === 'day / time') {
      let trainerName = heading?.trainerName || fallbackTrainerName || '';
      let trainerCode = heading?.trainerCode || fallbackTrainerCode || '';
      let institution = '';
      let programName = '';
      let courseName = '';

      // Scan ahead for metadata & "Day / Time" row
      let headerIdx = firstCell.toLowerCase() === 'day / time' ? i : -1;
      if (headerIdx === -1) {
        for (let k = i + 1; k < Math.min(i + 6, rows.length); k++) {
          const c0 = String(rows[k]?.[0] ?? '').trim();
          if (c0.toLowerCase() === 'day / time') {
            headerIdx = k;
            break;
          }
          if (c0.includes('|')) {
            const parts = c0.split('|').map((p) => p.trim());
            if (parts[0]) {
              programName = parts[0];
              institution = parts[0].split(/[–—]/)[0].trim();
            }
            if (parts[1]) courseName = parts[1];
          }
        }
      }

      if (headerIdx !== -1) {
        const headerRow = rows[headerIdx];
        const sessions = [];
        let cursor = headerIdx + 1;

        while (cursor < rows.length) {
          const row = rows[cursor];
          const dayCell = String(row?.[0] ?? '').trim();
          const lower = dayCell.toLowerCase();

          if (extractTrainerHeading(dayCell) || lower === 'day / time') {
            break;
          }

          if (WEEKDAYS.includes(lower)) {
            const weekday = dayCell.charAt(0).toUpperCase() + dayCell.slice(1).toLowerCase();
            for (let col = 1; col < headerRow.length; col++) {
              const headerTime = String(headerRow[col] ?? '').trim();
              if (!headerTime) continue;
              const cell = parseTimetableCell(row[col]);
              if (!cell) {
                if (String(row[col] ?? '').trim()) ignoredSlotCells += 1;
                continue;
              }
              const timeMeta = splitTimeRange(headerTime);
              sessions.push({
                trainerName,
                trainerCode,
                programName,
                institution,
                courseName,
                weekday,
                ...timeMeta,
                ...cell,
              });
            }
          }
          cursor++;
        }

        if (sessions.length > 0) {
          blocks.push({
            trainerName,
            trainerCode,
            programName,
            institution,
            courseName,
            sessions,
          });
        }
        i = cursor;
        continue;
      }
    }
    i++;
  }

  return { blocks, ignoredSlotCells };
}

export async function parseTimetableFile(file) {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const allBlocks = [];
  let ignoredSlotCells = 0;

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    // Extract trainer from sheet name e.g. "DAA-T01 Sai Deepak D Y"
    const codeMatch = sheetName.match(/^(DAA-T\d+)\s*(.*)$/i);
    const fallbackCode = codeMatch ? codeMatch[1] : '';
    const fallbackName = codeMatch ? codeMatch[2].trim() : sheetName;
    const { blocks: sheetBlocks, ignoredSlotCells: ignored } = parseRowsForTimetableBlocks(rows, fallbackName, fallbackCode);
    allBlocks.push(...sheetBlocks);
    ignoredSlotCells += ignored;
  }

  return {
    fileName: file.name,
    sheetCount: workbook.SheetNames.length,
    trainers: allBlocks,
    ignoredSlotCells,
  };
}

export async function parseAssessmentFile(file) {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });

  let totalStudents = 0;
  let completedCount = 0;
  let notCompletedCount = 0;
  let totalScoreSum = 0;
  let totalPctSum = 0;
  const deptBreakdown = {};
  const completedRows = [];

  for (const r of rows) {
    const email = String(r.Email || r.email || '').trim();
    const status = String(r['Test Status'] || r.status || '').trim();
    if (!email && !status) continue;

    totalStudents++;
    const dept = String(r.Department || 'OTHER').trim() || 'OTHER';
    if (!deptBreakdown[dept]) {
      deptBreakdown[dept] = { total: 0, completed: 0 };
    }
    deptBreakdown[dept].total += 1;

    if (status.toLowerCase() === 'completed') {
      completedCount++;
      deptBreakdown[dept].completed += 1;
      const obtained = parseFloat(r['Total Obtained'] ?? r.Obtained ?? 0) || 0;
      const pct = parseFloat(r['Total Percentage'] ?? r.Percentage ?? 0) || 0;
      totalScoreSum += obtained;
      totalPctSum += pct;
      completedRows.push({
        name: String(r.Name || email).trim(),
        rollNumber: String(r['Roll Number'] || '').trim(),
        department: dept,
        obtained,
        percentage: pct,
      });
    } else {
      notCompletedCount++;
    }
  }

  completedRows.sort((a, b) => b.percentage - a.percentage);

  return {
    uploadName: file.name,
    totalStudents,
    completedCount,
    notCompletedCount,
    avgScore: completedCount > 0 ? Number((totalScoreSum / completedCount).toFixed(2)) : 0,
    avgPercentage: completedCount > 0 ? Number((totalPctSum / completedCount).toFixed(2)) : 0,
    deptBreakdown,
    topPerformers: completedRows.slice(0, 5),
  };
}

function normalizeSpreadsheetDate(val) {
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (!Number.isNaN(d.getTime())) {
    return d.toISOString().slice(0, 10);
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const m = str.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (m) {
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

function parsePlannerRows(rows) {
  return rows
    .map((r) => {
      const lowerMap = {};
      Object.entries(r).forEach(([k, v]) => {
        lowerMap[k.trim().toLowerCase()] = v;
      });
      const topicsToCover = String(
        lowerMap['topics to cover'] ||
          lowerMap['topics'] ||
          lowerMap['topics planned'] ||
          lowerMap['plan'] ||
          lowerMap['syllabus'] ||
          ''
      ).trim();
      if (!topicsToCover) return null;

      const weekRaw = String(lowerMap['week'] || lowerMap['week label'] || '').trim();
      const weekNumMatch = weekRaw.match(/\d+/);
      const weekNumber = Number(lowerMap['week number'] || (weekNumMatch ? weekNumMatch[0] : 0));
      const sessionRaw = String(lowerMap['session'] || lowerMap['session number'] || '').trim();
      const sessionNumMatch = sessionRaw.match(/\d+/);
      const sessionNumber = Number(sessionNumMatch ? sessionNumMatch[0] : 0);

      const sessionDate = normalizeSpreadsheetDate(lowerMap['date'] || lowerMap['session date']);
      const startDate = normalizeSpreadsheetDate(lowerMap['start date'] || lowerMap['week start']) || sessionDate;
      const endDate = normalizeSpreadsheetDate(lowerMap['end date'] || lowerMap['week end']) || sessionDate || startDate;

      if (!startDate || !topicsToCover || !weekNumber || !sessionNumber) return null;

      return {
        weekLabel: /^week\b/i.test(weekRaw) ? weekRaw : `Week ${weekNumber}`,
        weekNumber,
        startDate,
        endDate,
        sessionNumber,
        sessionDate: sessionDate || null,
        weekday: String(lowerMap['day'] || lowerMap['weekday'] || '').trim(),
        topicArea: String(lowerMap['topic area'] || lowerMap['module'] || '').trim(),
        topicsToCover,
        nextWeekTopics: String(lowerMap['next week topics'] || lowerMap['next week'] || '').trim(),
        plannedHours: Number(lowerMap['planned hrs'] || lowerMap['planned hours'] || lowerMap['hours'] || 0),
        batchCode: String(lowerMap['batch'] || lowerMap['batch code'] || lowerMap['class id'] || '').trim(),
      };
    })
    .filter(Boolean);
}

export async function parsePlannerFile(file) {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const entries = [];
  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
    entries.push(...parsePlannerRows(rows));
  }
  return { fileName: file.name, entries };
}

export function formatPlanOfExecution(session, fallbackTrainerName = '') {
  const dateStr = session.session_date
    ? (() => {
        const [y, m, d] = String(session.session_date).slice(0, 10).split('-');
        return `${d}/${m}/${y}`;
      })()
    : '';
  const venueLine = session.venue ? `\nVenue: ${session.venue}` : '';
  const topics = session.plan_topics || session.plan_module || 'TBD';
  const portal = session.portal_exercise_status || 'Yes';

  return `Plan of Execution

Trainer Name: ${session.trainer_name || fallbackTrainerName}
Date of Class: ${dateStr}
Day: ${session.weekday || ''}

${session.period || 'Forenoon'}: ${session.time_label || `${session.start_time} - ${session.end_time}`}
Slot: ${session.slot_section}${venueLine}
Class ID: ${session.class_id || 'N/A'}
Topics Planned: ${topics}
Portal Exercise Status (Trainer Practice): ${portal}`;
}

export const SAMPLE_VIT_TIMETABLE_CSV = `Sai Deepak D Y (DAA-T01) – Section-wise Timetable,,,,,,,
VIT Bhopal – Winter 2026-27 | CSD3009 – Data Structures and Analysis of Algorithms | Batches: 4,,,,,,,
,,,,,,,
Day / Time,8.30 - 10.00,10.05 - 11.35,11.40 - 13.10,13.15 - 14.45,14.50 - 16.20,16.25 - 17.55,18.00 - 19.30
Monday,,,,"A1
Class ID : 878",,,"A4
Class ID : 870"
Tuesday,,"A3
Class ID : 880","A4
Class ID : 870",,,,"A2
Class ID : 873"
Wednesday,,,,"A1
Class ID : 878",,"A2
Class ID : 873",
Thursday,,"A3
Class ID : 880","A4
Class ID : 870",,,,
Friday,,,,"A1
Class ID : 878","A3
Class ID : 880",,"A2
Class ID : 873"
,,,,,,,
Mohit (DAA-T02) – Section-wise Timetable,,,,,,,
VIT Bhopal – Winter 2026-27 | CSD3009 – Data Structures and Analysis of Algorithms | Batches: 5,,,,,,,
,,,,,,,
Day / Time,8.30 - 10.00,10.05 - 11.35,11.40 - 13.10,13.15 - 14.45,14.50 - 16.20,16.25 - 17.55,18.00 - 19.30
Monday,"B1
Class ID : 864","B3
Class ID : 865",,"B2
Class ID : 867",,"B4
Class ID : 872",
Tuesday,,,,,"B4
Class ID : 872",,"B5
Class ID : 884"
Wednesday,"B1
Class ID : 864","B3
Class ID : 865",,"B2
Class ID : 867",,"B5
Class ID : 884",
Thursday,,,,,,"B4
Class ID : 872",
Friday,"B1
Class ID : 864","B3
Class ID : 865",,"B2
Class ID : 867",,,"B5
Class ID : 884"
,,,,,,,
Shree Varsha AN (DAA-T03) – Section-wise Timetable,,,,,,,
VIT Bhopal – Winter 2026-27 | CSD3009 – Data Structures and Analysis of Algorithms | Batches: 5,,,,,,,
,,,,,,,
Day / Time,8.30 - 10.00,10.05 - 11.35,11.40 - 13.10,13.15 - 14.45,14.50 - 16.20,16.25 - 17.55,18.00 - 19.30
Monday,,,"C4
Class ID : 866",,"C1
Class ID : 868",,
Tuesday,"C1
Class ID : 868","C5
Class ID : 869",,"C3
Class ID : 871",,"C2
Class ID : 874",
Wednesday,,,"C4
Class ID : 866",,"C3
Class ID : 871",,"C2
Class ID : 874"
Thursday,"C1
Class ID : 868","C5
Class ID : 869",,,,,"C2
Class ID : 874"
Friday,,,"C4
Class ID : 866",,"C5
Class ID : 869","C3
Class ID : 871",
,,,,,,,
Shaik Aakhib (DAA-T04) – Section-wise Timetable,,,,,,,
VIT Bhopal – Winter 2026-27 | CSD3009 – Data Structures and Analysis of Algorithms | Batches: 5,,,,,,,
,,,,,,,
Day / Time,8.30 - 10.00,10.05 - 11.35,11.40 - 13.10,13.15 - 14.45,14.50 - 16.20,16.25 - 17.55,18.00 - 19.30
Monday,"D1
Class ID : 875","D3
Class ID : 876",,,,,"D5
Class ID : 881"
Tuesday,,"D4
Class ID : 887","D5
Class ID : 881",,,"D2
Class ID : 885",
Wednesday,"D1
Class ID : 875","D3
Class ID : 876",,,,,"D2
Class ID : 885"
Thursday,,"D4
Class ID : 887","D5
Class ID : 881",,,,"D2
Class ID : 885"
Friday,"D1
Class ID : 875","D3
Class ID : 876",,,"D4
Class ID : 887",,
,,,,,,,
Raju (DAA-T05) – Section-wise Timetable,,,,,,,
VIT Bhopal – Winter 2026-27 | CSD3009 – Data Structures and Analysis of Algorithms | Batches: 5,,,,,,,
,,,,,,,
Day / Time,8.30 - 10.00,10.05 - 11.35,11.40 - 13.10,13.15 - 14.45,14.50 - 16.20,16.25 - 17.55,18.00 - 19.30
Monday,"E1
Class ID : 886",,"E5
Class ID : 877",,"E2
Class ID : 879","E4
Class ID : 883",
Tuesday,"E2
Class ID : 879",,,"E3
Class ID : 882","E4
Class ID : 883",,
Wednesday,"E1
Class ID : 886",,"E5
Class ID : 877",,"E3
Class ID : 882",,
Thursday,"E2
Class ID : 879",,,,,"E4
Class ID : 883",
Friday,"E1
Class ID : 886",,"E5
Class ID : 877",,,"E3
Class ID : 882",`;
