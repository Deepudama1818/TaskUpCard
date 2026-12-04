import { useState, useMemo, useEffect } from 'react';
import { X, Upload, FileSpreadsheet, Sparkles, CheckCircle2, Users, CalendarRange, BookOpen } from 'lucide-react';
import { apiRequest } from '../utils/api.js';
import {
  parseTimetableFile,
  parsePlannerFile,
} from '../utils/timetableParser.js';
import { useToast } from '../context/ToastContext.jsx';

export default function TimetableImporterModal({ open, onClose, users = [], onImported, initialTab = 'timetable' }) {
  const { notify } = useToast();
  const assignees = users.filter((u) => ['freelancer', 'internal_trainer', 'project_manager', 'super_admin'].includes(u.role));
  const [tab, setTab] = useState(initialTab); // timetable | planner

  // Timetable state
  const [parsedData, setParsedData] = useState(null);
  const [trainerMap, setTrainerMap] = useState({});
  const [selectedTrainers, setSelectedTrainers] = useState({});
  const [batchCode, setBatchCode] = useState('');
  const [programName, setProgramName] = useState('');
  const [institution, setInstitution] = useState('');
  const [courseName, setCourseName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [replaceExisting, setReplaceExisting] = useState(false);

  // Planner state
  const [parsedPlanner, setParsedPlanner] = useState(null);
  const [replacePlanner, setReplacePlanner] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (open) setReplaceExisting(false);
  }, [open]);

  const loadParsedTimetable = (result) => {
    setParsedData(result);
    const map = {};
    const selected = {};
    result.trainers.forEach((t, idx) => {
      const key = `${t.trainerCode}|${t.trainerName}|${idx}`;
      map[key] = '';
      selected[key] = true;
    });
    setTrainerMap(map);
    setSelectedTrainers(selected);
    if (result.trainers[0]?.programName) setProgramName(result.trainers[0].programName);
    if (result.trainers[0]?.institution) setInstitution(result.trainers[0].institution);
    if (result.trainers[0]?.courseName) setCourseName(result.trainers[0].courseName);
  };

  const handleTimetableFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await parseTimetableFile(file);
      if (!res.trainers.length) {
        notify(
          res.ignoredSlotCells
            ? `No valid timetable slots found. Slot numbers must contain one letter and two digits (for example A12); ${res.ignoredSlotCells} invalid cell(s) were ignored.`
            : 'No timetable blocks detected. Ensure the sheet has a "Day / Time" header row.',
          'error'
        );
        return;
      }
      loadParsedTimetable(res);
      notify(
        `Fetched ${res.trainers.length} trainer timetable(s) from ${file.name}.${res.ignoredSlotCells ? ` Ignored ${res.ignoredSlotCells} cell(s) without a valid A12-style slot number.` : ''}`,
        res.ignoredSlotCells ? 'info' : 'success'
      );
    } catch (err) {
      notify('Unable to parse timetable: ' + err.message, 'error');
    }
  };

  const handlePlannerFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await parsePlannerFile(file);
      if (!res.entries.length) {
        notify('No planner rows detected. Ensure columns include Start Date, Topics to Cover, Week, and Session.', 'error');
        return;
      }
      setParsedPlanner(res);
      notify(`Fetched ${res.entries.length} planner session(s) from ${file.name}.`, 'success');
    } catch (err) {
      notify('Unable to parse planner spreadsheet: ' + err.message, 'error');
    }
  };

  const totalWeeklySlots = useMemo(() => {
    if (!parsedData) return 0;
    return parsedData.trainers.reduce((sum, t, idx) => {
      const key = `${t.trainerCode}|${t.trainerName}|${idx}`;
      return selectedTrainers[key] ? sum + t.sessions.length : sum;
    }, 0);
  }, [parsedData, selectedTrainers]);

  if (!open) return null;

  const handlePublishTimetable = async (e) => {
    e.preventDefault();
    if (!parsedData) return;

    const entries = [];
    parsedData.trainers.forEach((t, idx) => {
      const key = `${t.trainerCode}|${t.trainerName}|${idx}`;
      if (!selectedTrainers[key]) return;
      const mappedId = trainerMap[key];
      if (!mappedId) return;
      t.sessions.forEach((s) => entries.push({ ...s, trainerId: mappedId }));
    });

    if (entries.length === 0) {
      notify('Select at least one timetable and map it to an active trainer or administrator.', 'error');
      return;
    }

    setImporting(true);
    try {
      const res = await apiRequest('/api/training/import', {
        method: 'POST',
        body: JSON.stringify({
          entries,
          startDate,
          endDate,
          batchCode,
          programName,
          institution,
          courseName,
          replaceExisting,
        }),
      });
      notify(res.message || 'Timetable published to calendar!', 'success');
      onImported?.();
      onClose();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handlePublishPlanner = async (e) => {
    e.preventDefault();
    if (!parsedPlanner?.entries?.length) return;
    setImporting(true);
    try {
      const res = await apiRequest('/api/training/planner/import', {
        method: 'POST',
        body: JSON.stringify({
          entries: parsedPlanner.entries,
          programName,
          institution,
          trackName: courseName,
          replaceExisting: replacePlanner,
        }),
      });
      notify(res.message || 'Program planner synced to timeline!', 'success');
      onImported?.();
      onClose();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-3 sm:p-5 overflow-y-auto">
      <div className="w-full max-w-4xl glass-modal rounded-3xl overflow-hidden my-4">
        <div className="px-6 py-4 border-b border-slate-200/50 dark:border-white/10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-500">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                Excel Timetable &amp; Program Planner Importer
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload Trainers Timetables and Program Planner Excel/CSV sheets to populate the team timeline.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl glass-pill text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-4">
          <div className="nx3-segmented inline-flex items-center p-1 rounded-xl bg-slate-200/60 dark:bg-slate-900/70 border border-white/15">
            <button
              type="button"
              onClick={() => setTab('timetable')}
              aria-pressed={tab === 'timetable'}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg"
            >
              <CalendarRange className="w-3.5 h-3.5" /> 1. Trainers Timetable (.xlsx / .csv)
            </button>
            <button
              type="button"
              onClick={() => setTab('planner')}
              aria-pressed={tab === 'planner'}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg"
            >
              <BookOpen className="w-3.5 h-3.5" /> 2. Program Planner (.xlsx / .csv)
            </button>
          </div>
        </div>

        {tab === 'timetable' ? (
          <form onSubmit={handlePublishTimetable} className="p-6 space-y-5 max-h-[76vh] overflow-y-auto">
            <div className="glass-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 border-dashed border-2 border-emerald-500/35">
              <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-[220px]">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 flex items-center justify-center text-emerald-500 shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {parsedData ? `Loaded: ${parsedData.fileName}` : 'Upload Trainers Timetable Excel or CSV'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Auto-fetches user, A12-style slot, Class ID, Venue, Weekday &amp; Time Range
                  </div>
                </div>
                <input type="file" accept=".xlsx,.xls,.xlsm,.csv" onChange={handleTimetableFile} className="hidden" />
              </label>

            </div>

            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Batch Code Prefix</label>
                <input type="text" required value={batchCode} onChange={(e) => setBatchCode(e.target.value)} className="w-full px-3 py-2 text-sm border font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Program Name</label>
                <input type="text" required value={programName} onChange={(e) => setProgramName(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Institution</label>
                <input type="text" required value={institution} onChange={(e) => setInstitution(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Track / Course</label>
                <input type="text" required value={courseName} onChange={(e) => setCourseName(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every scheduled slot must match exactly one planner entry for this program and course. Imports with missing or ambiguous matches are rejected without adding sessions.
            </p>

            <div className="grid sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold mb-1">Schedule Start Date</label>
                <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Schedule End Date</label>
                <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer pb-2">
                <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                Replace this trainer timetable
              </label>
            </div>
            {replaceExisting && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Existing imported slots for these trainers and this program will be replaced. Timetables containing trainer reports or assessments cannot be replaced.
              </p>
            )}

            {parsedData && (
              <div className="space-y-3">
                {parsedData.ignoredSlotCells > 0 && (
                  <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
                    {parsedData.ignoredSlotCells} timetable cell(s) were skipped because slot numbers must be one letter followed by two digits (for example A12).
                  </p>
                )}
                <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                  Trainers Detected ({parsedData.trainers.length}) · {totalWeeklySlots} Weekly Slots
                </h3>
                <div className="space-y-2.5">
                  {parsedData.trainers.map((t, idx) => {
                    const key = `${t.trainerCode}|${t.trainerName}|${idx}`;
                    const checked = Boolean(selectedTrainers[key]);
                    return (
                      <div key={key} className={`glass-surface rounded-2xl p-4 ${checked ? 'border-emerald-500/40' : 'opacity-60'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <label className="flex items-center gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => setSelectedTrainers((prev) => ({ ...prev, [key]: e.target.checked }))}
                            />
                            <div>
                              <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                {t.trainerName}
                                {t.trainerCode && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                                    {t.trainerCode}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500">
                                {t.sessions.length} weekly slots · Sections: {[...new Set(t.sessions.map((s) => s.slotSection))].join(', ')}
                              </div>
                            </div>
                          </label>

                          <div className="flex items-center gap-2 min-w-[230px]">
                            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <select
                              value={trainerMap[key] || ''}
                              onChange={(e) => setTrainerMap((prev) => ({ ...prev, [key]: e.target.value }))}
                              className="w-full px-3 py-1.5 text-xs border"
                            >
                              <option value="">Map to an account...</option>
                              {assignees.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name} ({u.role_label || u.role})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200/50 dark:border-white/10">
              <button type="button" onClick={onClose} className="px-4 py-2.5 text-xs font-semibold rounded-xl glass-pill">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!parsedData || importing}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold rounded-xl nx3-button-primary disabled:opacity-45"
              >
                <CheckCircle2 className="w-4 h-4" />
                {importing ? 'Publishing...' : 'Publish Timetable'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handlePublishPlanner} className="p-6 space-y-5 max-h-[76vh] overflow-y-auto">
            <div className="glass-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 border-dashed border-2 border-cyan-500/35">
              <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-[220px]">
                <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 flex items-center justify-center text-cyan-500 shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {parsedPlanner ? `Loaded: ${parsedPlanner.fileName}` : 'Upload Program Planner Excel or CSV'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Columns: Week, Start Date, End Date, Day, Session, Topic Area, Topics to Cover, Planned Hours
                  </div>
                </div>
                <input type="file" accept=".xlsx,.xls,.xlsm,.csv" onChange={handlePlannerFile} className="hidden" />
              </label>

            </div>

            <div className="grid sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold mb-1">Program Name</label>
                <input type="text" required value={programName} onChange={(e) => setProgramName(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Institution</label>
                <input type="text" required value={institution} onChange={(e) => setInstitution(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Track / Course</label>
                <input type="text" required value={courseName} onChange={(e) => setCourseName(e.target.value)} className="w-full px-3 py-2 text-sm border" />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer pb-2">
                <input type="checkbox" checked={replacePlanner} onChange={(e) => setReplacePlanner(e.target.checked)} />
                Replace existing planner for program
              </label>
            </div>

            {parsedPlanner && (
              <div className="glass-surface rounded-2xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100/60 dark:bg-slate-900/60 text-slate-500">
                    <tr>
                      <th className="text-left font-bold px-4 py-2.5">Week / Day</th>
                      <th className="text-left font-bold px-4 py-2.5">Session &amp; Area</th>
                      <th className="text-left font-bold px-4 py-2.5">Topics to Cover</th>
                      <th className="text-right font-bold px-4 py-2.5">Hrs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/40 dark:divide-white/5">
                    {parsedPlanner.entries.map((entry, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                          {entry.weekLabel} · {entry.weekday || `${entry.startDate}`}
                        </td>
                        <td className="px-4 py-2.5 font-semibold">
                          S{entry.sessionNumber} · {entry.topicArea}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                          {entry.topicsToCover}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{entry.plannedHours}h</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200/50 dark:border-white/10">
              <button type="button" onClick={onClose} className="px-4 py-2.5 text-xs font-semibold rounded-xl glass-pill">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!parsedPlanner || importing}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold rounded-xl nx3-button-primary disabled:opacity-45"
              >
                <CheckCircle2 className="w-4 h-4" />
                {importing ? 'Syncing Planner...' : 'Publish Planner to Timeline'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
