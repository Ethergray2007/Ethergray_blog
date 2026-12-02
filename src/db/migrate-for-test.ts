/**
 * 测试专用：把迁移文件应用到内存数据库
 * ============================================================
 * 【只在测试里用】
 *   PGlite 是全新的空数据库，测试前必须先把 drizzle/ 里的迁移跑一遍，
 *   才有和线上一样的表结构。
 *
 * 【为什么读 drizzle/meta/_journal.json 而不是直接 readdir 排序】
 *   真实库走 `drizzle-kit migrate`，它严格按 `_journal.json` 的顺序记账。
 *   如果只靠文件名字符串排序，一旦有手写迁移、重命名或 squash，
 *   测试库和线上库的执行顺序会悄悄分叉。
 *   改为按 journal 的 entries[].tag 顺序执行，保证两端完全一致。
 *
 * 真实数据库一律走 `npm run db:migrate`。
 * ============================================================
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * drizzle 生成的迁移文件里，多条语句用这个注释分隔。
 * 见 drizzle/0000_*.sql 里的 `--> statement-breakpoint`。
 *
 * 必须切开逐条执行：一次发多条语句时，只有部分驱动支持。
 */
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

/** 迁移文件所在目录（相对项目根目录） */
const MIGRATIONS_DIR = "drizzle";

/** drizzle/meta/_journal.json 中关心的结构 */
type DrizzleJournal = {
  entries: Array<{
    idx: number;
    tag: string;
  }>;
};

/**
 * 能执行原始 SQL 的对象。
 *
 * 这个文件只用于测试，而测试用的数据库是 PGlite（进程内的 PostgreSQL），
 * 它的接口就是 exec(sql)。
 *
 * 为什么还允许 unsafe(sql)：早先生产用的是 postgres-js 驱动，
 * 它的接口是 unsafe(sql)。虽然现在换成 Neon HTTP 驱动了，
 * 留着这个分支的成本几乎为零，而且以后想换回 TCP 驱动时不用再改这里。
 */
export type ExecutableDb = {
  exec?: (sql: string) => Promise<unknown>;
  unsafe?: (sql: string) => Promise<unknown>;
};

/** 根据拿到的是哪种客户端，选对应的方法执行 SQL */
async function runStatement(db: ExecutableDb, sql: string): Promise<void> {
  if (typeof db.exec === "function") {
    await db.exec(sql);
    return;
  }

  if (typeof db.unsafe === "function") {
    await db.unsafe(sql);
    return;
  }

  throw new Error(
    "传进来的数据库对象既没有 exec() 也没有 unsafe()，无法执行 SQL。"
  );
}

/** 读取 _journal.json，返回按执行顺序排列的迁移文件名列表 */
export async function listJournalMigrationFiles(
  migrationsDir: string = MIGRATIONS_DIR
): Promise<string[]> {
  const journalPath = path.join(migrationsDir, "meta", "_journal.json");
  const raw = await readFile(journalPath, "utf8");
  const journal = JSON.parse(raw) as DrizzleJournal;

  if (!Array.isArray(journal.entries) || journal.entries.length === 0) {
    throw new Error(`${journalPath} 中没有合法的迁移记录。`);
  }

  return [...journal.entries]
    .sort((a, b) => a.idx - b.idx)
    .map(entry => `${entry.tag}.sql`);
}

/**
 * 按 drizzle/meta/_journal.json 登记的顺序，把所有迁移应用到给定的数据库。
 *
 * @returns 应用了几个迁移文件
 */
export async function applyMigrations(
  db: ExecutableDb,
  migrationsDir: string = MIGRATIONS_DIR
): Promise<number> {
  const files = await listJournalMigrationFiles(migrationsDir);

  for (const file of files) {
    const sql = await readFile(path.join(migrationsDir, file), "utf8");

    const statements = sql
      .split(STATEMENT_BREAKPOINT)
      .map(part => part.trim())
      .filter(part => part.length > 0);

    for (const statement of statements) {
      await runStatement(db, statement);
    }
  }

  return files.length;
}
