import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { Redis } from '@upstash/redis/cloudflare';
import { createRedis } from './db/redis';
import { createTursoClient, tursoMigrate, tursoInsert, tursoSelectByUser, tursoSelectByType, tursoSelectLeaderboard, tursoSelectById, tursoDeleteById, tursoCountByType, tursoGetMetaUsedBytes, tursoUpdateMetaUsedBytes, tursoSelectAccountByField } from './db/turso';
// 已切换为仅使用 3 个 Turso 数据库（同厂商，延迟更低），Neon 和 Supabase 暂时注释掉
// import { createClient } from '@supabase/supabase-js';
// import { createNeonPool, neonMigrate, neonInsert, neonSelectByUser, neonSelectByType, neonSelectById, neonDeleteById, neonCountByType, neonGetMetaUsedBytes, neonUpdateMetaUsedBytes } from './db/neon';
// import { createSupabasePgPool, supabasePgMigrate, supabasePgInsert, supabasePgSelectByUser, supabasePgSelectByType, supabasePgSelectById, supabasePgDeleteById, supabasePgCountByType, supabasePgGetMetaUsedBytes, supabasePgUpdateMetaUsedBytes } from './db/supabase-pg';
import { ShardService } from './services/shard';
import { createAuthMiddleware, cacheSession, revokeSession, signAnonId } from './services/auth';
import { uploadFile } from './services/storage';
import { hashPassword, verifyPassword, isLegacyPassword, needsRehash } from './utils/password';
import { rateLimit, clientIp, rlKey } from './services/ratelimit';
import { isBlocked, recordLoginFailure, recordRegisterSpike, countOpenAlerts, userFailCount, accountRisk, recordAlert } from './services/security';
import { writeAudit, listAccountsWithStats, listTestAccounts, getUserDetail, flattenAccount, listContent, isTestAccount } from './services/admin';
import { recordVisit, listVisitors, recordVisitDb, listVisitsFromDb } from './services/visitors';
import { verifyAdminPassword, verifyAdminTotp, adminSessionTtl, recordAdminLoginFailure, isAdminLocked, lockAdminSource, clearAdminFailures, createAdminSession, resolveAdminSession, revokeAdminSession, ADMIN_FAIL_LOCK_THRESHOLD } from './services/admin';
import { sendNotify } from './services/notify';
import { toCsv, csvDownload, csvFilename } from './services/export';
import { emailConfig, sendMail } from './services/email';
import { renderAdminUI } from './services/admin-ui';
import weatherAdmin from './services/weather-admin';
import { parseCsv } from './services/csv';
import { issueCaptcha, verifyCaptcha, countIpFailure, isIpBlacklisted, blacklistIp, ipBlacklistCount, clearIpBlacklist, listIpBlacklist } from './services/captcha';
import { checkScoreAnomaly } from './services/anomaly';
import { analyzeContent } from './services/spam';
import { createSnapshot, listSnapshots, getSnapshot } from './services/snapshot';
import { sampleRequest, reportError } from './services/observability';
import { setSubscription, readMySubscription, subscribersForType, sendPublishNotification, flattenSubscription } from './services/subscribe';
import type { Env } from './types/env';
import type { MixedData, DbConfig } from './types/models';

const DEFAULT_READ_LIMIT = 100;
const LOWER_IS_BETTER = new Set(['reaction', 'type', 'aim']);

/** 字符串字段统一收敛：非 string 置空、超长截断（防注入/超大 payload） */
function str(v: unknown, maxLen: number): string {
  return typeof v === 'string' ? v.slice(0, maxLen) : '';
}
/** 安全数值：仅接受有限数值，否则回退默认 */
function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
/**
 * 读取 JSON 请求体：空 body / 非法 JSON 一律回退成空对象。
 * 裸 `await c.req.json()` 在扫描器或爬虫发空 POST 时会抛异常，被 onError 兜成 500；
 * 统一走这里后由各路由的字段校验正常返回 400。
 */
function jsonBody<T>(c: { req: { json: <U>() => Promise<U> } }): Promise<T> {
  return c.req.json<T>().catch(() => ({} as T));
}

// 成绩合理性上下限（按测试类型收口离群值，min/max）
const SCORE_BOUNDS: Record<string, [number, number]> = {
  reaction: [80, 6000],
  visualsearch: [80, 120000],
  aim: [1, 1000000],
  type: [0.1, 6000],
  stick: [0, 1000000],
  number: [0, 1000000],
  verbal: [0, 1000000],
  visual: [0, 1000000],
  sequence: [0, 1000000],
  stroop: [0, 1000000],
  nback: [0, 1000000],
};
function scoreInBounds(testType: string, v: number): boolean {
  const [minV, maxV] = SCORE_BOUNDS[testType] || [0, 1000000000];
  return v >= minV && v <= maxV;
}
function scoreLowerIsBetter(testType: string): boolean {
  return LOWER_IS_BETTER.has(testType);
}

// ---------------------------------------------------------------------------
// 邮箱验证码辅助（Redis 存储，短期 TTL；全部 fail-open）
// ---------------------------------------------------------------------------
const MAIL_CODE_PREFIX = 'mailver:code:';
const MAIL_ATTEMPT_PREFIX = 'mailver:try:';
const MAIL_CODE_TTL_SEC = 10 * 60;
// C1 修复：单个验证码最多允许校验 5 次，超过即作废。6 位码 + 5 次尝试把爆破成功率压到百万分之五以内。
const MAIL_CODE_MAX_ATTEMPTS = 5;

function mailKey(email: string): string {
  return MAIL_CODE_PREFIX + email.replace(/[^a-z0-9@._+-]/gi, '_').slice(0, 120);
}

/** 验证码尝试计数 key（与验证码同生命周期） */
function mailAttemptKey(email: string): string {
  return MAIL_ATTEMPT_PREFIX + email.replace(/[^a-z0-9@._+-]/gi, '_').slice(0, 120);
}

/** M3 修复：用 CSPRNG 生成 [0, max) 的整数，拒绝采样消除取模偏差 */
function secureRandomInt(max: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / max) * max;
  let x = 0;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % max;
}

/** 天级计数器（key 含日期并按 2 天 TTL 过期），返回当日最新计数值；Redis 异常返回 0（不阻断） */
async function mailDayCount(redis: Redis, namespace: string, value: string): Promise<number> {
  const k = `day:${namespace}:${value}:${new Date().toISOString().slice(0, 10)}`;
  try {
    const n = await redis.incr(k);
    if (n === 1) await redis.expire(k, 2 * 24 * 60 * 60);
    return n;
  } catch (err) {
    console.error('mailDayCount failed:', err);
    return 0;
  }
}

/** 生成 8 位数字验证码并写入 Redis（CSPRNG + TTL）；Redis 异常返回 null（调用方视为生成失败） */
async function issueMailCode(redis: Redis, email: string): Promise<string | null> {
  const code = String(secureRandomInt(90000000) + 10000000); // CSPRNG：10000000-99999999
  try {
    await redis.set(mailKey(email), code, { ex: MAIL_CODE_TTL_SEC });
    // 重新发码时清零旧尝试计数，避免上一轮的失败次数拖累新验证码
    await redis.del(mailAttemptKey(email)).catch(() => {});
    return code;
  } catch (err) {
    console.error('issueMailCode failed:', err);
    return null;
  }
}

/**
 * 校验验证码：命中则删除（一次性）。
 * C1 修复：每次校验先自增尝试计数，超过 MAIL_CODE_MAX_ATTEMPTS 后直接作废验证码，
 * 彻底堵死"8 位码 + 10 分钟有效期被高频枚举"的暴力破解路径。
 */
async function verifyMailCode(redis: Redis, email: string, code: string): Promise<boolean> {
  if (!/^\d{8}$/.test(code)) return false;
  const tryKey = mailAttemptKey(email);
  try {
    const attempts = Number(await redis.incr(tryKey)) || 1;
    if (attempts === 1) await redis.expire(tryKey, MAIL_CODE_TTL_SEC);
    if (attempts > MAIL_CODE_MAX_ATTEMPTS) {
      // 尝试次数耗尽：作废当前验证码，迫使重新发码（重新发码会重置计数）
      await redis.del(mailKey(email)).catch(() => {});
      return false;
    }
    const expect = await redis.get(mailKey(email));
    if (expect === null || expect === undefined || expect === '') return false;
    // 关键修复（验证码「明明有效却提示无效/已过期」的根因）：
    // @upstash/redis 的自动反序列化会把纯数字字符串（如 "12345678"）还原成 JS number，
    // 于是 `expect !== code`（number !== string）恒为 true，永远判定失败。
    // 这里统一转成字符串再比较，彻底消除类型差异带来的误判。
    if (String(expect) !== code) return false;
    await redis.del(mailKey(email));
    await redis.del(tryKey).catch(() => {});
    return true;
  } catch (err) {
    console.error('verifyMailCode failed:', err);
    return false;
  }
}

/** 校验邮箱格式（宽松：local@domain.tld） */
function isValidEmail(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const e = v.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 120;
}

let migrated = false;
let cachedShardService: ShardService | null = null;
let cachedRedis: Redis | null = null;

function getRedis(env: Env): Redis {
  if (!cachedRedis) cachedRedis = createRedis(env);
  return cachedRedis;
}

function safeJsonParse(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return payload;
  }
}

function uuid(): string {
  return crypto.randomUUID();
}

/**
 * 在账号 payload 上追加一条登录来源 IP（设备 IP 历史）。
 * 去重：同一 IP 只保留最近一次，最新在前，最多保留 12 条，避免 payload 无限膨胀。
 */
function pushLoginIp(payload: Record<string, any>, ip: string, at = new Date().toISOString()): void {
  if (!ip) return;
  const list: { ip: string; at: string }[] = Array.isArray(payload.login_ips)
    ? payload.login_ips.filter((e: any) => e && typeof e.ip === 'string' && e.ip)
    : [];
  payload.login_ips = [{ ip, at }].concat(list.filter((e) => e.ip !== ip)).slice(0, 12);
}

