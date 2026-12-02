-- TaskUpCard Normalized PostgreSQL Schema (Neon Serverless)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Roles
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(40) UNIQUE NOT NULL,
  label VARCHAR(80) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  username VARCHAR(60) UNIQUE NOT NULL,
  email VARCHAR(160) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_url TEXT,
  phone VARCHAR(40),
  location VARCHAR(120),
  specialty VARCHAR(120),
  hourly_rate NUMERIC(10, 2) DEFAULT 0,
  skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  bio TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'deactivated')),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_token VARCHAR(128),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- 3. Projects
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) UNIQUE NOT NULL,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  manager_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('planning', 'active', 'on_hold', 'completed', 'archived')),
  start_date DATE,
  end_date DATE,
  color VARCHAR(20) NOT NULL DEFAULT '#2563EB',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
CREATE INDEX IF NOT EXISTS idx_projects_manager ON projects(manager_id);

-- 4. Project Members
CREATE TABLE IF NOT EXISTS project_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_role VARCHAR(40) NOT NULL DEFAULT 'contributor',
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);

-- Sequence for human-readable task codes (e.g. TUC-101)
CREATE SEQUENCE IF NOT EXISTS task_code_seq START WITH 101;

-- 5. Tasks
CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_code VARCHAR(24) UNIQUE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  creator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  title VARCHAR(240) NOT NULL,
  description TEXT DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'todo', 'in_progress', 'under_review', 'revision_required', 'completed', 'cancelled')),
  priority VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  assigned_date DATE,
  start_date DATE,
  due_date TIMESTAMPTZ,
  estimated_hours NUMERIC(8, 2) NOT NULL DEFAULT 0,
  actual_hours NUMERIC(8, 2) NOT NULL DEFAULT 0,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  parent_task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_task_id UUID REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS migrated_subtask_id UUID;
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_migrated_subtask ON tasks(migrated_subtask_id);

CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_archived ON tasks(is_archived);

-- 6. Task Assignees
CREATE TABLE IF NOT EXISTS task_assignees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_task_assignees_user ON task_assignees(user_id);

-- 7. Subtasks
CREATE TABLE IF NOT EXISTS subtasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title VARCHAR(240) NOT NULL,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
  due_date DATE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);

-- 8. Task Checklists
CREATE TABLE IF NOT EXISTS task_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title VARCHAR(160) NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_checklists_task ON task_checklists(task_id);

-- 9. Task Checklist Items
CREATE TABLE IF NOT EXISTS task_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id UUID NOT NULL REFERENCES task_checklists(id) ON DELETE CASCADE,
  label VARCHAR(240) NOT NULL,
  is_checked BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_checklist_items_checklist ON task_checklist_items(checklist_id);

-- 10. Tags
CREATE TABLE IF NOT EXISTS tags (
  id SERIAL PRIMARY KEY,
  name VARCHAR(50) UNIQUE NOT NULL,
  color VARCHAR(20) NOT NULL DEFAULT '#475569',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Task Tags
CREATE TABLE IF NOT EXISTS task_tags (
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, tag_id)
);

-- 12. Task Watchers
CREATE TABLE IF NOT EXISTS task_watchers (
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, user_id)
);

-- Preserve legacy subtasks as individual child task cards.
INSERT INTO tasks (
  task_code, project_id, creator_id, title, status, priority, assigned_date,
  due_date, position, completed_at, parent_task_id, migrated_subtask_id, created_at, updated_at
)
SELECT
  'TUC-' || nextval('task_code_seq'),
  parent.project_id,
  parent.creator_id,
  subtask.title,
  CASE WHEN subtask.is_completed THEN 'completed' ELSE 'todo' END,
  parent.priority,
  COALESCE(parent.assigned_date, subtask.created_at::date),
  subtask.due_date::timestamptz,
  subtask.position,
  CASE WHEN subtask.is_completed THEN subtask.updated_at ELSE NULL END,
  parent.id,
  subtask.id,
  subtask.created_at,
  subtask.updated_at
FROM subtasks subtask
JOIN tasks parent ON parent.id = subtask.task_id
WHERE NOT EXISTS (
  SELECT 1 FROM tasks migrated WHERE migrated.migrated_subtask_id = subtask.id
);

INSERT INTO task_assignees (task_id, user_id, assigned_by)
SELECT child.id, subtask.assignee_id, parent.creator_id
FROM tasks child
JOIN subtasks subtask ON subtask.id = child.migrated_subtask_id
JOIN tasks parent ON parent.id = subtask.task_id
WHERE subtask.assignee_id IS NOT NULL
ON CONFLICT (task_id, user_id) DO NOTHING;

