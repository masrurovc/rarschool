-- Rar Med School — boshlang'ich sxema (Cloudflare D1 / SQLite)
-- Pul: butun son (so'm). Sana: 'YYYY-MM-DD' (Asia/Tashkent). Vaqt tamg'asi: ISO-8601 UTC.

-- ───────────── Foydalanuvchilar, sessiyalar ─────────────
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN','TEACHER')),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
  last_login_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_users_role_active ON users(role, is_active);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  csrf_token TEXT NOT NULL,
  ua_hash TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id, revoked_at);

CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL,
  ip TEXT,
  success INTEGER NOT NULL CHECK (success IN (0,1)),
  reason TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_login_attempts_login ON login_attempts(login, created_at);
CREATE INDEX idx_login_attempts_ip ON login_attempts(ip, created_at);

-- ───────────── O'qituvchilar, fanlar ─────────────
CREATE TABLE subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE teacher_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE teacher_subjects (
  teacher_id INTEGER NOT NULL REFERENCES users(id),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (teacher_id, subject_id)
);
CREATE INDEX idx_teacher_subjects_subject ON teacher_subjects(subject_id);

-- ───────────── Guruhlar ─────────────
CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  monthly_price INTEGER NOT NULL CHECK (monthly_price >= 0),
  price_model TEXT NOT NULL DEFAULT 'monthly' CHECK (price_model IN ('monthly','per_lesson','course')),
  capacity INTEGER NOT NULL DEFAULT 15 CHECK (capacity > 0),
  room TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','full','frozen','completed','archived')),
  note TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('ADMIN','TEACHER')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_groups_subject ON groups(subject_id);
CREATE INDEX idx_groups_status ON groups(status);
CREATE INDEX idx_groups_created_by ON groups(created_by);

CREATE TABLE group_teachers (
  group_id INTEGER NOT NULL REFERENCES groups(id),
  teacher_id INTEGER NOT NULL REFERENCES users(id),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (group_id, teacher_id)
);
CREATE INDEX idx_group_teachers_teacher ON group_teachers(teacher_id);