async function buildShardService(env: Env): Promise<ShardService> {
  // Return cached instance if available
  if (cachedShardService) {
    return cachedShardService;
  }

  // 诊断：列出缺少凭证的 Turso 库，便于定位"所有写入都失败"（Cloudflare Secret 未配置/已过期）
  const requiredTurso: Array<{ name: string; url?: string; token?: string }> = [
    { name: 'APEXON', url: env.TURSO_URL_APEXON, token: env.TURSO_TOKEN_APEXON },
    { name: 'APEXON_1', url: env.TURSO_URL_APEXON_1, token: env.TURSO_TOKEN_APEXON_1 },
    { name: 'APEXON_2', url: env.TURSO_URL_APEXON_2, token: env.TURSO_TOKEN_APEXON_2 },
  ];
  const missingTurso = requiredTurso.filter((d) => !d.url || !d.token).map((d) => d.name);
  if (missingTurso.length) {
    console.error(`[buildShardService] 缺失 Turso 凭证的库：${missingTurso.join(', ')}，请在 Cloudflare Worker 配置对应 Secret`);
  }

  const redis = createRedis(env);

  // Reuse a single Turso client per database across requests
  const tursoApexonClient = createTursoClient(env.TURSO_URL_APEXON, env.TURSO_TOKEN_APEXON);
  const tursoApexon1Client = createTursoClient(env.TURSO_URL_APEXON_1, env.TURSO_TOKEN_APEXON_1);
  const tursoApexon2Client = createTursoClient(env.TURSO_URL_APEXON_2, env.TURSO_TOKEN_APEXON_2);

  // 已切换为仅使用 3 个 Turso 数据库，Neon 和 Supabase 连接池注释掉
  // const neonPool = createNeonPool(env.NEON_DSN);
  // const supabasePgPool = createSupabasePgPool(env.SUPABASE_DSN);

  const tursoApexon: DbConfig = {
    name: 'APEXON',
    maxBytes: 450 * 1024 * 1024,
    type: 'turso',
    insert: (data) => tursoInsert(tursoApexonClient, data),
    selectByUser: (userId, limit) => tursoSelectByUser(tursoApexonClient, userId, limit),
    selectByType: (type, options) => tursoSelectByType(tursoApexonClient, type, options),
    selectById: (id) => tursoSelectById(tursoApexonClient, id),
    deleteById: (id) => tursoDeleteById(tursoApexonClient, id),
    countByType: (type) => tursoCountByType(tursoApexonClient, type),
    selectLeaderboard: (subtype, order, limit) => tursoSelectLeaderboard(tursoApexonClient, subtype, order, limit),
    selectAccountByField: (field, value) => tursoSelectAccountByField(tursoApexonClient, field, value),
    getMetaUsedBytes: () => tursoGetMetaUsedBytes(tursoApexonClient, 'APEXON'),
    updateMetaUsedBytes: (used) => tursoUpdateMetaUsedBytes(tursoApexonClient, 'APEXON', 450 * 1024 * 1024, used),
  };

  const tursoApexon1: DbConfig = {
    name: 'APEXON_1',
    maxBytes: 450 * 1024 * 1024,
    type: 'turso',
    insert: (data) => tursoInsert(tursoApexon1Client, data),
    selectByUser: (userId, limit) => tursoSelectByUser(tursoApexon1Client, userId, limit),
    selectByType: (type, options) => tursoSelectByType(tursoApexon1Client, type, options),
    selectById: (id) => tursoSelectById(tursoApexon1Client, id),
    deleteById: (id) => tursoDeleteById(tursoApexon1Client, id),
    countByType: (type) => tursoCountByType(tursoApexon1Client, type),
    selectLeaderboard: (subtype, order, limit) => tursoSelectLeaderboard(tursoApexon1Client, subtype, order, limit),
    selectAccountByField: (field, value) => tursoSelectAccountByField(tursoApexon1Client, field, value),
    getMetaUsedBytes: () => tursoGetMetaUsedBytes(tursoApexon1Client, 'APEXON_1'),
    updateMetaUsedBytes: (used) => tursoUpdateMetaUsedBytes(tursoApexon1Client, 'APEXON_1', 450 * 1024 * 1024, used),
  };

  const tursoApexon2: DbConfig = {
    name: 'APEXON_2',
    maxBytes: 450 * 1024 * 1024,
    type: 'turso',
    insert: (data) => tursoInsert(tursoApexon2Client, data),
    selectByUser: (userId, limit) => tursoSelectByUser(tursoApexon2Client, userId, limit),
    selectByType: (type, options) => tursoSelectByType(tursoApexon2Client, type, options),
    selectById: (id) => tursoSelectById(tursoApexon2Client, id),
    deleteById: (id) => tursoDeleteById(tursoApexon2Client, id),
    countByType: (type) => tursoCountByType(tursoApexon2Client, type),
    selectLeaderboard: (subtype, order, limit) => tursoSelectLeaderboard(tursoApexon2Client, subtype, order, limit),
    selectAccountByField: (field, value) => tursoSelectAccountByField(tursoApexon2Client, field, value),
    getMetaUsedBytes: () => tursoGetMetaUsedBytes(tursoApexon2Client, 'APEXON_2'),
    updateMetaUsedBytes: (used) => tursoUpdateMetaUsedBytes(tursoApexon2Client, 'APEXON_2', 450 * 1024 * 1024, used),
  };

  // 已切换为仅使用 3 个 Turso 数据库，Neon 和 Supabase 配置注释掉
  // const neon: DbConfig = {
  //   name: 'NEON',
  //   maxBytes: 450 * 1024 * 1024,
  //   type: 'postgres',
  //   insert: (data) => neonInsert(neonPool, data),
  //   selectByUser: (userId, limit) => neonSelectByUser(neonPool, userId, limit),
  //   selectByType: (type, options) => neonSelectByType(neonPool, type, options),
  //   selectById: (id) => neonSelectById(neonPool, id),
  //   deleteById: (id) => neonDeleteById(neonPool, id),
  //   countByType: (type) => neonCountByType(neonPool, type),
  //   getMetaUsedBytes: () => neonGetMetaUsedBytes(neonPool, 'NEON'),
  //   updateMetaUsedBytes: (used) => neonUpdateMetaUsedBytes(neonPool, 'NEON', 450 * 1024 * 1024, used),
  // };
  // const supabasePg: DbConfig = {
  //   name: 'SUPABASE',
  //   maxBytes: 450 * 1024 * 1024,
  //   type: 'postgres',
  //   insert: (data) => supabasePgInsert(supabasePgPool, data),
  //   selectByUser: (userId, limit) => supabasePgSelectByUser(supabasePgPool, userId, limit),
  //   selectByType: (type, options) => supabasePgSelectByType(supabasePgPool, type, options),
  //   selectById: (id) => supabasePgSelectById(supabasePgPool, id),
  //   deleteById: (id) => supabasePgDeleteById(supabasePgPool, id),
  //   countByType: (type) => supabasePgCountByType(supabasePgPool, type),
  //   getMetaUsedBytes: () => supabasePgGetMetaUsedBytes(supabasePgPool, 'SUPABASE'),
  //   updateMetaUsedBytes: (used) => supabasePgUpdateMetaUsedBytes(supabasePgPool, 'SUPABASE', 450 * 1024 * 1024, used),
  // };

  // 仅使用 3 个 Turso 数据库（同厂商，延迟更低）
  cachedShardService = new ShardService(redis, [tursoApexon, tursoApexon1, tursoApexon2]);

  // 同步执行迁移（带超时保护）。
  // 之前是后台异步执行，导致 write() 在迁移完成前就执行，insert 因缺 subtype 列而失败。
  // 现在同步等待迁移完成，第一次请求会稍慢，但后续请求不会再有表结构问题。
  if (!migrated) {
    migrated = true;
    const withMigrateTimeout = <T>(p: Promise<T>, label: string): Promise<T> =>
      Promise.race([
        p,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} migrate timed out`)), 10000)),
      ]);
    const results = await Promise.allSettled([
      withMigrateTimeout(tursoMigrate(tursoApexonClient), 'APEXON'),
      withMigrateTimeout(tursoMigrate(tursoApexon1Client), 'APEXON_1'),
      withMigrateTimeout(tursoMigrate(tursoApexon2Client), 'APEXON_2'),
      // withMigrateTimeout(neonMigrate(neonPool), 'NEON'),
      // withMigrateTimeout(supabasePgMigrate(supabasePgPool), 'SUPABASE'),
    ]);
    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        console.error(`Migration ${i} failed:`, r.reason);
      }
    });
  }

  return cachedShardService;
}

type Variables = {
  userId: string;
  adminToken?: string;
  adminSessionIp?: string;
  adminSessionToken?: string;
};
const app = new Hono<{ Bindings: Env; Variables: Variables }>();

/**
 * 判断某个 /api 路径是否真的注册了处理器。
 *
 * 之前 `app.use('/api/*', authOrAdmin)` 的匹配范围大于实际路由：任何不存在的
 * /api/xxx 都会先被鉴权中间件拦成 401。扫描器、旧客户端、拼错路径的探测因此
 * 全部记成"认证失败"，既污染 4xx 指标，又会触发前端的 anon_refresh 重试逻辑，
 * 让一次探测变成两次请求。这里先做一次路由存在性判断，未注册路径直接 404。
 */
let apiRoutePatterns: RegExp[] | null = null;
function isRegisteredApiRoute(path: string): boolean {
  if (!apiRoutePatterns) {
    apiRoutePatterns = app.routes
      .filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/'))
      .map((r) => {
        const segs = r.path.split('/').map((s) => {
          if (s === '*') return '.*';
          if (s.startsWith(':')) return '[^/]+';
          return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        });
        return new RegExp(`^${segs.join('/')}$`);
      });
  }
  return apiRoutePatterns.some((re) => re.test(path));
}

app.use('*', async (c, next) => {
  const origin = c.req.header('Origin') || '';
  const allowedOrigins = [
    'https://apexon.qzz.io',
    'https://www.apexon.qzz.io',
    'https://api.apexon.qzz.io',
  ];
  // L2 修复：本地开发源默认不再放行；仅当显式设置 ALLOW_LOCALHOST_ORIGIN=on 时才加入白名单，
  // 避免生产环境把 localhost 暴露为可信来源。
  const envCors = c.env as Env;
  if (String(envCors.ALLOW_LOCALHOST_ORIGIN || '').toLowerCase() === 'on') {
    allowedOrigins.push('http://localhost:3000', 'http://localhost:5173', 'http://localhost:8788');
  }
  // 只在来源明确时回显确切 Origin；不认识的来源一律不返回 ACAO，
  // 绝不回退成 '*'(与 Allow-Credentials 同用属于错误配置)。
  if (allowedOrigins.includes(origin)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
  }
  c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-User-Id');
  c.header('Vary', 'Origin');

  // 通用安全响应头（API 返回 JSON，对这些头最relevant的是 nosniff；
  // 其余按业界默认补全，不影响前端渲染）
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  // API 返回动态/鉴权数据，禁止任何缓存，防止浏览器或中间代理把含会话钥匙的响应落盘
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  c.header('Pragma', 'no-cache');
  c.header('Expires', '0');

  if (c.req.method === 'OPTIONS') return c.body(null, 204);

  // 访客台账：无论是否注册、是否登录，只要打到 API 就留一条 IP 记录。
  // 后台管理请求不记，避免管理员自己的 IP 混进访客列表。
  const visitPath = c.req.path;
  if (!visitPath.startsWith('/api/admin')) {
    try {
      const cf = (c.req.raw as { cf?: { country?: string; city?: string } }).cf;
      const hit = {
        ip: clientIp(c),
        path: visitPath,
        ua: c.req.header('User-Agent') || '',
        country: cf?.country || '',
        city: cf?.city || '',
      };
      c.executionCtx.waitUntil(
        (async () => {
          // 双写：Redis 负责实时台账，Turso 负责持久兜底（任一失效都不会让路人 IP 消失）
          await recordVisit(getRedis(c.env), hit).catch(() => {});
          try {
            const shard = await buildShardService(c.env);
            await recordVisitDb(shard, hit);
          } catch {
            /* 落库失败不影响请求 */
          }
        })()
      );
    } catch {
      // 非 Workers 运行环境没有 executionCtx，忽略
    }
  }

  const __start = Date.now();
  await next();
  // 采样访问日志（需 OBSERVABILITY_SAMPLE > 0，默认关闭）
  const envSample = (c.env as Env).OBSERVABILITY_SAMPLE;
  if (Number(envSample) > 0) {
    sampleRequest({
      method: c.req.method,
      path: c.req.path,
      status: c.res ? c.res.status : 0,
      durationMs: Date.now() - __start,
      sample: Number(envSample),
      ip: clientIp(c),
      ua: c.req.header('User-Agent'),
    });
  }
});

app.get('/', (c) => c.text('APEXON Worker is running'));

// 爬虫/浏览器固定探测路径：给明确应答，避免它们变成 4xx 噪声计入错误率
app.get('/robots.txt', (c) =>
  c.text('User-agent: *\nDisallow: /\n', 200, { 'Cache-Control': 'public, max-age=86400' })
);
app.get('/favicon.ico', (c) => c.body(null, 204));

// Public auth endpoints (not protected by auth middleware).
// 注册必须绑定邮箱：用户名 + 密码 + 邮箱 + 邮箱验证码，四者缺一不可（原「邮箱注册」已合并到此）。
app.post('/api/auth/register', async (c) => {
  const env = c.env as Env;
  if (!emailConfig(env)) return c.json({ error: 'email not configured' }, 503);

  const body = await c.req
    .json<{ username?: unknown; password?: unknown; email?: unknown; code?: unknown }>()
    .catch((): { username?: unknown; password?: unknown; email?: unknown; code?: unknown } => ({}));
  const username = str(body.username, 30).trim();
  const password = str(body.password, 512);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const code = str(body.code, 8).trim();

  if (!username || !password) return c.json({ error: 'Username and password required' }, 400);
  if (username.length < 2 || username.length > 30) return c.json({ error: 'Username must be 2-30 characters' }, 400);
  if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return c.json({ error: 'Password must be at least 8 characters and contain both letters and numbers' }, 400);
  if (!isValidEmail(email)) return c.json({ error: 'Invalid email' }, 400);

  const redis = getRedis(env);

  // 频率限制：按 IP 限注册，防脚本批量灌号
  if (!(await rateLimit(redis, rlKey('register', clientIp(c)), 10, 60))) {
    return c.json({ error: 'Too many attempts, please try again later' }, 429);
  }

  const shard = await buildShardService(env);
  // L3 缓解（TOCTOU）：按用户名申请一个短 TTL 的 Redis 互斥锁，把「查重 → 落库」串行化，
  // 降低并发重复注册同一用户名的竞态概率（该分片表以 JSON 存用户名，无法直接建唯一索引）。
  // Redis 异常时 fail-open（放行），退化为原本的查重逻辑，绝不因缓存故障阻断注册。
  const regLockKey = `lock:register:${username.toLowerCase()}`;
  let regLockOk = true;
  try {
    regLockOk = (await redis.set(regLockKey, '1', { nx: true, ex: 20 })) === 'OK';
  } catch {
    regLockOk = true;
  }
  if (!regLockOk) return c.json({ error: '该用户名正在注册中，请稍后重试' }, 429);
  const releaseRegLock = async () => {
    try { await redis.del(regLockKey); } catch { /* ignore */ }
  };

  // 先查唯一性，再校验验证码：避免 409 时把一次性验证码消耗掉，否则用户无法用同一验证码改用登录。
  // H4/L3 修复：改用数据库层精确查询，不再拉取全部账号扫描（账号超 1000 也不会漏判）。
  if (await shard.findAccount('username', username)) { await releaseRegLock(); return c.json({ error: 'Username already exists' }, 409); }
  if (await shard.findAccount('email', email)) { await releaseRegLock(); return c.json({ error: 'Email already registered, please login' }, 409); }

  if (!(await verifyMailCode(redis, email, code))) {
    await releaseRegLock();
    return c.json({ error: 'Invalid or expired verification code' }, 400);
  }

  const userId = uuid();
  const sessionToken = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const createdAt = new Date().toISOString();
  const recordId = uuid();

  // 密码哈希必须在后端完成，严禁在前端暴露哈希算法、盐值或迭代次数。
  const passwordHash = await hashPassword(password);

  const writeResult = await shard.write({
    id: recordId,
    user_id: userId,
    type: 'account',
    subtype: null,
    score_value: null,
    payload: JSON.stringify({
      username,
      email,
      email_verified: true,
      password_hash: passwordHash,
      session_token: sessionToken,
      session_expires_at: expiresAt,
      last_login_ip: clientIp(c),
      login_ips: [{ ip: clientIp(c), at: createdAt }],
    }),
    file_url: null,
    created_at: createdAt,
    updated_at: createdAt,
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!writeResult.ok) {
    await releaseRegLock();
    return c.json({ error: writeResult.error }, 503);
  }

  // L3 写后校验：极端并发下若仍出现同名账号，撤销本次写入并返回冲突，保证「用户名最终唯一」。
  const dup = await shard.findAccount('username', username);
  if (dup && dup.user_id !== userId) {
    try { await shard.deleteById(recordId); } catch (err) { console.error('rollback dup account failed:', err); }
    await releaseRegLock();
    return c.json({ error: 'Username already exists' }, 409);
  }
  await releaseRegLock();

  // 登录/注册成功后立即写入 Redis 会话缓存，后续请求不再扫库
  await cacheSession(redis, sessionToken, userId, expiresAt);

  // 注册异常检测：单 IP 短时大量注册触发告警（fire-and-forget）
  try {
    const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
    const spike = recordRegisterSpike(getRedis(c.env), await buildShardService(c.env), waitUntil, c.env, clientIp(c));
    spike.catch((err) => console.error('recordRegisterSpike error:', err));
    try { waitUntil(spike); } catch { /* ignore */ }
  } catch (err) {
    console.error('register spike hook error:', err);
  }

  return c.json({ user_id: userId, username, token: sessionToken, expires_at: expiresAt });
});

app.post('/api/auth/login', async (c) => {
  const env = c.env as Env;
  const body = await c.req.json<{ username?: string; password?: string; captcha_id?: string; captcha_answer?: string }>().catch((): { username?: string; password?: string; captcha_id?: string; captcha_answer?: string } => ({}));
  const username = str(body.username, 30);
  const password = str(body.password, 512);
  if (!username || !password) return c.json({ error: 'Username and password required' }, 400);
  if (username.length < 2 || username.length > 30) return c.json({ error: 'Username must be 2-30 characters' }, 400);
  if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return c.json({ error: 'Password must be at least 8 characters and contain both letters and numbers' }, 400);

  const ip = clientIp(c);
  const redis = getRedis(env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);

  // 累积式 IP 黑名单：命中直接拒绝登录（正常用户不误伤，触及该名单的基本可判定为脚本）
  if (await isIpBlacklisted(redis, ip)) {
    return c.json({ error: 'Too many attempts, IP temporarily blocked', locked: true }, 429);
  }

  // 频率限制：同时按 IP 和账号名限速，兼顾封堵脚本与防止对单一账号打爆。
  // 限制统一走 before 响应，两次校验用同一把计数，避免重复消耗 Redis 调用。
  const ipOk = await rateLimit(redis, rlKey('login-ip', ip), 30, 60);
  const userOk = await rateLimit(redis, rlKey('login-user', username), 10, 60);
  if (!ipOk || !userOk) return c.json({ error: 'Too many attempts, please try again later' }, 429);

  // 暴破封锁：登录前先查是否因失败次数过多被临时冻结（成功则正常放行，不影响既有流程）。
  // 只冻结「IP」与本请求所属「IP+账号」组合，绝不因匿名错误尝试冻结裸用户名，
  // 防止未认证攻击者对任意账号远程触发封锁(DoS)。
  const srcLock = await isBlocked(redis, 'user', ip + ':' + username);
  if (await isBlocked(redis, 'ip', ip) || srcLock) {
    return c.json({ error: 'Too many attempts, account temporarily locked' }, 429);
  }

  // 算数验证码：平时无感（不要求），可疑来源（累计失败 >= 阈值）或强制开启时要求。
  const requireCaptcha = env.CAPTCHA_ALWAYS === 'on' ||
    (await ipBlacklistCount(redis, ip)) >= (Number(env.CAPTCHA_REQUIRE_AFTER_FAIL) || 3);
  if (requireCaptcha) {
    const capOk = await verifyCaptcha(redis, str(body.captcha_id, 64), str(body.captcha_answer, 16));
    if (!capOk) {
      // 未通过：即使答案是空的也返回统一校验失败，避免这边枚举「是否首次尝试」的差异。
      const fresh = await issueCaptcha(redis);
      return c.json({
        error: 'Invalid CAPTCHA, please retry',
        captcha_required: true,
        captcha_question: fresh ? fresh.question : undefined,
        captcha_id: fresh ? fresh.id : undefined,
      }, 400);
    }
  }

  const shard = await buildShardService(c.env);
  // H4 修复：数据库层精确查询用户名，取代"拉取全部账号逐条 JSON.parse"。
  const account = await shard.findAccount('username', username);

  // 账号不存在：记入暴破失败计数（fire-and-forget，不拖慢登录响应）
  if (!account) {
    logLoginFailure(c, username, false);
    recordCumulativeIpFailure(c);
    return c.json({ error: 'Invalid username or password' }, 401);
  }

  const payload = JSON.parse(account.payload);

  // 封禁账号拒绝登录；错误文案与"密码错误"保持一致，避免暴露账号是否存在/是否被封
  if (payload.banned === true) {
    return c.json({ error: 'Invalid username or password' }, 401);
  }

  const passwordHash = payload.password_hash;

  // 后端验证密码：旧版明文密码登录成功后自动迁移为新哈希格式。
  const passwordValid = await verifyPassword(password, passwordHash);
  if (!passwordValid) {
    logLoginFailure(c, username, true);
    recordCumulativeIpFailure(c);
    return c.json({ error: 'Invalid username or password' }, 401);
  }

  // 旧明文 / 旧算法(sha256) / 低迭代 → 登录成功后统一重哈希到最强参数（PBKDF2-SHA512/600k）
  if (isLegacyPassword(passwordHash) || needsRehash(passwordHash)) {
    payload.password_hash = await hashPassword(password);
  }

  const sessionToken = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const loginIp = clientIp(c);
  const prevLoginIp = typeof payload.last_login_ip === 'string' ? payload.last_login_ip : '';
  // M4 修复：记录旧会话令牌，登录成功（写库）后主动吊销，避免旧 token 在 TTL 内继续可用。
  const previousToken = typeof payload.session_token === 'string' ? payload.session_token : '';

  payload.session_token = sessionToken;
  payload.session_expires_at = expiresAt;
  payload.last_login_ip = loginIp;
  pushLoginIp(payload, loginIp);

  // Atomic-ish: write new record first, then delete old one.
  // If write succeeds but delete fails, we have a duplicate (harmless).
  // If delete succeeds but write fails, the old record is gone (mitigated by writing first).
  const writeResult = await shard.write({
    id: uuid(),
    user_id: account.user_id,
    type: 'account',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(payload),
    file_url: null,
    created_at: account.created_at,
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });

  if (!writeResult.ok) return c.json({ error: writeResult.error }, 503);
  await shard.deleteById(account.id);

  // 登录成功后写入 Redis 会话缓存，并主动吊销旧会话（M4）
  await cacheSession(getRedis(c.env), sessionToken, account.user_id, expiresAt);
  if (previousToken && previousToken !== sessionToken) {
    await revokeSession(getRedis(c.env), previousToken);
  }

  // 异地登录提醒：来源 IP 变化且配置了通知渠道时推送（可选开关 GEO_DIFF_LOGIN_NOTIFY='off' 关闭）
  const env2 = c.env as Env;
  if (prevLoginIp && prevLoginIp !== loginIp && env2.ADMIN_ALERT_WEBHOOK && env2.GEO_DIFF_LOGIN_NOTIFY !== 'off') {
    sendNotify(env2.ADMIN_ALERT_WEBHOOK, {
      title: 'APEXON · 异地登录提醒',
      theme: 'orange',
      lines: [
        { label: '账号', value: account.user_id },
        { label: '新 IP', value: loginIp },
        { label: '此前 IP', value: prevLoginIp },
      ],
    }, c.executionCtx.waitUntil.bind(c.executionCtx));
  }

  return c.json({ user_id: account.user_id, username, token: sessionToken, expires_at: expiresAt });
});

// ---------------------------------------------------------------------------
// 邮箱验证码：发码（注册 + 邮箱登录共用）与邮箱验证码登录（供应商无关，见 services/email.ts）。
// 注册必须绑定邮箱，其校验逻辑已合并进上方 /api/auth/register。未配置 MAIL_API_KEY 时上述接口整体禁用。
// 注意：这些路由必须在 app.use('/api/*') 的鉴权中间件之前注册，保持公开。
// ---------------------------------------------------------------------------

// ① 发送验证码到邮箱
app.post('/api/auth/send-code', async (c) => {
  const env = c.env as Env;
  const cfg = emailConfig(env);
  if (!cfg) return c.json({ error: 'email not configured' }, 503);

  const body = await c.req.json<{ email?: unknown; purpose?: unknown }>().catch((): { email?: unknown; purpose?: unknown } => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  // purpose 仅用于区分邮件文案（login / register / reset），不改变验证码本身的存储与校验逻辑。
  const purpose = str(body.purpose, 16).trim();
  if (!isValidEmail(email)) return c.json({ error: 'Invalid email' }, 400);

  // 频率限制：按邮箱与 IP 双重限速（60 秒内限 2 次发码）
  const redis = getRedis(env);
  const ip = clientIp(c);
  const okMail = await rateLimit(redis, rlKey('mailcode-mail', email), 2, 60);
  const okIp = await rateLimit(redis, rlKey('mailcode-ip', ip), 10, 60);
  if (!okMail || !okIp) return c.json({ error: 'Too many attempts, please try again later' }, 429);

  // 邮件额度防刷防火墙（天级）：单邮箱 / 单 IP 每日发码上限，防止单点打穿厂商免费额度。
  const capMail = Number(env.MAIL_DAILY_PER_EMAIL) || 5;
  const capIp = Number(env.MAIL_DAILY_PER_IP) || 30;
  if (capMail > 0 && (await mailDayCount(redis, 'mail', email)) > capMail) {
    return c.json({ error: 'Daily verification-code limit reached for this email, please try again tomorrow' }, 429);
  }
  if (capIp > 0 && (await mailDayCount(redis, 'mailip', ip)) > capIp) {
    return c.json({ error: 'Daily verification-code limit reached, please try again tomorrow' }, 429);
  }

  const code = await issueMailCode(redis, email);
  if (!code) return c.json({ error: 'Internal error (code issue)' }, 500);

  const isReset = purpose === 'reset';
  const subject = isReset ? 'APEXON 重置密码验证码' : 'APEXON 验证码';
  const heading = isReset ? '重置密码验证码' : '邮箱验证码';
  const lead = isReset ? '你正在重置 APEXON 账号密码，以下是本次验证码：' : '你正在进行登录 / 注册操作，以下是本次验证码：';
  const text = [`【APEXON】${heading}`, `验证码：${code}`, '10 分钟内有效，请勿泄露给他人。若非本人操作请忽略本邮件。'].join('\n');
  const html = `<div style="background:#eef0fb;padding:28px 16px;font-family:'Segoe UI',-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,Verdana,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e4e6f2;box-shadow:0 12px 40px rgba(76,93,255,.10);">
    <div style="background:linear-gradient(135deg,#4f6bff 0%,#8b5cf6 100%);padding:26px 28px;">
      <div style="font-size:15px;font-weight:700;color:#ffffff;letter-spacing:.5px;">⚡ APEXON</div>
      <div style="font-size:22px;font-weight:700;color:#ffffff;margin-top:4px;">${heading}</div>
    </div>
    <div style="padding:26px 28px 30px;">
      <p style="margin:0 0 6px;font-size:15px;color:#1a2140;line-height:1.6;">你好，</p>
      <p style="margin:0 0 18px;font-size:14px;color:#5a6286;line-height:1.7;">${lead}</p>
      <div style="background:#f6f7ff;border:1.5px dashed #9aa7ff;border-radius:12px;padding:20px;text-align:center;margin-bottom:20px;">
        <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:8px;color:#4f6bff;">${code}</div>
      </div>
      <p style="margin:0 0 6px;font-size:13px;color:#7a82a8;line-height:1.7;">· 验证码 <b style="color:#4f6bff">10 分钟</b> 内有效 · 一次性使用<br>· 请勿将验证码告知他人，谨防诈骗</p>
    </div>
    <div style="padding:16px 28px;background:#fafbff;border-top:1px solid #eef0fb;">
      <p style="margin:0;font-size:12px;color:#a0a6c4;line-height:1.6;">如果你没有进行上述操作，可以忽略这封邮件。<br>APEXON · 免费在线认知能力测试平台</p>
    </div>
  </div>
</div>`;

  const sent = await sendMail(cfg, email, subject, html, text);
  if (!sent.ok) {
    // 发送失败：清除刚生成的验证码，避免残留误用
    await redis.del(mailKey(email)).catch(() => {});
    // L4 修复：不再把供应商名、HTTP 状态、错误详情回传前端，仅记服务端日志，避免信息泄露。
    console.error('sendMail failed:', sent.provider || '', sent.status || '', sent.detail || '');
    return c.json({ error: 'email send failed, please retry' }, 502);
  }
  return c.json({ ok: true, expires_in: MAIL_CODE_TTL_SEC });
});

// ② 邮箱登录：email + 验证码（无需密码）
app.post('/api/auth/email-login', async (c) => {
  const env = c.env as Env;
  const cfg = emailConfig(env);
  if (!cfg) return c.json({ error: 'email not configured' }, 503);

  const body = await c.req.json<{ email?: unknown; code?: unknown }>().catch((): { email?: unknown; code?: unknown } => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const code = str(body.code, 8).trim();
  if (!isValidEmail(email)) return c.json({ error: 'Invalid email' }, 400);

  const redis = getRedis(env);
  // email-login 此前缺失频率限制：验证码虽为一次性且 10 分钟有效，仍须按 IP 与邮箱限速，
  // 防止脚本对同一来源狂刷校验码、或对单一邮箱持续爆破验证码。
  const ip = clientIp(c);
  if (!(await rateLimit(redis, rlKey('emaillogin-ip', ip), 30, 60)) ||
      !(await rateLimit(redis, rlKey('emaillogin-mail', email), 15, 60))) {
    return c.json({ error: 'Too many attempts, please try again later' }, 429);
  }
  // 先查账号，再校验验证码：避免首次登录(无账号)时把一次性验证码消耗掉，
  // 否则前端无法用同一验证码回退去注册。存在性本身经 /email-login|/register 已可探测，无新增泄露。
  // H4 修复：数据库层按邮箱精确查询。
  const shard = await buildShardService(env);
  const account = await shard.findAccount('email', email);
  if (!account) return c.json({ error: 'No account with this email' }, 404);
  if (!(await verifyMailCode(redis, email, code))) return c.json({ error: 'Invalid or expired verification code' }, 400);
  const payload: any = JSON.parse(account.payload);
  if (payload.banned === true) return c.json({ error: 'No account with this email' }, 404);

  const prevIp = typeof payload.last_login_ip === 'string' ? payload.last_login_ip : '';
  // M4 修复：邮箱登录同样吊销旧会话
  const previousToken = typeof payload.session_token === 'string' ? payload.session_token : '';
  const sessionToken = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  payload.session_token = sessionToken;
  payload.session_expires_at = expiresAt;
  payload.last_login_ip = ip;
  pushLoginIp(payload, ip);

  const writeResult = await shard.write({
    id: uuid(),
    user_id: account.user_id,
    type: 'account',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(payload),
    file_url: null,
    created_at: account.created_at,
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!writeResult.ok) return c.json({ error: writeResult.error }, 503);
  await shard.deleteById(account.id);

  await cacheSession(redis, sessionToken, account.user_id, expiresAt);
  if (previousToken && previousToken !== sessionToken) {
    await revokeSession(redis, previousToken);
  }

  // 异地登录提醒：IP 变化且有通知渠道时推送
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  if (prevIp && prevIp !== ip && env.ADMIN_ALERT_WEBHOOK && env.GEO_DIFF_LOGIN_NOTIFY !== 'off') {
    sendNotify(env.ADMIN_ALERT_WEBHOOK, {
      title: 'APEXON · 异地登录提醒',
      theme: 'orange',
      lines: [
        { label: '账号', value: account.user_id },
        { label: '新 IP', value: ip },
        { label: '此前 IP', value: prevIp },
      ],
    }, waitUntil);
  }

  return c.json({ user_id: account.user_id, username: payload.username || account.user_id, token: sessionToken, expires_at: expiresAt });
});

// ③ 找回密码：邮箱 + 验证码 + 新密码（国际标准「邮箱验证码重置密码」流程）
// 必须保持公开（注册在 app.use('/api/*', authOrAdmin) 之前）。
app.post('/api/auth/reset-password', async (c) => {
  const env = c.env as Env;
  const cfg = emailConfig(env);
  if (!cfg) return c.json({ error: 'email not configured' }, 503);

  const body = await c.req
    .json<{ email?: unknown; code?: unknown; new_password?: unknown }>()
    .catch((): { email?: unknown; code?: unknown; new_password?: unknown } => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const code = str(body.code, 8).trim();
  const newPassword = str(body.new_password, 512);

  if (!isValidEmail(email)) return c.json({ error: 'Invalid email' }, 400);
  if (!/^\d{8}$/.test(code)) return c.json({ error: 'Invalid or expired verification code' }, 400);
  if (newPassword.length < 8 || !/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
    return c.json({ error: 'Password must be at least 8 characters and contain both letters and numbers' }, 400);
  }

  const redis = getRedis(env);
  const ip = clientIp(c);
  // 双重限速，防止脚本对单一邮箱持续爆破验证码
  if (!(await rateLimit(redis, rlKey('reset-ip', ip), 20, 60)) ||
      !(await rateLimit(redis, rlKey('reset-mail', email), 10, 60))) {
    return c.json({ error: 'Too many attempts, please try again later' }, 429);
  }

  const shard = await buildShardService(env);
  // 与 email-login 一致：先查账号再校验验证码，邮箱不存在时不消耗一次性验证码
  const account = await shard.findAccount('email', email);
  if (!account) return c.json({ error: 'No account with this email' }, 404);

  if (!(await verifyMailCode(redis, email, code))) {
    return c.json({ error: 'Invalid or expired verification code' }, 400);
  }

  const payload: any = JSON.parse(account.payload);
  if (payload.banned === true) return c.json({ error: 'No account with this email' }, 404);

  const previousToken = typeof payload.session_token === 'string' ? payload.session_token : '';
  payload.password_hash = await hashPassword(newPassword);
  // 重置密码视为一次安全事件：吊销既有会话，强制所有已登录端重新登录
  payload.session_token = null;
  payload.session_expires_at = null;
  payload.password_reset_at = new Date().toISOString();

  const writeResult = await shard.write({
    id: uuid(),
    user_id: account.user_id,
    type: 'account',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(payload),
    file_url: null,
    created_at: account.created_at,
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!writeResult.ok) return c.json({ error: writeResult.error }, 503);
  await shard.deleteById(account.id);

  // 主动吊销旧会话缓存（失败可接受，数据库侧已置空 token）
  if (previousToken) await revokeSession(redis, previousToken);

  // 密码重置通知：有通知渠道时提醒账号主人（fire-and-forget）
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  if (env.ADMIN_ALERT_WEBHOOK) {
    sendNotify(env.ADMIN_ALERT_WEBHOOK, {
      title: 'APEXON · 密码已重置',
      theme: 'orange',
      lines: [
        { label: '账号', value: account.user_id },
        { label: '来源 IP', value: ip },
      ],
    }, waitUntil);
  }

  return c.json({ ok: true, username: payload.username || account.user_id });
});

app.post('/api/auth/merge-anon', createAuthMiddleware(buildShardService, getRedis), async (c) => {
  const userId = c.get('userId');
  const { anon_id } = await jsonBody<{ anon_id?: string }>(c);
  if (!anon_id || !anon_id.startsWith('anon_')) return c.json({ error: 'Invalid anon_id' }, 400);

  const shard = await buildShardService(c.env);
  const anonScores = await shard.readByUserAndType(anon_id, 'score', 1000);
  for (const row of anonScores) {
    // 保留原始 score 的 id：重复合并同一匿名账号时，tursoInsert 的 ON CONFLICT(id) DO NOTHING
    // 会幂等跳过，避免重复叠加同一成绩（此前每次都新生成 uuid 导致重复合并会翻倍）。
    await shard.write({ ...row, user_id: userId, updated_at: new Date().toISOString() }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  }

  return c.json({ merged: anonScores.length });
});

// feedback 提交（公开接口，不需要认证）
app.post('/api/feedback', async (c) => {
  const body = await jsonBody<{ name?: string; email?: string; content?: string }>(c);
  const name = (body.name || '').toString().trim().slice(0, 60);
  const email = (body.email || '').toString().trim().slice(0, 120);
  const content = (body.content || '').toString().trim().slice(0, 2000);
  if (!name || !email || !content) return c.json({ ok: false, error: '所有字段必填' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ ok: false, error: '邮箱格式不正确' }, 400);
  // 公开接口务必限流，防脚本刷反馈表单
  if (!(await rateLimit(getRedis(c.env), rlKey('feedback', clientIp(c)), 5, 60))) {
    return c.json({ ok: false, error: '太频繁了，稍后再试' }, 429);
  }
  const shard = await buildShardService(c.env);
  const result = await shard.write({
    id: uuid(),
    user_id: 'feedback@public',
    type: 'feedback',
    subtype: 'contact',
    score_value: null,
    payload: JSON.stringify({ name, email, content }),
    file_url: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!result.ok) return c.json({ ok: false, error: result.error }, 503);
  return c.json({ ok: true });
});

app.get('/api/stats', async (c) => {
  const redis = getRedis(c.env);
  const STATS_CACHE_KEY = 'cache:stats';
  try {
    // 直接存取对象，Upstash SDK 自动序列化/反序列化
    const cached = await redis.get(STATS_CACHE_KEY);
    if (cached) return c.json(cached);
  } catch (err) {
    console.warn('stats cache read failed:', err);
  }

  const shard = await buildShardService(c.env);
  const FIVE_MIN_MS = 5 * 60 * 1000;
  const now = Date.now();

  const [totalTests, totalComments, onlineRecords] = await Promise.all([
    shard.countByType('score'),
    shard.countByType('comment'),
    shard.readByType('online', { limit: 1000 }),
  ]);

  // 统计在线人数：last_seen 在 5 分钟内
  let online = 0;
  try {
    for (const r of onlineRecords) {
      const payload = safeJsonParse(r.payload);
      const lastSeenStr = (payload && (payload as any).last_seen) || r.updated_at || r.created_at;
      if (lastSeenStr) {
        const ts = new Date(String(lastSeenStr)).getTime();
        if (!isNaN(ts) && now - ts <= FIVE_MIN_MS) online += 1;
      }
    }
  } catch {
    online = onlineRecords.length;
  }

  // 总用户数：使用 account 类型的 count（每个注册账号一条记录）
  const total_users = await shard.countByType('account');

  // M6 修复：公开接口不再回传分片名与容量上限（防止暴露数据库架构）；
  // 仅保留聚合后的总容量，供前端做整体容量展示。
  const total_capacity = shard.getDbs().reduce((sum, db) => sum + (Number(db.maxBytes) || 0), 0);
  const body = {
    success: true,
    data: { online, total_tests: totalTests, total_comments: totalComments, total_users, total_capacity },
  };
  try {
    await redis.set(STATS_CACHE_KEY, body, { ex: 30 });
  } catch (err) {
    console.warn('stats cache write failed:', err);
  }
  return c.json(body);
});

// Protected API routes.
async function authOrAdmin(c: Parameters<ReturnType<typeof createAuthMiddleware>>[0], next: () => Promise<void>) {
  // 未注册的 /api 路径直接 404：避免把扫描器探测误记成 401 鉴权失败
  if (!isRegisteredApiRoute(c.req.path)) {
    return c.json({ success: false, error: 'Not found', path: c.req.path }, 404);
  }
  // /api/admin/* 由 ADMIN_TOKEN 单独把关（见对应路由），不走用户登录态
  if (c.req.path.startsWith('/api/admin')) return next();
  return createAuthMiddleware(buildShardService, getRedis)(c, next);
}

/** 记录一次登录失败并依据阈值触发暴破封锁/告警（fire-and-forget，不拖慢登录响应） */
async function logLoginFailure(c: { env: Env; executionCtx: any; req: { header: (n: string) => string | undefined } }, username: string, matchedUser: boolean) {
  try {
    const shard = await buildShardService(c.env);
    const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
    const task = recordLoginFailure(getRedis(c.env), shard, waitUntil, c.env, clientIp(c), username, matchedUser);
    task.catch((err) => console.error('recordLoginFailure error:', err));
    try { waitUntil(task); } catch { /* ignore */ }
  } catch (err) {
    console.error('logLoginFailure error:', err);
  }
}
// 领取一个服务端签名的匿名身份（公开）。H1 修复：匿名 token 需服务端 HMAC 签名方可写数据。
// 必须在 app.use('/api/*', authOrAdmin) 之前注册，保持公开。
app.post('/api/auth/anon', async (c) => {
  const env = c.env as Env;
  // 轻量限流：同一 IP 每分钟最多领取 30 个匿名身份，防止脚本批量铸造
  if (!(await rateLimit(getRedis(env), rlKey('anon-issue', clientIp(c)), 30, 60))) {
    return c.json({ error: 'Too many requests, please try again later' }, 429);
  }
  // raw 用两段 CSPRNG UUID 拼接，保证长度与熵
  const raw = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
  const anon_id = await signAnonId(env, raw);
  return c.json({ anon_id });
});

// 下发一道算数验证码挑战（公开）。供登录前需要验证码时调用；能力缺失时返回 disabled。
// 注意：必须在 app.use('/api/*', authOrAdmin) 之前注册，保持公开。
app.get('/api/auth/captcha', async (c) => {
  const challenge = await issueCaptcha(getRedis(c.env));
  if (!challenge) return c.json({ enabled: false });
  return c.json({ enabled: true, ...challenge });
});

// H6 修复：Jamendo 音乐 API 代理。client_id 仅保存在 Worker 环境变量，前端不再持有，
// 避免被提取后滥用配额。公开只读接口，带基础限流；仅放行白名单内的 Jamendo 端点。
app.get('/api/music/jamendo', async (c) => {
  const env = c.env as Env;
  const clientId = env.JAMENDO_CLIENT_ID;
  if (!clientId) return c.json({ error: 'music service disabled' }, 404);
  if (!(await rateLimit(getRedis(env), rlKey('jamendo', clientIp(c)), 60, 60))) {
    return c.json({ error: 'Too many requests, please try again later' }, 429);
  }
  const endpoint = str(c.req.query('endpoint'), 64).trim();
  // 白名单：仅允许 /tracks、/playlists 等形如 /a_b 的端点，杜绝 SSRF/路径穿越
  if (!/^\/[a-z0-9_]+$/i.test(endpoint)) return c.json({ error: 'invalid endpoint' }, 400);
  const params = new URLSearchParams({ client_id: clientId, format: 'json' });
  for (const [k, v] of Object.entries(c.req.query())) {
    if (k === 'endpoint') continue;
    if (typeof v === 'string' && v.length <= 200 && /^[a-z0-9_]+$/i.test(k)) params.set(k, v);
  }
  try {
    const res = await fetch('https://api.jamendo.com/v3.0' + endpoint + '?' + params.toString());
    if (!res.ok) return c.json({ error: 'upstream error' }, 502);
    const data = await res.json();
    return c.json(data);
  } catch (err) {
    console.error('jamendo proxy failed:', err);
    return c.json({ error: 'upstream error' }, 502);
  }
});

app.use('/api/*', authOrAdmin);

/** 登录失败时同步累计 IP 失败次数；达到阈值则拉黑该 IP（fire-and-forget，不拖慢响应） */
function recordCumulativeIpFailure(c: { env: Env; executionCtx: any; req: { header: (n: string) => string | undefined } }): void {
  try {
    const env = c.env as Env;
    const threshold = Number(env.IP_BLACKLIST_THRESHOLD) || 20;
    const windowSec = Number(env.IP_BLACKLIST_WINDOW_SEC) || 3600;
    const durationSec = Number(env.IP_BLACKLIST_DURATION_SEC) || 86400;
    const ip = clientIp(c);
    const task = (async () => {
      const redis = getRedis(env);
      const n = await countIpFailure(redis, ip, windowSec);
      if (n >= threshold) {
        await blacklistIp(redis, ip, durationSec);
        console.warn(`IP blacklisted (${n} failures): ${ip}`);
      }
    })();
    task.catch((err) => console.error('recordCumulativeIpFailure error:', err));
    try { c.executionCtx.waitUntil(task); } catch { /* ignore */ }
  } catch (err) {
    console.error('recordCumulativeIpFailure outer error:', err);
  }
}

type FlatScore = {
  id: string;
  user_id: string;
  username: string;
  test_type: string;
  score_value: number | null;
  accuracy: number | null;
  wpm: number | null;
  cpm: number | null;
  created_at: string;
  updated_at: string;
  payload: unknown;
};

function flattenScore(r: MixedData): FlatScore {
  const payload: any = safeJsonParse(r.payload) || {};
  return {
    id: r.id,
    user_id: r.user_id,
    username: payload.username || r.user_id,
    test_type: payload.test_type || r.subtype || '',
    score_value: r.score_value != null ? Number(r.score_value) : (payload.score_value != null ? Number(payload.score_value) : null),
    accuracy: payload.accuracy != null ? Number(payload.accuracy) : null,
    wpm: payload.wpm != null ? Number(payload.wpm) : null,
    cpm: payload.cpm != null ? Number(payload.cpm) : null,
    created_at: r.created_at,
    updated_at: r.updated_at,
    payload,
  };
}

app.get('/api/scores', async (c) => {
  const userId = c.req.query('user_id');
  const testType = str(c.req.query('test_type'), 40).trim();
  const leaderboard = c.req.query('leaderboard') === '1';
  const limit = Number(c.req.query('limit') || DEFAULT_READ_LIMIT);

  const shard = await buildShardService(c.env);

  if (leaderboard && testType) {
    const redis = getRedis(c.env);
    const lbCacheKey = `cache:lb:${testType}`;
    try {
      const cached = await redis.get(lbCacheKey);
      if (cached) return c.json(cached);
    } catch (err) {
      console.warn('leaderboard cache read failed:', err);
    }

    const order = LOWER_IS_BETTER.has(testType) ? 'asc' : 'desc';

    // 优先使用数据库端排行榜聚合（每用户最佳成绩，SQL ROW_NUMBER + leaderboardEligible 过滤）
    // 返回 null 时回退到旧的 readByType + 内存去重路径
    const lbLimit = Math.min(Math.max(limit, 1), 1000);
    let bestRows: MixedData[] | null = await shard.readLeaderboard(testType, order, lbLimit);

    if (!bestRows) {
      // 回退：DB 不支持 selectLeaderboard 时走旧路径
      const rows = await shard.readByType('score', { subtype: testType, limit: 1000, orderByScore: order });
      const eligibleRows = rows.filter((r) => {
        try {
          const payload = JSON.parse(r.payload);
          // 同时识别 snake_case（写入规范）与历史上可能存在的 camelCase 两种标记
          return payload.leaderboard_eligible !== false && payload.leaderboardEligible !== false;
        } catch {
          return true;
        }
      });
      const bestByUser = new Map<string, MixedData>();
      for (const row of eligibleRows) {
        const existing = bestByUser.get(row.user_id);
        if (!existing) {
          bestByUser.set(row.user_id, row);
          continue;
        }
        const isBetter = LOWER_IS_BETTER.has(testType)
          ? (row.score_value ?? Infinity) < (existing.score_value ?? Infinity)
          : (row.score_value ?? -Infinity) > (existing.score_value ?? -Infinity);
        if (isBetter) bestByUser.set(row.user_id, row);
      }
      bestRows = Array.from(bestByUser.values());
      bestRows.sort((a, b) => LOWER_IS_BETTER.has(testType)
        ? (a.score_value ?? Infinity) - (b.score_value ?? Infinity)
        : (b.score_value ?? -Infinity) - (a.score_value ?? -Infinity));
      bestRows = bestRows.slice(0, lbLimit);
    }

    // P2-14: 过滤压测注入的测试账号（testuser/stress/perf/e2e/diag 等），正式环境不展示给用户
    // 用户名需从 payload 解析，故先 flatten 再过滤。
    const TEST_ACCOUNT_RE = /^(test|testuser|verify|stress|stresstest|perf|loadtest|e2e|diag|dummy|benchmark|failcase|placeholder)[_\-\w]*$|realtest/i;
    const body = { data: bestRows.map(flattenScore).filter((s) => {
      const name = (s.username || '').trim();
      return name && !TEST_ACCOUNT_RE.test(name);
    }) };
    try {
      await redis.set(lbCacheKey, body, { ex: 30 });
    } catch (err) {
      console.warn('leaderboard cache write failed:', err);
    }
    return c.json(body);
  }

  const options: { userId?: string; subtype?: string; limit: number } = { limit: Math.min(Math.max(limit, 1), 1000) };
  if (userId) options.userId = userId;
  if (testType) options.subtype = testType;

  const rows = await shard.readByType('score', options);
  return c.json({ data: rows.map(flattenScore) });
});

app.post('/api/scores', async (c) => {
  const userId = c.get('userId');
  const body = await jsonBody<{
    username?: string;
    test_type?: string;
    score_value?: number;
    accuracy?: number;
    wpm?: number;
    cpm?: number;
    leaderboard_eligible?: boolean;
    payload?: Record<string, unknown>;
  }>(c);

  const testType = str(body.test_type, 40).trim();
  if (!testType || !/^[\w-]{1,40}$/.test(testType)) {
    return c.json({ error: 'invalid test_type' }, 400);
  }

  const scoreValue = num(body.score_value);
  const payload = (body.payload && typeof body.payload === 'object') ? body.payload : {};
  // 前端在 payload.leaderboard_eligible 里传该标记（snake_case），
  // 也兼容直接在顶层传 body.leaderboard_eligible 的情况
  if (payload.leaderboard_eligible === false || body.leaderboard_eligible === false) {
    payload.leaderboardEligible = false;
  }

  // ===== 服务端成绩合理性校验（防止构造 HTTP 请求伪造成绩刷榜）=====
  // 分数必须是个有限正数，否则无意义。
  if (scoreValue === null || !Number.isFinite(scoreValue)) {
    return c.json({ error: 'invalid score_value' }, 400);
  }
  // 按测试类型做上下限校验：低于人类物理极限的必然伪造，超上限的必然异常（复用模块级收口）。
  if (scoreValue < 0 || !scoreInBounds(testType, scoreValue)) {
    return c.json({ error: 'score out of range' }, 400);
  }

  // 频率限制：按用户身份限速，防脚本刷榜/刷存储
  if (!(await rateLimit(getRedis(c.env), rlKey('score', userId), 90, 60))) {
    return c.json({ error: 'Too many requests, slow down' }, 429);
  }

  const shard = await buildShardService(c.env);

  // 防刷分：运行异常检测（高频连发 / 相对历史最佳异常提升）。命中 → 标记 suspicious 且默认不上榜，
  // 管理员可在"异常成绩"面板复核，用户也可对标记成绩发起申诉。
  const anomaly = await checkScoreAnomaly(getRedis(c.env), shard, userId, testType, scoreValue, scoreLowerIsBetter(testType));

  const result = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'score',
    subtype: testType,
    score_value: scoreValue,
    payload: JSON.stringify({
      username: str(body.username, 60),
      // 提交来源 IP：后台「防刷分」直接展示，便于人工判断是否为同一设备批量刷分
      ip: clientIp(c),
      test_type: testType,
      score_value: scoreValue,
      accuracy: num(body.accuracy),
      wpm: num(body.wpm),
      cpm: num(body.cpm),
      // 只保留显式声明的上榜标记，不透传客户端任意键（防批量赋值/字段注入）
      leaderboard_eligible: payload.leaderboardEligible === false ? false : !anomaly.flagged,
      // 异常检测结果
      validity: anomaly.flagged ? 'suspicious' : 'valid',
      flag_reason: anomaly.flagged ? anomaly.flagReason || null : null,
      flagged: anomaly.flagged,
    }),
    file_url: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });

  if (!result.ok) return c.json({ error: result.error }, 503);
  const redis = getRedis(c.env);
  try {
    await redis.del(`cache:lb:${testType}`);
    await redis.del('cache:stats');
  } catch (err) {
    console.warn('scores cache invalidate failed:', err);
  }
  // 若命中可疑：给用户一个温和提示（不做硬性拒绝，避免误杀真实成绩）。
  return c.json({ success: true, flagged: anomaly.flagged });
});

app.delete('/api/scores', async (c) => {
  const userId = c.get('userId');
  const id = c.req.query('id');
  if (!id) return c.json({ error: 'id is required' }, 400);
  const shard = await buildShardService(c.env);

  // Permission check: only the owner can delete their own score
  const row = await shard.readById(id);
  if (!row) return c.json({ error: 'Score not found' }, 404);
  if (row.user_id !== userId) return c.json({ error: 'Forbidden' }, 403);

  await shard.deleteById(id);
  return c.json({ success: true });
});

// 个人成绩趋势（C1）：当前登录用户自己的成绩按时间升序序列，供前端画趋势图
app.get('/api/scores/trend', async (c) => {
  const userId = c.get('userId');
  const testType = str(c.req.query('test_type'), 40).trim();
  const limit = Number(c.req.query('limit') || 100);
  const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 100, 1), 500);
  const shard = await buildShardService(c.env);
  const options: { userId: string; subtype?: string; limit: number } = { userId, limit: 1000 };
  if (testType) options.subtype = testType;
  const rows = await shard.readByType('score', options);
  // 按创建时间升序（时间轴从左到右）
  rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  const series = rows.slice(-safeLimit).map((r) => {
    const p: any = safeJsonParse(r.payload) || {};
    return {
      id: r.id,
      subtype: r.subtype || p.test_type || '',
      score_value: r.score_value,
      accuracy: p.accuracy != null ? Number(p.accuracy) : null,
      wpm: p.wpm != null ? Number(p.wpm) : null,
      cpm: p.cpm != null ? Number(p.cpm) : null,
      created_at: r.created_at,
    };
  });
  return c.json({ data: { test_type: testType || null, limit: safeLimit, series } });
});

// 用户导出自已成绩（C2）：当前登录用户，按 test_type 可选，返回 CSV 下载
app.get('/api/export/my-scores', async (c) => {
  const userId = c.get('userId');
  const testType = str(c.req.query('test_type'), 40).trim();
  const shard = await buildShardService(c.env);
  const options: { userId: string; subtype?: string; limit: number } = { userId, limit: 1000 };
  if (testType) options.subtype = testType;
  const rows = await shard.readByType('score', options);
  rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const headers = ['test_type', 'score_value', 'accuracy', 'wpm', 'cpm', 'created_at'];
  const body = rows.map((r) => {
    const p: any = safeJsonParse(r.payload) || {};
    return [
      r.subtype || p.test_type || '',
      r.score_value ?? '',
      p.accuracy != null ? Number(p.accuracy) : '',
      p.wpm != null ? Number(p.wpm) : '',
      p.cpm != null ? Number(p.cpm) : '',
      r.created_at,
    ];
  });
  const filename = csvFilename(testType ? `scores-${testType}` : 'my-scores');
  return csvDownload(toCsv(headers, body), filename);
});

// ===== 成绩发布订阅（C 端）=====
// 订阅「某类测试 / 全部」的成绩发布邮箱提醒。email 未传时回退账号绑定的邮箱。
app.post('/api/subscriptions', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json<{ email?: unknown; test_type?: unknown; enabled?: unknown }>().catch((): { email?: unknown; test_type?: unknown; enabled?: unknown } => ({}));
  const testType = str(body.test_type, 40).trim();
  const enabled = body.enabled !== false;
  const rl = await rateLimit(getRedis(c.env), rlKey('sub', userId), 10, 60);
  if (!rl) return c.json({ error: 'Too many requests, slow down' }, 429);

  const shard = await buildShardService(c.env);
  // 邮箱：优先用请求里带的；否则回退账号绑定的邮箱。
  let email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email && !isValidEmail(email)) return c.json({ error: 'Invalid email' }, 400);
  if (!email) {
    const acc = (await shard.readByUserAndType(userId, 'account', 10))[0];
    if (acc) {
      const p: any = safeJsonParse(acc.payload) || {};
      if (typeof p.email === 'string') email = p.email;
    }
  }
  if (!email) return c.json({ error: '需要有效的收件邮箱' }, 400);

  const r = await setSubscription(shard, userId, email, testType, enabled);
  if (!r.ok) return c.json({ error: r.error }, 503);
  return c.json({ success: true });
});

// 查看自己的订阅设置
app.get('/api/me/subscriptions', async (c) => {
  const shard = await buildShardService(c.env);
  const sub = await readMySubscription(shard, c.get('userId'));
  return c.json({ data: sub });
});

// ===== 成绩申诉（C 端）=====
// 用户对自己被标记的成绩发起申诉；管理员在后台复核。
app.post('/api/scores/:id/appeal', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await c.req.json<{ reason?: unknown }>().catch((): { reason?: unknown } => ({}));
  const reason = str(body.reason, 500).trim();
  if (reason.length < 5) return c.json({ error: '申诉理由至少 5 个字' }, 400);
  if (!(await rateLimit(getRedis(c.env), rlKey('appeal', userId), 5, 60))) {
    return c.json({ error: 'Too many requests, slow down' }, 429);
  }

  const shard = await buildShardService(c.env);
  const score = await shard.readById(id);
  if (!score || score.type !== 'score') return c.json({ error: '记录不存在' }, 404);
  if (score.user_id !== userId) return c.json({ error: 'Forbidden' }, 403);
  const p: any = safeJsonParse(score.payload) || {};

  // 只允许对"被判可疑/无效"的成绩申诉
  if (p.validity === 'valid') return c.json({ error: '该成绩状态正常，无需申诉' }, 409);
  // 已存在的未处理申诉 → 拒绝重复提交
  const existingAppeals = await shard.readByUserAndType(userId, 'appeal', 50);
  const open = existingAppeals.find((a) => {
    const ap: any = safeJsonParse(a.payload) || {};
    return ap.score_id === id && ap.status === 'open';
  });
  if (open) return c.json({ error: '已有处理中的申诉' }, 409);

  const now = new Date().toISOString();
  const w = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'appeal',
    subtype: score.subtype,
    score_value: score.score_value,
    payload: JSON.stringify({
      score_id: id,
      test_type: score.subtype || p.test_type || '',
      score_value: score.score_value,
      reason,
      status: 'open',
      created_at: now,
      updated_at: now,
      resolved_by: null,
      admin_note: null,
    }),
    file_url: null,
    created_at: now,
    updated_at: now,
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!w.ok) return c.json({ error: w.error }, 503);
  // 提醒管理员
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 成绩申诉',
    theme: 'blue',
    lines: [
      { label: '用户', value: userId },
      { label: '题目', value: score.subtype || p.test_type || '-' },
      { label: '分数', value: score.score_value != null ? String(score.score_value) : '-' },
      { label: '理由', value: reason },
    ],
  }, c.executionCtx.waitUntil.bind(c.executionCtx));
  return c.json({ success: true });
});

// 查看自己的申诉记录
app.get('/api/my-appeals', async (c) => {
  const userId = c.get('userId');
  const shard = await buildShardService(c.env);
  const rows = await shard.readByUserAndType(userId, 'appeal', 50);
  const data = rows.map((r) => {
    const p: any = safeJsonParse(r.payload) || {};
    return {
      id: r.id,
      score_id: p.score_id,
      test_type: r.subtype || p.test_type || '',
      score_value: r.score_value,
      reason: p.reason || '',
      status: p.status || 'open',
      admin_note: p.admin_note || null,
      created_at: r.created_at,
    };
  });
  return c.json({ data });
});

app.get('/api/comments', async (c) => {
  const category = c.req.query('category');
  const limit = Number(c.req.query('limit') || DEFAULT_READ_LIMIT);
  const shard = await buildShardService(c.env);
  const options: { subtype?: string; limit: number } = { limit: Math.min(Math.max(limit, 1), 1000) };
  if (category) options.subtype = category;
  const rows = await shard.readByType('comment', options);
  return c.json({
    data: rows.map((r) => {
      const payload: any = safeJsonParse(r.payload) || {};
      return {
        id: r.id,
        user_id: r.user_id,
        username: payload.username || r.user_id,
        category: payload.category || r.subtype || 'chat',
        content: payload.content || '',
        created_at: r.created_at,
        updated_at: r.updated_at,
        spam: payload.spam_filtered === true,
        payload,
      };
    }),
  });
});

app.post('/api/comments', async (c) => {
  const userId = c.get('userId');
  const body = await jsonBody<{ username?: string; content?: string; category?: string }>(c);
  const content = str(body.content, 500).trim();
  if (!content) return c.json({ error: 'content is required' }, 400);
  const category = str(body.category, 30).trim() || 'chat';
  if (!/^[\w-]{1,30}$/.test(category)) return c.json({ error: 'invalid category' }, 400);

  // 频率限制：按用户身份限速，防刷屏/垃圾评论淹没正常内容
  if (!(await rateLimit(getRedis(c.env), rlKey('comment', userId), 12, 60))) {
    return c.json({ error: 'You are commenting too fast' }, 429);
  }

  // 内容反垃圾：硬命中（广告/外链/危险内容）拦截并落告警；软命中（无意义刷屏）打标记由客户端过滤。
  const env = c.env as Env;
  if (env.CONTENT_FILTER !== 'off') {
    const verdict = analyzeContent(content);
    if (verdict.action === 'block') {
      const redis = getRedis(env);
      await recordAlert(
        redis,
        await (async () => buildShardService(env))(),
        c.executionCtx.waitUntil.bind(c.executionCtx),
        env,
        { kind: 'comment', severity: 'warning', source_ip: clientIp(c), target: userId, message: '评论命中反垃圾规则', count: 1, detail: verdict.reason }
      );
      return c.json({ error: '该内容包含不允许的词语或链接' }, 400);
    }
    if (verdict.action === 'flag') {
      const flagged = { spam_filtered: true, spam_reason: verdict.reason };
      const shard = await buildShardService(env);
      const result = await shard.write({
        id: uuid(),
        user_id: userId,
        type: 'comment',
        subtype: category,
        score_value: null,
        payload: JSON.stringify({
          username: str(body.username, 60) || userId,
          content,
          category,
          spam_filtered: true,
          spam_reason: verdict.reason,
        }),
        file_url: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
      if (!result.ok) return c.json({ error: result.error }, 503);
      try { await getRedis(env).del('cache:stats'); } catch (err) { console.warn('comments cache invalidate failed:', err); }
      return c.json({ success: true, filtered: flagged });
    }
  }

  const shard = await buildShardService(c.env);
  const result = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'comment',
    subtype: category,
    score_value: null,
    payload: JSON.stringify({
      username: str(body.username, 60) || userId,
      content,
      category,
    }),
    file_url: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });

  if (!result.ok) return c.json({ error: result.error }, 503);
  const redis = getRedis(c.env);
  try {
    await redis.del('cache:stats');
  } catch (err) {
    console.warn('comments cache invalidate failed:', err);
  }
  return c.json({ success: true });
});

// 批量读取多个用户的 profile（排行榜、用户卡片等展示场景）
// 同时兼容：不传 user_ids 时返回当前登录用户自身的 profile
app.get('/api/profiles', async (c) => {
  const userIdsQuery = c.req.query('user_ids');
  const shard = await buildShardService(c.env);
  const flattenProfile = (r: MixedData) => {
    const payload: any = safeJsonParse(r.payload) || {};
    return {
      id: r.id,
      user_id: r.user_id,
      username: payload.username || r.user_id,
      bio: payload.bio || '',
      location: payload.location || '',
      website: payload.website || '',
      social_links: payload.social_links || '',
      avatar_url: payload.avatar_url || null,
      gender: payload.gender || null,
      role: payload.role === 'owner' || payload.role === 'admin' ? payload.role : null,
      created_at: r.created_at,
      updated_at: r.updated_at,
      payload,
    };
  };
  if (userIdsQuery) {
    // 注意：服务端签名的匿名身份长度可达 74（anon_ + uuid + . + 32 位签名），
    // 旧代码限制 64 会把游客 user_id 全部丢弃，导致游客头像/资料在榜单上加载不出来。
    const ids = userIdsQuery.split(',').map(s => s.trim()).filter((s) => s && s.length <= 128).slice(0, 200);
    if (!ids.length) return c.json({ data: [] });
    // 数据库层按 user_id IN (...) 精确查询（一次查询替代"读最新 N 条再内存过滤"），
    // 仍保留内存过滤作为非 Turso 数据库的兜底。
    const rows = await shard.readByType('profile', { userIds: ids, limit: Math.min(ids.length * 2, 1000) });
    const filtered = rows.filter(r => ids.includes(r.user_id));
    return c.json({ data: filtered.map(flattenProfile) });
  }
  // 默认行为：返回当前登录用户自身的 profile
  const userId = c.get('userId');
  const rows = await shard.readByUserAndType(userId, 'profile', 1);
  if (!rows.length) return c.json({ data: null });
  return c.json({ data: flattenProfile(rows[0]) });
});

app.get('/api/profiles/:userId', async (c) => {
  const userId = c.req.param('userId');
  const shard = await buildShardService(c.env);
  const rows = await shard.readByUserAndType(userId, 'profile', 1);
  if (!rows.length) return c.json({ success: true, data: null });
  const r = rows[0];
  const payload: any = safeJsonParse(r.payload) || {};
  return c.json({
    success: true,
    data: {
      id: r.id,
      user_id: r.user_id,
      username: payload.username || r.user_id,
      bio: payload.bio || '',
      location: payload.location || '',
      website: payload.website || '',
      social_links: payload.social_links || '',
      avatar_url: payload.avatar_url || null,
      gender: payload.gender || null,
      role: payload.role === 'owner' || payload.role === 'admin' ? payload.role : null,
      created_at: r.created_at,
      updated_at: r.updated_at,
      payload,
    },
  });
});

app.post('/api/profiles', async (c) => {
  const userId = c.get('userId');
  const body = await jsonBody<Record<string, unknown>>(c);
  // 限 profile 体积，防止注入超大 payload 拖垮存储
  const serialized = JSON.stringify(body);
  if (serialized.length > 8192) return c.json({ error: 'profile too large' }, 413);

  // 纵深防御：字段级消毒（前端渲染已转义，此为二次保险，防止原始存储含可利用载荷）。
  // 仅保留安全字符串，拦截 javascript:/data:/vbscript:/file: 等协议与<script…>等标签。
  const stripDangerous = (v: unknown): string => {
    let s = typeof v === 'string' ? v.trim() : '';
    // 反复替换至稳定：单次替换会被嵌套/畸形标签绕过（如 <scr<script>ipt>），
    // 残留可执行标签。循环至不再变化可彻底清除（CodeQL: incomplete multi-character sanitization）。
    let prev: string;
    do {
      prev = s;
      s = s.replace(/<\s*\/?\s*(script|iframe|object|embed|style|svg|math|meta|base|form)\b[\s\S]*?>/gi, '');
    } while (s !== prev);
    return s;
  };
  const safeStr = (v: unknown): string | undefined => {
    const s = stripDangerous(v);
    if (!s || s.length > 2000) return undefined;
    return s;
  };
  const safeUrl = (v: unknown): string | undefined => {
    const s = stripDangerous(v);
    if (!s || s.length > 500) return undefined;
    return /^https?:\/\//i.test(s) ? s : undefined;
  };
  // 头像既支持外链 http(s)，也支持站内预置头像的相对路径（assets/avatars/...）。
  // 此前只用 safeUrl 校验，导致预设头像（相对路径）被整体丢弃 → 资料/头像存不上、显示不出来。
  const safeAvatar = (v: unknown): string | undefined => {
    const s = stripDangerous(v);
    if (!s || s.length > 500) return undefined;
    if (/^https?:\/\//i.test(s)) return s;
    if (/^assets\//i.test(s) && !/[<>"']/.test(s)) return s;
    return undefined;
  };
  body.bio = safeStr(body.bio) ?? '';
  body.location = safeStr(body.location) ?? '';
  body.gender = safeStr(body.gender) ?? '';
  body.website = safeUrl(body.website) ?? '';
  body.social_links = safeUrl(body.social_links) ?? '';
  body.avatar_url = safeAvatar(body.avatar_url) ?? undefined;

  const shard = await buildShardService(c.env);

  // 公开身份标识（站长 / 管理员）只能由后台授予：忽略客户端传入的 role，
  // 并保留已授予的角色，避免用户保存资料时自我提权或误清除标识。
  delete body.role;
  const existingProfiles = await shard.readByUserAndType(userId, 'profile', 1);
  const existingPayload: any = existingProfiles.length ? (safeJsonParse(existingProfiles[0].payload) || {}) : {};
  const existingRole = existingPayload.role === 'owner' || existingPayload.role === 'admin' ? existingPayload.role : null;
  if (existingRole) body.role = existingRole;

  // Atomic-ish: write new profile first, then delete old ones
  const result = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'profile',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(body),
    file_url: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });

  if (!result.ok) return c.json({ error: result.error }, 503);

  // Delete old profiles after successful write
  const existing = await shard.readByUserAndType(userId, 'profile', 10);
  for (const row of existing) {
    if (row.payload !== JSON.stringify(body)) {
      await shard.deleteById(row.id);
    }
  }

  return c.json({ success: true });
});

// 修改用户名（原先走 Supabase RPC change_username，现统一走 Worker）
app.post('/api/profiles/username', async (c) => {
  const userId = c.get('userId');
  const body = await jsonBody<{ old_username?: string; new_username?: string; token?: string }>(c);
  if (!body.new_username || typeof body.new_username !== 'string') {
    return c.json({ success: false, error: '新用户名不能为空' }, 400);
  }
  const newUsername = body.new_username.trim().slice(0, 40);
  const shard = await buildShardService(c.env);
  const existing = await shard.readByUserAndType(userId, 'profile', 1);
  if (existing.length) {
    const prev = existing[0];
    await shard.deleteById(prev.id);
    const result = await shard.write({
      ...prev,
      id: uuid(),
      payload: JSON.stringify({
        ...(safeJsonParse(prev.payload) || {}),
        username: newUsername,
        updated_at: new Date().toISOString(),
      }),
      updated_at: new Date().toISOString(),
    }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
    if (!result.ok) return c.json({ success: false, error: result.error }, 503);
  }
  return c.json({ success: true, username: newUsername });
});

// ===========================================================================
// 人气榜（Popularity）
//   GET  /api/popularity        随机刷新 / 搜索用户名 / 按性别筛选 / 点赞数排序
//   POST /api/popularity/like   点赞 / 取消点赞（同一身份对同一目标只计一次）
//   POST /api/popularity/report 举报（落库 + 触发安全告警，管理员可复核）
// ===========================================================================
app.get('/api/popularity', async (c) => {
  const q = str(c.req.query('q'), 60).trim().toLowerCase();
  const gender = str(c.req.query('gender'), 12).trim().toLowerCase();
  const sort = (str(c.req.query('sort'), 12).trim().toLowerCase() || 'likes');
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 60, 1), 200);

  const shard = await buildShardService(c.env);
  const [profiles, likes] = await Promise.all([
    shard.readByType('profile', { limit: 1000 }),
    shard.readByType('like', { limit: 1000 }),
  ]);

  // 点赞计数：同一投票者对被赞者只算一次（按 voter::target 去重）
  const likeCount = new Map<string, number>();
  const seenVoter = new Set<string>();
  for (const l of likes) {
    const target = l.subtype;
    if (!target) continue;
    const key = `${l.user_id}::${target}`;
    if (seenVoter.has(key)) continue;
    seenVoter.add(key);
    likeCount.set(target, (likeCount.get(target) || 0) + 1);
  }

  // 每个用户保留最新一条 profile
  const byUser = new Map<string, { user_id: string; username: string; gender: string; avatar_url: string | null; bio: string; role: string | null; updated_at: string }>();
  for (const r of profiles) {
    const p: any = safeJsonParse(r.payload) || {};
    const prev = byUser.get(r.user_id);
    if (!prev || new Date(r.updated_at).getTime() >= new Date(prev.updated_at).getTime()) {
      byUser.set(r.user_id, {
        user_id: r.user_id,
        username: typeof p.username === 'string' && p.username ? p.username : r.user_id,
        gender: typeof p.gender === 'string' && p.gender ? p.gender : 'secret',
        avatar_url: typeof p.avatar_url === 'string' ? p.avatar_url : null,
        bio: typeof p.bio === 'string' ? p.bio : '',
        role: p.role === 'owner' || p.role === 'admin' ? p.role : null,
        updated_at: r.updated_at,
      });
    }
  }

  let list = Array.from(byUser.values());
  if (q) list = list.filter((u) => u.username.toLowerCase().includes(q));
  if (gender === 'male' || gender === 'female' || gender === 'secret') {
    list = list.filter((u) => u.gender === gender);
  }
  const withLikes = list.map((u) => ({ ...u, likes: likeCount.get(u.user_id) || 0 }));

  if (sort === 'new') {
    withLikes.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  } else if (sort === 'random') {
    // 服务端洗牌：保证每次「随机刷新」结果不同
    for (let i = withLikes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [withLikes[i], withLikes[j]] = [withLikes[j], withLikes[i]];
    }
  } else {
    withLikes.sort((a, b) => b.likes - a.likes || new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  }

  // 标记当前身份是否已点赞过（用于前端点亮爱心）
  const myId = c.get('userId');
  const likedSet = new Set<string>();
  if (myId) {
    const mine = await shard.readByType('like', { userId: myId, limit: 1000 });
    for (const r of mine) if (r.subtype) likedSet.add(r.subtype);
  }

  return c.json({ data: withLikes.slice(0, limit).map((u) => ({ ...u, liked: likedSet.has(u.user_id) })) });
});

app.post('/api/popularity/like', async (c) => {
  const voter = c.get('userId');
  const body = await c.req.json<{ target_user_id?: string }>().catch(() => ({}) as { target_user_id?: string });
  const target = str(body.target_user_id, 128).trim();
  if (!target) return c.json({ error: 'target_user_id is required' }, 400);
  if (target === voter) return c.json({ error: '不能给自己点赞' }, 400);

  const env = c.env as Env;
  if (!(await rateLimit(getRedis(env), rlKey('like', voter), 60, 60))) {
    return c.json({ error: '操作过于频繁，请稍后再试' }, 429);
  }

  const shard = await buildShardService(env);
  const existing = await shard.readByType('like', { userId: voter, subtype: target, limit: 10 });
  const already = existing[0];
  if (already) {
    await shard.deleteById(already.id);
  } else {
    const now = new Date().toISOString();
    const r = await shard.write({
      id: uuid(),
      user_id: voter,
      type: 'like',
      subtype: target,
      score_value: null,
      payload: JSON.stringify({ target_user_id: target, created_at: now }),
      file_url: null,
      created_at: now,
      updated_at: now,
    }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
    if (!r.ok) return c.json({ error: r.error }, 503);
  }

  const all = await shard.readByType('like', { subtype: target, limit: 1000 });
  const unique = new Set(all.map((r) => r.user_id)).size;
  return c.json({ success: true, liked: !already, likes: unique });
});

app.post('/api/popularity/report', async (c) => {
  const reporter = c.get('userId');
  const body = await c.req.json<{ target_user_id?: string; reason?: string }>().catch(() => ({}) as { target_user_id?: string; reason?: string });
  const target = str(body.target_user_id, 128).trim();
  const reason = str(body.reason, 200).trim();
  if (!target) return c.json({ error: 'target_user_id is required' }, 400);

  const env = c.env as Env;
  if (!(await rateLimit(getRedis(env), rlKey('report', reporter), 10, 60))) {
    return c.json({ error: '举报过于频繁，请稍后再试' }, 429);
  }

  const shard = await buildShardService(env);
  const now = new Date().toISOString();
  const r = await shard.write({
    id: uuid(),
    user_id: reporter,
    type: 'report',
    subtype: target,
    score_value: null,
    payload: JSON.stringify({ target_user_id: target, reason: reason || '未填写', reporter, created_at: now }),
    file_url: null,
    created_at: now,
    updated_at: now,
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!r.ok) return c.json({ error: r.error }, 503);

  // 落一条安全告警，管理员可在后台「安全告警」面板复核
  try {
    await recordAlert(getRedis(env), shard, c.executionCtx.waitUntil.bind(c.executionCtx), env, {
      kind: 'report',
      severity: 'warning',
      source_ip: clientIp(c),
      target,
      message: '用户举报',
      count: 1,
      detail: reason || '未填写',
    });
  } catch (err) {
    console.warn('popularity report alert failed:', err);
  }

  return c.json({ success: true });
});

// online_users 心跳（轻量级，失败不影响用户体验）
app.post('/api/online_users', async (c) => {
  try {
    const body = await jsonBody<{ user_id?: string; last_seen?: string; on_conflict?: boolean }>(c);
    // 优先取鉴权后的真实身份，避免客户端伪造 user_id 灌水在线数
    const userId = str(c.get('userId') || body.user_id, 64).trim();
    if (!userId) return c.json({ ok: false, error: 'user_id 不能为空' }, 400);
    const lastSeen = str(body.last_seen, 40) || new Date().toISOString();
    const shard = await buildShardService(c.env);
    // 直接写入，不做 read-then-delete（减少 DB 压力）
    const result = await shard.write({
      id: uuid(),
      user_id: userId,
      type: 'online',
      subtype: null,
      score_value: null,
      payload: JSON.stringify({ last_seen: lastSeen }),
      file_url: null,
      created_at: lastSeen,
      updated_at: lastSeen,
    }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
    if (!result.ok) {
      console.warn('online_users write failed:', result.error);
      // 返回 200 而非 503，避免前端报错
      return c.json({ ok: true, db: 'fallback' });
    }
    return c.json({ ok: true, db: result.db });
  } catch (err) {
    console.error('online_users error:', err);
    return c.json({ ok: true }); // 静默失败
  }
});

// users 表 upsert（syncUser：首次登录/注册时写基础资料）
app.post('/api/users', async (c) => {
  const body = await jsonBody<{ user_id?: string; username?: string; email?: string; on_conflict?: boolean }>(c);
  // 优先取鉴权后的真实身份，避免客户端伪造 user_id 为任意用户建行
  const userId = str(c.get('userId') || body.user_id, 64).trim();
  if (!userId) return c.json({ ok: false, error: 'user_id 不能为空' }, 400);
  const shard = await buildShardService(c.env);
  const existing = await shard.readByUserAndType(userId, 'user', 1);
  if (existing.length) return c.json({ ok: true, existed: true });
  const result = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'user',
    subtype: null,
    score_value: null,
    payload: JSON.stringify({
      username: str(body.username, 60),
      email: str(body.email, 120),
    }),
    file_url: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });
  if (!result.ok) return c.json({ ok: false, error: result.error }, 503);
  return c.json({ ok: true, db: result.db });
});

/** 图片魔数嗅探：只允许真正的图片，防止客户端伪造 contentType 上传 HTML/SVG 等可执行内容 */
function sniffImageType(bytes: Uint8Array): string | null {
  const has = (off: number, arr: number[]) => arr.every((b, i) => bytes[off + i] === b);
  if (has(0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (has(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (has(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  // RIFF....WEBP
  if (has(0, [0x52, 0x49, 0x46, 0x46]) && has(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}

app.post('/api/upload', async (c) => {
  const userId = c.get('userId');
  // 限流：防脚本批量灌存储
  if (!(await rateLimit(getRedis(c.env), rlKey('upload', userId), 10, 60))) {
    return c.json({ error: 'Too many uploads, slow down' }, 429);
  }
  const formData = await c.req.formData();
  const file = formData.get('file');
  if (!file || typeof file === 'string') return c.json({ error: 'No file uploaded' }, 400);
  // 限制上传体积（5MB），防止超大文件耗尽 Worker/存储资源
  const size = (file as File).size || 0;
  if (!size || size > 5 * 1024 * 1024) return c.json({ error: 'File too large (max 5MB)' }, 413);

  // 只允许图片扩展名，且魔数与声明类型一致，杜绝伪装成图片上传的脚本/HTML 执行载体
  const buf = new Uint8Array(await (file as File).arrayBuffer());
  const sniffed = sniffImageType(buf);
  if (!sniffed) {
    return c.json({ error: 'Only image uploads are allowed (png/jpeg/gif/webp)' }, 400);
  }
  const declared = (file as File).type || '';
  const allowedImageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
  if (!allowedImageTypes.has(declared) || declared !== sniffed) {
    return c.json({ error: 'File type or content does not match an allowed image' }, 400);
  }

  const fileUrl = await uploadFile(c.env, userId, file, sniffed);

  const shard = await buildShardService(c.env);
  await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'file',
    subtype: null,
    score_value: null,
    payload: JSON.stringify({ filename: file.name, url: fileUrl }),
    file_url: fileUrl,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil: c.executionCtx.waitUntil.bind(c.executionCtx) });

  return c.json({ ok: true, url: fileUrl });
});

// ===== 管理后台 =====
// UI 页面（GET /admin），内联返回、无需静态资源；未配置 ADMIN_TOKEN 时仍能打开但登录会失败
// 加入严格 CSP：禁止外联脚本/图片/字体与站点外请求，即使被 XSS 注入也无法外带数据。
// H5 修复：脚本改用 nonce 精确放行（script-src-elem 只认本页 nonce），
// 从而彻底移除 script-src 上的 'unsafe-inline'——注入的 <script> 无法执行。
// 说明：后台内联事件处理器（onclick= 等）由 script-src-attr 'unsafe-inline' 单独放行
// （CSP3 允许把两者分开管控），避免重写 50+ 处内联处理器带来的回归风险；
// 现代浏览器对 script-src-elem/attr 均支持，旧浏览器回退到 script-src（nonce）。
function adminCsp(nonce: string): string {
  return (
    "default-src 'none'; " +
    `script-src 'nonce-${nonce}' https://static.cloudflareinsights.com; ` +
    `script-src-elem 'nonce-${nonce}' https://static.cloudflareinsights.com; ` +
    "script-src-attr 'unsafe-inline'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; " +
    "form-action 'self'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests"
  );
}
function serveAdmin(c: any) {
  const nonce = crypto.randomUUID().replace(/-/g, '');
  c.header('Content-Security-Policy', adminCsp(nonce));
  return c.html(renderAdminUI(nonce));
}
app.get('/admin', serveAdmin);
app.get('/admin/*', serveAdmin);

function flattenContent(r: MixedData) {
  const p: any = safeJsonParse(r.payload) || {};
  return {
    id: r.id,
    type: r.type,
    subtype: r.subtype,
    user_id: r.user_id,
    username: p.username || p.name || r.user_id,
    content: p.content || p.message || '',
    payload: p,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function flattenAlert(r: MixedData) {
  const p: any = safeJsonParse(r.payload) || {};
  return {
    id: r.id,
    user_id: r.user_id,
    kind: p.kind || r.subtype,
    severity: p.severity || 'info',
    source_ip: p.source_ip || null,
    target: p.target || null,
    message: p.message || '',
    count: p.count != null ? Number(p.count) : (r.score_value != null ? Number(r.score_value) : null),
    detail: p.detail || null,
    resolved: Boolean(p.resolved),
    created_at: r.created_at,
  };
}

function flattenAudit(r: MixedData) {
  const p: any = safeJsonParse(r.payload) || {};
  return { id: r.id, admin: p.admin, action: p.action, target: p.target, detail: p.detail, created_at: r.created_at };
}

/** 删除指定用户全部类型的数据（与单删接口保持一致的分片删除策略） */
async function deleteUserAllData(shard: ShardService, userId: string): Promise<void> {
  const types = ['account', 'profile', 'score', 'comment', 'feedback', 'online', 'user', 'file'];
  for (const t of types) {
    const rows = await shard.readByUserAndType(userId, t, 1000);
    for (const row of rows) {
      await shard.deleteById(row.id);
    }
  }
}

/** 封禁/解封单个账号（写新行 + 删旧行，保留 created_at）。返回 { ok } 或 { ok:false, error } */
async function applyUserBan(
  shard: ShardService,
  userId: string,
  banned: boolean,
  reason: string,
  waitUntil: ((p: Promise<unknown>) => void) | undefined
): Promise<{ ok: boolean; error?: string }> {
  const account = (await shard.readByUserAndType(userId, 'account', 10))[0];
  if (!account) return { ok: false, error: '账号不存在' };

  const payload: any = safeJsonParse(account.payload) || {};
  payload.banned = banned;
  if (banned) {
    payload.banned_reason = reason.trim() || '管理员封禁';
  } else {
    delete payload.banned_reason;
  }

  const writeResult = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'account',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(payload),
    file_url: null,
    created_at: account.created_at,
    updated_at: new Date().toISOString(),
  }, { waitUntil });
  if (!writeResult.ok) return { ok: false, error: writeResult.error };
  await shard.deleteById(account.id);
  return { ok: true };
}

/** 管理接口统一入口：校验会话令牌（短期、带 TTL），通过后经 c.set 注入管理员标识供审计复用 */
async function adminGw(c: any, next: any): Promise<Response | void> {
  const p = c.req.path;
  // 登录/注销端点不走会话校验（它们各自处理鉴权：登录需持口令，注销只消会话）
  if ((c.req.method === 'POST' && (p === '/api/admin/login' || p === '/api/admin/logout'))) {
    return next();
  }
  if (!c.env.ADMIN_TOKEN) return c.json({ error: 'admin interface disabled' }, 404 as any);

  // 从 Authorization: Bearer <session> 取会话令牌
  const authHeader = c.req.header('Authorization');
  const token = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (!token) return c.json({ error: 'missing bearer token' }, 401 as any);

  const sess = await resolveAdminSession(getRedis(c.env), token);
  if (!sess.ok) return c.json({ error: 'forbidden' }, 403 as any);

  c.set('adminToken', sess.admin);
  c.set('adminSessionIp', sess.ip);
  c.set('adminSessionToken', token);
  return next();
}
app.use('/api/admin/*', adminGw);
// 天气站管理代理：/api/admin/weather/* -> weather-api.apexon.qzz.io/admin
// ADMIN_TOKEN 只存在于 Worker Secret，不下发到浏览器。
app.route('/api/admin/weather', weatherAdmin);

app.get('/api/admin/ping', async (c) => c.json({ ok: true }));

// 当前登录态。动态验证码只在登录时校验，登录后不再有任何二次验证。
app.get('/api/admin/me', async (c) => {
  const env = c.env as Env;
  return c.json({
    ok: true,
    admin: c.get('adminToken') || 'admin',
    totp_enabled: !!env.ADMIN_TOTP_SECRET,
  });
});

// ---- 双重验证（2FA）登录：口令 + TOTP 动态码都正确才发放会话令牌 ----
app.post('/api/admin/login', async (c) => {
  const env = c.env as Env;
  if (!env.ADMIN_TOKEN) return c.json({ error: 'admin interface disabled' }, 404 as any);

  const ip = clientIp(c);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const shard = await buildShardService(env);
  const redis = getRedis(env);

  // 1) 该来源已冻结？直接拒绝
  if (await isAdminLocked(redis, ip)) {
    return c.json({ error: 'Too many failed login attempts, temporarily locked', locked: true }, 429 as any);
  }

  const body = await c.req.json().catch(() => ({} as any));
  const password = str(body?.password, 512);
  const code = str(body?.code, 16);

  // 2) 校验口令（第一因素）
  const passOk = verifyAdminPassword(env, password);

  // 3) 校验动态码（第二因素；未配置 TOTP 时自动放行，提示 requiresTotp=false）
  const totp = await verifyAdminTotp(env, code);
  const success = passOk && totp.ok;

  if (!success) {
    // 登录失败：计数 + 审计 + （达到阈值时）冻结 + 告警
    const failCount = await recordAdminLoginFailure(redis, ip);
    writeAudit(shard, waitUntil, passOk ? 'admin#TOTPFAIL' : 'admin#NOPASS', 'admin.login.failed', passOk ? 'totp-mismatch' : 'bad-password', `ip=${ip} retries=${failCount}`);
    if (passOk && !totp.ok) {
      console.warn('admin totp mismatch at ip', ip);
    }
    if (failCount >= ADMIN_FAIL_LOCK_THRESHOLD) {
      await lockAdminSource(redis, ip);
      // 触发安全告警（可选 webhook 外发）
      try {
        const { recordAlert } = await import('./services/security');
        await recordAlert(redis, shard, waitUntil, env, {
          kind: 'admin',
          severity: 'critical',
          source_ip: ip,
          target: 'admin',
          message: `后台登录失败 ${failCount} 次，已临时冻结来源 15 分钟`,
          count: failCount,
          detail: `admin login brute force from ${ip}`,
        });
      } catch (err) {
        console.error('admin lock alert failed:', err);
      }
    }
    return c.json({ error: passOk ? 'Invalid verification code' : 'Invalid password', locked: failCount >= ADMIN_FAIL_LOCK_THRESHOLD }, 401 as any);
  }

  // 4) 成功：清失败计数、发放短期会话令牌
  await clearAdminFailures(redis, ip);
  const ttlSec = adminSessionTtl(env);
  const adminLabel = `admin#${String(env.ADMIN_TOKEN).slice(-6)}`;
  const created = await createAdminSession(redis, adminLabel, ip, ttlSec);
  if (!created.ok) {
    // 会话令牌写入失败：发不可用的令牌毫无意义，视为登录失败（fail-closed，宁可 503 也不发死令牌）
    console.error('admin session create failed at ip', ip);
    return c.json({ error: 'session create failed, please retry' }, 503 as any);
  }
  writeAudit(shard, waitUntil, adminLabel, 'admin.login.success', ip, `session_ttl=${ttlSec}s`);
  // 高危事件实时推送：后台登录成功也第一时间通知管理员（可配飞书/Lark webhook）
  sendNotify(env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 后台登录成功',
    theme: 'green',
    lines: [
      { label: '时间', value: new Date().toLocaleString('zh-CN') },
      { label: '来源 IP', value: ip },
      { label: '会话有效', value: Math.round(ttlSec / 60) + ' 分钟' },
    ],
  }, waitUntil);

  return c.json({ ok: true, session: created.token, expires_in: ttlSec, totp_enabled: totp.requiresTotp });
});

