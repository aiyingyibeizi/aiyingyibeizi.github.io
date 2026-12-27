/**
 * 后台管理面板 —— 单文件自包含页面
 *
 * 由 Worker 在 GET /admin 时内联返回，无需额外静态资源。
 * 鉴权：
 *   1) password（ADMIN_TOKEN）
 *   2) TOTP 6 位动态码（验证器 App 生成，对应已配置的 ADMIN_TOTP_SECRET）
 *   登录成功后发放短期会话令牌，接口只认会话令牌。
 *
 * 布局：现代后台风格 —— 左侧导航 + 顶栏 + 卡片式内容区。
 */

const API_PREFIX = '/api/admin';

/** 侧边导航 / 顶栏图标（在模板渲染阶段输出为内联 SVG） */
const ICON_PATHS: Record<string, string> = {
  grid: '<path d="M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z" fill="none" stroke="currentColor" stroke-width="1.7"/>',
  cloud: '<path d="M7 18h10a4 4 0 000-8 6 6 0 00-11.6 1.6A3.2 3.2 0 007 18z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  users: '<path d="M12 12a4 4 0 100-8 4 4 0 000 8zm-7 8a7 7 0 0114 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  doc: '<path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h6M9 16h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  bell: '<path d="M12 4a5 5 0 015 5v4l2 3H5l2-3V9a5 5 0 015-5zM10 20a2 2 0 004 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  logout: '<path d="M9 4h8v16H9M4 12h11M12 8l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  cap: '<path d="M12 4l10 4-10 4L2 8l10-4zM5.5 11.2V15c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5v-3.8M15 3.5v2.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  flag: '<path d="M6 21V4M6 5c3-1.6 6 1.4 9 0v9c-3 1.4-6-1.6-9 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  key: '<path d="M14 10a6 6 0 11-9.5-4.8A6 6 0 0114 10h6v3h-3v3M9 8h.01" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  badge: '<path d="M12 3l2.4 1.7 2.9-.2.9 2.8 2.3 1.7-1.1 2.7 1.1 2.7-2.3 1.7-.9 2.8-2.9-.2L12 21l-2.4-1.7-2.9.2-.9-2.8-2.3-1.7L4.6 12 3.5 9.3l2.3-1.7.9-2.8 2.9.2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 12.2l2.1 2.1L15 10.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  device: '<path d="M9 3h6a2 2 0 012 2v14a2 2 0 01-2 2H9a2 2 0 01-2-2V5a2 2 0 012-2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M11 18h2M8 6.5h8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
};
function iconSvg(id: string): string {
  return '<svg width="18" height="18" viewBox="0 0 24 24">' + (ICON_PATHS[id] || ICON_PATHS.grid) + '</svg>';
}

export function renderAdminUI(nonce = ''): string {
  // H5 修复：为内联脚本注入 nonce，配合 CSP 的 script-src-elem 精确放行本脚本。
  const nonceAttr = nonce ? ` nonce="${nonce}"` : '';
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex, nofollow">
<title>APEXON Console · 管理后台</title>
<style>
:root{
  --bg:#070b16;--bg2:#0c1223;--bg3:#111a30;
  --panel:rgba(20,28,50,.72);--panel-solid:#141c32;--panel2:rgba(124,140,255,.08);
  --line:rgba(255,255,255,.08);--line2:rgba(255,255,255,.16);
  --text:#eef3ff;--muted:#93a0c8;
  --accent:#7c8cff;--accent2:#5eead4;--accent3:#c084fc;
  --danger:#ff6b81;--warn:#f5b84b;--info:#7c8cff;--ok:#4ade80;
  --radius:16px;--radius-sm:11px;
  --shadow:0 18px 50px rgba(0,0,0,.5);
}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'PingFang SC','Microsoft YaHei',sans-serif;color:var(--text);font-size:14px;line-height:1.55;-webkit-font-smoothing:antialiased;
  background:
    radial-gradient(1100px 620px at 82% -12%, rgba(124,140,255,.20), transparent 60%),
    radial-gradient(900px 540px at -8% 6%, rgba(94,234,212,.12), transparent 56%),
    radial-gradient(760px 500px at 50% 120%, rgba(192,132,252,.12), transparent 60%),
    var(--bg);
  background-attachment:fixed}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-thumb{background:rgba(255,255,255,.12);border-radius:20px;border:2px solid transparent;background-clip:padding-box}
::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.2);background-clip:padding-box}
::-webkit-scrollbar-track{background:transparent}
::selection{background:rgba(124,140,255,.35)}

/* ---------- 登录 ---------- */
.login-wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:22px;position:relative;overflow:hidden}
.login-wrap::before,.login-wrap::after{content:'';position:absolute;border-radius:50%;filter:blur(80px);opacity:.5;pointer-events:none}
.login-wrap::before{width:420px;height:420px;background:rgba(124,140,255,.45);top:-120px;right:-60px}
.login-wrap::after{width:360px;height:360px;background:rgba(94,234,212,.3);bottom:-140px;left:-80px}
.login-card{position:relative;width:100%;max-width:410px;background:linear-gradient(160deg,rgba(28,38,66,.9),rgba(12,18,35,.92));border:1px solid var(--line2);border-radius:22px;padding:34px;box-shadow:var(--shadow),inset 0 1px 0 rgba(255,255,255,.06);backdrop-filter:blur(14px)}
.login-card::before{content:'';position:absolute;inset:0;border-radius:22px;padding:1px;background:linear-gradient(140deg,rgba(124,140,255,.6),rgba(94,234,212,.25),transparent 60%);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:8px}
.brand-mark{width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,var(--accent),var(--accent2));display:flex;align-items:center;justify-content:center;font-weight:800;color:#08111f;font-size:19px;box-shadow:0 8px 22px rgba(124,140,255,.45)}
.brand h1{font-size:20px;margin:0;letter-spacing:.3px}
.brand h1 span{background:linear-gradient(90deg,var(--accent2),var(--accent3));-webkit-background-clip:text;background-clip:text;color:transparent}
.login-sub{color:var(--muted);font-size:13px;margin:0 0 4px}
.login-card label{display:block;margin:16px 0 7px;font-size:12px;color:var(--muted);font-weight:600;letter-spacing:.5px}
.login-card input{width:100%;background:rgba(8,13,26,.7);border:1px solid var(--line2);color:var(--text);border-radius:12px;padding:12px 13px;font-size:14px;outline:none;transition:border-color .18s,box-shadow .18s}
.login-card input:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(124,140,255,.18)}
.row{display:flex;gap:8px;align-items:center}
.hint{min-height:18px;font-size:12px;margin:12px 0 2px}
.hint.err{color:var(--danger)}
.hint.ok{color:var(--ok)}
.hint.warn{color:var(--warn)}
.btn{position:relative;border:1px solid var(--line2);background:rgba(255,255,255,.04);color:var(--text);border-radius:var(--radius-sm);padding:10px 16px;font-size:13.5px;cursor:pointer;font-family:inherit;transition:transform .12s,background .16s,border-color .16s,box-shadow .16s;white-space:nowrap}
.btn:hover{background:rgba(255,255,255,.09);transform:translateY(-1px)}
.btn:active{transform:translateY(0)}
.btn.primary{background:linear-gradient(135deg,var(--accent),var(--accent2));border:none;color:#08111f;font-weight:700;box-shadow:0 10px 26px rgba(124,140,255,.4)}
.btn.primary:hover{filter:brightness(1.08);box-shadow:0 14px 30px rgba(124,140,255,.5)}
.btn.danger{background:rgba(255,107,129,.08);border-color:rgba(255,107,129,.45);color:var(--danger)}
.btn.danger:hover{background:rgba(255,107,129,.16)}
.btn.ghost{background:transparent}
.btn:disabled{opacity:.5;cursor:not-allowed;transform:none}
.btn.block{width:100%;margin-top:20px;padding:13px}

/* ---------- 布局 ---------- */
#appView{display:flex;min-height:100vh}
.sidebar{width:248px;flex:0 0 248px;background:linear-gradient(180deg,rgba(12,18,35,.86),rgba(7,11,22,.9));border-right:1px solid var(--line);display:flex;flex-direction:column;position:sticky;top:0;height:100vh;backdrop-filter:blur(12px)}
.side-brand{display:flex;align-items:center;gap:12px;padding:22px 20px;border-bottom:1px solid var(--line)}
.side-brand h2{font-size:16px;margin:0}
.side-brand h2 span{background:linear-gradient(90deg,var(--accent2),var(--accent3));-webkit-background-clip:text;background-clip:text;color:transparent}
.nav{flex:1;padding:16px 12px;display:flex;flex-direction:column;gap:5px;overflow-y:auto}
.nav-item{position:relative;display:flex;align-items:center;gap:12px;padding:11px 13px;border-radius:12px;cursor:pointer;color:var(--muted);border:1px solid transparent;background:transparent;font-size:14px;font-family:inherit;text-align:left;width:100%;transition:color .15s,background .15s,border-color .15s}
.nav-item svg{flex:0 0 auto;transition:filter .15s}
.nav-item:hover{color:var(--text);background:rgba(255,255,255,.045)}
.nav-item.active{color:var(--text);background:linear-gradient(90deg,rgba(124,140,255,.22),rgba(124,140,255,.03));border-color:rgba(124,140,255,.28);font-weight:600;box-shadow:0 8px 22px rgba(124,140,255,.16)}
.nav-item.active::before{content:'';position:absolute;left:-12px;top:50%;transform:translateY(-50%);width:3px;height:20px;border-radius:3px;background:linear-gradient(180deg,var(--accent2),var(--accent))}
.nav-item.active svg{filter:drop-shadow(0 0 6px rgba(124,140,255,.7))}
.side-foot{padding:14px;border-top:1px solid var(--line)}
.side-foot .who{color:var(--muted);font-size:12px;margin-bottom:10px;word-break:break-all}
.main{flex:1;min-width:0;display:flex;flex-direction:column}
.topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:16px;padding:15px 26px;background:rgba(7,11,22,.72);backdrop-filter:blur(14px);border-bottom:1px solid var(--line)}
.topbar h2{margin:0;font-size:18px;font-weight:800;letter-spacing:.2px}
.topbar .spacer{flex:1}
.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:6px 12px;border-radius:20px;border:1px solid var(--line2);color:var(--muted);background:rgba(255,255,255,.03)}
.chip.on{color:var(--ok);border-color:rgba(74,222,128,.4);background:rgba(74,222,128,.1)}

