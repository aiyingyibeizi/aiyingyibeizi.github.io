import { Hono } from 'hono';
import type { Env } from '../types/env';

/**
 * 天气站管理代理（挂载在 /api/admin/weather 下）
 *
 * 设计原则：
 *  1. 浏览器永远拿不到 weather-api 的 ADMIN_TOKEN —— 它只作为 Worker Secret
 *     (WEATHER_ADMIN_TOKEN) 存在，由这里在服务端注入 Bearer 头；
 *  2. 只转发白名单动作与显式 REST 路由，控制台不能借这个代理调任意接口；
 *  3. 所有接口沿用控制台自身的会话鉴权（/api/admin/* 已由 adminGw 保护），
 *     并把控制台会话标识作为 actor 传给天气站用于审计留痕。
 */

const DEFAULT_API = 'https://weather-api.apexon.qzz.io';
const MAX_RESPONSE_CHARS = 16 * 1024 * 1024; // 单次响应超过 16MB 明确拒绝，避免打爆内存
const MAX_EXPORT_SESSIONS = 1000;

type AdminResult = { status: number; data: any };
type Ctx = any;

async function callWeather(env: Env, body: Record<string, unknown>): Promise<AdminResult> {
  const token = env.WEATHER_ADMIN_TOKEN;
  if (!token) {
    return { status: 503, data: { ok: false, error: 'weather_admin_token_missing' } };
  }
  const base = (env.WEATHER_API_BASE || DEFAULT_API).replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(base + '/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    const msg = err && (err as Error).message ? (err as Error).message : String(err);
    return { status: 502, data: { ok: false, error: 'weather_unreachable: ' + msg } };
  }

  let text = '';
  try {
    text = await res.text();
  } catch (err) {
    return { status: 502, data: { ok: false, error: 'weather_read_failed: ' + String((err as Error)?.message || err) } };
  }
  if (text.length > MAX_RESPONSE_CHARS) {
    return {
      status: 413,
      data: { ok: false, error: '天气站返回数据过大（超过 16MB），请缩小查询范围或减少导出条数后重试' },
    };
  }

  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errMsg = (data && (data.error || data.message)) || (text ? text.slice(0, 300) : '') || ('HTTP ' + res.status);
    return { status: res.status, data: { ok: false, error: String(errMsg) } };
  }
  if (!data || typeof data !== 'object') {
    return { status: 502, data: { ok: false, error: '天气站返回了无法解析的响应（HTTP ' + res.status + '）' } };
  }
  return { status: res.status, data };
}

function toInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