// 注销：删除会话令牌
app.post('/api/admin/logout', async (c) => {
  const authHeader = c.req.header('Authorization');
  const token = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (token) await revokeAdminSession(getRedis(c.env), token);
  return c.json({ ok: true });
});

// 说明：原“首次登录？绑定双重验证”的 TOTP 绑定端点（GET /api/admin/2fa）已随登录页绑定入口一并移除，
// 管理员现在仅通过已配置的 ADMIN_TOTP_SECRET 使用验证器；动态码仅在登录时作为第二因素校验。

app.get('/api/admin/overview', async (c) => {
  const shard = await buildShardService(c.env);
  const FIVE_MIN_MS = 5 * 60 * 1000;
  const now = Date.now();
  const [totalTests, totalComments, feedbackCount, onlineRecords, totalUsers, openAl] = await Promise.all([
    shard.countByType('score'),
    shard.countByType('comment'),
    shard.countByType('feedback'),
    shard.readByType('online', { limit: 1000 }),
    shard.countByType('account'),
    countOpenAlerts(shard),
  ]);
  let online = 0;
  for (const r of onlineRecords) {
    const payload: any = safeJsonParse(r.payload);
    const lastSeen = (payload && payload.last_seen) || r.updated_at || r.created_at;
    if (lastSeen) {
      const ts = new Date(String(lastSeen)).getTime();
      if (!isNaN(ts) && now - ts <= FIVE_MIN_MS) online += 1;
    }
  }
  const dbs = await Promise.all(
    shard.getDbs().map(async (db) => {
      try {
        const used = await shard.getUsedBytes(db.name);
        return { name: db.name, used_bytes: used, max_bytes: db.maxBytes, healthy: used < db.maxBytes };
      } catch (err) {
        return { name: db.name, used_bytes: 0, max_bytes: db.maxBytes, healthy: false, error: String(err) };
      }
    })
  );
  return c.json({ success: true, data: { online, total_users: totalUsers, total_tests: totalTests, total_comments: totalComments, feedback: feedbackCount, open_alerts: openAl, dbs } });
});

