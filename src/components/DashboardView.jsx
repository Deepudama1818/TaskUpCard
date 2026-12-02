import { useEffect, useState } from 'react';
import {
  Chart as ChartJS,
  ArcElement,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
} from 'chart.js';
import { Doughnut, Bar } from 'react-chartjs-2';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock,
  FolderKanban,
  ListTodo,
  Play,
  Plus,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import { apiRequest, formatDate, formatDateTime, getPriorityMeta, getStatusMeta, isTaskOverdue } from '../utils/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import Avatar from './Avatar.jsx';
import { TiltGlassCard, WorkspaceCore3D } from './Glass3D.jsx';
import SessionWorkspaceModal from './SessionWorkspaceModal.jsx';

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

export default function DashboardView({ onOpenTask, onNavigate, refreshSignal, onTriggerRefresh }) {
  const { user, isPrivileged, theme } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeSession, setActiveSession] = useState(null);

  const loadDashboard = () => {
    setLoading(true);
    apiRequest('/api/analytics/dashboard')
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDashboard();
  }, [refreshSignal]);

  if (loading && !data) {
    return (
      <div className="nx3 nx3-dashboard space-y-6">
        <div className="nx3-skeleton h-44 rounded-3xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="nx3-skeleton h-28 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const kpis = data?.kpis || {};
  const todaySessions = data?.todaySessions || [];

  const taskDestination = isPrivileged ? 'all-tasks' : 'my-tasks';
  const kpiCards = [
    { label: 'Training sessions', value: kpis.total_sessions ?? 0, note: `${kpis.reported_sessions ?? 0} reported · ${kpis.planned_sessions ?? 0} planned`, icon: CalendarDays, tone: 'mint', target: 'calendar' },
    { label: 'MS Minutes', value: `${Math.floor((kpis.total_ms_minutes || 0) / 60)}h ${(kpis.total_ms_minutes || 0) % 60}m`, note: 'Verified training time', icon: Clock, tone: 'cyan', target: 'calendar' },
    { label: 'Pending reports', value: kpis.overdue_reports ?? 0, note: 'Past slots awaiting slot report', icon: CircleAlert, tone: (kpis.overdue_reports || 0) > 0 ? 'red' : 'mint', target: 'calendar' },
    { label: 'Total tasks', value: kpis.total_tasks ?? '—', note: `${kpis.completed_tasks ?? 0} completed`, icon: ListTodo, tone: 'blue', target: taskDestination },
    { label: 'To do', value: kpis.todo_tasks ?? '—', note: 'Waiting to be picked up', icon: CircleDashed, tone: 'cyan', target: taskDestination },
    { label: 'In progress', value: kpis.in_progress_tasks ?? '—', note: 'Currently active', icon: Play, tone: 'blue', target: taskDestination },
    { label: 'Overdue tasks', value: kpis.overdue_tasks ?? '—', note: 'Past due date', icon: AlertTriangle, tone: 'red', target: taskDestination },
    { label: isPrivileged ? 'Freelancers' : 'Active projects', value: isPrivileged ? (kpis.total_freelancers ?? '—') : (kpis.active_projects ?? '—'), note: isPrivileged ? `${kpis.active_projects ?? 0} active projects` : 'Shared delivery boards', icon: isPrivileged ? UsersRound : FolderKanban, tone: 'violet', target: isPrivileged ? 'freelancers' : 'projects' },
  ];

  const chartText = theme === 'dark' ? '#94a3b8' : '#526177';
  const chartGrid = theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(148,163,184,0.18)';

  const statusChartData = {
    labels: ['To Do / Open', 'In Progress', 'Under Review', 'Revision Req.', 'Completed'],
    datasets: [
      {
        data: [
          kpis.todo_tasks || 0,
          kpis.in_progress_tasks || 0,
          kpis.under_review_tasks || 0,
          kpis.revision_tasks || 0,
          kpis.completed_tasks || 0,
        ],
        backgroundColor: ['#06b6d4', '#60a5fa', '#eab308', '#f43f5e', '#22D3A5'],
        hoverOffset: 5,
        spacing: 4,
        borderWidth: 0,
      },
    ],
  };

  const projectProgress = data?.projectProgress || [];
  const projectBarData = {
    labels: projectProgress.map((p) => p.code),
    datasets: [
      {
        label: 'Completion %',
        data: projectProgress.map((p) => p.percentage),
        backgroundColor: '#22D3A5',
        borderRadius: 8,
        barThickness: 26,
      },
    ],
  };

  return (
    <div className="nx3 nx3-dashboard space-y-6">
      {/* Workspace overview */}
      <TiltGlassCard className="rounded-3xl p-5 sm:p-7" maxTilt={2.5}>
        <div className="grid lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-8 space-y-4">
            <div className="nx3-kicker">
              <Activity size={14} /> WORKSPACE / LIVE GLASS COMMAND
            </div>
            <h1 className="font-display text-2xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white leading-tight">
              Welcome back, <span className="text-emerald-500">{user?.name?.split(' ')[0] || 'there'}</span>
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              {isPrivileged
                ? 'Monitor team tasks, upload Excel planners and timetables, track slot completion, and generate Weekly Team Reports in real time.'
                : 'Your training timetable, Plan of Execution, and assigned tasks are synced here. Click any calendar slot to submit its report.'}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="nx3-button nx3-button-primary"
              >
                <CalendarDays size={16} /> Open Training Calendar
              </button>
              <button
                type="button"
                onClick={() => onNavigate(taskDestination)}
                className="nx3-button nx3-button-secondary"
              >
                <ListTodo size={15} /> {isPrivileged ? 'All Tasks' : 'My Tasks'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-4 flex items-center justify-center">
            <WorkspaceCore3D size={190} />
          </div>
        </div>
      </TiltGlassCard>

      {/* Today's Training Sessions Strip */}
      <section className="glass-surface rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-500" />
              Today&apos;s Training Sessions ({todaySessions.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Click any scheduled slot to view the Plan of Execution and report the session directly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="nx3-inline-link"
          >
            Full Week Timetable <ArrowUpRight size={14} />
          </button>
        </div>

        {todaySessions.length === 0 ? (
          <div className="p-5 rounded-2xl border border-dashed border-slate-300/60 dark:border-white/10 text-center text-xs text-slate-500 dark:text-slate-400">
            No training blocks scheduled for today. Open the Calendar to browse the week or submit a report from a scheduled slot.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {todaySessions.map((s) => {
              const isReported = Boolean(s.reported_at || s.status === 'reported');
              const isPlanned = Boolean(s.planned_at || s.plan_topics);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveSession(s)}
                  className={`rounded-2xl p-4 text-left border backdrop-blur-md transition-all hover:-translate-y-0.5 space-y-2.5 ${
                    isReported
                      ? 'bg-emerald-500/12 border-emerald-400/40'
                      : isPlanned
                      ? 'bg-teal-500/12 border-teal-400/40'
                      : 'bg-indigo-500/10 border-indigo-400/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-300">
                      Slot {s.slot_section} · #{s.class_id || '—'}
                    </span>
                    <span className="flex items-center gap-1 font-mono text-[10px]">
                      <span className={`px-1.5 py-0.5 rounded ${isPlanned ? 'bg-teal-500/30 font-bold' : 'bg-slate-500/20 opacity-60'}`}>P</span>
                      <span className={`px-1.5 py-0.5 rounded ${isReported ? 'bg-emerald-500/35 font-bold' : 'bg-slate-500/20 opacity-60'}`}>R</span>
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {s.time_label} · {s.period}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {isPrivileged ? `${s.trainer_name} · ` : ''}
                    {s.topics_covered || s.plan_topics || 'Tap to Plan or Report Day'}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Workspace metrics */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3.5" aria-label="Workspace metrics">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigate(card.target)}
              className={`nx3-stat-card tone-${card.tone}`}
            >
              <span className="nx3-stat-top">
                <span className="nx3-stat-label">{card.label}</span>
                <span className="nx3-stat-icon"><Icon size={16} strokeWidth={1.8} /></span>
              </span>
              <span className="nx3-stat-value">{card.value}</span>
              <span className="nx3-stat-bottom">
                <span className="truncate">{card.note}</span>
                <ArrowUpRight size={14} />
              </span>
            </button>
          );
        })}
      </section>

      {/* Analytics Charts */}
      <section className="grid lg:grid-cols-12 gap-4">
        <div className="nx3-panel lg:col-span-5 glass-surface rounded-3xl p-5">
          <div className="nx3-panel-heading">
            <div>
              <h2>Task status</h2>
              <p>Distribution across workflow stages</p>
            </div>
            <span className="nx3-panel-mark">LIVE</span>
          </div>
          <div className="mt-5 h-56 flex items-center justify-center">
            {kpis.total_tasks > 0 ? (
              <Doughnut
                data={statusChartData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  cutout: '68%',
                  plugins: {
                    legend: {
                      position: 'right',
                      labels: { color: chartText, boxWidth: 8, boxHeight: 8, padding: 14, usePointStyle: true, font: { family: 'Nunito', size: 11, weight: 700 } },
                    },
                    tooltip: { backgroundColor: theme === 'dark' ? '#0f172a' : '#0f172a', padding: 10 },
                  },
                }}
              />
            ) : (
              <p className="nx3-empty-note">{data ? 'No tasks recorded yet.' : 'Task analytics are unavailable.'}</p>
            )}
          </div>
        </div>

        <div className="nx3-panel lg:col-span-7 glass-surface rounded-3xl p-5">
          <div className="nx3-panel-heading">
            <div>
              <h2>Project progress</h2>
              <p>Completion across active projects</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="nx3-inline-link"
            >
              All projects <ArrowUpRight size={14} />
            </button>
          </div>
          <div className="mt-5 h-56">
            {projectProgress.length > 0 ? (
              <Bar
                data={projectBarData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  scales: {
                    y: { beginAtZero: true, max: 100, grid: { color: chartGrid }, border: { display: false }, ticks: { color: chartText, callback: (v) => `${v}%`, font: { family: 'JetBrains Mono', size: 10 } } },
                    x: { grid: { display: false }, border: { display: false }, ticks: { color: chartText, font: { family: 'JetBrains Mono', size: 10 } } },
                  },
                  plugins: { legend: { display: false } },
                }}
              />
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">
                No project data available.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Recently Assigned & Upcoming Deadlines */}
      <section className="grid lg:grid-cols-2 gap-6">
        <div className="glass-surface rounded-3xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-base font-bold">Recently Assigned Tasks</h2>
            <button
              type="button"
              onClick={() => onNavigate(taskDestination)}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
            >
              Open board
            </button>
          </div>
          <div className="divide-y divide-slate-200/40 dark:divide-white/5">
            {(data?.recentTasks || []).length === 0 ? (
              <p className="p-5 text-sm text-slate-400">No tasks assigned yet.</p>
            ) : (
              data.recentTasks.map((task) => {
                const statusMeta = getStatusMeta(task.status);
                const priorityMeta = getPriorityMeta(task.priority);
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onOpenTask(task.id)}
                    className="w-full px-5 py-3.5 text-left hover:bg-white/40 dark:hover:bg-white/5 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{task.task_code}</span>
                        <span>·</span>
                        <span className="truncate">{task.project_name}</span>
                        <span>·</span>
                        <span className={priorityMeta.textColor}>{priorityMeta.label}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-xs font-semibold ${statusMeta.textColor}`}>
                        {statusMeta.label}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400 tabular-nums">
                        {formatDate(task.due_date)}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="glass-surface rounded-3xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-base font-bold">Upcoming Deadlines</h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
            >
              Calendar
            </button>
          </div>
          <div className="divide-y divide-slate-200/40 dark:divide-white/5">
            {(data?.upcomingDeadlines || []).length === 0 ? (
              <p className="p-5 text-sm text-slate-400">No upcoming deadlines scheduled.</p>
            ) : (
              data.upcomingDeadlines.map((task) => {
                const overdue = isTaskOverdue(task);
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onOpenTask(task.id)}
                    className="w-full px-5 py-3.5 text-left hover:bg-white/40 dark:hover:bg-white/5 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                        {task.task_code} · {task.project_name}
                      </div>
                    </div>
                    <div className={`text-xs font-mono font-bold shrink-0 ${overdue ? 'text-rose-500' : 'text-slate-500'}`}>
                      {formatDate(task.due_date)}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Freelancer Workload (Admin / PM) + Recent Activity */}
      <section className="grid lg:grid-cols-12 gap-6">
        {isPrivileged && (
          <div className="lg:col-span-6 glass-surface rounded-3xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Freelancer Workload</h2>
              <button
                type="button"
                onClick={() => onNavigate('freelancers')}
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
              >
                Directory
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-100/50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left font-bold px-5 py-2.5">Contributor</th>
                    <th className="text-right font-bold px-4 py-2.5">Active</th>
                    <th className="text-right font-bold px-5 py-2.5">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/40 dark:divide-white/5">
                  {(data?.freelancerWorkload || []).map((f) => (
                    <tr key={f.id} className="hover:bg-white/40 dark:hover:bg-white/5">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar user={f} size="sm" />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {f.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {f.specialty || 'Freelancer'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-blue-600 dark:text-blue-400 font-bold">
                        {f.active_count}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-bold">
                        {f.completed_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className={`${isPrivileged ? 'lg:col-span-6' : 'lg:col-span-12'} glass-surface rounded-3xl overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200/50 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-base font-bold">Recent Activity &amp; Deadlines</h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
            >
              View calendar
            </button>
          </div>
          <div className="divide-y divide-slate-200/40 dark:divide-white/5">
            {(data?.recentActivity || []).length === 0 ? (
              <p className="p-5 text-sm text-slate-400">No recent activity logged.</p>
            ) : (
              data.recentActivity.slice(0, 6).map((act) => (
                <div key={act.id} className="px-5 py-3 flex items-start gap-3">
                  <Avatar user={{ name: act.actor_name, avatar_url: act.actor_avatar }} size="xs" className="mt-0.5" />
                  <div className="min-w-0 flex-1 text-sm">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {act.actor_name || 'System'}
                    </span>{' '}
                    <span className="text-slate-600 dark:text-slate-400">
                      {act.action.replace(/_/g, ' ')}
                    </span>
                    {act.task_code && (
                      <>
                        {' · '}
                        <button
                          type="button"
                          onClick={() => act.task_id && onOpenTask(act.task_id)}
                          className="font-mono text-xs text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {act.task_code}
                        </button>
                      </>
                    )}
                    <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {formatDateTime(act.created_at)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <SessionWorkspaceModal
        session={activeSession}
        onClose={() => setActiveSession(null)}
        onSaved={() => {
          loadDashboard();
          onTriggerRefresh?.();
        }}
        onOpenDay={() => {
          setActiveSession(null);
          onNavigate('calendar');
        }}
      />
    </div>
  );
}