function toStr(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function actorOf(c: Ctx): string {
  try {
    const v = c.get('adminToken') || c.get('adminActor') || c.get('actor');
    if (v) return String(v).slice(0, 40);
  } catch { /* ignore */ }
  return 'console';
}

function call(c: Ctx, action: string, params: Record<string, unknown> = {}): Promise<AdminResult> {
  return callWeather(c.env as Env, { ...params, action, actor: actorOf(c) });
}

function reply(c: Ctx, r: AdminResult) {
  const status = r.status >= 200 && r.status < 300 ? r.status : Math.min(Math.max(r.status, 400), 599);
  if (status >= 400 || (r.data && r.data.ok === false)) {
    const code = status >= 400 ? status : 400;
    return c.json({ ok: false, error: String((r.data && r.data.error) || ('HTTP ' + code)) }, code as any);
  }
  return c.json(r.data, status as any);
}

function bad(c: Ctx, msg: string) {
  return c.json({ ok: false, error: msg }, 400 as any);
}

const SITE_CONFIG_KEYS = [
  'minVersionCode', 'minVersionName', 'message', 'link',
  'bondTtlDays', 'dataRetentionDays', 'maxIps', 'codeStockAlert',
] as const;

/** 先读现有配置合并再提交，避免部分更新把强制更新或其它阈值清零 */
async function saveSiteConfigMerged(c: Ctx, patch: Record<string, unknown>) {
  const cur = await call(c, 'get_site_config');
  if (cur.status < 200 || cur.status >= 300 || (cur.data && cur.data.ok === false)) {
    return reply(c, cur);
  }
  const existing = (cur.data && cur.data.config && typeof cur.data.config === 'object') ? cur.data.config : {};
  const merged: Record<string, unknown> = { ...existing };
  for (const k of SITE_CONFIG_KEYS) {
    if (patch[k] !== undefined) merged[k] = patch[k];
  }
  const numKeys = ['minVersionCode', 'bondTtlDays', 'dataRetentionDays', 'maxIps', 'codeStockAlert'];
  for (const nk of numKeys) {
    if (merged[nk] !== undefined) {
      const n = Number(merged[nk]);
      if (Number.isFinite(n)) merged[nk] = n;
    }
  }
  const r = await call(c, 'set_site_config', merged);
  return reply(c, r);
}

/* ---------------- 纯 JS ZIP 打包器（store 模式，UTF-8 文件名标志位 0x0800） ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  return {
    time: ((d.getUTCHours() & 31) << 11) | ((d.getUTCMinutes() & 63) << 5) | (Math.floor(d.getUTCSeconds() / 2) & 31),
    date: (((year - 1980) & 127) << 9) | (((d.getUTCMonth() + 1) & 15) << 5) | (d.getUTCDate() & 31),
  };
}

export function buildZip(entries: Array<{ name: string; content: string | Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const dt = dosDateTime(new Date(Date.now() + 8 * 3600 * 1000));
  const records = entries.map((e) => {
    const nameBytes = enc.encode(e.name);
    const data = typeof e.content === 'string' ? enc.encode(e.content) : e.content;
    return { nameBytes, data, crc: crc32(data), offset: 0 };
  });
  let localSize = 0;
  let centralSize = 0;
  for (const r of records) {
    r.offset = localSize;
    localSize += 30 + r.nameBytes.length + r.data.length;
    centralSize += 46 + r.nameBytes.length;
  }
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let p = 0;
  for (const r of records) {
    view.setUint32(p, 0x04034b50, true); p += 4;
    view.setUint16(p, 20, true); p += 2;
    view.setUint16(p, 0x0800, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, dt.time, true); p += 2;
    view.setUint16(p, dt.date, true); p += 2;
    view.setUint32(p, r.crc, true); p += 4;
    view.setUint32(p, r.data.length, true); p += 4;
    view.setUint32(p, r.data.length, true); p += 4;
    view.setUint16(p, r.nameBytes.length, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    out.set(r.nameBytes, p); p += r.nameBytes.length;
    out.set(r.data, p); p += r.data.length;
  }
  const cdStart = p;
  for (const r of records) {
    view.setUint32(p, 0x02014b50, true); p += 4;
    view.setUint16(p, 20, true); p += 2;
    view.setUint16(p, 20, true); p += 2;
    view.setUint16(p, 0x0800, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, dt.time, true); p += 2;
    view.setUint16(p, dt.date, true); p += 2;
    view.setUint32(p, r.crc, true); p += 4;
    view.setUint32(p, r.data.length, true); p += 4;
    view.setUint32(p, r.data.length, true); p += 4;
    view.setUint16(p, r.nameBytes.length, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint32(p, 0, true); p += 4;
    view.setUint32(p, r.offset, true); p += 4;
    out.set(r.nameBytes, p); p += r.nameBytes.length;
  }
  const cdSize = p - cdStart;
  view.setUint32(p, 0x06054b50, true); p += 4;
  view.setUint16(p, 0, true); p += 2;
  view.setUint16(p, 0, true); p += 2;
  view.setUint16(p, records.length, true); p += 2;
  view.setUint16(p, records.length, true); p += 2;
  view.setUint32(p, cdSize, true); p += 4;
  view.setUint32(p, cdStart, true); p += 4;
  view.setUint16(p, 0, true); p += 2;
  return out;
}

/* ---------------- 文件名与下载辅助 ---------------- */

function cleanNamePart(value: unknown): string {
  const s = String(value == null ? '' : value)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 16)
    .replace(/[. ]+$/g, '');
  return s || '待加入';
}

function pairBaseName(host: unknown, guest: unknown): string {
  return cleanNamePart(host) + '-' + cleanNamePart(guest);
}