INSERT INTO task_watchers (task_id, user_id)
SELECT child.id, subtask.assignee_id
FROM tasks child
JOIN subtasks subtask ON subtask.id = child.migrated_subtask_id
WHERE subtask.assignee_id IS NOT NULL
ON CONFLICT (task_id, user_id) DO NOTHING;

-- 13. Task Comments
CREATE TABLE IF NOT EXISTS task_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES task_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_edited BOOLEAN NOT NULL DEFAULT FALSE,
  edited_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id);
CREATE INDEX IF NOT EXISTS idx_task_comments_parent ON task_comments(parent_id);

-- 14. Task Attachments
CREATE TABLE IF NOT EXISTS task_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  original_name VARCHAR(255) NOT NULL,
  stored_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  file_size BIGINT NOT NULL,
  storage_provider VARCHAR(40) NOT NULL DEFAULT 'local_object_store',
  storage_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_attachments_task ON task_attachments(task_id);

-- 15. Comment Attachments
CREATE TABLE IF NOT EXISTS comment_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id UUID NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  original_name VARCHAR(255) NOT NULL,
  stored_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  file_size BIGINT NOT NULL,
  storage_provider VARCHAR(40) NOT NULL DEFAULT 'local_object_store',
  storage_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comment_attachments_comment ON comment_attachments(comment_id);

-- 16. Time Entries
CREATE TABLE IF NOT EXISTS time_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hours NUMERIC(8, 2) NOT NULL CHECK (hours > 0),
  description VARCHAR(240),
  logged_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_time_entries_task ON time_entries(task_id);

-- 17. Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  type VARCHAR(50) NOT NULL,
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  link TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read, created_at DESC);

-- 18. Activity Logs
CREATE TABLE IF NOT EXISTS activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(80) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_task ON activity_logs(task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_project ON activity_logs(project_id, created_at DESC);

-- 19. Invitations
CREATE TABLE IF NOT EXISTS invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(160) NOT NULL,
  name VARCHAR(120) NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  project_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  specialty VARCHAR(120),
  skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  token VARCHAR(128) UNIQUE NOT NULL,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invitations_token ON invitations(token);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email);

-- 20. Password Reset Tokens
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token VARCHAR(128) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_token ON password_reset_tokens(token);