app.get('/api/admin/users', async (c) => {
  const q = str(c.req.query('q'), 100);
  const limit = Number(c.req.query('limit') || 1000);
  const shard = await buildShardService(c.env);
  const rows = await listAccountsWithStats(shard, q, limit);
  return c.json({ data: rows, total: rows.length });
});

// 测试 / 压测账号（含被「用户管理」过滤掉的账号）及其登录来源 IP 历史，用于查看设备 IP。
app.get('/api/admin/test-accounts', async (c) => {
  const shard = await buildShardService(c.env);
  const rows = await listTestAccounts(shard);
  return c.json({ data: rows, total: rows.length });
});

// 全站访问 IP 台账：包含从未注册、只点过一次的匿名访客。
app.get('/api/admin/visitors', async (c) => {
  const limit = Math.min(Math.max(Number(c.req.query('limit') || 1000) || 1000, 1), 5000);
  const rows = await listVisitors(getRedis(c.env), limit);
  return c.json({ data: rows, total: rows.length });
});

// 用户管理三类合并视图：
//   guests  = 进过站、但没有账号的 IP（含只测试过一次就走的）
//   members = 有账号且产生过操作（评分/评论/反馈/在线）的用户
//   tests   = 测试 / 压测账号
// 每行都带 ips 全量列表（登录 IP + 匿名访问 IP），满足「显示所有 IP」。
app.get('/api/admin/user-groups', async (c) => {
  const shard = await buildShardService(c.env);
  const redis = getRedis(c.env);
  const [members, tests, visitors, visitsDb] = await Promise.all([
    listAccountsWithStats(shard, '', 1000),
    listTestAccounts(shard),
    listVisitors(redis, 5000),
    // Turso 兜底台账：Redis 绑定异常时这里仍有路人 IP
    listVisitsFromDb(shard, 1000),
  ]);

  // 两路台账按 IP 合并：先放库里的，再用 Redis 的补最新时间与次数
  const byIp = new Map<string, (typeof visitsDb)[number]>();
  for (const v of visitsDb) byIp.set(v.ip, v);
  for (const v of visitors) {
    const old = byIp.get(v.ip);
    if (!old) {
      byIp.set(v.ip, v);
      continue;
    }
    const newer = (v.last_seen || '') > (old.last_seen || '') ? v : old;
    const firsts = [old.first_seen, v.first_seen].filter(Boolean).sort();
    byIp.set(v.ip, {
      ...newer,
      first_seen: firsts[0] || newer.first_seen,
      hits: Math.max(old.hits || 0, v.hits || 0),
    });
  }
  const allVisitors = [...byIp.values()].sort((a, b) => (b.last_seen || '').localeCompare(a.last_seen || ''));

  const accountByIp = new Map<string, string>();
  const collect = (rows: Array<{ user_id: string; login_ips: Array<{ ip: string }>; last_login_ip: string | null }>) => {
    for (const u of rows) {
      for (const x of u.login_ips) if (x.ip) accountByIp.set(x.ip, u.user_id);
      if (u.last_login_ip) accountByIp.set(u.last_login_ip, u.user_id);
    }
  };
  collect(members);
  collect(tests);

  // 匿名访问 IP 回填到它所属的账号行，保证账号侧也能看到「这台设备来过的所有 IP」
  const extraIps = new Map<string, string[]>();
  for (const v of allVisitors) {
    const uid = accountByIp.get(v.ip);
    if (!uid) continue;
    const arr = extraIps.get(uid);
    if (arr) arr.push(v.ip);
    else extraIps.set(uid, [v.ip]);
  }

  type AccountLike = {
    user_id: string;
    username: string;
    login_ips: Array<{ ip: string; at: string }>;
    last_login_ip: string | null;
    updated_at: string;
  };
  const attach = (u: AccountLike) => {
    const seen = new Set<string>();
    const ips: Array<{ ip: string; at: string; kind: string }> = [];
    for (const x of u.login_ips) {
      if (!x.ip || seen.has(x.ip)) continue;
      seen.add(x.ip);
      ips.push({ ip: x.ip, at: x.at || '', kind: 'login' });
    }
    if (u.last_login_ip && !seen.has(u.last_login_ip)) {
      seen.add(u.last_login_ip);
      ips.push({ ip: u.last_login_ip, at: u.updated_at || '', kind: 'login' });
    }
    for (const ip of extraIps.get(u.user_id) || []) {
      if (seen.has(ip)) continue;
      seen.add(ip);
      ips.push({ ip, at: '', kind: 'visit' });
    }
    return { ...u, ips, ip_count: ips.length, group: isTestAccount(u.username) ? 'test' : 'member' };
  };

  const guests = allVisitors
    .filter((v) => !accountByIp.has(v.ip))
    .map((v) => ({ ...v, group: 'guest' as const }));

  return c.json({
    success: true,
    data: {
      guests,
      members: members.map(attach),
      tests: tests.map(attach),
    },
    counts: { guests: guests.length, members: members.length, tests: tests.length },
  });
});

