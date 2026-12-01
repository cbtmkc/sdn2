import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Pool, PoolClient } from 'pg';
import type { Database as SqlJsDatabase, SqlValue } from 'sql.js';

const require = createRequire(import.meta.url);

export type DbEngine = 'postgres' | 'sqlite';

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface StatementWrapper {
  get: (...params: unknown[]) => Promise<any>;
  all: (...params: unknown[]) => Promise<any[]>;
  run: (...params: unknown[]) => Promise<RunResult>;
}

export interface DbWrapper {
  exec: (sql: string) => Promise<void>;
  prepare: (sql: string) => StatementWrapper;
}

let activeEngine: DbEngine | null = null;
let pgPool: Pool | null = null;
let rawSqliteDb: SqlJsDatabase | null = null;
let initPromise: Promise<void> | null = null;
let sqliteTransactionDepth = 0;

function resolvePgConnectionString(): string {
  return (
    process.env.DATABASE_URL?.trim() ||
    process.env.SUPABASE_DB_URL?.trim() ||
    ''
  );
}

export function getDbEngine(): DbEngine {
  if (activeEngine) return activeEngine;
  return resolvePgConnectionString() ? 'postgres' : 'sqlite';
}

export function getDbEngineLabel(): 'supabase-postgres' | 'sqlite-sqljs' {
  return getDbEngine() === 'postgres' ? 'supabase-postgres' : 'sqlite-sqljs';
}

function resolveSqliteDbPath(): string {
  const configured = process.env.DB_PATH?.trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), 'data', 'mkc_cbt.db');
}

function persistSqliteDb(): void {
  if (!rawSqliteDb) return;
  const dbPath = resolveSqliteDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const data = rawSqliteDb.export();
  const tmpPath = `${dbPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, dbPath);
}

function normalizeSqliteParams(params: unknown[]): SqlValue[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p instanceof Date) return p.toISOString();
    if (typeof p === 'number' || typeof p === 'string') return p;
    if (p instanceof Uint8Array) return p;
    return String(p);
  });
}

function normalizePgParams(params: unknown[]): unknown[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (p instanceof Date) return p.toISOString();
    return p;
  });
}

function convertPlaceholdersToPg(sql: string): string {
  let out = '';
  let idx = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (inSingle) {
      out += ch;
      if (ch === "'" && sql[i + 1] === "'") {
        out += "'";
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
    } else if (ch === '"') {
      inDouble = true;
      out += ch;
    } else if (ch === '?') {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }

  return out;
}

function shouldUsePgSsl(connectionString: string): boolean | { rejectUnauthorized: boolean } {
  const sslModeEnv = process.env.PGSSLMODE?.trim().toLowerCase();
  if (sslModeEnv === 'disable') return false;
  try {
    const parsed = new URL(connectionString);
    const sslModeParam = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslModeParam === 'disable') return false;
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1'
    ) {
      return false;
    }
  } catch {
    // Fallback to SSL enabled for remote managed Postgres such as Supabase
  }
  return { rejectUnauthorized: false };
}

function initSqliteSchema(db: SqlJsDatabase): void {
  db.run(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL DEFAULT 'siswa',
      class_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT,
      access_pin TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS school_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      school_name TEXT NOT NULL DEFAULT 'SDN 09 SADANIANG',
      exam_theme TEXT NOT NULL DEFAULT 'Tes Akhir Semester',
      academic_year TEXT NOT NULL DEFAULT 'Tahun Pelajaran 2026/2027',
      footer_text TEXT NOT NULL DEFAULT '© Fikrul MKC · MKC CBT',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      type TEXT NOT NULL,
      prompt TEXT NOT NULL,
      image_data TEXT,
      options_json TEXT,
      correct_answer TEXT NOT NULL,
      points REAL NOT NULL DEFAULT 10,
      difficulty TEXT NOT NULL DEFAULT 'sedang',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      exam_code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      question_count INTEGER NOT NULL DEFAULT 10,
      kkm INTEGER NOT NULL DEFAULT 75,
      shuffle_questions INTEGER NOT NULL DEFAULT 1,
      shuffle_options INTEGER NOT NULL DEFAULT 1,
      allow_student_view_result INTEGER NOT NULL DEFAULT 0,
      is_published INTEGER NOT NULL DEFAULT 1,
      require_fullscreen INTEGER NOT NULL DEFAULT 1,
      detect_tab_switch INTEGER NOT NULL DEFAULT 1,
      detect_window_blur INTEGER NOT NULL DEFAULT 1,
      block_copy_paste INTEGER NOT NULL DEFAULT 1,
      max_violations INTEGER NOT NULL DEFAULT 3,
      violation_action TEXT NOT NULL DEFAULT 'suspend',
      proctor_pin TEXT NOT NULL DEFAULT '998877',
      target_classes_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      order_index INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS exam_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'in_progress',
      question_order_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      server_end_time TEXT NOT NULL,
      submitted_at TEXT,
      last_saved_at TEXT NOT NULL,
      violation_count INTEGER NOT NULL DEFAULT 0,
      auto_score REAL NOT NULL DEFAULT 0,
      essay_score REAL NOT NULL DEFAULT 0,
      max_possible_score REAL NOT NULL DEFAULT 100,
      final_score REAL NOT NULL DEFAULT 0,
      essay_graded INTEGER NOT NULL DEFAULT 0,
      teacher_notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS student_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      answer_text TEXT NOT NULL DEFAULT '',
      is_flagged INTEGER NOT NULL DEFAULT 0,
      auto_points REAL NOT NULL DEFAULT 0,
      manual_points REAL NOT NULL DEFAULT 0,
      is_correct INTEGER,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS violation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      violation_type TEXT NOT NULL,
      description TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      occurred_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_questions_teacher ON questions(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_exams_teacher ON exams(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions(exam_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_exam_student ON exam_sessions(exam_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_answers_session ON student_answers(session_id);
    CREATE INDEX IF NOT EXISTS idx_violations_exam ON violation_logs(exam_id);
  `);
}