-- Narx tarixi: har bir oy uchun amaldagi narx effective_from (oy bo'yicha) bilan aniqlanadi
CREATE TABLE group_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  price INTEGER NOT NULL CHECK (price >= 0),
  effective_from TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_group_prices_group ON group_prices(group_id, effective_from);

-- Dars jadvali (versiyalangan): o'zgarganda eski qator yopiladi, yangi qator ochiladi
CREATE TABLE group_schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1=Dushanba ... 7=Yakshanba
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_group_schedules_group ON group_schedules(group_id, effective_from);
CREATE INDEX idx_group_schedules_weekday ON group_schedules(weekday, effective_from);

-- ───────────── O'quvchilar ─────────────
CREATE TABLE students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT,
  father_phone TEXT,
  mother_phone TEXT,
  admitted_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unassigned' CHECK (status IN ('active','unassigned','completed','archived')),
  internal_note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_students_status ON students(status);
CREATE INDEX idx_students_name ON students(last_name, first_name);

CREATE TABLE student_group_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id INTEGER NOT NULL REFERENCES groups(id),
  joined_at TEXT NOT NULL,
  left_at TEXT,
  end_reason TEXT CHECK (end_reason IN ('transferred','removed','completed','archived')),
  note TEXT,
  moved_to_group_id INTEGER REFERENCES groups(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_sgh_student ON student_group_history(student_id);
CREATE INDEX idx_sgh_group ON student_group_history(group_id, left_at);
CREATE UNIQUE INDEX uq_sgh_active ON student_group_history(student_id, group_id) WHERE left_at IS NULL;

-- Individual narx / chegirma (effective_from oy bo'yicha amal qiladi)
CREATE TABLE student_pricing (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id INTEGER REFERENCES groups(id), -- NULL = barcha guruhlar
  price INTEGER NOT NULL CHECK (price >= 0),
  reason TEXT,
  effective_from TEXT NOT NULL,
  cancelled_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_student_pricing ON student_pricing(student_id, group_id, effective_from);

CREATE TABLE student_freezes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reason TEXT,
  note TEXT,
  billing_rule TEXT NOT NULL DEFAULT 'no_charge' CHECK (billing_rule IN ('no_charge','charge')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','cancelled')),
  ended_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (end_date >= start_date)
);
CREATE INDEX idx_freezes_student ON student_freezes(student_id, status, start_date);

CREATE TABLE waiting_list (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id INTEGER NOT NULL REFERENCES groups(id),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','enrolled','cancelled')),
  created_by INTEGER REFERENCES users(id),
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_waiting_group ON waiting_list(group_id, status, created_at);
CREATE UNIQUE INDEX uq_waiting_active ON waiting_list(student_id, group_id) WHERE status = 'waiting';

-- ───────────── Davomat ─────────────
CREATE TABLE attendance_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  lesson_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','finalized')),
  is_extra INTEGER NOT NULL DEFAULT 0 CHECK (is_extra IN (0,1)),
  submitted_by INTEGER REFERENCES users(id),
  finalized_by INTEGER REFERENCES users(id),
  finalized_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (group_id, lesson_date)
);
CREATE INDEX idx_att_sessions_date ON attendance_sessions(lesson_date);

CREATE TABLE attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  status TEXT NOT NULL CHECK (status IN ('present','late','absent','excused')),
  marked_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (session_id, student_id)
);
CREATE INDEX idx_att_records_student ON attendance_records(student_id);

CREATE TABLE attendance_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  old_status TEXT,
  new_status TEXT,
  changed_by INTEGER NOT NULL REFERENCES users(id),
  after_finalize INTEGER NOT NULL DEFAULT 0,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_att_changes_session ON attendance_changes(session_id);

-- ───────────── To'lovlar ─────────────
-- Oylik majburiyat (abonement): har bir o'quvchi+guruh+davr uchun bitta qator
CREATE TABLE payment_obligations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id INTEGER NOT NULL REFERENCES groups(id),
  period TEXT NOT NULL, -- 'YYYY-MM'
  base_price INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (student_id, group_id, period)
);
CREATE INDEX idx_obligations_group_period ON payment_obligations(group_id, period);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id INTEGER NOT NULL REFERENCES groups(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  paid_at TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash','click','bank')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','click')),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  receipt_no TEXT,
  note TEXT,
  idempotency_key TEXT UNIQUE,
  external_id TEXT UNIQUE,
  created_by INTEGER REFERENCES users(id),
  voided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_payments_student ON payments(student_id, group_id);
CREATE INDEX idx_payments_paid_at ON payments(paid_at);
CREATE INDEX idx_payments_created ON payments(created_at);

-- Bekor qilish (void) va qaytarish (refund) — alohida operatsiyalar
CREATE TABLE payment_refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  kind TEXT NOT NULL CHECK (kind IN ('void','refund')),
  reason TEXT NOT NULL,
  refunded_at TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_refunds_payment ON payment_refunds(payment_id);

-- Click orqali to'lov so'rovlari (hisob-faktura) va callback jurnali
CREATE TABLE click_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id INTEGER NOT NULL REFERENCES groups(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','prepared','paid','cancelled')),
  click_trans_id TEXT,
  payment_id INTEGER REFERENCES payments(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE click_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  click_trans_id TEXT NOT NULL,
  action INTEGER NOT NULL,
  invoice_id INTEGER,
  amount TEXT,
  error INTEGER,
  payload TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (click_trans_id, action)
);

-- ───────────── Kassa, xarajatlar ─────────────
CREATE TABLE cash_registers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO cash_registers (name) VALUES ('Asosiy kassa');

CREATE TABLE cash_shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  register_id INTEGER NOT NULL REFERENCES cash_registers(id),
  opened_by INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  expected_balance INTEGER,
  actual_balance INTEGER,
  difference INTEGER,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Bitta kassada bir vaqtda faqat bitta ochiq smena
CREATE UNIQUE INDEX uq_cash_shift_open ON cash_shifts(register_id) WHERE status = 'open';

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK (category IN ('rent','utilities','salary','equipment','other')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  expense_date TEXT NOT NULL,
  paid_from TEXT NOT NULL DEFAULT 'cash' CHECK (paid_from IN ('cash','other')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','voided')),
  voided_by INTEGER REFERENCES users(id),
  voided_at TEXT,
  void_reason TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_expenses_date ON expenses(expense_date);

-- ───────────── Bildirishnomalar ─────────────
CREATE TABLE announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_user_id INTEGER REFERENCES users(id), -- NULL = barcha o'qituvchilar
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  dedupe_key TEXT,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
  read_at TEXT,
  channel_sent_at TEXT, -- kelajakda Telegram uchun
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
CREATE UNIQUE INDEX uq_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- ───────────── Audit log (faqat qo'shish mumkin) ─────────────
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  actor_login TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  details TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_user ON audit_logs(user_id, created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs(action, created_at DESC);
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs o''zgartirilmaydi'); END;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs o''chirilmaydi'); END;

-- ───────────── Sozlamalar ─────────────
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO app_settings (key, value) VALUES
  ('center_name', 'Rar Med School'),
  ('proration', 'none'),            -- none | daily : oy o'rtasida qo'shilganda hisoblash
  ('teacher_edit_attendance', '1'), -- o'qituvchi yakunlangan davomatni tuzata oladimi
  ('obligations_synced_period', '');
