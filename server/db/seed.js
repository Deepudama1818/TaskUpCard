import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'url';
import { pool, withTransaction } from './pool.js';
import { runMigrations } from './migrate.js';

const __filename = fileURLToPath(import.meta.url);

const DEFAULT_SUPER_ADMIN = {
  name: 'Sai Deepak',
  username: 'sai.deepak',
  email: 'sai.deepak@iamneo.ai',
  avatar_url: null,
  phone: null,
  location: null,
  specialty: 'Workspace Administration',
  skills: [],
  bio: 'Workspace Super Admin.',
};

async function ensureDefaultSuperAdmin(passwordHash) {
  const roleRes = await pool.query("SELECT id FROM roles WHERE name = 'super_admin'");
  const projectManagerRoleRes = await pool.query("SELECT id FROM roles WHERE name = 'project_manager'");
  if (roleRes.rowCount === 0 || projectManagerRoleRes.rowCount === 0) return;
  const superAdminRoleId = roleRes.rows[0].id;
  const projectManagerRoleId = projectManagerRoleRes.rows[0].id;

  const sa = DEFAULT_SUPER_ADMIN;
  await pool.query(
    `INSERT INTO users (
      role_id, name, username, email, password_hash, avatar_url, phone, location,
      specialty, hourly_rate, skills, bio, status, email_verified
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10::jsonb,$11,'active',TRUE)
    ON CONFLICT (email) DO UPDATE SET
      role_id = EXCLUDED.role_id,
      name = EXCLUDED.name,
      username = EXCLUDED.username,
      password_hash = EXCLUDED.password_hash,
      status = 'active',
      email_verified = TRUE`,
    [
      superAdminRoleId,
      sa.name,
      sa.username,
      sa.email,
      passwordHash,
      sa.avatar_url,
      sa.phone,
      sa.location,
      sa.specialty,
      JSON.stringify(sa.skills),
      sa.bio,
    ]
  );

  await pool.query(
    `UPDATE users
     SET role_id = $1, status = 'deactivated', updated_at = NOW()
     WHERE role_id = $2 AND email = ANY($3::text[])`,
    [
      projectManagerRoleId,
      superAdminRoleId,
      [
        'admin@taskupcard.com',
        'admin2@taskupcard.com',
        'admin3@taskupcard.com',
        'admin4@taskupcard.com',
        'admin5@taskupcard.com',
      ],
    ]
  );
}

