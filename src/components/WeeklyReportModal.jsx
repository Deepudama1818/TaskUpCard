import { useEffect, useState, useCallback, useRef } from 'react';
import { X, Printer, Edit3, Save, RotateCcw, Plus, Trash2, Check } from 'lucide-react';
import { apiRequest } from '../utils/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

function getRagBand(type, value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return { label: 'N/A', bg: 'bg-slate-100 text-slate-700', tag: '' };
  }
  const v = Number(value);
  if (type === 'hours') {
    if (v >= 95) return { label: 'GREEN', bg: 'bg-emerald-100 text-emerald-900', tag: 'GREEN' };
    if (v >= 85) return { label: 'AMBER', bg: 'bg-amber-100 text-amber-900', tag: 'AMBER' };
    return { label: 'RED', bg: 'bg-rose-100 text-rose-900', tag: 'RED' };
  }
  if (type === 'attendance') {
    if (v >= 85) return { label: 'GREEN', bg: 'bg-emerald-100 text-emerald-900' };
    if (v >= 75) return { label: 'AMBER', bg: 'bg-amber-100 text-amber-900' };
    return { label: 'RED', bg: 'bg-rose-100 text-rose-900' };
  }
  if (type === 'pass') {
    if (v >= 75) return { label: 'GREEN', bg: 'bg-emerald-100 text-emerald-900' };
    if (v >= 60) return { label: 'AMBER', bg: 'bg-amber-100 text-amber-900' };
    return { label: 'RED', bg: 'bg-rose-100 text-rose-900' };
  }
  // attention (lower is better)
  if (v <= 5) return { label: 'GREEN', bg: 'bg-emerald-100 text-emerald-900' };
  if (v <= 10) return { label: 'AMBER', bg: 'bg-amber-100 text-amber-900' };
  return { label: 'RED', bg: 'bg-rose-100 text-rose-900' };
}

function getWeekLabel(dateStr) {
  if (!dateStr) return '';
  const date = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((thursday - yearStart) / 86400000 + 1) / 7);
  return `Week ${week}`;
}