async function initPgSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      uid TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL DEFAULT 'siswa',
      class_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT,
      access_pin TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS school_settings (
      id SERIAL PRIMARY KEY,
      school_name TEXT NOT NULL DEFAULT 'SDN 09 SADANIANG',
      exam_theme TEXT NOT NULL DEFAULT 'Tes Akhir Semester',
      academic_year TEXT NOT NULL DEFAULT 'Tahun Pelajaran 2026/2027',
      footer_text TEXT NOT NULL DEFAULT '© Fikrul MKC · MKC CBT',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS questions (
      id SERIAL PRIMARY KEY,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      type TEXT NOT NULL,
      prompt TEXT NOT NULL,
      image_data TEXT,
      options_json TEXT,
      correct_answer TEXT NOT NULL,
      points DOUBLE PRECISION NOT NULL DEFAULT 10,
      difficulty TEXT NOT NULL DEFAULT 'sedang',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS exams (
      id SERIAL PRIMARY KEY,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      exam_code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      start_time TIMESTAMPTZ NOT NULL,
      end_time TIMESTAMPTZ NOT NULL,
      question_count INTEGER NOT NULL DEFAULT 10,
      kkm INTEGER NOT NULL DEFAULT 75,
      shuffle_questions BOOLEAN NOT NULL DEFAULT TRUE,
      shuffle_options BOOLEAN NOT NULL DEFAULT TRUE,
      allow_student_view_result BOOLEAN NOT NULL DEFAULT FALSE,
      is_published BOOLEAN NOT NULL DEFAULT TRUE,
      require_fullscreen BOOLEAN NOT NULL DEFAULT TRUE,
      detect_tab_switch BOOLEAN NOT NULL DEFAULT TRUE,
      detect_window_blur BOOLEAN NOT NULL DEFAULT TRUE,
      block_copy_paste BOOLEAN NOT NULL DEFAULT TRUE,
      max_violations INTEGER NOT NULL DEFAULT 3,
      violation_action TEXT NOT NULL DEFAULT 'suspend',
      proctor_pin TEXT NOT NULL DEFAULT '998877',
      target_classes_json TEXT NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS exam_questions (
      id SERIAL PRIMARY KEY,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      order_index INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS exam_sessions (
      id SERIAL PRIMARY KEY,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'in_progress',
      question_order_json TEXT NOT NULL,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      server_end_time TIMESTAMPTZ NOT NULL,
      submitted_at TIMESTAMPTZ,
      last_saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      violation_count INTEGER NOT NULL DEFAULT 0,
      auto_score DOUBLE PRECISION NOT NULL DEFAULT 0,
      essay_score DOUBLE PRECISION NOT NULL DEFAULT 0,
      max_possible_score DOUBLE PRECISION NOT NULL DEFAULT 100,
      final_score DOUBLE PRECISION NOT NULL DEFAULT 0,
      essay_graded BOOLEAN NOT NULL DEFAULT FALSE,
      teacher_notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS student_answers (
      id SERIAL PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      answer_text TEXT NOT NULL DEFAULT '',
      is_flagged BOOLEAN NOT NULL DEFAULT FALSE,
      auto_points DOUBLE PRECISION NOT NULL DEFAULT 0,
      manual_points DOUBLE PRECISION NOT NULL DEFAULT 0,
      is_correct BOOLEAN,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS violation_logs (
      id SERIAL PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      violation_type TEXT NOT NULL,
      description TEXT NOT NULL,
      action_taken TEXT NOT NULL,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_questions_teacher ON questions(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_exams_teacher ON exams(teacher_id);
    CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions(exam_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_exam_student ON exam_sessions(exam_id, student_id);
    CREATE INDEX IF NOT EXISTS idx_answers_session ON student_answers(session_id);
    CREATE INDEX IF NOT EXISTS idx_violations_exam ON violation_logs(exam_id);
  `);
}

function createPgWrapper(executor: Pool | PoolClient): DbWrapper {
  return {
    async exec(sql: string) {
      await executor.query(sql);
    },
    prepare(sql: string): StatementWrapper {
      const pgSql = convertPlaceholdersToPg(sql);
      return {
        async get(...params: unknown[]) {
          const res = await executor.query(pgSql, normalizePgParams(params));
          return res.rows[0];
        },
        async all(...params: unknown[]) {
          const res = await executor.query(pgSql, normalizePgParams(params));
          return res.rows;
        },
        async run(...params: unknown[]) {
          const isInsert = /^\s*INSERT\s+INTO\b/i.test(pgSql);
          const hasReturning = /\bRETURNING\b/i.test(pgSql);
          const finalSql =
            isInsert && !hasReturning
              ? `${pgSql.replace(/;\s*$/, '')} RETURNING id`
              : pgSql;
          const res = await executor.query(finalSql, normalizePgParams(params));
          const lastInsertRowid =
            isInsert && res.rows[0]?.id !== undefined
              ? Number(res.rows[0].id)
              : 0;
          return {
            changes: res.rowCount ?? 0,
            lastInsertRowid,
          };
        },
      };
    },
  };
}

const sqliteWrapper: DbWrapper = {
  async exec(sql: string) {
    if (!rawSqliteDb) {
      throw new Error('Database belum diinisialisasi.');
    }
    rawSqliteDb.run(sql);
  },
  prepare(sql: string): StatementWrapper {
    return {
      async get(...params: unknown[]) {
        if (!rawSqliteDb) {
          throw new Error('Database belum diinisialisasi.');
        }
        const stmt = rawSqliteDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(normalizeSqliteParams(params));
          }
          if (!stmt.step()) {
            return undefined;
          }
          return stmt.getAsObject();
        } finally {
          stmt.free();
        }
      },
      async all(...params: unknown[]) {
        if (!rawSqliteDb) {
          throw new Error('Database belum diinisialisasi.');
        }
        const stmt = rawSqliteDb.prepare(sql);
        const rows: any[] = [];
        try {
          if (params.length > 0) {
            stmt.bind(normalizeSqliteParams(params));
          }
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      async run(...params: unknown[]) {
        if (!rawSqliteDb) {
          throw new Error('Database belum diinisialisasi.');
        }
        const stmt = rawSqliteDb.prepare(sql);
        try {
          if (params.length > 0) {
            stmt.bind(normalizeSqliteParams(params));
          }
          stmt.step();
        } finally {
          stmt.free();
        }
        const changes = rawSqliteDb.getRowsModified();
        const rowIdRes = rawSqliteDb.exec('SELECT last_insert_rowid() AS id');
        const lastInsertRowid = Number(rowIdRes[0]?.values[0]?.[0] || 0);
        if (sqliteTransactionDepth === 0) {
          persistSqliteDb();
        }
        return { changes, lastInsertRowid };
      },
    };
  },
};

export async function initDb(): Promise<void> {
  if (activeEngine === 'postgres' && pgPool) return;
  if (activeEngine === 'sqlite' && rawSqliteDb) return;

  if (!initPromise) {
    initPromise = (async () => {
      const pgUrl = resolvePgConnectionString();
      if (pgUrl) {
        const pool = new Pool({
          connectionString: pgUrl,
          ssl: shouldUsePgSsl(pgUrl),
          max: Number(process.env.PG_POOL_MAX) || 10,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 10000,
        });
        pool.on('error', (err) => {
          console.error('PostgreSQL pool idle error:', err);
        });
        await initPgSchema(pool);
        pgPool = pool;
        activeEngine = 'postgres';
        return;
      }

      const { default: initSqlJs } = await import('sql.js');
      const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
      const SQL = await initSqlJs({
        locateFile: () => wasmPath,
      });

      const dbPath = resolveSqliteDbPath();
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });

      if (fs.existsSync(dbPath)) {
        const fileBuffer = fs.readFileSync(dbPath);
        rawSqliteDb = new SQL.Database(fileBuffer);
      } else {
        rawSqliteDb = new SQL.Database();
      }

      initSqliteSchema(rawSqliteDb);
      persistSqliteDb();
      activeEngine = 'sqlite';
    })().catch((err) => {
      initPromise = null;
      pgPool = null;
      rawSqliteDb = null;
      activeEngine = null;
      throw err;
    });
  }

  return initPromise;
}

export function getDb(): DbWrapper {
  if (activeEngine === 'postgres' && pgPool) {
    return createPgWrapper(pgPool);
  }
  if (activeEngine === 'sqlite' && rawSqliteDb) {
    return sqliteWrapper;
  }
  throw new Error('Database belum siap. Pastikan initDb() telah dipanggil.');
}

export async function runInTransaction<T>(
  fn: (tx: DbWrapper) => Promise<T>
): Promise<T> {
  if (activeEngine === 'postgres' && pgPool) {
    const client = await pgPool.connect();
    const txWrapper = createPgWrapper(client);
    try {
      await client.query('BEGIN');
      const result = await fn(txWrapper);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      client.release();
    }
  }

  const db = getDb();
  const isOuter = sqliteTransactionDepth === 0;
  if (isOuter) {
    await db.exec('BEGIN');
  }
  sqliteTransactionDepth += 1;
  try {
    const result = await fn(db);
    sqliteTransactionDepth -= 1;
    if (isOuter) {
      await db.exec('COMMIT');
      persistSqliteDb();
    }
    return result;
  } catch (err) {
    sqliteTransactionDepth = Math.max(0, sqliteTransactionDepth - 1);
    if (isOuter) {
      try {
        await db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
    }
    throw err;
  }
}

export async function testDbConnection(): Promise<{
  ok: boolean;
  engine: 'supabase-postgres' | 'sqlite-sqljs';
}> {
  await initDb();
  const db = getDb();
  await db.prepare('SELECT 1 AS ok').get();
  return {
    ok: true,
    engine: getDbEngineLabel(),
  };
}