function uniqueName(used: Set<string>, filename: string): string {
  const key = filename.toLowerCase();
  if (!used.has(key)) { used.add(key); return filename; }
  const dot = filename.lastIndexOf('.');
  const stem = dot >= 0 ? filename.slice(0, dot) : filename;
  const ext = dot >= 0 ? filename.slice(dot) : '';
  for (let i = 2; i < 100000; i++) {
    const candidate = stem + ' (' + i + ')' + ext;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
  const fallback = stem + '-' + Date.now() + ext;
  used.add(fallback.toLowerCase());
  return fallback;
}

function withBom(text: unknown): string {
  let t = text == null ? '' : String(text);
  if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
  return '\uFEFF' + t;
}

function contentDisposition(filename: string, asciiFallback: string): string {
  const ascii = asciiFallback.replace(/[^A-Za-z0-9._-]/g, '_') || 'download';
  const enc = encodeURIComponent(filename).replace(/['()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  return "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + enc;
}

function zipResponse(bytes: Uint8Array, filename: string, asciiFallback: string): Response {
  const copy = new Uint8Array(bytes);
  return new Response(copy.buffer as ArrayBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': contentDisposition(filename, asciiFallback),
      'Cache-Control': 'no-store',
    },
  });
}

function stampBeijing(): string {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return '' + d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + '_' + p2(d.getUTCHours()) + p2(d.getUTCMinutes());
}

/* ---------------- 路由 ---------------- */

const weather = new Hono<{ Bindings: Env }>();

/** 概览 */
weather.get('/overview', async (c) => {
  return reply(c, await call(c, 'overview'));
});

/* --- 兑换码 --- */

/** 兑换码列表（兼容旧 GET /codes，映射到 list_codes） */
weather.get('/codes', async (c) => {
  const q = c.req.query();
  return reply(c, await call(c, 'list_codes', {
    status: toStr(q.status, 16),
    channel: toStr(q.channel, 32),
    query: toStr(q.query, 80),
    limit: toInt(q.limit, 50, 1, 1000),
    offset: toInt(q.offset, 0, 0, 1000000),
  }));
});

/** 生成兑换码 */
weather.post('/codes', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  return reply(c, await call(c, 'gen_code', {
    count: toInt(body.count, 1, 1, 100),
    ttlDays: toInt(body.ttlDays, 30, 1, 3650),
    plan: toStr(body.plan, 32) || 'chat_unlimited',
    channel: toStr(body.channel, 32),
    note: toStr(body.note, 128),
  }));
});

/** 作废兑换码 */
weather.post('/codes/revoke', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const hash = toStr(body.hash, 80).trim();
  if (!hash) return bad(c, 'hash_required');
  return reply(c, await call(c, 'revoke_code', { hash }));
});

/** 修改兑换码备注 / 渠道 */
weather.post('/codes/note', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const hash = toStr(body.hash, 80).trim();
  if (!hash) return bad(c, 'hash_required');
  const payload: Record<string, unknown> = { hash };
  if (body.note !== undefined) payload.note = toStr(body.note, 128);
  if (body.channel !== undefined) payload.channel = toStr(body.channel, 32);
  return reply(c, await call(c, 'set_code_note', payload));
});

/** 渠道核销看板 */
weather.get('/codes/channels', async (c) => reply(c, await call(c, 'channel_stats')));
weather.get('/channel-stats', async (c) => reply(c, await call(c, 'channel_stats')));

/* --- 用户档案 --- */

weather.get('/users', async (c) => {
  const q = c.req.query();
  return reply(c, await call(c, 'list_users', {
    query: toStr(q.query, 80),
    platform: toStr(q.platform, 24),
    flag: toStr(q.flag, 20),
    limit: toInt(q.limit, 50, 1, 200),
    offset: toInt(q.offset, 0, 0, 1000000),
  }));
});

weather.get('/users/detail', async (c) => {
  const key = toStr(c.req.query('key'), 80).trim();
  if (!key) return bad(c, 'key_required');
  return reply(c, await call(c, 'user_detail', { key }));
});

weather.post('/users/note', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = toStr(body.key, 80).trim();
  if (!key) return bad(c, 'key_required');
  return reply(c, await call(c, 'set_user_note', { key, note: toStr(body.note, 300) }));
});

weather.post('/users/flag', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = toStr(body.key, 80).trim();
  if (!key) return bad(c, 'key_required');
  const payload: Record<string, unknown> = { key };
  if (body.muteMinutes !== undefined) payload.muteMinutes = toInt(body.muteMinutes, 0, 0, 525600);
  if (body.noBondMinutes !== undefined) payload.noBondMinutes = toInt(body.noBondMinutes, 0, 0, 525600);
  if (body.note !== undefined) payload.note = toStr(body.note, 200);
  if (body.clearRisk !== undefined) payload.clearRisk = !!body.clearRisk;
  return reply(c, await call(c, 'set_user_flag', payload));
});

