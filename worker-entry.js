import { DurableObject } from 'cloudflare:workers';

export { default } from './worker.js';

const LOCK_THRESHOLD = 5;
const LOCK_DURATION = 10 * 60 * 1000;
const STUDIO_OWNER_ID = 209116810;

// 只有 Worker 通过绑定调用这些方法。密码和浏览器的领取凭证都不进入存储。
export class AdminAuth extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS attempts (
        ip_hash TEXT PRIMARY KEY, failures INTEGER NOT NULL, locked_until INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, status TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS session_expiry ON sessions (expires_at);
      CREATE TABLE IF NOT EXISTS studio_states (
        id TEXT PRIMARY KEY, cookie_hash TEXT NOT NULL,
        challenge TEXT NOT NULL, verifier TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS studio_state_expiry ON studio_states (expires_at);
      CREATE TABLE IF NOT EXISTS studio_tickets (
        code_hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS studio_ticket_expiry ON studio_tickets (expires_at);
      CREATE TABLE IF NOT EXISTS studio_sessions (
        session_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS studio_session_expiry ON studio_sessions (expires_at);
    `);
  }

  // 在同一事务里检查锁定和更新计数，避免并发请求丢失失败次数。
  attemptLogin(ipHash, valid) {
    return this.ctx.storage.transactionSync(() => {
      const now = Date.now();
      const [row] = this.sql.exec(
        'SELECT failures, locked_until FROM attempts WHERE ip_hash = ?', ipHash
      ).toArray();
      if (row && row.locked_until > now) return 'locked';
      if (valid) {
        if (row) this.sql.exec('DELETE FROM attempts WHERE ip_hash = ?', ipHash);
        return 'accepted';
      }
      const failures = row && !row.locked_until ? row.failures + 1 : 1;
      this.sql.exec(
        'INSERT OR REPLACE INTO attempts (ip_hash, failures, locked_until) VALUES (?, ?, ?)',
        ipHash, failures, failures >= LOCK_THRESHOLD ? now + LOCK_DURATION : 0
      );
      return 'wrong';
    });
  }

  async createQr(id, previousId, ttl) {
    const expiresAt = Date.now() + ttl * 1000;
    this.ctx.storage.transactionSync(() => {
      if (previousId) this.cancelQr(previousId);
      this.sql.exec("INSERT INTO sessions (id, status, expires_at) VALUES (?, 'pending', ?)", id, expiresAt);
    });
    await this.scheduleCleanup(expiresAt);
  }

  // 扫码和安卓登录共用一个闹钟。更早到期的记录必须能提前下一次清理。
  async scheduleCleanup(at) {
    const pending = await this.ctx.storage.getAlarm();
    if (pending === null || pending > at) await this.ctx.storage.setAlarm(at);
  }

  // 即使闹钟延迟，授权步骤也会独立检查有效期。
  async alarm() {
    const now = Date.now();
    this.sql.exec('DELETE FROM sessions WHERE expires_at <= ?', now);
    this.sql.exec('DELETE FROM studio_states WHERE expires_at <= ?', now);
    this.sql.exec('DELETE FROM studio_tickets WHERE expires_at <= ?', now);
    this.sql.exec('DELETE FROM studio_sessions WHERE expires_at <= ?', now);
    const { next } = this.sql.exec(`
      SELECT MIN(deadline) AS next FROM (
        SELECT MIN(expires_at) AS deadline FROM sessions
        UNION ALL SELECT MIN(expires_at) FROM studio_states
        UNION ALL SELECT MIN(expires_at) FROM studio_tickets
        UNION ALL SELECT MIN(expires_at) FROM studio_sessions
      )
    `).one();
    if (next !== null) await this.scheduleCleanup(next);
  }

  // verifier 是服务端向 GitHub 换取账号信息所需的临时值。
  // 安卓端的独立 verifier 留在设备上，服务端只保存它的 challenge。
  async createStudioState(id, cookieHash, challenge, verifier, expiresAt) {
    this.sql.exec(`
      INSERT INTO studio_states (id, cookie_hash, challenge, verifier, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `, id, cookieHash, challenge, verifier, expiresAt);
    await this.scheduleCleanup(expiresAt);
  }

  consumeStudioState(id, cookieHash) {
    const [state] = this.sql.exec(`
      DELETE FROM studio_states
      WHERE id = ? AND cookie_hash = ? AND expires_at > ?
      RETURNING challenge, verifier
    `, id, cookieHash, Date.now()).toArray();
    return state ?? null;
  }

  async createStudioTicket(codeHash, challenge, expiresAt) {
    this.sql.exec(`
      INSERT INTO studio_tickets (code_hash, challenge, expires_at) VALUES (?, ?, ?)
    `, codeHash, challenge, expiresAt);
    await this.scheduleCleanup(expiresAt);
  }

  async exchangeStudioTicket(codeHash, challenge, sessionHash, expiresAt) {
    // 同一事务中消费一次性兑换码并写入会话，避免并发兑换产生多个会话。
    const exchanged = this.ctx.storage.transactionSync(() => {
      const now = Date.now();
      if (expiresAt <= now) return false;
      const [ticket] = this.sql.exec(`
        DELETE FROM studio_tickets
        WHERE code_hash = ? AND challenge = ? AND expires_at > ?
        RETURNING code_hash
      `, codeHash, challenge, now).toArray();
      if (!ticket) return false;
      this.sql.exec(`
        INSERT INTO studio_sessions (session_hash, owner_id, expires_at) VALUES (?, ?, ?)
      `, sessionHash, STUDIO_OWNER_ID, expiresAt);
      return true;
    });
    if (exchanged) await this.scheduleCleanup(expiresAt);
    return exchanged;
  }

  studioExpiry(sessionHash) {
    const [session] = this.sql.exec(`
      SELECT expires_at FROM studio_sessions
      WHERE session_hash = ? AND owner_id = ? AND expires_at > ?
    `, sessionHash, STUDIO_OWNER_ID, Date.now()).toArray();
    return session?.expires_at ?? 0;
  }

  revokeStudio(sessionHash) {
    this.sql.exec('DELETE FROM studio_sessions WHERE session_hash = ?', sessionHash);
  }

  cancelQr(id) {
    this.sql.exec('DELETE FROM sessions WHERE id = ?', id);
  }

  scanQr(id) {
    const now = Date.now();
    const [row] = this.sql.exec(`
      UPDATE sessions SET status = 'scanned'
      WHERE id = ? AND status IN ('pending', 'scanned') AND expires_at > ?
      RETURNING expires_at
    `, id, now).toArray();
    return row ? Math.ceil((row.expires_at - now) / 1000) : 0;
  }

  decideQr(id, approve) {
    const result = this.sql.exec(`
      UPDATE sessions SET status = ?
      WHERE id = ? AND status = 'scanned' AND expires_at > ?
      RETURNING id
    `, approve ? 'confirmed' : 'declined', id, Date.now());
    return result.toArray().length === 1;
  }

  pollQr(id) {
    // 在返回 confirmed 之前原子地消费记录，多个轮询请求最多只有一个能成功。
    return this.ctx.storage.transactionSync(() => {
      const [row] = this.sql.exec(
        'SELECT status FROM sessions WHERE id = ? AND expires_at > ?', id, Date.now()
      ).toArray();
      if (!row) return 'expired';
      if (row.status === 'confirmed') this.cancelQr(id);
      return row.status;
    });
  }
}

const PRESENCE_MS = 100_000;
const HOUR = 3_600_000;

const COMMENT_COLUMNS = `
  c.id, c.path, c.title, c.name, c.text, c.created_at AS createdAt,
  c.parent_id AS parentId, p.name AS parentName
`;

function pageOf(rows, size) {
  const more = rows.length > size;
  if (more) rows.pop();
  return { comments: rows, nextCursor: more ? rows.at(-1).id : null };
}

// 与登录分开存储，沿用已有的访问统计对象和按 UTC 日期汇总的口径。
export class PageStats extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS views (
        day TEXT NOT NULL, path TEXT NOT NULL, hits INTEGER NOT NULL,
        PRIMARY KEY (day, path)
      );
      CREATE TABLE IF NOT EXISTS presence (
        visitor TEXT PRIMARY KEY, last_seen INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS presence_expiry ON presence (last_seen);
      CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL, title TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL,
        parent_id INTEGER, created_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved'))
      );
      CREATE INDEX IF NOT EXISTS comments_feed ON comments (status, id DESC);
      CREATE INDEX IF NOT EXISTS comments_article ON comments (status, path, id DESC);
      CREATE TABLE IF NOT EXISTS comment_limits (
        sender TEXT PRIMARY KEY, last_sent INTEGER NOT NULL, window_start INTEGER NOT NULL, hits INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS comment_expiry ON comment_limits (last_sent);
    `);
  }

  onlineCount() {
    return this.sql.exec(
      'SELECT count(*) AS n FROM presence WHERE last_seen > ?', Date.now() - PRESENCE_MS
    ).one().n;
  }

  async scheduleCleanup(at) {
    const pending = await this.ctx.storage.getAlarm();
    if (pending === null || pending > at) await this.ctx.storage.setAlarm(at);
  }

  // 过期判断始终在查询时进行，闹钟仅负责清理临时数据。
  async alarm() {
    const now = Date.now();
    this.sql.exec('DELETE FROM presence WHERE last_seen <= ?', now - PRESENCE_MS);
    this.sql.exec('DELETE FROM comment_limits WHERE last_sent <= ?', now - HOUR);
    const { oldest } = this.sql.exec('SELECT MIN(last_seen) AS oldest FROM presence').one();
    if (oldest !== null) return this.scheduleCleanup(now + PRESENCE_MS);
    const { last } = this.sql.exec('SELECT MIN(last_sent) AS last FROM comment_limits').one();
    if (last !== null) await this.scheduleCleanup(last + HOUR);
  }

  async heartbeat(visitor) {
    const now = Date.now();
    // 频繁切换标签页时合并短时间内的重复写入。
    this.sql.exec(`
      INSERT INTO presence (visitor, last_seen) VALUES (?, ?)
      ON CONFLICT(visitor) DO UPDATE SET last_seen = excluded.last_seen
      WHERE last_seen < excluded.last_seen - 5000
    `, visitor, now);
    await this.scheduleCleanup(now + PRESENCE_MS);
    return this.onlineCount();
  }

  commentTotals() {
    return this.sql.exec(`
      SELECT COUNT(*) FILTER (WHERE status = 'approved') AS comments,
             COUNT(*) FILTER (WHERE status = 'pending') AS pending
      FROM comments
    `).one();
  }

  community(path, before) {
    const counts = {};
    let total = 0;
    for (const row of this.sql.exec(`
      SELECT path, COUNT(*) AS n FROM comments WHERE status = 'approved' GROUP BY path
    `)) {
      counts[row.path] = row.n;
      total += row.n;
    }
    // 只公开审核通过的昵称。删除或隐藏父评论后，已审核的回复独立保留。
    const query = `
      SELECT ${COMMENT_COLUMNS} FROM comments c
      LEFT JOIN comments p ON p.id = c.parent_id AND p.status = 'approved'
      WHERE c.status = 'approved'
    `;
    const recent = this.sql.exec(query + ' ORDER BY c.id DESC LIMIT 5').toArray();
    const rows = path ? this.sql.exec(query +
      ' AND c.path = ? AND c.id < ? ORDER BY c.id DESC LIMIT 21', path, before
    ).toArray() : [];
    return { online: this.onlineCount(), total, counts, recent, ...pageOf(rows, 20) };
  }

  async submitComment({ path, title, name, text, parentId }, sender) {
    const now = Date.now();
    const result = this.ctx.storage.transactionSync(() => {
      const [limit] = this.sql.exec('SELECT * FROM comment_limits WHERE sender = ?', sender).toArray();
      if (limit && now - limit.last_sent < 20_000) return 'cooldown';
      const inWindow = limit && now - limit.window_start < HOUR;
      if (inWindow && limit.hits >= 10) return 'limited';
      if (parentId !== null && !this.sql.exec(
        "SELECT 1 FROM comments WHERE id = ? AND path = ? AND status = 'approved'", parentId, path
      ).toArray().length) return 'missing';
      if (this.sql.exec(
        "SELECT COUNT(*) AS n FROM comments WHERE status='pending'"
      ).one().n >= 1000) return 'full';
      this.sql.exec(`
        INSERT INTO comments (path, title, name, text, parent_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, path, title, name, text, parentId, now);
      this.sql.exec(`
        INSERT OR REPLACE INTO comment_limits (sender, last_sent, window_start, hits)
        VALUES (?, ?, ?, ?)
      `, sender, now, inWindow ? limit.window_start : now, inWindow ? limit.hits + 1 : 1);
      return 'pending';
    });
    if (result === 'pending') await this.scheduleCleanup(now + HOUR);
    return result;
  }

  reviewQueue(status, before) {
    const { comments: total, pending } = this.commentTotals();
    const filter = status === 'all' ? '' : ' AND c.status = ?';
    const args = status === 'all' ? [before] : [before, status];
    const rows = this.sql.exec(`
      SELECT ${COMMENT_COLUMNS}, c.status FROM comments c
      LEFT JOIN comments p ON p.id = c.parent_id
      WHERE c.id < ? ${filter} ORDER BY c.id DESC LIMIT 51
    `, ...args).toArray();
    return { total, pending, online: this.onlineCount(), ...pageOf(rows, 50) };
  }

  moderate(id, action) {
    if (action === 'delete') {
      return this.sql.exec('DELETE FROM comments WHERE id = ? RETURNING id', id).toArray().length === 1;
    }
    return this.sql.exec(
      'UPDATE comments SET status = ? WHERE id = ? RETURNING id',
      action === 'approve' ? 'approved' : 'pending', id
    ).toArray().length === 1;
  }

  track(path) {
    this.sql.exec(`
      INSERT INTO views (day, path, hits) VALUES (date('now'), ?, 1)
      ON CONFLICT (day, path) DO UPDATE SET hits = hits + 1
    `, path);
  }

  summary() {
    const counts = this.sql.exec(`
      SELECT COALESCE(SUM(hits) FILTER (WHERE day = date('now')), 0) AS today,
             COALESCE(SUM(hits) FILTER (WHERE day >= date('now', '-6 days')), 0) AS week,
             COALESCE(SUM(hits), 0) AS total
      FROM views
    `).one();
    const trend = this.sql.exec(`
      SELECT day AS date, SUM(hits) AS n FROM views
      WHERE day >= date('now', '-29 days') GROUP BY day ORDER BY day
    `).toArray();
    const top = this.sql.exec(`
      SELECT path, SUM(hits) AS count FROM views
      GROUP BY path ORDER BY count DESC, path LIMIT 10
    `).toArray();
    return { ...counts, trend, top, online: this.onlineCount(), ...this.commentTotals() };
  }
}
