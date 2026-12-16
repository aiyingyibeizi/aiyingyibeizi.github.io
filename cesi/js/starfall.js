/* ============================================================
 * APEXON: STARFALL PROTOCOL — 主站小游戏（v2 · 完全重写）
 * 纵版太空射击 · Canvas 2D · 零外部素材 · 单文件
 * 3 战机 / 4 武器 / 8 星区 / 8 场双阶段首领 / 连击 / 道具 / 12 成就 / 本地排行榜
 * ============================================================ */
(function () {
  'use strict';

  var W = 480, H = 800, TAU = Math.PI * 2;
  var IS_TOUCH = (navigator.maxTouchPoints || 0) > 0 || ('ontouchstart' in window);
  var STORAGE_KEY = 'apexon_starfall_v2';
  var WAVES_PER_SECTOR = 6;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function dist(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtTime(sec) { sec = Math.max(0, Math.floor(sec)); var m = Math.floor(sec / 60), s = sec % 60; return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s; }

  /* ============================================================
   * 数据
   * ============================================================ */
  var SHIPS = [
    { id: 'falcon', name: '游隼', en: 'FALCON', desc: '均衡型原型机，火力与机动性兼具。', descEn: 'Balanced prototype. Solid firepower and mobility.', hp: 4, speed: 310, fireRate: 0.13, dmg: 1, weapon: 'pulse', color: '#38bdf8' },
    { id: 'viper', name: '蝰蛇', en: 'VIPER', desc: '高速轻型机，射速极快但装甲薄弱。', descEn: 'Fast light hull. High fire rate, thin armor.', hp: 3, speed: 390, fireRate: 0.095, dmg: 0.85, weapon: 'spread', color: '#4ade80' },
    { id: 'titan', name: '泰坦', en: 'TITAN', desc: '重装堡垒，弹幕凶猛且生存力极强。', descEn: 'Heavy fortress. Brutal barrage and tough armor.', hp: 6, speed: 250, fireRate: 0.17, dmg: 1.5, weapon: 'missile', color: '#fb923c' }
  ];

  var WEAPONS = {
    pulse: { name: '脉冲激光', en: 'PULSE', color: '#38bdf8', desc: '笔直高速的能量弹，稳定可靠。' },
    spread: { name: '散射炮', en: 'SPREAD', color: '#4ade80', desc: '多方向扇形弹幕，近身清场利器。' },
    beam: { name: '聚焦光束', en: 'BEAM', color: '#f87171', desc: '贯通式高能光束，持续灼烧。' },
    missile: { name: '追踪导弹', en: 'MISSILE', color: '#fbbf24', desc: '自动锁定敌机的智能导弹。' }
  };

  var ENEMY_TYPES = {
    scout: { hp: 1, score: 100, r: 14, speed: 170, move: 'zigzag', shoot: 0, color: '#f87171' },
    fighter: { hp: 2, score: 180, r: 15, speed: 120, move: 'straight', shoot: 1.9, color: '#fb923c' },
    bomber: { hp: 3, score: 260, r: 18, speed: 85, move: 'sine', shoot: 2.4, color: '#c084fc' },
    interceptor: { hp: 2, score: 220, r: 14, speed: 250, move: 'dive', shoot: 0, color: '#f472b6' },
    gunship: { hp: 4, score: 320, r: 19, speed: 90, move: 'hover', shoot: 1.4, color: '#60a5fa' },
    ufo: { hp: 5, score: 420, r: 21, speed: 120, move: 'sine', shoot: 1.7, color: '#2dd4bf' },
    elite: { hp: 9, score: 700, r: 24, speed: 100, move: 'hover', shoot: 1.2, color: '#e879f9' },
    meteor: { hp: 6, score: 70, r: 22, speed: 110, move: 'straight', shoot: 0, color: '#9ca3af' }
  };

  var STAGES = [
    { name: '近地轨道', code: 'LOW ORBIT', tint: '#38bdf8', pool: ['scout', 'scout', 'fighter', 'fighter', 'bomber'], boss: { name: '哨兵·奥米茄', hp: 58, color: '#38bdf8', pattern: 'fan', rate: 1.3 } },
    { name: '小行星带', code: 'ASTEROID BELT', tint: '#a78bfa', pool: ['scout', 'fighter', 'bomber', 'meteor', 'meteor'], boss: { name: '劫掠者·格里姆', hp: 96, color: '#a78bfa', pattern: 'aimed', rate: 1.15 } },
    { name: '木卫二冰原', code: 'EUROPA ICE', tint: '#67e8f9', pool: ['interceptor', 'interceptor', 'fighter', 'gunship'], boss: { name: '冻结者·塞拉', hp: 136, color: '#67e8f9', pattern: 'ring', rate: 1.05 } },
    { name: '深空回廊', code: 'DEEP CORRIDOR', tint: '#818cf8', pool: ['fighter', 'gunship', 'ufo', 'scout'], boss: { name: '幽灵·奈特', hp: 176, color: '#818cf8', pattern: 'spiral', rate: 0.95 } },
    { name: '海盗巢穴', code: 'PIRATE NEST', tint: '#f472b6', pool: ['bomber', 'bomber', 'gunship', 'interceptor', 'ufo'], boss: { name: '海盗王·拉克', hp: 220, color: '#f472b6', pattern: 'fan', rate: 0.9 } },
    { name: '星云风暴', code: 'NEBULA STORM', tint: '#c084fc', pool: ['interceptor', 'fighter', 'ufo', 'gunship', 'meteor'], boss: { name: '风暴之眼·泽恩', hp: 262, color: '#c084fc', pattern: 'spiral', rate: 0.85 } },
    { name: '虚空之门', code: 'VOID GATE', tint: '#a855f7', pool: ['elite', 'ufo', 'gunship', 'interceptor'], boss: { name: '虚空领主·诺克斯', hp: 300, color: '#a855f7', pattern: 'ring', rate: 0.8 } },
    { name: '核心堡垒', code: 'CORE FORTRESS', tint: '#ef4444', pool: ['elite', 'elite', 'ufo', 'gunship', 'bomber'], boss: { name: '协议核心·APEX-0', hp: 340, color: '#ef4444', pattern: 'spiral', rate: 0.74 } }
  ];

  var DIFFS = [
    { id: 'rookie', name: '新兵', en: 'ROOKIE', hpMul: 0.75, speedMul: 0.85, density: 0.72, lives: 5, scoreMul: 0.8 },
    { id: 'normal', name: '标准', en: 'NORMAL', hpMul: 1, speedMul: 1, density: 1, lives: 3, scoreMul: 1 },
    { id: 'veteran', name: '老兵', en: 'VETERAN', hpMul: 1.4, speedMul: 1.15, density: 1.3, lives: 2, scoreMul: 1.4 },
    { id: 'nightmare', name: '噩梦', en: 'NIGHTMARE', hpMul: 1.9, speedMul: 1.3, density: 1.65, lives: 1, scoreMul: 2 }
  ];

  var UPGRADES = [
    { id: 'firepower', name: '火力增幅', desc: '子弹伤害 +20%' },
    { id: 'armor', name: '装甲强化', desc: '最大生命 +1 并回复 1' },
    { id: 'agility', name: '推进器改造', desc: '移动速度 +12%' },
    { id: 'cooldown', name: '超频芯片', desc: '射速 +12%' },
    { id: 'bomb', name: '炸弹扩容', desc: '炸弹携带上限 +1 并补满' },
    { id: 'magnet', name: '磁力线圈', desc: '拾取范围永久扩大' }
  ];

  var ACHS = [
    { id: 'first_blood', name: '首杀', desc: '击落第一架敌机' },
    { id: 'boss_slayer', name: '屠龙者', desc: '击败第一个首领' },
    { id: 'combo_master', name: '连锁反应', desc: '达成 ×8 连击' },
    { id: 'untouched', name: '毫发无伤', desc: '无伤通过任意一关' },
    { id: 'collector', name: '收藏家', desc: '单局拾取 30 个道具' },
    { id: 'survivor', name: '幸存者', desc: '抵达第 5 星区' },
    { id: 'demolition', name: '爆破专家', desc: '累计使用 20 次炸弹' },
    { id: 'score_100k', name: '十万俱乐部', desc: '单局得分达到 100,000' },
    { id: 'pacifist_boss', name: '速战速决', desc: '30 秒内击败首领' },
    { id: 'nightmare', name: '噩梦终结者', desc: '在噩梦难度下通关' },
    { id: 'champion', name: '协议终结', desc: '完成全部 8 个星区' },
    { id: 'veteran_pilot', name: '王牌飞行员', desc: '累计游戏 10 局' }
  ];

  /* ============================================================
   * 多语言（核心界面文案）
   * ============================================================ */
  var I18N = {
    zh: {
      gameTitle: '星际陨落：APEXON Starfall Protocol',
      gameSub: '纵版太空射击小游戏 · 3 台战机 · 4 种武器 · 8 个星区 · 8 场双阶段首领战',
      title: '星际陨落', score: '得分', sector: '星区', play: '开始任务', hangar: '机库', board: '排行榜', ach: '成就', settings: '设置',
      chooseShip: '选择战机', chooseUpgrade: '选择强化', paused: '暂停', resume: '继续', restart: '重新开始', quit: '返回主菜单',
      back: '返回', playAgain: '再来一局', saveScore: '保存成绩', saved: '成绩已记录', clearBoard: '清空排行榜', empty: '还没有记录，去创造第一条吧',
      menuHint: '拖动 / WASD 移动 · 自动开火 · 空格炸弹 · Esc 暂停', upgradeHint: '按 1 / 2 / 3 或点击选择',
      music: '音乐', sfx: '音效', shake: '屏幕震动', language: '语言', on: '开', off: '关',
      bossWarn: '警告：首领接近', boss: '首领', phase2: '第二阶段', sectorClear: '星区肃清', respawn: '战机重生',
      over: '任务失败', victory: '协议终止', kill: '击落', maxCombo: '最高连击', timeLabel: '用时', reached: '抵达',
      diff_rookie: '新兵', diff_normal: '标准', diff_veteran: '老兵', diff_nightmare: '噩梦',
      hp: '装甲', spd: '机动', weapon: '武器', namePlaceholder: '输入代号（如 ACE）', newRecordTitle: '新纪录'
    },
    en: {
      gameTitle: 'Starfall Protocol: APEXON', gameSub: 'Vertical space shooter · 3 ships · 4 weapons · 8 sectors · 8 two-phase bosses',
      title: 'STARFALL', score: 'SCORE', sector: 'SECTOR', play: 'START MISSION', hangar: 'HANGAR', board: 'LEADERBOARD', ach: 'ACHIEVEMENTS', settings: 'SETTINGS',
      chooseShip: 'SELECT SHIP', chooseUpgrade: 'SELECT UPGRADE', paused: 'PAUSED', resume: 'RESUME', restart: 'RESTART', quit: 'MAIN MENU',
      back: 'BACK', playAgain: 'PLAY AGAIN', saveScore: 'SAVE SCORE', saved: 'SCORE SAVED', clearBoard: 'CLEAR LEADERBOARD', empty: 'No records yet. Go set the first one.',
      menuHint: 'Drag / WASD to move · auto fire · SPACE bomb · ESC pause', upgradeHint: 'Press 1 / 2 / 3 or tap to choose',
      music: 'MUSIC', sfx: 'SFX', shake: 'SCREEN SHAKE', language: 'LANGUAGE', on: 'ON', off: 'OFF',
      bossWarn: 'WARNING: BOSS APPROACHING', boss: 'BOSS', phase2: 'PHASE 2', sectorClear: 'SECTOR CLEAR', respawn: 'SHIP RESPAWN',
      over: 'MISSION FAILED', victory: 'PROTOCOL ENDED', kill: 'KILLS', maxCombo: 'MAX COMBO', timeLabel: 'TIME', reached: 'REACHED',
      diff_rookie: 'ROOKIE', diff_normal: 'NORMAL', diff_veteran: 'VETERAN', diff_nightmare: 'NIGHTMARE',
      hp: 'ARMOR', spd: 'SPEED', weapon: 'WEAPON', namePlaceholder: 'Callsign (e.g. ACE)', newRecordTitle: 'NEW RECORD'
    }
  };
  function t(k) {
    var d = I18N[store.settings.lang] || I18N.zh;
    return d[k] != null ? d[k] : (I18N.zh[k] != null ? I18N.zh[k] : k);
  }
  function shipLabel(s) { return store.settings.lang === 'en' ? s.en : s.name; }
  function shipDesc(s) { return store.settings.lang === 'en' ? s.descEn : s.desc; }
  function weaponLabel(id) { var w = WEAPONS[id]; return store.settings.lang === 'en' ? w.en : w.name; }

  /* ============================================================
   * 存档
   * ============================================================ */
  var store = {
    settings: { music: true, sfx: true, shake: true, lang: 'zh' },
    leaderboard: [], achievements: {}, stats: { games: 0, bombs: 0, best: 0 }, name: ''
  };
  function loadStore() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && typeof d === 'object') {
        if (d.settings) {
          if (typeof d.settings.music === 'boolean') store.settings.music = d.settings.music;
          if (typeof d.settings.sfx === 'boolean') store.settings.sfx = d.settings.sfx;
          if (typeof d.settings.shake === 'boolean') store.settings.shake = d.settings.shake;
          if (d.settings.lang === 'en' || d.settings.lang === 'zh') store.settings.lang = d.settings.lang;
        }
        if (Array.isArray(d.leaderboard)) store.leaderboard = d.leaderboard.filter(function (x) { return x && typeof x.score === 'number'; }).slice(0, 10);
        if (d.achievements && typeof d.achievements === 'object') store.achievements = d.achievements;
        if (d.stats && typeof d.stats === 'object') {
          store.stats.games = d.stats.games | 0; store.stats.bombs = d.stats.bombs | 0; store.stats.best = d.stats.best | 0;
        }
        if (typeof d.name === 'string') store.name = d.name.slice(0, 12);
      }
    } catch (e) { /* ignore */ }
  }
  function saveStore() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ } }

  /* ============================================================
   * 音频（WebAudio 合成，无外部文件）
   * ============================================================ */
  var audio = { ctx: null, master: null, sfxGain: null, musicGain: null, last: {} };
  function initAudio() {
    if (audio.ctx) { if (audio.ctx.state === 'suspended') { try { audio.ctx.resume(); } catch (e) {} } return; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audio.ctx = new AC();
      audio.master = audio.ctx.createGain(); audio.master.gain.value = 0.5; audio.master.connect(audio.ctx.destination);
      audio.sfxGain = audio.ctx.createGain(); audio.sfxGain.gain.value = 0.55; audio.sfxGain.connect(audio.master);
      audio.musicGain = audio.ctx.createGain(); audio.musicGain.gain.value = 0.17; audio.musicGain.connect(audio.master);
    } catch (e) { audio.ctx = null; }
  }
  function tone(freq, when, dur, type, vol, dest, slideTo) {
    if (!audio.ctx) return;
    try {
      var c = audio.ctx, o = c.createOscillator(), g = c.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(freq, when);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), when + dur);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(vol || 0.15, when + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(g); g.connect(dest || audio.sfxGain);
      o.start(when); o.stop(when + dur + 0.03);
    } catch (e) { /* ignore */ }
  }
  function sfx(name) {
    if (!audio.ctx || !store.settings.sfx || audio.ctx.state !== 'running') return;
    var now = audio.ctx.currentTime;
    var gap = { shoot: 0.05, explode: 0.045, hit: 0.03 }[name] || 0.02;
    if (audio.last[name] && now - audio.last[name] < gap) return;
    audio.last[name] = now;
    switch (name) {
      case 'shoot': tone(880, now, 0.06, 'square', 0.045, null, 420); break;
      case 'hit': tone(260, now, 0.05, 'sawtooth', 0.06); break;
      case 'explode': tone(160, now, 0.18, 'sawtooth', 0.12, null, 40); break;
      case 'bigExplode': tone(110, now, 0.5, 'sawtooth', 0.2, null, 30); tone(60, now + 0.05, 0.5, 'triangle', 0.2, null, 30); break;
      case 'power': tone(660, now, 0.08, 'triangle', 0.12); tone(990, now + 0.07, 0.12, 'triangle', 0.12); break;
      case 'hurt': tone(220, now, 0.25, 'square', 0.14, null, 70); break;
      case 'shield': tone(520, now, 0.15, 'sine', 0.14, null, 880); break;
      case 'bomb': tone(90, now, 0.5, 'sawtooth', 0.22, null, 30); tone(400, now, 0.3, 'triangle', 0.1, null, 80); break;
      case 'ach': tone(784, now, 0.1, 'triangle', 0.12); tone(1047, now + 0.1, 0.16, 'triangle', 0.12); break;
      case 'ui': tone(520, now, 0.05, 'triangle', 0.08); break;
      case 'warn': tone(330, now, 0.2, 'square', 0.12); tone(330, now + 0.28, 0.2, 'square', 0.12); break;
      case 'upgrade': tone(523, now, 0.1, 'triangle', 0.1); tone(659, now + 0.09, 0.1, 'triangle', 0.1); tone(784, now + 0.18, 0.18, 'triangle', 0.1); break;
      case 'gameover': tone(330, now, 0.3, 'sawtooth', 0.12, null, 110); tone(220, now + 0.3, 0.5, 'sawtooth', 0.12, null, 60); break;
      case 'victory': tone(523, now, 0.12, 'triangle', 0.12); tone(659, now + 0.12, 0.12, 'triangle', 0.12); tone(784, now + 0.24, 0.2, 'triangle', 0.12); tone(1047, now + 0.4, 0.4, 'triangle', 0.12); break;
    }
  }

  var music = { timer: null, next: 0, step: 0 };
  var BASS_SEQ = [55, 55, 65.41, 55, 73.42, 55, 49, 55, 55, 55, 65.41, 73.42, 82.41, 73.42, 65.41, 55];
  var ARP_SEQ = [220, 329.63, 440, 329.63, 261.63, 329.63, 392, 329.63, 246.94, 293.66, 392, 293.66, 196, 246.94, 329.63, 440];
  function scheduleMusic() {
    if (!audio.ctx || audio.ctx.state !== 'running' || !store.settings.music || state.screen !== 'playing') return;
    var c = audio.ctx;
    if (music.next < c.currentTime - 0.2) music.next = c.currentTime + 0.05;
    while (music.next < c.currentTime + 0.3) {
      var i = music.step % 16;
      tone(BASS_SEQ[i], music.next, 0.22, 'sawtooth', 0.55, audio.musicGain);
      tone(ARP_SEQ[i], music.next, 0.12, 'triangle', 0.32, audio.musicGain);
      music.next += 0.16; music.step++;
    }
  }
  function startMusic() {
    if (!audio.ctx || music.timer) return;
    music.next = audio.ctx.currentTime + 0.06;
    music.timer = setInterval(scheduleMusic, 100);
  }
  function stopMusic() { if (music.timer) { clearInterval(music.timer); music.timer = null; } }

  /* ============================================================
   * 画布 / 状态
   * ============================================================ */
  var canvas, ctx, stageEl, ui = {};
  var state = { screen: 'menu' };
  var G = { run: null, picks: null };
  var selectedShip = 0, selectedDiff = 1;
  var starT = 0, bgStars = [];
  var lastTime = 0;
  var keys = { left: false, right: false, up: false, down: false };
  var pointer = { active: false, id: null, x: 0, y: 0, ox: 0, oy: 0 };
  var SCREENS = ['sfMenu', 'sfHangar', 'sfPause', 'sfUpgrade', 'sfBoard', 'sfAch', 'sfSettings', 'sfOver'];

  function initStars() {
    bgStars.length = 0;
    for (var i = 0; i < 130; i++) bgStars.push({ x: rand(0, W), y: rand(0, H), z: rand(0.25, 1), s: rand(0.6, 2.0) });
  }
  function updateStars(dt) {
    starT += dt;
    for (var i = 0; i < bgStars.length; i++) {
      var s = bgStars[i];
      s.y += (16 + s.z * 120) * dt;
      if (s.y > H + 4) { s.y = -4; s.x = rand(0, W); }
    }
  }

  function resizeCanvas() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ============================================================
   * 一局游戏数据
   * ============================================================ */
  function newRun() {
    var ship = SHIPS[selectedShip], diff = DIFFS[selectedDiff];
    return {
      ship: ship, diff: diff,
      score: 0, sector: 0, wave: 0, phase: 'intro', phaseT: 1.4, waveT: 0, wavePause: 0, bossWarn: 0, clearT: 0,
      lives: diff.lives, hp: ship.hp, maxHp: ship.hp,
      bombs: 2, maxBombs: 3,
      weapon: ship.weapon, weaponLv: 1,
      fireMul: 1, dmgMul: 1, speedMul: 1, magnetLv: 1,
      combo: 0, comboTimer: 0, maxCombo: 0,
      time: 0, sectorDamage: false, bossStart: 0,
      pickups: 0, kills: 0, saved: false,
      player: { x: W / 2, y: H - 130, r: 12, inv: 2.2, shield: 0, star: 0, fireT: 0, alive: true },
      bullets: [], ebullets: [], enemies: [], particles: [], powerups: [], texts: [], rings: [], boss: null,
      spawnQueue: [], shake: 0, flash: 0, engineT: 0
    };
  }

  /* ============================================================
   * 更新：玩家
   * ============================================================ */
  function update(dt) {
    var run = G.run; if (!run) return;
    run.time += dt;
    var p = run.player;
    if (p.inv > 0) p.inv -= dt;
    if (p.star > 0) p.star -= dt;

    var kx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    var ky = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
    var sp = run.ship.speed * run.speedMul;
    if (kx || ky) {
      var n = Math.sqrt(kx * kx + ky * ky) || 1;
      p.x += kx / n * sp * dt; p.y += ky / n * sp * dt;
      pointer.active = false;
    }
    if (pointer.active) {
      var k = Math.min(1, dt * 16);
      p.x += (pointer.x + pointer.ox - p.x) * k;
      p.y += (pointer.y + pointer.oy - p.y) * k;
    }
    p.x = clamp(p.x, 20, W - 20); p.y = clamp(p.y, 48, H - 28);

    run.engineT -= dt;
    if (run.engineT <= 0) {
      run.engineT = 0.05;
      addParticle(run, p.x + rand(-3, 3), p.y + 16, rand(-10, 10), rand(50, 110), 0.3, rand(1.4, 2.8), run.ship.color);
    }

    updateFire(run, dt);
    updatePhase(run, dt);
    if (state.screen !== 'playing') return;
    updateEnemies(run, dt);
    if (run.boss) updateBoss(run, dt);
    updateBullets(run, dt);
    updatePowerups(run, dt);
    collide(run, dt);
    if (state.screen !== 'playing') return;
    updateFx(run, dt);

    if (run.combo > 0) { run.comboTimer -= dt; if (run.comboTimer <= 0) run.combo = 0; }
    if (run.shake > 0) run.shake = Math.max(0, run.shake - dt * 34);
    if (run.flash > 0) run.flash = Math.max(0, run.flash - dt * 1.7);
    updateHud(run);
  }

  /* ============================================================
   * 开火
   * ============================================================ */
  function updateFire(run, dt) {
    var p = run.player, w = run.weapon, lv = run.weaponLv;
    p.fireT -= dt;
    if (w === 'beam') { p.fireT = 0; return; }
    if (p.fireT > 0) return;
    var base = run.ship.fireRate / run.fireMul;
    if (w === 'pulse') {
      p.fireT = base;
      var count = lv;
      var dmg = run.ship.dmg * run.dmgMul;
      for (var i = 0; i < count; i++) {
        var off = count === 1 ? 0 : (i - (count - 1) / 2);
        var ang = off * 0.075;
        run.bullets.push({ x: p.x + off * 9, y: p.y - 14, vx: Math.sin(ang) * 760, vy: -Math.cos(ang) * 760, r: 4, dmg: dmg, kind: 'pulse', color: '#7dd3fc', life: 2 });
      }
      sfx('shoot');
    } else if (w === 'spread') {
      p.fireT = base * 1.3;
      var n = lv + 2, step = 0.13 + lv * 0.022, dmg2 = run.ship.dmg * run.dmgMul * 0.62;
      for (var j = 0; j < n; j++) {
        var a2 = -Math.PI / 2 + (j - (n - 1) / 2) * step;
        run.bullets.push({ x: p.x, y: p.y - 12, vx: Math.cos(a2) * 640, vy: Math.sin(a2) * 640, r: 4.5, dmg: dmg2, kind: 'spread', color: '#86efac', life: 2 });
      }
      sfx('shoot');
    } else if (w === 'missile') {
      p.fireT = base * 2.4;
      var cnt = 1 + Math.floor(lv / 2);
      var dmg3 = run.ship.dmg * run.dmgMul * 2.4;
      for (var k = 0; k < cnt; k++) {
        var side = cnt === 1 ? 0 : (k % 2 ? 1 : -1) * (1 + Math.floor(k / 2));
        run.bullets.push({ x: p.x + side * 10, y: p.y - 6, vx: side * 80, vy: -360, r: 5, dmg: dmg3, kind: 'missile', color: '#fcd34d', life: 3.2, target: null, splash: 36 });
      }
      sfx('shoot');
    }
  }

  /* ============================================================
   * 关卡流程
   * ============================================================ */
  function startWave(run) {
    var stage = STAGES[run.sector];
    var count = Math.round((4 + run.wave + run.sector * 0.7) * run.diff.density);
    count = clamp(count, 3, 20);
    var q = [], tt = 0.3;
    for (var i = 0; i < count; i++) {
      var type = stage.pool[randInt(0, stage.pool.length - 1)];
      tt += rand(0.36, 0.6) / Math.sqrt(run.diff.density);
      q.push({ t: tt, type: type, x: rand(44, W - 44) });
    }
    run.spawnQueue = q; run.waveT = 0;
  }

  function updatePhase(run, dt) {
    var stage = STAGES[run.sector];
    if (run.phase === 'intro') {
      run.phaseT -= dt;
      if (run.phaseT <= 0) { run.phase = 'waves'; run.wave = 0; startWave(run); }
      return;
    }
    if (run.phase === 'waves') {
      run.waveT += dt;
      while (run.spawnQueue.length && run.spawnQueue[0].t <= run.waveT) {
        var s = run.spawnQueue.shift();
        spawnEnemy(run, s.type, s.x);
      }
      if (!run.spawnQueue.length && !run.enemies.length) {
        run.wave++;
        if (run.wave >= WAVES_PER_SECTOR) {
          run.phase = 'bosswarn'; run.bossWarn = 2.6;
          showBanner(t('bossWarn'), stage.name, 2.2);
          sfx('warn');
        } else {
          run.phase = 'wavepause'; run.wavePause = 0.7;
        }
      }
      return;
    }
    if (run.phase === 'wavepause') {
      run.wavePause -= dt;
      if (run.wavePause <= 0) { run.phase = 'waves'; startWave(run); }
      return;
    }
    if (run.phase === 'bosswarn') {
      run.bossWarn -= dt;
      if (run.bossWarn <= 0) spawnBoss(run);
      return;
    }
    if (run.phase === 'clear') {
      run.clearT -= dt;
      if (run.clearT <= 0) {
        if (run.sector >= STAGES.length - 1 || run.saved === 'victory') { endGame(true); }
        else openUpgrade();
      }
      return;
    }
  }

  /* ============================================================
   * 敌机
   * ============================================================ */
  function spawnEnemy(run, type, x) {
    var def = ENEMY_TYPES[type];
    var hp = Math.max(1, Math.round(def.hp * (1 + run.sector * 0.17) * run.diff.hpMul));
    var e = {
      type: type, x: x, sx: x, y: -26, r: def.r, hp: hp, maxHp: hp, score: def.score,
      vy: def.speed * run.diff.speedMul, vx: 0, t: rand(0, 8),
      move: def.move, shootInt: def.shoot || 0, shootT: def.shoot ? rand(0.7, def.shoot) : 0,
      color: def.color, hit: 0, dead: false, ty: rand(110, 230)
    };
    if (def.move === 'dive') e.vx = clamp((run.player.x - x) / ((H + 40) / def.speed), -160, 160);
    run.enemies.push(e);
  }

  function updateEnemies(run, dt) {
    var arr = run.enemies;
    for (var i = arr.length - 1; i >= 0; i--) {
      var e = arr[i];
      e.t += dt; if (e.hit > 0) e.hit -= dt;
      switch (e.move) {
        case 'zigzag': e.x = e.sx + Math.sin(e.t * 3.2) * 62; e.y += e.vy * dt; break;
        case 'sine': e.x = e.sx + Math.sin(e.t * 2.1) * 76; e.y += e.vy * dt * 0.88; break;
        case 'dive': e.x += e.vx * dt; e.y += e.vy * 1.35 * dt; break;
        case 'hover':
          if (e.y < e.ty) { e.y += e.vy * dt; }
          else { e.x = e.sx + Math.sin(e.t * 1.1) * 80; e.y = e.ty + Math.sin(e.t * 2.2) * 10; }
          break;
        default: e.y += e.vy * dt;
      }
      if (e.shootInt > 0 && e.y > 4 && e.y < H * 0.82) {
        e.shootT -= dt;
        if (e.shootT <= 0) { e.shootT = e.shootInt / (0.85 + run.sector * 0.035); enemyShoot(run, e); }
      }
      if (e.y > H + 40) { arr.splice(i, 1); }
    }
  }

  function enemyBullet(run, x, y, ang, spd, color) {
    run.ebullets.push({ x: x, y: y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r: 4.6, color: color, life: 6 });
  }
  function enemyShoot(run, e) {
    var p = run.player;
    var bs = 168 * (0.9 + run.sector * 0.045) * run.diff.speedMul;
    var base = Math.atan2(p.y - e.y, p.x - e.x);
    switch (e.type) {
      case 'fighter': enemyBullet(run, e.x, e.y + e.r * 0.4, base, bs, e.color); break;
      case 'bomber': enemyBullet(run, e.x, e.y + e.r * 0.4, base - 0.18, bs, e.color); enemyBullet(run, e.x, e.y + e.r * 0.4, base + 0.18, bs, e.color); break;
      case 'gunship': enemyBullet(run, e.x, e.y + e.r * 0.4, base - 0.24, bs, e.color); enemyBullet(run, e.x, e.y + e.r * 0.4, base, bs, e.color); enemyBullet(run, e.x, e.y + e.r * 0.4, base + 0.24, bs, e.color); break;
      case 'ufo': enemyBullet(run, e.x, e.y + e.r * 0.4, base, bs * 1.15, e.color); break;
      case 'elite': for (var i = -2; i <= 2; i++) enemyBullet(run, e.x, e.y + e.r * 0.4, base + i * 0.19, bs, e.color); break;
      default: break;
    }
  }

  /* ============================================================
   * 首领
   * ============================================================ */
  function spawnBoss(run) {
    var b = STAGES[run.sector].boss;
    var hp = Math.round(b.hp * run.diff.hpMul);
    run.boss = { isBoss: true, x: W / 2, y: -100, r: 50, hp: hp, maxHp: hp, phase: 1, t: 0, shootT: 1.4, spiralT: 0, spiralAng: rand(0, TAU), pattern: b.pattern, rate: b.rate, color: b.color, name: b.name, dying: 0, hit: 0, entered: false, minionT: 5, ringOff: 0 };
    run.phase = 'boss'; run.bossStart = run.time;
    showBanner(b.name, 'BOSS', 2.4);
    sfx('warn');
  }
  function bossBullet(run, b, ang, spd) {
    enemyBullet(run, b.x + Math.cos(ang) * b.r * 0.55, b.y + Math.sin(ang) * b.r * 0.55, ang, spd, b.color);
  }
  function bossAttack(run, b) {
    var p = run.player;
    var base = Math.atan2(p.y - b.y, p.x - b.x);
    var spd = 162 + run.sector * 7;
    var i;
    if (b.pattern === 'fan') {
      var n = b.phase === 2 ? 7 : 5;
      for (i = 0; i < n; i++) bossBullet(run, b, base + (i - (n - 1) / 2) * 0.14, spd);
    } else if (b.pattern === 'aimed') {
      var m = b.phase === 2 ? 4 : 2;
      for (i = 0; i < m; i++) bossBullet(run, b, base + (i === 0 ? 0 : (i % 2 ? 1 : -1) * 0.1 * Math.ceil(i / 2)), spd * 1.25);
    } else if (b.pattern === 'ring') {
      var cnt = b.phase === 2 ? 16 : 12;
      b.ringOff += 0.2;
      for (i = 0; i < cnt; i++) bossBullet(run, b, b.ringOff + i * TAU / cnt, spd * 0.8);
    } else {
      var c2 = b.phase === 2 ? 10 : 6;
      for (i = 0; i < c2; i++) bossBullet(run, b, b.spiralAng + i * TAU / c2, spd * 0.85);
    }
  }
  function updateBoss(run, dt) {
    var b = run.boss; if (!b) return;
    b.t += dt; if (b.hit > 0) b.hit -= dt;
    if (b.dying > 0) {
      b.dying -= dt;
      if (Math.random() < dt * 26) { explode(run, b.x + rand(-b.r, b.r), b.y + rand(-b.r, b.r), 0); run.shake = Math.max(run.shake, 8); }
      if (b.dying <= 0) finalizeBoss(run);
      return;
    }
    if (!b.entered) {
      b.y += 110 * dt;
      if (b.y >= 150) { b.y = 150; b.entered = true; }
      return;
    }
    b.x = W / 2 + Math.sin(b.t * 0.62) * 128;
    b.y = 150 + Math.sin(b.t * 1.25) * 12;
    if (b.phase === 1 && b.hp <= b.maxHp * 0.5) {
      b.phase = 2;
      showBanner(t('phase2'), b.name, 1.8);
      run.shake = 16; run.flash = 0.35; sfx('warn');
      ring(run, b.x, b.y, 520, b.color);
    }
    var rate = b.rate * (b.phase === 2 ? 0.72 : 1);
    if (b.pattern === 'spiral' || (b.phase === 2 && b.pattern === 'fan')) {
      b.spiralT -= dt;
      if (b.spiralT <= 0) {
        b.spiralT = b.phase === 2 ? 0.085 : 0.12;
        b.spiralAng += 0.42;
        var n = b.phase === 2 ? 3 : 2;
        for (var i = 0; i < n; i++) bossBullet(run, b, b.spiralAng + i * TAU / n, 148 + run.sector * 6);
      }
    }
    b.shootT -= dt;
    if (b.shootT <= 0) { b.shootT = rate; bossAttack(run, b); }
    if (b.phase === 2) {
      b.minionT -= dt;
      if (b.minionT <= 0) {
        b.minionT = 8;
        spawnEnemy(run, 'scout', clamp(b.x - 90, 40, W - 40));
        spawnEnemy(run, 'scout', clamp(b.x + 90, 40, W - 40));
      }
    }
  }
  function damageBoss(run, b, dmg) {
    if (b.dying > 0) return;
    b.hp -= dmg; b.hit = 0.08;
    if (b.hp <= 0) {
      b.hp = 0; b.dying = 1.3;
      run.ebullets.length = 0;
      run.score += Math.round((1500 + run.sector * 800) * run.diff.scoreMul);
      run.kills++;
      explode(run, b.x, b.y, 2);
      run.shake = 22; run.flash = 0.5;
      sfx('bigExplode');
      unlock('boss_slayer');
      if (run.time - run.bossStart <= 30) unlock('pacifist_boss');
    }
  }
  function finalizeBoss(run) {
    run.boss = null;
    run.phase = 'clear'; run.clearT = 1.7;
    showBanner(t('sectorClear'), STAGES[run.sector].name, 1.6);
    ring(run, W / 2, H / 2, 900, STAGES[run.sector].tint);
    if (!run.sectorDamage) unlock('untouched');
    if (run.sector >= STAGES.length - 1) run.saved = 'victory';
  }

  /* ============================================================
   * 子弹 / 碰撞
   * ============================================================ */
  function findTarget(run, b) {
    var best = null, bd = 1e9;
    for (var i = 0; i < run.enemies.length; i++) {
      var e = run.enemies[i]; var d = dist(b.x, b.y, e.x, e.y);
      if (d < bd) { bd = d; best = e; }
    }
    if (run.boss && run.boss.dying <= 0) {
      var db = dist(b.x, b.y, run.boss.x, run.boss.y);
      if (db - 60 < bd) best = run.boss;
    }
    return best;
  }
  function updateBullets(run, dt) {
    var arr = run.bullets, i, b;
    for (i = arr.length - 1; i >= 0; i--) {
      b = arr[i];
      b.life -= dt;
      if (b.kind === 'missile') {
        var tgt = b.target;
        if (!tgt || tgt.dead || (tgt.isBoss && (!run.boss || run.boss !== tgt || run.boss.dying > 0))) tgt = findTarget(run, b);
        b.target = tgt;
        if (tgt) {
          var ta = Math.atan2(tgt.y - b.y, tgt.x - b.x);
          var cur = Math.atan2(b.vy, b.vx);
          var df = ta - cur;
          while (df > Math.PI) df -= TAU;
          while (df < -Math.PI) df += TAU;
          cur += clamp(df, -7 * dt, 7 * dt);
          var spd = Math.min(560, Math.sqrt(b.vx * b.vx + b.vy * b.vy) + 720 * dt);
          b.vx = Math.cos(cur) * spd; b.vy = Math.sin(cur) * spd;
        }
        if (Math.random() < dt * 45) addParticle(run, b.x, b.y, rand(-18, 18), rand(20, 60), 0.24, 2, '#fcd34d');
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.life <= 0 || b.y < -30 || b.y > H + 20 || b.x < -30 || b.x > W + 30) arr.splice(i, 1);
    }
    var eb = run.ebullets, e;
    for (i = eb.length - 1; i >= 0; i--) {
      e = eb[i];
      e.life -= dt; e.x += e.vx * dt; e.y += e.vy * dt;
      if (e.life <= 0 || e.y > H + 20 || e.y < -20 || e.x < -20 || e.x > W + 20) eb.splice(i, 1);
    }
  }

  function collide(run, dt) {
    var p = run.player, i, j, b, e;
    for (i = run.bullets.length - 1; i >= 0; i--) {
      b = run.bullets[i];
      var hit = false;
      for (j = run.enemies.length - 1; j >= 0; j--) {
        e = run.enemies[j];
        if (dist(b.x, b.y, e.x, e.y) < e.r + b.r) {
          damageEnemy(run, e, b.dmg);
          spark(run, b.x, b.y, b.color, 4);
          if (b.splash) splash(run, b.x, b.y, b.splash, b.dmg * 0.5, e);
          hit = true; break;
        }
      }
      if (!hit && run.boss && run.boss.dying <= 0 && dist(b.x, b.y, run.boss.x, run.boss.y) < run.boss.r * 0.82 + b.r) {
        damageBoss(run, run.boss, b.dmg);
        spark(run, b.x, b.y, b.color, 4);
        if (b.splash) splash(run, b.x, b.y, b.splash, b.dmg * 0.5, run.boss);
        hit = true;
      }
      if (hit) run.bullets.splice(i, 1);
    }

    if (run.weapon === 'beam') {
      var lv = run.weaponLv, hw = 4 + lv * 1.6;
      var dps = run.ship.dmg * run.dmgMul * (10 + lv * 4.5);
      for (j = run.enemies.length - 1; j >= 0; j--) {
        e = run.enemies[j];
        if (e.y < p.y && Math.abs(e.x - p.x) < e.r + hw) {
          damageEnemy(run, e, dps * dt);
          if (Math.random() < dt * 26) spark(run, e.x + rand(-6, 6), e.y + e.r * 0.5, '#fca5a5', 1);
        }
      }
      if (run.boss && run.boss.dying <= 0 && run.boss.y < p.y && Math.abs(run.boss.x - p.x) < run.boss.r * 0.7 + hw) {
        damageBoss(run, run.boss, dps * dt);
        if (Math.random() < dt * 26) spark(run, p.x + rand(-hw, hw), run.boss.y + run.boss.r * 0.5, '#fca5a5', 1);
      }
      for (j = run.ebullets.length - 1; j >= 0; j--) {
        e = run.ebullets[j];
        if (e.y < p.y && Math.abs(e.x - p.x) < hw + e.r) { spark(run, e.x, e.y, '#fca5a5', 2); run.ebullets.splice(j, 1); }
      }
    }

    for (j = run.ebullets.length - 1; j >= 0; j--) {
      e = run.ebullets[j];
      if (dist(e.x, e.y, p.x, p.y) < p.r + e.r - 3) { run.ebullets.splice(j, 1); hitPlayer(run); if (state.screen !== 'playing') return; }
    }
    for (j = run.enemies.length - 1; j >= 0; j--) {
      e = run.enemies[j];
      if (dist(e.x, e.y, p.x, p.y) < p.r + e.r * 0.8) {
        if (p.star > 0) { damageEnemy(run, e, 99); continue; }
        damageEnemy(run, e, 6);
        hitPlayer(run);
        if (state.screen !== 'playing') return;
      }
    }
    if (run.boss && run.boss.dying <= 0 && dist(run.boss.x, run.boss.y, p.x, p.y) < run.boss.r * 0.8 + p.r) {
      if (p.star <= 0) hitPlayer(run);
    }
  }

  function splash(run, x, y, r, dmg, exclude) {
    ring(run, x, y, r * 2.6, '#fcd34d');
    for (var i = run.enemies.length - 1; i >= 0; i--) {
      var e = run.enemies[i];
      if (e !== exclude && e && !e.dead && dist(x, y, e.x, e.y) < r + e.r) damageEnemy(run, e, dmg);
    }
    if (run.boss && run.boss !== exclude && run.boss.dying <= 0 && dist(x, y, run.boss.x, run.boss.y) < r + run.boss.r * 0.8) damageBoss(run, run.boss, dmg);
  }

  function damageEnemy(run, e, dmg) {
    if (!e || e.dead) return;
    e.hp -= dmg; e.hit = 0.09;
    if (e.hp <= 0) killEnemy(run, e);
  }
  function killEnemy(run, e) {
    if (e.dead) return;
    e.dead = true;
    run.kills++;
    run.combo = Math.min(8, run.combo + 1);
    run.comboTimer = 3;
    run.maxCombo = Math.max(run.maxCombo, run.combo);
    var mul = 1 + (run.combo - 1) * 0.2;
    var gain = Math.round(e.score * mul * run.diff.scoreMul);
    run.score += gain;
    addText(run, e.x, e.y, '+' + gain, '#fef08a');
    explode(run, e.x, e.y, e.r > 20 ? 1 : 0);
    var idx = run.enemies.indexOf(e);
    if (idx >= 0) run.enemies.splice(idx, 1);
    unlock('first_blood');
    if (run.combo >= 8) unlock('combo_master');
    if (run.score >= 100000) unlock('score_100k');
    maybeDrop(run, e);
  }

  function maybeDrop(run, e) {
    var chance = 0.12 + (e.type === 'elite' ? 0.28 : e.type === 'ufo' ? 0.12 : e.type === 'gunship' ? 0.06 : 0) + run.sector * 0.004;
    if (Math.random() > chance) return;
    var pool = ['weapon', 'weapon', 'weapon', 'weapon', 'coin', 'coin', 'shield', 'shield', 'repair', 'bomb', 'magnet', 'star'];
    var type = pool[randInt(0, pool.length - 1)];
    if (type === 'repair' && run.hp >= run.maxHp) type = 'coin';
    if (type === 'bomb' && run.bombs >= run.maxBombs) type = 'coin';
    run.powerups.push({ x: e.x, y: e.y, type: type, vy: 60, t: 0, r: 12 });
  }

  function hitPlayer(run) {
    var p = run.player;
    if (p.inv > 0 || p.star > 0 || !p.alive) return;
    if (p.shield > 0) {
      p.shield--; p.inv = 1.4;
      ring(run, p.x, p.y, 140, '#60a5fa');
      sfx('shield');
      return;
    }
    run.hp -= 1;
    run.combo = 0; run.comboTimer = 0;
    p.inv = 2.0;
    run.shake = 14; run.flash = 0.4;
    run.sectorDamage = true;
    spark(run, p.x, p.y, '#f87171', 12);
    sfx('hurt');
    if (run.hp <= 0) {
      run.lives--;
      explode(run, p.x, p.y, 2);
      run.shake = 24;
      if (run.lives <= 0) { p.alive = false; endGame(false); return; }
      run.hp = run.maxHp;
      p.x = W / 2; p.y = H - 130; p.inv = 2.8; p.shield = 0;
      showBanner(t('respawn'), '× ' + run.lives, 1.5);
    }
  }

  /* ============================================================
   * 道具
   * ============================================================ */
  var PU_STYLE = {
    weapon: { color: '#38bdf8', glyph: 'W' }, shield: { color: '#60a5fa', glyph: 'S' }, star: { color: '#facc15', glyph: '★' },
    repair: { color: '#4ade80', glyph: '+' }, bomb: { color: '#fbbf24', glyph: '◆' }, magnet: { color: '#818cf8', glyph: 'M' }, coin: { color: '#fcd34d', glyph: '●' }
  };
  function updatePowerups(run, dt) {
    var p = run.player;
    var pullR = 62 + (run.magnetLv - 1) * 55;
    for (var i = run.powerups.length - 1; i >= 0; i--) {
      var u = run.powerups[i];
      u.t += dt;
      u.y += u.vy * dt;
      var d = dist(u.x, u.y, p.x, p.y);
      if (d < pullR && d > 0) {
        var a = Math.atan2(p.y - u.y, p.x - u.x), s = 300 + (pullR - d) * 3.2;
        u.x += Math.cos(a) * s * dt; u.y += Math.sin(a) * s * dt;
      }
      if (d < p.r + u.r + 8) { collect(run, u); run.powerups.splice(i, 1); continue; }
      if (u.y > H + 22) run.powerups.splice(i, 1);
    }
  }
  function collect(run, u) {
    run.pickups++;
    var p = run.player;
    sfx('power');
    if (u.type === 'weapon') {
      var ids = ['pulse', 'spread', 'beam', 'missile'];
      var pick = Math.random() < 0.6 ? run.weapon : ids[randInt(0, 3)];
      if (pick === run.weapon) {
        if (run.weaponLv < 5) {
          run.weaponLv++;
          addText(run, p.x, p.y - 26, weaponLabel(pick) + ' Lv.' + run.weaponLv, WEAPONS[pick].color);
        } else {
          run.score += Math.round(300 * run.diff.scoreMul);
          addText(run, p.x, p.y - 26, '+300', '#fef08a');
        }
      } else {
        run.weapon = pick;
        addText(run, p.x, p.y - 26, weaponLabel(pick) + ' Lv.' + run.weaponLv, WEAPONS[pick].color);
      }
    } else if (u.type === 'shield') {
      p.shield = 1;
      addText(run, p.x, p.y - 26, '护盾', '#60a5fa');
    } else if (u.type === 'star') {
      p.star = 6;
      addText(run, p.x, p.y - 26, '无敌', '#facc15');
    } else if (u.type === 'repair') {
      run.hp = Math.min(run.maxHp, run.hp + 1);
      addText(run, p.x, p.y - 26, '+1 HP', '#4ade80');
    } else if (u.type === 'bomb') {
      run.bombs = Math.min(run.maxBombs + 1, run.bombs + 1);
      run.maxBombs = Math.max(run.maxBombs, run.bombs);
      addText(run, p.x, p.y - 26, '炸弹 +1', '#fbbf24');
    } else if (u.type === 'magnet') {
      run.magnetLv += 1;
      addText(run, p.x, p.y - 26, '磁力线圈', '#818cf8');
      for (var k = run.powerups.length - 1; k >= 0; k--) {
        var o = run.powerups[k];
        if (o && o !== u && ['coin', 'shield', 'star', 'repair', 'bomb'].indexOf(o.type) >= 0) { collect(run, o); run.powerups.splice(k, 1); }
      }
    } else {
      run.score += Math.round(60 * run.diff.scoreMul);
      addText(run, p.x, p.y - 26, '+60', '#fcd34d');
    }
    if (run.pickups >= 30) unlock('collector');
    updateHud(run);
  }

  function useBomb(run) {
    if (!run || state.screen !== 'playing') return;
    if (run.bombs <= 0) return;
    run.bombs--; store.stats.bombs++; saveStore();
    unlock('demolition');
    for (var i = 0; i < run.ebullets.length; i++) spark(run, run.ebullets[i].x, run.ebullets[i].y, '#fff', 2);
    run.ebullets.length = 0;
    for (var j = run.enemies.length - 1; j >= 0; j--) damageEnemy(run, run.enemies[j], 30 + run.sector * 3);
    if (run.boss && run.boss.dying <= 0) damageBoss(run, run.boss, 28 + run.sector * 4);
    run.shake = 20; run.flash = 0.5;
    sfx('bomb');
    ring(run, run.player.x, run.player.y, 700, '#7dd3fc');
    updateHud(run);
  }

  /* ============================================================
   * 特效
   * ============================================================ */
  function addParticle(run, x, y, vx, vy, life, size, color) {
    if (run.particles.length > 420) run.particles.shift();
    run.particles.push({ x: x, y: y, vx: vx, vy: vy, life: life, max: life, size: size, color: color });
  }
  function spark(run, x, y, color, n) {
    for (var i = 0; i < n; i++) { var a = rand(0, TAU), s = rand(30, 160); addParticle(run, x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.18, 0.4), rand(1.2, 2.6), color); }
  }
  function ring(run, x, y, maxR, color) { run.rings.push({ x: x, y: y, r: 6, maxR: maxR, life: 0.45, max: 0.45, color: color }); }
  function addText(run, x, y, text, color) { run.texts.push({ x: x, y: y, text: text, life: 0.9, color: color }); }
  function explode(run, x, y, big) {
    var n = big ? 26 : 12;
    for (var i = 0; i < n; i++) {
      var a = rand(0, TAU), s = rand(40, big ? 320 : 200);
      addParticle(run, x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.28, 0.7), rand(1.5, big ? 5 : 3.4), Math.random() < 0.5 ? '#fef08a' : '#fb923c');
    }
    ring(run, x, y, big ? 240 : 110, '#fdba74');
    sfx(big ? 'bigExplode' : 'explode');
  }
  function updateFx(run, dt) {
    var i, q;
    var arr = run.particles;
    for (i = arr.length - 1; i >= 0; i--) {
      q = arr[i]; q.life -= dt;
      if (q.life <= 0) { arr.splice(i, 1); continue; }
      q.x += q.vx * dt; q.y += q.vy * dt;
      q.vx *= (1 - 2.4 * dt); q.vy *= (1 - 2.4 * dt);
    }
    var rs = run.rings;
    for (i = rs.length - 1; i >= 0; i--) {
      q = rs[i]; q.life -= dt; q.r += (q.maxR - q.r) * Math.min(1, dt * 6);
      if (q.life <= 0) rs.splice(i, 1);
    }
    var ts = run.texts;
    for (i = ts.length - 1; i >= 0; i--) {
      q = ts[i]; q.life -= dt; q.y -= 36 * dt;
      if (q.life <= 0) ts.splice(i, 1);
    }
  }

  /* ============================================================
   * 成就 / 排行榜 / 结算
   * ============================================================ */
  function unlock(id) {
    if (store.achievements[id]) return;
    store.achievements[id] = true;
    saveStore();
    var a = null;
    for (var i = 0; i < ACHS.length; i++) if (ACHS[i].id === id) a = ACHS[i];
    if (a) showToast('🏆 ' + a.name + ' · ' + a.desc);
    sfx('ach');
  }

  function openUpgrade() {
    var picks = UPGRADES.slice().sort(function () { return Math.random() - 0.5; }).slice(0, 3);
    G.picks = picks;
    state.screen = 'upgrade';
    if (ui.upgradeCards) {
      ui.upgradeCards.innerHTML = picks.map(function (u, i) {
        return '<button type="button" class="sf-upcard" data-idx="' + i + '"><span class="sf-upcard__key">' + (i + 1) + '</span><b>' + esc(u.name) + '</b><small>' + esc(u.desc) + '</small></button>';
      }).join('');
    }
    showScreen('sfUpgrade');
    sfx('upgrade');
  }
  function chooseUpgrade(u) {
    if (!u || state.screen !== 'upgrade' || !G.run) return;
    var run = G.run;
    switch (u.id) {
      case 'firepower': run.dmgMul *= 1.2; break;
      case 'armor': run.maxHp += 1; run.hp = Math.min(run.maxHp, run.hp + 1); break;
      case 'agility': run.speedMul *= 1.12; break;
      case 'cooldown': run.fireMul *= 1.12; break;
      case 'bomb': run.maxBombs += 1; run.bombs = run.maxBombs; break;
      case 'magnet': run.magnetLv += 1; break;
    }
    run.sector++;
    run.sectorDamage = false;
    run.phase = 'intro'; run.phaseT = 1.4;
    run.player.inv = Math.max(run.player.inv, 1.0);
    run.boss = null;
    state.screen = 'playing';
    showScreen('');
    ui.hud.hidden = false; ui.touchUI.hidden = !IS_TOUCH;
    var st = STAGES[run.sector];
    showBanner(st.name, st.code, 1.8);
    if (run.sector >= 4) unlock('survivor');
    startMusic();
    updateHud(run, true);
  }

  function endGame(victory) {
    var run = G.run; if (!run) return;
    state.screen = victory ? 'victory' : 'gameover';
    stopMusic();
    if (victory) {
      unlock('champion');
      if (run.diff.id === 'nightmare') unlock('nightmare');
    }
    if (run.score > store.stats.best) store.stats.best = run.score;
    saveStore();
    ui.hud.hidden = true; ui.touchUI.hidden = true;
    if (ui.overTitle) ui.overTitle.textContent = victory ? t('victory') : t('over');
    if (ui.overTitle) ui.overTitle.className = 'sf-over-title' + (victory ? ' is-victory' : '');
    if (ui.overScore) ui.overScore.textContent = String(run.score);
    if (ui.overStats) {
      ui.overStats.innerHTML = [
        [t('reached'), t('sector') + ' ' + (run.sector + 1) + ' / ' + STAGES.length],
        [t('kill'), String(run.kills)],
        [t('maxCombo'), '× ' + Math.max(1, run.maxCombo)],
        [t('timeLabel'), fmtTime(run.time)]
      ].map(function (x) { return '<div class="sf-over-cell"><small>' + esc(x[0]) + '</small><b>' + esc(x[1]) + '</b></div>'; }).join('');
    }
    if (ui.nameInput) ui.nameInput.value = store.name || 'ACE';
    if (ui.saveBtn) { ui.saveBtn.disabled = false; ui.saveBtn.textContent = t('saveScore'); }
    showScreen('sfOver');
    sfx(victory ? 'victory' : 'gameover');
  }

  function saveRunScore() {
    var run = G.run;
    if (!run || state.screen === 'menu') return;
    if (run.savedScore) { showToast(t('saved')); return; }
    var name = (ui.nameInput && ui.nameInput.value ? ui.nameInput.value : store.name || 'ACE').trim().slice(0, 12) || 'ACE';
    store.name = name;
    store.leaderboard.push({ name: name, score: run.score, sector: run.sector + 1, ship: run.ship.code || run.ship.en, diff: run.diff.id, date: new Date().toISOString().slice(0, 10) });
    store.leaderboard.sort(function (a, b) { return b.score - a.score; });
    store.leaderboard = store.leaderboard.slice(0, 10);
    run.savedScore = true;
    saveStore();
    if (ui.saveBtn) { ui.saveBtn.disabled = true; ui.saveBtn.textContent = t('saved'); }
    showToast(t('saved'));
    sfx('ui');
  }

  /* ============================================================
   * 渲染
   * ============================================================ */
  function render() {
    var run = G.run;
    ctx.clearRect(0, 0, W, H);
    drawBackground(run);
    if (run) {
      var sx = 0, sy = 0;
      if (run.shake > 0 && store.settings.shake) { sx = rand(-1, 1) * run.shake * 0.5; sy = rand(-1, 1) * run.shake * 0.5; }
      ctx.save(); ctx.translate(sx, sy);
      drawPowerups(run);
      drawEnemies(run);
      if (run.boss) drawBoss(run.boss);
      drawBullets(run);
      if (run.player.alive) drawPlayer(run, starT);
      if (run.weapon === 'beam' && state.screen === 'playing') drawBeam(run, starT);
      drawFx(run);
      ctx.restore();
      if (run.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + (run.flash * 0.32) + ')'; ctx.fillRect(0, 0, W, H); }
      if (run.boss && run.boss.entered && run.boss.dying <= 0) drawBossBar(run.boss);
    }
  }

  function drawBackground(run) {
    var tint = run ? STAGES[run.sector].tint : '#38bdf8';
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#040713'); g.addColorStop(0.55, '#0a0f24'); g.addColorStop(1, '#050816');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalAlpha = 0.15;
    var cx = W * 0.5 + Math.sin(starT * 0.12) * 120, cy = H * 0.35 + Math.cos(starT * 0.1) * 90;
    var rg = ctx.createRadialGradient(cx, cy, 10, cx, cy, 380);
    rg.addColorStop(0, tint); rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    for (var i = 0; i < bgStars.length; i++) {
      var s = bgStars[i];
      ctx.globalAlpha = 0.22 + s.z * 0.68;
      ctx.fillStyle = s.z > 0.8 ? '#e0f2fe' : '#94a3b8';
      ctx.fillRect(s.x, s.y, s.s, s.s * (1 + s.z));
    }
    ctx.globalAlpha = 1;
    var vg = ctx.createLinearGradient(0, 0, 0, 110);
    vg.addColorStop(0, 'rgba(2,6,18,0.7)'); vg.addColorStop(1, 'rgba(2,6,18,0)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, 110);
  }

  function drawPlayer(run, now) {
    var p = run.player, ship = run.ship;
    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.inv > 0 && Math.floor(now * 14) % 2 === 0) ctx.globalAlpha = 0.35;
    var fl = 10 + Math.sin(now * 40) * 4;
    ctx.fillStyle = 'rgba(125,211,252,0.85)';
    ctx.beginPath(); ctx.moveTo(-5, 16); ctx.lineTo(0, 16 + fl + 6); ctx.lineTo(5, 16); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(251,146,60,0.8)';
    ctx.beginPath(); ctx.moveTo(-2.5, 16); ctx.lineTo(0, 16 + fl * 0.6); ctx.lineTo(2.5, 16); ctx.closePath(); ctx.fill();
    ctx.shadowColor = ship.color; ctx.shadowBlur = 14;
    ctx.fillStyle = ship.color;
    if (ship.id === 'falcon') {
      ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(6, -6); ctx.lineTo(17, 10); ctx.lineTo(8, 8); ctx.lineTo(5, 15); ctx.lineTo(-5, 15); ctx.lineTo(-8, 8); ctx.lineTo(-17, 10); ctx.lineTo(-6, -6); ctx.closePath(); ctx.fill();
    } else if (ship.id === 'viper') {
      ctx.beginPath(); ctx.moveTo(0, -24); ctx.lineTo(5, -4); ctx.lineTo(14, 12); ctx.lineTo(6, 9); ctx.lineTo(3, 16); ctx.lineTo(-3, 16); ctx.lineTo(-6, 9); ctx.lineTo(-14, 12); ctx.lineTo(-5, -4); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(9, -8); ctx.lineTo(22, 6); ctx.lineTo(14, 12); ctx.lineTo(8, 16); ctx.lineTo(-8, 16); ctx.lineTo(-14, 12); ctx.lineTo(-22, 6); ctx.lineTo(-9, -8); ctx.closePath(); ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(240,249,255,0.92)';
    ctx.beginPath(); ctx.ellipse(0, -6, 3.2, 6, 0, 0, TAU); ctx.fill();
    if (p.shield > 0) { ctx.strokeStyle = 'rgba(96,165,250,0.85)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 24 + Math.sin(now * 6) * 2, 0, TAU); ctx.stroke(); }
    if (p.star > 0) { ctx.strokeStyle = 'rgba(250,204,21,' + (0.55 + 0.3 * Math.sin(now * 12)) + ')'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 28, 0, TAU); ctx.stroke(); }
    ctx.restore();
  }

  function drawEnemies(run) {
    for (var i = 0; i < run.enemies.length; i++) {
      var e = run.enemies[i];
      ctx.save(); ctx.translate(e.x, e.y);
      ctx.fillStyle = e.hit > 0 ? '#ffffff' : e.color;
      var k, a, rr;
      switch (e.type) {
        case 'scout':
          ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(-9, -8); ctx.lineTo(0, -4); ctx.lineTo(9, -8); ctx.closePath(); ctx.fill(); break;
        case 'fighter':
          ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(-12, 0); ctx.lineTo(-5, -9); ctx.lineTo(5, -9); ctx.lineTo(12, 0); ctx.closePath(); ctx.fill(); break;
        case 'bomber':
          ctx.beginPath(); for (k = 0; k < 6; k++) { a = k * TAU / 6 + Math.PI / 6; if (k) ctx.lineTo(Math.cos(a) * 15, Math.sin(a) * 15); else ctx.moveTo(Math.cos(a) * 15, Math.sin(a) * 15); }
          ctx.closePath(); ctx.fill(); break;
        case 'interceptor':
          ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(-6, -6); ctx.lineTo(-12, -13); ctx.lineTo(-3, -10); ctx.lineTo(0, -15); ctx.lineTo(3, -10); ctx.lineTo(12, -13); ctx.lineTo(6, -6); ctx.closePath(); ctx.fill(); break;
        case 'gunship':
          ctx.beginPath(); ctx.moveTo(-16, -10); ctx.lineTo(16, -10); ctx.lineTo(11, 8); ctx.lineTo(4, 14); ctx.lineTo(-4, 14); ctx.lineTo(-11, 8); ctx.closePath(); ctx.fill(); break;
        case 'ufo':
          ctx.beginPath(); ctx.ellipse(0, 0, 18, 7, 0, 0, TAU); ctx.fill();
          ctx.beginPath(); ctx.arc(0, -3, 8, Math.PI, 0); ctx.fill(); break;
        case 'elite':
          ctx.beginPath(); for (k = 0; k < 8; k++) { a = k * TAU / 8; if (k) ctx.lineTo(Math.cos(a) * 19, Math.sin(a) * 19); else ctx.moveTo(Math.cos(a) * 19, Math.sin(a) * 19); }
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#1e1b4b'; ctx.beginPath(); ctx.arc(0, 0, 7, 0, TAU); ctx.fill(); break;
        case 'meteor':
          ctx.rotate(e.t * 0.8);
          ctx.beginPath(); for (k = 0; k < 7; k++) { a = k * TAU / 7; rr = 16 + (k % 2) * 4; if (k) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.beginPath(); ctx.arc(4, -3, 5, 0, TAU); ctx.fill(); break;
      }
      if (e.maxHp >= 3 && e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(-14, -e.r - 9, 28, 3);
        ctx.fillStyle = '#f87171'; ctx.fillRect(-14, -e.r - 9, 28 * clamp(e.hp / e.maxHp, 0, 1), 3);
      }
      ctx.restore();
    }
  }

  function drawBoss(b) {
    ctx.save(); ctx.translate(b.x, b.y);
    ctx.shadowColor = b.color; ctx.shadowBlur = 24;
    ctx.strokeStyle = b.color; ctx.globalAlpha = 0.5; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, b.r + 6, starT * 1.2, starT * 1.2 + Math.PI * 1.2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, b.r - 4, -starT * 1.4, -starT * 1.4 + Math.PI * 0.9); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = b.hit > 0 && b.dying <= 0 ? '#ffffff' : b.color;
    ctx.beginPath();
    for (var i = 0; i < 6; i++) { var a = i * TAU / 6 + Math.PI / 6; if (i) ctx.lineTo(Math.cos(a) * b.r, Math.sin(a) * b.r); else ctx.moveTo(Math.cos(a) * b.r, Math.sin(a) * b.r); }
    ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = b.phase === 2 ? '#fef2f2' : 'rgba(15,23,42,0.85)';
    ctx.beginPath(); ctx.arc(0, 0, b.r * 0.42, 0, TAU); ctx.fill();
    ctx.fillStyle = b.phase === 2 ? '#ef4444' : b.color;
    ctx.beginPath(); ctx.arc(0, 0, b.r * 0.22 + Math.sin(starT * 8) * 2, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function drawBossBar(b) {
    var w = 300, x = (W - w) / 2, y = 30;
    ctx.fillStyle = 'rgba(2,6,18,0.65)'; ctx.fillRect(x - 2, y - 2, w + 4, 12);
    ctx.fillStyle = '#1e293b'; ctx.fillRect(x, y, w, 8);
    var g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, b.color); g.addColorStop(1, '#f8fafc');
    ctx.fillStyle = g; ctx.fillRect(x, y, w * clamp(b.hp / b.maxHp, 0, 1), 8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + w * 0.5, y - 1); ctx.lineTo(x + w * 0.5, y + 9); ctx.stroke();
  }

  function drawBullets(run) {
    var i, b;
    for (i = 0; i < run.bullets.length; i++) {
      b = run.bullets[i];
      ctx.save();
      if (b.kind === 'missile') {
        ctx.translate(b.x, b.y); ctx.rotate(Math.atan2(b.vy, b.vx) + Math.PI / 2);
        ctx.fillStyle = b.color; ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(3.5, 5); ctx.lineTo(-3.5, 5); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(251,146,60,0.85)'; ctx.beginPath(); ctx.moveTo(-1.5, 5); ctx.lineTo(0, 11); ctx.lineTo(1.5, 5); ctx.closePath(); ctx.fill();
      } else {
        ctx.shadowColor = b.color; ctx.shadowBlur = 8;
        ctx.fillStyle = b.color;
        if (b.kind === 'pulse') ctx.fillRect(b.x - 2, b.y - 8, 4, 16);
        else { ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill(); }
      }
      ctx.restore();
    }
    for (i = 0; i < run.ebullets.length; i++) {
      b = run.ebullets[i];
      ctx.save(); ctx.shadowColor = b.color; ctx.shadowBlur = 8;
      ctx.fillStyle = b.color; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.arc(b.x - b.r * 0.2, b.y - b.r * 0.2, b.r * 0.4, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  function drawBeam(run) {
    var p = run.player, lv = run.weaponLv;
    var hw = 4 + lv * 1.6;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var g = ctx.createLinearGradient(p.x - hw * 2.2, 0, p.x + hw * 2.2, 0);
    g.addColorStop(0, 'rgba(248,113,113,0)'); g.addColorStop(0.5, 'rgba(248,113,113,0.55)'); g.addColorStop(1, 'rgba(248,113,113,0)');
    ctx.fillStyle = g; ctx.fillRect(p.x - hw * 2.2, 0, hw * 4.4, p.y - 12);
    ctx.fillStyle = 'rgba(254,226,226,' + (0.72 + Math.sin(starT * 50) * 0.2) + ')';
    ctx.fillRect(p.x - hw * 0.45, 0, hw * 0.9, p.y - 12);
    ctx.restore();
  }

  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawPowerups(run) {
    for (var i = 0; i < run.powerups.length; i++) {
      var u = run.powerups[i], st = PU_STYLE[u.type] || PU_STYLE.coin;
      ctx.save(); ctx.translate(u.x, u.y);
      var pulse = 1 + Math.sin(u.t * 5) * 0.08;
      ctx.scale(pulse, pulse);
      ctx.shadowColor = st.color; ctx.shadowBlur = 12;
      ctx.fillStyle = 'rgba(8,15,30,0.9)'; ctx.strokeStyle = st.color; ctx.lineWidth = 2;
      roundRectPath(-10, -10, 20, 20, 5); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = st.color; ctx.font = 'bold 12px system-ui, -apple-system, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(st.glyph, 0, 1);
      ctx.restore();
    }
  }

  function drawFx(run) {
    var i, q, a;
    for (i = 0; i < run.rings.length; i++) {
      q = run.rings[i]; a = clamp(q.life / q.max, 0, 1);
      ctx.save(); ctx.globalAlpha = a * 0.7; ctx.strokeStyle = q.color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, TAU); ctx.stroke(); ctx.restore();
    }
    for (i = 0; i < run.particles.length; i++) {
      q = run.particles[i]; a = clamp(q.life / q.max, 0, 1);
      ctx.globalAlpha = a; ctx.fillStyle = q.color;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.size * (0.5 + a * 0.6), 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
    for (i = 0; i < run.texts.length; i++) {
      q = run.texts[i]; a = clamp(q.life / 0.9, 0, 1);
      ctx.globalAlpha = a; ctx.fillStyle = q.color;
      ctx.fillText(q.text, q.x, q.y);
    }
    ctx.globalAlpha = 1;
  }

  /* ============================================================
   * HUD / 屏幕
   * ============================================================ */
  function updateHud(run, force) {
    if (!ui.hud || !run) return;
    function set(el, v) { if (el && (force || el._v !== v)) { el._v = v; el.textContent = v; } }
    set(ui.score, String(run.score));
    set(ui.sector, t('sector') + ' ' + (run.sector + 1) + ' / ' + STAGES.length);
    set(ui.combo, '× ' + Math.max(1, run.combo));
    if (ui.combo && ui.combo.classList) ui.combo.classList.toggle('is-hot', run.combo >= 2);
    set(ui.lives, '❤ ' + run.lives);
    set(ui.bombs, '◆ ' + run.bombs);
    set(ui.weapon, weaponLabel(run.weapon) + ' Lv.' + run.weaponLv + ' · ' + shipLabel(run.ship));
  }

  function showScreen(id) {
    for (var i = 0; i < SCREENS.length; i++) {
      var el = document.getElementById(SCREENS[i]);
      if (el) el.hidden = SCREENS[i] !== id;
    }
  }

  var bannerTimer = null;
  function showBanner(title, sub, dur) {
    if (!ui.banner) return;
    ui.banner.innerHTML = '<b>' + esc(title) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '');
    ui.banner.classList.add('is-show');
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { if (ui.banner) ui.banner.classList.remove('is-show'); }, (dur || 2) * 1000);
  }
  function showToast(text) {
    if (!ui.toasts) return;
    var d = document.createElement('div');
    d.className = 'sf-toast'; d.textContent = text;
    ui.toasts.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 2800);
  }

  /* ============================================================
   * 菜单 / 面板
   * ============================================================ */
  function renderDiffChips() {
    if (!ui.diffChips) return;
    ui.diffChips.innerHTML = DIFFS.map(function (d, i) {
      return '<button type="button" class="sf-chip' + (i === selectedDiff ? ' is-on' : '') + '" data-diff="' + i + '">' + esc(t('diff_' + d.id)) + '</button>';
    }).join('');
  }
  function renderMenuShip() {
    if (!ui.menuShip) return;
    var s = SHIPS[selectedShip];
    ui.menuShip.innerHTML = '<span class="sf-menu-ship__dot" style="background:' + s.color + '"></span><b>' + esc(shipLabel(s)) + '</b><span>' + esc(shipDesc(s)) + '</span>';
  }
  function updateMenuUi() { renderDiffChips(); renderMenuShip(); }

  function renderShips() {
    if (!ui.shipList) return;
    ui.shipList.innerHTML = SHIPS.map(function (s, i) {
      return '<button type="button" class="sf-ship' + (i === selectedShip ? ' is-on' : '') + '" data-ship="' + i + '">' +
        '<span class="sf-ship__dot" style="background:' + s.color + '"></span>' +
        '<span class="sf-ship__body"><b>' + esc(shipLabel(s)) + ' <em>' + esc(s.en) + '</em></b>' +
        '<small>' + esc(shipDesc(s)) + '</small>' +
        '<span class="sf-ship__stats"><span>❤ ' + s.hp + '</span><span>⚡ ' + Math.round(s.speed) + '</span><span>🔫 ' + esc(weaponLabel(s.weapon)) + '</span><span>⏱ ' + s.fireRate.toFixed(2) + 's</span></span></span>' +
        '</button>';
    }).join('');
  }

  function renderBoard() {
    if (!ui.boardList) return;
    var list = store.leaderboard;
    if (!list.length) { ui.boardList.innerHTML = '<div class="sf-empty">' + esc(t('empty')) + '</div>'; return; }
    ui.boardList.innerHTML = list.map(function (x, i) {
      var d = null;
      for (var k = 0; k < DIFFS.length; k++) if (DIFFS[k].id === x.diff) d = DIFFS[k];
      return '<div class="sf-board-row"><span class="sf-board-rank">#' + (i + 1) + '</span><b>' + esc(x.name) + '</b>' +
        '<span class="sf-board-score">' + Number(x.score).toLocaleString() + '</span>' +
        '<small>' + esc(t('sector')) + ' ' + (x.sector || 1) + ' · ' + esc(d ? t('diff_' + d.id) : (x.diff || '')) + ' · ' + esc(x.ship || '') + '</small></div>';
    }).join('');
  }

  function renderAch() {
    if (!ui.achList) return;
    var got = 0;
    ui.achList.innerHTML = ACHS.map(function (a) {
      var on = !!store.achievements[a.id]; if (on) got++;
      return '<div class="sf-ach' + (on ? ' is-on' : '') + '"><span class="sf-ach__icon">' + (on ? '🏆' : '🔒') + '</span><b>' + esc(a.name) + '</b><small>' + esc(a.desc) + '</small></div>';
    }).join('');
    if (ui.achCount) ui.achCount.textContent = got + ' / ' + ACHS.length;
  }

  function applySettings() {
    if (ui.setMusic) { ui.setMusic.textContent = store.settings.music ? t('on') : t('off'); ui.setMusic.classList.toggle('is-on', store.settings.music); }
    if (ui.setSfx) { ui.setSfx.textContent = store.settings.sfx ? t('on') : t('off'); ui.setSfx.classList.toggle('is-on', store.settings.sfx); }
    if (ui.setShake) { ui.setShake.textContent = store.settings.shake ? t('on') : t('off'); ui.setShake.classList.toggle('is-on', store.settings.shake); }
    if (ui.setLang) { ui.setLang.textContent = store.settings.lang === 'zh' ? '中文' : 'English'; ui.setLang.classList.toggle('is-on', store.settings.lang === 'zh'); }
  }

  function applyI18n() {
    var els = document.querySelectorAll('[data-sf]');
    for (var i = 0; i < els.length; i++) els[i].textContent = t(els[i].getAttribute('data-sf'));
    updateMenuUi(); applySettings();
    if (state.screen === 'hangar') renderShips();
    if (state.screen === 'board') renderBoard();
    if (state.screen === 'ach') renderAch();
    if (state.screen === 'paused' && G.run) fillPauseStats();
  }

  function fillPauseStats() {
    var run = G.run; if (!run || !ui.pauseStats) return;
    ui.pauseStats.innerHTML = '<span>' + esc(t('score')) + ' <b>' + run.score + '</b></span><span>' + esc(t('sector')) + ' <b>' + (run.sector + 1) + '/' + STAGES.length + '</b></span><span>' + esc(t('maxCombo')) + ' <b>×' + Math.max(1, run.maxCombo) + '</b></span>';
  }

  /* ============================================================
   * 流程控制
   * ============================================================ */
  function startGame() {
    initAudio();
    G.run = newRun(); G.picks = null;
    store.stats.games++;
    saveStore();
    state.screen = 'playing';
    showScreen('');
    if (ui.hud) ui.hud.hidden = false;
    if (ui.touchUI) ui.touchUI.hidden = !IS_TOUCH;
    updateHud(G.run, true);
    showBanner(STAGES[0].name, STAGES[0].code, 1.8);
    if (store.stats.games >= 10) unlock('veteran_pilot');
    if (store.settings.music) startMusic();
  }

  function pauseGame() {
    if (state.screen !== 'playing' || !G.run) return;
    state.screen = 'paused';
    fillPauseStats();
    showScreen('sfPause');
    stopMusic();
  }
  function resumeGame() {
    if (state.screen !== 'paused') return;
    state.screen = 'playing';
    showScreen('');
    if (ui.hud) ui.hud.hidden = false;
    if (ui.touchUI) ui.touchUI.hidden = !IS_TOUCH;
    if (store.settings.music) startMusic();
    sfx('ui');
  }
  function quitToMenu() {
    stopMusic();
    G.run = null; G.picks = null;
    state.screen = 'menu';
    if (ui.hud) ui.hud.hidden = true;
    if (ui.touchUI) ui.touchUI.hidden = true;
    updateMenuUi();
    showScreen('sfMenu');
    sfx('ui');
  }
  function openSub(name, screenId) {
    state.screen = name;
    showScreen(screenId);
    sfx('ui');
  }

  /* ============================================================
   * 输入
   * ============================================================ */
  function setKey(k, down) {
    var key = k.toLowerCase();
    if (key === 'arrowleft' || key === 'a') keys.left = down;
    else if (key === 'arrowright' || key === 'd') keys.right = down;
    else if (key === 'arrowup' || key === 'w') keys.up = down;
    else if (key === 'arrowdown' || key === 's') keys.down = down;
  }

  function onKeyDown(ev) {
    var tag = (ev.target && ev.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    var k = ev.key;
    if (state.screen === 'playing') {
      if (k === ' ' || k === 'Spacebar' || k === 'Space') { ev.preventDefault(); useBomb(G.run); return; }
      if (k === 'Escape' || k === 'p' || k === 'P') { ev.preventDefault(); pauseGame(); return; }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(k) >= 0) ev.preventDefault();
      setKey(k, true);
      return;
    }
    if (state.screen === 'paused') {
      if (k === 'Escape' || k === 'p' || k === 'P') { resumeGame(); }
      return;
    }
    if (state.screen === 'upgrade') {
      if (k === '1' || k === '2' || k === '3') {
        var idx = parseInt(k, 10) - 1;
        if (G.picks && G.picks[idx]) chooseUpgrade(G.picks[idx]);
      }
      return;
    }
    if (state.screen === 'menu') {
      if (k === 'Enter') { ev.preventDefault(); startGame(); }
      return;
    }
    if (state.screen === 'hangar' || state.screen === 'board' || state.screen === 'ach' || state.screen === 'settings') {
      if (k === 'Escape') { quitToMenu(); }
    }
  }
  function onKeyUp(ev) {
    setKey(ev.key, false);
  }

  function toLogical(ev) {
    var rect = canvas.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) / rect.width * W, y: (ev.clientY - rect.top) / rect.height * H };
  }

  /* ============================================================
   * 初始化
   * ============================================================ */
  function cacheUi() {
    var ids = ['sfStage', 'sfCanvas', 'sfHud', 'sfScore', 'sfSector', 'sfCombo', 'sfLives', 'sfBombs', 'sfWeapon', 'sfBanner', 'sfToasts', 'sfTouchUI', 'sfBtnPause', 'sfBtnBomb',
      'sfDiffChips', 'sfMenuShip', 'sfPlayBtn', 'sfHangarBtn', 'sfBoardBtn', 'sfAchBtn', 'sfSettingsBtn', 'sfShipList', 'sfHangarBack',
      'sfPauseStats', 'sfResumeBtn', 'sfRestartBtn', 'sfQuitBtn', 'sfUpgradeCards', 'sfBoardList', 'sfBoardBack', 'sfBoardClear',
      'sfAchList', 'sfAchCount', 'sfAchBack', 'sfSetMusic', 'sfSetSfx', 'sfSetShake', 'sfSetLang', 'sfSettingsBack',
      'sfOverTitle', 'sfOverScore', 'sfOverStats', 'sfNameInput', 'sfSaveBtn', 'sfAgainBtn', 'sfMenuBtn'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      var key = ids[i].replace(/^sf/, '');
      ui[key.charAt(0).toLowerCase() + key.slice(1)] = el;
    }
    // 统一小写 key 访问（score、sector、combo…）
    ui.score = document.getElementById('sfScore'); ui.sector = document.getElementById('sfSector'); ui.combo = document.getElementById('sfCombo');
    ui.lives = document.getElementById('sfLives'); ui.bombs = document.getElementById('sfBombs'); ui.weapon = document.getElementById('sfWeapon');
    ui.banner = document.getElementById('sfBanner'); ui.toasts = document.getElementById('sfToasts'); ui.hud = document.getElementById('sfHud');
    ui.touchUI = document.getElementById('sfTouchUI'); ui.btnPause = document.getElementById('sfBtnPause'); ui.btnBomb = document.getElementById('sfBtnBomb');
    ui.diffChips = document.getElementById('sfDiffChips'); ui.menuShip = document.getElementById('sfMenuShip');
    ui.playBtn = document.getElementById('sfPlayBtn'); ui.hangarBtn = document.getElementById('sfHangarBtn'); ui.boardBtn = document.getElementById('sfBoardBtn');
    ui.achBtn = document.getElementById('sfAchBtn'); ui.settingsBtn = document.getElementById('sfSettingsBtn');
    ui.shipList = document.getElementById('sfShipList'); ui.hangarBack = document.getElementById('sfHangarBack');
    ui.pauseStats = document.getElementById('sfPauseStats'); ui.resumeBtn = document.getElementById('sfResumeBtn'); ui.restartBtn = document.getElementById('sfRestartBtn'); ui.quitBtn = document.getElementById('sfQuitBtn');
    ui.upgradeCards = document.getElementById('sfUpgradeCards');
    ui.boardList = document.getElementById('sfBoardList'); ui.boardBack = document.getElementById('sfBoardBack'); ui.boardClear = document.getElementById('sfBoardClear');
    ui.achList = document.getElementById('sfAchList'); ui.achCount = document.getElementById('sfAchCount'); ui.achBack = document.getElementById('sfAchBack');
    ui.setMusic = document.getElementById('sfSetMusic'); ui.setSfx = document.getElementById('sfSetSfx'); ui.setShake = document.getElementById('sfSetShake'); ui.setLang = document.getElementById('sfSetLang'); ui.settingsBack = document.getElementById('sfSettingsBack');
    ui.overTitle = document.getElementById('sfOverTitle'); ui.overScore = document.getElementById('sfOverScore'); ui.overStats = document.getElementById('sfOverStats');
    ui.nameInput = document.getElementById('sfNameInput'); ui.saveBtn = document.getElementById('sfSaveBtn'); ui.againBtn = document.getElementById('sfAgainBtn'); ui.menuBtn = document.getElementById('sfMenuBtn');
  }

  function bindUi() {
    // 菜单
    ui.playBtn.addEventListener('click', function () { sfx('ui'); startGame(); });
    ui.hangarBtn.addEventListener('click', function () { renderShips(); openSub('hangar', 'sfHangar'); });
    ui.boardBtn.addEventListener('click', function () { renderBoard(); openSub('board', 'sfBoard'); });
    ui.achBtn.addEventListener('click', function () { renderAch(); openSub('ach', 'sfAch'); });
    ui.settingsBtn.addEventListener('click', function () { applySettings(); openSub('settings', 'sfSettings'); });
    ui.diffChips.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-diff]') : null;
      if (!b) return;
      selectedDiff = parseInt(b.getAttribute('data-diff'), 10) || 0;
      sfx('ui'); renderDiffChips();
    });
    ui.hangarBack.addEventListener('click', function () { quitToMenu(); });
    ui.shipList.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-ship]') : null;
      if (!b) return;
      selectedShip = parseInt(b.getAttribute('data-ship'), 10) || 0;
      sfx('ui'); renderShips(); renderMenuShip();
    });
    // 暂停
    ui.resumeBtn.addEventListener('click', resumeGame);
    ui.restartBtn.addEventListener('click', function () { startGame(); });
    ui.quitBtn.addEventListener('click', quitToMenu);
    // 强化
    ui.upgradeCards.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-idx]') : null;
      if (!b) return;
      var idx = parseInt(b.getAttribute('data-idx'), 10);
      if (G.picks && G.picks[idx]) chooseUpgrade(G.picks[idx]);
    });
    // 排行榜
    ui.boardBack.addEventListener('click', quitToMenu);
    ui.boardClear.addEventListener('click', function () {
      store.leaderboard = []; saveStore(); renderBoard(); showToast(t('empty'));
    });
    // 成就
    ui.achBack.addEventListener('click', quitToMenu);
    // 设置
    ui.settingsBack.addEventListener('click', quitToMenu);
    ui.setMusic.addEventListener('click', function () { store.settings.music = !store.settings.music; saveStore(); applySettings(); if (store.settings.music && state.screen === 'playing') startMusic(); });
    ui.setSfx.addEventListener('click', function () { store.settings.sfx = !store.settings.sfx; saveStore(); applySettings(); });
    ui.setShake.addEventListener('click', function () { store.settings.shake = !store.settings.shake; saveStore(); applySettings(); });
    ui.setLang.addEventListener('click', function () { store.settings.lang = store.settings.lang === 'zh' ? 'en' : 'zh'; saveStore(); applyI18n(); sfx('ui'); });
    // 结算
    ui.saveBtn.addEventListener('click', saveRunScore);
    ui.againBtn.addEventListener('click', function () { startGame(); });
    ui.menuBtn.addEventListener('click', quitToMenu);
    // 触屏按钮
    ui.btnPause.addEventListener('click', function (ev) { ev.stopPropagation(); pauseGame(); });
    ui.btnBomb.addEventListener('click', function (ev) { ev.stopPropagation(); useBomb(G.run); });
    // 指针拖动
    stageEl.addEventListener('pointerdown', function (ev) {
      if (state.screen !== 'playing' || !G.run) return;
      if (ev.target && ev.target.closest && ev.target.closest('button')) return;
      ev.preventDefault();
      var pt = toLogical(ev);
      pointer.active = true; pointer.id = ev.pointerId; pointer.x = pt.x; pointer.y = pt.y;
      var p = G.run.player;
      pointer.ox = clamp(p.x - pt.x, -70, 70);
      pointer.oy = ev.pointerType === 'touch' ? -46 : clamp(p.y - pt.y, -46, 46);
      try { stageEl.setPointerCapture(ev.pointerId); } catch (e) {}
      initAudio();
    });
    stageEl.addEventListener('pointermove', function (ev) {
      if (!pointer.active || ev.pointerId !== pointer.id) return;
      var pt = toLogical(ev);
      pointer.x = pt.x; pointer.y = pt.y;
    });
    function endPointer(ev) { if (ev.pointerId === pointer.id) { pointer.active = false; pointer.id = null; } }
    stageEl.addEventListener('pointerup', endPointer);
    stageEl.addEventListener('pointercancel', endPointer);
    // 键盘
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    // 页面切走自动暂停
    document.addEventListener('visibilitychange', function () { if (document.hidden && state.screen === 'playing') pauseGame(); });
    window.addEventListener('blur', function () { if (state.screen === 'playing') pauseGame(); });
    window.addEventListener('resize', resizeCanvas);
    document.addEventListener('apexon:langchange', function (ev) {
      var l = String((ev && ev.detail && ev.detail.lang) || '').toLowerCase();
      var want = l.indexOf('zh') === 0 ? 'zh' : 'en';
      if (store.settings.lang !== want) { store.settings.lang = want; saveStore(); applyI18n(); }
    });
  }

  /* ============================================================
   * 主循环
   * ============================================================ */
  function frame(now) {
    var dt = (now - lastTime) / 1000;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.05) dt = 0.05;
    lastTime = now;
    updateStars(dt);
    if (state.screen === 'playing') {
      update(dt);
    } else if (G.run) {
      updateFx(G.run, dt * 0.5);
      if (G.run.shake > 0) G.run.shake = Math.max(0, G.run.shake - dt * 34);
      if (G.run.flash > 0) G.run.flash = Math.max(0, G.run.flash - dt * 1.7);
    }
    render();
    requestAnimationFrame(frame);
  }

  function init() {
    canvas = document.getElementById('sfCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    stageEl = document.getElementById('sfStage');
    if (stageEl) stageEl.classList.toggle('is-touch', IS_TOUCH);
    var hadLang = false;
    try { var rawStore = localStorage.getItem(STORAGE_KEY); if (rawStore) { var parsed = JSON.parse(rawStore); hadLang = !!(parsed && parsed.settings && (parsed.settings.lang === 'en' || parsed.settings.lang === 'zh')); } } catch (e) {}
    loadStore();
    if (!hadLang) { var dl = String(document.documentElement.lang || 'zh').toLowerCase(); store.settings.lang = dl.indexOf('zh') === 0 ? 'zh' : 'en'; }
    initStars();
    cacheUi();
    resizeCanvas();
    bindUi();
    applyI18n();
    renderMenuShip();
    renderDiffChips();
    showScreen('sfMenu');
    if (ui.hud) ui.hud.hidden = true;
    if (ui.touchUI) ui.touchUI.hidden = true;
    if (window.APEXON && APEXON.Particles) { try { APEXON.Particles.init(); } catch (e) {} }
    lastTime = performance.now();
    requestAnimationFrame(frame);
    document.body.classList.add('loaded');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // 暴露给调试/测试
  window.__STARFALL__ = { state: state, G: G, store: store, startGame: startGame, pauseGame: pauseGame, resumeGame: resumeGame, useBomb: useBomb };
})();