weather.post('/users/message', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = toStr(body.key, 80).trim();
  const text = toStr(body.text, 500).trim();
  if (!key) return bad(c, 'key_required');
  if (!text) return bad(c, 'text_required');
  return reply(c, await call(c, 'target_user', { key, text }));
});

weather.post('/users/delete', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = toStr(body.key, 80).trim();
  if (!key) return bad(c, 'key_required');
  if (body.confirm !== 'DELETE') return bad(c, 'confirm required (DELETE)');
  return reply(c, await call(c, 'delete_user_data', { key, confirm: 'DELETE' }));
});

/* --- IP / 段 / 设备封禁 --- */

/** 活跃 IP */
weather.get('/ips', async (c) => {
  const limit = toInt(c.req.query('limit'), 100, 1, 500);
  return reply(c, await call(c, 'list_ips', { limit }));
});

/** 封禁 IP */
weather.post('/ips/ban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = toStr(body.ip, 64).trim();
  if (!ip) return bad(c, 'ip_required');
  return reply(c, await call(c, 'ban_ip', {
    ip,
    reason: toStr(body.reason, 128) || 'manual',
    ttlHours: toInt(body.ttlHours, 0, 0, 24 * 365 * 5),
  }));
});

/** 批量 / IP 段封禁 */
weather.post('/ips/ban-ranges', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ipsText = toStr(body.ipsText, 20000).trim();
  if (!ipsText) return bad(c, 'ipsText_required');
  return reply(c, await call(c, 'ban_ranges', {
    ipsText,
    reason: toStr(body.reason, 128) || 'batch_ban',
    ttlHours: toInt(body.ttlHours, 0, 0, 24 * 365 * 5),
  }));
});

/** 解封 IP（精确传 ip；段规则传 label） */
weather.post('/ips/unban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = toStr(body.ip, 64).trim();
  const label = toStr(body.label, 64).trim();
  if (!ip && !label) return bad(c, 'ip_or_label_required');
  const payload: Record<string, unknown> = {};
  if (ip) payload.ip = ip;
  if (label) payload.label = label;
  return reply(c, await call(c, 'unban_ip', payload));
});

/** 封禁列表（精确 IP + 段规则 + 封禁设备） */
weather.get('/ips/banned', async (c) => reply(c, await call(c, 'list_banned')));
weather.get('/banned', async (c) => reply(c, await call(c, 'list_banned')));

weather.post('/devices/ban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const devHash = toStr(body.devHash, 80).trim();
  if (!devHash) return bad(c, 'devHash_required');
  return reply(c, await call(c, 'ban_device', {
    devHash,
    reason: toStr(body.reason, 128) || 'device_ban',
    ttlHours: toInt(body.ttlHours, 0, 0, 24 * 365 * 5),
  }));
});

weather.post('/devices/unban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const devHash = toStr(body.devHash, 80).trim();
  if (!devHash) return bad(c, 'devHash_required');
  return reply(c, await call(c, 'unban_device', { devHash }));
});

/* --- 聊天与会话 --- */

weather.get('/bonds', async (c) => {
  const q = c.req.query();
  return reply(c, await call(c, 'list_bonds', {
    status: toStr(q.status, 16),
    query: toStr(q.query, 60),
    limit: toInt(q.limit, 50, 1, 200),
    offset: toInt(q.offset, 0, 0, 1000000),
  }));
});

weather.get('/bonds/detail', async (c) => {
  const id = toStr(c.req.query('id'), 24).trim();
  if (!id) return bad(c, 'id_required');
  const limit = toInt(c.req.query('limit'), 500, 1, 10000);
  return reply(c, await call(c, 'bond_detail', { id, limit }));
});

/** 牵手详情（兼容旧 /bonds/:id） */
weather.get('/bonds/:id', async (c) => {
  const id = toStr(c.req.param('id'), 24).trim();
  if (!id) return bad(c, 'id_required');
  const limit = toInt(c.req.query('limit'), 500, 1, 10000);
  return reply(c, await call(c, 'bond_detail', { id, limit }));
});

weather.post('/bonds/drop', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24).trim();
  if (!id) return bad(c, 'id_required');
  return reply(c, await call(c, 'drop_bond', { id }));
});

