import { Hono } from 'hono';
import type { Env } from '../types/env';

/**
 * 天气站管理代理（挂载在 /api/admin/weather 下）
 *
 * 设计原则：
 *  1. 浏览器永远拿不到 weather-api 的 ADMIN_TOKEN —— 它只作为 Worker Secret
 *     (WEATHER_ADMIN_TOKEN) 存在，由这里在服务端注入 Bearer 头；
 *  2. 只转发白名单动作，控制台不能借这个代理调任意接口；
 *  3. 所有写操作沿用控制台自身的会话鉴权（/api/admin/* 已由 adminGw 保护）。
 */

const DEFAULT_API = 'https://weather-api.apexon.qzz.io';

type AdminResult = { status: number; data: any };

async function callWeather(env: Env, body: Record<string, unknown>): Promise<AdminResult> {
  const token = env.WEATHER_ADMIN_TOKEN;
  if (!token) {
    return { status: 503, data: { ok: false, error: 'weather_admin_token_missing' } };
  }
  const base = (env.WEATHER_API_BASE || DEFAULT_API).replace(/\/+$/, '');
  try {
    const res = await fetch(base + '/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body),
    });
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data: data || { ok: false, error: 'bad_response' } };
  } catch {
    return { status: 502, data: { ok: false, error: 'weather_unreachable' } };
  }
}

function toInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

function toStr(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

const weather = new Hono<{ Bindings: Env }>();

/** 概览：牵手 / 兑换码 / IP / 消息计数 */
weather.get('/overview', async (c) => {
  const r = await callWeather(c.env, { action: 'overview' });
  return c.json(r.data, r.status as any);
});

/** 兑换码列表 */
weather.get('/codes', async (c) => {
  const r = await callWeather(c.env, {
    action: 'list_codes',
    limit: toInt(c.req.query('limit'), 50, 1, 200),
    status: toStr(c.req.query('status'), 16),
  });
  return c.json(r.data, r.status as any);
});

/** 生成兑换码 */
weather.post('/codes', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const r = await callWeather(c.env, {
    action: 'gen_code',
    count: toInt(body.count, 1, 1, 100),
    ttlDays: toInt(body.ttlDays, 30, 1, 3650),
    plan: toStr(body.plan, 24) || 'chat_unlimited',
  });
  return c.json(r.data, r.status as any);
});

/** 作废兑换码 */
weather.post('/codes/revoke', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const hash = toStr(body.hash, 80);
  if (!hash) return c.json({ ok: false, error: 'hash_required' }, 400 as any);
  const r = await callWeather(c.env, { action: 'revoke_code', hash });
  return c.json(r.data, r.status as any);
});

/** 活跃 IP */
weather.get('/ips', async (c) => {
  const r = await callWeather(c.env, {
    action: 'list_ips',
    limit: toInt(c.req.query('limit'), 30, 1, 200),
  });
  return c.json(r.data, r.status as any);
});

/** 封禁 IP */
weather.post('/ips/ban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = toStr(body.ip, 64).trim();
  if (!ip) return c.json({ ok: false, error: 'ip_required' }, 400 as any);
  const r = await callWeather(c.env, {
    action: 'ban_ip',
    ip,
    reason: toStr(body.reason, 120) || 'manual',
    ttlHours: toInt(body.ttlHours, 0, 0, 8760),
  });
  return c.json(r.data, r.status as any);
});

/** 解封 IP */
weather.post('/ips/unban', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ip = toStr(body.ip, 64).trim();
  if (!ip) return c.json({ ok: false, error: 'ip_required' }, 400 as any);
  const r = await callWeather(c.env, { action: 'unban_ip', ip });
  return c.json(r.data, r.status as any);
});

/** 封禁列表 */
weather.get('/ips/banned', async (c) => {
  const r = await callWeather(c.env, { action: 'list_banned' });
  return c.json(r.data, r.status as any);
});

/** 牵手列表（脱敏，不含 token） */
weather.get('/bonds', async (c) => {
  const r = await callWeather(c.env, {
    action: 'list_bonds',
    limit: toInt(c.req.query('limit'), 50, 1, 200),
    status: toStr(c.req.query('status'), 16),
  });
  return c.json(r.data, r.status as any);
});

/** 牵手详情（最近 40 条消息） */
weather.get('/bonds/:id', async (c) => {
  const id = toStr(c.req.param('id'), 24);
  const r = await callWeather(c.env, { action: 'bond_detail', id });
  return c.json(r.data, r.status as any);
});

/** 强制解除牵手 */
weather.post('/bonds/drop', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24);
  if (!id) return c.json({ ok: false, error: 'id_required' }, 400 as any);
  const r = await callWeather(c.env, { action: 'drop_bond', id });
  return c.json(r.data, r.status as any);
});

/** 清空某段牵手的消息 */
weather.post('/bonds/clear', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = toStr(body.id, 24);
  if (!id) return c.json({ ok: false, error: 'id_required' }, 400 as any);
  const r = await callWeather(c.env, { action: 'clear_bond_messages', id });
  return c.json(r.data, r.status as any);
});

/** 站点信息：三端当前版本 + 天气站公告 */
weather.get('/site', async (c) => {
  let latest: any = null;
  try {
    const res = await fetch('https://apexon.qzz.io/apps/apps.json', {
      cf: { cacheTtl: 60, cacheEverything: true },
    } as any);
    const doc: any = await res.json();
    latest = (doc && doc.apps && doc.apps[0] && doc.apps[0].latest) || null;
  } catch {
    latest = null;
  }
  const notice = await callWeather(c.env, { action: 'get_notice' });
  const config = await callWeather(c.env, { action: 'get_site_config' });
  return c.json({
    ok: true,
    latest,
    notice: (notice.data && notice.data.notice) || null,
    config: (config.data && config.data.config) || null,
  });
});

/** 保存站点策略（强制更新门槛；minVersionCode=0 关闭） */
weather.post('/site-config', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const r = await callWeather(c.env, {
    action: 'set_site_config',
    minVersionCode: toInt(body.minVersionCode, 0, 0, 100000),
    minVersionName: toStr(body.minVersionName, 24),
    message: toStr(body.message, 300),
    link: toStr(body.link, 200) || 'https://apexon.qzz.io',
  });
  return c.json(r.data, r.status as any);
});

/** 保存天气站公告（空 text = 撤下） */
weather.post('/notice', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const r = await callWeather(c.env, {
    action: 'set_notice',
    text: toStr(body.text, 200),
    level: toStr(body.level, 12) || 'info',
    until: Number(body.until) > 0 ? Number(body.until) : 0,
  });
  return c.json(r.data, r.status as any);
});

export default weather;