-- 21. Application Settings (Super Admin configuration)
CREATE TABLE IF NOT EXISTS app_settings (
  key VARCHAR(80) PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 22. Training Batches
CREATE OR REPLACE FUNCTION normalize_training_key(input TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT trim(regexp_replace(lower(COALESCE(input, '')), '[^a-z0-9]+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION training_course_key(input TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT COALESCE(
    (regexp_match(upper(COALESCE(input, '')), '[A-Z]{2,}[0-9]{3,}'))[1],
    normalize_training_key(input)
  )
$$;

CREATE OR REPLACE FUNCTION training_program_key(program_name TEXT, institution TEXT, course_name TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT concat_ws(
    '|',
    normalize_training_key(program_name),
    normalize_training_key(institution),
    training_course_key(course_name)
  )
$$;

CREATE TABLE IF NOT EXISTS training_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code VARCHAR(60) UNIQUE NOT NULL,
  program_name VARCHAR(200) NOT NULL,
  institution VARCHAR(160) NOT NULL DEFAULT '',
  course_name VARCHAR(200) DEFAULT '',
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 23. Training Sessions (Timetable blocks, Plan of Execution, and Day Reports)
CREATE TABLE IF NOT EXISTS training_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID REFERENCES training_batches(id) ON DELETE SET NULL,
  trainer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trainer_code VARCHAR(40) DEFAULT '',
  batch_code VARCHAR(60) NOT NULL,
  program_name VARCHAR(200) NOT NULL DEFAULT '',
  institution VARCHAR(160) NOT NULL DEFAULT '',
  course_name VARCHAR(200) DEFAULT '',
  program_key TEXT NOT NULL DEFAULT '',
  session_date DATE NOT NULL,
  weekday VARCHAR(20) NOT NULL,
  start_time VARCHAR(16) NOT NULL,
  end_time VARCHAR(16) NOT NULL,
  time_label VARCHAR(40) NOT NULL,
  period VARCHAR(20) NOT NULL DEFAULT 'Forenoon',
  slot_section VARCHAR(40) NOT NULL,
  class_id VARCHAR(40) DEFAULT '',
  venue VARCHAR(160) DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 0,
  is_week_off BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(32) NOT NULL DEFAULT 'not_planned' CHECK (
    status IN ('not_planned', 'planned', 'reported', 'planned_not_reported', 'nothing_posted', 'cancelled', 'week_off')
  ),
  plan_module VARCHAR(240) DEFAULT '',
  plan_topics TEXT DEFAULT '',
  portal_exercise_status VARCHAR(20) DEFAULT '',
  planned_at TIMESTAMPTZ,
  planned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  day_outcome VARCHAR(32) DEFAULT 'pending' CHECK (
    day_outcome IN ('pending', 'conducted', 'partial', 'rescheduled', 'cancelled', 'off')
  ),
  topics_covered TEXT DEFAULT '',
  report_summary TEXT DEFAULT '',
  students_present INTEGER,
  students_total INTEGER,
  test_completed_count INTEGER,
  test_avg_percentage NUMERIC(5, 2),
  blockers TEXT DEFAULT '',
  actual_minutes INTEGER DEFAULT 0,
  reported_at TIMESTAMPTZ,
  reported_by UUID REFERENCES users(id) ON DELETE SET NULL,
  source_type VARCHAR(32) NOT NULL DEFAULT 'manual',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_training_sessions_trainer_date ON training_sessions(trainer_id, session_date);
CREATE INDEX IF NOT EXISTS idx_training_sessions_date ON training_sessions(session_date);
CREATE INDEX IF NOT EXISTS idx_training_sessions_batch ON training_sessions(batch_code);

ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS program_key TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS training_timetable_locks (
  trainer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_key TEXT NOT NULL,
  program_name VARCHAR(200) NOT NULL,
  institution VARCHAR(160) NOT NULL DEFAULT '',
  course_name VARCHAR(200) NOT NULL DEFAULT '',
  batch_code VARCHAR(60) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (trainer_id, program_key)
);

-- 24. Daily End-of-Day (EOD) Updates
CREATE TABLE IF NOT EXISTS daily_eod_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  update_date DATE NOT NULL,
  summary TEXT NOT NULL,
  highlights TEXT DEFAULT '',
  blockers TEXT DEFAULT '',
  completed_task_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  hours_worked NUMERIC(5, 2) NOT NULL DEFAULT 0,
  training_minutes INTEGER NOT NULL DEFAULT 0,
  mood_status VARCHAR(32) NOT NULL DEFAULT 'on_track',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, update_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_eod_date ON daily_eod_updates(update_date DESC, user_id);

-- 25. Student Assessment Summaries (from Assessment CSV uploads)
CREATE TABLE IF NOT EXISTS session_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES training_sessions(id) ON DELETE CASCADE,
  trainer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  batch_code VARCHAR(60) DEFAULT '',
  upload_name VARCHAR(200) NOT NULL,
  total_students INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  not_completed_count INTEGER NOT NULL DEFAULT 0,
  avg_score NUMERIC(6, 2) NOT NULL DEFAULT 0,
  avg_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0,
  dept_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  top_performers JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_assessments_session ON session_assessments(session_id);

-- 26. Program Planner (Week-by-week / Day-by-day syllabus plan imported via Excel/CSV)
CREATE TABLE IF NOT EXISTS program_planner (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_name VARCHAR(200) NOT NULL DEFAULT '',
  institution VARCHAR(160) NOT NULL DEFAULT '',
  track_name VARCHAR(200) NOT NULL DEFAULT '',
  week_label VARCHAR(60) NOT NULL DEFAULT '',
  week_number INTEGER NOT NULL DEFAULT 0,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  session_number INTEGER NOT NULL DEFAULT 0,
  session_date DATE,
  weekday VARCHAR(20) DEFAULT '',
  topic_area VARCHAR(160) NOT NULL DEFAULT '',
  topics_to_cover TEXT NOT NULL,
  next_week_topics TEXT DEFAULT '',
  planned_hours NUMERIC(5, 2) NOT NULL DEFAULT 0,
  batch_code VARCHAR(60) DEFAULT '',
  program_key TEXT NOT NULL DEFAULT '',
  planner_key TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_program_planner_dates ON program_planner(start_date, end_date);

ALTER TABLE program_planner ADD COLUMN IF NOT EXISTS program_key TEXT NOT NULL DEFAULT '';
ALTER TABLE program_planner ADD COLUMN IF NOT EXISTS planner_key TEXT NOT NULL DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS program_key TEXT NOT NULL DEFAULT '';

UPDATE training_sessions
SET program_key = training_program_key(program_name, institution, course_name)
WHERE program_key = '';

UPDATE program_planner
SET program_key = training_program_key(program_name, institution, track_name)
WHERE program_key = '';

UPDATE program_planner
SET planner_key = concat_ws(
  '|',
  program_key,
  normalize_training_key(batch_code),
  week_number::TEXT,
  session_number::TEXT,
  normalize_training_key(weekday),
  COALESCE(session_date, start_date)::TEXT
)
WHERE planner_key = '';

-- Remove legacy fixture sessions so they cannot conflict with real timetables.
DELETE FROM training_sessions WHERE source_type = 'seed';

WITH ranked_sessions AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY trainer_id, session_date, start_time, end_time
      ORDER BY
        (
          reported_at IS NOT NULL OR reported_by IS NOT NULL
          OR COALESCE(actual_minutes, 0) <> 0
          OR COALESCE(topics_covered, '') <> ''
          OR COALESCE(report_summary, '') <> ''
          OR EXISTS (SELECT 1 FROM session_assessments assessment WHERE assessment.session_id = training_sessions.id)
        ) DESC,
        (source_type = 'excel_import') DESC,
        created_at ASC,
        id ASC
    ) AS duplicate_number,
    (
      reported_at IS NOT NULL OR reported_by IS NOT NULL
      OR COALESCE(actual_minutes, 0) <> 0
      OR COALESCE(topics_covered, '') <> ''
      OR COALESCE(report_summary, '') <> ''
      OR EXISTS (SELECT 1 FROM session_assessments assessment WHERE assessment.session_id = training_sessions.id)
    ) AS has_report_data
  FROM training_sessions
  WHERE source_type <> 'seed'
)
DELETE FROM training_sessions session
USING ranked_sessions duplicate
WHERE session.id = duplicate.id
  AND duplicate.duplicate_number > 1
  AND NOT duplicate.has_report_data;

DROP INDEX IF EXISTS idx_training_sessions_import_slot;
CREATE UNIQUE INDEX IF NOT EXISTS idx_training_sessions_trainer_slot_time
ON training_sessions (
  trainer_id, session_date, start_time, end_time
)
WHERE source_type <> 'seed';

CREATE UNIQUE INDEX IF NOT EXISTS idx_program_planner_key
ON program_planner(planner_key)
WHERE planner_key <> '';

INSERT INTO training_timetable_locks (
  trainer_id, program_key, program_name, institution, course_name, batch_code, start_date, end_date
)
SELECT
  trainer_id,
  program_key,
  MIN(program_name),
  MIN(institution),
  MIN(course_name),
  MIN(batch_code),
  MIN(session_date),
  MAX(session_date)
FROM training_sessions
WHERE source_type = 'excel_import' AND program_key <> ''
GROUP BY trainer_id, program_key
ON CONFLICT (trainer_id, program_key) DO NOTHING;

-- Extend training_sessions with full weekly report & planner tracking columns
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS topics_not_covered TEXT DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS reason_if_different TEXT DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS learners_below_75 INTEGER;
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS avg_attendance_pct NUMERIC(5, 2);
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS pass_rate_pct NUMERIC(5, 2);
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS flagged_learners JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS next_week_plan TEXT DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS support_needed TEXT DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS week_label VARCHAR(40) DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS session_number INTEGER DEFAULT 1;
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS slots_label VARCHAR(120) DEFAULT '';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS reported_portal_exercise_status VARCHAR(20) NOT NULL DEFAULT '';

-- 27. Saved / Edited Weekly Reports (Individual Trainer & Super Admin Team)
CREATE TABLE IF NOT EXISTS weekly_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_type VARCHAR(20) NOT NULL CHECK (report_type IN ('trainer', 'team')),
  trainer_id UUID REFERENCES users(id) ON DELETE CASCADE,
  week_label VARCHAR(60) NOT NULL DEFAULT '',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_weekly_reports_lookup ON weekly_reports(report_type, start_date, end_date, trainer_id);

ALTER TABLE training_batches ALTER COLUMN institution SET DEFAULT '';
ALTER TABLE training_sessions ALTER COLUMN program_name SET DEFAULT '';
ALTER TABLE training_sessions ALTER COLUMN institution SET DEFAULT '';
ALTER TABLE training_sessions ALTER COLUMN course_name SET DEFAULT '';
ALTER TABLE training_sessions ALTER COLUMN duration_minutes SET DEFAULT 0;
ALTER TABLE program_planner ALTER COLUMN program_name SET DEFAULT '';
ALTER TABLE program_planner ALTER COLUMN institution SET DEFAULT '';
ALTER TABLE program_planner ALTER COLUMN track_name SET DEFAULT '';
ALTER TABLE program_planner ALTER COLUMN week_label SET DEFAULT '';
ALTER TABLE program_planner ALTER COLUMN week_number SET DEFAULT 0;
ALTER TABLE program_planner ALTER COLUMN session_number SET DEFAULT 0;
ALTER TABLE program_planner ALTER COLUMN planned_hours SET DEFAULT 0;
ALTER TABLE weekly_reports ALTER COLUMN week_label SET DEFAULT '';