weather.post('/bonds/clear', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24).trim();
  if (!id) return bad(c, 'id_required');
  return reply(c, await call(c, 'clear_bond_messages', { id }));
});

weather.post('/bonds/delete', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24).trim();
  if (!id) return bad(c, 'id_required');
  return reply(c, await call(c, 'delete_bond_permanent', { id }));
});

weather.post('/bonds/flags', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24).trim();
  if (!id) return bad(c, 'id_required');
  const payload: Record<string, unknown> = { id };
  if (body.unlimited !== undefined) payload.unlimited = !!body.unlimited;
  if (body.extendDays !== undefined) payload.extendDays = toInt(body.extendDays, 90, 1, 3650);
  if (body.status !== undefined) payload.status = toStr(body.status, 16);
  return reply(c, await call(c, 'set_bond_flags', payload));
});

weather.post('/bonds/recall', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24).trim();
  const msgId = toStr(body.msgId, 40).trim();
  if (!id || !msgId) return bad(c, 'id_and_msgId_required');
  return reply(c, await call(c, 'recall_admin_msg', { id, msgId }));
});

weather.get('/chats/search', async (c) => {
  const q = c.req.query();
  const query = toStr(q.query, 80).trim();
  if (!query) return bad(c, 'query_required');
  const payload: Record<string, unknown> = {
    query,
    limit: toInt(q.limit, 100, 1, 500),
    includeRecalled: q.includeRecalled === '1' || q.includeRecalled === 'true',
  };
  if (q.fromTs !== undefined && q.fromTs !== '') payload.fromTs = Number(q.fromTs) || 0;
  if (q.toTs !== undefined && q.toTs !== '') payload.toTs = Number(q.toTs) || 0;
  if (q.bondId) payload.bondId = toStr(q.bondId, 24);
  return reply(c, await call(c, 'search_chats', payload));
});

/* --- 意见反馈 --- */

weather.get('/feedback', async (c) => {
  const status = toStr(c.req.query('status'), 16) || 'all';
  return reply(c, await call(c, 'list_feedback', { status, limit: 200 }));
});

weather.post('/feedback/status', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 40).trim();
  if (!id) return bad(c, 'id_required');
  const payload: Record<string, unknown> = { id };
  if (body.status !== undefined) payload.status = toStr(body.status, 16);
  if (body.adminNote !== undefined) payload.adminNote = toStr(body.adminNote, 300);
  return reply(c, await call(c, 'set_feedback_status', payload));
});

weather.post('/feedback/delete', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 40).trim();
  if (!id) return bad(c, 'id_required');
  return reply(c, await call(c, 'delete_feedback', { id }));
});

/* --- 公告与站点策略 --- */

weather.get('/notice', async (c) => reply(c, await call(c, 'get_notice')));

/** 保存天气站公告（空 text = 撤下） */
weather.post('/notice', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  return reply(c, await call(c, 'set_notice', {
    text: toStr(body.text, 200),
    level: body.level === 'warn' ? 'warn' : 'info',
    startsAt: Number(body.startsAt) > 0 ? Number(body.startsAt) : 0,
    until: Number(body.until) > 0 ? Number(body.until) : 0,
    target: toStr(body.target, 16) || 'all',
  }));
});

weather.get('/site-config', async (c) => reply(c, await call(c, 'get_site_config')));

/** 保存站点策略（内部先合并 get_site_config 再提交 set_site_config） */
weather.post('/site-config', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  return saveSiteConfigMerged(c, body);
});

/** 站点信息：三端当前版本 + 天气站公告 + 站点配置 */
weather.get('/site', async (c) => {
  let latest: any = null;
  try {
    const res = await fetch('https://apexon.qzz.io/apps/apps.json', {
      cf: { cacheTtl: 60, cacheEverything: true },
    } as any);
    if (res.ok) {
      const doc: any = await res.json();
      const apps = doc && Array.isArray(doc.apps) ? doc.apps : [];
      const pick = apps.find((a: any) => a && (a.id === 'weather' || a.key === 'weather')) || apps[0];
      latest = (pick && pick.latest) || (doc && doc.latest) || null;
    }
  } catch {
    latest = null;
  }
  const [notice, config] = await Promise.all([
    call(c, 'get_notice'),
    call(c, 'get_site_config'),
  ]);
  return c.json({
    ok: true,
    latest,
    notice: (notice.data && notice.data.notice) || null,
    config: (config.data && config.data.config) || null,
  });
});