app.get('/api/admin/users/:userId', async (c) => {
  const shard = await buildShardService(c.env);
  const detail = await getUserDetail(shard, c.req.param('userId'));
  return c.json({ data: detail });
});

app.delete('/api/admin/users/:userId', async (c) => {
  const shard = await buildShardService(c.env);
  const userId = c.req.param('userId');
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  await deleteUserAllData(shard, userId);
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'user.delete', userId);
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 高危操作：删除用户',
    theme: 'red',
    lines: [
      { label: '用户', value: userId },
      { label: '来源 IP', value: c.get('adminSessionIp') || '' },
      { label: '范围', value: '账号及全部成绩/评论/资料/反馈' },
    ],
  }, waitUntil);
  return c.json({ success: true });
});

async function setBan(c: any, banned: boolean) {
  const body = await c.req.json().catch(() => ({} as { reason?: unknown }));
  const shard = await buildShardService(c.env);
  const userId = c.req.param('userId');
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const reason = banned ? str((body as { reason?: unknown }).reason, 300).trim() : '';
  const res = await applyUserBan(shard, userId, banned, reason, waitUntil);
  if (!res.ok) return c.json({ success: false, error: res.error }, res.error && res.error.includes('不存在') ? 404 : 503) as any;
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', banned ? 'user.ban' : 'user.unban', userId, reason || undefined);
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: banned ? 'APEXON · 高危操作：封禁用户' : 'APEXON · 后台操作：解除封禁',
    theme: banned ? 'orange' : 'blue',
    lines: [
      { label: '用户', value: userId },
      { label: (banned ? '原因' : '来源 IP' ), value: banned ? reason : (c.get('adminSessionIp') || '') },
    ],
  }, waitUntil);
  return c.json({ success: true, banned });
}