/* ---------- 身份标识（用户公开身份显示） ---------- */
.role-badge{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;padding:4px 11px;border-radius:20px;vertical-align:middle;line-height:1;white-space:nowrap}
.role-badge svg{width:14px;height:14px;display:block;flex:0 0 auto}
.role-badge.role-owner{color:#3a2a05;background:linear-gradient(135deg,#ffe9a8,#f5b84b 45%,#c98a1f);border:1px solid rgba(245,184,75,.75);box-shadow:0 0 12px rgba(245,184,75,.45),inset 0 1px 0 rgba(255,255,255,.6)}
.role-badge.role-admin{color:#08131f;background:linear-gradient(135deg,#cfe3ff,#7c8cff 55%,#3f5fd6);border:1px solid rgba(124,140,255,.75);box-shadow:0 0 12px rgba(124,140,255,.4),inset 0 1px 0 rgba(255,255,255,.55)}
@keyframes role-shine{0%{background-position:0% 50%}100%{background-position:200% 50%}}
.role-badge.role-owner,.role-badge.role-admin{background-size:200% 200%;animation:role-shine 3.5s linear infinite}
@media(prefers-reduced-motion:reduce){.role-badge.role-owner,.role-badge.role-admin{animation:none}}
.content{padding:26px;max-width:1380px;width:100%;margin:0 auto}
.content>div{animation:viewIn .28s ease}
@keyframes viewIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}

/* ---------- 卡片 / 表格 ---------- */
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:16px;margin-bottom:22px}
.card{position:relative;background:linear-gradient(160deg,rgba(28,38,66,.6),rgba(14,20,38,.72));border:1px solid var(--line);border-radius:var(--radius);padding:19px;box-shadow:0 10px 28px rgba(0,0,0,.28);transition:transform .16s,border-color .16s,box-shadow .16s}
.card:hover{transform:translateY(-3px);border-color:var(--line2);box-shadow:0 18px 40px rgba(0,0,0,.4)}
.card .num{font-size:30px;font-weight:800;letter-spacing:.3px;background:linear-gradient(120deg,#fff,#b9c6ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.card .label{color:var(--muted);font-size:12px;margin-top:3px}
.card h3{margin:0 0 12px;font-size:15px}
.section-title{font-size:15px;font-weight:700;margin:26px 0 12px;color:var(--text);display:flex;align-items:center;gap:9px}
.section-title::before{content:'';width:4px;height:15px;border-radius:3px;background:linear-gradient(180deg,var(--accent2),var(--accent))}
.table-wrap{background:linear-gradient(180deg,rgba(20,28,50,.6),rgba(12,18,35,.6));border:1px solid var(--line);border-radius:var(--radius);overflow:auto;box-shadow:0 10px 28px rgba(0,0,0,.24)}
table{width:100%;border-collapse:collapse;min-width:720px}
th,td{padding:12px 15px;text-align:left;border-bottom:1px solid var(--line);vertical-align:middle;font-size:13px}
th{color:var(--muted);font-weight:600;background:rgba(124,140,255,.06);font-size:12px;letter-spacing:.4px;position:sticky;top:0;backdrop-filter:blur(6px);text-transform:uppercase}
tr:last-child td{border-bottom:none}
table tr:hover td{background:rgba(124,140,255,.06)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}
.ip-chip{display:inline-flex;align-items:center;gap:5px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;padding:3px 9px;border-radius:8px;background:rgba(94,234,212,.1);border:1px solid rgba(94,234,212,.28);color:#9ff0e0}
.ip-chip em{font-style:normal;color:var(--muted);font-size:11px}
.test-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:16px}
.test-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap}
.test-name{font-size:15px;font-weight:700;letter-spacing:.2px;margin-right:9px}
.test-meta{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12px;color:var(--muted);margin-bottom:13px}
.test-meta b{color:var(--text)}
.ip-list{display:flex;flex-wrap:wrap;gap:7px;min-height:26px;align-items:center}
.seg{display:inline-flex;gap:4px;padding:4px;margin-bottom:13px;background:rgba(16,24,44,.72);border:1px solid var(--line);border-radius:12px}
.seg-btn{appearance:none;border:0;background:transparent;color:var(--muted);font:inherit;font-size:13px;font-weight:600;padding:8px 16px;border-radius:9px;cursor:pointer;transition:color .16s,background .16s}
.seg-btn:hover{color:var(--text)}
.seg-btn.active{background:rgba(124,140,255,.18);color:#cdd4ff;box-shadow:inset 0 0 0 1px rgba(124,140,255,.35)}
.ua{font-size:11px;color:var(--muted);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.toolbar{display:flex;gap:9px;margin-bottom:13px;flex-wrap:wrap;align-items:center}
.user-search{flex:1;min-width:220px;max-width:460px}
input,select,textarea{background:rgba(8,13,26,.7);border:1px solid var(--line2);color:var(--text);border-radius:var(--radius-sm);padding:9px 12px;font-size:13px;outline:none;transition:border-color .16s,box-shadow .16s}
input:focus,select:focus,textarea:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(124,140,255,.16)}
.badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700;letter-spacing:.3px}
.badge.critical{background:rgba(255,107,129,.15);color:var(--danger)}
.badge.warning{background:rgba(245,184,75,.15);color:var(--warn)}
.badge.info{background:rgba(124,140,255,.15);color:var(--info)}
.badge.ok{background:rgba(74,222,128,.14);color:var(--ok)}
.badge.off{background:rgba(255,255,255,.08);color:var(--muted)}
.empty{color:var(--muted);padding:42px;text-align:center;font-size:13px}
.bar{background:rgba(255,255,255,.08);border-radius:8px;height:8px;overflow:hidden}
.bar>i{display:block;height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:8px;transition:width .4s ease}
.bar.warn>i{background:linear-gradient(90deg,var(--warn),#ffd894)}
.bar.danger>i{background:linear-gradient(90deg,var(--danger),#ff9db0)}
.dbinfo{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin:5px 0}
pre{background:rgba(8,13,26,.75);border:1px solid var(--line);border-radius:12px;padding:13px;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:12px}
.actions{display:flex;gap:6px;flex-wrap:wrap}

/* ---------- 弹窗 ---------- */
.modal{position:fixed;inset:0;background:rgba(4,6,12,.72);backdrop-filter:blur(5px);display:none;align-items:center;justify-content:center;z-index:60;padding:18px}
.modal.show{display:flex}
.modal-box{background:linear-gradient(160deg,rgba(24,33,58,.98),rgba(12,18,35,.98));border:1px solid var(--line2);border-radius:18px;max-width:880px;width:100%;max-height:88vh;overflow:auto;padding:24px;box-shadow:var(--shadow);animation:riseIn .22s ease}
.modal-box h3{margin:0 0 14px;font-size:17px}
.modal-close{float:right;background:rgba(255,255,255,.06);border:none;color:var(--muted);width:30px;height:30px;border-radius:9px;font-size:18px;cursor:pointer;line-height:1;transition:background .15s,color .15s}
.modal-close:hover{background:rgba(255,107,129,.16);color:var(--danger)}
.field-row{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:10px 0}

/* ---------- 提示 ---------- */
.toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:linear-gradient(160deg,rgba(24,33,58,.98),rgba(12,18,35,.98));border:1px solid var(--line2);border-radius:12px;padding:12px 20px;z-index:80;display:none;box-shadow:var(--shadow);font-size:13px;max-width:90vw}
.toast.show{display:block;animation:pop .2s ease}
.toast.err{border-color:rgba(255,107,129,.6)}
@keyframes pop{from{opacity:0;transform:translate(-50%,10px)}to{opacity:1;transform:translate(-50%,0)}}
@keyframes riseIn{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
.muted{color:var(--muted)}
.mt{margin-top:14px}
.content textarea{width:100%;font-family:ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace;resize:vertical}
.content code{background:rgba(124,140,255,.12);border:1px solid var(--line2);border-radius:6px;padding:1px 6px;font-size:12px;color:#c7d2ff}
/* ---------- 天气站 ---------- */
.wtabs{display:flex;gap:6px;flex-wrap:wrap;padding:5px;background:rgba(16,24,44,.72);border:1px solid var(--line);border-radius:14px;margin-bottom:16px}
.wtab{appearance:none;border:0;background:transparent;color:var(--muted);font:inherit;font-size:13px;font-weight:600;padding:9px 15px;border-radius:10px;cursor:pointer;white-space:nowrap;transition:color .16s,background .16s}
.wtab:hover{color:var(--text)}
.wtab.active{background:linear-gradient(135deg,rgba(124,140,255,.28),rgba(94,234,212,.16));color:#fff;box-shadow:inset 0 0 0 1px rgba(124,140,255,.4)}
.wcard{position:relative;background:linear-gradient(160deg,rgba(28,38,66,.6),rgba(14,20,38,.72));border:1px solid var(--line);border-radius:var(--radius);padding:18px;box-shadow:0 10px 28px rgba(0,0,0,.28);margin-bottom:18px;min-width:0}
.wcard h3{margin:0 0 12px;font-size:15px}
.wrow{display:flex;gap:9px;flex-wrap:wrap;align-items:center}
.wform{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;align-items:end}
.wfield{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--muted);min-width:0}
.wfield input,.wfield select,.wfield textarea{color:var(--text);font-size:13px;width:100%}
.wcheck{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;white-space:nowrap}
.wcheck input{width:15px;height:15px;padding:0;margin:0;accent-color:var(--accent)}
.wkv{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px 12px;margin:10px 0}
.wkv>div{background:rgba(255,255,255,.035);border:1px solid var(--line);border-radius:10px;padding:8px 11px;min-width:0}
.wkv b{display:block;font-size:11px;color:var(--muted);font-weight:600;margin-bottom:3px}
.wkv span{font-size:13px;word-break:break-word}
.wsec{margin-top:16px}
.wsec h4{font-size:13px;margin:0 0 8px;color:var(--text)}
.wscroll{max-height:360px;overflow:auto;border:1px solid var(--line);border-radius:12px;background:rgba(8,13,26,.45)}
.wmsg{padding:8px 11px;border-bottom:1px solid var(--line);font-size:13px;word-break:break-word}
.wmsg:last-child{border-bottom:none}
.wmsg.recalled{opacity:.62}
.wmsg .meta{font-size:11px;color:var(--muted);display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:3px}
.wtag{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:2px 8px;border-radius:20px;border:1px solid var(--line2);color:var(--muted);background:rgba(255,255,255,.04);white-space:nowrap;line-height:1.5}
.wtag.ok{color:var(--ok);border-color:rgba(74,222,128,.4);background:rgba(74,222,128,.1)}
.wtag.warn{color:var(--warn);border-color:rgba(245,184,75,.4);background:rgba(245,184,75,.1)}
.wtag.danger{color:var(--danger);border-color:rgba(255,107,129,.4);background:rgba(255,107,129,.1)}
.wtag.info{color:#b9c6ff;border-color:rgba(124,140,255,.4);background:rgba(124,140,255,.12)}
.wtag.off{opacity:.78}
.wclick{cursor:pointer}
.wclick:hover td{background:rgba(124,140,255,.09)}
.wsub{font-size:11px;color:var(--muted);margin-top:2px;word-break:break-word}
.wpager{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:12px;color:var(--muted)}
table.wtable{min-width:860px}
table.wtable.wide{min-width:1080px}
table.wtable.narrow{min-width:520px}
.wtrend td{padding:8px 12px}
.wtrend .bar{min-width:80px}
.wbanner{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.wmodal .modal-box{max-width:960px}
@media(max-width:760px){.wtabs{flex-wrap:nowrap;overflow-x:auto}.wform{grid-template-columns:1fr 1fr}.wkv{grid-template-columns:1fr 1fr}.wcard{padding:14px}}
@media(max-width:760px){.sidebar{width:66px;flex-basis:66px}.side-brand h2,.nav-item span,.side-foot .who{display:none}.nav-item{justify-content:center}.field-row{grid-template-columns:1fr}.grid{grid-template-columns:repeat(2,1fr)}.content{padding:18px}.topbar{padding:13px 16px}}
</style>
</head>
<body>

<!-- ============ 登录 ============ -->
<div id="loginView" class="login-wrap" style="display:none">
  <div class="login-card">
    <div class="brand">
      <div class="brand-mark">A</div>
      <h1>APEXON <span>Console</span></h1>
    </div>
    <p class="login-sub">双重验证登录</p>
    <form id="loginForm" onsubmit="event.preventDefault(); doLogin();">
    <label>管理员口令</label>
    <input type="password" id="tokenInput" autocomplete="off" placeholder="输入口令">
    <label>动态验证码</label>
    <input type="text" id="totpInput" autocomplete="one-time-code" inputmode="numeric" maxlength="6" placeholder="验证器 6 位数字" oninput="normalizeCode(this)">
    <div class="hint" id="loginHint"></div>
    <button class="btn primary block" type="submit">登 录</button>
    </form>
  </div>
</div>

<!-- ============ 主界面 ============ -->
<div id="appView" style="display:none">
  <aside class="sidebar">
    <div class="side-brand">
      <div class="brand-mark">A</div>
      <h2>APEXON <span>Console</span></h2>
    </div>
    <nav class="nav">
      <button class="nav-item active" data-nav="overview" onclick="show('overview')">${iconSvg('grid')}<span>仪表盘</span></button>
      <button class="nav-item" data-nav="users" onclick="show('users')">${iconSvg('users')}<span>用户管理</span></button>
      <button class="nav-item" data-nav="content" onclick="show('content')">${iconSvg('doc')}<span>内容审核</span></button>
      <button class="nav-item" data-nav="weather" onclick="show('weather')">${iconSvg('cloud')}<span>天气站</span></button>
      <button class="nav-item" data-nav="teaching" onclick="show('teaching')">${iconSvg('cap')}<span>教学管理</span></button>
      <button class="nav-item" data-nav="antichat" onclick="show('antichat')">${iconSvg('flag')}<span>防刷分</span></button>
      <button class="nav-item" data-nav="alerts" onclick="show('alerts')">${iconSvg('bell')}<span>安全告警</span></button>
      <button class="nav-item" data-nav="security" onclick="show('security')">${iconSvg('key')}<span>登录加固</span></button>
      <button class="nav-item" data-nav="audit" onclick="show('audit')">${iconSvg('list')}<span>审计日志</span></button>
    </nav>
    <div class="side-foot">
      <div class="who" id="whoami"></div>
      <button class="btn ghost block" onclick="logout()">${iconSvg('logout')} 退出登录</button>
    </div>
  </aside>
  <div class="main">
    <div class="topbar">
      <h2 id="pageTitle">仪表盘</h2>
      <div class="spacer"></div>
      <span class="chip on" id="totpChip">${iconSvg('shield')} 双重验证</span>
    </div>
    <div class="content">
      <div id="view-overview"></div>
      <div id="view-users" style="display:none"></div>
      <div id="view-content" style="display:none"></div>
      <div id="view-weather" style="display:none"></div>
      <div id="view-teaching" style="display:none"></div>
      <div id="view-antichat" style="display:none"></div>
      <div id="view-alerts" style="display:none"></div>
      <div id="view-security" style="display:none"></div>
      <div id="view-audit" style="display:none"></div>
    </div>
  </div>
</div>

<!-- 用户详情弹窗 -->
<div class="modal" id="userModal">
  <div class="modal-box" id="userModalBody"></div>
</div>

<!-- 天气站详情弹窗 -->
<div class="modal wmodal" id="wModal" onclick="if(event.target===this) wModalClose()">
  <div class="modal-box" id="wModalBody"></div>
</div>

<div class="toast" id="toast"></div>

<script data-cfasync="false"${nonceAttr}>
// data-cfasync="false"：阻止 Cloudflare Rocket Loader / Auto-Minify 改写本内联脚本，
// 否则线上会出现 "Uncaught SyntaxError: Invalid regular expression: missing /"，
// 导致整页 JS 解析崩溃、后台黑屏无法使用。
var API_PREFIX = '${API_PREFIX}';
var TOKEN_KEY = 'apexon_admin_token';
var state = { user: null, totpEnabled: true, admin: '' };
var TITLES = { overview:'仪表盘', users:'用户管理', content:'内容审核', weather:'天气站', teaching:'教学管理', antichat:'防刷分', alerts:'安全告警', security:'登录加固', audit:'审计日志' };

function $(id){ return document.getElementById(id); }
// 会话失效（令牌缺失/过期/被拒绝）时回到登录页，避免后台卡在“全加载失败（forbidden）”
function sessionExpired(){
  sessionStorage.removeItem(TOKEN_KEY);
  var app = $('appView'), log = $('loginView'), hint = $('loginHint');
  if (app) app.style.display = 'none';
  if (log) log.style.display = 'flex';
  if (hint){ hint.className = 'hint warn'; hint.textContent = '登录已过期或验证未通过，请重新登录'; }
  var tq = $('tokenInput'), cq = $('totpInput');
  if (tq) tq.value = ''; if (cq) cq.value = '';
}
function api(path, opts){
  opts = opts || {};
  var headers = opts.headers || {};
  headers['Content-Type'] = 'application/json';
  headers['Authorization'] = 'Bearer ' + sessionStorage.getItem(TOKEN_KEY);
  var init = { method: opts.method || 'GET', headers: headers };
  if (opts.body) init.body = JSON.stringify(opts.body);
  return fetch(API_PREFIX + path, init).then(function(res){
    return res.json().catch(function(){ return { success:false, error:'响应解析失败' }; }).then(function(data){
      if (res.status >= 400) {
        var e = new Error((data && data.error) || ('HTTP ' + res.status));
        e.status = res.status;
        // 401（无/无效令牌）或 403-forbidden（会话校验不过）＝会话已失效 → 自动回登录页。
        if (res.status === 401 || (res.status === 403 && data && data.error === 'forbidden')) {
          sessionExpired();
        }
        throw e;
      }
      return data;
    });
  });
}
function toast(msg, isErr){
  var t = $('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(t._t);
  t._t = setTimeout(function(){ t.className = 'toast'; }, 2600);
}
function esc(s){
  if (s === null || s === undefined) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmtDate(s){
  if (!s) return '-';
  var d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString();
}
function trunc(s, n){ s = String(s||''); return s.length > n ? (s.slice(0,n) + '…') : s; }
function badge(sev){
  var m = { critical:'危险', warning:'警告', info:'信息', ok:'正常' };
  return '<span class="badge ' + (m[sev] ? esc(sev) : 'off') + '">' + (m[sev] || esc(sev)) + '</span>';
}

/* ---------- 登录 / 登出 ---------- */
// 全角数字/空格容错：中文输入法下常打出全角数字，后端只认半角 6 位数字会误判。
function normalizeCode(el){
  var v = String(el.value || '')
    .replace(/[\\uFF10-\\uFF19]/g, function(ch){ return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
    .replace(/[^\\d]/g, '')
    .slice(0, 6);
  if (v !== el.value) el.value = v;
}
// 后端错误码 → 友好中文提示
function loginErrorText(data, status){
  if (data && data.locked) return '失败次数过多，来源已临时冻结（15 分钟）';
  var raw = (data && data.error) || '';
  if (raw === 'Invalid password') return '管理员口令不正确';
  if (raw === 'Invalid verification code') return '动态验证码不正确或已过期，请重新输入验证器当前 6 位数字';
  if (status === 429) return '尝试过于频繁，请稍后再试';
  return raw || ('登录失败（HTTP ' + status + '）');
}
function doLogin(){
  var t = $('tokenInput').value.trim();
  normalizeCode($('totpInput'));
  var code = $('totpInput').value.trim();
  var hint = $('loginHint');
  if (!t) { hint.className='hint err'; hint.textContent = '请输入管理员口令'; return; }
  if (!/^\\d{6}$/.test(code)) { hint.className='hint err'; hint.textContent = '请输入 6 位动态验证码'; return; }
  hint.className='hint'; hint.textContent = '校验中…';
  fetch(API_PREFIX + '/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: t, code: code })
  }).then(function(res){
    return res.json().catch(function(){ return {}; }).then(function(data){
      if (res.status >= 400) {
        var msg = loginErrorText(data, res.status);
        hint.className='hint err';
        hint.textContent = msg;
        var e = new Error(msg); e.status = res.status; throw e;
      }
      return data;
    });
  }).then(function(data){
    if (!data || !data.session) throw new Error('登录响应异常，请重试');
    sessionStorage.setItem(TOKEN_KEY, data.session);
    state.totpEnabled = data.totp_enabled !== false;
    boot();
  }).catch(function(){ /* hint already set */ });
}
function logout(){
  var s = sessionStorage.getItem(TOKEN_KEY);
  if (s) {
    fetch(API_PREFIX + '/logout', { method: 'POST', headers: { 'Authorization': 'Bearer ' + s } }).catch(function(){});
  }
  sessionStorage.removeItem(TOKEN_KEY);
  $('appView').style.display = 'none';
  $('loginView').style.display = 'flex';
  $('tokenInput').value = '';
  $('totpInput').value = '';
}
function boot(){
  $('loginView').style.display = 'none';
  $('appView').style.display = 'flex';
  var tip = state.totpEnabled ? '双重验证已开启' : '未开启 2FA';
  $('whoami').innerHTML = '会话已登录<br>' + tip;
  $('totpChip').style.display = state.totpEnabled ? '' : 'none';
  // 拉取当前会话标识与 2FA 状态。动态验证码仅在登录时校验，登录后不再有任何二次验证。
  api('/me').then(function(d){
    state.totpEnabled = !d || d.totp_enabled !== false;
    state.admin = (d && d.admin) || 'admin';
    $('totpChip').style.display = state.totpEnabled ? '' : 'none';
    $('whoami').innerHTML = esc(state.admin) + '<br>' + (state.totpEnabled ? '双重验证已开启' : '未开启 2FA');
  }).catch(function(){ /* 保留登录时的兜底展示 */ });
  show('overview');
}
// 公开身份标识图形：站长=金色皇冠，管理员=蓝色盾牌（用于用户公开身份徽章）
var ROLE_SVG = {
  owner: '<path d="M3 18h18M3 18l-1.4-9.2 5.2 3.1L12 5l5.2 6.9 5.2-3.1L21 18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/><circle cx="12" cy="15" r="1.6" fill="currentColor"/>',
  admin: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 12.2l2.1 2.1L15 10.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
};
function roleEmblemSvg(role){
  return '<svg viewBox="0 0 24 24">' + (role === 'owner' ? ROLE_SVG.owner : ROLE_SVG.admin) + '</svg>';
}
// 名字后面的帅气标识：站长金牌 / 管理员蓝盾
function roleBadgeHtml(role){
  var isOwner = role === 'owner';
  return '<span class="role-badge ' + (isOwner ? 'role-owner' : 'role-admin') + '">' + roleEmblemSvg(role) + (isOwner ? '站长' : '管理员') + '</span>';
}
function show(view){
  var items = document.querySelectorAll('.nav-item');
  for (var i=0;i<items.length;i++){
    items[i].classList.toggle('active', items[i].getAttribute('data-nav') === view);
  }
  var views = ['overview','users','content','weather','teaching','antichat','alerts','security','audit'];
  for (var j=0;j<views.length;j++){ $('view-' + views[j]).style.display = views[j] === view ? 'block' : 'none'; }
  $('pageTitle').textContent = TITLES[view] || view;
  if (view === 'overview') renderOverview();
  if (view === 'users') renderUsers();
  if (view === 'content') renderContent();
  if (view === 'weather') renderWeather();
  if (view === 'teaching') renderTeaching();
  if (view === 'antichat') renderAntichat();
  if (view === 'alerts') renderAlerts();
  if (view === 'security') renderSecurity();
  if (view === 'audit') renderAudit();
}

/* ---------- Overview ---------- */
function renderOverview(){
  var el = $('view-overview');
  el.innerHTML = '<p class="muted">加载中…</p>';
  api('/overview').then(function(d){
    var data = d.data || {};
    var online = data.online || 0, users = data.total_users || 0;
    var tests = data.total_tests || 0, comments = data.total_comments || 0;
    var feedback = data.feedback || 0, openAl = data.open_alerts || 0;
    var dbs = data.dbs || [];
    var html = '<div class="grid">';
    html += '<div class="card"><div class="num">' + online + '</div><div class="label">在线（5 分钟内）</div></div>';
    html += '<div class="card"><div class="num">' + users + '</div><div class="label">注册用户</div></div>';
    html += '<div class="card"><div class="num">' + tests + '</div><div class="label">测试成绩</div></div>';
    html += '<div class="card"><div class="num">' + comments + '</div><div class="label">评论</div></div>';
    html += '<div class="card"><div class="num">' + feedback + '</div><div class="label">反馈</div></div>';
    html += '<div class="card"><div class="num" style="color:' + (openAl ? 'var(--danger)' : 'var(--ok)') + '">' + openAl + '</div><div class="label">未解决安全告警</div></div>';
    html += '</div>';
    html += '<div class="section-title">存储（分片）</div><div class="grid">';
    for (var i=0;i<dbs.length;i++){
      var db = dbs[i];
      var pct = db.max_bytes ? Math.min(100, (db.used_bytes/db.max_bytes)*100) : 0;
      var cls = pct > 85 ? 'danger' : (pct > 65 ? 'warn' : '');
      html += '<div class="card">';
      html += '<div class="label">' + esc(db.name) + '</div>';
      html += '<div class="dbinfo"><span>' + fmtBytes(db.used_bytes) + ' / ' + fmtBytes(db.max_bytes) + '</span><span>' + pct.toFixed(1) + '%</span></div>';
      html += '<div class="bar ' + cls + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>';
      html += '<div class="dbinfo"><span class="' + (db.healthy ? 'badge ok' : 'badge critical') + '">' + (db.healthy ? '正常' : '异常') + '</span></div>';
      html += '</div>';
    }
    html += '</div>';
    html += '<div class="section-title">最近未解决告警</div>';
    el.innerHTML = html;
    renderAlertMini(el);
    renderSnapshots();
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function renderAlertMini(el){
  if (!el) return;
  el.insertAdjacentHTML('beforeend', '<div id="miniAlertList"><p class="muted">加载中…</p></div>');
  var box = document.getElementById('miniAlertList');
  if (!box) return;
  api('/alerts?status=open&limit=5').then(function(d){
    var rows = d.data || [];
    if (!rows.length) { box.innerHTML = '<div class="empty">暂无待处理告警 🎉</div>'; return; }
    var h = '<div class="table-wrap"><table><tr><th>等级</th><th>类型</th><th>消息</th><th>来源</th><th>时间</th></tr>';
    for (var i=0;i<rows.length;i++){
      var r = rows[i];
      h += '<tr><td>' + badge(r.severity) + '</td><td class="mono">' + esc(r.kind) + '</td><td>' + esc(trunc(r.message,60)) + '</td><td class="mono">' + esc(r.source_ip || r.target || '-') + '</td><td>' + fmtDate(r.created_at) + '</td></tr>';
    }
    h += '</table></div>';
    box.innerHTML = h;
  }).catch(function(){ box.innerHTML = '<div class="empty">暂无待处理告警</div>'; });
}
function fmtBytes(b){
  b = Number(b) || 0;
  if (b >= 1073741824) return (b/1073741824).toFixed(2) + ' GB';
  if (b >= 1048576) return (b/1048576).toFixed(2) + ' MB';
  if (b >= 1024) return (b/1024).toFixed(1) + ' KB';
  return b + ' B';
}

/* ---------- 榜单快照 ---------- */
function renderSnapshots(){
  var el = $('view-overview');
  el.insertAdjacentHTML('beforeend', '<div class="section-title">榜单快照 · 历史排名</div><div class="toolbar"><button class="btn" onclick="createSnapshot()">立即生成快照</button><button class="btn ghost" onclick="loadSnapshots()">刷新</button></div><div id="snapList"><p class="muted">加载中…</p></div>');
  loadSnapshots();
}
function loadSnapshots(){
  var el = document.getElementById('snapList');
  if (!el) return;
  api('/snapshots').then(function(d){
    var rows = d.data || [];
    if (!rows.length){ el.innerHTML = '<div class="empty">暂无快照，点击「立即生成」固化当前排行榜（供事后回放）。</div>'; return; }
    var h = '<div class="table-wrap"><table><tr><th>快照</th><th>题型数</th><th>上榜数</th><th>时间</th><th>操作</th></tr>';
    for (var i=0;i<rows.length;i++){
      var r = rows[i];
      h += '<tr><td class="mono">' + esc(trunc(r.id,12)) + '</td><td>' + esc(r.type_count) + '</td><td>' + esc(r.entry_count) + '</td><td>' + fmtDate(r.created_at) + '</td>';
      h += '<td class="actions"><button class="btn" onclick="openSnapshot(\\'' + esc(r.id) + '\\')">查看</button></td></tr>';
    }
    h += '</table></div>';
    el.innerHTML = h;
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function createSnapshot(){
  api('/snapshots', { method:'POST' }).then(function(){
    toast('快照已生成');
    loadSnapshots();
  }).catch(function(e){ toast('生成失败：' + e.message, true); });
}
function openSnapshot(id){
  var body = $('userModalBody');
  body.innerHTML = '<p class="muted">加载中…</p>';
  $('userModal').classList.add('show');
  api('/snapshots/' + encodeURIComponent(id)).then(function(d){
    var s = d.data || {};
    var h = '<h3><button class="modal-close" onclick="closeModal()">×</button>榜单快照（' + fmtDate(s.created_at) + '）</h3><p class="muted">' + esc(s.summary) + '</p>';
    var types = Object.keys(s.per_type || {});
    if (!types.length){ h += '<div class="empty">快照无数据</div>'; }
    else {
      for (var j=0;j<types.length;j++){
        var t = types[j];
        var arr = s.per_type[t] || [];
        h += '<div class="section-title">' + esc(t) + '</div>';
        if (!arr.length){ h += '<div class="empty">无数据</div>'; continue; }
        h += '<div class="table-wrap"><table><tr><th>名次</th><th>用户名</th><th>user_id</th><th>分数</th></tr>';
        for (var k=0;k<arr.length;k++){ var e = arr[k]; h += '<tr><td>' + e.rank + '</td><td>' + esc(e.username) + '</td><td class="mono">' + esc(trunc(e.user_id,20)) + '</td><td>' + esc(e.score_value) + '</td></tr>'; }
        h += '</table></div>';
      }
    }
    h += '<div class="actions mt"><button class="btn ghost" onclick="closeModal()">关闭</button></div>';
    body.innerHTML = h;
    $('userModal').classList.add('show');
  }).catch(function(e){ body.innerHTML = '<h3><button class="modal-close" onclick="closeModal()">×</button>加载失败</h3><div class="empty">' + esc(e.message) + '</div>'; });
}

/* ---------- Users（三类合并：进入过网站 / 注册并操作 / 测试账号） ---------- */
var userFilter = '';
var userGroup = 'guests';
var userGroups = { guests: [], members: [], tests: [] };
function renderUsers(){
  var el = $('view-users');
  el.innerHTML = '<div class="seg" role="tablist">' +
      '<button class="seg-btn" data-group="guests" onclick="switchGroup(\\'guests\\')">进入过网站</button>' +
      '<button class="seg-btn" data-group="members" onclick="switchGroup(\\'members\\')">注册并操作</button>' +
      '<button class="seg-btn" data-group="tests" onclick="switchGroup(\\'tests\\')">测试账号</button>' +
    '</div>' +
    '<div class="toolbar">' +
      '<input id="userSearchInput" class="user-search" placeholder="搜索用户名 / user_id / 邮箱 / IP…" value="' + esc(userFilter) + '">' +
      '<button class="btn" onclick="applyUserSearch()">搜索</button>' +
      '<button class="btn ghost" onclick="clearUserSearch()">显示全部</button>' +
      '<button class="btn ghost" onclick="loadUserGroups()">刷新</button>' +
    '</div>' +
    '<div class="toolbar"><span class="muted" id="userGroupSummary">加载中…</span></div>' +
    '<div id="userList"><p class="muted">加载中…</p></div>';
  var inp = $('userSearchInput');
  if (inp) inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') applyUserSearch(); });
  loadUserGroups();
}
function switchGroup(g){ userGroup = g; renderGroup(); }
function applyUserSearch(){ var i = $('userSearchInput'); userFilter = i ? i.value.trim() : ''; renderGroup(); }
function clearUserSearch(){ userFilter = ''; var i = $('userSearchInput'); if (i) i.value = ''; renderGroup(); }
function loadUserGroups(){
  var box = $('userList');
  if (!box) return;
  box.innerHTML = '<p class="muted">加载中…</p>';
  api('/user-groups').then(function(d){
    userGroups = d.data || { guests: [], members: [], tests: [] };
    renderGroup(d.counts || {});
  }).catch(function(e){ box.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function ipCells(ips){
  if (!ips || !ips.length) return '<span class="muted">—</span>';
  var h = '<div class="ip-list">';
  for (var i=0;i<ips.length;i++){
    var e = ips[i];
    h += '<span class="ip-chip"><span>' + esc(e.ip) + '</span>' + (e.at ? '<em>' + fmtDate(e.at) + '</em>' : '') + '</span>';
  }
  return h + '</div>';
}
function matchRow(row, needle){
  if (!needle) return true;
  var hay = [row.username, row.user_id, row.email, row.ip, row.last_path, row.ua, row.country, row.city].filter(Boolean).join(' ').toLowerCase();
  if (hay.indexOf(needle) >= 0) return true;
  var ips = row.ips || row.login_ips || [];
  for (var i=0;i<ips.length;i++){ if (String(ips[i].ip || '').toLowerCase().indexOf(needle) >= 0) return true; }
  return false;
}
function renderGroup(counts){
  var box = $('userList'); if (!box) return;
  var segs = document.querySelectorAll('.seg-btn');
  for (var s=0;s<segs.length;s++) segs[s].classList.toggle('active', segs[s].getAttribute('data-group') === userGroup);
  var needle = userFilter.toLowerCase();
  var all = userGroups[userGroup] || [];
  var rows = all.filter(function(r){ return matchRow(r, needle); });
  var sum = $('userGroupSummary');
  if (sum){
    sum.textContent = '共 ' + all.length + ' 条' + (needle ? '（匹配 ' + rows.length + ' 条）' : '') +
      (counts && counts.guests !== undefined ? ' · 游客 ' + counts.guests + ' / 注册 ' + counts.members + ' / 测试 ' + counts.tests : '') +
      (rows.length > 400 ? ' · 仅渲染前 400 条' : '');
  }
  if (!rows.length){ box.innerHTML = '<div class="empty">' + (needle ? '没有匹配的记录' : '暂无记录') + '</div>'; return; }
  var shown = rows.slice(0, 400);
  var h = '';
  if (userGroup === 'guests'){
    h += '<div class="table-wrap"><table><tr><th>IP</th><th>地区</th><th>首次访问</th><th>最近访问</th><th>次数</th><th>最后路径</th><th>设备 / UA</th></tr>';
    for (var i=0;i<shown.length;i++){
      var g = shown[i];
      h += '<tr>';
      h += '<td class="mono">' + esc(g.ip) + '</td>';
      h += '<td>' + ((g.country || g.city) ? esc([g.country, g.city].filter(Boolean).join(' · ')) : '<span class="muted">—</span>') + '</td>';
      h += '<td>' + (g.first_seen ? fmtDate(g.first_seen) : '<span class="muted">—</span>') + '</td>';
      h += '<td>' + (g.last_seen ? fmtDate(g.last_seen) : '<span class="muted">—</span>') + '</td>';
      h += '<td>' + (g.hits || 1) + '</td>';
      h += '<td class="mono">' + (g.last_path ? esc(trunc(g.last_path, 42)) : '<span class="muted">—</span>') + '</td>';
      h += '<td class="ua">' + (g.ua ? esc(trunc(g.ua, 64)) : '<span class="muted">—</span>') + '</td>';
      h += '</tr>';
    }
    h += '</table></div>';
  } else if (userGroup === 'members'){
    h += '<div class="table-wrap"><table><tr><th>用户名</th><th>user_id</th><th>邮箱</th><th>全部 IP（登录 + 访问）</th><th>评分</th><th>评论</th><th>反馈</th><th>状态</th><th>最近在线</th><th>操作</th></tr>';
    for (var m=0;m<shown.length;m++){
      var u = shown[m];
      h += '<tr>';
      h += '<td>' + esc(u.username) + '</td>';
      h += '<td class="mono">' + esc(trunc(u.user_id,28)) + '</td>';
      h += '<td>' + (u.email ? esc(u.email) : '<span class="muted">—</span>') + '</td>';
      h += '<td>' + ipCells(u.ips) + '</td>';
      h += '<td>' + (u.score_count||0) + '</td>';
      h += '<td>' + (u.comment_count||0) + '</td>';
      h += '<td>' + (u.feedback_count||0) + '</td>';
      h += '<td>' + (u.banned ? '<span class="badge danger">已封禁</span>' : '<span class="badge ok">正常</span>') + '</td>';
      h += '<td>' + (u.last_seen ? fmtDate(u.last_seen) : '<span class="muted">—</span>') + '</td>';
      h += '<td class="actions"><button class="btn" onclick="openUser(\\'' + esc(u.user_id) + '\\')">详情</button>';
      h += '<button class="btn danger" onclick="delUser(\\'' + esc(u.user_id) + '\\',\\'' + esc(u.username) + '\\')">删除</button></td>';
      h += '</tr>';
    }
    h += '</table></div>';
  } else {
    h += '<div class="table-wrap"><table><tr><th>用户名</th><th>user_id</th><th>全部 IP（登录 + 访问）</th><th>注册时间</th><th>状态</th><th>操作</th></tr>';
    for (var t=0;t<shown.length;t++){
      var x = shown[t];
      h += '<tr>';
      h += '<td>' + esc(x.username) + '</td>';
      h += '<td class="mono">' + esc(trunc(x.user_id,28)) + '</td>';
      h += '<td>' + ipCells(x.ips) + '</td>';
      h += '<td>' + fmtDate(x.created_at) + '</td>';
      h += '<td>' + (x.banned ? '<span class="badge danger">已封禁</span>' : '<span class="badge ok">正常</span>') + '</td>';
      h += '<td class="actions"><button class="btn" onclick="openUser(\\'' + esc(x.user_id) + '\\')">详情</button>';
      h += '<button class="btn danger" onclick="delUser(\\'' + esc(x.user_id) + '\\',\\'' + esc(x.username) + '\\')">删除</button></td>';
      h += '</tr>';
    }
    h += '</table></div>';
  }
  box.innerHTML = h;
}
// 删除用户后，刷新用户管理（三类合并视图）
function refreshUserViews(){
  if ($('view-users') && $('view-users').style.display !== 'none') loadUserGroups();
}

/* ---------- 用户详情 ---------- */
function openUser(userId){
  var body = $('userModalBody');
  body.innerHTML = '<p class="muted">加载中…</p>';
  $('userModal').classList.add('show');
  api('/users/' + encodeURIComponent(userId)).then(function(d){
    var u = d.data || {};
    var h = '<h3><button class="modal-close" onclick="closeModal()">×</button>' + esc(u.username) + '</h3>';
    h += '<p class="muted mono">' + esc(u.user_id) + '</p>';
    h += '<div class="table-wrap mt"><table>';
    h += '<tr><th>邮箱</th><td>' + (u.email ? esc(u.email) : '<span class="muted">—</span>') + '</td></tr>';
    h += '<tr><th>最近登录 IP</th><td class="mono">' + (u.last_login_ip ? esc(u.last_login_ip) : '<span class="muted">—</span>') + '</td></tr>';
    h += '<tr><th>最近在线</th><td>' + (u.online_last_seen ? fmtDate(u.online_last_seen) : '<span class="muted">—</span>') + '</td></tr>';
    h += '<tr><th>注册时间</th><td>' + fmtDate(u.account_created_at) + '</td></tr>';
    h += '<tr><th>风险等级</th><td>' + (u.risk ? esc(u.risk.level) + '（' + (u.risk.score||0) + '）' : '<span class="muted">—</span>') + '</td></tr>';
    var roleVal = u.profile && (u.profile.role === 'owner' || u.profile.role === 'admin') ? u.profile.role : null;
    h += '<tr><th>公开身份</th><td>' + (roleVal ? roleBadgeHtml(roleVal) : '<span class="muted">普通用户</span>') + '</td></tr>';
    h += '</table></div>';
    h += '<div class="field-row mt">';
    h += '<div class="card"><div class="num">' + (u.score_count||0) + '</div><div class="label">评分次数</div></div>';
    h += '<div class="card"><div class="num">' + (u.comment_count||0) + '</div><div class="label">评论数</div></div>';
    h += '<div class="card"><div class="num">' + (u.feedback_count||0) + '</div><div class="label">反馈数</div></div>';
    h += '<div class="card"><div class="num">' + (u.banned ? '封' : '正') + '</div><div class="label">账号状态</div></div>';
    h += '</div>';
    if (u.banned_reason) h += '<p class="muted">封禁原因：' + esc(u.banned_reason) + '</p>';
    h += '<div class="card mt"><h3>最近成绩（前 20）</h3>';
    var sc = u.recent_scores || [];
    if (!sc.length) h += '<div class="empty">暂无成绩</div>';
    else { h += '<div class="table-wrap"><table><tr><th>类型</th><th>分数</th><th>时间</th></tr>'; for (var i=0;i<sc.length;i++){ h += '<tr><td class="mono">' + esc(sc[i].subtype) + '</td><td>' + esc(sc[i].score_value) + '</td><td>' + fmtDate(sc[i].created_at) + '</td></tr>'; } h += '</table></div>'; }
    h += '</div>';
    h += '<div class="actions mt">';
    h += '<button class="btn" onclick="setUserRole(\\'' + esc(u.user_id) + '\\',\\'owner\\')"' + (roleVal === 'owner' ? ' disabled' : '') + '>设为站长</button>';
    h += '<button class="btn" onclick="setUserRole(\\'' + esc(u.user_id) + '\\',\\'admin\\')"' + (roleVal === 'admin' ? ' disabled' : '') + '>设为管理员</button>';
    if (roleVal) h += '<button class="btn ghost" onclick="setUserRole(\\'' + esc(u.user_id) + '\\',\\'none\\')">取消身份标识</button>';
    h += (u.banned ? '<button class="btn primary" onclick="setBan(\\'' + esc(u.user_id) + '\\',false)">解除封禁</button>' : '<button class="btn danger" onclick="setBan(\\'' + esc(u.user_id) + '\\',true)">封禁</button>');
    h += '<button class="btn danger" onclick="delUser(\\'' + esc(u.user_id) + '\\',\\'' + esc(u.username) + '\\')">删除账号及全部数据</button>';
    h += '<button class="btn ghost" onclick="closeModal()">关闭</button>';
    h += '</div>';
    body.innerHTML = h;
    $('userModal').classList.add('show');
  }).catch(function(e){ body.innerHTML = '<h3><button class="modal-close" onclick="closeModal()">×</button>加载失败</h3><div class="empty">' + esc(e.message) + '</div><div class="mt"><button class="btn" onclick="closeModal()">关闭</button></div>'; });
}
function setUserRole(userId, role){
  api('/users/' + encodeURIComponent(userId) + '/role', { method:'POST', body:{ role: role } }).then(function(){
    toast(role === 'owner' ? '已设为站长' : role === 'admin' ? '已设为管理员' : '已取消身份标识');
    openUser(userId);
  }).catch(function(e){ toast('操作失败：' + e.message, true); });
}
function setBan(userId, ban){
  var p = '/users/' + encodeURIComponent(userId) + (ban ? '/ban' : '/unban');
  var bodyBody = {};
  if (ban){
    var reason = prompt('封禁原因（可选）') || '管理员封禁';
    bodyBody.reason = String(reason).slice(0,300);
  }
  api(p, { method:'POST', body: bodyBody }).then(function(){
    toast(ban ? '已封禁' : '已解除封禁');
    openUser(userId);
  }).catch(function(e){ toast('操作失败：' + e.message, true); });
}
function delUser(userId, name){
  if (!confirm('确定删除账号 "' + name + '" 及其全部成绩/评论/资料/反馈？此操作不可恢复。')) return;
  api('/users/' + encodeURIComponent(userId), { method:'DELETE' }).then(function(){
    toast('已删除用户');
    $('userModal').classList.remove('show');
    refreshUserViews();
  }).catch(function(e){ toast('删除失败：' + e.message, true); });
}
function closeModal(){ $('userModal').classList.remove('show'); }

/* ---------- Content ---------- */
var contentType = 'comment';
function renderContent(){
  var el = $('view-content');
  var q = prompt('内容关键词（可留空）：', state.contentQuery || '');
  state.contentQuery = q === null ? state.contentQuery : q.trim();
  var url = '/content?type=' + encodeURIComponent(contentType) + '&limit=200' + (state.contentQuery ? ('&q=' + encodeURIComponent(state.contentQuery)) : '');
  el.innerHTML = '<p class="muted">加载中…</p>';
  api(url).then(function(d){
    var rows = d.data || [];
    var h = '<div class="toolbar"><select onchange="contentType=this.value;renderContent()">';
    var tys = ['comment','feedback','score','profile'];
    for (var i=0;i<tys.length;i++){ h += '<option value="' + tys[i] + '"' + (contentType===tys[i] ? ' selected' : '') + '>' + tys[i] + '</option>'; }
    h += '</select><button class="btn ghost" onclick="renderContent()">搜索</button><span class="muted">' + rows.length + ' 条</span></div>';
    if (!rows.length){ el.innerHTML = h + '<div class="empty">暂无内容</div>'; return; }
    h += '<div class="table-wrap"><table><tr><th>类型</th><th>用户</th><th>内容</th><th>时间</th><th>操作</th></tr>';
    for (var j=0;j<rows.length;j++){
      var r = rows[j];
      var bodyText = r.content || r.message || JSON.stringify(r.payload || {}).slice(0,80);
      h += '<tr><td class="mono">' + esc(r.type || r.subtype || contentType) + '</td>';
      h += '<td class="mono">' + esc(trunc(r.username || r.user_id,20)) + '</td>';
      h += '<td>' + esc(trunc(bodyText,80)) + '</td>';
      h += '<td>' + fmtDate(r.created_at) + '</td>';
      h += '<td class="actions"><button class="btn" onclick="viewContent(\\'' + esc(r.id) + '\\')">查看</button><button class="btn danger" onclick="delContent(\\'' + esc(r.id) + '\\')">删除</button></td></tr>';
    }
    h += '</table></div>';
    el.innerHTML = h;
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function viewContent(id){
  var el = $('view-content');
  api('/content/' + encodeURIComponent(id)).then(function(d){
    el.insertAdjacentHTML('afterbegin', '<div class="card mt"><div class="row"><b>记录详情</b><button class="btn ghost" onclick="this.parentElement.parentElement.remove()">收起</button></div><pre>' + esc(JSON.stringify(d.data, null, 2)) + '</pre></div>');
  }).catch(function(){});
}
function delContent(id){
  if (!confirm('确定删除该记录？')) return;
  api('/content/' + encodeURIComponent(id), { method:'DELETE' }).then(function(){
    toast('已删除');
    renderContent();
  }).catch(function(e){ toast('删除失败：' + e.message, true); });
}

/* ---------- Alerts ---------- */
var alertStatus = 'open';
function renderAlerts(){
  var el = $('view-alerts');
  var url = '/alerts?status=' + encodeURIComponent(alertStatus) + '&limit=300';
  el.innerHTML = '<p class="muted">加载中…</p>';
  api(url).then(function(d){
    var rows = d.data || [];
    var h = '<div class="toolbar"><select onchange="alertStatus=this.value;renderAlerts()">';
    var ss = [['open','未解决'],['all','全部'],['resolved','已解决']];
    for (var i=0;i<ss.length;i++){ h += '<option value="' + ss[i][0] + '"' + (alertStatus===ss[i][0]?' selected':'') + '>' + ss[i][1] + '</option>'; }
    h += '</select><button class="btn ghost" onclick="renderAlerts()">刷新</button><span class="muted">' + rows.length + ' 条</span></div>';
    if (!rows.length){ el.innerHTML = h + '<div class="empty">暂无告警</div>'; return; }
    h += '<div class="table-wrap"><table><tr><th>等级</th><th>类型</th><th>消息</th><th>来源</th><th>时间</th><th>操作</th></tr>';
    for (var j=0;j<rows.length;j++){
      var r = rows[j];
      h += '<tr><td>' + badge(r.severity) + '</td><td class="mono">' + esc(r.kind) + '</td>';
      h += '<td>' + esc(trunc(r.message,70)) + '</td><td class="mono">' + esc(r.source_ip || r.target || '-') + '</td>';
      h += '<td>' + fmtDate(r.created_at) + '</td>';
      h += '<td class="actions">' + (r.resolved ? '' : '<button class="btn primary" onclick="resolveAlert(\\'' + esc(r.id) + '\\')">标记解决</button>') + '<button class="btn danger" onclick="delAlert(\\'' + esc(r.id) + '\\')">删除</button></td></tr>';
    }
    h += '</table></div>';
    el.innerHTML = h;
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function resolveAlert(id){
  api('/alerts/' + encodeURIComponent(id), { method:'PATCH', body:{ resolved:true } }).then(function(){ toast('已解决'); renderAlerts(); }).catch(function(e){ toast('失败：' + e.message, true); });
}
function delAlert(id){
  if (!confirm('确定删除该告警？')) return;
  api('/alerts/' + encodeURIComponent(id), { method:'DELETE' }).then(function(){ toast('已删除'); renderAlerts(); }).catch(function(e){ toast('失败：' + e.message, true); });
}

/* ---------- 教学管理 ---------- */
function renderTeaching(){
  var el = $('view-teaching');
  el.innerHTML = '<p class="muted">加载中…</p>';
  api('/classes').then(function(d){
    var rows = d.data || [];
    var h = '<div class="section-title">班级列表</div>';
    h += '<div class="toolbar"><button class="btn ghost" onclick="renderTeaching()">刷新</button><span class="muted">' + rows.length + ' 个班级</span></div>';
    if (!rows.length){ h += '<div class="empty">暂无班级（在「用户管理」给账号设置班级后出现）</div>'; }
    else {
      h += '<div class="table-wrap"><table><tr><th>班级</th><th>人数</th><th>操作</th></tr>';
      for (var i=0;i<rows.length;i++){
        var c = rows[i];
        h += '<tr><td>' + esc(c.name) + '</td><td>' + esc(c.member_count) + '</td>';
        h += '<td class="actions"><button class="btn" onclick="openClass(\\'' + esc(c.name).replace(/\\\\/g,'\\\\\\\\') + '\\')">成员</button>';
        h += '<a class="btn" href="' + API_PREFIX + '/classes/' + encodeURIComponent(c.name) + '/export">导出榜单</a></td></tr>';
      }
      h += '</table></div>';
    }
    h += '<div class="section-title">批量设置班级</div>';
    h += '<div class="card"><div class="row"><b>给用户批量分配班级</b></div><p class="muted">在下方文本域每行填一个 user_id，配合一个班级名一次性批量设置。</p>';
    h += '<textarea id="classIds" rows="3" placeholder="每行一个 user_id"></textarea>';
    h += '<div class="row" style="margin-top:8px"><input id="className" placeholder="班级名，例如：高三(1)班" style="flex:1"><button class="btn primary" onclick="batchSetClass()">批量设置</button></div></div>';

    h += '<div class="section-title">成绩批量导入</div>';
    h += '<div class="card"><div class="row"><b>CSV 导入（教师端）</b></div>';
    h += '<p class="muted">表头：<code>username,test_type,score_value[,accuracy,wpm,cpm]</code>。先「预览校验」，无误后再「确认导入」（已接入异常检测，可疑成绩自动标记）。</p>';
    h += '<textarea id="importCsv" rows="8" placeholder="username,test_type,score_value&#10;小测A,typing,380&#10;小测A,math,92"></textarea>';
    h += '<div class="actions"><button class="btn" onclick="previewImport()">预览校验</button><button class="btn primary" onclick="commitImport()">确认导入</button></div>';
    h += '<div id="importResult"></div></div>';

    h += '<div class="section-title">发布成绩通知</div>';
    h += '<div class="card"><div class="row"><b>邮件通知订阅用户</b></div>';
    h += '<div class="row" style="margin-top:8px"><input id="pubType" placeholder="test_type（留空 = 全部订阅者）" style="flex:1"></div>';
    h += '<div class="row" style="margin-top:8px"><input id="pubSubject" placeholder="邮件标题（留空用默认）" style="flex:1"></div>';
    h += '<div class="row" style="margin-top:8px"><textarea id="pubMsg" rows="3" placeholder="邮件正文（留空用默认）"></textarea></div>';
    h += '<div class="actions"><button class="btn primary" onclick="publishNotify()">发送通知</button></div>';
    h += '<div id="pubResult"></div></div>';
    el.innerHTML = h;
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function openClass(name){
  var body = $('userModalBody');
  body.innerHTML = '<p class="muted">加载中…</p>';
  $('userModal').classList.add('show');
  api('/classes/' + encodeURIComponent(name) + '/members').then(function(d){
    var rows = d.data || [];
    var h = '<h3><button class="modal-close" onclick="closeModal()">×</button>班级 ' + esc(name) + ' 成员</h3>';
    h += '<p class="muted">' + rows.length + ' 人</p>';
    if (!rows.length){ h += '<div class="empty">暂无成员</div>'; }
    else {
      h += '<div class="table-wrap"><table><tr><th>用户名</th><th>user_id</th><th>注册时间</th></tr>';
      for (var i=0;i<rows.length;i++){ var m = rows[i]; h += '<tr><td>' + esc(m.username) + '</td><td class="mono">' + esc(m.user_id) + '</td><td>' + fmtDate(m.created_at) + '</td></tr>'; }
      h += '</table></div>';
    }
    h += '<div class="actions mt"><a class="btn primary" href="' + API_PREFIX + '/classes/' + encodeURIComponent(name) + '/export">导出班级榜单 CSV</a><button class="btn ghost" onclick="closeModal()">关闭</button></div>';
    body.innerHTML = h;
    $('userModal').classList.add('show');
  }).catch(function(e){ body.innerHTML = '<h3><button class="modal-close" onclick="closeModal()">×</button>加载失败</h3><div class="empty">' + esc(e.message) + '</div>'; });
}
function batchSetClass(){
  var ids = $('classIds').value.split(/[\\r\\n,]+/).map(function(s){ return s.trim(); }).filter(Boolean);
  var cls = $('className').value.trim();
  if (!ids.length) { toast('请先填写 user_id 列表', true); return; }
  if (!cls) { toast('请填写班级名', true); return; }
  api('/users/batch/class', { method:'POST', body:{ userIds: ids, class: cls } }).then(function(r){
    toast('完成：设置 ' + r.done + '，失败 ' + r.failed);
    renderTeaching();
  }).catch(function(e){ toast('失败：' + e.message, true); });
}
function previewImport(){
  var csv = $('importCsv').value;
  if (!csv.trim()) { toast('请先填写 CSV', true); return; }
  $('importResult').innerHTML = '<p class="muted">校验中…</p>';
  api('/scores/import', { method:'POST', body:{ csv: csv, dry_run: true } }).then(function(d){
    var h = '<div class="card mt"><b>预览结果</b><div class="dbinfo"><span>共 ' + d.total_rows + ' 行，将导入 ' + d.would_add + '，错误 ' + d.error_count + '</span></div>';
    if (d.involved_types && d.involved_types.length) h += '<p class="muted">涉及题型：' + esc(d.involved_types.join(', ')) + '</p>';
    if (d.errors && d.errors.length){ h += '<div class="table-wrap"><table><tr><th>行</th><th>原因</th></tr>'; for (var i=0;i<d.errors.length;i++){ h += '<tr><td>' + d.errors[i].row + '</td><td>' + esc(d.errors[i].message) + '</td></tr>'; } h += '</table></div>'; }
    else h += '<p style="color:var(--ok)">无错误，可直接确认导入。</p>';
    h += '</div>';
    $('importResult').innerHTML = h;
  }).catch(function(e){ $('importResult').innerHTML = '<div class="empty">校验失败：' + esc(e.message) + '</div>'; });
}
function commitImport(){
  $('importResult').innerHTML = '<p class="muted">导入中…</p>';
  api('/scores/import', { method:'POST', body:{ csv: $('importCsv').value, dry_run: false } }).then(function(d){
    toast('已导入 ' + d.added + ' 条，错误 ' + d.error_count);
    var hh = '<div class="card mt"><b>导入结果</b><div class="dbinfo"><span>成功 ' + d.added + '，失败 ' + d.error_count + '</span></div>';
    if (d.errors && d.errors.length){ hh += '<div class="table-wrap"><table><tr><th>行</th><th>原因</th></tr>'; for (var i=0;i<d.errors.length;i++){ hh += '<tr><td>' + d.errors[i].row + '</td><td>' + esc(d.errors[i].message) + '</td></tr>'; } hh += '</table></div>'; }
    hh += '</div>';
    $('importResult').innerHTML = hh;
  }).catch(function(e){ $('importResult').innerHTML = '<div class="empty">导入失败：' + esc(e.message) + '</div>'; });
}
function publishNotify(){
  $('pubResult').innerHTML = '<p class="muted">发送中…</p>';
  api('/notify/publish', { method:'POST', body:{ test_type: $('pubType').value.trim(), subject: $('pubSubject').value.trim(), message: $('pubMsg').value.trim() } }).then(function(d){
    toast('通知已发送：' + d.recipients + ' 个订阅者');
    $('pubResult').innerHTML = '<div class="card mt"><b>发送结果</b><div class="dbinfo"><span>收件人 ' + d.recipients + '，成功 ' + d.sent + (d.configured ? '' : '（邮件服务未配置，未实际发出）') + '</span></div></div>';
  }).catch(function(e){ $('pubResult').innerHTML = '<div class="empty">发送失败：' + esc(e.message) + '</div>'; });
}

/* ---------- 防刷分 ---------- */
var cheatTab = 'all';
function renderAntichat(){
  var el = $('view-antichat');
  var url = '/scores/flagged?status=' + encodeURIComponent(cheatTab) + '&limit=500';
  el.innerHTML = '<p class="muted">加载中…</p>';
  api(url).then(function(d){
    var rows = d.data || [];
    var h = '<div class="section-title">异常成绩审核</div>';
    h += '<div class="toolbar"><select onchange="cheatTab=this.value;renderAntichat()">';
    var ss = [['all','可疑/无效'],['suspicious','仅可疑'],['invalid','仅无效'],['valid','有效']];
    for (var i=0;i<ss.length;i++){ h += '<option value="' + ss[i][0] + '"' + (cheatTab===ss[i][0]?' selected':'') + '>' + ss[i][1] + '</option>'; }
    h += '</select><button class="btn ghost" onclick="renderAntichat()">刷新</button><span class="muted">' + rows.length + ' 条</span></div>';
    if (!rows.length){ h += '<div class="empty">暂无该状态的成绩</div>'; }
    else {
      h += '<div class="table-wrap"><table><tr><th>状态</th><th>用户</th><th>IP</th><th>题型</th><th>分数</th><th>标记原因</th><th>时间</th><th>操作</th></tr>';
      for (var j=0;j<rows.length;j++){
        var r = rows[j];
        var st = r.validity === 'invalid' ? '<span class="badge danger">无效</span>' : (r.validity === 'suspicious' ? '<span class="badge warn">可疑</span>' : '<span class="badge ok">有效</span>');
        var ipHtml = (r.ips && r.ips.length)
          ? '<div class="ip-list">' + r.ips.map(function(x){ return '<span class="ip-chip"><span>' + esc(x) + '</span></span>'; }).join('') + '</div>'
          : '<span class="muted">—</span>';
        h += '<tr><td>' + st + '</td><td class="mono">' + esc(trunc(r.username || r.user_id,20)) + (r.is_temp ? ' <span class="badge off">临时</span>' : '') + '</td>';
        h += '<td>' + ipHtml + '</td>';
        h += '<td class="mono">' + esc(r.test_type) + '</td><td>' + esc(r.score_value) + '</td>';
        h += '<td>' + esc(trunc(r.flag_reason || '-',46)) + '</td><td>' + fmtDate(r.created_at) + '</td>';
        h += '<td class="actions">' + (r.validity === 'invalid' ? '<button class="btn primary" onclick="setValidity(\\'' + esc(r.id) + '\\',\\'valid\\')">恢复</button>' : '<button class="btn danger" onclick="setValidity(\\'' + esc(r.id) + '\\',\\'invalid\\')">判无效</button>') + '</td></tr>';
      }
      h += '</table></div>';
    }
    el.innerHTML = h;
    renderAppeals();
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function setValidity(id, v){
  var reason = prompt(v === 'invalid' ? '判定无效原因（可选）' : '恢复原因（可选）') || '';
  api('/scores/' + encodeURIComponent(id) + '/validity', { method:'PATCH', body:{ validity: v, reason: reason } }).then(function(){
    toast(v === 'invalid' ? '已判无效' : '已恢复，可重新上榜');
    renderAntichat();
  }).catch(function(e){ toast('失败：' + e.message, true); });
}
var appealTab = 'open';
function renderAppeals(){
  var el = $('view-antichat');
  var url = '/appeals?status=' + encodeURIComponent(appealTab);
  api(url).then(function(d){
    var rows = d.data || [];
    var h = '<div class="section-title">成绩申诉审核</div>';
    h += '<div class="toolbar"><select onchange="appealTab=this.value;renderAppeals()">';
    var ss = [['open','待处理'],['all','全部']];
    for (var i=0;i<ss.length;i++){ h += '<option value="' + ss[i][0] + '"' + (appealTab===ss[i][0]?' selected':'') + '>' + ss[i][1] + '</option>'; }
    h += '</select><button class="btn ghost" onclick="renderAppeals()">刷新</button><span class="muted">' + rows.length + ' 条</span></div>';
    if (!rows.length){ h += '<div class="empty">暂无申诉</div>'; }
    else {
      h += '<div class="table-wrap"><table><tr><th>用户</th><th>题型</th><th>分数</th><th>理由</th><th>状态</th><th>时间</th><th>操作</th></tr>';
      for (var j=0;j<rows.length;j++){
        var a = rows[j];
        var st = a.status === 'open' ? '<span class="badge warn">待处理</span>' : (a.status === 'approved' ? '<span class="badge ok">已通过</span>' : '<span class="badge danger">已驳回</span>');
        h += '<tr><td class="mono">' + esc(trunc(a.user_id,20)) + '</td><td class="mono">' + esc(a.test_type) + '</td><td>' + esc(a.score_value) + '</td>';
        h += '<td>' + esc(trunc(a.reason || '-',40)) + '</td><td>' + st + '</td><td>' + fmtDate(a.created_at) + '</td>';
        h += '<td class="actions">' + (a.status === 'open' ? '<button class="btn primary" onclick="reviewAppeal(\\'' + esc(a.id) + '\\',\\'approved\\')">通过</button><button class="btn danger" onclick="reviewAppeal(\\'' + esc(a.id) + '\\',\\'rejected\\')">驳回</button>' : '<span class="muted">' + esc(a.admin_note || '') + '</span>') + '</td></tr>';
      }
      h += '</table></div>';
    }
    var box = document.getElementById('appealBox');
    if (!box) { el.insertAdjacentHTML('beforeend', '<div id="appealBox"></div>'); box = document.getElementById('appealBox'); }
    if (box) box.innerHTML = h;
  }).catch(function(){});
}
function reviewAppeal(id, status){
  var note = prompt((status === 'approved' ? '通过' : '驳回') + '备注（可选）') || '';
  api('/appeals/' + encodeURIComponent(id), { method:'PATCH', body:{ status: status, note: note } }).then(function(){
    toast(status === 'approved' ? '已通过，成绩已恢复上榜' : '已驳回');
    renderAntichat();
  }).catch(function(e){ toast('失败：' + e.message, true); });
}

/* ---------- 登录加固 ---------- */
function renderSecurity(){
  var el = $('view-security');
  el.innerHTML = '<p class="muted">加载中…</p>';
  api('/security').then(function(s){
    var cfg = s.data || {};
    var h = '<div class="section-title">安全策略配置</div><div class="grid">';
    h += '<div class="card"><div class="num">' + (cfg.captcha_always ? '开' : '关') + '</div><div class="label">强制算数验证码</div></div>';
    h += '<div class="card"><div class="num">' + esc(cfg.captcha_require_after_fail) + '</div><div class="label">失败次数触发验证码</div></div>';
    h += '<div class="card"><div class="num">' + esc(cfg.ip_blacklist_threshold) + '</div><div class="label">IP 拉黑阈值</div></div>';
    h += '<div class="card"><div class="num">' + esc(Math.round((cfg.ip_blacklist_duration_sec||0)/3600)) + 'h</div><div class="label">拉黑时长</div></div>';
    h += '<div class="card"><div class="num">' + (cfg.admin_alert_webhook ? '已配' : '未配') + '</div><div class="label">安全告警 Webhook</div></div>';
    h += '</div>';
    h += '<p class="muted">说明：来源 IP 在窗口内登录失败累计达到阈值会被自动拉黑；可疑来源登录被要求先过算式验证码。以上参数由环境变量在部署时配置。</p>';
    h += '<div class="section-title">IP 黑名单</div>';
    h += '<div class="toolbar"><button class="btn ghost" onclick="renderSecurity()">刷新</button><button class="btn danger" onclick="addIpBan()">手动拉黑 IP</button></div>';
    h += '<div id="ipbanList"><p class="muted">加载中…</p></div>';
    el.innerHTML = h;
    api('/security/ipbans').then(function(d){
      var rows = d.data || [];
      var hh = '';
      if (!rows.length){ hh = '<div class="empty">暂无拉黑记录</div>'; }
      else {
        hh += '<div class="table-wrap"><table><tr><th>IP</th><th>累计失败</th><th>剩余时间</th><th>操作</th></tr>';
        for (var i=0;i<rows.length;i++){
          var b = rows[i];
          hh += '<tr><td class="mono">' + esc(b.ip) + '</td><td>' + esc(b.failures) + '</td><td>' + fmtDur(b.ttl) + '</td>';
          hh += '<td class="actions"><button class="btn danger" onclick="removeIpBan(\\'' + esc(b.ip) + '\\')">解除</button></td></tr>';
        }
        hh += '</table></div>';
      }
      $('ipbanList').innerHTML = hh;
    }).catch(function(e){ $('ipbanList').innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}
function fmtDur(sec){
  sec = Number(sec) || 0;
  if (sec > 0) return (sec >= 86400 ? Math.round(sec/86400) + ' 天' : (sec >= 3600 ? Math.round(sec/3600) + ' 小时' : Math.round(sec/60) + ' 分钟'));
  return '已过期';
}
function addIpBan(){
  var ip = prompt('要拉黑的 IP：');
  if (ip === null || !ip.trim()) return;
  var hours = prompt('拉黑时长（小时，留空用默认）：', '24');
  var dur = hours === null ? '' : hours.trim();
  var bodyB = { ip: ip.trim() };
  if (dur) bodyB.hours = Number(dur);
  api('/security/ipbans/add', { method:'POST', body: bodyB }).then(function(){
    toast('已拉黑 ' + ip.trim());
    renderSecurity();
  }).catch(function(e){ toast('失败：' + e.message, true); });
}
function removeIpBan(ip){
  if (!confirm('确定解除 ' + ip + ' 的拉黑？')) return;
  api('/security/ipbans/remove', { method:'POST', body:{ ip: ip } }).then(function(){
    toast('已解除');
    renderSecurity();
  }).catch(function(e){ toast('失败：' + e.message, true); });
}

/* ---------- Audit ---------- */
function renderAudit(){
  var el = $('view-audit');
  api('/audit?limit=200').then(function(d){
    var rows = d.data || [];
    if (!rows.length){ el.innerHTML = '<div class="empty">暂无审计记录</div>'; return; }
    var h = '<div class="table-wrap"><table><tr><th>管理员</th><th>操作</th><th>目标</th><th>详情</th><th>时间</th></tr>';
    for (var i=0;i<rows.length;i++){
      var r = rows[i];
      h += '<tr><td class="mono">' + esc(r.admin) + '</td><td class="mono">' + esc(r.action) + '</td>';
      h += '<td class="mono">' + esc(trunc(r.target||'-',28)) + '</td><td>' + esc(trunc(r.detail||'-',40)) + '</td><td>' + fmtDate(r.created_at) + '</td></tr>';
    }
    h += '</table></div>';
    el.innerHTML = h;
  }).catch(function(e){ el.innerHTML = '<div class="empty">加载失败：' + esc(e.message) + '</div>'; });
}

/* ---------- Weather station (weather.apexon.qzz.io) ---------- */
var W_TAB_KEY = 'apexon_weather_tab';
var W_TABS = ['overview','users','codes','chats','risk','ops','data'];
var W_TAB_TITLES = { overview:'总览', users:'用户档案', codes:'兑换码', chats:'聊天与会话', risk:'风控封禁', ops:'反馈与公告', data:'数据与审计' };
var wState = {
  tab: 'overview',
  users: { q:'', platform:'', flag:'', limit:50, offset:0, total:0 },
  userDetailKey: '',
  codes: { status:'', channel:'', q:'', limit:50, offset:0, total:0, channels:[], lastGen:'' },
  chats: { q:'', status:'', limit:50, offset:0, total:0 },
  search: { q:'', from:'', to:'', includeRecalled:false, items:null, total:0, scanned:0 },
  bondId: '',
  bondBackKey: '',
  risk: { flag:'risk' },
  ops: { fbStatus:'all' },
  data: { items:[], page:0, pageSize:50 }
};

/* ---------- 通用小工具 ---------- */
function wPad2(n){ return n < 10 ? ('0' + n) : String(n); }
function wNum(n){ var v = Number(n); if (!isFinite(v)) return '0'; return String(Math.round(v * 1000) / 1000); }
function wTime(ms){
  var n = Number(ms || 0);
  if (!n) return '—';
  var d = new Date(n);
  return isNaN(d.getTime()) ? '—' : d.toLocaleString();
}
function wInputTime(ms){
  var n = Number(ms || 0);
  if (!n) return '';
  var d = new Date(n);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + wPad2(d.getMonth() + 1) + '-' + wPad2(d.getDate()) + 'T' + wPad2(d.getHours()) + ':' + wPad2(d.getMinutes());
}
function wParseTimeInput(id){
  var el = $(id);
  var v = el ? String(el.value || '') : '';
  if (!v) return 0;
  var t = new Date(v).getTime();
  return isNaN(t) ? 0 : t;
}
function wStamp(){
  var d = new Date();
  return '' + d.getFullYear() + wPad2(d.getMonth() + 1) + wPad2(d.getDate()) + '_' + wPad2(d.getHours()) + wPad2(d.getMinutes()) + wPad2(d.getSeconds());
}
function wDayLabel(day){
  var s = String(day || '');
  if (s.length === 8) return s.slice(4, 6) + '-' + s.slice(6, 8);
  return s || '—';
}
function wVal(id){
  var el = $(id);
  return el ? String(el.value || '') : '';
}
function wIntVal(id, fallback){
  var v = parseInt(wVal(id), 10);
  return isNaN(v) ? fallback : v;
}
function wOptions(values, selected, labelFn){
  var h = '';
  var sel = String(selected === undefined || selected === null ? '' : selected);
  for (var i=0;i<values.length;i++){
    var v = String(values[i]);
    var label = labelFn ? labelFn(v) : v;
    h += '<option value="' + esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  return h;
}
function wTag(text, cls){
  return '<span class="wtag ' + (cls || 'off') + '">' + esc(String(text === undefined || text === null ? '' : text)) + '</span>';
}
function wKv(label, valueHtml){
  return '<div><b>' + esc(label) + '</b><span>' + valueHtml + '</span></div>';
}
function wStat(label, value, sub){
  return '<div class="card"><div class="label">' + esc(label) + '</div>'
    + '<div class="num">' + esc(String(value)) + '</div>'
    + '<div class="label">' + esc(sub || '') + '</div></div>';
}
function wPlatformLabel(v){
  var m = { android:'Android', ios:'iOS', windows:'Windows', web:'Web' };
  return m[v] || v || '—';
}
function wTtlLabel(v){
  var m = { '0':'永久', '1':'1 小时', '24':'24 小时', '168':'7 天', '720':'30 天' };
  return m[v] || (v + ' 小时');
}
function wRedeemLabel(v){
  var m = { active:'已兑换', revoked:'已撤销', expired:'已过期' };
  return m[v] || v || '已兑换';
}
function wCodeStateLabel(v){
  var m = { unused:'未使用', used:'已使用', expired:'已过期', revoked:'已撤销' };
  return m[v] || v;
}
function wCodeStateTag(state){
  if (state === 'unused') return wTag('未使用', 'ok');
  if (state === 'used') return wTag('已使用', 'info');
  if (state === 'expired') return wTag('已过期', 'warn');
  if (state === 'revoked') return wTag('已撤销', 'danger');
  return wTag(state || '—', 'off');
}
function wBondStatusLabel(v){
  var m = { active:'进行中', waiting:'待加入', pending:'待确认', revoked:'已解除', expired:'已过期', not_found:'不存在' };
  return m[v] || v || '—';
}
function wBondStatusTag(status){
  if (status === 'active') return wTag('进行中', 'ok');
  if (status === 'waiting' || status === 'pending') return wTag(wBondStatusLabel(status), 'info');
  if (status === 'revoked') return wTag('已解除', 'danger');
  if (status === 'expired') return wTag('已过期', 'warn');
  return wTag(status || '—', 'off');
}
function wFbStatusLabel(v){
  var m = { all:'全部状态', open:'待处理', done:'已处理' };
  return m[v] || v;
}
function wNoticeTargetLabel(v){
  var m = { all:'全部用户', redeemed:'已兑换用户', unredeemed:'未兑换用户', android:'Android', ios:'iOS', windows:'Windows', web:'Web' };
  return m[v] || v;
}
function wUserFlagLabel(v){
  var m = { risk:'风险用户（风控分 ≥ 3）', muted:'禁言中', banned:'设备封禁' };
  return m[v] || v;
}
function wJsonText(d){
  if (d === null || d === undefined) return '';
  if (typeof d === 'string') return d;
  try { return JSON.stringify(d); } catch (e) { return String(d); }
}

/* ---------- 弹窗 ---------- */
function wModalHead(title){
  return '<h3><button class="modal-close" onclick="wModalClose()">×</button>' + esc(title) + '</h3>';
}
function wModalOpen(html){
  var box = $('wModalBody');
  if (box) box.innerHTML = html;
  var m = $('wModal');
  if (m) m.classList.add('show');
}
function wModalClose(){
  var m = $('wModal');
  if (m) m.classList.remove('show');
  wState.bondId = '';
  wState.bondBackKey = '';
}
function wModalLoading(title){
  wModalOpen(wModalHead(title) + '<p class="muted">加载中…</p>');
}

/* ---------- 下载（带 Bearer 令牌，Blob 触发保存） ---------- */
function wDownload(path, opts){
  opts = opts || {};
  var token = sessionStorage.getItem(TOKEN_KEY) || '';
  var headers = { 'Authorization': 'Bearer ' + token };
  var init = { method: opts.method || 'GET', headers: headers };
  if (opts.body) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  return fetch(API_PREFIX + path, init).then(function(res){
    if (!res.ok) {
      return res.text().then(function(t){
        var msg = 'HTTP ' + res.status;
        try { var j = JSON.parse(t); if (j && j.error) msg = String(j.error); } catch (e) { /* ignore */ }
        throw new Error(msg);
      });
    }
    var name = opts.fallbackName || 'download.bin';
    var cd = res.headers.get('Content-Disposition') || '';
    var idx = cd.indexOf("filename*=UTF-8''");
    if (idx >= 0) {
      var part = cd.slice(idx + 17);
      var semi = part.indexOf(';');
      if (semi >= 0) part = part.slice(0, semi);
      try { name = decodeURIComponent(part.trim()); } catch (e) { /* ignore */ }
    } else {
      var i2 = cd.indexOf('filename="');
      if (i2 >= 0) {
        var rest = cd.slice(i2 + 10);
        var e2 = rest.indexOf('"');
        if (e2 >= 0) name = rest.slice(0, e2);
      }
    }
    return res.blob().then(function(blob){
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function(){
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 1500);
    });
  });
}
function wBackupDownload(){
  wDownload('/weather/backup', { fallbackName: 'APEXON_weather_backup_' + wStamp() + '.json' })
    .then(function(){ toast('备份已开始下载'); })
    .catch(function(e){ toast('备份失败：' + (e.message || e), true); });
}
function wExportAllZip(){
  toast('正在打包导出…');
  wDownload('/weather/export/all-chats-zip', { method:'POST', body:{}, fallbackName: 'APEXON-chats.zip' })
    .then(function(){ toast('导出已开始下载'); })
    .catch(function(e){ toast('导出失败：' + (e.message || e), true); });
}
function wRunCleanup(){
  if (!confirm('清理超过保留期的审计日志？')) return;
  api('/weather/cleanup', { method:'POST' }).then(function(d){
    toast('已清理审计日志 ' + ((d && d.deletedAudit) || 0) + ' 条（保留 ' + ((d && d.retentionDays) || 0) + ' 天）');
    wRefreshCurrent();
  }).catch(function(e){ toast('清理失败：' + (e.message || e), true); });
}
function wRunMigrate(){
  if (!confirm('将历史会话迁移到归档？')) return;
  api('/weather/migrate', { method:'POST' }).then(function(d){
    toast('已迁移 ' + ((d && d.migrated) || 0) + ' 个会话');
    wRefreshCurrent();
  }).catch(function(e){ toast('迁移失败：' + (e.message || e), true); });
}
function wRefreshCurrent(){
  if (wState.tab === 'overview' || wState.tab === 'data') wRenderTab(wState.tab);
}

/* ---------- 页签切换 ---------- */
function wShowTab(el){
  var t = (el && el.getAttribute) ? (el.getAttribute('data-wtab') || '') : '';
  if (W_TABS.indexOf(t) < 0) return;
  wState.tab = t;
  try { localStorage.setItem(W_TAB_KEY, t); } catch (e) { /* ignore */ }
  var btns = document.querySelectorAll('#view-weather .wtab');
  for (var i=0;i<btns.length;i++){
    btns[i].classList.toggle('active', btns[i].getAttribute('data-wtab') === t);
  }
  wRenderTab(t);
}
function wRenderTab(t){
  if (t === 'overview') wLoadOverview();
  else if (t === 'users') wLoadUsers();
  else if (t === 'codes') wLoadCodes();
  else if (t === 'chats') wLoadChats();
  else if (t === 'risk') wLoadRisk();
  else if (t === 'ops') wLoadOps();
  else if (t === 'data') wLoadData();
}
function wPager(tab, total, offset, limit){
  var ps = limit || 1;
  var pages = Math.max(1, Math.ceil((total || 0) / ps));
  var page = Math.floor((offset || 0) / ps) + 1;
  if (page > pages) page = pages;
  return '<div class="wpager">'
    + '<span>共 ' + wNum(total || 0) + ' 条 · 第 ' + page + ' / ' + pages + ' 页</span>'
    + '<button class="btn ghost" data-tab="' + esc(tab) + '" data-dir="-1" onclick="wPage(this)"' + (page <= 1 ? ' disabled' : '') + '>上一页</button>'
    + '<button class="btn ghost" data-tab="' + esc(tab) + '" data-dir="1" onclick="wPage(this)"' + (page >= pages ? ' disabled' : '') + '>下一页</button>'
    + '</div>';
}
function wPage(el){
  var tab = el.getAttribute('data-tab') || '';
  var dir = Number(el.getAttribute('data-dir')) || 0;
  var st = wState[tab];
  if (!st || !dir) return;
  var limit = Number(st.limit) || 50;
  var next = (Number(st.offset) || 0) + dir * limit;
  if (next < 0) next = 0;
  if (next > 0 && next >= (Number(st.total) || 0)) return;
  st.offset = next;
  if (wState.tab === tab) wRenderTab(tab);
}

/* ---------- 入口 ---------- */
function renderWeather(){
  var el = $('view-weather');
  if (!el) return;
  var saved = wState.tab || 'overview';
  try {
    var ls = localStorage.getItem(W_TAB_KEY);
    if (ls && W_TABS.indexOf(ls) >= 0) saved = ls;
  } catch (e) { /* ignore */ }
  if (W_TABS.indexOf(saved) < 0) saved = 'overview';
  wState.tab = saved;
  var h = '<div class="wtabs" role="tablist">';
  for (var i=0;i<W_TABS.length;i++){
    var t = W_TABS[i];
    h += '<button class="wtab' + (t === saved ? ' active' : '') + '" data-wtab="' + t + '" onclick="wShowTab(this)">' + esc(W_TAB_TITLES[t] || t) + '</button>';
  }
  h += '</div><div id="wTabBody"><p class="muted">加载中…</p></div>';
  el.innerHTML = h;
  wRenderTab(saved);
}
function wTabBox(){
  return $('wTabBody');
}

/* ---------- 页签 1：总览 ---------- */
function wLoadOverview(){
  var box = wTabBox();
  if (!box) return;
  box.innerHTML = '<p class="muted">加载中…</p>';
  api('/weather/overview').then(function(d){
    if (wState.tab !== 'overview') return;
    wRenderOverview(d || {});
  }).catch(function(e){
    if (wState.tab !== 'overview') return;
    var b = wTabBox();
    if (b) b.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wRenderOverview(d){
  var box = wTabBox();
  if (!box) return;
  var c = d.counts || {};
  var ret = d.retention || {};
  var trends = Array.isArray(d.trends) ? d.trends : [];
  var today = trends.length ? trends[trends.length - 1] : {};
  var todayMsgs = today.msgs || 0;
  var todayDau = ret.dau !== undefined ? ret.dau : (today.dau || 0);
  var bannedTotal = (Number(c.bannedIps) || 0) + (Number(c.bannedRanges) || 0) + (Number(c.bannedDevices) || 0);
  var h = '';
  if (d.stockLow) {
    h += '<div class="wbanner">' + wTag('兑换码库存偏低：未使用 ' + wNum(c.redeemCodesUnused || 0) + ' / 预警阈值 ' + wNum(d.codeStockAlert || 0), 'warn') + '</div>';
  }
  h += '<div class="grid">';
  h += wStat('用户数', wNum(c.usersTotal || 0), '风险用户 ' + wNum(c.riskUsers || 0));
  h += wStat('今日活跃', wNum(todayDau), '次日留存 ' + (ret.day1 || 0) + '% · 7日留存 ' + (ret.day7 || 0) + '%');
  h += wStat('今日消息', wNum(todayMsgs), '累计消息 ' + wNum(c.messages || 0));
  h += wStat('关系数', wNum(c.bonds || 0), '结束 ' + wNum(c.bondsEnded || 0));
  h += wStat('活跃关系', wNum(c.bondsActive || 0), '待加入 ' + wNum(c.bondsWaiting || 0));
  h += wStat('兑换码库存 / 已核销', wNum(c.redeemCodesUnused || 0) + ' / ' + wNum(c.redeemCodesUsed || 0), '总数 ' + wNum(c.redeemCodesTotal || 0) + ' · 过期 ' + wNum(c.redeemCodesExpired || 0) + ' · 撤销 ' + wNum(c.redeemCodesRevoked || 0));
  h += wStat('待处理反馈', wNum(c.openFeedback || 0), '风险 IP ' + wNum(c.riskIps || 0));
  h += wStat('封禁数', wNum(bannedTotal), 'IP ' + wNum(c.bannedIps || 0) + ' · 段 ' + wNum(c.bannedRanges || 0) + ' · 设备 ' + wNum(c.bannedDevices || 0));
  h += '</div>';
  h += '<div class="wcard"><h3>快捷操作</h3><div class="wrow">'
    + '<button class="btn" onclick="wRunCleanup()">清理过期数据</button>'
    + '<button class="btn" onclick="wRunMigrate()">归档迁移</button>'
    + '<button class="btn" onclick="wBackupDownload()">备份下载</button>'
    + '<button class="btn ghost" onclick="wLoadOverview()">刷新</button>'
    + '</div></div>';
  if (trends.length) {
    var maxMsgs = 1;
    for (var i=0;i<trends.length;i++){ if ((Number(trends[i].msgs) || 0) > maxMsgs) maxMsgs = Number(trends[i].msgs); }
    h += '<div class="wcard"><h3>近 7 天趋势</h3><div class="table-wrap"><table class="wtrend"><tr><th>日期</th><th>活跃</th><th>消息</th><th>新关系</th><th>兑换</th><th>反馈</th></tr>';
    for (var j=0;j<trends.length;j++){
      var r = trends[j] || {};
      var msgs = Number(r.msgs) || 0;
      var pct = Math.max(0, Math.min(100, Math.round((msgs / maxMsgs) * 100)));
      h += '<tr><td class="mono">' + esc(wDayLabel(r.day)) + '</td>'
        + '<td>' + wNum(r.dau || 0) + '</td>'
        + '<td><div style="display:flex;align-items:center;gap:8px"><span style="min-width:44px">' + wNum(msgs) + '</span><div class="bar" style="flex:1"><i style="width:' + pct + '%"></i></div></div></td>'
        + '<td>' + wNum(r.newBonds || 0) + '</td>'
        + '<td>' + wNum(r.redeems || 0) + '</td>'
        + '<td>' + wNum(r.feedback || 0) + '</td></tr>';
    }
    h += '</table></div></div>';
  }
  box.innerHTML = h;
}

/* ---------- 页签 2：用户档案 ---------- */
function wLoadUsers(){
  wRenderUsersShell();
  wFetchUsers();
}
function wRenderUsersShell(){
  var box = wTabBox();
  if (!box) return;
  var st = wState.users;
  var h = '<div class="wcard"><h3>筛选</h3><div class="wrow">'
    + '<input id="wUsersQ" class="user-search" placeholder="搜索短码 / 昵称 / IP / 备注 / 归属地 / 兑换尾号" value="' + esc(st.q) + '">'
    + '<select id="wUsersPlatform"><option value="">全部平台</option>' + wOptions(['android','ios','windows','web'], st.platform, wPlatformLabel) + '</select>'
    + '<select id="wUsersFlag">'
    + '<option value=""' + (st.flag === '' ? ' selected' : '') + '>全部状态</option>'
    + '<option value="muted"' + (st.flag === 'muted' ? ' selected' : '') + '>禁言中</option>'
    + '<option value="risk"' + (st.flag === 'risk' ? ' selected' : '') + '>风险用户</option>'
    + '<option value="redeemed"' + (st.flag === 'redeemed' ? ' selected' : '') + '>已兑换</option>'
    + '<option value="banned"' + (st.flag === 'banned' ? ' selected' : '') + '>设备封禁</option>'
    + '<option value="ip"' + (st.flag === 'ip' ? ' selected' : '') + '>孤立 IP</option>'
    + '</select>'
    + '<select id="wUsersLimit" title="每页条数">' + wOptions(['20','50','100','200'], String(st.limit), function(v){ return v + ' 条/页'; }) + '</select>'
    + '<button class="btn" onclick="wUsersSearch()">搜索</button>'
    + '<button class="btn ghost" onclick="wUsersReset()">重置</button>'
    + '<button class="btn ghost" onclick="wLoadUsers()">刷新</button>'
    + '</div></div>'
    + '<div id="wUsersList"><p class="muted">加载中…</p></div>';
  box.innerHTML = h;
  var inp = $('wUsersQ');
  if (inp) inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') wUsersSearch(); });
}
function wUsersSearch(){
  var st = wState.users;
  st.q = wVal('wUsersQ').trim();
  st.platform = wVal('wUsersPlatform');
  st.flag = wVal('wUsersFlag');
  st.limit = Number(wVal('wUsersLimit')) || 50;
  st.offset = 0;
  wLoadUsers();
}
function wUsersReset(){
  wState.users.q = '';
  wState.users.platform = '';
  wState.users.flag = '';
  wState.users.limit = 50;
  wState.users.offset = 0;
  wLoadUsers();
}
function wUserFlagsInline(u){
  var now = Date.now();
  var h = '';
  if (u.muteUntil && u.muteUntil > now) h += ' ' + wTag('禁言', 'warn');
  if (u.noBondUntil && u.noBondUntil > now) h += ' ' + wTag('禁关系', 'warn');
  if (u.banDevice) h += ' ' + wTag('封设备', 'danger');
  if ((Number(u.riskScore) || 0) >= 3) h += ' ' + wTag('风险 ' + u.riskScore, 'danger');
  return h;
}
function wFetchUsers(){
  var st = wState.users;
  var lb = $('wUsersList');
  if (!lb) return;
  lb.innerHTML = '<p class="muted">加载中…</p>';
  var url = '/weather/users?query=' + encodeURIComponent(st.q) + '&platform=' + encodeURIComponent(st.platform)
    + '&flag=' + encodeURIComponent(st.flag) + '&limit=' + st.limit + '&offset=' + st.offset;
  api(url).then(function(d){
    if (wState.tab !== 'users') return;
    var box = $('wUsersList');
    if (!box) return;
    var items = (d && d.items) || [];
    st.total = Number(d && d.total) || 0;
    var h = '<div class="table-wrap"><table class="wtable wide"><tr>'
      + '<th>昵称</th><th>用户短码</th><th>IP / 归属地</th><th>平台·系统·版本</th><th>最后活跃</th><th>请求/消息/今日</th><th>兑换</th><th>好友数</th><th>备注</th><th>操作</th></tr>';
    if (!items.length) h += '<tr><td colspan="10" class="muted">暂无用户</td></tr>';
    for (var i=0;i<items.length;i++){
      var u = items[i] || {};
      var nameCell = (u.nickname ? esc(u.nickname) : '<span class="muted">—</span>') + wUserFlagsInline(u);
      var ipCell = (u.lastIp ? '<span class="mono">' + esc(u.lastIp) + '</span>' : '<span class="muted">—</span>')
        + (u.geoText ? '<div class="wsub">' + esc(u.geoText) + '</div>' : '');
      var platCell = esc([u.platform, u.os, u.appVersion].filter(Boolean).join(' · ') || '—')
        + (u.device ? '<div class="wsub">' + esc(u.device) + '</div>' : '');
      var redeemCell = u.redeem
        ? wTag(wRedeemLabel(u.redeem.status) + (u.redeem.tail ? ' · ' + u.redeem.tail : ''), u.redeem.status === 'active' ? 'info' : 'off')
        : '<span class="muted">—</span>';
      h += '<tr class="wclick" data-key="' + esc(u.key || '') + '" onclick="wOpenUser(this)">'
        + '<td>' + nameCell + '</td>'
        + '<td><span class="mono">' + esc(u.short || '') + '</span>' + (u.type === 'ip' ? ' ' + wTag('IP', 'off') : '') + '</td>'
        + '<td>' + ipCell + '</td>'
        + '<td>' + platCell + '</td>'
        + '<td>' + wTime(u.lastSeen) + '</td>'
        + '<td>' + wNum(u.reqs || 0) + ' / ' + wNum(u.msgsTotal || 0) + ' / ' + wNum(u.sentToday || 0) + '</td>'
        + '<td>' + redeemCell + '</td>'
        + '<td>' + wNum(u.bondCount || 0) + '</td>'
        + '<td>' + (u.note ? '<span title="' + esc(u.note) + '">' + esc(trunc(u.note, 16)) + '</span>' : '<span class="muted">—</span>') + '</td>'
        + '<td><button class="btn ghost" data-key="' + esc(u.key || '') + '" onclick="event.stopPropagation();wOpenUser(this)">详情</button></td>'
        + '</tr>';
    }
    h += '</table></div>' + wPager('users', st.total, st.offset, st.limit);
    box.innerHTML = h;
  }).catch(function(e){
    if (wState.tab !== 'users') return;
    var box = $('wUsersList');
    if (box) box.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}

/* ---------- 用户详情 ---------- */
function wOpenUser(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  wOpenUserByKey(key);
}
function wOpenUserByKey(key){
  if (!key) return;
  wState.userDetailKey = key;
  wModalLoading('用户档案');
  api('/weather/users/detail?key=' + encodeURIComponent(key)).then(function(d){
    if (wState.userDetailKey !== key) return;
    if (d && d.type === 'ip') wRenderIpDetail(d, key);
    else wRenderUserDetail(d || {}, key);
  }).catch(function(e){
    wModalOpen(wModalHead('用户档案') + '<div class="empty">加载失败：' + esc(e.message || e) + '</div><div class="actions mt"><button class="btn ghost" onclick="wModalClose()">关闭</button></div>');
  });
}
function wReloadUserDetail(key){
  wOpenUserByKey(key);
  if (wState.tab === 'users' && $('wUsersList')) wFetchUsers();
}
function wRenderUserDetail(d, key){
  var p = d.profile || {};
  var bonds = Array.isArray(d.bonds) ? d.bonds : [];
  var related = Array.isArray(d.related) ? d.related : [];
  var rd = d.redeemDetail || null;
  var now = Date.now();
  var k = p.id || key;
  var h = wModalHead('用户档案 · ' + (p.nickname || p.short || key));
  h += '<div class="wrow" style="margin-bottom:8px">';
  if (p.muteUntil && p.muteUntil > now) h += wTag('禁言至 ' + wTime(p.muteUntil), 'warn');
  if (p.noBondUntil && p.noBondUntil > now) h += wTag('禁止建关系至 ' + wTime(p.noBondUntil), 'warn');
  if (p.banDevice) h += wTag('设备封禁', 'danger');
  if ((Number(p.riskScore) || 0) >= 3) h += wTag('风险分 ' + p.riskScore, 'danger');
  if (p.redeem && p.redeem.status === 'active') h += wTag('已兑换 ' + (p.redeem.plan || ''), 'info');
  h += '<button class="btn ghost" data-key="' + esc(k) + '" onclick="wExportUserZip(this)">导出聊天 ZIP</button>';
  h += '</div>';

  h += '<div class="wkv">';
  h += wKv('昵称', esc(p.nickname || '—'));
  h += wKv('设备短码', esc(p.short || '—'));
  h += wKv('设备 Key', '<span class="mono">' + esc(k) + '</span>');
  h += wKv('首次出现', wTime(p.firstSeen));
  h += wKv('最近出现', wTime(p.lastSeen));
  h += wKv('平台 / 系统 / 版本', esc([p.platform, p.os, p.appVersion].filter(Boolean).join(' · ') || '—'));
  h += wKv('设备型号', esc(p.device || '—'));
  h += wKv('UA', esc(p.ua || '—'));
  h += wKv('请求次数', wNum(p.reqs || 0));
  h += wKv('消息总数', wNum(p.msgsTotal || 0));
  h += wKv('今日已发', wNum(p.sentToday || 0) + (p.sentDay ? '（' + esc(p.sentDay) + '）' : ''));
  h += wKv('兑换状态', p.redeem
    ? (esc(wRedeemLabel(p.redeem.status)) + ' · 尾号 ' + esc(p.redeem.tail || '—') + ' · 方案 ' + esc(p.redeem.plan || '—') + ' · ' + wTime(p.redeem.at))
    : '未兑换');
  h += wKv('风控分', esc(String(p.riskScore || 0)));
  h += wKv('免打扰 / 禁言', p.muteUntil && p.muteUntil > now ? ('禁言至 ' + wTime(p.muteUntil)) : '正常');
  h += wKv('禁止建关系', p.noBondUntil && p.noBondUntil > now ? ('至 ' + wTime(p.noBondUntil)) : '正常');
  h += wKv('设备封禁', p.banDevice ? '已封禁' : '正常');
  h += wKv('活跃日期', esc((Array.isArray(p.days) && p.days.length) ? p.days.join('、') : '—'));
  h += '</div>';

  if (rd) {
    h += '<div class="wsec"><h4>兑换码详情</h4><div class="wkv">'
      + wKv('方案', esc(rd.plan || '—'))
      + wKv('状态', esc(wCodeStateLabel(rd.state || '—')))
      + wKv('尾号', esc(rd.codeTail || '—'))
      + wKv('渠道', esc(rd.channel || '—'))
      + wKv('创建时间', wTime(rd.createdAt))
      + wKv('核销时间', wTime(rd.usedAt))
      + wKv('核销设备', '<span class="mono">' + esc(String(rd.usedBy || '—').slice(0, 10)) + '</span>')
      + wKv('核销 IP', '<span class="mono">' + esc(rd.usedIp || '—') + '</span>')
      + wKv('备注', esc(rd.note || '—'))
      + '</div></div>';
  }

  var acts = p.actions || {};
  var actKeys = Object.keys(acts);
  var actHtml = '—';
  if (actKeys.length) {
    var parts = [];
    for (var ai=0;ai<actKeys.length;ai++) parts.push(esc(actKeys[ai]) + ' × ' + wNum(acts[actKeys[ai]]));
    actHtml = parts.join(' · ');
  }
  h += '<div class="wsec"><h4>请求动作统计</h4><div class="wsub" style="font-size:13px;color:var(--text)">' + actHtml + '</div></div>';

  var risks = Array.isArray(p.riskEvents) ? p.riskEvents : [];
  if (risks.length) {
    h += '<div class="wsec"><h4>风控事件（' + risks.length + '）</h4><div class="wscroll">';
    for (var ri=0;ri<risks.length;ri++){
      var ev = risks[ri] || {};
      h += '<div class="wmsg"><div class="meta"><span>' + wTime(ev.t) + '</span><span>' + esc(ev.type || '') + '</span></div>' + esc(ev.detail || '') + '</div>';
    }
    h += '</div></div>';
  }

  var inbox = Array.isArray(p.inbox) ? p.inbox : [];
  if (inbox.length) {
    h += '<div class="wsec"><h4>定向消息记录（' + inbox.length + '）</h4><div class="wscroll">';
    for (var ii=0;ii<inbox.length;ii++){
      var ib = inbox[ii] || {};
      h += '<div class="wmsg"><div class="meta"><span>' + wTime(ib.at) + '</span></div>' + esc(ib.text || '') + '</div>';
    }
    h += '</div></div>';
  }

  var ips = Array.isArray(p.ips) ? p.ips : [];
  h += '<div class="wsec"><h4>IP 历史（' + ips.length + '）</h4>';
  if (!ips.length) h += '<div class="wsub">暂无记录</div>';
  else {
    h += '<div class="table-wrap"><table class="wtable narrow"><tr><th>IP</th><th>归属地</th><th>次数</th><th>最近时间</th></tr>';
    for (var ipi=0;ipi<ips.length;ipi++){
      var ipx = ips[ipi] || {};
      var geo = [ipx.country, ipx.region, ipx.city, ipx.isp].filter(Boolean).join(' ');
      h += '<tr><td class="mono">' + esc(ipx.ip || '—') + '</td><td>' + esc(geo || '—') + '</td><td>' + wNum(ipx.count || 0) + '</td><td>' + wTime(ipx.at) + '</td></tr>';
    }
    h += '</table></div>';
  }
  h += '</div>';

  h += '<div class="wsec"><h4>关联账号（' + related.length + '）</h4>';
  if (!related.length) h += '<div class="wsub">无</div>';
  else {
    h += '<div class="table-wrap"><table class="wtable narrow"><tr><th>短码</th><th>平台</th><th>最近活跃</th><th>关联方式</th><th>备注</th><th>操作</th></tr>';
    for (var rj=0;rj<related.length;rj++){
      var rl = related[rj] || {};
      h += '<tr><td class="mono">' + esc(rl.short || '') + '</td><td>' + esc(wPlatformLabel(rl.platform)) + '</td><td>' + wTime(rl.lastSeen) + '</td><td>' + esc(rl.via || '—') + '</td><td>' + esc(rl.note || '—') + '</td>'
        + '<td><button class="btn ghost" data-key="' + esc(rl.key || '') + '" onclick="wOpenUser(this)">查看</button></td></tr>';
    }
    h += '</table></div>';
  }
  h += '</div>';

  h += '<div class="wsec"><h4>好友关系（' + bonds.length + '）</h4>';
  if (!bonds.length) h += '<div class="wsub">无</div>';
  else {
    h += '<div class="table-wrap"><table class="wtable"><tr><th>双方</th><th>状态</th><th>消息数</th><th>最近消息</th><th>备注</th><th>操作</th></tr>';
    for (var bi=0;bi<bonds.length;bi++){
      var bd = bonds[bi] || {};
      var who = esc(bd.hostName || '—') + ' ↔ ' + esc(bd.guestName || bd.pendingName || '—') + ' ' + wTag(bd.myRole || '—', 'off');
      var remark = (bd.hostRemark || bd.guestRemark)
        ? ('<div class="wsub">host 备注：' + esc(bd.hostRemark || '—') + '</div><div class="wsub">guest 备注：' + esc(bd.guestRemark || '—') + '</div>')
        : '<span class="muted">—</span>';
      h += '<tr><td>' + who + '<div class="wsub mono">' + esc(bd.id || '') + '</div></td>'
        + '<td>' + wBondStatusTag(bd.status) + (bd.unlimited ? ' ' + wTag('长期', 'info') : '') + '</td>'
        + '<td>' + wNum(bd.msgCount || 0) + '</td>'
        + '<td>' + wTime(bd.lastMessageAt || bd.createdAt) + '</td>'
        + '<td>' + remark + '</td>'
        + '<td><button class="btn ghost" data-id="' + esc(bd.id || '') + '" data-back="' + esc(k) + '" onclick="wOpenBondEl(this)">详情</button></td></tr>';
    }
    h += '</table></div>';
  }
  h += '</div>';

  h += '<div class="wsec"><h4>管理员备注</h4>'
    + '<textarea id="wUserNote" rows="2" maxlength="300" placeholder="备注（最多 300 字）">' + esc(p.note || '') + '</textarea>'
    + '<div class="wrow" style="margin-top:8px"><button class="btn" data-key="' + esc(k) + '" onclick="wSaveUserNote(this)">保存备注</button></div></div>';

  h += '<div class="wsec"><h4>定向消息</h4>'
    + '<textarea id="wUserMsg" rows="2" maxlength="500" placeholder="消息内容（最多 500 字）"></textarea>'
    + '<div class="wrow" style="margin-top:8px"><button class="btn" data-key="' + esc(k) + '" onclick="wSendUserMsg(this)">发送</button></div></div>';

  h += '<div class="wsec"><h4>限制操作</h4><div class="wrow">'
    + '<input id="wMuteMin" type="number" min="1" max="525600" value="60" style="width:100px" title="禁言分钟数">'
    + '<button class="btn" data-key="' + esc(k) + '" onclick="wUserFlag(this, 1)">临时禁言</button>'
    + '<input id="wNoBondMin" type="number" min="1" max="525600" value="60" style="width:100px" title="禁止建关系分钟数">'
    + '<button class="btn" data-key="' + esc(k) + '" onclick="wUserFlag(this, 2)">禁止建关系</button>'
    + '</div><div class="wrow" style="margin-top:8px">'
    + '<button class="btn" data-key="' + esc(k) + '" onclick="wUserUnflag(this)">解除禁言与禁止建关系</button>'
    + '<button class="btn ghost" data-key="' + esc(k) + '" onclick="wUserClearRisk(this)">清零风控分</button>'
    + (p.banDevice ? '<button class="btn" data-key="' + esc(k) + '" onclick="wUserUnbanDevice(this)">解除设备封禁</button>' : '')
    + '</div></div>';

  h += '<div class="wsec"><h4>危险操作</h4><div class="wrow">'
    + '<button class="btn danger" data-key="' + esc(k) + '" data-short="' + esc(p.short || '') + '" onclick="wDeleteUser(this)">删除档案及全部数据</button>'
    + '</div></div>';

  wModalOpen(h);
}
function wRenderIpDetail(d, key){
  var a = d.activeIp || {};
  var users = Array.isArray(d.users) ? d.users : [];
  var ip = d.ip || key.slice(3);
  var h = wModalHead('IP 档案 · ' + ip);
  h += '<div class="wkv">';
  h += wKv('IP', '<span class="mono">' + esc(ip) + '</span>');
  h += wKv('归属地', esc([a.country, a.region, a.city, a.isp].filter(Boolean).join(' ') || '—'));
  h += wKv('请求次数', wNum(a.count || 0));
  h += wKv('首次出现', wTime(a.firstSeen));
  h += wKv('最近出现', wTime(a.lastSeen));
  h += '</div>';
  h += '<div class="wsec"><h4>关联用户（' + users.length + '）</h4>';
  if (!users.length) h += '<div class="wsub">无</div>';
  else {
    h += '<div class="table-wrap"><table class="wtable narrow"><tr><th>短码</th><th>平台</th><th>最近活跃</th><th>备注</th><th>操作</th></tr>';
    for (var i=0;i<users.length;i++){
      var u = users[i] || {};
      h += '<tr><td class="mono">' + esc(u.short || '') + '</td><td>' + esc(wPlatformLabel(u.platform)) + '</td><td>' + wTime(u.lastSeen) + '</td><td>' + esc(u.note || '—') + '</td>'
        + '<td><button class="btn ghost" data-key="' + esc(u.key || '') + '" onclick="wOpenUser(this)">查看</button></td></tr>';
    }
    h += '</table></div>';
  }
  h += '</div>';
  h += '<div class="wsec"><h4>IP 备注</h4>'
    + '<textarea id="wUserNote" rows="2" maxlength="300" placeholder="备注（最多 300 字）">' + esc(d.note || '') + '</textarea>'
    + '<div class="wrow" style="margin-top:8px">'
    + '<button class="btn" data-key="' + esc(key) + '" onclick="wSaveUserNote(this)">保存备注</button>'
    + '<button class="btn danger" data-ip="' + esc(ip) + '" onclick="wBanIpFromDetail(this)">封禁该 IP</button>'
    + '</div></div>';
  wModalOpen(h);
}
function wSaveUserNote(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  var note = wVal('wUserNote').trim();
  api('/weather/users/note', { method:'POST', body:{ key: key, note: note } }).then(function(){
    toast('备注已保存');
    wReloadUserDetail(key);
  }).catch(function(e){ toast('保存失败：' + (e.message || e), true); });
}
function wSendUserMsg(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  var text = wVal('wUserMsg').trim();
  if (!text) { toast('请输入消息内容', true); return; }
  api('/weather/users/message', { method:'POST', body:{ key: key, text: text } }).then(function(){
    toast('消息已发送');
    wReloadUserDetail(key);
  }).catch(function(e){ toast('发送失败：' + (e.message || e), true); });
}
function wUserFlag(el, mode){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  var minutes = Number(wVal(mode === 2 ? 'wNoBondMin' : 'wMuteMin')) || 0;
  if (minutes <= 0) { toast('请输入分钟数', true); return; }
  var body = { key: key };
  if (mode === 2) body.noBondMinutes = minutes;
  else body.muteMinutes = minutes;
  api('/weather/users/flag', { method:'POST', body: body }).then(function(){
    toast(mode === 2 ? ('已禁止建关系 ' + minutes + ' 分钟') : ('已禁言 ' + minutes + ' 分钟'));
    wReloadUserDetail(key);
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}
function wUserUnflag(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  api('/weather/users/flag', { method:'POST', body:{ key: key, muteMinutes: 0, noBondMinutes: 0 } }).then(function(){
    toast('已解除限制');
    wReloadUserDetail(key);
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}
function wUserClearRisk(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  if (!confirm('清零该用户的风控分与风控事件？')) return;
  api('/weather/users/flag', { method:'POST', body:{ key: key, clearRisk: true } }).then(function(){
    toast('风控分已清零');
    wReloadUserDetail(key);
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}
function wUserUnbanDevice(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  if (!confirm('解除该设备的封禁？')) return;
  api('/weather/devices/unban', { method:'POST', body:{ devHash: key } }).then(function(){
    toast('设备已解封');
    wReloadUserDetail(key);
    if (wState.tab === 'risk') wLoadRisk();
  }).catch(function(e){ toast('解封失败：' + (e.message || e), true); });
}
function wExportUserZip(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  if (!key) return;
  wDownload('/weather/export/user-zip', { method:'POST', body:{ key: key }, fallbackName: 'APEXON_user_chats.zip' })
    .then(function(){ toast('导出已开始下载'); })
    .catch(function(e){ toast('导出失败：' + (e.message || e), true); });
}
function wDeleteUser(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  var short = (el && el.getAttribute) ? (el.getAttribute('data-short') || '') : '';
  if (!key) return;
  if (!confirm('确定删除用户 ' + (short || key) + ' 的档案、全部好友关系与聊天记录？此操作不可恢复。')) return;
  api('/weather/users/delete', { method:'POST', body:{ key: key, confirm: 'DELETE' } }).then(function(d){
    toast('已删除，清理关系 ' + ((d && d.purgedBonds) || 0) + ' 个');
    wState.userDetailKey = '';
    wModalClose();
    if (wState.tab === 'users' && $('wUsersList')) wFetchUsers();
  }).catch(function(e){ toast('删除失败：' + (e.message || e), true); });
}
function wBanIpFromDetail(el){
  var ip = (el && el.getAttribute) ? (el.getAttribute('data-ip') || '') : '';
  if (!ip) return;
  if (!confirm('确定封禁 IP ' + ip + ' ？')) return;
  api('/weather/ips/ban', { method:'POST', body:{ ip: ip, reason: 'manual', ttlHours: 0 } }).then(function(){
    toast('已封禁 ' + ip);
    wModalClose();
    if (wState.tab === 'risk') wLoadRisk();
  }).catch(function(e){ toast('封禁失败：' + (e.message || e), true); });
}

/* ---------- 页签 3：兑换码 ---------- */
function wCopy(el){
  var text = (el && el.getAttribute && el.getAttribute('data-code')) || '';
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
  } catch (e) { /* ignore */ }
  toast('已复制', false);
}
function wLoadCodes(){
  wRenderCodesShell();
  wFetchCodes();
  wFetchChannels();
}
function wRenderCodesShell(){
  var box = wTabBox();
  if (!box) return;
  var st = wState.codes;
  var h = '';
  h += '<div class="wcard"><h3>生成兑换码</h3><div class="wform">'
    + '<label class="wfield">数量（1-100）<input id="wGenCount" type="number" min="1" max="100" value="1"></label>'
    + '<label class="wfield">方案<select id="wGenPlan">' + wOptions(['chat_unlimited'], 'chat_unlimited') + '</select></label>'
    + '<label class="wfield">有效期（天）<input id="wGenTtl" type="number" min="1" max="3650" value="30"></label>'
    + '<label class="wfield">渠道<input id="wGenChannel" maxlength="32" placeholder="可选"></label>'
    + '<label class="wfield">备注<input id="wGenNote" maxlength="128" placeholder="可选"></label>'
    + '<div class="wrow"><button class="btn primary" onclick="wGenCodes()">生成</button></div>'
    + '</div><div id="wGenOut" class="wsub" style="margin-top:10px;font-size:13px;line-height:1.9">' + (st.lastGen || '') + '</div></div>';
  h += '<div class="wcard"><h3>兑换码列表</h3><div class="wrow" style="margin-bottom:10px">'
    + '<input id="wCodesQ" class="user-search" placeholder="搜索尾号 / 备注 / 渠道 / 核销设备 / IP" value="' + esc(st.q) + '">'
    + '<select id="wCodesStatus"><option value="">全部状态</option>' + wOptions(['unused','used','expired','revoked'], st.status, wCodeStateLabel) + '</select>'
    + '<select id="wCodesChannel"><option value="">全部渠道</option>' + wOptions(st.channels.map(function(x){ return x.channel || ''; }).filter(Boolean), st.channel) + '</select>'
    + '<select id="wCodesLimit" title="每页条数">' + wOptions(['20','50','100','200'], String(st.limit), function(v){ return v + ' 条/页'; }) + '</select>'
    + '<button class="btn" onclick="wCodesSearch()">搜索</button>'
    + '<button class="btn ghost" onclick="wCodesReset()">重置</button>'
    + '<button class="btn ghost" onclick="wLoadCodes()">刷新</button>'
    + '</div><div id="wCodesList"><p class="muted">加载中…</p></div></div>';
  h += '<div class="wcard"><h3>渠道统计</h3><div id="wChannelsBox"><p class="muted">加载中…</p></div></div>';
  box.innerHTML = h;
  var inp = $('wCodesQ');
  if (inp) inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') wCodesSearch(); });
}
function wCodesSearch(){
  var st = wState.codes;
  st.q = wVal('wCodesQ').trim();
  st.status = wVal('wCodesStatus');
  st.channel = wVal('wCodesChannel');
  st.limit = Number(wVal('wCodesLimit')) || 50;
  st.offset = 0;
  wRenderCodesShell();
  wFetchCodes();
}
function wCodesReset(){
  wState.codes.q = '';
  wState.codes.status = '';
  wState.codes.channel = '';
  wState.codes.limit = 50;
  wState.codes.offset = 0;
  wRenderCodesShell();
  wFetchCodes();
}
function wGenCodes(){
  var count = wIntVal('wGenCount', 1);
  var ttl = wIntVal('wGenTtl', 30);
  var plan = wVal('wGenPlan') || 'chat_unlimited';
  var channel = wVal('wGenChannel').trim();
  var note = wVal('wGenNote').trim();
  var out = $('wGenOut');
  if (out) out.textContent = '生成中…';
  api('/weather/codes', { method:'POST', body:{ count: count, ttlDays: ttl, plan: plan, channel: channel, note: note } }).then(function(d){
    var list = (d && d.codes) || [];
    if (!list.length) {
      wState.codes.lastGen = '没有返回兑换码';
      var o0 = $('wGenOut');
      if (o0) o0.textContent = '没有返回兑换码';
      return;
    }
    var parts = [];
    for (var i=0;i<list.length;i++){
      var code = String((list[i] && list[i].code) || '');
      parts.push('<code class="mono" style="cursor:pointer" data-code="' + esc(code) + '" onclick="wCopy(this)">' + esc(code) + '</code>');
    }
    wState.codes.lastGen = '已生成（点击复制）：<br>' + parts.join('<br>');
    var o = $('wGenOut');
    if (o) o.innerHTML = wState.codes.lastGen;
    toast('已生成 ' + list.length + ' 个兑换码');
    wState.codes.offset = 0;
    wFetchCodes();
    wFetchChannels();
  }).catch(function(e){
    toast('生成失败：' + (e.message || e), true);
    var o2 = $('wGenOut');
    if (o2) o2.textContent = '生成失败：' + (e.message || e);
  });
}
function wFetchCodes(){
  var st = wState.codes;
  var lb = $('wCodesList');
  if (!lb) return;
  lb.innerHTML = '<p class="muted">加载中…</p>';
  var url = '/weather/codes?status=' + encodeURIComponent(st.status) + '&channel=' + encodeURIComponent(st.channel)
    + '&query=' + encodeURIComponent(st.q) + '&limit=' + st.limit + '&offset=' + st.offset;
  api(url).then(function(d){
    if (wState.tab !== 'codes') return;
    var box = $('wCodesList');
    if (!box) return;
    st.total = Number(d && d.total) || 0;
    var sum = (d && d.summary) || {};
    var items = (d && d.items) || [];
    var h = '<div class="wrow" style="margin-bottom:8px">'
      + wTag('全部 ' + wNum(sum.total || 0), 'off')
      + wTag('未使用 ' + wNum(sum.unused || 0), 'ok')
      + wTag('已使用 ' + wNum(sum.used || 0), 'info')
      + wTag('已过期 ' + wNum(sum.expired || 0), 'warn')
      + wTag('已撤销 ' + wNum(sum.revoked || 0), 'danger')
      + '</div>';
    h += '<div class="table-wrap"><table class="wtable wide"><tr><th>码尾号</th><th>状态</th><th>方案</th><th>创建时间</th><th>核销时间 / 设备</th><th>备注 / 渠道</th><th>操作</th></tr>';
    if (!items.length) h += '<tr><td colspan="7" class="muted">暂无兑换码</td></tr>';
    for (var i=0;i<items.length;i++){
      var c = items[i] || {};
      var tail = c.codeTail || '----';
      var codeHtml = c.code
        ? '<code class="mono" style="cursor:pointer" data-code="' + esc(c.code) + '" onclick="wCopy(this)" title="点击复制完整码">' + esc(c.code) + '</code>'
        : '<span class="mono">' + esc(tail) + '</span>';
      var usedCell = c.used
        ? (wTime(c.usedAt) + '<div class="wsub mono">' + esc(String(c.usedBy || '').slice(0, 10) || '—') + (c.usedIp ? ' · ' + esc(c.usedIp) : '') + '</div>')
        : '<span class="muted">—</span>';
      var noteCell = (c.note ? esc(c.note) : '<span class="muted">—</span>') + (c.channel ? '<div class="wsub">渠道：' + esc(c.channel) + '</div>' : '');
      var ops = '';
      if (!c.revoked) ops += '<button class="btn danger" data-hash="' + esc(c.hash || '') + '" data-tail="' + esc(tail) + '" onclick="wRevokeCode(this)">撤销</button>';
      ops += '<button class="btn ghost" data-hash="' + esc(c.hash || '') + '" data-note="' + esc(c.note || '') + '" data-channel="' + esc(c.channel || '') + '" onclick="wEditCodeNote(this)">编辑备注</button>';
      h += '<tr><td>' + codeHtml + '</td><td>' + wCodeStateTag(c.state) + '</td><td>' + esc(c.plan || '—') + '</td><td>' + wTime(c.createdAt) + '</td><td>' + usedCell + '</td><td>' + noteCell + '</td>'
        + '<td><div class="actions">' + ops + '</div></td></tr>';
    }
    h += '</table></div>' + wPager('codes', st.total, st.offset, st.limit);
    box.innerHTML = h;
  }).catch(function(e){
    if (wState.tab !== 'codes') return;
    var box = $('wCodesList');
    if (box) box.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wFetchChannels(){
  api('/weather/codes/channels').then(function(d){
    if (wState.tab !== 'codes') return;
    var items = (d && d.items) || [];
    wState.codes.channels = items;
    wFillChannelSelect();
    var box = $('wChannelsBox');
    if (!box) return;
    var h = '<div class="table-wrap"><table class="wtable"><tr><th>渠道</th><th>总数</th><th>未使用</th><th>已使用</th><th>已过期</th><th>已撤销</th><th>核销率</th><th>核销人数</th></tr>';
    if (!items.length) h += '<tr><td colspan="8" class="muted">暂无数据</td></tr>';
    for (var i=0;i<items.length;i++){
      var c = items[i] || {};
      h += '<tr><td>' + esc(c.channel || '默认渠道') + '</td><td>' + wNum(c.total || 0) + '</td><td>' + wNum(c.unused || 0) + '</td><td>' + wNum(c.used || 0) + '</td><td>' + wNum(c.expired || 0) + '</td><td>' + wNum(c.revoked || 0) + '</td><td>' + esc(String(c.rate || 0)) + '%</td><td>' + wNum(c.redeemUsers || 0) + '</td></tr>';
    }
    h += '</table></div>';
    box.innerHTML = h;
  }).catch(function(e){
    var box = $('wChannelsBox');
    if (box) box.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wFillChannelSelect(){
  var sel = $('wCodesChannel');
  if (!sel) return;
  var st = wState.codes;
  var names = [];
  for (var i=0;i<st.channels.length;i++){
    var ch = (st.channels[i] && st.channels[i].channel) || '';
    if (ch && names.indexOf(ch) < 0) names.push(ch);
  }
  if (st.channel && names.indexOf(st.channel) < 0) names.push(st.channel);
  var cur = st.channel || sel.value || '';
  sel.innerHTML = '<option value="">全部渠道</option>' + wOptions(names, cur);
}
function wRevokeCode(el){
  var hash = (el && el.getAttribute) ? (el.getAttribute('data-hash') || '') : '';
  var tail = (el && el.getAttribute) ? (el.getAttribute('data-tail') || '') : '';
  if (!hash) return;
  if (!confirm('确定撤销兑换码 ' + tail + ' ？撤销后无法再核销。')) return;
  api('/weather/codes/revoke', { method:'POST', body:{ hash: hash } }).then(function(){
    toast('已撤销');
    wFetchCodes();
    wFetchChannels();
  }).catch(function(e){ toast('撤销失败：' + (e.message || e), true); });
}
function wEditCodeNote(el){
  var hash = (el && el.getAttribute) ? (el.getAttribute('data-hash') || '') : '';
  var curNote = (el && el.getAttribute) ? (el.getAttribute('data-note') || '') : '';
  var curChannel = (el && el.getAttribute) ? (el.getAttribute('data-channel') || '') : '';
  if (!hash) return;
  var note = prompt('备注（最多 128 字）', curNote);
  if (note === null) return;
  var channel = prompt('渠道（可选，最多 32 字）', curChannel);
  if (channel === null) return;
  api('/weather/codes/note', { method:'POST', body:{ hash: hash, note: note.trim(), channel: channel.trim() } }).then(function(){
    toast('已保存');
    wFetchCodes();
    wFetchChannels();
  }).catch(function(e){ toast('保存失败：' + (e.message || e), true); });
}

/* ---------- 页签 4：聊天与会话 ---------- */
function wLoadChats(){
  wRenderChatsShell();
  wFetchBonds();
}
function wRenderChatsShell(){
  var box = wTabBox();
  if (!box) return;
  var st = wState.chats;
  var ss = wState.search;
  var h = '';
  h += '<div class="wcard"><h3>关系列表</h3><div class="wrow" style="margin-bottom:10px">'
    + '<input id="wBondsQ" class="user-search" placeholder="搜索关系 ID / 双方称呼 / 城市 / 设备短码" value="' + esc(st.q) + '">'
    + '<select id="wBondsStatus"><option value="">全部状态</option>' + wOptions(['active','waiting','revoked','expired'], st.status, wBondStatusLabel) + '</select>'
    + '<select id="wBondsLimit" title="每页条数">' + wOptions(['20','50','100','200'], String(st.limit), function(v){ return v + ' 条/页'; }) + '</select>'
    + '<button class="btn" onclick="wBondsSearch()">搜索</button>'
    + '<button class="btn ghost" onclick="wBondsReset()">重置</button>'
    + '<button class="btn ghost" onclick="wLoadChats()">刷新</button>'
    + '</div><div id="wBondsList"><p class="muted">加载中…</p></div></div>';
  h += '<div class="wcard"><h3>聊天全文搜索</h3><div class="wrow" style="margin-bottom:10px">'
    + '<input id="wSearchQ" class="user-search" placeholder="关键词（消息内容 / 双方称呼 / 关系 ID）" value="' + esc(ss.q) + '">'
    + '<label class="wfield">起始日期<input id="wSearchFrom" type="date" value="' + esc(ss.from) + '"></label>'
    + '<label class="wfield">结束日期<input id="wSearchTo" type="date" value="' + esc(ss.to) + '"></label>'
    + '<label class="wcheck"><input id="wSearchRecalled" type="checkbox"' + (ss.includeRecalled ? ' checked' : '') + '> 含撤回</label>'
    + '<button class="btn" onclick="wRunSearch()">搜索</button>'
    + '<button class="btn ghost" onclick="wResetSearch()">清空</button>'
    + '</div><div id="wSearchList">' + wSearchResultHtml() + '</div></div>';
  h += '<div class="wcard"><h3>导出与归档</h3><div class="wrow">'
    + '<button class="btn" onclick="wExportAllZip()">导出全部聊天 ZIP</button>'
    + '<button class="btn" onclick="wRunMigrate()">迁移历史归档</button>'
    + '</div></div>';
  box.innerHTML = h;
  var q = $('wBondsQ');
  if (q) q.addEventListener('keydown', function(e){ if (e.key === 'Enter') wBondsSearch(); });
  var sq = $('wSearchQ');
  if (sq) sq.addEventListener('keydown', function(e){ if (e.key === 'Enter') wRunSearch(); });
}
function wBondsSearch(){
  var st = wState.chats;
  st.q = wVal('wBondsQ').trim();
  st.status = wVal('wBondsStatus');
  st.limit = Number(wVal('wBondsLimit')) || 50;
  st.offset = 0;
  wRenderChatsShell();
  wFetchBonds();
}
function wBondsReset(){
  wState.chats.q = '';
  wState.chats.status = '';
  wState.chats.limit = 50;
  wState.chats.offset = 0;
  wRenderChatsShell();
  wFetchBonds();
}
function wFetchBonds(){
  var st = wState.chats;
  var lb = $('wBondsList');
  if (!lb) return;
  lb.innerHTML = '<p class="muted">加载中…</p>';
  var url = '/weather/bonds?status=' + encodeURIComponent(st.status) + '&query=' + encodeURIComponent(st.q)
    + '&limit=' + st.limit + '&offset=' + st.offset;
  api(url).then(function(d){
    if (wState.tab !== 'chats') return;
    var box = $('wBondsList');
    if (!box) return;
    st.total = Number(d && d.total) || 0;
    var items = (d && d.items) || [];
    var h = '<div class="table-wrap"><table class="wtable wide"><tr><th>关系 ID</th><th>双方</th><th>状态</th><th>消息数</th><th>最近消息</th><th>备注</th><th>操作</th></tr>';
    if (!items.length) h += '<tr><td colspan="7" class="muted">暂无关系</td></tr>';
    for (var i=0;i<items.length;i++){
      var b = items[i] || {};
      var who = esc(b.hostName || '—') + ' ↔ ' + esc(b.guestName || b.pendingName || '—')
        + '<div class="wsub">host ' + esc(b.hostCity || '—') + ' · <span class="mono">' + esc(b.hostDev || '—') + '</span> ｜ guest ' + esc(b.guestCity || '—') + ' · <span class="mono">' + esc(b.guestDev || '—') + '</span></div>';
      var remark = (b.hostRemark || b.guestRemark)
        ? ('<div class="wsub">host 备注：' + esc(b.hostRemark || '—') + '</div><div class="wsub">guest 备注：' + esc(b.guestRemark || '—') + '</div>')
        : '<span class="muted">—</span>';
      h += '<tr><td class="mono">' + esc(b.id || '') + '</td>'
        + '<td>' + who + '</td>'
        + '<td>' + wBondStatusTag(b.status) + (b.unlimited ? ' ' + wTag('长期', 'info') : '') + '</td>'
        + '<td>' + wNum(b.msgCount || 0) + '</td>'
        + '<td>' + wTime(b.lastMessageAt || b.createdAt) + '</td>'
        + '<td>' + remark + '</td>'
        + '<td><div class="actions">'
        + '<button class="btn ghost" data-id="' + esc(b.id || '') + '" onclick="wOpenBondEl(this)">详情</button>'
        + '<button class="btn ghost" data-id="' + esc(b.id || '') + '" onclick="wExportBondTxt(this)">导出 TXT</button>'
        + '<button class="btn ghost" data-id="' + esc(b.id || '') + '" onclick="wClearBondEl(this)">清空</button>'
        + '<button class="btn danger" data-id="' + esc(b.id || '') + '" onclick="wDropBondEl(this)">解除</button>'
        + '<button class="btn danger" data-id="' + esc(b.id || '') + '" onclick="wDeleteBondEl(this)">删除</button>'
        + '</div></td></tr>';
    }
    h += '</table></div>' + wPager('chats', st.total, st.offset, st.limit);
    box.innerHTML = h;
  }).catch(function(e){
    if (wState.tab !== 'chats') return;
    var box = $('wBondsList');
    if (box) box.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wOpenBondEl(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  var back = (el && el.getAttribute) ? (el.getAttribute('data-back') || '') : '';
  wOpenBond(id, back);
}
function wOpenBond(id, backKey){
  if (!id) return;
  wState.bondId = id;
  wState.bondBackKey = backKey || '';
  wModalLoading('关系详情');
  api('/weather/bonds/detail?id=' + encodeURIComponent(id) + '&limit=500').then(function(d){
    if (wState.bondId !== id) return;
    wRenderBondDetail(d || {}, id);
  }).catch(function(e){
    wModalOpen(wModalHead('关系详情') + '<div class="empty">加载失败：' + esc(e.message || e) + '</div><div class="actions mt"><button class="btn ghost" onclick="wModalClose()">关闭</button></div>');
  });
}
function wRenderBondDetail(d, id){
  var b = d.bond || {};
  var msgs = Array.isArray(d.messages) ? d.messages : [];
  var hp = d.hostProfile || null;
  var gp = d.guestProfile || null;
  var h = wModalHead('关系详情 · ' + (b.hostName || '—') + ' ↔ ' + (b.guestName || b.pendingName || '—'));
  h += '<div class="wrow" style="margin-bottom:8px">'
    + wBondStatusTag(b.status)
    + (b.unlimited ? wTag('长期有效', 'info') : '')
    + (b.blocked ? wTag('已拉黑：' + b.blocked, 'danger') : '')
    + (wState.bondBackKey ? '<button class="btn ghost" data-key="' + esc(wState.bondBackKey) + '" onclick="wBackToUser(this)">返回用户档案</button>' : '')
    + '</div>';
  h += '<div class="wkv">';
  h += wKv('关系 ID', '<span class="mono">' + esc(b.id || id) + '</span>');
  h += wKv('状态', esc(wBondStatusLabel(b.status)) + (b.unlimited ? ' · 长期有效' : (b.expiresAt ? ' · 到期 ' + wTime(b.expiresAt) : '')));
  h += wKv('host', esc(b.hostName || '—') + (b.hostCity ? ' · ' + esc(b.hostCity) : '') + (b.hostDev ? ' · <span class="mono">' + esc(b.hostDev) + '</span>' : ''));
  h += wKv('guest', esc(b.guestName || b.pendingName || '—') + (b.guestCity ? ' · ' + esc(b.guestCity) : '') + (b.guestDev ? ' · <span class="mono">' + esc(b.guestDev) + '</span>' : ''));
  h += wKv('host 备注', esc(b.hostRemark || '—'));
  h += wKv('guest 备注', esc(b.guestRemark || '—'));
  h += wKv('创建时间', wTime(b.createdAt));
  h += wKv('最近消息', wTime(b.lastMessageAt));
  h += wKv('消息数', wNum(b.msgCount || 0) + (b.msgTotalArchive ? ' · 归档 ' + wNum(b.msgTotalArchive) : ''));
  h += '</div>';

  if (hp || gp) {
    h += '<div class="wsec"><h4>双方档案</h4><div class="table-wrap"><table class="wtable"><tr><th>角色</th><th>短码</th><th>平台·系统·版本</th><th>最近 IP</th><th>兑换</th><th>备注</th><th>操作</th></tr>';
    var roles = [['host', hp], ['guest', gp]];
    for (var ri=0;ri<roles.length;ri++){
      var roleName = roles[ri][0];
      var pr = roles[ri][1];
      if (!pr) {
        h += '<tr><td>' + roleName + '</td><td colspan="6" class="muted">—</td></tr>';
        continue;
      }
      h += '<tr><td>' + roleName + '</td>'
        + '<td class="mono">' + esc(pr.short || '') + '</td>'
        + '<td>' + esc([pr.platform, pr.os, pr.appVersion].filter(Boolean).join(' · ') || '—') + '</td>'
        + '<td class="mono">' + esc(pr.lastIp || '—') + '</td>'
        + '<td>' + (pr.redeem && pr.redeem.status === 'active' ? '已兑换' : '未兑换') + '</td>'
        + '<td>' + esc(pr.note || '—') + '</td>'
        + '<td><button class="btn ghost" data-key="' + esc(pr.key || '') + '" onclick="wOpenUser(this)">档案</button></td></tr>';
    }
    h += '</table></div></div>';
  }

  h += '<div class="wsec"><h4>操作</h4><div class="wrow">'
    + '<button class="btn" data-id="' + esc(id) + '" onclick="wBondFlag(this, 1)">设为长期有效</button>'
    + '<button class="btn ghost" data-id="' + esc(id) + '" onclick="wBondFlag(this, 2)">取消长期</button>'
    + '<button class="btn ghost" data-id="' + esc(id) + '" onclick="wBondFlag(this, 3)">延期 30 天</button>'
    + '<button class="btn" data-id="' + esc(id) + '" onclick="wExportBondTxt(this)">导出会话 TXT</button>'
    + (hp && hp.key ? '<button class="btn" data-key="' + esc(hp.key) + '" onclick="wExportUserZip(this)">导出 host 用户 ZIP</button>' : '')
    + (gp && gp.key ? '<button class="btn" data-key="' + esc(gp.key) + '" onclick="wExportUserZip(this)">导出 guest 用户 ZIP</button>' : '')
    + '</div><div class="wrow" style="margin-top:8px">'
    + '<button class="btn" data-id="' + esc(id) + '" onclick="wClearBondEl(this)">清空消息</button>'
    + '<button class="btn danger" data-id="' + esc(id) + '" onclick="wDropBondEl(this)">解除关系</button>'
    + '<button class="btn danger" data-id="' + esc(id) + '" onclick="wDeleteBondEl(this)">永久删除</button>'
    + '</div></div>';

  h += '<div class="wsec"><h4>聊天记录（' + msgs.length + (d.hasMore ? ' / 共 ' + wNum(d.total || 0) : '') + '）</h4>';
  if (!msgs.length) h += '<div class="wsub">暂无消息</div>';
  else {
    h += '<div class="wscroll">';
    for (var i=0;i<msgs.length;i++){
      var m = msgs[i] || {};
      var sender = m.senderName || (m.role === 'host' ? (b.hostName || 'host') : (m.role === 'guest' ? (b.guestName || 'guest') : (m.role || '系统')));
      h += '<div class="wmsg' + (m.recalled ? ' recalled' : '') + '">'
        + '<div class="meta"><span>' + esc(sender) + '</span><span>' + esc(m.role || '') + '</span><span>' + wTime(m.createdAt) + '</span>'
        + (m.recalled ? wTag('已撤回', 'warn') + (m.recalledAt ? '<span>撤回于 ' + wTime(m.recalledAt) + '</span>' : '') : '')
        + (m.kind && m.kind !== 'text' ? wTag(m.kind, 'off') : '')
        + (!m.recalled && m.id ? '<button class="btn ghost" style="padding:2px 8px;font-size:11px" data-id="' + esc(id) + '" data-msg="' + esc(m.id) + '" onclick="wRecallMsg(this)">强制撤回</button>' : '')
        + '</div>'
        + (m.recalled ? '<span class="muted">（已撤回）</span>' : esc(m.body || ''))
        + '</div>';
    }
    h += '</div>';
  }
  h += '</div>';
  wModalOpen(h);
}
function wBackToUser(el){
  var key = (el && el.getAttribute) ? (el.getAttribute('data-key') || '') : '';
  wState.bondId = '';
  wState.bondBackKey = '';
  wOpenUserByKey(key);
}
function wAfterBondChange(id, closed){
  if (wState.tab === 'chats' && $('wBondsList')) wFetchBonds();
  if (closed) {
    if (wState.bondId === id) {
      wState.bondId = '';
      wState.bondBackKey = '';
      if (wState.tab === 'users' && wState.userDetailKey) wOpenUserByKey(wState.userDetailKey);
      else wModalClose();
    }
    return;
  }
  var m = $('wModal');
  if (wState.bondId === id && m && m.classList.contains('show')) wOpenBond(id, wState.bondBackKey);
  else if (wState.tab === 'users' && $('wUsersList')) wFetchUsers();
}
function wBondFlag(el, mode){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  var body = { id: id };
  if (mode === 1) body.unlimited = true;
  else if (mode === 2) body.unlimited = false;
  else body.extendDays = 30;
  api('/weather/bonds/flags', { method:'POST', body: body }).then(function(){
    toast(mode === 1 ? '已设为长期有效' : (mode === 2 ? '已取消长期' : '已延期 30 天'));
    wAfterBondChange(id, false);
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}
function wRecallMsg(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  var msgId = (el && el.getAttribute) ? (el.getAttribute('data-msg') || '') : '';
  if (!id || !msgId) return;
  if (!confirm('强制撤回这条消息？')) return;
  api('/weather/bonds/recall', { method:'POST', body:{ id: id, msgId: msgId } }).then(function(){
    toast('已撤回');
    wAfterBondChange(id, false);
  }).catch(function(e){ toast('撤回失败：' + (e.message || e), true); });
}
function wExportBondTxt(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  wDownload('/weather/export/chat-txt?id=' + encodeURIComponent(id), { fallbackName: 'chat.txt' })
    .then(function(){ toast('导出已开始下载'); })
    .catch(function(e){ toast('导出失败：' + (e.message || e), true); });
}
function wClearBondEl(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  if (!confirm('清空后双方界面将看不到这段对话（归档保留），确定？')) return;
  api('/weather/bonds/clear', { method:'POST', body:{ id: id } }).then(function(){
    toast('已清空');
    wAfterBondChange(id, false);
  }).catch(function(e){ toast('清空失败：' + (e.message || e), true); });
}
function wDropBondEl(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  if (!confirm('解除关系后不可恢复，确定？')) return;
  api('/weather/bonds/drop', { method:'POST', body:{ id: id } }).then(function(){
    toast('已解除');
    wAfterBondChange(id, false);
  }).catch(function(e){ toast('解除失败：' + (e.message || e), true); });
}
function wDeleteBondEl(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  if (!confirm('永久删除该关系及其全部聊天记录？此操作不可恢复。')) return;
  api('/weather/bonds/delete', { method:'POST', body:{ id: id } }).then(function(){
    toast('已永久删除');
    wAfterBondChange(id, true);
  }).catch(function(e){ toast('删除失败：' + (e.message || e), true); });
}
function wRunSearch(){
  var ss = wState.search;
  ss.q = wVal('wSearchQ').trim();
  ss.from = wVal('wSearchFrom');
  ss.to = wVal('wSearchTo');
  var chk = $('wSearchRecalled');
  ss.includeRecalled = !!(chk && chk.checked);
  if (!ss.q) { toast('请输入关键词', true); return; }
  var url = '/weather/chats/search?query=' + encodeURIComponent(ss.q) + '&limit=100';
  if (ss.includeRecalled) url += '&includeRecalled=1';
  if (ss.from) {
    var f = new Date(ss.from + 'T00:00:00').getTime();
    if (!isNaN(f)) url += '&fromTs=' + f;
  }
  if (ss.to) {
    var t = new Date(ss.to + 'T23:59:59').getTime();
    if (!isNaN(t)) url += '&toTs=' + t;
  }
  var box = $('wSearchList');
  if (box) box.innerHTML = '<p class="muted">搜索中…</p>';
  api(url).then(function(d){
    if (wState.tab !== 'chats') return;
    ss.items = (d && d.items) || [];
    ss.total = Number(d && d.total) || 0;
    ss.scanned = Number(d && d.scanned) || 0;
    var b2 = $('wSearchList');
    if (b2) b2.innerHTML = wSearchResultHtml();
  }).catch(function(e){
    var b2 = $('wSearchList');
    if (b2) b2.innerHTML = '<div class="empty">搜索失败：' + esc(e.message || e) + '</div>';
  });
}
function wSearchResultHtml(){
  var ss = wState.search;
  if (ss.items === null) return '';
  var items = ss.items || [];
  var h = '<div class="wsub" style="margin-bottom:8px">命中 ' + wNum(ss.total || items.length) + ' 条</div>';
  h += '<div class="table-wrap"><table class="wtable wide"><tr><th>时间</th><th>会话</th><th>发送者</th><th>内容</th><th>操作</th></tr>';
  if (!items.length) h += '<tr><td colspan="5" class="muted">无匹配结果</td></tr>';
  for (var i=0;i<items.length;i++){
    var r = items[i] || {};
    var who = (r.hostName || '—') + ' ↔ ' + (r.guestName || '—');
    h += '<tr><td>' + wTime(r.createdAt) + '</td>'
      + '<td>' + esc(who) + '<div class="wsub mono">' + esc(r.bondId || '') + '</div></td>'
      + '<td>' + esc(r.senderName || r.role || '—') + '</td>'
      + '<td>' + (r.body ? esc(trunc(r.body, 160)) : '<span class="muted">（空 / 已撤回）</span>') + '</td>'
      + '<td><button class="btn ghost" data-id="' + esc(r.bondId || '') + '" onclick="wOpenBondEl(this)">查看会话</button></td></tr>';
  }
  h += '</table></div>';
  return h;
}
function wResetSearch(){
  wState.search = { q:'', from:'', to:'', includeRecalled:false, items:null, total:0, scanned:0 };
  var q = $('wSearchQ');
  if (q) q.value = '';
  var f = $('wSearchFrom');
  if (f) f.value = '';
  var t = $('wSearchTo');
  if (t) t.value = '';
  var c = $('wSearchRecalled');
  if (c) c.checked = false;
  var b = $('wSearchList');
  if (b) b.innerHTML = '';
}

/* ---------- 页签 5：风控封禁 ---------- */
function wLoadRisk(){
  wRenderRiskShell();
  wFetchIps();
  wFetchBanned();
  wFetchRiskUsers();
}
function wRenderRiskShell(){
  var box = wTabBox();
  if (!box) return;
  var h = '';
  h += '<div class="wcard"><h3>封禁 IP</h3><div class="wform">'
    + '<label class="wfield">IP<input id="wBanIp" placeholder="如 203.0.113.10"></label>'
    + '<label class="wfield">原因<input id="wBanReason" value="manual" maxlength="128"></label>'
    + '<label class="wfield">时长<select id="wBanTtl">' + wOptions(['0','1','24','168','720'], '0', wTtlLabel) + '</select></label>'
    + '<div class="wrow"><button class="btn danger" onclick="wBanIpSubmit()">封禁 IP</button></div>'
    + '</div></div>';
  h += '<div class="wcard"><h3>封禁 IP 段 / 批量</h3>'
    + '<textarea id="wBanRanges" rows="3" placeholder="每行一个：203.0.113.* / 198.51.100.0/24 / 192.0.2.5"></textarea>'
    + '<div class="wform" style="margin-top:10px">'
    + '<label class="wfield">原因<input id="wBanRangeReason" value="batch_ban" maxlength="128"></label>'
    + '<label class="wfield">时长<select id="wBanRangeTtl">' + wOptions(['0','1','24','168','720'], '0', wTtlLabel) + '</select></label>'
    + '<div class="wrow"><button class="btn danger" onclick="wBanRangesSubmit()">批量封禁</button></div>'
    + '</div></div>';
  h += '<div class="wcard"><h3>设备封禁</h3><div class="wform">'
    + '<label class="wfield">devHash 短码或完整 key<input id="wDevHash" maxlength="80" placeholder="10 位短码或 64 位 key"></label>'
    + '<label class="wfield">原因<input id="wDevReason" value="device_ban" maxlength="128"></label>'
    + '<label class="wfield">时长<select id="wDevTtl">' + wOptions(['0','1','24','168','720'], '0', wTtlLabel) + '</select></label>'
    + '<div class="wrow"><button class="btn danger" onclick="wBanDeviceSubmit()">封禁设备</button><button class="btn" onclick="wUnbanDeviceSubmit()">解封设备</button></div>'
    + '</div></div>';
  h += '<div class="wcard"><h3>活跃 IP</h3><div class="wrow" style="margin-bottom:10px"><button class="btn ghost" onclick="wLoadRisk()">刷新</button></div><div id="wActiveIps"><p class="muted">加载中…</p></div></div>';
  h += '<div class="wcard"><h3>已封禁</h3><div id="wBannedBox"><p class="muted">加载中…</p></div></div>';
  h += '<div class="wcard"><h3>风险用户</h3><div class="wrow" style="margin-bottom:10px">'
    + '<select id="wRiskFlag">' + wOptions(['risk','muted','banned'], wState.risk.flag || 'risk', wUserFlagLabel) + '</select>'
    + '<button class="btn" onclick="wRiskUsersSearch()">查询</button>'
    + '</div><div id="wRiskUsers"><p class="muted">加载中…</p></div></div>';
  box.innerHTML = h;
}
function wFetchIps(){
  api('/weather/ips?limit=100').then(function(d){
    if (wState.tab !== 'risk') return;
    var box = $('wActiveIps');
    if (!box) return;
    var items = (d && d.items) || [];
    var h = '<div class="table-wrap"><table class="wtable"><tr><th>IP</th><th>归属地</th><th>请求次数</th><th>首次出现</th><th>最近出现</th><th>关联用户</th><th>操作</th></tr>';
    if (!items.length) h += '<tr><td colspan="7" class="muted">暂无记录</td></tr>';
    for (var i=0;i<items.length;i++){
      var x = items[i] || {};
      var geo = [x.country, x.region, x.city, x.isp].filter(Boolean).join(' ');
      var userCell = x.userShort
        ? '<button class="btn ghost" data-key="' + esc(x.userKey || '') + '" onclick="wOpenUser(this)">' + esc(x.userShort) + '</button>'
        : '<span class="muted">—</span>';
      h += '<tr><td class="mono">' + esc(x.ip || '') + '</td><td>' + esc(geo || '—') + '</td><td>' + wNum(x.count || 0) + '</td>'
        + '<td>' + wTime(x.firstSeen) + '</td><td>' + wTime(x.lastSeen) + '</td><td>' + userCell + '</td>'
        + '<td><button class="btn danger" data-ip="' + esc(x.ip || '') + '" onclick="wBanIpQuick(this)">封禁</button></td></tr>';
    }
    h += '</table></div>';
    box.innerHTML = h;
  }).catch(function(e){
    var box = $('wActiveIps');
    if (box) box.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wFetchBanned(){
  api('/weather/ips/banned').then(function(d){
    if (wState.tab !== 'risk') return;
    var box = $('wBannedBox');
    if (!box) return;
    var rows = [];
    var items = (d && d.items) || [];
    var patterns = (d && d.patterns) || [];
    var devices = (d && d.devices) || [];
    for (var i=0;i<items.length;i++){
      var it = items[i] || {};
      rows.push({ kind:'ip', label:'IP', target: it.ip || '', reason: it.reason || '', bannedAt: it.bannedAt, expiresAt: it.expiresAt, bannedBy: it.bannedBy || '' });
    }
    for (var j=0;j<patterns.length;j++){
      var p = patterns[j] || {};
      rows.push({ kind:'range', label:'IP 段', target: p.label || p.ip || p.prefix || p.cidr || '', reason: p.reason || '', bannedAt: p.bannedAt, expiresAt: p.expiresAt, bannedBy: p.bannedBy || '' });
    }
    for (var k=0;k<devices.length;k++){
      var dv = devices[k] || {};
      rows.push({ kind:'device', label:'设备', target: dv.devHash || dv.ip || '', reason: dv.reason || '', bannedAt: dv.bannedAt, expiresAt: dv.expiresAt, bannedBy: dv.bannedBy || '' });
    }
    var h = '<div class="wrow" style="margin-bottom:8px">' + wTag('IP ' + items.length, 'danger') + wTag('IP 段 ' + patterns.length, 'warn') + wTag('设备 ' + devices.length, 'info') + '</div>';
    h += '<div class="table-wrap"><table class="wtable"><tr><th>类型</th><th>目标</th><th>原因</th><th>封禁时间</th><th>到期时间</th><th>操作者</th><th>操作</th></tr>';
    if (!rows.length) h += '<tr><td colspan="7" class="muted">没有封禁记录</td></tr>';
    for (var r=0;r<rows.length;r++){
      var w = rows[r];
      h += '<tr><td>' + wTag(w.label, w.kind === 'ip' ? 'danger' : (w.kind === 'range' ? 'warn' : 'info')) + '</td>'
        + '<td class="mono">' + esc(w.target || '—') + '</td>'
        + '<td>' + esc(w.reason || '—') + '</td>'
        + '<td>' + wTime(w.bannedAt) + '</td>'
        + '<td>' + (w.expiresAt ? wTime(w.expiresAt) : '永久') + '</td>'
        + '<td>' + esc(w.bannedBy || '—') + '</td>'
        + '<td><button class="btn" data-kind="' + esc(w.kind) + '" data-target="' + esc(w.target || '') + '" onclick="wUnban(this)">解封</button></td></tr>';
    }
    h += '</table></div>';
    box.innerHTML = h;
  }).catch(function(e){
    var box = $('wBannedBox');
    if (box) box.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wFetchRiskUsers(){
  var flag = wState.risk.flag || 'risk';
  var box = $('wRiskUsers');
  if (!box) return;
  box.innerHTML = '<p class="muted">加载中…</p>';
  api('/weather/users?flag=' + encodeURIComponent(flag) + '&limit=50').then(function(d){
    if (wState.tab !== 'risk') return;
    var b = $('wRiskUsers');
    if (!b) return;
    var items = (d && d.items) || [];
    var h = '<div class="table-wrap"><table class="wtable"><tr><th>昵称</th><th>短码</th><th>IP / 归属地</th><th>平台</th><th>风控分</th><th>状态</th><th>操作</th></tr>';
    if (!items.length) h += '<tr><td colspan="7" class="muted">暂无用户</td></tr>';
    for (var i=0;i<items.length;i++){
      var u = items[i] || {};
      h += '<tr><td>' + (u.nickname ? esc(u.nickname) : '<span class="muted">—</span>') + '</td>'
        + '<td class="mono">' + esc(u.short || '') + '</td>'
        + '<td class="mono">' + esc(u.lastIp || '—') + (u.geoText ? '<div class="wsub">' + esc(u.geoText) + '</div>' : '') + '</td>'
        + '<td>' + esc(wPlatformLabel(u.platform)) + '</td>'
        + '<td>' + wNum(u.riskScore || 0) + '</td>'
        + '<td>' + (wUserFlagsInline(u) || wTag('正常', 'ok')) + '</td>'
        + '<td><button class="btn ghost" data-key="' + esc(u.key || '') + '" onclick="wOpenUser(this)">详情</button></td></tr>';
    }
    h += '</table></div>';
    b.innerHTML = h;
  }).catch(function(e){
    var b = $('wRiskUsers');
    if (b) b.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wRiskUsersSearch(){
  wState.risk.flag = wVal('wRiskFlag') || 'risk';
  wFetchRiskUsers();
}
function wBanIpSubmit(){
  var ip = wVal('wBanIp').trim();
  if (!ip) { toast('请输入 IP', true); return; }
  var reason = wVal('wBanReason').trim() || 'manual';
  var ttl = Number(wVal('wBanTtl')) || 0;
  if (!confirm('确定封禁 IP ' + ip + ' ？')) return;
  api('/weather/ips/ban', { method:'POST', body:{ ip: ip, reason: reason, ttlHours: ttl } }).then(function(){
    toast('已封禁 ' + ip);
    var inp = $('wBanIp');
    if (inp) inp.value = '';
    wFetchIps();
    wFetchBanned();
  }).catch(function(e){ toast('封禁失败：' + (e.message || e), true); });
}
function wBanIpQuick(el){
  var ip = (el && el.getAttribute) ? (el.getAttribute('data-ip') || '') : '';
  if (!ip) return;
  var reason = wVal('wBanReason').trim() || 'manual';
  var ttl = Number(wVal('wBanTtl')) || 0;
  if (!confirm('确定封禁 IP ' + ip + ' ？')) return;
  api('/weather/ips/ban', { method:'POST', body:{ ip: ip, reason: reason, ttlHours: ttl } }).then(function(){
    toast('已封禁 ' + ip);
    wFetchIps();
    wFetchBanned();
  }).catch(function(e){ toast('封禁失败：' + (e.message || e), true); });
}
function wBanRangesSubmit(){
  var text = wVal('wBanRanges').trim();
  if (!text) { toast('请输入 IP 或 IP 段', true); return; }
  var reason = wVal('wBanRangeReason').trim() || 'batch_ban';
  var ttl = Number(wVal('wBanRangeTtl')) || 0;
  if (!confirm('确定批量封禁？')) return;
  api('/weather/ips/ban-ranges', { method:'POST', body:{ ipsText: text, reason: reason, ttlHours: ttl } }).then(function(d){
    toast('已封禁：单 IP ' + ((d && d.exactCount) || 0) + ' 个，段 ' + ((d && d.rangeCount) || 0) + ' 个');
    var t = $('wBanRanges');
    if (t) t.value = '';
    wFetchIps();
    wFetchBanned();
  }).catch(function(e){ toast('封禁失败：' + (e.message || e), true); });
}
function wResolveDevKey(raw, cb){
  var v = String(raw || '').trim();
  if (!v) { cb(''); return; }
  if (v.length >= 32) { cb(v); return; }
  api('/weather/users?query=' + encodeURIComponent(v) + '&limit=50').then(function(d){
    var items = (d && d.items) || [];
    var hit = '';
    for (var i=0;i<items.length;i++){
      var u = items[i] || {};
      if (u.type === 'device' && String(u.short || '').toLowerCase() === v.toLowerCase()) { hit = u.key || ''; break; }
    }
    cb(hit);
  }).catch(function(){ cb(v); });
}
function wBanDeviceSubmit(){
  var raw = wVal('wDevHash').trim();
  if (!raw) { toast('请输入 devHash', true); return; }
  var reason = wVal('wDevReason').trim() || 'device_ban';
  var ttl = Number(wVal('wDevTtl')) || 0;
  wResolveDevKey(raw, function(key){
    if (!key) { toast('未找到该设备短码，请填完整 key', true); return; }
    if (!confirm('确定封禁设备 ' + raw + ' ？')) return;
    api('/weather/devices/ban', { method:'POST', body:{ devHash: key, reason: reason, ttlHours: ttl } }).then(function(){
      toast('已封禁设备');
      wFetchBanned();
      wFetchRiskUsers();
    }).catch(function(e){ toast('封禁失败：' + (e.message || e), true); });
  });
}
function wUnbanDeviceSubmit(){
  var raw = wVal('wDevHash').trim();
  if (!raw) { toast('请输入 devHash', true); return; }
  wResolveDevKey(raw, function(key){
    if (!key) { toast('未找到该设备短码，请填完整 key', true); return; }
    if (!confirm('确定解封设备 ' + raw + ' ？')) return;
    api('/weather/devices/unban', { method:'POST', body:{ devHash: key } }).then(function(){
      toast('已解封设备');
      wFetchBanned();
      wFetchRiskUsers();
    }).catch(function(e){ toast('解封失败：' + (e.message || e), true); });
  });
}
function wUnban(el){
  var kind = (el && el.getAttribute) ? (el.getAttribute('data-kind') || '') : '';
  var target = (el && el.getAttribute) ? (el.getAttribute('data-target') || '') : '';
  if (!target) return;
  if (!confirm('确定解封 ' + target + ' ？')) return;
  var url = kind === 'device' ? '/weather/devices/unban' : '/weather/ips/unban';
  var body = kind === 'device' ? { devHash: target } : (kind === 'range' ? { label: target } : { ip: target });
  api(url, { method:'POST', body: body }).then(function(){
    toast('已解封');
    wFetchBanned();
  }).catch(function(e){ toast('解封失败：' + (e.message || e), true); });
}

/* ---------- 页签 6：反馈与公告 ---------- */
function wLoadOps(){
  wRenderOpsShell();
  wFetchFeedback();
  wFetchNotice();
  wFetchSiteConfig();
  wFetchSiteInfo();
}
function wRenderOpsShell(){
  var box = wTabBox();
  if (!box) return;
  var h = '';
  h += '<div class="wcard"><h3>意见反馈</h3><div class="wrow" style="margin-bottom:10px">'
    + '<select id="wFbStatus">' + wOptions(['all','open','done'], wState.ops.fbStatus || 'all', wFbStatusLabel) + '</select>'
    + '<button class="btn" onclick="wFbSearch()">筛选</button>'
    + '<button class="btn ghost" onclick="wLoadOps()">刷新</button>'
    + '</div><div id="wFbList"><p class="muted">加载中…</p></div></div>';
  h += '<div class="wcard"><h3>公告</h3>'
    + '<label class="wfield">公告内容（最多 200 字，留空 = 撤下）<textarea id="wNoticeText" rows="2" maxlength="200"></textarea></label>'
    + '<div class="wform" style="margin-top:10px">'
    + '<label class="wfield">级别<select id="wNoticeLevel">' + wOptions(['info','warn'], 'info', function(v){ return v === 'warn' ? '警告' : '普通'; }) + '</select></label>'
    + '<label class="wfield">目标人群<select id="wNoticeTarget">' + wOptions(['all','redeemed','unredeemed','android','ios','windows','web'], 'all', wNoticeTargetLabel) + '</select></label>'
    + '<label class="wfield">开始时间<input id="wNoticeStart" type="datetime-local"></label>'
    + '<label class="wfield">结束时间<input id="wNoticeUntil" type="datetime-local"></label>'
    + '</div>'
    + '<div class="wrow" style="margin-top:10px"><button class="btn primary" onclick="wSaveNotice()">保存公告</button>'
    + '<button class="btn danger" onclick="wClearNotice()">撤下公告</button>'
    + '<span class="wsub" id="wNoticeMeta"></span></div></div>';
  h += '<div class="wcard"><h3>站点策略</h3><div class="wform">'
    + '<label class="wfield">minVersionCode<input id="wMinCode" type="number" min="0" value="0"></label>'
    + '<label class="wfield">minVersionName<input id="wMinName" maxlength="24" placeholder="如 2.9.12"></label>'
    + '<label class="wfield">bondTtlDays<input id="wBondTtl" type="number" min="1" max="3650" value="30"></label>'
    + '<label class="wfield">dataRetentionDays<input id="wRetention" type="number" min="7" max="3650" value="90"></label>'
    + '<label class="wfield">maxIps<input id="wMaxIps" type="number" min="1" max="50" value="5"></label>'
    + '<label class="wfield">codeStockAlert<input id="wStockAlert" type="number" min="0" max="10000" value="0"></label>'
    + '<label class="wfield" style="grid-column:1/-1">message<textarea id="wPolicyMsg" rows="2" maxlength="300"></textarea></label>'
    + '<label class="wfield" style="grid-column:1/-1">link<input id="wPolicyLink" maxlength="200" placeholder="https://apexon.qzz.io"></label>'
    + '</div><div class="wrow" style="margin-top:10px">'
    + '<button class="btn primary" onclick="wSavePolicy()">保存策略</button>'
    + '<button class="btn ghost" onclick="wClearPolicy()">关闭强制更新</button>'
    + '<span class="wsub" id="wVersionInfo"></span></div></div>';
  box.innerHTML = h;
}
function wFbSearch(){
  wState.ops.fbStatus = wVal('wFbStatus') || 'all';
  wFetchFeedback();
}
function wFetchFeedback(){
  var st = wState.ops.fbStatus || 'all';
  var box = $('wFbList');
  if (!box) return;
  box.innerHTML = '<p class="muted">加载中…</p>';
  api('/weather/feedback?status=' + encodeURIComponent(st)).then(function(d){
    if (wState.tab !== 'ops') return;
    var b = $('wFbList');
    if (!b) return;
    var items = (d && d.items) || [];
    var h = '<div class="wsub" style="margin-bottom:8px">共 ' + wNum((d && d.total) || items.length) + ' 条 · 待处理 ' + wNum((d && d.open) || 0) + ' 条</div>';
    h += '<div class="table-wrap"><table class="wtable wide"><tr><th>时间</th><th>内容</th><th>联系方式</th><th>用户 / 版本</th><th>IP / 归属地</th><th>状态</th><th>操作</th></tr>';
    if (!items.length) h += '<tr><td colspan="7" class="muted">暂无反馈</td></tr>';
    for (var i=0;i<items.length;i++){
      var f = items[i] || {};
      var geo = f.geo ? [f.geo.country, f.geo.region, f.geo.city].filter(Boolean).join(' ') : '';
      var done = f.status === 'done';
      h += '<tr><td>' + wTime(f.createdAt) + '</td>'
        + '<td style="max-width:360px;white-space:pre-wrap;word-break:break-word">' + esc(f.text || '') + '</td>'
        + '<td>' + esc(f.contact || '—') + '</td>'
        + '<td class="mono">' + esc(f.devShort || '—') + '<div class="wsub">' + esc([f.platform, f.appVersion].filter(Boolean).join(' · ') || '—') + '</div></td>'
        + '<td class="mono">' + esc(f.ip || '—') + (geo ? '<div class="wsub">' + esc(geo) + '</div>' : '') + '</td>'
        + '<td>' + (done ? wTag('已处理', 'ok') : wTag('待处理', 'warn')) + '</td>'
        + '<td><div class="actions">'
        + (done
          ? '<button class="btn ghost" data-id="' + esc(f.id || '') + '" onclick="wFbStatus(this, 0)">恢复待处理</button>'
          : '<button class="btn" data-id="' + esc(f.id || '') + '" onclick="wFbStatus(this, 1)">标记已处理</button>')
        + '<button class="btn danger" data-id="' + esc(f.id || '') + '" onclick="wFbDelete(this)">删除</button>'
        + '</div></td></tr>';
    }
    h += '</table></div>';
    b.innerHTML = h;
  }).catch(function(e){
    var b = $('wFbList');
    if (b) b.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wFbStatus(el, done){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  api('/weather/feedback/status', { method:'POST', body:{ id: id, status: done ? 'done' : 'open' } }).then(function(){
    toast(done ? '已标记为已处理' : '已恢复为待处理');
    wFetchFeedback();
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}
function wFbDelete(el){
  var id = (el && el.getAttribute) ? (el.getAttribute('data-id') || '') : '';
  if (!id) return;
  if (!confirm('确定删除这条反馈？')) return;
  api('/weather/feedback/delete', { method:'POST', body:{ id: id } }).then(function(){
    toast('已删除');
    wFetchFeedback();
  }).catch(function(e){ toast('删除失败：' + (e.message || e), true); });
}
function wFetchNotice(){
  api('/weather/notice').then(function(d){
    if (wState.tab !== 'ops') return;
    var n = (d && d.notice) || {};
    var t = $('wNoticeText');
    if (t) t.value = n.text || '';
    var lv = $('wNoticeLevel');
    if (lv) lv.value = n.level === 'warn' ? 'warn' : 'info';
    var tg = $('wNoticeTarget');
    if (tg) tg.value = n.target || 'all';
    var s = $('wNoticeStart');
    if (s) s.value = wInputTime(n.startsAt);
    var u = $('wNoticeUntil');
    if (u) u.value = wInputTime(n.until);
    var meta = $('wNoticeMeta');
    if (meta) meta.textContent = n.updatedAt ? ('最近更新 ' + wTime(n.updatedAt)) : '未设置';
  }).catch(function(e){
    var meta = $('wNoticeMeta');
    if (meta) meta.textContent = '加载失败：' + (e.message || e);
  });
}
function wSaveNotice(){
  var text = wVal('wNoticeText').trim();
  var level = wVal('wNoticeLevel') || 'info';
  var target = wVal('wNoticeTarget') || 'all';
  var startsAt = wParseTimeInput('wNoticeStart');
  var until = wParseTimeInput('wNoticeUntil');
  if (text && startsAt && until && until < startsAt) { toast('结束时间早于开始时间', true); return; }
  api('/weather/notice', { method:'POST', body:{ text: text, level: level, startsAt: startsAt, until: until, target: target } }).then(function(){
    toast(text ? '公告已保存' : '公告已撤下');
    wFetchNotice();
  }).catch(function(e){ toast('保存失败：' + (e.message || e), true); });
}
function wClearNotice(){
  if (!confirm('撤下公告？')) return;
  api('/weather/notice', { method:'POST', body:{ text: '', level: 'info', startsAt: 0, until: 0, target: 'all' } }).then(function(){
    toast('公告已撤下');
    wFetchNotice();
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}
function wFetchSiteConfig(){
  api('/weather/site-config').then(function(d){
    if (wState.tab !== 'ops') return;
    var c = (d && d.config) || {};
    var set = function(id, val){ var el = $(id); if (el) el.value = val; };
    set('wMinCode', String(c.minVersionCode || 0));
    set('wMinName', c.minVersionName || '');
    set('wBondTtl', String(c.bondTtlDays === undefined ? 30 : c.bondTtlDays));
    set('wRetention', String(c.dataRetentionDays === undefined ? 90 : c.dataRetentionDays));
    set('wMaxIps', String(c.maxIps === undefined ? 5 : c.maxIps));
    set('wStockAlert', String(c.codeStockAlert || 0));
    set('wPolicyMsg', c.message || '');
    set('wPolicyLink', c.link || '');
  }).catch(function(e){
    toast('站点策略加载失败：' + (e.message || e), true);
  });
}
function wFetchSiteInfo(){
  api('/weather/site').then(function(d){
    if (wState.tab !== 'ops') return;
    var latest = (d && d.latest) || {};
    var info = $('wVersionInfo');
    if (info) {
      info.textContent = '当前版本 ' + (latest.version || '—') + ' · versionCode ' + (latest.versionCode === undefined ? '—' : latest.versionCode) + ' · 发布 ' + (latest.releaseDate || '—');
    }
  }).catch(function(){ /* ignore */ });
}
function wSavePolicy(){
  var payload = {
    minVersionCode: wIntVal('wMinCode', 0),
    minVersionName: wVal('wMinName').trim(),
    message: wVal('wPolicyMsg').trim(),
    link: wVal('wPolicyLink').trim() || 'https://apexon.qzz.io',
    bondTtlDays: wIntVal('wBondTtl', 30),
    dataRetentionDays: wIntVal('wRetention', 90),
    maxIps: wIntVal('wMaxIps', 5),
    codeStockAlert: wIntVal('wStockAlert', 0)
  };
  api('/weather/site-config', { method:'POST', body: payload }).then(function(){
    toast('策略已保存');
    wFetchSiteConfig();
  }).catch(function(e){ toast('保存失败：' + (e.message || e), true); });
}
function wClearPolicy(){
  if (!confirm('关闭强制更新？')) return;
  api('/weather/site-config', { method:'POST', body:{ minVersionCode: 0, minVersionName: '', message: '' } }).then(function(){
    toast('已关闭强制更新');
    wFetchSiteConfig();
  }).catch(function(e){ toast('操作失败：' + (e.message || e), true); });
}

/* ---------- 页签 7：数据与审计 ---------- */
function wLoadData(){
  wRenderDataShell();
  wFetchAudit();
}
function wRenderDataShell(){
  var box = wTabBox();
  if (!box) return;
  var h = '';
  h += '<div class="wcard"><h3>维护操作</h3><div class="wrow">'
    + '<button class="btn" onclick="wBackupDownload()">备份导出 JSON</button>'
    + '<button class="btn" onclick="wRunCleanup()">清理过期数据</button>'
    + '<button class="btn" onclick="wRunMigrate()">迁移聊天归档</button>'
    + '<button class="btn" onclick="wExportAllZip()">导出全部聊天 ZIP</button>'
    + '<button class="btn ghost" onclick="wLoadData()">刷新</button>'
    + '</div></div>';
  h += '<div class="wcard"><h3>审计日志</h3><div id="wAuditList"><p class="muted">加载中…</p></div></div>';
  box.innerHTML = h;
}
function wFetchAudit(){
  var box = $('wAuditList');
  if (!box) return;
  box.innerHTML = '<p class="muted">加载中…</p>';
  api('/weather/audit?limit=500').then(function(d){
    if (wState.tab !== 'data') return;
    wState.data.items = (d && d.items) || [];
    wState.data.page = 0;
    wRenderAudit();
  }).catch(function(e){
    var b = $('wAuditList');
    if (b) b.innerHTML = '<div class="empty">加载失败：' + esc(e.message || e) + '</div>';
  });
}
function wRenderAudit(){
  var box = $('wAuditList');
  if (!box) return;
  var all = wState.data.items || [];
  var ps = Number(wState.data.pageSize) || 50;
  var pages = Math.max(1, Math.ceil(all.length / ps));
  if (wState.data.page >= pages) wState.data.page = pages - 1;
  if (wState.data.page < 0) wState.data.page = 0;
  var start = wState.data.page * ps;
  var rows = all.slice(start, start + ps);
  var h = '<div class="wrow" style="margin-bottom:8px">'
    + '<span class="wsub">共 ' + wNum(all.length) + ' 条 · 第 ' + (wState.data.page + 1) + ' / ' + pages + ' 页</span>'
    + '<select id="wAuditPageSize" onchange="wAuditPageSize(this)">' + wOptions(['20','50','100','200'], String(ps), function(v){ return v + ' 条/页'; }) + '</select>'
    + '<button class="btn ghost" data-dir="-1" onclick="wAuditPage(this)"' + (wState.data.page <= 0 ? ' disabled' : '') + '>上一页</button>'
    + '<button class="btn ghost" data-dir="1" onclick="wAuditPage(this)"' + (wState.data.page >= pages - 1 ? ' disabled' : '') + '>下一页</button>'
    + '</div>';
  h += '<div class="table-wrap"><table class="wtable"><tr><th>时间</th><th>操作</th><th>操作者</th><th>目标</th><th>详情</th></tr>';
  if (!rows.length) h += '<tr><td colspan="5" class="muted">暂无日志</td></tr>';
  for (var i=0;i<rows.length;i++){
    var r = rows[i] || {};
    var full = wJsonText(r.detail);
    var rTarget = (r.detail && typeof r.detail === 'object' && r.detail.target) ? String(r.detail.target) : '';
    h += '<tr><td>' + wTime(r.t) + '</td><td class="mono">' + esc(r.action || '—') + '</td><td class="mono">' + esc(r.actor || '—') + '</td>'
      + '<td class="mono">' + esc(rTarget || '—') + '</td>'
      + '<td class="mono" title="' + esc(full) + '">' + esc(trunc(full || '—', 120)) + '</td></tr>';
  }
  h += '</table></div>';
  box.innerHTML = h;
}
function wAuditPage(el){
  var dir = Number((el && el.getAttribute) ? el.getAttribute('data-dir') : 0) || 0;
  if (!dir) return;
  wState.data.page = (Number(wState.data.page) || 0) + dir;
  wRenderAudit();
}
function wAuditPageSize(el){
  wState.data.pageSize = Number(el && el.value) || 50;
  wState.data.page = 0;
  wRenderAudit();
}

/* init */
(function init(){
  if (sessionStorage.getItem(TOKEN_KEY)){ boot(); } else { $('loginView').style.display = 'flex'; }
})();
</script>
</body>
</html>`;
}