/* --- 数据与维护 --- */

weather.get('/audit', async (c) => {
  const limit = toInt(c.req.query('limit'), 100, 1, 500);
  return reply(c, await call(c, 'list_audit', { limit }));
});

weather.post('/cleanup', async (c) => reply(c, await call(c, 'run_cleanup')));
weather.post('/migrate', async (c) => reply(c, await call(c, 'migrate_all_chats')));

weather.get('/backup', async (c) => reply(c, await call(c, 'export_backup')));
weather.post('/backup', async (c) => reply(c, await call(c, 'export_backup')));

/* --- 下载接口（TXT / ZIP，全部受 adminGw 会话鉴权保护） --- */

/** 单个会话导出 TXT（带 UTF-8 BOM） */
weather.get('/export/chat-txt', async (c) => {
  const id = toStr(c.req.query('id'), 24).trim();
  if (!id) return bad(c, 'id_required');
  const r = await call(c, 'export_chat', { id });
  if (r.status < 200 || r.status >= 300 || (r.data && r.data.ok === false)) return reply(c, r);
  const bond = (r.data && r.data.bond) || {};
  const guest = bond.guestName || bond.pendingName || '';
  const filename = pairBaseName(bond.hostName, guest) + '.txt';
  return new Response(withBom(r.data.text), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': contentDisposition(filename, 'chat.txt'),
      'Cache-Control': 'no-store',
    },
  });
});

/** 某用户参与的所有聊天导出为 ZIP（按双方称呼命名、重名自动加序号） */
weather.post('/export/user-zip', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = toStr(body.key, 80).trim();
  if (!key) return bad(c, 'key_required');
  const r = await call(c, 'export_user_chats', { key });
  if (r.status < 200 || r.status >= 300 || (r.data && r.data.ok === false)) return reply(c, r);
  const items = Array.isArray(r.data.items) ? r.data.items : [];
  const used = new Set<string>();
  const entries = items.map((it: any) => {
    let host = '', guest = '';
    const text = String(it.text || '');
    const lines = text.split('\n');
    for (let i = 0; i < Math.min(lines.length, 5); i++) {
      const line = lines[i];
      if (line.indexOf('双方：') === 0) {
        const rest = line.slice(3);
        const sep = rest.indexOf(' ↔ ');
        if (sep >= 0) { host = rest.slice(0, sep); guest = rest.slice(sep + 3); }
        break;
      }
    }
    if (!host && !guest) {
      host = r.data.short || '用户';
      guest = String(it.bondId || '').slice(0, 8) || '会话';
    }
    const filename = uniqueName(used, pairBaseName(host, guest) + '.txt');
    return { name: filename, content: withBom(text) };
  });
  const label = cleanNamePart(r.data.short || key.slice(0, 10));
  return zipResponse(buildZip(entries), 'APEXON_' + label + '_聊天记录.zip', 'user-chats.zip');
});

/** 全部会话打包导出 ZIP（每批 50 个循环拉取，安全上限 1000 个会话） */
weather.post('/export/all-chats-zip', async (c) => {
  const used = new Set<string>();
  const entries: Array<{ name: string; content: string }> = [];
  let offset = 0;
  let total = Infinity;
  let guard = 0;
  while (offset < total && entries.length < MAX_EXPORT_SESSIONS && guard < 40) {
    guard++;
    const batchSize = Math.min(50, MAX_EXPORT_SESSIONS - entries.length);
    const r = await call(c, 'export_archive_batch', { offset, limit: batchSize });
    if (r.status < 200 || r.status >= 300 || (r.data && r.data.ok === false)) return reply(c, r);
    const items = (r.data && Array.isArray(r.data.items)) ? r.data.items : [];
    total = Number(r.data && r.data.total) || 0;
    if (!items.length) break;
    for (const it of items) {
      if (entries.length >= MAX_EXPORT_SESSIONS) break;
      const filename = uniqueName(used, pairBaseName(it.hostName, it.guestName) + '.txt');
      entries.push({ name: filename, content: withBom(it.text) });
    }
    offset += items.length;
  }
  const filename = 'APEXON聊天记录_' + stampBeijing() + '.zip';
  return zipResponse(buildZip(entries), filename, 'APEXON-chats.zip');
});

export default weather;