export default function WeeklyReportModal({
  open,
  mode = 'trainer', // 'trainer' | 'team'
  startDate,
  endDate,
  trainerId = '',
  users = [],
  onClose,
}) {
  const { user, isPrivileged } = useAuth();
  const { notify } = useToast();
  const printAreaRef = useRef(null);

  const [selectedTrainerId, setSelectedTrainerId] = useState(trainerId || user?.id || '');
  const [weekLabel, setWeekLabel] = useState(() => getWeekLabel(startDate));
  const [report, setReport] = useState(null);
  const [generatedBackup, setGeneratedBackup] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (trainerId && trainerId !== 'all') setSelectedTrainerId(trainerId);
    else if (user?.id) setSelectedTrainerId(user.id);
  }, [trainerId, user?.id]);

  useEffect(() => {
    setWeekLabel(getWeekLabel(startDate));
  }, [startDate]);

  const loadReport = useCallback(async () => {
    if (!open || !startDate || !endDate) return;
    setLoading(true);
    setReport(null);
    setEditing(false);
    try {
      if (mode === 'team') {
        const res = await apiRequest(
          `/api/training/weekly-team-report?startDate=${startDate}&endDate=${endDate}&weekLabel=${encodeURIComponent(weekLabel)}`
        );
        setReport(res.report);
        setGeneratedBackup(res.generated);
      } else {
        const tId = selectedTrainerId || user?.id;
        const res = await apiRequest(
          `/api/training/weekly-report?startDate=${startDate}&endDate=${endDate}&trainerId=${tId}&weekLabel=${encodeURIComponent(weekLabel)}`
        );
        setReport(res.report);
        setGeneratedBackup(res.generated);
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [open, mode, startDate, endDate, selectedTrainerId, weekLabel, user?.id, notify]);

  useEffect(() => {
    setReport(null);
    setEditing(false);
    loadReport();
  }, [loadReport, mode, open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      if (mode === 'team') {
        await apiRequest('/api/training/weekly-team-report', {
          method: 'PUT',
          body: JSON.stringify({ startDate, endDate, weekLabel, payload: report }),
        });
      } else {
        await apiRequest('/api/training/weekly-report', {
          method: 'PUT',
          body: JSON.stringify({
            startDate,
            endDate,
            trainerId: selectedTrainerId || user?.id,
            weekLabel,
            payload: report,
          }),
        });
      }
      setEditing(false);
      notify('Weekly report saved.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToLive = () => {
    if (generatedBackup) {
      setReport(structuredClone(generatedBackup));
      notify('Reset preview to live calendar slot data.', 'info');
    }
  };

  const handlePrintPdf = () => {
    const content = printAreaRef.current?.innerHTML;
    if (!content) return;
    const win = window.open('', '_blank', 'width=1024,height=800');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`<!doctype html><html><head><title>${mode === 'team' ? 'DAA Trainers Weekly Report' : 'Weekly Training Report'}</title>
      <style>
        *{box-sizing:border-box}
        body{font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;margin:28px;font-size:12px;line-height:1.45}
        h1{margin:0;color:#1e3a5f;font-size:24px;font-weight:800}
        h2{margin:18px 0 6px;color:#1e3a5f;font-size:15px;font-weight:800}
        .sub{color:#64748b;font-size:12px;margin-top:2px}
        .hr{height:2px;background:#1e3a5f;margin:10px 0 14px}
        table{width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:11px}
        th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}
        th{background:#1e3a5f;color:#fff;font-weight:700}
        .meta td.lbl{background:#f1f5f9;font-weight:700;width:18%}
        .total-row td{background:#e2e8f0;font-weight:800}
        .center{text-align:center}
        .bg-emerald-100{background:#d1fae5!important;color:#065f46!important}
        .bg-amber-100{background:#fef3c7!important;color:#92400e!important}
        .bg-rose-100{background:#ffe4e6!important;color:#9f1239!important}
        .bg-slate-100{background:#f1f5f9!important;color:#334155!important}
        .note{font-size:10px;color:#64748b;font-style:italic;margin-bottom:8px}
        @media print{body{margin:14px}}
      </style>
    </head><body>${content}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-2 sm:p-5 overflow-y-auto">
      <div className="w-full max-w-6xl glass-modal rounded-3xl overflow-hidden my-2 flex flex-col max-h-[94vh]">
        {/* Modal Toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-200/50 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {mode === 'team' ? 'Weekly Team Report (Super Admin)' : 'Weekly Training Report'}
            </h2>

            {mode === 'trainer' && isPrivileged && (
              <select
                value={selectedTrainerId}
                onChange={(e) => setSelectedTrainerId(e.target.value)}
                className="px-3 py-1.5 text-xs font-semibold border"
              >
                {users.filter((u) => ['freelancer', 'internal_trainer', 'project_manager', 'super_admin'].includes(u.role)).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role_label || u.role})
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              value={weekLabel}
              onChange={(e) => setWeekLabel(e.target.value)}
              className="w-24 px-2.5 py-1.5 text-xs font-semibold border"
              aria-label="Week label"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetToLive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-pill text-xs font-semibold"
              title="Refresh from live reported slots"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Sync Live
            </button>

            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold border ${
                editing
                  ? 'bg-amber-500/20 border-amber-400 text-amber-600 dark:text-amber-300'
                  : 'glass-pill text-slate-700 dark:text-slate-200'
              }`}
            >
              {editing ? <Check className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
              {editing ? 'Preview Mode' : 'Edit Report'}
            </button>

            {editing && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl nx3-button-primary text-xs font-bold"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Edits'}
              </button>
            )}

            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl nx3-button-primary text-xs font-bold"
            >
              <Printer className="w-3.5 h-3.5" /> Print / Export PDF
            </button>

            <button type="button" onClick={onClose} className="p-2 rounded-xl glass-pill">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Report Document Canvas */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 bg-slate-900/10 dark:bg-black/30">
          {loading || !report || (mode === 'team' && !Array.isArray(report.atAGlance)) || (mode === 'trainer' && Array.isArray(report.atAGlance)) ? (
            <div className="nx3-skeleton h-96 rounded-2xl" />
          ) : (
            <div
              ref={printAreaRef}
              className="bg-white text-slate-800 rounded-2xl shadow-2xl p-6 sm:p-10 max-w-5xl mx-auto space-y-6 border border-slate-200"
            >
              {mode === 'trainer' ? (
                <TrainerReportDocument report={report} setReport={setReport} editing={editing} />
              ) : (
                <TeamReportDocument report={report} setReport={setReport} editing={editing} />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EditableCell({ editing, value, onChange, multiline = false, className = '' }) {
  if (!editing) return <span className={className}>{value}</span>;
  if (multiline) {
    return (
      <textarea
        rows={2}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-amber-50/40 text-slate-900"
      />
    );
  }
  return (
    <input
      type="text"
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-amber-50/40 text-slate-900"
    />
  );
}

function TrainerReportDocument({ report, setReport, editing }) {
  const hrsRag = getRagBand('hours', report.atAGlance?.hoursPct);
  const attRag = getRagBand('attendance', report.atAGlance?.attendanceNum);
  const passRag = getRagBand('pass', report.atAGlance?.passRateNum);
  const attnRag = getRagBand('attention', report.atAGlance?.learnersAttentionNum);

  const updateMeta = (key, val) =>
    setReport((prev) => ({ ...prev, meta: { ...prev.meta, [key]: val } }));

  return (
    <div className="space-y-5 text-[12px]">
      <div>
        <h1 className="text-2xl font-extrabold text-[#1e3a5f]">Weekly Training Report</h1>
        <div className="sub text-slate-500 text-xs">University Program | iamneo</div>
        <div className="hr h-[2px] bg-[#1e3a5f] mt-2" />
      </div>

      {/* Metadata Table */}
      <table className="meta w-full border-collapse border border-slate-300 text-xs">
        <tbody>
          <tr>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300 w-40">Trainer name</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.trainerName} onChange={(v) => updateMeta('trainerName', v)} />
            </td>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300 w-32">Track</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.track} onChange={(v) => updateMeta('track', v)} />
            </td>
          </tr>
          <tr>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300">University and program</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.universityAndProgram} onChange={(v) => updateMeta('universityAndProgram', v)} />
            </td>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300">Week</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.week} onChange={(v) => updateMeta('week', v)} />
            </td>
          </tr>
          <tr>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300">Reporting period</td>
            <td colSpan={3} className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.reportingPeriod} onChange={(v) => updateMeta('reportingPeriod', v)} />
            </td>
          </tr>
        </tbody>
      </table>

      {/* This week at a glance */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">This week at a glance</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">
          Work these out from the tables below, then mark Green, Amber or Red.
        </p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300 text-center">Hours delivered vs planned</th>
              <th className="p-2 border border-slate-300 text-center">Attendance (average)</th>
              <th className="p-2 border border-slate-300 text-center">Pass rate (average)</th>
              <th className="p-2 border border-slate-300 text-center">Learners needing attention</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className={`p-3 border border-slate-300 text-center font-bold ${hrsRag.bg}`}>
                <div className="text-base">{report.atAGlance.hoursPct === null ? 'N/A' : `${report.atAGlance.hoursPct}%`}</div>
                <div className="text-[11px]">
                  {hrsRag.label} · {report.atAGlance.deliveredHrs} of {report.atAGlance.plannedHrs} hrs
                </div>
              </td>
              <td className={`p-3 border border-slate-300 text-center font-bold text-sm ${attRag.bg}`}>
                {report.atAGlance.attendanceAvg}
              </td>
              <td className={`p-3 border border-slate-300 text-center font-bold text-sm ${passRag.bg}`}>
                {report.atAGlance.passRateAvg}
              </td>
              <td className={`p-3 border border-slate-300 text-center font-bold text-sm ${attnRag.bg}`}>
                {report.atAGlance.learnersAttentionPct}
              </td>
            </tr>
            <tr className="text-[10px] text-slate-500 bg-slate-50">
              <td className="p-1.5 border border-slate-300 text-center">Green 95%+ │ Amber 85–94% │ Red below 85%</td>
              <td className="p-1.5 border border-slate-300 text-center">Green 85%+ │ Amber 75–84% │ Red below 75%</td>
              <td className="p-1.5 border border-slate-300 text-center">Green 75%+ │ Amber 60–74% │ Red below 60%</td>
              <td className="p-1.5 border border-slate-300 text-center">Green up to 5% │ Amber 6–10% │ Red above 10%</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 1. Hours: planned vs delivered */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">1. Hours: planned vs delivered</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">
          One row per session. If delivered hours or topic differ from the plan, write the reason.
        </p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300">Date</th>
              <th className="p-2 border border-slate-300">Class ID</th>
              <th className="p-2 border border-slate-300">Slot</th>
              <th className="p-2 border border-slate-300">Topic covered</th>
              <th className="p-2 border border-slate-300 text-center">Planned hrs</th>
              <th className="p-2 border border-slate-300 text-center">Delivered hrs</th>
              <th className="p-2 border border-slate-300">Reason if different</th>
            </tr>
          </thead>
          <tbody>
            {report.hoursRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-4 text-center text-slate-400 border border-slate-300">
                  No sessions scheduled in this reporting period.
                </td>
              </tr>
            ) : (
              report.hoursRows.map((row, idx) => (
                <tr key={row.id || idx}>
                  <td className="p-2 border border-slate-300 whitespace-nowrap">{row.date}</td>
                  <td className="p-2 border border-slate-300 font-mono text-[11px]">{row.classId}</td>
                  <td className="p-2 border border-slate-300 font-mono text-[11px]">{row.slotSection || 'N/A'}</td>
                  <td className="p-2 border border-slate-300">
                    <EditableCell
                      editing={editing}
                      multiline
                      value={row.topicCovered}
                      onChange={(v) => {
                        const next = [...report.hoursRows];
                        next[idx] = { ...next[idx], topicCovered: v };
                        setReport((p) => ({ ...p, hoursRows: next }));
                      }}
                    />
                  </td>
                  <td className="p-2 border border-slate-300 text-center font-mono">{row.plannedHrs}</td>
                  <td className="p-2 border border-slate-300 text-center font-mono">{row.deliveredHrs}</td>
                  <td className="p-2 border border-slate-300">
                    <EditableCell
                      editing={editing}
                      multiline
                      value={row.reasonIfDifferent}
                      onChange={(v) => {
                        const next = [...report.hoursRows];
                        next[idx] = { ...next[idx], reasonIfDifferent: v };
                        setReport((p) => ({ ...p, hoursRows: next }));
                      }}
                    />
                  </td>
                </tr>
              ))
            )}
            <tr className="total-row bg-slate-100 font-bold">
              <td colSpan={4} className="p-2 border border-slate-300">Total</td>
              <td className="p-2 border border-slate-300 text-center font-mono">{report.atAGlance.plannedHrs}</td>
              <td className="p-2 border border-slate-300 text-center font-mono">{report.atAGlance.deliveredHrs}</td>
              <td className="p-2 border border-slate-300" />
            </tr>
          </tbody>
        </table>
      </div>

      {/* 2. Students by class */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">2. Students by class</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">
          One row per class. Attendance % = total students present &divide; total class strength across reported sessions. Pass % is from the main test of the week. &ldquo;Below 75%&rdquo; = learners whose attendance this week was under 75%.
        </p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300">Class ID</th>
              <th className="p-2 border border-slate-300">Slot(s)</th>
              <th className="p-2 border border-slate-300 text-center">Enrolled</th>
              <th className="p-2 border border-slate-300 text-center">Avg attendance %</th>
              <th className="p-2 border border-slate-300 text-center">Learners below 75%</th>
              <th className="p-2 border border-slate-300 text-center">Pass %</th>
              <th className="p-2 border border-slate-300">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {report.classRows.map((c, idx) => (
              <tr key={c.classId || idx}>
                <td className="p-2 border border-slate-300 font-mono">{c.classId}</td>
                <td className="p-2 border border-slate-300 font-mono">{c.slots}</td>
                <td className="p-2 border border-slate-300 text-center">{c.enrolled}</td>
                <td className="p-2 border border-slate-300 text-center">{c.avgAttendancePct}</td>
                <td className="p-2 border border-slate-300 text-center">{c.learnersBelow75}</td>
                <td className="p-2 border border-slate-300 text-center">{c.passPct}</td>
                <td className="p-2 border border-slate-300">
                  <EditableCell
                    editing={editing}
                    value={c.remarks}
                    onChange={(v) => {
                      const next = [...report.classRows];
                      next[idx] = { ...next[idx], remarks: v };
                      setReport((p) => ({ ...p, classRows: next }));
                    }}
                  />
                </td>
              </tr>
            ))}
            <tr className="total-row bg-slate-100 font-bold">
              <td colSpan={2} className="p-2 border border-slate-300">Overall</td>
              <td className="p-2 border border-slate-300 text-center">{report.overallStudents.enrolled}</td>
              <td className="p-2 border border-slate-300 text-center">{report.overallStudents.avgAttendancePct}</td>
              <td className="p-2 border border-slate-300 text-center">{report.overallStudents.learnersBelow75}</td>
              <td className="p-2 border border-slate-300 text-center">{report.overallStudents.passPct}</td>
              <td className="p-2 border border-slate-300">{report.overallStudents.remarks}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 3. Learners needing attention */}
      <div>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-[#1e3a5f]">3. Learners needing attention</h2>
          {editing && (
            <button
              type="button"
              onClick={() =>
                setReport((p) => ({
                  ...p,
                  learnersNeedingAttention: [
                    ...p.learnersNeedingAttention,
                    {
                      rollNo: '',
                      classId: report.classRows[0]?.classId || 'N/A',
                      slotSection: report.classRows[0]?.slots?.split(' + ')[0] || 'N/A',
                      concern: '0% attendance',
                      actionTaken: '',
                    },
                  ],
                }))
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1e3a5f] text-white text-[11px] font-bold"
            >
              <Plus className="w-3 h-3" /> Add Learner Row
            </button>
          )}
        </div>
        <p className="note text-[11px] italic text-slate-500 mb-2">
          Use roll numbers, not names. Write what you did or will do for each learner.
        </p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300">Roll no.</th>
              <th className="p-2 border border-slate-300">Class ID</th>
              <th className="p-2 border border-slate-300">Slot</th>
              <th className="p-2 border border-slate-300">Concern (Attendance / Score / Engagement)</th>
              <th className="p-2 border border-slate-300">Action taken or planned</th>
              {editing && <th className="p-2 border border-slate-300 w-10" />}
            </tr>
          </thead>
          <tbody>
            {report.learnersNeedingAttention.length === 0 ? (
              <tr>
                <td colSpan={editing ? 6 : 5} className="p-3 text-center text-slate-400 border border-slate-300">
                  No learners flagged this week.
                </td>
              </tr>
            ) : (
              report.learnersNeedingAttention.map((l, idx) => (
                <tr key={idx}>
                  <td className="p-2 border border-slate-300 font-mono">
                    <EditableCell
                      editing={editing}
                      value={l.rollNo}
                      onChange={(v) => {
                        const next = [...report.learnersNeedingAttention];
                        next[idx] = { ...next[idx], rollNo: v };
                        setReport((p) => ({ ...p, learnersNeedingAttention: next }));
                      }}
                    />
                  </td>
                  <td className="p-2 border border-slate-300 font-mono">{l.classId}</td>
                  <td className="p-2 border border-slate-300 font-mono">{l.slotSection}</td>
                  <td className="p-2 border border-slate-300">
                    <EditableCell
                      editing={editing}
                      value={l.concern}
                      onChange={(v) => {
                        const next = [...report.learnersNeedingAttention];
                        next[idx] = { ...next[idx], concern: v };
                        setReport((p) => ({ ...p, learnersNeedingAttention: next }));
                      }}
                    />
                  </td>
                  <td className="p-2 border border-slate-300">
                    <EditableCell
                      editing={editing}
                      value={l.actionTaken}
                      onChange={(v) => {
                        const next = [...report.learnersNeedingAttention];
                        next[idx] = { ...next[idx], actionTaken: v };
                        setReport((p) => ({ ...p, learnersNeedingAttention: next }));
                      }}
                    />
                  </td>
                  {editing && (
                    <td className="p-2 border border-slate-300 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setReport((p) => ({
                            ...p,
                            learnersNeedingAttention: p.learnersNeedingAttention.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* 4. Next week */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">4. Next week</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">
          Each class's plan is entered in its Session 3 slot and applies for the whole week.
        </p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300 w-36">Class ID</th>
              <th className="p-2 border border-slate-300 w-28">Session 3 slot</th>
              <th className="p-2 border border-slate-300">Topics to cover</th>
              <th className="p-2 border border-slate-300 text-center w-28">Planned hrs</th>
            </tr>
          </thead>
          <tbody>
            {report.nextWeekRows.map((nw, idx) => (
              <tr key={nw.classId || idx}>
                <td className="p-2 border border-slate-300 font-mono">{nw.classId}</td>
                <td className="p-2 border border-slate-300 font-mono">{nw.slotSection}</td>
                <td className="p-2 border border-slate-300">
                  <EditableCell
                    editing={editing}
                    multiline
                    value={nw.topicsToCover}
                    onChange={(v) => {
                      const next = [...report.nextWeekRows];
                      next[idx] = { ...next[idx], topicsToCover: v };
                      setReport((p) => ({ ...p, nextWeekRows: next }));
                    }}
                  />
                </td>
                <td className="p-2 border border-slate-300 text-center font-mono">{nw.plannedHrs}</td>
              </tr>
            ))}
            <tr className="total-row bg-slate-100 font-bold">
              <td colSpan={2} className="p-2 border border-slate-300">Total</td>
              <td className="p-2 border border-slate-300" />
              <td className="p-2 border border-slate-300 text-center font-mono">{report.nextWeekTotalHrs}</td>
            </tr>
          </tbody>
        </table>

        <table className="w-full border-collapse border border-slate-300 text-xs mt-3">
          <tbody>
            <tr>
              <td className="lbl bg-slate-100 font-bold p-2.5 border border-slate-300 w-48">
                Anything we should know, or help you need
              </td>
              <td className="p-2.5 border border-slate-300">
                <EditableCell
                  editing={editing}
                  multiline
                  value={report.anythingWeShouldKnow}
                  onChange={(v) => setReport((p) => ({ ...p, anythingWeShouldKnow: v }))}
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="pt-2 text-[10px] text-slate-400 flex justify-between border-t border-slate-200">
        <span>iamneo | Weekly Training Report</span>
        <span>{report.meta.week}</span>
      </div>
    </div>
  );
}

function TeamReportDocument({ report, setReport, editing }) {
  const updateMeta = (key, val) =>
    setReport((prev) => ({ ...prev, meta: { ...prev.meta, [key]: val } }));

  const cmpBg = (status) => {
    if (status === 'green') return 'bg-emerald-100 text-emerald-900';
    if (status === 'amber') return 'bg-amber-100 text-amber-900';
    if (status === 'red') return 'bg-rose-100 text-rose-900';
    return 'bg-slate-100 text-slate-700';
  };

  return (
    <div className="space-y-6 text-[12px]">
      <div>
        <h1 className="text-2xl font-extrabold text-[#1e3a5f]">DAA Trainers Weekly Report</h1>
        <div className="sub text-slate-500 text-xs">University Program | iamneo</div>
        <div className="hr h-[2px] bg-[#1e3a5f] mt-2" />
      </div>

      {/* Metadata */}
      <table className="meta w-full border-collapse border border-slate-300 text-xs">
        <tbody>
          <tr>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300 w-40">Prepared by</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.preparedBy} onChange={(v) => updateMeta('preparedBy', v)} />
            </td>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300 w-28">Track</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.track} onChange={(v) => updateMeta('track', v)} />
            </td>
          </tr>
          <tr>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300">University and program</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.universityAndProgram} onChange={(v) => updateMeta('universityAndProgram', v)} />
            </td>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300">Week</td>
            <td className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.week} onChange={(v) => updateMeta('week', v)} />
            </td>
          </tr>
          <tr>
            <td className="lbl bg-slate-100 font-bold p-2 border border-slate-300">Reporting period</td>
            <td colSpan={3} className="p-2 border border-slate-300">
              <EditableCell editing={editing} value={report.meta.reportingPeriod} onChange={(v) => updateMeta('reportingPeriod', v)} />
            </td>
          </tr>
        </tbody>
      </table>

      {/* This week at a glance */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">This week at a glance</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">One row per trainer, with team totals.</p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300">Trainer</th>
              <th className="p-2 border border-slate-300 text-center">Classes handled</th>
              <th className="p-2 border border-slate-300 text-center">Sessions</th>
              <th className="p-2 border border-slate-300 text-center">Planned hrs</th>
              <th className="p-2 border border-slate-300 text-center">Delivered hrs</th>
            </tr>
          </thead>
          <tbody>
            {report.atAGlance.map((r, idx) => (
              <tr key={idx}>
                <td className="p-2 border border-slate-300 font-semibold">{r.trainer}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{r.classesHandled}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{r.sessions}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{r.plannedHrs}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{r.deliveredHrs}</td>
              </tr>
            ))}
            <tr className="total-row bg-slate-100 font-bold">
              <td className="p-2 border border-slate-300">Team total</td>
              <td className="p-2 border border-slate-300 text-center font-mono">{report.teamTotal.classesHandled}</td>
              <td className="p-2 border border-slate-300 text-center font-mono">{report.teamTotal.sessions}</td>
              <td className="p-2 border border-slate-300 text-center font-mono">{report.teamTotal.plannedHrs}</td>
              <td className="p-2 border border-slate-300 text-center font-mono">{report.teamTotal.deliveredHrs}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 1. Trainer and class allocation */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">1. Trainer and class allocation</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">Which trainer handles which class. One row per class.</p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300">Trainer</th>
              <th className="p-2 border border-slate-300">Class ID</th>
              <th className="p-2 border border-slate-300">Slot</th>
              <th className="p-2 border border-slate-300 text-center">Sessions</th>
              <th className="p-2 border border-slate-300 text-center">Hours</th>
            </tr>
          </thead>
          <tbody>
            {report.allocations.map((a, idx) => (
              <tr key={idx}>
                <td className="p-2 border border-slate-300 font-semibold">{a.trainer}</td>
                <td className="p-2 border border-slate-300 font-mono">{a.classId}</td>
                <td className="p-2 border border-slate-300 font-mono text-[#1e3a5f]">{a.slot}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{a.sessions}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{a.hours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 2. Topics covered this week */}
      <div className="space-y-4">
        <div>
          <h2 className="text-base font-extrabold text-[#1e3a5f]">2. Topics covered this week</h2>
          <p className="note text-[11px] italic text-slate-500 mb-2">
            Topics each trainer had to cover this week. If a trainer could not cover a topic, it is marked Not covered, with the reason.
          </p>
          {report.weekPlan.length > 0 && (
            <table className="w-full border-collapse border border-slate-300 text-xs mb-3">
              <thead>
                <tr className="bg-[#1e3a5f] text-white">
                  <th className="p-2 border border-slate-300 w-36">{report.meta.week} plan</th>
                  <th className="p-2 border border-slate-300">Topics to cover</th>
                </tr>
              </thead>
              <tbody>
                {report.weekPlan.map((wp, idx) => (
                  <tr key={idx}>
                    <td className="p-2 border border-slate-300 font-bold">{wp.sessionLabel}</td>
                    <td className="p-2 border border-slate-300">{wp.topicsToCover}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {report.trainerBreakdowns.map((tb, tIdx) => (
          <div key={tb.trainer} className="space-y-1.5">
            <div className="font-bold text-xs text-[#1e3a5f]">
              {tb.trainer} – {tb.classCount} class{tb.classCount === 1 ? '' : 'es'}
            </div>
            <table className="w-full border-collapse border border-slate-300 text-xs">
              <thead>
                <tr className="bg-[#1e3a5f] text-white">
                  <th className="p-2 border border-slate-300">Class ID</th>
                  <th className="p-2 border border-slate-300">Slot</th>
                  <th className="p-2 border border-slate-300">Covered this week</th>
                  <th className="p-2 border border-slate-300">Not covered</th>
                  <th className="p-2 border border-slate-300 text-center">Delivered hrs</th>
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((r, rIdx) => (
                  <tr key={r.classId + rIdx}>
                    <td className="p-2 border border-slate-300 font-mono">{r.classId}</td>
                    <td className="p-2 border border-slate-300 font-mono">{r.slot}</td>
                    <td className="p-2 border border-slate-300">
                      <EditableCell
                        editing={editing}
                        multiline
                        value={r.coveredThisWeek}
                        onChange={(v) => {
                          const next = structuredClone(report.trainerBreakdowns);
                          next[tIdx].rows[rIdx].coveredThisWeek = v;
                          setReport((p) => ({ ...p, trainerBreakdowns: next }));
                        }}
                      />
                    </td>
                    <td className="p-2 border border-slate-300 text-rose-800">
                      <EditableCell
                        editing={editing}
                        multiline
                        value={r.notCovered}
                        onChange={(v) => {
                          const next = structuredClone(report.trainerBreakdowns);
                          next[tIdx].rows[rIdx].notCovered = v;
                          setReport((p) => ({ ...p, trainerBreakdowns: next }));
                        }}
                      />
                    </td>
                    <td className="p-2 border border-slate-300 text-center font-mono">{r.deliveredHrs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      {/* 3. Trainer comparison */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">3. Trainer comparison</h2>
        <p className="note text-[11px] italic text-slate-500 mb-2">
          How the trainers compare against the {report.meta.week} plan.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="p-2 border border-slate-300">Topic area</th>
                {report.trainerNames.map((name) => (
                  <th key={name} className="p-2 border border-slate-300">{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.trainerComparison.map((row, idx) => (
                <tr key={idx}>
                  <td className="p-2 border border-slate-300 font-bold">{row.topicArea}</td>
                  {report.trainerNames.map((name) => {
                    const cell = row.cells[name] || { status: 'grey', text: 'Not reported' };
                    return (
                      <td key={name} className={`p-2 border border-slate-300 ${cmpBg(cell.status)}`}>
                        {cell.text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="note text-[10px] italic text-slate-500 mt-1">
          Green = covered, Amber = partly covered, Red = not covered, Grey = not reported.
        </div>
      </div>

      {/* 4. Attendance and learners needing attention */}
      <div className="space-y-3">
        <div>
          <h2 className="text-base font-extrabold text-[#1e3a5f]">4. Attendance and learners needing attention</h2>
          <p className="note text-[11px] italic text-slate-500 mb-2">
            Attendance % = total students present &divide; total class strength across reported sessions. &ldquo;Below 75%&rdquo; = learners whose attendance this week was under 75%.
          </p>
          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="p-2 border border-slate-300">Trainer</th>
                <th className="p-2 border border-slate-300 text-center">Enrolled</th>
                <th className="p-2 border border-slate-300 text-center">Avg attendance %</th>
                <th className="p-2 border border-slate-300 text-center">Learners below 75%</th>
                <th className="p-2 border border-slate-300 text-center">% below 75%</th>
              </tr>
            </thead>
            <tbody>
              {report.attendanceSummary.map((a, idx) => (
                <tr key={idx}>
                  <td className="p-2 border border-slate-300 font-semibold">{a.trainer}</td>
                  <td className="p-2 border border-slate-300 text-center font-mono">{a.enrolled || 'N/A'}</td>
                  <td className={`p-2 border border-slate-300 text-center font-mono ${getRagBand('attendance', a.avgAttendancePct).bg}`}>
                    {a.avgAttendancePct !== null ? `${a.avgAttendancePct}%` : 'N/A'}
                  </td>
                  <td className="p-2 border border-slate-300 text-center font-mono">{a.learnersBelow75}</td>
                  <td className={`p-2 border border-slate-300 text-center font-mono ${getRagBand('attention', a.pctBelow75).bg}`}>
                    {a.pctBelow75 !== null ? `${a.pctBelow75}%` : 'N/A'}
                  </td>
                </tr>
              ))}
              <tr className="total-row bg-slate-100 font-bold">
                <td className="p-2 border border-slate-300">Team total</td>
                <td className="p-2 border border-slate-300 text-center font-mono">{report.attendanceTeamTotal.enrolled}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">
                  {report.attendanceTeamTotal.avgAttendancePct !== null ? `${report.attendanceTeamTotal.avgAttendancePct}%` : 'N/A'}
                </td>
                <td className="p-2 border border-slate-300 text-center font-mono">{report.attendanceTeamTotal.learnersBelow75}</td>
                <td className="p-2 border border-slate-300 text-center font-mono">
                  {report.attendanceTeamTotal.pctBelow75 !== null ? `${report.attendanceTeamTotal.pctBelow75}%` : 'N/A'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <div className="font-bold text-xs text-[#1e3a5f] mb-1">Learners to follow up (roll numbers)</div>
          <table className="w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-[#1e3a5f] text-white">
                <th className="p-2 border border-slate-300">Trainer</th>
                <th className="p-2 border border-slate-300">Class ID</th>
                <th className="p-2 border border-slate-300">Slot</th>
                <th className="p-2 border border-slate-300">Roll no.</th>
                <th className="p-2 border border-slate-300">Concern</th>
              </tr>
            </thead>
            <tbody>
              {report.learnersToFollowUp.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-3 text-center text-slate-400 border border-slate-300">
                    No learners flagged for follow-up.
                  </td>
                </tr>
              ) : (
                report.learnersToFollowUp.map((l, idx) => (
                  <tr key={idx}>
                    <td className="p-2 border border-slate-300 font-semibold">{l.trainer}</td>
                    <td className="p-2 border border-slate-300 font-mono">{l.classId}</td>
                    <td className="p-2 border border-slate-300 font-mono">{l.slot}</td>
                    <td className="p-2 border border-slate-300 font-mono">{l.rollNo}</td>
                    <td className="p-2 border border-slate-300">{l.concern}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Next week plan and carry-over */}
      <div>
        <h2 className="text-base font-extrabold text-[#1e3a5f]">5. Next week plan and carry-over</h2>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-[#1e3a5f] text-white">
              <th className="p-2 border border-slate-300">Trainer</th>
              <th className="p-2 border border-slate-300">Next week plan (Session 3)</th>
              <th className="p-2 border border-slate-300">Carry-over</th>
              <th className="p-2 border border-slate-300">Notes / support needed</th>
              <th className="p-2 border border-slate-300 text-center">Planned hrs</th>
            </tr>
          </thead>
          <tbody>
            {report.nextWeekPlanRows.map((nw, idx) => (
              <tr key={idx}>
                <td className="p-2 border border-slate-300 font-semibold">{nw.trainer}</td>
                <td className="p-2 border border-slate-300">{nw.nextWeekPlan}</td>
                <td className="p-2 border border-slate-300">
                  <EditableCell
                    editing={editing}
                    multiline
                    value={nw.carryOver}
                    onChange={(v) => {
                      const next = [...report.nextWeekPlanRows];
                      next[idx] = { ...next[idx], carryOver: v };
                      setReport((p) => ({ ...p, nextWeekPlanRows: next }));
                    }}
                  />
                </td>
                <td className="p-2 border border-slate-300">
                  <EditableCell
                    editing={editing}
                    multiline
                    value={nw.notesSupport}
                    onChange={(v) => {
                      const next = [...report.nextWeekPlanRows];
                      next[idx] = { ...next[idx], notesSupport: v };
                      setReport((p) => ({ ...p, nextWeekPlanRows: next }));
                    }}
                  />
                </td>
                <td className="p-2 border border-slate-300 text-center font-mono">{nw.plannedHrs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pt-2 text-[10px] text-slate-400 flex justify-between border-t border-slate-200">
        <span>iamneo | DAA Trainers Weekly Report | {report.meta.week}</span>
        <span>Prepared by {report.meta.preparedBy}</span>
      </div>
    </div>
  );
}
