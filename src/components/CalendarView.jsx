import { useEffect, useState, useCallback, useMemo } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';
import {
  AlertTriangle,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  FileText,
  Plus,
  Table2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatDate } from '../utils/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { getSocket } from '../utils/socket.js';
import SessionWorkspaceModal from './SessionWorkspaceModal.jsx';
import TimetableImporterModal from './TimetableImporterModal.jsx';
import WeeklyReportModal from './WeeklyReportModal.jsx';

const STATUS_FILTERS = [
  { key: 'reported', label: 'Reported', dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' },
  { key: 'planned', label: 'Planned', dot: 'bg-teal-400', text: 'text-teal-600 dark:text-teal-300' },
  { key: 'planned_not_reported', label: 'Planned, not reported', dot: 'bg-amber-400', text: 'text-amber-600 dark:text-amber-300' },
  { key: 'nothing_posted', label: 'Nothing posted', dot: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400' },
  { key: 'not_planned', label: 'Not planned yet', dot: 'bg-slate-400', text: 'text-slate-600 dark:text-slate-300' },
];

const SESSION_STYLES = {
  reported:
    'border-emerald-400/60 bg-emerald-500/18 hover:bg-emerald-500/26 text-emerald-950 dark:text-emerald-100 shadow-emerald-500/15',
  planned:
    'border-teal-400/50 bg-teal-500/15 hover:bg-teal-500/24 text-teal-950 dark:text-teal-100 shadow-teal-500/10',
  planned_not_reported:
    'border-amber-400/55 bg-amber-500/16 hover:bg-amber-500/24 text-amber-950 dark:text-amber-100 shadow-amber-500/10',
  nothing_posted:
    'border-rose-400/55 bg-rose-500/16 hover:bg-rose-500/24 text-rose-950 dark:text-rose-100 shadow-rose-500/10',
  not_planned:
    'border-indigo-400/40 bg-indigo-500/14 hover:bg-indigo-500/22 text-slate-900 dark:text-indigo-100 shadow-indigo-500/10',
  cancelled: 'border-slate-400/30 bg-slate-500/10 text-slate-500 opacity-65',
};

const HOUR_SLOTS = Array.from({ length: 13 }, (_, idx) => idx + 8); // 08:00 to 20:00
const HOUR_HEIGHT = 60; // px per hour

function toIsoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getWeekStart(date) {
  const d = new Date(date);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function formatRangeLabel(start, end) {
  const opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
  return `${start.toLocaleDateString('en-GB', opts)}  –  ${end.toLocaleDateString('en-GB', opts)}`;
}

function formatMinutesAsHours(mins) {
  const total = Number(mins || 0);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function timeToMinutes(t) {
  const clean = String(t || '08:30').replace('.', ':');
  const [h, m] = clean.split(':').map((n) => parseInt(n, 10));
  return (Number.isNaN(h) ? 8 : h) * 60 + (Number.isNaN(m) ? 0 : m);
}

function getPlannerDate(entry) {
  const explicitDate = entry.session_date || entry.plan_date;
  if (explicitDate) return String(explicitDate).slice(0, 10);
  if (!entry.weekday || !entry.start_date || !entry.end_date) return '';

  const start = new Date(`${String(entry.start_date).slice(0, 10)}T12:00:00`);
  const end = new Date(`${String(entry.end_date).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';

  const weekday = String(entry.weekday).toLowerCase();
  for (const date = start; date <= end; date.setDate(date.getDate() + 1)) {
    if (date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase() === weekday) {
      return toIsoDate(date);
    }
  }
  return '';
}

/**
 * Computes side-by-side non-overlapping sub-lanes for concurrent trainer slots
 * inside a single day column so Super Admin sees every trainer simultaneously.
 */
function layoutDaySessions(daySessions) {
  if (!daySessions.length) return [];
  const items = daySessions
    .map((s) => {
      const startM = Math.max(8 * 60, timeToMinutes(s.start_time));
      const endM = Math.min(21 * 60, Math.max(startM + 45, timeToMinutes(s.end_time)));
      return { session: s, startM, endM };
    })
    .sort((a, b) => a.startM - b.startM || a.endM - b.endM || (a.session.trainer_name || '').localeCompare(b.session.trainer_name || ''));

  // Group into overlapping connected components
  const clusters = [];
  let currentCluster = [];
  let clusterEnd = -1;

  for (const item of items) {
    if (!currentCluster.length || item.startM < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endM);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endM;
    }
  }
  if (currentCluster.length) clusters.push(currentCluster);

  const positioned = [];
  for (const cluster of clusters) {
    const laneEnds = [];
    const placed = cluster.map((item) => {
      let lane = laneEnds.findIndex((end) => end <= item.startM);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.endM);
      } else {
        laneEnds[lane] = item.endM;
      }
      return { ...item, lane };
    });
    const totalLanes = laneEnds.length || 1;
    for (const p of placed) {
      positioned.push({ ...p, totalLanes });
    }
  }
  return positioned;
}

export default function CalendarView({ projects = [], users = [], onOpenTask, refreshSignal, onTriggerRefresh }) {
  const { user, isPrivileged } = useAuth();
  const { notify } = useToast();
  const isSuperAdmin = user?.role === 'super_admin';
  const assignableUsers = users.filter((u) => ['freelancer', 'internal_trainer', 'project_manager', 'super_admin'].includes(u.role));
  const defaultAssignee = assignableUsers.find((u) => ['freelancer', 'internal_trainer'].includes(u.role)) || assignableUsers[0];

  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [displayMode, setDisplayMode] = useState('calendar'); // calendar | table
  const [granularity, setGranularity] = useState('week'); // day | week | month

  const [sessions, setSessions] = useState([]);
  const [plannerEntries, setPlannerEntries] = useState([]);
  const [counts, setCounts] = useState({
    reported: 0,
    planned: 0,
    planned_not_reported: 0,
    nothing_posted: 0,
    not_planned: 0,
  });
  const [totalMinutes, setTotalMinutes] = useState(0);
  const [batches, setBatches] = useState([]);
  const [taskEvents, setTaskEvents] = useState([]);

  const [filters, setFilters] = useState({
    trainerId: 'all',
    batchCode: 'all',
    status: 'all',
    projectId: 'all',
  });

  const [activeSession, setActiveSession] = useState(null);
  const [importerOpen, setImporterOpen] = useState(false);
  const [reportModalMode, setReportModalMode] = useState(null); // null | 'trainer' | 'team'
  const [addSessionOpen, setAddSessionOpen] = useState(false);
  const [selectedPlanDay, setSelectedPlanDay] = useState(null);
  const [newSessionForm, setNewSessionForm] = useState({
    trainerId: '',
    sessionDate: toIsoDate(new Date()),
    startTime: '',
    endTime: '',
    slotSection: '',
    classId: '',
    batchCode: '',
    programName: '',
    institution: '',
    courseName: '',
    planTopics: '',
  });

  const todayStr = toIsoDate(new Date());

  const dateRange = useMemo(() => {
    if (granularity === 'day') {
      const d = new Date(anchorDate);
      return { start: d, end: d, days: [d] };
    }
    if (granularity === 'month') {
      const s = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1, 12);
      const e = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0, 12);
      return { start: s, end: e, days: [] };
    }
    const ws = getWeekStart(anchorDate);
    const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
    return { start: days[0], end: days[6], days };
  }, [anchorDate, granularity]);

  const loadAll = useCallback(async () => {
    try {
      const startStr = toIsoDate(dateRange.start);
      const endStr = toIsoDate(dateRange.end);

      const tParams = new URLSearchParams({
        startDate: startStr,
        endDate: endStr,
        today: todayStr,
      });
      if (filters.trainerId !== 'all') tParams.set('trainerId', filters.trainerId);
      if (filters.batchCode !== 'all') tParams.set('batchCode', filters.batchCode);
      if (filters.status !== 'all') tParams.set('status', filters.status);

      const cParams = new URLSearchParams({
        projectId: filters.projectId,
        freelancerId: filters.trainerId,
        status: 'all',
      });

      const [trainRes, plannerRes, taskRes] = await Promise.all([
        apiRequest(`/api/training/sessions?${tParams.toString()}`),
        apiRequest('/api/training/planner'),
        apiRequest(`/api/calendar?${cParams.toString()}`),
      ]);

      setSessions(trainRes.sessions || []);
      setCounts(
        trainRes.counts || {
          reported: 0,
          planned: 0,
          planned_not_reported: 0,
          nothing_posted: 0,
          not_planned: 0,
        }
      );
      setTotalMinutes(trainRes.totalMinutes || 0);
      setBatches(trainRes.batches || []);
      setPlannerEntries((plannerRes.planner || trainRes.planner || []).map((entry) => ({
        ...entry,
        plan_date: getPlannerDate(entry),
      })));
      setTaskEvents(taskRes.events || []);
    } catch (err) {
      notify(err.message, 'error');
    }
  }, [dateRange, filters, todayStr, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const handler = () => loadAll();
    socket.on('training:updated', handler);
    return () => socket.off('training:updated', handler);
  }, [loadAll]);

  const plannerByDate = useMemo(() => {
    const map = new Map();
    for (const p of plannerEntries) {
      if (!p.plan_date) continue;
      const key = p.plan_date;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(p);
    }
    return map;
  }, [plannerEntries]);

  const navigateRange = (dir) => {
    if (granularity === 'day') setAnchorDate((d) => addDays(d, dir));
    else if (granularity === 'month') {
      setAnchorDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1, 12));
    } else {
      setAnchorDate((d) => addDays(d, dir * 7));
    }
  };

  const handleCreateSingleSession = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/api/training/sessions', {
        method: 'POST',
        body: JSON.stringify(newSessionForm),
      });
      notify('Training session added to calendar!', 'success');
      setAddSessionOpen(false);
      loadAll();
      onTriggerRefresh?.();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const nowIndicatorTop = useMemo(() => {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const offset = mins - 8 * 60;
    if (offset < 0 || offset > 12 * 60) return null;
    return (offset / 60) * HOUR_HEIGHT;
  }, []);

  const upcomingTasks = taskEvents
    .filter((ev) => ev.extendedProps.status !== 'completed' && ev.extendedProps.status !== 'cancelled')
    .slice(0, 8);

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="nx3-kicker">
            <CalendarIcon size={13} /> TRAINING TIMETABLE &amp; PLAN OF EXECUTION
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
            {isSuperAdmin ? 'Team Training Calendar & Planner' : isPrivileged ? 'Program Schedule & Slot Reports' : 'My Training Calendar'}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {isPrivileged
              ? 'View all trainers across the program timeline alongside the daily Plan of Execution. Click any block to inspect or report.'
              : 'Click directly on any scheduled class slot to view the day plan and submit your slot report.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(user?.role === 'freelancer' || user?.role === 'internal_trainer' || isPrivileged) && (
            <button
              type="button"
              onClick={() => setReportModalMode('trainer')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl glass-pill text-xs font-bold text-slate-800 dark:text-white hover:border-emerald-500/60"
            >
              <FileText className="w-4 h-4 text-emerald-500" />
              Weekly Report
            </button>
          )}

          {/* Weekly Team Report ONLY for Super Admin */}
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setReportModalMode('team')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl glass-pill text-xs font-bold text-cyan-700 dark:text-cyan-300 border-cyan-500/35 hover:border-cyan-400"
            >
              <Users className="w-4 h-4 text-cyan-500" />
              Weekly Team Report
            </button>
          )}

          {isPrivileged && (
            <>
              <button
                type="button"
                onClick={() => {
                  setNewSessionForm((p) => ({
                    ...p,
                    trainerId: defaultAssignee?.id || '',
                  }));
                  setAddSessionOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl glass-pill text-xs font-bold text-slate-800 dark:text-white hover:border-emerald-500/60"
              >
                <Plus className="w-4 h-4 text-cyan-500" /> Add Slot
              </button>
              <button
                type="button"
                onClick={() => setImporterOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl nx3-button-primary text-xs font-extrabold shadow-lg shadow-emerald-500/25"
              >
                <FileSpreadsheet className="w-4 h-4" /> Import Timetable / Planner
              </button>
            </>
          )}
        </div>
      </div>

      {/* Controls & Status Strip */}
      <div className="glass-surface rounded-2xl p-3 sm:p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="nx3-segmented flex items-center p-1 rounded-xl bg-slate-200/60 dark:bg-slate-900/70 border border-white/20 dark:border-white/10">
              <button
                type="button"
                onClick={() => setDisplayMode('calendar')}
                aria-pressed={displayMode === 'calendar'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg"
              >
                <CalendarIcon className="w-3.5 h-3.5" /> Calendar
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('table')}
                aria-pressed={displayMode === 'table'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg"
              >
                <Table2 className="w-3.5 h-3.5" /> Table
              </button>
            </div>

            {isPrivileged && (
              <select
                value={filters.trainerId}
                onChange={(e) => setFilters((f) => ({ ...f, trainerId: e.target.value }))}
                className="px-3 py-1.5 text-xs font-semibold border"
                aria-label="Filter by timetable assignee"
              >
                <option value="all">All Timetable Assignees ({assignableUsers.length})</option>
                {assignableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role_label || u.role})
                  </option>
                ))}
              </select>
            )}

            <select
              value={filters.batchCode}
              onChange={(e) => setFilters((f) => ({ ...f, batchCode: e.target.value }))}
              className="px-3 py-1.5 text-xs font-semibold border"
              aria-label="Filter by batch"
            >
              <option value="all">All Batches</option>
              {batches.map((b) => (
                <option key={b.batch_code} value={b.batch_code}>
                  {b.batch_code}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {displayMode === 'calendar' && (
              <div className="nx3-segmented flex items-center p-1 rounded-xl bg-slate-200/60 dark:bg-slate-900/70 border border-white/20 dark:border-white/10">
                {['day', 'week', 'month'].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGranularity(g)}
                    aria-pressed={granularity === g}
                    className="px-3 py-1.5 text-xs font-bold rounded-lg capitalize"
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigateRange(-1)}
                className="p-2 rounded-xl glass-pill hover:border-emerald-500/50"
                aria-label="Previous period"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="px-3 py-1.5 rounded-xl glass-pill text-xs font-mono font-semibold whitespace-nowrap">
                {granularity === 'month'
                  ? anchorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                  : granularity === 'day'
                  ? anchorDate.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
                  : formatRangeLabel(dateRange.start, dateRange.end)}
              </div>
              <button
                type="button"
                onClick={() => navigateRange(1)}
                className="p-2 rounded-xl glass-pill hover:border-emerald-500/50"
                aria-label="Next period"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate(new Date())}
                className="px-3 py-1.5 rounded-xl glass-pill text-xs font-bold text-emerald-600 dark:text-emerald-300 hover:border-emerald-500/50"
              >
                Today
              </button>
            </div>
          </div>
        </div>

        {/* Status Legend Bar & MS Minutes */}
        <div className="pt-2.5 border-t border-slate-200/50 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_FILTERS.map((st) => {
              const active = filters.status === st.key;
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setFilters((f) => ({ ...f, status: f.status === st.key ? 'all' : st.key }))}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all border ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-500/45 shadow-sm'
                      : 'border-transparent hover:bg-white/40 dark:hover:bg-white/5'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                  <span className="text-slate-700 dark:text-slate-300">{st.label}</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {counts[st.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 px-3 py-1 rounded-full glass-pill text-xs">
            <span className="w-1.5 h-4 rounded-full bg-emerald-500" />
            <span className="text-slate-500 dark:text-slate-400 font-medium">MS Minutes</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              {formatMinutesAsHours(totalMinutes)}
            </span>
          </div>
        </div>
      </div>

      {/* Main Calendar / Table Area */}
      {displayMode === 'table' ? (
        <div className="glass-surface rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-100/60 dark:bg-slate-900/60 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200/50 dark:border-white/10">
                <tr>
                  <th className="text-left font-bold px-5 py-3.5">Date &amp; Slot</th>
                  <th className="text-left font-bold px-4 py-3.5">Batch / Class ID</th>
                  <th className="text-left font-bold px-4 py-3.5">Trainer</th>
                  <th className="text-left font-bold px-4 py-3.5">Plan of Execution (P)</th>
                  <th className="text-left font-bold px-4 py-3.5">Slot Report (R)</th>
                  <th className="text-left font-bold px-4 py-3.5">Status</th>
                  <th className="text-right font-bold px-5 py-3.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/5">
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-sm text-slate-400">
                      No training sessions scheduled in this range.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => {
                    const isPlanned = Boolean(s.planned_at || s.plan_topics);
                    const isReported = Boolean(s.reported_at || s.effective_status === 'reported');
                    const statusBadge = STATUS_FILTERS.find((x) => x.key === s.effective_status);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setActiveSession(s)}
                        className="hover:bg-white/40 dark:hover:bg-white/5 cursor-pointer transition-colors"
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            {isReported && (
                              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-slate-950">
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                            {s.weekday} · {formatDate(s.session_date)}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {s.period} · {s.time_label}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
                            {s.batch_code}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            Slot {s.slot_section} · Class {s.class_id || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap text-xs font-semibold">
                          {s.trainer_name}
                        </td>
                        <td className="px-4 py-3.5 max-w-xs">
                          {isPlanned ? (
                            <div className="text-xs text-slate-700 dark:text-slate-200 line-clamp-2">
                              {s.plan_topics || s.plan_module}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Not planned</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 max-w-xs">
                          {isReported ? (
                            <div className="text-xs text-emerald-700 dark:text-emerald-300 line-clamp-2">
                              {s.topics_covered || s.report_summary}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Pending slot report</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                            <span className={`w-2 h-2 rounded-full ${statusBadge?.dot || 'bg-slate-400'}`} />
                            {statusBadge?.label || s.effective_status}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveSession(s);
                            }}
                            className="px-3 py-1.5 rounded-xl glass-pill text-xs font-bold text-emerald-600 dark:text-emerald-300 hover:border-emerald-500/50"
                          >
                            {isReported ? 'View Report' : 'Report Slot'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : granularity === 'month' ? (
        <div className="glass-surface rounded-3xl p-4 sm:p-5">
          <FullCalendar
            plugins={[dayGridPlugin, interactionPlugin]}
            initialView="dayGridMonth"
            initialDate={anchorDate}
            headerToolbar={false}
            height="auto"
            events={[
              ...plannerEntries.filter((p) => p.plan_date).map((p) => ({
                id: `plan:${p.id}`,
                title: `Plan Session ${p.session_number}: ${p.topic_area}`,
                start: p.plan_date,
                allDay: true,
                backgroundColor: '#0e7490',
                borderColor: 'transparent',
                extendedProps: { kind: 'plan', date: p.plan_date },
              })),
              ...sessions.map((s) => ({
                id: `session:${s.id}`,
                title: `${s.effective_status === 'reported' ? '✓ ' : ''}${s.slot_section} (${s.start_time}) · ${s.trainer_name?.split(' ')[0]}`,
                start: s.session_date,
                allDay: true,
                backgroundColor:
                  s.effective_status === 'reported'
                    ? '#10b981'
                    : s.effective_status === 'planned'
                    ? '#14b8a6'
                    : s.effective_status === 'nothing_posted'
                    ? '#f43f5e'
                    : '#4f46e5',
                borderColor: 'transparent',
                extendedProps: { kind: 'session', session: s },
              })),
              ...taskEvents.map((ev) => ({
                ...ev,
                id: `task:${ev.id}`,
                backgroundColor: '#0284c7',
                borderColor: 'transparent',
                extendedProps: { kind: 'task', taskId: ev.id },
              })),
            ]}
            eventClick={(info) => {
              const props = info.event.extendedProps;
              if (props.kind === 'session') setActiveSession(props.session);
              else if (props.kind === 'plan') setSelectedPlanDay(props.date);
              else if (props.kind === 'task') onOpenTask?.(props.taskId);
            }}
          />
        </div>
      ) : (
        /* WEEK & DAY TIMEGRID CALENDAR */
        <div className="glass-surface rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <div className={granularity === 'week' ? 'min-w-[940px]' : 'min-w-full'}>
              {/* Day Column Headers */}
              <div
                className={`grid border-b border-slate-200/50 dark:border-white/10 ${
                  granularity === 'week' ? 'grid-cols-[72px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[72px_1fr]'
                }`}
              >
                <div className="p-3 text-[10px] font-mono font-bold text-slate-400 flex items-end justify-center">
                  GMT+5:30
                </div>
                {dateRange.days.map((d) => {
                  const iso = toIsoDate(d);
                  const isToday = iso === todayStr;
                  const isSunday = d.getDay() === 0;
                  const daySessions = sessions.filter((s) => s.session_date === iso);
                  const reportedCount = daySessions.filter((s) => s.effective_status === 'reported').length;

                  return (
                    <div
                      key={iso}
                      className={`p-3 border-l border-slate-200/40 dark:border-white/5 flex flex-col justify-between gap-1 transition-colors ${
                        isToday ? 'bg-emerald-500/8' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-mono font-bold tracking-wider text-slate-500 dark:text-slate-400">
                          {d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()}
                          {isToday && <span className="text-emerald-500 ml-1">• TODAY</span>}
                        </span>
                        {daySessions.length > 0 && (
                          <span className="text-[10px] font-mono font-bold text-emerald-500">
                            {reportedCount}/{daySessions.length} ✓
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`w-8 h-8 rounded-full flex items-center justify-center font-display text-lg font-black ${
                            isToday
                              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/30'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {d.getDate()}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {isSunday && daySessions.length === 0
                            ? 'Week-off'
                            : daySessions.length > 0
                            ? `${daySessions.length} class${daySessions.length > 1 ? 'es' : ''}`
                            : 'No slots'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* PLAN OF EXECUTION TIMELINE ROW (Visible directly across the calendar!) */}
              <div
                className={`grid border-b border-cyan-500/20 bg-cyan-500/[0.06] ${
                  granularity === 'week' ? 'grid-cols-[72px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[72px_1fr]'
                }`}
              >
                <div className="p-2 text-[10px] font-mono font-extrabold text-cyan-700 dark:text-cyan-300 flex flex-col items-center justify-center text-center leading-tight">
                  <BookOpen className="w-3.5 h-3.5 mb-0.5" />
                  PLAN
                </div>
                {dateRange.days.map((d) => {
                  const iso = toIsoDate(d);
                  const dayPlans = plannerByDate.get(iso) || [];
                  const dayTasks = taskEvents.filter((ev) => String(ev.start).slice(0, 10) === iso);

                  return (
                    <div
                      key={`plan-${iso}`}
                      className="p-1.5 border-l border-slate-200/40 dark:border-white/5 space-y-1 min-h-[56px]"
                    >
                      {dayPlans.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedPlanDay(iso)}
                          className="w-full px-2 py-1 rounded-lg border border-cyan-500/35 bg-cyan-500/12 hover:bg-cyan-500/22 text-left transition-all"
                          title={`${p.week_label} · Session ${p.session_number} · ${p.topic_area}: ${p.topics_to_cover}`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-mono font-bold text-cyan-700 dark:text-cyan-300">
                            <span>Session {p.session_number}</span>
                            <span className="opacity-75 truncate">{p.week_label}</span>
                          </div>
                          <div className="text-[10px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {p.topic_area}
                          </div>
                        </button>
                      ))}
                      {dayTasks.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onOpenTask?.(ev.id)}
                          className="w-full px-2 py-1 rounded-lg border border-indigo-400/35 bg-indigo-500/12 text-left text-[10px] font-semibold text-indigo-700 dark:text-indigo-200 truncate hover:bg-indigo-500/20"
                        >
                          Task: {ev.extendedProps.task_code}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>

              {/* Hourly Time Grid */}
              <div
                className={`relative grid ${
                  granularity === 'week' ? 'grid-cols-[72px_repeat(7,minmax(0,1fr))]' : 'grid-cols-[72px_1fr]'
                }`}
                style={{ height: HOUR_SLOTS.length * HOUR_HEIGHT }}
              >
                {/* Left Time Axis */}
                <div className="relative border-r border-slate-200/40 dark:border-white/5">
                  {HOUR_SLOTS.map((h) => (
                    <div
                      key={h}
                      className="text-[11px] font-mono text-slate-400 text-right pr-2.5 pt-1 border-t border-slate-200/30 dark:border-white/5"
                      style={{ height: HOUR_HEIGHT }}
                    >
                      {String(h).padStart(2, '0')}:00
                    </div>
                  ))}
                </div>

                {/* Day Columns */}
                {dateRange.days.map((d) => {
                  const iso = toIsoDate(d);
                  const isToday = iso === todayStr;
                  const isSunday = d.getDay() === 0;
                  const daySessions = sessions.filter((s) => s.session_date === iso);
                  const laidOut = layoutDaySessions(daySessions);

                  return (
                    <div
                      key={`col-${iso}`}
                      className={`relative border-l border-slate-200/40 dark:border-white/5 ${
                        isToday ? 'bg-emerald-500/[0.04]' : ''
                      } ${
                        isSunday && daySessions.length === 0
                          ? 'bg-[repeating-linear-gradient(-45deg,transparent,transparent_10px,rgba(148,163,184,0.06)_10px,rgba(148,163,184,0.06)_12px)]'
                          : ''
                      }`}
                    >
                      {/* Hour lines */}
                      {HOUR_SLOTS.map((h) => (
                        <div
                          key={h}
                          className="border-t border-slate-200/30 dark:border-white/5"
                          style={{ height: HOUR_HEIGHT }}
                        />
                      ))}

                      {/* Live Current Time Indicator Line */}
                      {isToday && nowIndicatorTop !== null && (
                        <div
                          className="absolute left-0 right-0 z-20 flex items-center pointer-events-none"
                          style={{ top: nowIndicatorTop }}
                        >
                          <span className="w-2.5 h-2.5 -ml-1.5 rounded-full bg-rose-500 shadow-lg shadow-rose-500/60" />
                          <div className="flex-1 h-[2px] bg-gradient-to-r from-rose-500 to-rose-500/40" />
                        </div>
                      )}

                      {/* Training Session Blocks with Non-overlapping Side-by-Side Lanes & Reported Tick Mark */}
                      {laidOut.map(({ session: s, startM, endM, lane, totalLanes }) => {
                        const top = ((startM - 8 * 60) / 60) * HOUR_HEIGHT + 2;
                        const height = Math.max(58, ((endM - startM) / 60) * HOUR_HEIGHT - 4);
                        const styleClass = SESSION_STYLES[s.effective_status] || SESSION_STYLES.not_planned;
                        const isReported = s.effective_status === 'reported';
                        const isPlanned = Boolean(s.planned_at || s.plan_topics);
                        const widthPct = 100 / totalLanes;
                        const leftPct = lane * widthPct;
                        const trainerFirst = (s.trainer_name || '').split(' ')[0];

                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setActiveSession(s)}
                            style={{
                              top,
                              height,
                              left: `calc(${leftPct}% + 3px)`,
                              width: `calc(${widthPct}% - 6px)`,
                            }}
                            title={`Slot ${s.slot_section} (${s.time_label}) · ${s.trainer_name} · ${s.batch_code}`}
                            className={`absolute z-10 rounded-xl border backdrop-blur-md p-1.5 text-left flex flex-col justify-between shadow-lg transition-all hover:scale-[1.02] hover:z-30 cursor-pointer overflow-visible ${styleClass}`}
                          >
                            {/* Prominent Reported Tick Badge on top of the block */}
                            {isReported && (
                              <span
                                className="absolute -top-2 -right-1.5 z-20 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-[9px] font-black shadow-md shadow-emerald-500/45 border border-white/40"
                                title="Reported"
                              >
                                <Check className="w-2.5 h-2.5 stroke-[3.5]" />
                                {totalLanes === 1 ? 'Reported' : ''}
                              </span>
                            )}

                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-extrabold truncate flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" />
                                  {s.slot_section} {s.class_id ? `· ${s.class_id}` : ''}
                                </span>
                                {totalLanes === 1 && (
                                  <span className="flex items-center gap-0.5 font-mono text-[9px] shrink-0">
                                    <span
                                      className={`px-1 rounded ${
                                        isPlanned ? 'bg-teal-400/35 font-bold' : 'bg-black/15 dark:bg-white/10 opacity-60'
                                      }`}
                                    >
                                      P
                                    </span>
                                    <span
                                      className={`px-1 rounded ${
                                        isReported ? 'bg-emerald-400/40 font-bold' : 'bg-black/15 dark:bg-white/10 opacity-60'
                                      }`}
                                    >
                                      R
                                    </span>
                                  </span>
                                )}
                              </div>
                              <div className="text-[9px] font-mono opacity-80 truncate">
                                {s.time_label}
                              </div>
                            </div>

                            {height >= 64 && (
                              <div className="text-[9px] font-semibold opacity-90 truncate">
                                {isPrivileged
                                  ? `${trainerFirst}${isReported && s.topics_covered ? ` · ${s.topics_covered}` : ''}`
                                  : isReported
                                  ? s.topics_covered || 'Reported ✓'
                                  : s.plan_topics || s.plan_module || 'Click to report slot'}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Panels: Program Plan of Execution Timeline & Upcoming Task Deadlines */}
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 glass-surface rounded-3xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-cyan-500" />
              Program Plan of Execution Timeline ({plannerEntries.length} slots)
            </h2>
          </div>
          <div className="divide-y divide-slate-200/40 dark:divide-white/5 max-h-80 overflow-y-auto">
            {plannerEntries.length === 0 ? (
              <p className="p-6 text-xs text-slate-400">
                No program planner uploaded yet. Super Admin or Project Manager can import the Planner Excel file above.
              </p>
            ) : (
              plannerEntries.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!p.plan_date}
                  onClick={() => {
                    if (!p.plan_date) return;
                    setAnchorDate(new Date(`${p.plan_date}T12:00:00`));
                    setSelectedPlanDay(p.plan_date);
                  }}
                  className="w-full px-5 py-3 text-left hover:bg-white/40 dark:hover:bg-white/5 disabled:opacity-70 disabled:cursor-default flex items-start justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 font-mono text-[10px]">
                        {p.week_label} · Session {p.session_number}
                      </span>
                      <span className="truncate">{p.topic_area}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {p.topics_to_cover}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">
                    {p.plan_date ? formatDate(p.plan_date) : `${formatDate(p.start_date)} – ${formatDate(p.end_date)}`}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="lg:col-span-5 glass-surface rounded-3xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/50 dark:border-white/10">
            <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Task Deadlines ({upcomingTasks.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-200/40 dark:divide-white/5 max-h-80 overflow-y-auto">
            {upcomingTasks.length === 0 ? (
              <p className="p-6 text-xs text-slate-400">No active task deadlines scheduled.</p>
            ) : (
              upcomingTasks.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onOpenTask?.(ev.id)}
                  className="w-full px-5 py-3 text-left hover:bg-white/40 dark:hover:bg-white/5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {ev.extendedProps.title}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {ev.extendedProps.task_code} · {ev.extendedProps.project_name}
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-mono shrink-0 inline-flex items-center gap-1 ${
                      ev.extendedProps.isOverdue ? 'text-rose-500 font-bold' : 'text-slate-500'
                    }`}
                  >
                    {ev.extendedProps.isOverdue ? (
                      <AlertTriangle className="w-3 h-3" />
                    ) : (
                      <Clock className="w-3 h-3" />
                    )}
                    {formatDate(ev.start)}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Selected Day Plan of Execution Drawer/Modal */}
      {selectedPlanDay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-4">
          <div className="w-full max-w-xl glass-modal rounded-3xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-mono font-bold text-cyan-500 uppercase tracking-wider">
                  Plan of Execution · {formatDate(selectedPlanDay)}
                </div>
                <h3 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
                  Daily Curriculum Schedule
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlanDay(null)}
                className="p-2 rounded-xl glass-pill"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-3 max-h-[65vh] overflow-y-auto">
              {(plannerByDate.get(selectedPlanDay) || []).map((p) => (
                <div
                  key={p.id}
                  className="p-4 rounded-2xl border border-cyan-500/25 bg-cyan-500/8 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono font-bold text-cyan-600 dark:text-cyan-300">
                    <span>{p.week_label} · Session {p.session_number}</span>
                    {p.planned_hours && <span>{p.planned_hours} hrs</span>}
                  </div>
                  <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {p.topic_area}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {p.topics_to_cover}
                  </p>
                  {p.next_week_topics && (
                    <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                      Next week: {p.next_week_topics}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Session Plan & Slot Report Modal */}
      <SessionWorkspaceModal
        session={activeSession}
        onClose={() => setActiveSession(null)}
        onSaved={() => {
          loadAll();
          onTriggerRefresh?.();
        }}
        onOpenDay={(isoDate) => {
          setAnchorDate(new Date(`${isoDate}T12:00:00`));
          setGranularity('day');
        }}
      />

      {/* Weekly Report & Super Admin Team Report Modal */}
      <WeeklyReportModal
        open={Boolean(reportModalMode)}
        mode={reportModalMode || 'trainer'}
        onClose={() => setReportModalMode(null)}
        users={users}
        trainerId={filters.trainerId !== 'all' ? filters.trainerId : user?.id || ''}
        startDate={toIsoDate(getWeekStart(anchorDate))}
        endDate={toIsoDate(addDays(getWeekStart(anchorDate), 6))}
      />

      {/* Excel Timetable & Program Planner Importer Modal (Super Admin & PM) */}
      <TimetableImporterModal
        open={importerOpen}
        onClose={() => setImporterOpen(false)}
        users={users}
        onImported={() => {
          loadAll();
          onTriggerRefresh?.();
        }}
      />

      {/* Quick Add Single Session Modal */}
      {addSessionOpen && isPrivileged && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-4">
          <div className="w-full max-w-lg glass-modal rounded-3xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Add Training Session Block</h2>
              <button
                type="button"
                onClick={() => setAddSessionOpen(false)}
                className="p-1.5 rounded-xl glass-pill"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateSingleSession} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Trainer / Assigned User</label>
                  <select
                    required
                    value={newSessionForm.trainerId}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, trainerId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border"
                  >
                    {assignableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role_label || u.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={newSessionForm.sessionDate}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, sessionDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Start Time</label>
                  <input
                    type="time"
                    required
                    value={newSessionForm.startTime}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, startTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">End Time</label>
                  <input
                    type="time"
                    required
                    value={newSessionForm.endTime}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, endTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Slot Number (e.g. A12)</label>
                  <input
                    type="text"
                    required
                    pattern="[A-Za-z][0-9]{2}"
                    title="Enter one letter followed by two digits, such as A12."
                    value={newSessionForm.slotSection}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, slotSection: e.target.value })}
                    className="w-full px-3 py-2 text-sm border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Class ID</label>
                  <input
                    type="text"
                    value={newSessionForm.classId}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, classId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Batch Code</label>
                  <input
                    type="text"
                    required
                    value={newSessionForm.batchCode}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, batchCode: e.target.value })}
                    className="w-full px-3 py-2 text-sm border font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Program Name</label>
                  <input
                    type="text"
                    required
                    value={newSessionForm.programName}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, programName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Institution</label>
                  <input
                    type="text"
                    required
                    value={newSessionForm.institution}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, institution: e.target.value })}
                    className="w-full px-3 py-2 text-sm border"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold mb-1">Track / Course (optional)</label>
                  <input
                    type="text"
                    value={newSessionForm.courseName}
                    onChange={(e) => setNewSessionForm({ ...newSessionForm, courseName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Initial Topics Planned (optional)</label>
                <input
                  type="text"
                  value={newSessionForm.planTopics}
                  onChange={(e) => setNewSessionForm({ ...newSessionForm, planTopics: e.target.value })}
                  placeholder="Auto-fills from Program Planner if left blank"
                  className="w-full px-3 py-2 text-sm border"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddSessionOpen(false)}
                  className="px-4 py-2 text-xs font-semibold rounded-xl glass-pill"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold rounded-xl nx3-button-primary"
                >
                  Add Session
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