export async function runSeed() {
  await runMigrations();

  const existingRoles = await pool.query('SELECT COUNT(*)::int AS count FROM roles');
  if (existingRoles.rows[0].count === 0) {
    await pool.query(`
      INSERT INTO roles (name, label, description) VALUES
        ('super_admin', 'Super Admin', 'Full workspace control, user administration, analytics, and settings.'),
        ('project_manager', 'Project Manager', 'Creates projects, assigns tasks, sets deadlines, reviews deliverables.'),
        ('freelancer', 'Freelancer', 'External contributor with access only to assigned tasks and shared projects.')
      ON CONFLICT (name) DO NOTHING;
    `);
  }

  const internalTrainerRole = await pool.query(
    `INSERT INTO roles (name, label, description)
     VALUES ('internal_trainer', 'Internal Trainer', 'Internal trainer with the same access as a freelancer.')
     ON CONFLICT (name) DO UPDATE SET
       label = EXCLUDED.label,
       description = EXCLUDED.description
     RETURNING id`
  );
  const projectManagerRole = await pool.query("SELECT id FROM roles WHERE name = 'project_manager'");
  if (projectManagerRole.rowCount > 0) {
    await pool.query(
      `UPDATE users
       SET role_id = $1, updated_at = NOW()
       WHERE LOWER(email) = LOWER($2) AND role_id = $3`,
      [internalTrainerRole.rows[0].id, 'shree.varsha@iamneo.ai', projectManagerRole.rows[0].id]
    );
  }

  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!superAdminPassword) {
    throw new Error('[DB] SUPER_ADMIN_PASSWORD is required to seed the default Super Admin.');
  }
  const superAdminPasswordHash = await bcrypt.hash(superAdminPassword, 10);
  await ensureDefaultSuperAdmin(superAdminPasswordHash);
  if (process.env.SEED_DEMO_DATA !== 'true') {
    console.log('[DB] Seeded roles and Super Admin; demo workspace data is disabled.');
    return;
  }
  const demoPasswordHash = await bcrypt.hash('TaskUp2026!', 10);

  const existingProjects = await pool.query('SELECT COUNT(*)::int AS count FROM projects');
  if (existingProjects.rows[0].count > 0) {
    console.log('[DB] Seed skipped: workspace data already exists (default Super Admin verified).');
    await ensureTrainingSeed(demoPasswordHash);
    return;
  }

  await withTransaction(async (client) => {
    const rolesRes = await client.query('SELECT id, name FROM roles');
    const roleMap = Object.fromEntries(rolesRes.rows.map((r) => [r.name, r.id]));

    const usersToInsert = [
      {
        role_id: roleMap.project_manager,
        name: 'Elena Rostova',
        username: 'elena.rostova',
        email: 'manager@taskupcard.com',
        avatar_url: '/src/assets/images/avatar_manager_1794983754367.jpg',
        phone: '+1 (312) 449-8820',
        location: 'Chicago, USA',
        specialty: 'Program Delivery',
        hourly_rate: 0,
        skills: ['Agile Delivery', 'QA Review', 'CurriculumOps'],
        bio: 'Program Manager coordinating design, localization, and external engineering vendors.',
      },
      {
        role_id: roleMap.freelancer,
        name: 'Clara Chen',
        username: 'clara.chen',
        email: 'clara@studio-chen.io',
        avatar_url: '/src/assets/images/avatar_freelancer_one_1794983753812.jpg',
        phone: '+44 20 7946 0192',
        location: 'London, UK',
        specialty: 'Product & Brand Design',
        hourly_rate: 115,
        skills: ['UI Systems', 'Figma', 'Design Tokens', 'Accessibility'],
        bio: 'Independent systems designer specializing in enterprise web applications and brand kits.',
      },
      {
        role_id: roleMap.freelancer,
        name: 'Arthur Sterling',
        username: 'arthur.sterling',
        email: 'arthur@sterlingdev.net',
        avatar_url: '/src/assets/images/avatar_freelancer_two_1794983755683.jpg',
        phone: '+1 (206) 555-0148',
        location: 'Seattle, USA',
        specialty: 'Full-Stack & API Integrations',
        hourly_rate: 135,
        skills: ['Node.js', 'PostgreSQL', 'REST APIs', 'Security Audits'],
        bio: 'Senior contract engineer delivering backend pipelines, webhooks, and technical audits.',
      },
      {
        role_id: roleMap.freelancer,
        name: 'Nadia Al-Mansoor',
        username: 'nadia.mansoor',
        email: 'nadia@trainerhub.org',
        avatar_url: null,
        phone: '+971 50 482 1190',
        location: 'Dubai, UAE',
        specialty: 'External Technical Trainer',
        hourly_rate: 95,
        skills: ['Curriculum Design', 'Workshops', 'Video Production', 'LMS'],
        bio: 'External corporate trainer producing onboarding labs and technical certification guides.',
      },
    ];

    const insertedUsers = {};
    for (const u of usersToInsert) {
      const res = await client.query(
        `INSERT INTO users (
          role_id, name, username, email, password_hash, avatar_url, phone, location,
          specialty, hourly_rate, skills, bio, status, email_verified
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,'active',TRUE)
        ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
        RETURNING id, email, name, username`,
        [
          u.role_id,
          u.name,
          u.username,
          u.email,
          demoPasswordHash,
          u.avatar_url,
          u.phone,
          u.location,
          u.specialty,
          u.hourly_rate,
          JSON.stringify(u.skills),
          u.bio,
        ]
      );
      insertedUsers[u.email] = res.rows[0];
    }

    const admin = (await client.query(
      'SELECT id, email, name, username FROM users WHERE email = $1',
      [DEFAULT_SUPER_ADMIN.email]
    )).rows[0];
    const manager = insertedUsers['manager@taskupcard.com'];
    const clara = insertedUsers['clara@studio-chen.io'];
    const arthur = insertedUsers['arthur@sterlingdev.net'];
    const nadia = insertedUsers['nadia@trainerhub.org'];

    const now = new Date();
    const dayOffset = (days) => {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      return d.toISOString();
    };
    const dateOffset = (days) => dayOffset(days).slice(0, 10);

    // Projects
    const projectsData = [
      {
        code: 'PRJ-201',
        name: 'Q4 Partner Portal Redesign',
        description: 'External contractor UI refresh, responsive component library, and accessible deliverable handoff workflows.',
        manager_id: manager.id,
        status: 'active',
        start_date: dateOffset(-21),
        end_date: dateOffset(24),
        color: '#2563EB',
        members: [manager.id, clara.id, arthur.id],
      },
      {
        code: 'PRJ-202',
        name: 'Enterprise Compliance Training Series',
        description: 'Multi-module training curriculum, slide decks, and interactive assessment workbooks created by external trainers.',
        manager_id: manager.id,
        status: 'active',
        start_date: dateOffset(-14),
        end_date: dateOffset(30),
        color: '#0D9488',
        members: [manager.id, nadia.id, clara.id],
      },
      {
        code: 'PRJ-203',
        name: 'Billing Webhook & ERP Bridge',
        description: 'Contracted integration microservice synchronizing contractor milestone approvals with finance ledgers.',
        manager_id: admin.id,
        status: 'planning',
        start_date: dateOffset(-3),
        end_date: dateOffset(40),
        color: '#7C3AED',
        members: [admin.id, manager.id, arthur.id],
      },
    ];

    const insertedProjects = {};
    for (const p of projectsData) {
      const pRes = await client.query(
        `INSERT INTO projects (code, name, description, manager_id, status, start_date, end_date, color, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, code, name`,
        [p.code, p.name, p.description, p.manager_id, p.status, p.start_date, p.end_date, p.color, admin.id]
      );
      const proj = pRes.rows[0];
      insertedProjects[p.code] = proj;
      for (const uid of p.members) {
        await client.query(
          `INSERT INTO project_members (project_id, user_id, member_role)
           VALUES ($1,$2,$3) ON CONFLICT (project_id, user_id) DO NOTHING`,
          [proj.id, uid, uid === p.manager_id ? 'manager' : 'contributor']
        );
      }
    }

    // Tags
    const tagDefs = [
      { name: 'design-system', color: '#2563EB' },
      { name: 'deliverable', color: '#059669' },
      { name: 'security', color: '#DC2626' },
      { name: 'training', color: '#D97706' },
      { name: 'api-bridge', color: '#7C3AED' },
      { name: 'qa-review', color: '#0284C7' },
    ];
    const tagMap = {};
    for (const t of tagDefs) {
      const tRes = await client.query(
        `INSERT INTO tags (name, color) VALUES ($1,$2)
         ON CONFLICT (name) DO UPDATE SET color = EXCLUDED.color
         RETURNING id, name`,
        [t.name, t.color]
      );
      tagMap[t.name] = tRes.rows[0].id;
    }

    // Tasks
    const tasksData = [
      {
        project: 'PRJ-201',
        creator: manager.id,
        assignees: [clara.id],
        title: 'Finalize Partner Portal Typography & Token Spec',
        description: 'Audit contrast ratios across light and dark modes and export production CSS variable tokens for the engineering handoff.',
        status: 'in_progress',
        priority: 'high',
        assigned_date: dateOffset(-6),
        start_date: dateOffset(-5),
        due_date: dayOffset(2),
        estimated_hours: 12,
        actual_hours: 7.5,
        tags: ['design-system', 'deliverable'],
        subtasks: [
          { title: 'Verify WCAG AA contrast on slate surfaces', done: true, assignee: clara.id },
          { title: 'Export dark mode token mapping sheet', done: false, assignee: clara.id },
        ],
        checklist: {
          title: 'Handoff Readiness',
          items: [
            { label: 'Desktop 1440px breakpoint reviewed', checked: true },
            { label: 'Tablet 768px sidebar collapse tested', checked: true },
            { label: 'SVG icon stroke consistency verified', checked: false },
          ],
        },
        comments: [
          { user: manager.id, body: 'Looks crisp so far @clara.chen — please ensure the tabular figures stay aligned on metric tables.' },
          { user: clara.id, body: 'Updated the font weights and added tabular-nums across all numeric cells. Final token export coming tomorrow.' },
        ],
      },
      {
        project: 'PRJ-201',
        creator: manager.id,
        assignees: [arthur.id],
        title: 'Implement Signed File Upload & Download Endpoints',
        description: 'Configure multipart validation, file extension allowlists, and permission-checked download streaming without storing binaries in Postgres.',
        status: 'under_review',
        priority: 'urgent',
        assigned_date: dateOffset(-9),
        start_date: dateOffset(-8),
        due_date: dayOffset(1),
        estimated_hours: 16,
        actual_hours: 14,
        tags: ['api-bridge', 'security'],
        subtasks: [
          { title: 'Add MIME & extension validation middleware', done: true, assignee: arthur.id },
          { title: 'Enforce task/project membership check on download', done: true, assignee: arthur.id },
        ],
        checklist: {
          title: 'Security Verification',
          items: [
            { label: 'Path traversal sanitization active', checked: true },
            { label: 'Max file size 15MB enforced', checked: true },
          ],
        },
        comments: [
          { user: arthur.id, body: 'Moved binary payload storage to the isolated object store directory and linked metadata in Neon. Ready for QA @elena.rostova.' },
        ],
      },
      {
        project: 'PRJ-201',
        creator: manager.id,
        assignees: [clara.id],
        title: 'Design Contractor Onboarding Empty States',
        description: 'Create calm, actionable empty states for task lists, project overviews, and notification history.',
        status: 'completed',
        priority: 'normal',
        assigned_date: dateOffset(-15),
        start_date: dateOffset(-14),
        due_date: dateOffset(-3) + 'T17:00:00.000Z',
        estimated_hours: 8,
        actual_hours: 7,
        completed_at: dayOffset(-4),
        tags: ['design-system'],
        subtasks: [],
        comments: [
          { user: manager.id, body: 'Approved and merged into the Q4 milestone.' },
        ],
      },
      {
        project: 'PRJ-202',
        creator: manager.id,
        assignees: [nadia.id],
        title: 'Deliver Module 3 Data Privacy Workbook (PDF + Slides)',
        description: 'Produce trainer deck (PPTX) and participant reference workbook covering vendor data handling standards.',
        status: 'revision_required',
        priority: 'high',
        assigned_date: dateOffset(-10),
        start_date: dateOffset(-9),
        due_date: dayOffset(-2), // Overdue!
        estimated_hours: 14,
        actual_hours: 11,
        tags: ['training', 'deliverable'],
        subtasks: [
          { title: 'Update GDPR annex slide 14', done: false, assignee: nadia.id },
          { title: 'Re-export accessible PDF workbook', done: false, assignee: nadia.id },
        ],
        comments: [
          { user: manager.id, body: '@nadia.mansoor please revise Slide 14 to reflect the 2026 vendor retention policy before final sign-off.' },
        ],
      },
      {
        project: 'PRJ-202',
        creator: manager.id,
        assignees: [nadia.id, clara.id],
        title: 'Record Facilitator Walkthrough & Slide Templates',
        description: 'Align presentation templates with TaskUpCard editorial grid and record a 15-minute facilitator briefing.',
        status: 'todo',
        priority: 'normal',
        assigned_date: dateOffset(-2),
        start_date: dateOffset(0),
        due_date: dayOffset(6),
        estimated_hours: 10,
        actual_hours: 0,
        tags: ['training', 'design-system'],
        subtasks: [],
        comments: [],
      },
      {
        project: 'PRJ-203',
        creator: admin.id,
        assignees: [arthur.id],
        title: 'Webhook Signature Verification & Retry Queue',
        description: 'Implement HMAC-SHA256 verification and idempotency keys for outbound finance ledger synchronization.',
        status: 'open',
        priority: 'high',
        assigned_date: dateOffset(-1),
        start_date: dateOffset(1),
        due_date: dayOffset(10),
        estimated_hours: 20,
        actual_hours: 2,
        tags: ['api-bridge', 'security'],
        subtasks: [
          { title: 'Draft idempotency table index', done: true, assignee: arthur.id },
          { title: 'Write signature verification unit test', done: false, assignee: arthur.id },
        ],
        comments: [],
      },
      {
        project: 'PRJ-203',
        creator: admin.id,
        assignees: [arthur.id],
        title: 'Audit Rate Limiting & CORS Policy Across API Routes',
        description: 'Ensure strict CORS allowlisting and per-IP rate limits on auth and upload routes.',
        status: 'completed',
        priority: 'low',
        assigned_date: dateOffset(-12),
        start_date: dateOffset(-11),
        due_date: dayOffset(-5),
        estimated_hours: 6,
        actual_hours: 5.5,
        completed_at: dayOffset(-6),
        tags: ['security', 'qa-review'],
        subtasks: [],
        comments: [],
      },
    ];

    for (let idx = 0; idx < tasksData.length; idx++) {
      const t = tasksData[idx];
      const seqRes = await client.query("SELECT nextval('task_code_seq') AS seq");
      const taskCode = `TUC-${seqRes.rows[0].seq}`;
      const project = insertedProjects[t.project];

      const taskRes = await client.query(
        `INSERT INTO tasks (
          task_code, project_id, creator_id, title, description, status, priority,
          assigned_date, start_date, due_date, estimated_hours, actual_hours, position, completed_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        RETURNING id, task_code, title`,
        [
          taskCode,
          project.id,
          t.creator,
          t.title,
          t.description,
          t.status,
          t.priority,
          t.assigned_date,
          t.start_date,
          t.due_date,
          t.estimated_hours,
          t.actual_hours,
          idx,
          t.completed_at || null,
        ]
      );
      const task = taskRes.rows[0];

      // Assignees & watchers
      for (const uid of t.assignees) {
        await client.query(
          `INSERT INTO task_assignees (task_id, user_id, assigned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
          [task.id, uid, t.creator]
        );
        await client.query(
          `INSERT INTO task_watchers (task_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [task.id, uid]
        );
      }
      await client.query(
        `INSERT INTO task_watchers (task_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [task.id, t.creator]
      );

      // Tags
      for (const tagName of t.tags) {
        if (tagMap[tagName]) {
          await client.query(
            `INSERT INTO task_tags (task_id, tag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
            [task.id, tagMap[tagName]]
          );
        }
      }

      // Subtasks
      for (let sIdx = 0; sIdx < t.subtasks.length; sIdx++) {
        const s = t.subtasks[sIdx];
        await client.query(
          `INSERT INTO subtasks (task_id, title, is_completed, assignee_id, position) VALUES ($1,$2,$3,$4,$5)`,
          [task.id, s.title, s.done, s.assignee, sIdx]
        );
      }

      // Checklist
      if (t.checklist) {
        const clRes = await client.query(
          `INSERT INTO task_checklists (task_id, title, position) VALUES ($1,$2,0) RETURNING id`,
          [task.id, t.checklist.title]
        );
        for (let cIdx = 0; cIdx < t.checklist.items.length; cIdx++) {
          const item = t.checklist.items[cIdx];
          await client.query(
            `INSERT INTO task_checklist_items (checklist_id, label, is_checked, position) VALUES ($1,$2,$3,$4)`,
            [clRes.rows[0].id, item.label, item.checked, cIdx]
          );
        }
      }

      // Comments
      for (const c of t.comments) {
        await client.query(
          `INSERT INTO task_comments (task_id, user_id, body) VALUES ($1,$2,$3)`,
          [task.id, c.user, c.body]
        );
      }

      // Time entries if actual_hours > 0
      if (t.actual_hours > 0 && t.assignees[0]) {
        await client.query(
          `INSERT INTO time_entries (task_id, user_id, hours, description, logged_date) VALUES ($1,$2,$3,$4,$5)`,
          [task.id, t.assignees[0], t.actual_hours, 'Initial milestone work logged', dateOffset(-1)]
        );
      }

      // Activity log
      await client.query(
        `INSERT INTO activity_logs (project_id, task_id, user_id, action, details) VALUES ($1,$2,$3,'task_created',$4::jsonb)`,
        [project.id, task.id, t.creator, JSON.stringify({ title: task.title, task_code: task.task_code })]
      );
    }

    // Notifications for demo users
    await client.query(
      `INSERT INTO notifications (user_id, actor_id, type, title, message, link, is_read) VALUES
        ($1, $2, 'task_assigned', 'New urgent review awaiting QA', 'Arthur Sterling moved signed upload endpoints to Under Review.', '/tasks', FALSE),
        ($3, $2, 'mention', 'Elena Rostova mentioned you', 'Please ensure tabular figures stay aligned on metric tables.', '/tasks', FALSE),
        ($4, $2, 'revision_required', 'Revision requested on Module 3 Workbook', 'Please update Slide 14 for the 2026 retention policy.', '/tasks', FALSE)`,
      [manager.id, arthur.id, clara.id, nadia.id]
    );

    // Default App Settings
    await client.query(
      `INSERT INTO app_settings (key, value, updated_by) VALUES
        ('workspace', $1::jsonb, $2),
        ('notifications', $3::jsonb, $2)
       ON CONFLICT (key) DO NOTHING`,
      [
        JSON.stringify({
          organizationName: 'TaskUpCard Workspace',
          allowFreelancerSelfLogTime: true,
          requireReviewBeforeComplete: true,
          maxUploadMb: 15,
          defaultTaskPriority: 'normal',
        }),
        admin.id,
        JSON.stringify({
          emailOnTaskAssign: true,
          emailOnMention: true,
          emailOnDeadlineApproaching: true,
          deadlineReminderHours: 48,
        }),
      ]
    );
  });

  await ensureTrainingSeed(demoPasswordHash);
  console.log('[DB] Seed completed successfully.');
}