app.post('/api/admin/users/:userId/ban', async (c) => setBan(c, true));
app.post('/api/admin/users/:userId/unban', async (c) => setBan(c, false));

// 设置用户的公开身份标识（站长 / 管理员 / 取消），写入其 profile 的 role 字段；
// 榜单、人气榜、评论区据此在名字后展示专属徽章。role 为空串/none 表示取消标识。
app.post('/api/admin/users/:userId/role', async (c) => {
  const shard = await buildShardService(c.env);
  const userId = c.req.param('userId');
  const body = await c.req.json().catch(() => ({} as { role?: unknown }));
  const raw = str((body as { role?: unknown }).role, 16).trim();
  const role = raw === 'owner' || raw === 'admin' ? raw : null;
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);

  const profiles = await shard.readByUserAndType(userId, 'profile', 10);
  const payload: any = profiles.length ? (safeJsonParse(profiles[0].payload) || {}) : {};
  if (!payload.username) {
    const account = (await shard.readByUserAndType(userId, 'account', 1))[0];
    const ap: any = account ? safeJsonParse(account.payload) : {};
    payload.username = (ap && ap.username) || userId;
  }
  if (role) payload.role = role; else delete payload.role;

  const result = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'profile',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(payload),
    file_url: null,
    created_at: profiles.length ? profiles[0].created_at : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { waitUntil });
  if (!result.ok) return c.json({ error: result.error }, 503);
  for (const row of profiles) await shard.deleteById(row.id);

  await writeAudit(shard, waitUntil, c.get('adminToken') || '', role ? ('user.role.' + role) : 'user.role.clear', userId);
  return c.json({ success: true, role });
});

