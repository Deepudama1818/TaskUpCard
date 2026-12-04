import { useEffect, useState } from 'react';
import {
  X,
  Calendar,
  CheckCircle2,
  ClipboardCopy,
  FileSpreadsheet,
  Plus,
  Trash2,
  Clock,
  Users,
  Edit3,
  BookOpen,
} from 'lucide-react';
import { apiRequest, formatDateTime } from '../utils/api.js';
import { formatPlanOfExecution, parseAssessmentFile } from '../utils/timetableParser.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const STATUS_META = {
  reported: { label: 'Reported', pill: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35', dot: 'bg-emerald-500' },
  planned: { label: 'Planned', pill: 'bg-teal-500/15 text-teal-600 dark:text-teal-300 border-teal-500/35', dot: 'bg-teal-400' },
  planned_not_reported: { label: 'Planned, not reported', pill: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35', dot: 'bg-amber-400' },
  nothing_posted: { label: 'Nothing posted', pill: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35', dot: 'bg-rose-500' },
  not_planned: { label: 'Not planned', pill: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-400/30', dot: 'bg-amber-400' },
  cancelled: { label: 'Cancelled', pill: 'bg-slate-500/15 text-slate-500 border-slate-500/30', dot: 'bg-slate-400' },
};

function formatDateHeader(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${String(dateStr).slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
}

function attendancePctForSession(session) {
  const present = Number(session.students_present);
  const strength = Number(session.students_total);
  if (
    session.students_present === null ||
    session.students_present === undefined ||
    session.students_total === null ||
    session.students_total === undefined ||
    !Number.isInteger(present) ||
    !Number.isInteger(strength) ||
    strength <= 0 ||
    present < 0 ||
    present > strength
  ) {
    return null;
  }
  return Number(((present / strength) * 100).toFixed(2));
}

export default function SessionWorkspaceModal({ session, onClose, onSaved, onOpenDay }) {
  const { user, isPrivileged } = useAuth();
  const { notify, confirm } = useToast();

  const [editingPlan, setEditingPlan] = useState(false);
  const [editingReport, setEditingReport] = useState(false);
  const [saving, setSaving] = useState(false);

  const [planForm, setPlanForm] = useState({
    planModule: '',
    planTopics: '',
    portalExerciseStatus: '',
  });

  const [reportForm, setReportForm] = useState({
    dayOutcome: '',
    topicsCovered: '',
    topicsNotCovered: '',
    reasonIfDifferent: '',
    reportSummary: '',
    portalExerciseStatus: '',
    studentsPresent: '',
    studentsTotal: '',
    learnersBelow75: '',
    passRatePct: '',
    actualMinutes: '',
    nextWeekPlan: '',
    supportNeeded: '',
    flaggedLearners: [],
  });

  const [newFlag, setNewFlag] = useState({ rollNo: '', concern: '0% attendance', actionTaken: '' });
  const [assessmentSummary, setAssessmentSummary] = useState(null);

  useEffect(() => {
    if (!session) return;
    const isReported = Boolean(session.reported_at || session.effective_status === 'reported');
    setPlanForm({
      planModule: session.plan_module || '',
      planTopics: session.plan_topics || '',
      portalExerciseStatus: session.portal_exercise_status || '',
    });
    setReportForm({
      dayOutcome: session.day_outcome && session.day_outcome !== 'pending' ? session.day_outcome : '',
      topicsCovered: session.topics_covered || '',
      topicsNotCovered: session.topics_not_covered || '',
      reasonIfDifferent: session.reason_if_different || '',
      reportSummary: session.report_summary || '',
      portalExerciseStatus: session.reported_portal_exercise_status || '',
      studentsPresent: session.students_present ?? '',
      studentsTotal: session.students_total ?? '',
      learnersBelow75: session.learners_below_75 ?? '',
      passRatePct: session.pass_rate_pct ?? session.test_avg_percentage ?? '',
      actualMinutes: isReported ? session.actual_minutes ?? '' : '',
      nextWeekPlan: session.next_week_plan || '',
      supportNeeded: session.support_needed || '',
      flaggedLearners: Array.isArray(session.flagged_learners) ? session.flagged_learners : [],
    });
    setAssessmentSummary(null);
    setEditingPlan(false);
    // If not reported yet, show the direct slot report form immediately for the trainer
    setEditingReport(!isReported && (session.trainer_id === user?.id || isPrivileged));
  }, [session, user?.id, isPrivileged]);

  if (!session) return null;

  const isReported = Boolean(session.reported_at || session.effective_status === 'reported');
  const canReport = isPrivileged || session.trainer_id === user?.id;
  const statusInfo = STATUS_META[session.effective_status || session.status] || STATUS_META.not_planned;
  const attendancePresent = reportForm.studentsPresent === '' ? null : Number(reportForm.studentsPresent);
  const attendanceStrength = reportForm.studentsTotal === '' ? null : Number(reportForm.studentsTotal);
  const attendancePct =
    Number.isInteger(attendancePresent) &&
    Number.isInteger(attendanceStrength) &&
    attendanceStrength > 0 &&
    attendancePresent >= 0 &&
    attendancePresent <= attendanceStrength
      ? Number(((attendancePresent / attendanceStrength) * 100).toFixed(2))
      : null;

  const handleSavePlan = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest(`/api/training/sessions/${session.id}/plan`, {
        method: 'PATCH',
        body: JSON.stringify(planForm),
      });
      notify('Plan of Execution updated.', 'success');
      setEditingPlan(false);
      onSaved?.();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveReport = async (e) => {
    e.preventDefault();
    const outcome = reportForm.dayOutcome;
    const attendanceFieldsProvided = reportForm.studentsPresent !== '' || reportForm.studentsTotal !== '';
    const present = reportForm.studentsPresent === '' ? null : Number(reportForm.studentsPresent);
    const strength = reportForm.studentsTotal === '' ? null : Number(reportForm.studentsTotal);
    const learnersBelow75 = reportForm.learnersBelow75 === '' ? null : Number(reportForm.learnersBelow75);
    const passRatePct = reportForm.passRatePct === '' ? null : Number(reportForm.passRatePct);

    if (!['conducted', 'partial', 'rescheduled', 'cancelled'].includes(outcome)) {
      notify('Select an outcome for this slot.', 'error');
      return;
    }
    if (
      reportForm.actualMinutes === '' ||
      !Number.isFinite(Number(reportForm.actualMinutes)) ||
      Number(reportForm.actualMinutes) < 0 ||
      Number(reportForm.actualMinutes) > 480 ||
      !Number.isInteger(Number(reportForm.actualMinutes))
    ) {
      notify('Enter delivered minutes between 0 and 480.', 'error');
      return;
    }
    if (!['Yes', 'No'].includes(reportForm.portalExerciseStatus)) {
      notify('Select the actual portal exercise status.', 'error');
      return;
    }
    if (!reportForm.topicsCovered.trim()) {
      notify('Enter the topics covered in this slot.', 'error');
      return;
    }
    if (
      (['conducted', 'partial'].includes(outcome) || attendanceFieldsProvided) &&
      (present === null ||
        strength === null ||
        !Number.isInteger(present) ||
        !Number.isInteger(strength) ||
        present < 0 ||
        strength <= 0 ||
        present > strength)
    ) {
      notify('Enter valid whole-number attendance counts, with present no greater than class strength.', 'error');
      return;
    }
    if (learnersBelow75 !== null && (!Number.isInteger(learnersBelow75) || learnersBelow75 < 0)) {
      notify('Enter a non-negative whole number for learners below 75%.', 'error');
      return;
    }
    if (
      passRatePct !== null &&
      (!Number.isFinite(passRatePct) ||
        passRatePct < 0 ||
        passRatePct > 100 ||
        Math.abs(passRatePct * 10 - Math.round(passRatePct * 10)) > 1e-8)
    ) {
      notify('Enter a pass rate from 0 to 100, using up to one decimal place.', 'error');
      return;
    }

    setSaving(true);
    try {
      await apiRequest(`/api/training/sessions/${session.id}/report`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...reportForm,
          reportedPortalExerciseStatus: reportForm.portalExerciseStatus,
          nextWeekPlan: Number(session.session_number) === 3 ? reportForm.nextWeekPlan : '',
        }),
      });
      if (assessmentSummary) {
        await apiRequest('/api/training/assessments', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: session.id,
            batchCode: session.batch_code,
            ...assessmentSummary,
          }),
        });
      }
      notify('Slot report submitted.', 'success');
      setEditingReport(false);
      onSaved?.();
      onClose();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAssessmentUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseAssessmentFile(file);
      setAssessmentSummary(parsed);
      const passRate = parsed.totalStudents > 0 ? Number(((parsed.completedCount / parsed.totalStudents) * 100).toFixed(1)) : 0;
      setReportForm((prev) => ({
        ...prev,
        studentsTotal: parsed.totalStudents,
        passRatePct: parsed.avgPercentage || passRate,
        reportSummary:
          prev.reportSummary ||
          `${parsed.completedCount}/${parsed.totalStudents} completed (${parsed.avgPercentage}% avg).`,
      }));
      notify(`Parsed ${parsed.totalStudents} student records from ${file.name}.`, 'success');
    } catch (err) {
      notify('Could not parse CSV: ' + err.message, 'error');
    }
  };

  const handleAddFlaggedLearner = () => {
    if (!newFlag.rollNo.trim()) return;
    setReportForm((prev) => ({
      ...prev,
      flaggedLearners: [...prev.flaggedLearners, { ...newFlag, rollNo: newFlag.rollNo.trim().toUpperCase() }],
    }));
    setNewFlag({ rollNo: '', concern: '0% attendance', actionTaken: '' });
  };

  const handleCopyPlan = async () => {
    const text = formatPlanOfExecution(
      { ...session, plan_module: planForm.planModule, plan_topics: planForm.planTopics, portal_exercise_status: planForm.portalExerciseStatus },
      session.trainer_name
    );
    try {
      await navigator.clipboard.writeText(text);
      notify('Plan of Execution copied.', 'success');
    } catch {
      notify('Copy failed.', 'error');
    }
  };

  const handleDeleteSession = async () => {
    const ok = await confirm({
      title: `Remove ${session.slot_section} (${session.time_label})?`,
      message: 'This will remove this training slot from the calendar.',
      confirmLabel: 'Remove Slot',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/training/sessions/${session.id}`, { method: 'DELETE' });
      notify('Slot removed.', 'success');
      onSaved?.();
      onClose();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-3 sm:p-5 overflow-y-auto">
      <div className="w-full max-w-3xl glass-modal rounded-3xl overflow-hidden my-4">
        {/* Header */}
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-4 border-b border-slate-200/50 dark:border-white/10">
          <div>
            <div className="text-[11px] font-mono font-bold tracking-widest text-emerald-600 dark:text-emerald-400">
              {formatDateHeader(session.session_date)} · {session.period?.toUpperCase()} ({session.time_label})
            </div>
            <h2 className="mt-1 font-display text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2 flex-wrap">
              {session.batch_code} · Slot {session.slot_section}
              {isReported && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 text-xs font-extrabold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Reported
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {session.program_name} · Class ID: <span className="font-mono">{session.class_id || 'N/A'}</span>
              {session.venue ? ` · Venue: ${session.venue}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl glass-pill text-slate-500 hover:text-slate-900 dark:hover:text-white"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {/* Trainer + Planner Execution Card */}
          <div className="glass-surface rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-500" />
                  Trainer: <strong className="text-slate-900 dark:text-white">{session.trainer_name}</strong>
                </span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <Clock className="w-3.5 h-3.5 text-cyan-500" />
                  {session.time_label} ({(Number(session.duration_minutes || 0) / 60).toFixed(1)} hrs)
                </span>
              </div>
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${statusInfo.pill}`}>
                <span className={`w-2 h-2 rounded-full ${statusInfo.dot}`} />
                {statusInfo.label}
              </span>
            </div>

            {/* Plan of Execution (from Program Planner) */}
            <div className="rounded-xl bg-white/50 dark:bg-slate-950/50 border border-slate-200/60 dark:border-white/10 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono font-bold tracking-wider text-teal-600 dark:text-teal-300 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" /> PLAN OF EXECUTION {session.week_label ? `(${session.week_label})` : ''}
                </span>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={handleCopyPlan} className="px-2.5 py-1 rounded-lg glass-pill text-[11px] font-semibold inline-flex items-center gap-1">
                    <ClipboardCopy className="w-3 h-3" /> Copy
                  </button>
                  {canReport && (
                    <button type="button" onClick={() => setEditingPlan((v) => !v)} className="px-2.5 py-1 rounded-lg glass-pill text-[11px] font-semibold inline-flex items-center gap-1">
                      <Edit3 className="w-3 h-3" /> {editingPlan ? 'Cancel' : 'Edit Plan'}
                    </button>
                  )}
                </div>
              </div>
              {!editingPlan ? (
                <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {session.plan_module && <div className="font-bold text-slate-900 dark:text-white">{session.plan_module}</div>}
                  <div>{session.plan_topics || 'No planner topic assigned to this date yet.'}</div>
                </div>
              ) : (
                <form onSubmit={handleSavePlan} className="space-y-2.5 pt-1">
                  <input
                    type="text"
                    value={planForm.planModule}
                    onChange={(e) => setPlanForm({ ...planForm, planModule: e.target.value })}
                    placeholder="Week / Module label"
                    className="w-full px-3 py-1.5 text-xs border"
                  />
                  <textarea
                    rows={2}
                    required
                    value={planForm.planTopics}
                    onChange={(e) => setPlanForm({ ...planForm, planTopics: e.target.value })}
                    placeholder="Topics planned for this session..."
                    className="w-full px-3 py-1.5 text-xs border"
                  />
                  <select
                    required
                    value={planForm.portalExerciseStatus}
                    onChange={(e) => setPlanForm({ ...planForm, portalExerciseStatus: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border"
                  >
                    <option value="">Select planned portal exercise status</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                  <div className="flex justify-end">
                    <button type="submit" disabled={saving} className="px-4 py-1.5 rounded-xl nx3-button-primary text-xs font-bold">
                      {saving ? 'Saving...' : 'Save Plan'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Reported Summary (visible to everyone once reported!) */}
          {isReported && !editingReport && (
            <div className="glass-surface rounded-2xl p-5 border-emerald-500/40 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-300 font-display font-bold text-sm">
                  <CheckCircle2 className="w-4 h-4" />
                  Reported Slot Summary
                  {session.reported_at && (
                    <span className="text-[11px] font-mono text-slate-400 font-normal">
                      · {formatDateTime(session.reported_at)}
                    </span>
                  )}
                </div>
                {canReport && (
                  <button
                    type="button"
                    onClick={() => setEditingReport(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-pill text-xs font-bold text-emerald-600 dark:text-emerald-300"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit Slot Report
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl glass-pill p-3">
                  <span className="text-slate-400 block text-[10px] font-bold uppercase">Outcome</span>
                  <span className="font-bold capitalize text-slate-900 dark:text-white">{session.day_outcome}</span>
                </div>
                <div className="rounded-xl glass-pill p-3">
                  <span className="text-slate-400 block text-[10px] font-bold uppercase">Delivered Hrs</span>
                  <span className="font-mono font-bold text-emerald-500">
                    {session.actual_minutes !== null && session.actual_minutes !== undefined
                      ? `${(Number(session.actual_minutes) / 60).toFixed(1)}h`
                      : 'Not reported'}
                  </span>
                </div>
                <div className="rounded-xl glass-pill p-3">
                  <span className="text-slate-400 block text-[10px] font-bold uppercase">Attendance</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {attendancePctForSession(session) !== null
                      ? `${session.students_present}/${session.students_total} = ${attendancePctForSession(session)}%`
                      : 'N/A'}
                  </span>
                </div>
                <div className="rounded-xl glass-pill p-3">
                  <span className="text-slate-400 block text-[10px] font-bold uppercase">Portal Practice</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {session.reported_portal_exercise_status || 'Not reported'}
                  </span>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <span className="font-bold text-slate-500 dark:text-slate-400 uppercase text-[10px] block">Topics Covered</span>
                  <p className="text-slate-800 dark:text-slate-100 mt-0.5 leading-relaxed">{session.topics_covered || session.report_summary}</p>
                </div>
                {(session.topics_not_covered || session.reason_if_different) && (
                  <div>
                    <span className="font-bold text-rose-500 uppercase text-[10px] block">Not Covered / Reason if Different</span>
                    <p className="text-slate-700 dark:text-slate-300 mt-0.5">{session.topics_not_covered || session.reason_if_different}</p>
                  </div>
                )}
                {Array.isArray(session.flagged_learners) && session.flagged_learners.length > 0 && (
                  <div>
                    <span className="font-bold text-amber-500 uppercase text-[10px] block">Learners Needing Attention</span>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {session.flagged_learners.map((fl, idx) => (
                        <span key={idx} className="px-2.5 py-1 rounded-lg glass-pill font-mono text-[11px]">
                          {fl.rollNo}: {fl.concern}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Direct Slot Reporting Form */}
          {editingReport && canReport && (
            <form noValidate onSubmit={handleSaveReport} className="glass-surface rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-extrabold text-emerald-600 dark:text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> Report This Slot ({session.slot_section} · {session.time_label})
                </h3>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-pill text-xs font-semibold cursor-pointer hover:border-emerald-500/50">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
                  Import Student Test CSV
                  <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleAssessmentUpload} />
                </label>
              </div>

              {assessmentSummary && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
                  <strong className="text-emerald-600 dark:text-emerald-300">{assessmentSummary.uploadName}</strong>:
                  {' '}{assessmentSummary.completedCount}/{assessmentSummary.totalStudents} completed (Avg {assessmentSummary.avgPercentage}%)
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Outcome</label>
                  <select
                    required
                    value={reportForm.dayOutcome}
                    onChange={(e) => setReportForm({ ...reportForm, dayOutcome: e.target.value })}
                    className="w-full px-3 py-2 text-xs border"
                  >
                    <option value="">Select outcome</option>
                    <option value="conducted">Conducted</option>
                    <option value="partial">Partial</option>
                    <option value="rescheduled">Rescheduled</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Delivered Mins</label>
                  <input
                    type="number"
                    min="0"
                    max="480"
                    required
                    value={reportForm.actualMinutes}
                    onChange={(e) => setReportForm({ ...reportForm, actualMinutes: e.target.value })}
                    className="w-full px-3 py-2 text-xs border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Students Present</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required={['conducted', 'partial'].includes(reportForm.dayOutcome)}
                    placeholder="e.g. 63"
                    value={reportForm.studentsPresent}
                    onChange={(e) => setReportForm({ ...reportForm, studentsPresent: e.target.value })}
                    className="w-full px-3 py-2 text-xs border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Class Strength</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required={['conducted', 'partial'].includes(reportForm.dayOutcome)}
                    placeholder="e.g. 75"
                    value={reportForm.studentsTotal}
                    onChange={(e) => setReportForm({ ...reportForm, studentsTotal: e.target.value })}
                    className="w-full px-3 py-2 text-xs border font-mono"
                  />
                </div>
                <div className="rounded-xl glass-pill px-3 py-2 text-xs">
                  <span className="block text-[10px] font-semibold uppercase text-slate-400">Calculated Attendance</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-300">
                    {attendancePct === null
                      ? 'Enter present / strength'
                      : `${attendancePresent}/${attendanceStrength} x 100 = ${attendancePct}%`}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Learners Below 75%</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 12"
                    value={reportForm.learnersBelow75}
                    onChange={(e) => setReportForm({ ...reportForm, learnersBelow75: e.target.value })}
                    className="w-full px-3 py-2 text-xs border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Pass Rate %</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    placeholder="N/A"
                    value={reportForm.passRatePct}
                    onChange={(e) => setReportForm({ ...reportForm, passRatePct: e.target.value })}
                    className="w-full px-3 py-2 text-xs border font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Portal Exercise</label>
                  <select
                    required
                    value={reportForm.portalExerciseStatus}
                    onChange={(e) => setReportForm({ ...reportForm, portalExerciseStatus: e.target.value })}
                    className="w-full px-3 py-2 text-xs border"
                  >
                    <option value="">Select actual status</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Topics Covered in This Slot</label>
                <textarea
                  rows={2}
                  required
                  value={reportForm.topicsCovered}
                  onChange={(e) => setReportForm({ ...reportForm, topicsCovered: e.target.value })}
                  placeholder="Enter exact topics covered during this session..."
                  className="w-full px-3 py-2 text-xs border"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Not Covered (Carry-over)</label>
                  <input
                    type="text"
                    value={reportForm.topicsNotCovered}
                    onChange={(e) => setReportForm({ ...reportForm, topicsNotCovered: e.target.value })}
                    placeholder="Topics missed or carried over..."
                    className="w-full px-3 py-2 text-xs border"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Reason if Different</label>
                  <input
                    type="text"
                    value={reportForm.reasonIfDifferent}
                    onChange={(e) => setReportForm({ ...reportForm, reasonIfDifferent: e.target.value })}
                    placeholder="e.g., Internet issue, doubts, N/A..."
                    className="w-full px-3 py-2 text-xs border"
                  />
                </div>
              </div>

              {/* Flagged Learners (Roll numbers for Weekly Report Section 3) */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold">Learners Needing Attention (Roll Numbers)</label>
                <div className="grid sm:grid-cols-[140px_1fr_1fr_auto] gap-2">
                  <input
                    type="text"
                    placeholder="Roll no. (25BAI...)"
                    value={newFlag.rollNo}
                    onChange={(e) => setNewFlag({ ...newFlag, rollNo: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Concern (e.g. 0% attendance)"
                    value={newFlag.concern}
                    onChange={(e) => setNewFlag({ ...newFlag, concern: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border"
                  />
                  <input
                    type="text"
                    placeholder="Action taken or planned"
                    value={newFlag.actionTaken}
                    onChange={(e) => setNewFlag({ ...newFlag, actionTaken: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border"
                  />
                  <button
                    type="button"
                    onClick={handleAddFlaggedLearner}
                    className="px-3 py-1.5 rounded-xl glass-pill text-xs font-bold text-emerald-500 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
                {reportForm.flaggedLearners.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {reportForm.flaggedLearners.map((fl, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg glass-pill text-[11px] font-mono">
                        {fl.rollNo} ({fl.concern})
                        <button
                          type="button"
                          onClick={() =>
                            setReportForm((p) => ({
                              ...p,
                              flaggedLearners: p.flaggedLearners.filter((_, i) => i !== idx),
                            }))
                          }
                          className="text-rose-500"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                {Number(session.session_number) === 3 && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Next Week Plan <span className="text-emerald-500">(Session 3 · applies to the whole week)</span>
                    </label>
                    <input
                      type="text"
                      value={reportForm.nextWeekPlan}
                      onChange={(e) => setReportForm({ ...reportForm, nextWeekPlan: e.target.value })}
                      placeholder="Topics planned for next week..."
                      className="w-full px-3 py-2 text-xs border"
                    />
                  </div>
                )}
                <div className={Number(session.session_number) === 3 ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-semibold mb-1">Anything We Should Know / Help Needed</label>
                  <input
                    type="text"
                    value={reportForm.supportNeeded}
                    onChange={(e) => setReportForm({ ...reportForm, supportNeeded: e.target.value })}
                    placeholder="Notes or coordinator support needed..."
                    className="w-full px-3 py-2 text-xs border"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                {isReported && (
                  <button
                    type="button"
                    onClick={() => setEditingReport(false)}
                    className="px-4 py-2 text-xs font-semibold rounded-xl glass-pill"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold rounded-xl nx3-button-primary"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {saving ? 'Saving...' : isReported ? 'Update Slot Report' : 'Submit Slot Report'}
                </button>
              </div>
            </form>
          )}

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              {isPrivileged && (
                <button
                  type="button"
                  onClick={handleDeleteSession}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Slot
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {onOpenDay && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenDay(session.session_date);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl glass-pill text-xs font-semibold"
                >
                  <Calendar className="w-3.5 h-3.5" /> Focus Day
                </button>
              )}
              <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl glass-pill text-xs font-semibold">
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