async function ensureTrainingSeed(demoPasswordHash) {
  const existingPlanner = await pool.query('SELECT COUNT(*)::int AS count FROM program_planner');
  if (existingPlanner.rows[0].count === 0) {
    const plannerEntries = [
      { week: 'Week 2', num: 2, start: '2026-11-23', end: '2026-11-27', sNum: 1, weekday: 'Monday', area: 'Pointers', topics: 'Pointers – pointer arithmetic, arrays and pointers, call by reference', next: 'S1: Overview and philosophy of data structures; abstract data types.' },
      { week: 'Week 2', num: 2, start: '2026-11-23', end: '2026-11-27', sNum: 2, weekday: 'Wednesday', area: 'Dynamic memory allocation', topics: 'Dynamic memory allocation (malloc, calloc, realloc, free); structures, unions, typedef', next: 'S2: Complexity analysis (best, worst, average cases); asymptotic analysis.' },
      { week: 'Week 2', num: 2, start: '2026-11-23', end: '2026-11-27', sNum: 3, weekday: 'Friday', area: 'Self-referential structures & C practice', topics: 'Self-referential structures; C practice – functions, arrays, pointers, structures', next: 'S3: List ADT (array-based vs linked list); singly linked list.' },
      { week: 'Week 3', num: 3, start: '2026-11-30', end: '2026-12-05', sNum: 1, weekday: 'Monday', area: 'Abstract Data Types & Overview', topics: 'S1 – Overview and philosophy of data structures; need, costs and benefits; abstract data types', next: 'S1: Doubly linked list & circular linked list' },
      { week: 'Week 3', num: 3, start: '2026-11-30', end: '2026-12-05', sNum: 2, weekday: 'Tuesday', area: 'Complexity & Asymptotic Analysis', topics: 'S2 – Complexity analysis (best, worst, average cases); asymptotic analysis (Big-O, Omega, Theta)', next: 'S2: Stack ADT & applications' },
      { week: 'Week 3', num: 3, start: '2026-11-30', end: '2026-12-05', sNum: 3, weekday: 'Wednesday', area: 'List ADT & Singly Linked List', topics: 'S3 – List ADT (array-based vs linked list); singly linked list operations & portal exercises', next: 'S3: Queue ADT & circular queue' },
      { week: 'Week 3', num: 3, start: '2026-11-30', end: '2026-12-05', sNum: 2, weekday: 'Thursday', area: 'Complexity & Asymptotic Analysis', topics: 'S2 – Recurrence relations, Master Theorem & recursion tree exercises', next: 'S2: Stack ADT & applications' },
      { week: 'Week 3', num: 3, start: '2026-11-30', end: '2026-12-05', sNum: 3, weekday: 'Friday', area: 'List ADT & Singly Linked List', topics: 'S3 – Singly linked list reversal, cycle detection & portal practice', next: 'S3: Queue ADT & circular queue' },
    ];
    for (const p of plannerEntries) {
      await pool.query(
        `INSERT INTO program_planner (
           program_name, institution, track_name, week_label, week_number,
           start_date, end_date, session_number, weekday, topic_area, topics_to_cover, next_week_topics, planned_hours
         ) VALUES ('VIT Bhopal | Winter 2026-27', 'VIT Bhopal', 'Data Structures & Analysis of Algorithms (CSD3009)', $1, $2, $3::date, $4::date, $5, $6, $7, $8, $9, 1.5)`,
        [p.week, p.num, p.start, p.end, p.sNum, p.weekday, p.area, p.topics, p.next]
      );
    }
  }

  const existingSessions = await pool.query('SELECT COUNT(*)::int AS count FROM training_sessions');
  if (existingSessions.rows[0].count > 0) {
    return;
  }

  const usersRes = await pool.query('SELECT id, email, name FROM users');
  const byEmail = Object.fromEntries(usersRes.rows.map((u) => [u.email.toLowerCase(), u]));
  const findByName = (substr) =>
    usersRes.rows.find((u) => u.name.toLowerCase().includes(substr.toLowerCase()));

  const sai = byEmail['sai.deepak@iamneo.ai'] || findByName('sai deepak') || usersRes.rows[0];
  const mohit = byEmail['2003mohitkhemani@gmail.com'] || findByName('mohit') || sai;
  const varsha = byEmail['shree.varsha@iamneo.ai'] || findByName('varsha') || sai;
  const aakhib = byEmail['skaakhib85@gmail.com'] || findByName('aakhib') || sai;
  const raju = byEmail['raju.medisetti8226@gmail.com'] || findByName('raju') || sai;

  await pool.query(
    `INSERT INTO training_batches (batch_code, program_name, institution, course_name)
     VALUES ('BL2026270500870', 'VIT_Bhopal_Winter_Sem_DAA', 'VIT Bhopal', 'CSD3009 – Data Structures and Analysis of Algorithms')
     ON CONFLICT (batch_code) DO NOTHING`
  );
  const batchRow = (await pool.query("SELECT id FROM training_batches WHERE batch_code = 'BL2026270500870'")).rows[0];

  // Seed sessions around the current week (2026-11-30 Mon .. 2026-12-04 Fri)
  const sessions = [
    // Sai Deepak (DAA-T01)
    { trainer: sai.id, code: 'DAA-T01', date: '2026-11-30', day: 'Monday', start: '13:15', end: '14:45', label: '13.15 - 14.45', period: 'Forenoon', slot: 'A1', cid: '878', status: 'reported', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Asymptotic notation, recurrence relations & linked list traversal', covered: 'Covered Big-O, Omega, Theta notations and singly linked list reversal lab.', outcome: 'conducted', present: 58, total: 64, portal: 'Yes', mins: 90, testDone: 54, testAvg: 91.4 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-11-30', day: 'Monday', start: '18:00', end: '19:30', label: '18.00 - 19.30', period: 'Evening', slot: 'A4', cid: '870', status: 'nothing_posted', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: '', covered: '', outcome: 'pending', present: null, total: 62, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-01', day: 'Tuesday', start: '10:05', end: '11:35', label: '10.05 - 11.35', period: 'Forenoon', slot: 'A3', cid: '880', status: 'planned', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Recursion trees, Master Theorem & doubly linked lists', covered: '', outcome: 'pending', present: null, total: 60, portal: 'Yes', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-01', day: 'Tuesday', start: '11:40', end: '13:10', label: '11.40 - 13.10', period: 'Forenoon', slot: 'A4', cid: '870', status: 'not_planned', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: '', covered: '', outcome: 'pending', present: null, total: 62, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-01', day: 'Tuesday', start: '18:00', end: '19:30', label: '18.00 - 19.30', period: 'Evening', slot: 'A2', cid: '873', status: 'not_planned', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: '', covered: '', outcome: 'pending', present: null, total: 59, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-02', day: 'Wednesday', start: '13:15', end: '14:45', label: '13.15 - 14.45', period: 'Forenoon', slot: 'A1', cid: '878', status: 'planned', module: 'M2 – Divide & Conquer; Merge Sort & Quick Sort', topics: 'Divide and conquer paradigm, Merge Sort complexity', covered: '', outcome: 'pending', present: null, total: 64, portal: 'Yes', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-02', day: 'Wednesday', start: '16:25', end: '17:55', label: '16.25 - 17.55', period: 'Evening', slot: 'A2', cid: '873', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 59, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-03', day: 'Thursday', start: '10:05', end: '11:35', label: '10.05 - 11.35', period: 'Forenoon', slot: 'A3', cid: '880', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 60, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-03', day: 'Thursday', start: '11:40', end: '13:10', label: '11.40 - 13.10', period: 'Forenoon', slot: 'A4', cid: '870', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 62, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-04', day: 'Friday', start: '13:15', end: '14:45', label: '13.15 - 14.45', period: 'Forenoon', slot: 'A1', cid: '878', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 64, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-04', day: 'Friday', start: '14:50', end: '16:20', label: '14.50 - 16.20', period: 'Forenoon', slot: 'A3', cid: '880', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 60, portal: '', mins: 0 },
    { trainer: sai.id, code: 'DAA-T01', date: '2026-12-04', day: 'Friday', start: '18:00', end: '19:30', label: '18.00 - 19.30', period: 'Evening', slot: 'A2', cid: '873', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 59, portal: '', mins: 0 },
    // Mohit Khemani (DAA-T02)
    { trainer: mohit.id, code: 'DAA-T02', date: '2026-11-30', day: 'Monday', start: '08:30', end: '10:00', label: '8.30 - 10.00', period: 'Forenoon', slot: 'B1', cid: '864', status: 'reported', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Arrays & dynamic memory', covered: 'Solved 4 array rotation & two-pointer problems on portal.', outcome: 'conducted', present: 61, total: 65, portal: 'Yes', mins: 90, testDone: 58, testAvg: 94.2 },
    { trainer: mohit.id, code: 'DAA-T02', date: '2026-11-30', day: 'Monday', start: '10:05', end: '11:35', label: '10.05 - 11.35', period: 'Forenoon', slot: 'B3', cid: '865', status: 'reported', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Linked lists & recursion', covered: 'Completed recursion practice and linked list cycle detection.', outcome: 'conducted', present: 57, total: 60, portal: 'Yes', mins: 90 },
    { trainer: mohit.id, code: 'DAA-T02', date: '2026-12-01', day: 'Tuesday', start: '14:50', end: '16:20', label: '14.50 - 16.20', period: 'Forenoon', slot: 'B4', cid: '872', status: 'planned', module: 'M2 – Divide & Conquer', topics: 'QuickSort partitioning & randomized pivots', covered: '', outcome: 'pending', present: null, total: 63, portal: 'Yes', mins: 0 },
    { trainer: mohit.id, code: 'DAA-T02', date: '2026-12-01', day: 'Tuesday', start: '18:00', end: '19:30', label: '18.00 - 19.30', period: 'Evening', slot: 'B5', cid: '884', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 61, portal: '', mins: 0 },
    { trainer: mohit.id, code: 'DAA-T02', date: '2026-12-02', day: 'Wednesday', start: '08:30', end: '10:00', label: '8.30 - 10.00', period: 'Forenoon', slot: 'B1', cid: '864', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 65, portal: '', mins: 0 },
    { trainer: mohit.id, code: 'DAA-T02', date: '2026-12-03', day: 'Thursday', start: '16:25', end: '17:55', label: '16.25 - 17.55', period: 'Evening', slot: 'B4', cid: '872', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 63, portal: '', mins: 0 },
    // Shree Varsha AN (DAA-T03)
    { trainer: varsha.id, code: 'DAA-T03', date: '2026-12-01', day: 'Tuesday', start: '08:30', end: '10:00', label: '8.30 - 10.00', period: 'Forenoon', slot: 'C1', cid: '868', status: 'reported', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Recursion & stack frames', covered: 'Delivered Tower of Hanoi & subset generation.', outcome: 'conducted', present: 59, total: 62, portal: 'Yes', mins: 90 },
    { trainer: varsha.id, code: 'DAA-T03', date: '2026-12-01', day: 'Tuesday', start: '10:05', end: '11:35', label: '10.05 - 11.35', period: 'Forenoon', slot: 'C5', cid: '869', status: 'planned', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Binary search variants', covered: '', outcome: 'pending', present: null, total: 60, portal: 'Yes', mins: 0 },
    // Shaik Aakhib (DAA-T04)
    { trainer: aakhib.id, code: 'DAA-T04', date: '2026-11-30', day: 'Monday', start: '08:30', end: '10:00', label: '8.30 - 10.00', period: 'Forenoon', slot: 'D1', cid: '875', status: 'reported', module: 'M1 – Introduction', topics: 'Array sorting & prefix sums', covered: 'Covered prefix sum and Kadane algorithm problems.', outcome: 'conducted', present: 60, total: 64, portal: 'Yes', mins: 90 },
    { trainer: aakhib.id, code: 'DAA-T04', date: '2026-12-01', day: 'Tuesday', start: '10:05', end: '11:35', label: '10.05 - 11.35', period: 'Forenoon', slot: 'D4', cid: '887', status: 'planned', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Linked list two-pointer patterns', covered: '', outcome: 'pending', present: null, total: 60, portal: 'Yes', mins: 0 },
    { trainer: aakhib.id, code: 'DAA-T04', date: '2026-12-01', day: 'Tuesday', start: '16:25', end: '17:55', label: '16.25 - 17.55', period: 'Evening', slot: 'D2', cid: '885', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 62, portal: '', mins: 0 },
    // Raju Medisetti (DAA-T05)
    { trainer: raju.id, code: 'DAA-T05', date: '2026-11-30', day: 'Monday', start: '08:30', end: '10:00', label: '8.30 - 10.00', period: 'Forenoon', slot: 'E1', cid: '886', status: 'reported', module: 'M1 – Introduction', topics: 'Time complexity & recursion', covered: 'Completed M1 intro + portal warmup test.', outcome: 'conducted', present: 55, total: 58, portal: 'Yes', mins: 90 },
    { trainer: raju.id, code: 'DAA-T05', date: '2026-12-01', day: 'Tuesday', start: '08:30', end: '10:00', label: '8.30 - 10.00', period: 'Forenoon', slot: 'E2', cid: '879', status: 'planned', module: 'M1 – Introduction; Arrays, Linked Lists and Recursion', topics: 'Linked lists & recursive backtracking', covered: '', outcome: 'pending', present: null, total: 58, portal: 'Yes', mins: 0 },
    { trainer: raju.id, code: 'DAA-T05', date: '2026-12-01', day: 'Tuesday', start: '13:15', end: '14:45', label: '13.15 - 14.45', period: 'Forenoon', slot: 'E3', cid: '882', status: 'not_planned', module: '', topics: '', covered: '', outcome: 'pending', present: null, total: 60, portal: '', mins: 0 },
  ];

  for (const s of sessions) {
    const isReported = s.status === 'reported';
    const isPlanned = s.status === 'planned' || isReported;
    await pool.query(
      `INSERT INTO training_sessions (
         batch_id, trainer_id, trainer_code, batch_code, program_name, institution, course_name,
         session_date, weekday, start_time, end_time, time_label, period, slot_section, class_id,
         duration_minutes, status, plan_module, plan_topics, portal_exercise_status,
         planned_at, planned_by, day_outcome, topics_covered, report_summary,
         students_present, students_total, test_completed_count, test_avg_percentage,
         actual_minutes, reported_at, reported_by, source_type
       ) VALUES ($1,$2,$3,'BL2026270500870','VIT_Bhopal_Winter_Sem_DAA','VIT Bhopal','CSD3009 – Data Structures and Analysis of Algorithms',$4::date,$5,$6,$7,$8,$9,$10,$11,90,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,'seed')`,
      [
        batchRow?.id || null,
        s.trainer,
        s.code,
        s.date,
        s.day,
        s.start,
        s.end,
        s.label,
        s.period,
        s.slot,
        s.cid,
        s.status,
        s.module,
        s.topics,
        s.portal,
        isPlanned ? new Date(`${s.date}T08:00:00Z`).toISOString() : null,
        isPlanned ? s.trainer : null,
        s.outcome,
        s.covered,
        s.covered,
        s.present,
        s.total,
        s.testDone || null,
        s.testAvg || null,
        s.mins,
        isReported ? new Date(`${s.date}T19:00:00Z`).toISOString() : null,
        isReported ? s.trainer : null,
      ]
    );
  }

}

if (process.argv[1] === __filename) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[DB] Seed failed:', err);
      process.exit(1);
    });
}