app.get('/api/admin/content', async (c) => {
  const type = str(c.req.query('type'), 40).trim() || 'comment';
  const allowed = new Set(['comment', 'feedback', 'score', 'profile']);
  if (!allowed.has(type)) return c.json({ error: 'invalid type' }, 400);
  const q = str(c.req.query('q'), 200);
  const limit = Number(c.req.query('limit') || 200);
  const shard = await buildShardService(c.env);
  const rows = await listContent(shard, type, q, limit);
  return c.json({ data: rows.map(flattenContent) });
});

app.get('/api/admin/content/:id', async (c) => {
  const shard = await buildShardService(c.env);
  const row = await shard.readById(c.req.param('id'));
  if (!row) return c.json({ success: false, error: 'Not found' }, 404);
  return c.json({ data: flattenContent(row) });
});

app.delete('/api/admin/content/:id', async (c) => {
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const row = await shard.readById(c.req.param('id'));
  await shard.deleteById(c.req.param('id'));
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'content.delete', c.req.param('id'), row ? row.type : undefined);
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 高危操作：删除内容',
    theme: 'orange',
    lines: [
      { label: '记录', value: c.req.param('id') },
      { label: '类型', value: (row && row.type) || '' },
      { label: '来源 IP', value: c.get('adminSessionIp') || '' },
    ],
  }, waitUntil);
  return c.json({ success: true });
});

app.get('/api/admin/alerts', async (c) => {
  const status = str(c.req.query('status'), 20).trim() || 'open';
  const q = str(c.req.query('q'), 200);
  const limit = Number(c.req.query('limit') || 300);
  const shard = await buildShardService(c.env);
  const rows = await shard.readByType('alert', { limit: 1000 });
  const needle = q.trim().toLowerCase();
  const filtered = rows
    .map(flattenAlert)
    .filter((a) => {
      if (status === 'open' && a.resolved) return false;
      if (status === 'resolved' && !a.resolved) return false;
      if (needle) {
        const hay = `${a.message} ${a.kind} ${a.source_ip || ''} ${a.target || ''}`.toLowerCase();
        return hay.includes(needle);
      }
      return true;
    });
  return c.json({ data: filtered.slice(0, Math.min(Math.max(Number.isFinite(limit) ? limit : 300, 1), 1000)) });
});

app.patch('/api/admin/alerts/:id', async (c) => {
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const id = c.req.param('id');
  const row = await shard.readById(id);
  if (!row) return c.json({ success: false, error: 'Not found' }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { resolved?: boolean };
  const payload: any = safeJsonParse(row.payload) || {};
  payload.resolved = body.resolved !== false;
  payload.resolved_at = new Date().toISOString();
  const writeResult = await shard.write({ ...row, id: uuid(), payload: JSON.stringify(payload), updated_at: new Date().toISOString() }, { waitUntil });
  if (!writeResult.ok) return c.json({ success: false, error: writeResult.error }, 503);
  await shard.deleteById(id);
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'alert.resolve', id);
  return c.json({ success: true });
});

app.delete('/api/admin/alerts/:id', async (c) => {
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const id = c.req.param('id');
  await shard.deleteById(id);
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'alert.delete', id);
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 高危操作：删除告警',
    theme: 'orange',
    lines: [
      { label: '告警', value: id },
      { label: '来源 IP', value: c.get('adminSessionIp') || '' },
    ],
  }, waitUntil);
  return c.json({ success: true });
});

app.get('/api/admin/audit', async (c) => {
  // D2 增强：按管理员 / 操作类型 / 关键词筛选
  const admin = str(c.req.query('admin'), 60).trim();
  const action = str(c.req.query('action'), 60).trim();
  const q = str(c.req.query('q'), 200).trim();
  const limit = Number(c.req.query('limit') || 200);
  const shard = await buildShardService(c.env);
  const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 200, 1), 1000);
  const needle = q.toLowerCase();
  const rows = await shard.readByType('audit', { limit: 1000 });
  const filtered = rows
    .map(flattenAudit)
    .filter((a) => {
      if (admin && a.admin !== admin) return false;
      if (action && a.action !== action) return false;
      if (needle && !`${a.target || ''} ${a.detail || ''}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  return c.json({ data: filtered.slice(0, safeLimit) });
});

// ---- 数据看板（A1）：注册趋势 / 活跃趋势 / 成绩类型分布（JS 聚合，无线程/外部图库依赖）----
app.get('/api/admin/stats/trends', async (c) => {
  const days = Number(c.req.query('days') || 14);
  const daysClamped = Math.min(Math.max(Number.isFinite(days) ? Math.trunc(days) : 14, 1), 90);
  const shard = await buildShardService(c.env);
  const [accounts, scores] = await Promise.all([
    shard.readByType('account', { limit: 1000 }),
    shard.readByType('score', { limit: 1000 }),
  ]);

  // 本地时区的"日"分桶键（YYYY-MM-DD）
  const dayKey = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  // 生成日期轴（含今天之前 daysClamped-1 天）
  const keys: string[] = [];
  const start = new Date();
  start.setDate(start.getDate() - (daysClamped - 1));
  for (let i = 0; i < daysClamped; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const pad = (n: number) => String(n).padStart(2, '0');
    keys.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }

  const regMap = new Map<string, number>();
  const actMap = new Map<string, number>();
  for (const a of accounts) { const k = dayKey(a.created_at); if (k && keys.includes(k)) regMap.set(k, (regMap.get(k) || 0) + 1); }
  for (const s of scores) { const k = dayKey(s.created_at); if (k && keys.includes(k)) actMap.set(k, (actMap.get(k) || 0) + 1); }

  const registrations = keys.map((k) => ({ date: k, count: regMap.get(k) || 0 }));
  const activity = keys.map((k) => ({ date: k, count: actMap.get(k) || 0 }));

  // 成绩类型分布（不限定窗口，展示全量结构）
  const distMap = new Map<string, number>();
  for (const s of scores) {
    const t = s.subtype || ((safeJsonParse(s.payload) as any)?.test_type) || 'other';
    distMap.set(t, (distMap.get(t) || 0) + 1);
  }
  const distribution = Array.from(distMap.entries())
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);
  const distinctUsers = new Set(scores.map((s) => s.user_id)).size;

  return c.json({ success: true, data: { days: daysClamped, registrations, activity, distribution, active_users: distinctUsers } });
});

// ---- 导出 CSV（A2）----
app.get('/api/admin/export/users', async (c) => {
  const q = str(c.req.query('q'), 100);
  const shard = await buildShardService(c.env);
  const rows = await listAccountsWithStats(shard, q, 1000);
  const headers = ['user_id', 'username', 'email', 'email_verified', 'last_login_ip', 'score_count', 'comment_count', 'feedback_count', 'last_seen', 'banned', 'banned_reason', 'created_at', 'updated_at'];
  const body = rows.map((u) => [
    u.user_id, u.username, u.email || '', u.email_verified ? '1' : '0', u.last_login_ip || '',
    u.score_count, u.comment_count, u.feedback_count, u.last_seen || '',
    u.banned ? '1' : '0', u.banned_reason || '', u.created_at, u.updated_at,
  ]);
  return csvDownload(toCsv(headers, body), csvFilename('users'));
});

app.get('/api/admin/export/audit', async (c) => {
  const admin = str(c.req.query('admin'), 60).trim();
  const action = str(c.req.query('action'), 60).trim();
  const q = str(c.req.query('q'), 200).trim();
  const shard = await buildShardService(c.env);
  const needle = q.toLowerCase();
  const rows = await shard.readByType('audit', { limit: 1000 });
  const filtered = rows.map(flattenAudit).filter((a) => {
    if (admin && a.admin !== admin) return false;
    if (action && a.action !== action) return false;
    if (needle && !`${a.target || ''} ${a.detail || ''}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const headers = ['id', 'admin', 'action', 'target', 'detail', 'created_at'];
  const body = filtered.map((a) => [a.id, a.admin || '', a.action || '', a.target || '', a.detail || '', a.created_at]);
  return csvDownload(toCsv(headers, body), csvFilename('audit'));
});

// ---- 批量操作（D1）：批量删除 / 封禁 / 解封 ----
function adminUserIdList(body: any): string[] {
  if (!Array.isArray(body?.userIds)) return [];
  return body.userIds.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => String(x).trim().slice(0, 128)).slice(0, 500);
}

app.post('/api/admin/users/batch/delete', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const userIds = adminUserIdList(body);
  if (!userIds.length) return c.json({ error: 'userIds 不能为空' }, 400);
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  let deleted = 0;
  for (const id of userIds) {
    try { await deleteUserAllData(shard, id); deleted += 1; }
    catch (err) { console.error(`batch delete user ${id} failed:`, err); }
  }
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'user.batch_delete', `${userIds.length}`, `deleted=${deleted}`);
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 高危操作：批量删除用户',
    theme: 'red',
    lines: [
      { label: '数量', value: `${deleted}/${userIds.length}` },
      { label: '来源 IP', value: c.get('adminSessionIp') || '' },
    ],
  }, waitUntil);
  return c.json({ success: true, deleted, requested: userIds.length });
});

app.post('/api/admin/users/batch/ban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const userIds = adminUserIdList(body);
  if (!userIds.length) return c.json({ error: 'userIds 不能为空' }, 400);
  const reason = str((body as { reason?: unknown }).reason, 300).trim() || '批量封禁';
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  let done = 0, failed = 0;
  for (const id of userIds) {
    const r = await applyUserBan(shard, id, true, reason, waitUntil);
    r.ok ? (done += 1) : (failed += 1);
  }
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'user.batch_ban', `${userIds.length}`, `done=${done} failed=${failed} reason=${reason}`);
  sendNotify(c.env.ADMIN_ALERT_WEBHOOK, {
    title: 'APEXON · 高危操作：批量封禁用户',
    theme: 'orange',
    lines: [
      { label: '数量', value: `${done}/${userIds.length}（失败 ${failed}）` },
      { label: '原因', value: reason },
      { label: '来源 IP', value: c.get('adminSessionIp') || '' },
    ],
  }, waitUntil);
  return c.json({ success: true, done, failed });
});

app.post('/api/admin/users/batch/unban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const userIds = adminUserIdList(body);
  if (!userIds.length) return c.json({ error: 'userIds 不能为空' }, 400);
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  let done = 0;
  for (const id of userIds) { const r = await applyUserBan(shard, id, false, '', waitUntil); if (r.ok) done += 1; }
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'user.batch_unban', `${userIds.length}`, `done=${done}`);
  return c.json({ success: true, done });
});

// ===========================================================================
// 新增：登录加固 / 防刷分 / 成绩申诉 / 教师端班级 / 成绩发布订阅（管理端）
// ===========================================================================

/** 校类名：仅允许 1-40 位的中英文、数字、横杠、下划线 */
function normClass(v: unknown): string {
  const s = str(v, 40).trim();
  return /^[\w\u4e00-\u9fa5-]{1,40}$/.test(s) ? s : '';
}

/** 更新账号所属班级（写新行 + 删除旧行，保留 created_at） */
async function setUserClass(
  shard: ShardService,
  userId: string,
  cls: string,
  waitUntil: ((p: Promise<unknown>) => void) | undefined
): Promise<{ ok: boolean; error?: string }> {
  const account = (await shard.readByUserAndType(userId, 'account', 10))[0];
  if (!account) return { ok: false, error: '账号不存在' };
  const payload: any = safeJsonParse(account.payload) || {};
  if (cls) payload.class = cls;
  else delete payload.class;
  const writeResult = await shard.write({
    id: uuid(),
    user_id: userId,
    type: 'account',
    subtype: null,
    score_value: null,
    payload: JSON.stringify(payload),
    file_url: null,
    created_at: account.created_at,
    updated_at: new Date().toISOString(),
  }, { waitUntil });
  if (!writeResult.ok) return { ok: false, error: writeResult.error };
  await shard.deleteById(account.id);
  return { ok: true };
}

/** 覆写一条成绩的 validity（写新行 + 删除旧行，保持同一 id，幂等） */
async function setScoreValidity(
  shard: ShardService,
  scoreId: string,
  validity: 'valid' | 'invalid',
  note: string,
  waitUntil: ((p: Promise<unknown>) => void) | undefined
): Promise<{ ok: boolean; error?: string; test_type?: string }> {
  const score = await shard.readById(scoreId);
  if (!score || score.type !== 'score') return { ok: false, error: '成绩不存在' };
  const payload: any = safeJsonParse(score.payload) || {};
  payload.validity = validity;
  payload.flag_reason = validity === 'invalid' ? (note || payload.flag_reason || '管理员标记') : null;
  payload.flagged = validity === 'invalid';
  payload.leaderboard_eligible = validity === 'valid';
  const writeResult = await shard.write({
    id: scoreId,
    user_id: score.user_id,
    type: 'score',
    subtype: score.subtype,
    score_value: score.score_value,
    payload: JSON.stringify(payload),
    file_url: score.file_url,
    created_at: score.created_at,
    updated_at: new Date().toISOString(),
  }, { waitUntil });
  if (!writeResult.ok) return { ok: false, error: writeResult.error };
  await shard.deleteById(scoreId);
  return { ok: true, test_type: score.subtype || payload.test_type || '' };
}

// ---- 登录加固：验证码状态 + 累积式 IP 黑名单管理 ----
app.get('/api/admin/security', async (c) => {
  const env = c.env as Env;
  return c.json({
    data: {
      captcha_always: env.CAPTCHA_ALWAYS === 'on',
      captcha_require_after_fail: Number(env.CAPTCHA_REQUIRE_AFTER_FAIL) || 3,
      ip_blacklist_threshold: Number(env.IP_BLACKLIST_THRESHOLD) || 20,
      ip_blacklist_window_sec: Number(env.IP_BLACKLIST_WINDOW_SEC) || 3600,
      ip_blacklist_duration_sec: Number(env.IP_BLACKLIST_DURATION_SEC) || 86400,
      admin_alert_webhook: Boolean(env.ADMIN_ALERT_WEBHOOK),
    },
  });
});

app.get('/api/admin/security/ipbans', async (c) => {
  const redis = getRedis(c.env);
  // M7 修复后：key 为 IP 的 SHA-256，面板通过 hash→IP 映射还原原始 IP 展示。
  const rows = await listIpBlacklist(redis);
  const list = await Promise.all(
    rows.map(async (r) => ({
      ip: r.ip,
      failures: await ipBlacklistCount(redis, r.ip).catch(() => 0),
      ttl: r.ttl,
    }))
  );
  list.sort((a, b) => a.ip.localeCompare(b.ip));
  return c.json({ data: list });
});

app.post('/api/admin/security/ipbans/add', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = str((body as { ip?: unknown }).ip, 64).trim();
  if (!/^[\w.:\-\[\]]+$/.test(ip) || !ip) return c.json({ error: '无效的 IP' }, 400);
  const hours = Number((body as { hours?: unknown }).hours);
  const durationSec = Number.isFinite(hours) && hours > 0 ? Math.min(Math.trunc(hours * 3600), 30 * 86400) : (Number((c.env as Env).IP_BLACKLIST_DURATION_SEC) || 86400);
  await blacklistIp(getRedis(c.env), ip, durationSec);
  const shard = await buildShardService(c.env);
  await writeAudit(shard, c.executionCtx.waitUntil.bind(c.executionCtx), c.get('adminToken') || '', 'security.ipban.add', ip, `duration=${durationSec}s`);
  return c.json({ success: true, ip, duration_sec: durationSec });
});

app.post('/api/admin/security/ipbans/remove', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = str((body as { ip?: unknown }).ip, 64).trim();
  if (!ip) return c.json({ error: '无效的 IP' }, 400);
  await clearIpBlacklist(getRedis(c.env), ip);
  const shard = await buildShardService(c.env);
  await writeAudit(shard, c.executionCtx.waitUntil.bind(c.executionCtx), c.get('adminToken') || '', 'security.ipban.remove', ip);
  return c.json({ success: true });
});

// ---- 防刷分：异常成绩审核 ----
app.get('/api/admin/scores/flagged', async (c) => {
  const status = str(c.req.query('status'), 20).trim(); // all | suspicious | invalid
  const shard = await buildShardService(c.env);
  const [rows, accounts] = await Promise.all([
    shard.readByType('score', { limit: 1000 }),
    // 账号表用于补「历史成绩」的 IP（早期成绩 payload 未写入 ip）
    shard.readByType('account', { limit: 1000 }),
  ]);

  const accInfo = new Map<string, { name: string; ips: string[] }>();
  for (const a of accounts) {
    const ap: any = safeJsonParse(a.payload) || {};
    const list: any[] = Array.isArray(ap.login_ips) ? ap.login_ips : [];
    const ips: string[] = [];
    for (const e of list) if (e && typeof e.ip === 'string' && e.ip) ips.push(e.ip);
    if (typeof ap.last_login_ip === 'string' && ap.last_login_ip) ips.push(ap.last_login_ip);
    accInfo.set(a.user_id, {
      name: typeof ap.username === 'string' ? ap.username : '',
      ips: [...new Set(ips)],
    });
  }

  const data = rows
    .map((r) => {
      const p: any = safeJsonParse(r.payload) || {};
      const v = p.validity === 'invalid' ? 'invalid' : (p.flagged || p.validity === 'suspicious' ? 'suspicious' : 'valid');
      const acc = accInfo.get(r.user_id);
      // 新成绩带提交 IP；老成绩回退到账号的登录 IP，两处合并去重
      const ips = [...new Set([
        ...(typeof p.ip === 'string' && p.ip ? [p.ip] : []),
        ...(acc?.ips || []),
      ])];
      const realName = String(p.username || acc?.name || '').trim();
      return {
        id: r.id,
        user_id: r.user_id,
        // 没有昵称的匿名提交给出可读的临时用户名，避免后台只看到一串 anon_ 前缀
        username: realName || `游客-${String(r.user_id).replace(/^anon_/, '').slice(-6)}`,
        is_temp: !realName,
        ips,
        test_type: r.subtype || p.test_type || '',
        score_value: r.score_value,
        validity: v,
        flag_reason: p.flag_reason || null,
        leaderboard_eligible: p.leaderboard_eligible !== false,
        created_at: r.created_at,
      };
    })
    .filter((s) => status === 'all' || s.validity === status || (status === '' && s.validity !== 'valid'))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return c.json({ data: data.slice(0, 500) });
});

app.patch('/api/admin/scores/:id/validity', async (c) => {
  const env = c.env as Env;
  const body = await c.req.json().catch(() => ({}));
  const validity = str((body as { validity?: unknown }).validity, 16).trim();
  if (validity !== 'valid' && validity !== 'invalid') return c.json({ error: 'validity 只能为 valid 或 invalid' }, 400);
  const id = c.req.param('id');
  const note = str((body as { reason?: unknown }).reason, 300).trim();
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const r = await setScoreValidity(shard, id, validity, note, waitUntil);
  if (!r.ok) return c.json({ error: r.error }, r.error && r.error.includes('不存在') ? 404 : 503);
  // 失效/恢复上榜会改变榜单聚合结果，需清缓存
  if (r.test_type) {
    try { await getRedis(env).del(`cache:lb:${r.test_type}`); } catch { /* ignore */ }
  }
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', validity === 'invalid' ? 'score.invalidate' : 'score.restore', id, note || undefined);
  return c.json({ success: true, validity });
});

// ---- 成绩申诉审核 ----
function flattenAppeal(r: MixedData) {
  const p: any = safeJsonParse(r.payload) || {};
  return {
    id: r.id,
    user_id: r.user_id,
    score_id: p.score_id || '',
    test_type: r.subtype || p.test_type || '',
    score_value: r.score_value,
    reason: p.reason || '',
    status: p.status || 'open',
    admin_note: p.admin_note || null,
    created_at: r.created_at,
  };
}

app.get('/api/admin/appeals', async (c) => {
  const status = str(c.req.query('status'), 20).trim(); // open | all
  const shard = await buildShardService(c.env);
  const rows = await shard.readByType('appeal', { limit: 1000 });
  let data = rows.map(flattenAppeal);
  if (status === 'open') data = data.filter((a) => a.status === 'open');
  data.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return c.json({ data: data.slice(0, 500) });
});

app.patch('/api/admin/appeals/:id', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = c.req.param('id');
  const status = str((body as { status?: unknown }).status, 16).trim();
  const note = str((body as { note?: unknown }).note, 300).trim();
  if (status !== 'approved' && status !== 'rejected') return c.json({ error: 'status 只能为 approved 或 rejected' }, 400);

  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const appeal = await shard.readById(id);
  if (!appeal || appeal.type !== 'appeal') return c.json({ error: '申诉不存在' }, 404);
  const ap: any = safeJsonParse(appeal.payload) || {};
  if (ap.status !== 'open') return c.json({ error: '该申诉已处理' }, 409);

  // 更新申诉状态（写新行 + 删旧行，保持同一 id）
  const now = new Date().toISOString();
  ap.status = status;
  ap.updated_at = now;
  ap.resolved_by = c.get('adminToken') || 'admin';
  ap.admin_note = note || null;
  const w1 = await shard.write({
    id,
    user_id: appeal.user_id,
    type: 'appeal',
    subtype: appeal.subtype,
    score_value: appeal.score_value,
    payload: JSON.stringify(ap),
    file_url: appeal.file_url,
    created_at: appeal.created_at,
    updated_at: now,
  }, { waitUntil });
  if (!w1.ok) return c.json({ error: w1.error }, 503);
  await shard.deleteById(id);

  // 申诉通过 → 恢复对应成绩为有效并上榜
  const scoreId = ap.score_id;
  if (status === 'approved' && scoreId) {
    const sc = await setScoreValidity(shard, scoreId, 'valid', '', waitUntil);
    if (sc.ok && sc.test_type) {
      try { await getRedis(c.env).del(`cache:lb:${sc.test_type}`); } catch { /* ignore */ }
    }
  }

  await writeAudit(shard, waitUntil, c.get('adminToken') || '', `appeal.${status}`, id, `score=${scoreId || '-'} note=${note || '-'}`);
  return c.json({ success: true, status });
});

// ---- 教师端：班级管理 + 成绩 CSV 导入 + 发布订阅 ----
app.post('/api/admin/users/:userId/class', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const cls = normClass((body as { class?: unknown }).class);
  const userId = c.req.param('userId');
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const r = await setUserClass(shard, userId, cls, waitUntil);
  if (!r.ok) return c.json({ error: r.error }, r.error && r.error.includes('不存在') ? 404 : 503);
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', cls ? 'user.setclass' : 'user.clearclass', userId, cls || '(清空)');
  return c.json({ success: true, class: cls });
});

app.post('/api/admin/users/batch/class', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const cls = normClass((body as { class?: unknown }).class);
  if (!cls) return c.json({ error: 'class 不能为空' }, 400);
  const userIds = adminUserIdList(body);
  if (!userIds.length) return c.json({ error: 'userIds 不能为空' }, 400);
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  let done = 0, failed = 0;
  for (const id of userIds) {
    const r = await setUserClass(shard, id, cls, waitUntil);
    r.ok ? (done += 1) : (failed += 1);
  }
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'user.batch_class', `${userIds.length}`, `class=${cls} done=${done} failed=${failed}`);
  return c.json({ success: true, done, failed });
});

/** 汇总班级：依据 account 上的 class 字段聚合（排除压测账号与未设班级） */
app.get('/api/admin/classes', async (c) => {
  const shard = await buildShardService(c.env);
  const accounts = await shard.readByType('account', { limit: 1000 });
  const byClass = new Map<string, number>();
  for (const row of accounts) {
    const p: any = safeJsonParse(row.payload) || {};
    const name = typeof p.class === 'string' ? p.class.trim() : '';
    if (!name || !normClass(name)) continue;
    byClass.set(name, (byClass.get(name) || 0) + 1);
  }
  const data = Array.from(byClass.entries())
    .map(([name, member_count]) => ({ name, member_count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  return c.json({ data });
});

/** 班级名册：返回该班级的所有账号 */
app.get('/api/admin/classes/:name/members', async (c) => {
  const name = normClass(c.req.param('name'));
  if (!name) return c.json({ error: '无效的班级名' }, 400);
  const shard = await buildShardService(c.env);
  const accounts = await shard.readByType('account', { limit: 1000 });
  const members = accounts
    .filter((row) => {
      const p: any = safeJsonParse(row.payload) || {};
      return typeof p.class === 'string' && p.class.trim() === name;
    })
    .map(flattenAccount);
  return c.json({ data: members });
});

/** 班级榜单导出：每个成员在各类测试上的最佳成绩（CSV，每行=成员×类型） */
app.get('/api/admin/classes/:name/export', async (c) => {
  const name = normClass(c.req.param('name'));
  if (!name) return c.json({ error: '无效的班级名' }, 400);
  const shard = await buildShardService(c.env);
  const accounts = await shard.readByType('account', { limit: 1000 });
  const userSet = new Set<string>();
  const userName = new Map<string, string>();
  for (const row of accounts) {
    const p: any = safeJsonParse(row.payload) || {};
    if (typeof p.class === 'string' && p.class.trim() === name) {
      userSet.add(row.user_id);
      userName.set(row.user_id, typeof p.username === 'string' ? p.username : row.user_id);
    }
  }
  const scores = await shard.readByType('score', { limit: 1000 });
  const bestByKey = new Map<string, MixedData>();
  for (const s of scores) {
    if (!userSet.has(s.user_id)) continue;
    const sub = s.subtype || '';
    if (!sub) continue;
    const p: any = safeJsonParse(s.payload) || {};
    if (p.leaderboard_eligible === false || p.validity === 'invalid') continue;
    if (p.flagged || p.validity === 'suspicious') continue;
    const key = `${s.user_id}\u0001${sub}`;
    const cur = bestByKey.get(key);
    const better = !cur
      || (scoreLowerIsBetter(sub)
        ? (s.score_value ?? Infinity) < (cur.score_value ?? Infinity)
        : (s.score_value ?? -Infinity) > (cur.score_value ?? -Infinity));
    if (better) bestByKey.set(key, s);
  }
  const headers = ['class', 'username', 'user_id', 'test_type', 'best_score', 'created_at'];
  const body = Array.from(bestByKey.entries()).map(([key, s]) => {
    const [userId] = key.split('\u0001');
    return [name, userName.get(userId) || userId, userId, s.subtype || '', s.score_value ?? '', s.created_at];
  });
  body.sort((a, b) => String(a[3]).localeCompare(String(b[3])) || (Number(b[4]) || 0) - (Number(a[4]) || 0));
  return csvDownload(toCsv(headers, body), csvFilename(`class-${name}`));
});

/** 成绩批量导入（教师 CSV）：支持 preview(预览, dry_run) 与 commit(提交)。表头：username,test_type,score_value[,accuracy,wpm,cpm] */
app.post('/api/admin/scores/import', async (c) => {
  const env = c.env as Env;
  const body = await c.req.json().catch(() => ({}));
  const csv = str((body as { csv?: unknown }).csv, 2_000_000);
  const dryRun = (body as { dry_run?: unknown }).dry_run !== false;
  const rows = parseCsv(csv);
  if (!rows) return c.json({ error: '文件不是合法的 CSV（引号未闭合）' }, 400);
  if (rows.length < 2) return c.json({ error: '没有可导入的数据行' }, 400);

  const maxRows = Math.min(Math.max(Number(env.IMPORT_MAX_ROWS) || 1000, 1), 5000);
  // 表头映射（大小写不敏感、容错空格，支持常见中文别名）
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/ +/g, '_'));
  const idx = (names: string[]) => {
    const hit = names.find((n) => head.indexOf(n) !== -1);
    return hit ? head.indexOf(hit) : -1;
  };
  const iUser = idx(['username', 'user_id', 'user', '用户名', '账号']);
  const iType = idx(['test_type', 'testtype', 'type', '题目', '测试类型']);
  const iScore = idx(['score_value', 'score', 'value', '分数', '成绩']);
  const iAcc = idx(['accuracy', '正确率']);
  const iWpm = idx(['wpm']);
  const iCpm = idx(['cpm']);
  if (iUser < 0 || iType < 0 || iScore < 0) {
    return c.json({ error: '表头缺失：需要包含 username / test_type / score_value 列' }, 400);
  }

  const shard = await buildShardService(c.env);
  const accounts = await shard.readByType('account', { limit: 1000 });
  const byUser = new Map<string, { user_id: string; username: string }>();
  for (const a of accounts) {
    const p: any = safeJsonParse(a.payload) || {};
    const uname = typeof p.username === 'string' ? p.username : a.user_id;
    byUser.set(uname.toLowerCase(), { user_id: a.user_id, username: uname });
    byUser.set(a.user_id.toLowerCase(), { user_id: a.user_id, username: uname });
  }

  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);
  const redis = getRedis(env);
  const errors: Array<{ row: number; message: string }> = [];
  const toWrite: Array<{ user_id: string; test_type: string; score_value: number; accuracy: number | null; wpm: number | null; cpm: number | null; created_at: string; flagged: boolean; flag_reason: string | null }> = [];
  const involvedTypes = new Set<string>();

  for (let r = 1; r < rows.length && r - 1 < maxRows; r++) {
    const line = rows[r];
    const get = (col: number) => (col >= 0 && col < line.length ? line[col].trim() : '');
    const unameRaw = get(iUser);
    const typeRaw = get(iType);
    const scoreRaw = get(iScore);
    if (!unameRaw && !typeRaw && !scoreRaw) continue; // 空行跳过

    // 跳过表头行（与首行完全相同的行）
    if (JSON.stringify(line) === JSON.stringify(rows[0])) continue;

    const user = byUser.get(unameRaw.toLowerCase());
    if (!user) { errors.push({ row: r + 1, message: `未找到用户「${unameRaw}」` }); continue; }
    const testType = typeRaw;
    if (!testType || !/^[\w-]{1,40}$/.test(testType)) { errors.push({ row: r + 1, message: `无效的 test_type「${typeRaw}」` }); continue; }
    const sv = Number(scoreRaw);
    if (!Number.isFinite(sv) || sv < 0 || !scoreInBounds(testType, sv)) { errors.push({ row: r + 1, message: `分数越界「${scoreRaw}」` }); continue; }

    // 复用异常检测
    let flagged = false, flagReason: string | null = null;
    try {
      const an = await checkScoreAnomaly(redis, shard, user.user_id, testType, sv, scoreLowerIsBetter(testType));
      flagged = an.flagged;
      flagReason = an.flagReason || null;
    } catch (err) {
      console.error('import anomaly check failed:', err);
    }
    const acc = iAcc >= 0 ? num(get(iAcc)) : null;
    const wpm = iWpm >= 0 ? num(get(iWpm)) : null;
    const cpm = iCpm >= 0 ? num(get(iCpm)) : null;
    toWrite.push({
      user_id: user.user_id,
      test_type: testType,
      score_value: sv,
      accuracy: acc,
      wpm,
      cpm,
      created_at: new Date().toISOString(),
      flagged,
      flag_reason: flagReason,
    });
    involvedTypes.add(testType);
  }

  if (dryRun || !toWrite.length) {
    return c.json({
      dry_run: true,
      preview: true,
      total_rows: rows.length - 1,
      would_add: toWrite.length,
      error_count: errors.length,
      errors: errors.slice(0, 200),
      involved_types: Array.from(involvedTypes),
    });
  }

  // commit：落库
  let added = 0;
  for (const item of toWrite) {
    const now = new Date().toISOString();
    const r = await shard.write({
      id: uuid(),
      user_id: item.user_id,
      type: 'score',
      subtype: item.test_type,
      score_value: item.score_value,
      payload: JSON.stringify({
        username: userNameOf(shard, item.user_id, accounts) as any,
        test_type: item.test_type,
        score_value: item.score_value,
        accuracy: item.accuracy,
        wpm: item.wpm,
        cpm: item.cpm,
        leaderboard_eligible: !item.flagged,
        validity: item.flagged ? 'suspicious' : 'valid',
        flag_reason: item.flag_reason,
        flagged: item.flagged,
        source: 'admin-import',
      }),
      file_url: null,
      created_at: item.created_at,
      updated_at: now,
    }, { waitUntil });
    if (r.ok) added += 1;
  }
  // 清相关排行榜缓存
  for (const t of involvedTypes) {
    try { await redis.del(`cache:lb:${t}`); } catch { /* ignore */ }
  }
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'score.import', `${added}`, `types=${Array.from(involvedTypes).join(',')}`);

  // 发布：给订阅了相关题型的用户发邮件提醒（fire-and-forget，不阻塞导入响应）
  if (involvedTypes.size > 0) {
    const task = (async () => {
      for (const t of involvedTypes) {
        const subs = await subscribersForType(shard, t, 1000);
        if (subs.length) await sendPublishNotification(env, subs, t, `新成绩已发布«${t}»`);
      }
    })();
    task.catch((err) => console.error('notify subscribers after import failed:', err));
    try { waitUntil(task); } catch { /* ignore */ }
  }

  return c.json({ dry_run: false, committed: true, added, error_count: errors.length, errors: errors.slice(0, 200) });
});

// 导入时解析用户名的小工具：避免重复扫库
function userNameOf(shard: ShardService, userId: string, cache: MixedData[]): string {
  const row = cache.find((a) => a.user_id === userId);
  if (row) {
    const p: any = safeJsonParse(row.payload) || {};
    return typeof p.username === 'string' ? p.username : userId;
  }
  return userId;
}

/** 手动发布成绩通知：向订阅了某 type（或全部）的用户发邮件。test_type 可空=全部 */
app.post('/api/admin/notify/publish', async (c) => {
  const env = c.env as Env;
  const body = await c.req.json().catch(() => ({}));
  const testType = str((body as { test_type?: unknown }).test_type, 40).trim();
  const subject = str((body as { subject?: unknown }).subject, 120);
  const message = str((body as { message?: unknown }).message, 2000);
  const shard = await buildShardService(c.env);
  const waitUntil = c.executionCtx.waitUntil.bind(c.executionCtx);

  const subs = await subscribersForType(shard, testType, 1000);
  const result = await sendPublishNotification(env, subs, testType, subject, message);
  await writeAudit(shard, waitUntil, c.get('adminToken') || '', 'notify.publish', testType || '(all)', `recipients=${subs.length} sent=${result.sent} configured=${result.configured}`);
  return c.json({ success: true, type: testType || '(all)', recipients: subs.length, sent: result.sent, configured: result.configured });
});
// ===== 榜单快照与回放（admin）=====
// 固化某个时刻的排行榜，供事后回放与追溯，化解排名争议。
app.get('/api/admin/snapshots', async (c) => {
  const shard = await buildShardService(c.env);
  const list = await listSnapshots(shard, getRedis(c.env));
  return c.json({ data: list });
});

app.post('/api/admin/snapshots', async (c) => {
  const shard = await buildShardService(c.env);
  const meta = await createSnapshot(shard, getRedis(c.env), c.env as Env);
  if (!meta) return c.json({ error: '快照生成失败' }, 503);
  await writeAudit(shard, c.executionCtx.waitUntil.bind(c.executionCtx), c.get('adminToken') || '', 'lb.snapshot', meta.id, `types=${meta.type_count} entries=${meta.entry_count}`);
  return c.json({ success: true, snapshot: meta });
});

app.get('/api/admin/snapshots/:id', async (c) => {
  const shard = await buildShardService(c.env);
  const snap = await getSnapshot(shard, c.req.param('id'));
  if (!snap) return c.json({ error: '快照不存在' }, 404);
  return c.json({ data: snap });
});

app.notFound((c) => {
  return c.json({ success: false, error: 'Not found', path: c.req.path }, 404);
});
app.onError((err, c) => {
  console.error(`[onError] ${c.req.method} ${c.req.path}`, err instanceof Error ? err.message : String(err));
  reportError(
    (c.env as Env).OBSERVABILITY_WEBHOOK,
    { method: c.req.method, path: c.req.path, message: err instanceof Error ? err.message : String(err) },
    c.executionCtx.waitUntil.bind(c.executionCtx)
  );
  return c.json({ success: false, error: 'Internal server error' }, 500);
});

export default app;
