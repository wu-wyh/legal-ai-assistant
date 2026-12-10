'use strict';
/* ═══════════ 法律AI智能解读助手 · 前端逻辑 ═══════════ */

const $ = (id) => document.getElementById(id);
const state = {
  config: null,
  scenario: 'general',
  mode: 'qa',
  busy: false,
  lastRequest: null,
  lastResponse: null,
  loadingTimer: null,
  historyEnabled: false,
  docFileName: ''
};
const HISTORY_KEY = 'legal_ai_history_v1';
const HISTORY_ENABLED_KEY = 'legal_ai_history_enabled_v1';
const HISTORY_MAX = 50;

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2200);
}
function fmtTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const ICONS = {
  briefcase: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5M5 9.5V21h14V9.5M9 21v-6h6v6"/></svg>',
  cart: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/><path d="M3 4h2l2.4 12h10.2L20 8H6"/></svg>',
  cap: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 9l10-5 10 5-10 5L2 9z"/><path d="M6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5M22 9v5"/></svg>',
  coins: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="6"/><path d="M14.5 5.3A6 6 0 1 1 5.3 14.5M9 6.5v5M7 8h4"/></svg>',
  book: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/></svg>'
};

/* ---------- 初始化 ---------- */
async function loadConfig() {
  const resp = await fetch('/api/config', { cache: 'no-store' });
  const data = await resp.json();
  if (!data.ok) throw new Error(data.error || '配置加载失败');
  state.config = data;
  renderScenes();
  renderHotQuestions();
  updateBadge();
  $('qaInput').maxLength = data.limits.question;
  $('docInput').maxLength = data.limits.document;
}

/* 配置未就绪时的兜底：提示稍候并后台自动重试，恢复后无需刷新页面 */
function ensureConfig() {
  if (state.config) return true;
  toast('服务连接中，正在自动重试…');
  if (!state.configRetrying) {
    state.configRetrying = true;
    const retry = async () => {
      try {
        await loadConfig();
        state.configRetrying = false;
        toast('已恢复连接，请继续操作');
      } catch (_) {
        state.configTimer = setTimeout(retry, 4000);
      }
    };
    state.configTimer = setTimeout(retry, 1500);
  }
  return false;
}

async function init() {
  bindNav();
  bindWorkspace();
  bindHistory();
  bindAbout();
  try {
    await loadConfig();
    const initialPage = window.location.hash.slice(1);
    if (['home', 'qa', 'doc', 'guide'].includes(initialPage)) {
      navigate(initialPage, false);
    }
  } catch (_) {
    toast('服务暂时无法连接，将自动重试');
    $('modeBadge').textContent = '连接中…';
    $('modeBadge').classList.add('demo');
    ensureConfig();
  }
}

function updateBadge() {
  const b = $('modeBadge');
  if (!state.config.aiConfigured && !state.config.demoMode) {
    b.textContent = '待配置密钥';
    b.classList.add('demo');
    b.title = '请双击“配置模型密钥.cmd”完成设置';
  } else if (state.config.demoMode) {
    b.textContent = '演示模式';
    b.classList.add('demo');
    b.title = '当前展示示例数据';
  } else {
    b.textContent = 'AI + 规则';
    b.classList.remove('demo');
    b.title = 'AI 负责事实、风险与法条候选；规则引擎负责请求权和救济渠道';
  }
}

/* ---------- 导航 ---------- */
function bindNav() {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.nav));
    if (el.getAttribute('role') === 'button') {
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') navigate(el.dataset.nav); });
    }
  });
}
function navigate(target, updateHash = true) {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.navbtn').forEach((b) => b.classList.toggle('active', b.dataset.nav === target));
  if (target === 'home') $('page-home').classList.add('active');
  else if (target === 'guide') $('page-guide').classList.add('active');
  else {
    $('page-work').classList.add('active');
    setMode(target === 'doc' ? 'document' : 'qa');
  }
  if (updateHash) history.replaceState(null, '', '#' + target);
  window.scrollTo({ top: 0 });
}

/* ---------- 场景 ---------- */
function renderScenes() {
  const menu = $('sceneMenu');
  const grid = $('homeSceneGrid');
  menu.innerHTML = '';
  grid.innerHTML = '';
  state.config.scenarios.forEach((sc) => {
    const btn = document.createElement('button');
    btn.className = 'scene-item' + (sc.id === state.scenario ? ' active' : '');
    btn.dataset.scenario = sc.id;
    btn.innerHTML = `<span class="si-icon">${ICONS[sc.icon] || ICONS.book}</span><span><b>${esc(sc.name)}</b><span>${esc(sc.desc)}</span></span>`;
    btn.addEventListener('click', () => selectScenario(sc.id));
    menu.appendChild(btn);

    const card = document.createElement('div');
    card.className = 'scene-card';
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.innerHTML = `<div class="sc-icon">${ICONS[sc.icon] || ICONS.book}</div><h3>${esc(sc.name)}</h3><p>${esc(sc.desc)}</p><div class="sc-go">进入场景问答 →</div>`;
    const go = () => { selectScenario(sc.id); navigate('qa'); };
    card.addEventListener('click', go);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    grid.appendChild(card);
  });
}
function selectScenario(id) {
  state.scenario = id;
  document.querySelectorAll('.scene-item').forEach((b) => b.classList.toggle('active', b.dataset.scenario === id));
  if (!state.config) return; /* 配置未就绪时静默跳过，恢复后由重试流程重建 */
  const sc = state.config.scenarios.find((s) => s.id === id);
  if (!sc) return;
  $('qaScenarioChip').textContent = sc.name;
  $('sceneFocusTip').textContent = `已切换至「${sc.name}」场景，AI 将侧重该领域法规进行解析。热门提问已同步更新。`;
  renderHotQuestions();
}
function renderHotQuestions() {
  const box = $('hotQuestions');
  box.innerHTML = '';
  if (!state.config) return;
  const sc = state.config.scenarios.find((s) => s.id === state.scenario);
  (sc ? sc.questions : []).forEach((q) => {
    const b = document.createElement('button');
    b.className = 'hot-card';
    b.textContent = q;
    b.addEventListener('click', () => {
      $('qaInput').value = q;
      updateCount('qa');
      $('qaInput').focus();
      toast('已填充热门提问，可直接提交分析');
    });
    box.appendChild(b);
  });
}

/* ---------- 模式与输入 ---------- */
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.modebtn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $('pane-qa').classList.toggle('active', mode === 'qa');
  $('pane-document').classList.toggle('active', mode === 'document');
  /* 同步顶部导航高亮：问答模式→「法律AI问答」，文件模式→「合同文本解读」 */
  const navTarget = mode === 'document' ? 'doc' : 'qa';
  document.querySelectorAll('.navbtn').forEach((b) => b.classList.toggle('active', b.dataset.nav === navTarget));
}
function updateCount(which) {
  const input = $(which === 'qa' ? 'qaInput' : 'docInput');
  const count = $(which === 'qa' ? 'qaCount' : 'docCount');
  count.textContent = input.value.length;
  count.parentElement.classList.toggle('over', input.value.length >= input.maxLength);
  if (which === 'doc') {
    const lines = input.value.split(/\n/).filter((l) => /第[一二三四五六七八九十百\d]+条/.test(l)).length;
    const parts = [];
    if (state.docFileName) parts.push('已读取：' + state.docFileName);
    if (lines) parts.push(`约 ${lines} 个条款标记`);
    $('docClauseHint').textContent = parts.join(' · ');
  }
}

function bindWorkspace() {
  document.querySelectorAll('.modebtn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('qaInput').addEventListener('input', () => updateCount('qa'));
  $('docInput').addEventListener('input', () => updateCount('doc'));
  $('qaClear').addEventListener('click', () => { $('qaInput').value = ''; updateCount('qa'); });
  $('qaReset').addEventListener('click', () => {
    $('qaInput').value = ''; updateCount('qa');
    showEmpty(); toast('已重置输入与结果面板');
  });
  $('docClear').addEventListener('click', () => {
    $('docInput').value = '';
    $('docFile').value = '';
    state.docFileName = '';
    updateCount('doc');
  });
  $('docUpload').addEventListener('click', () => {
    if (state.busy) { toast('AI 正在分析中，请稍候'); return; }
    $('docFile').click();
  });
  $('docFile').addEventListener('change', () => handleDocFile($('docFile').files[0]));
  $('docSample').addEventListener('click', () => {
    if (!ensureConfig()) return; /* 配置未就绪：提示并自动重试，不抛错 */
    $('docInput').value = state.config.sampleContract;
    $('docFile').value = '';
    state.docFileName = '';
    updateCount('doc');
    selectScenario('housing');
    toast('已载入示例租房合同（含典型霸王条款）');
  });
  $('qaSubmit').addEventListener('click', () => submit('qa'));
  $('docSubmit').addEventListener('click', () => submit('document'));
  $('btnRetry').addEventListener('click', () => { if (state.lastRequest) doAnalyze(state.lastRequest); });
  $('btnCopyReport').addEventListener('click', copyReport);
  /* Ctrl+Enter 快捷提交 */
  $('qaInput').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit('qa'); });
  $('docInput').addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit('document'); });
}

/* ---------- 文件读取 ---------- */
const TEXT_FILE_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.log', '.text']);
async function handleDocFile(file) {
  if (!file) return;
  const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')).toLowerCase() : '';
  const isWord = ext === '.doc' || ext === '.docx';
  if (!isWord && !TEXT_FILE_EXTENSIONS.has(ext)) {
    toast('暂不支持该格式，请上传 TXT、MD、DOC 或 DOCX 文件');
    $('docFile').value = '';
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    toast('文件超过 8MB 上限，请拆分或压缩后上传');
    $('docFile').value = '';
    return;
  }

  toast('正在读取文件…');
  try {
    let text;
    if (isWord) {
      const resp = await fetch('/api/extract', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name)
        },
        body: file
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Word 文件解析失败');
      text = data.text;
    } else {
      text = await file.text();
    }

    text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('未能读取到文字，请确认文件不是空白或扫描件');
    const max = state.config && state.config.limits ? state.config.limits.document : 20000;
    if (text.length > max) throw new Error(`文件正文共 ${text.length} 字，超过 ${max} 字上限`);

    state.docFileName = file.name;
    $('docInput').value = text;
    updateCount('doc');
    toast(`已读取文件：${file.name}`);
  } catch (e) {
    toast(e.message || '文件读取失败，请重试');
  } finally {
    $('docFile').value = '';
  }
}

/* ---------- 提交与分析 ---------- */
function submit(mode) {
  if (state.busy) { toast('AI 正在分析中，请稍候'); return; }
  if (!ensureConfig()) return;
  const content = (mode === 'qa' ? $('qaInput').value : $('docInput').value).trim();
  if (!content) { toast(mode === 'qa' ? '请先输入您的法律问题' : '请先粘贴需要解读的文本'); return; }
  if (content.length < 5) { toast('内容太短，请补充更具体的描述'); return; }
  const req = {
    mode,
    scenario: state.scenario,
    content,
    options: {
      highlight: $('optHighlight').checked,
      unfair: $('optUnfair').checked,
      explain: $('optExplain').checked,
      consequence: $('optConsequence').checked
    }
  };
  doAnalyze(req);
}

const LOADING_STEPS = [
  '正在提取结构化事实与文书角色',
  '正在解析条款、风险和法条候选',
  '正在核验法条并检查主体冲突',
  '正在运行请求权要件与救济渠道规则'
];
function showLoading() {
  $('emptyState').classList.add('hidden');
  $('errorState').classList.add('hidden');
  $('reportBox').classList.add('hidden');
  $('btnCopyReport').classList.add('hidden');
  state.lastResponse = null; /* 新分析开始即作废旧报告，防止复制到旧结论 */
  $('loadingBox').classList.remove('hidden');
  let i = 0;
  $('loadingStep').textContent = LOADING_STEPS[0];
  clearInterval(state.loadingTimer);
  state.loadingTimer = setInterval(() => {
    i = (i + 1) % LOADING_STEPS.length;
    $('loadingStep').textContent = LOADING_STEPS[i];
  }, 1600);
}
function hideLoading() {
  clearInterval(state.loadingTimer);
  $('loadingBox').classList.add('hidden');
}
function showEmpty() {
  hideLoading();
  $('errorState').classList.add('hidden');
  $('reportBox').classList.add('hidden');
  $('emptyState').classList.remove('hidden');
  $('btnCopyReport').classList.add('hidden');
}
function showError(msg) {
  stopStreamView();
  hideLoading();
  $('emptyState').classList.add('hidden');
  $('reportBox').classList.add('hidden');
  $('btnCopyReport').classList.add('hidden');
  state.lastResponse = null; /* 失败后不允许复制旧报告 */
  $('errorText').textContent = msg;
  $('errorState').classList.remove('hidden');
}

async function doAnalyze(req) {
  state.busy = true;
  state.lastRequest = req;
  const seq = (state.analyzeSeq = (state.analyzeSeq || 0) + 1); /* 请求序号：过期事件一律丢弃 */
  $('qaSubmit').disabled = true;
  $('docSubmit').disabled = true;
  showLoading();
  try {
    const resp = await fetch('/api/analyze-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req)
    });
    const ctype = resp.headers.get('content-type') || '';
    if (!ctype.includes('ndjson')) {
      /* 校验失败等场景：后端返回普通 JSON 错误 */
      const data = await resp.json();
      throw new Error(data.error || '分析失败');
    }
    /* 流式读取：每行一个 JSON 事件，partial 渐进渲染，done 收尾 */
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let finalData = null;
    let firstChunk = true;
    const handleEvent = (evt) => {
      if (seq !== state.analyzeSeq) return; /* 已被新请求取代：丢弃过期事件 */
      if (evt.type === 'meta' && evt.scenario) {
        req.scenario = evt.scenario;
      } else if (evt.type === 'partial' && evt.result && Object.keys(evt.result).length) {
        if (firstChunk) {
          firstChunk = false;
          hideLoading();
          $('emptyState').classList.add('hidden');
          $('errorState').classList.add('hidden');
          $('reportBox').classList.remove('hidden');
          const sc = state.config.scenarios.find((s) => s.id === req.scenario);
          $('rpScenario').textContent = sc ? sc.name : req.scenario;
          $('rpMode').textContent = req.mode === 'document' ? '文件解读' : '智能问答';
          $('rpSource').textContent = 'AI 生成中…';
          $('rpTime').textContent = '';
          $('rpDisclaimer').textContent = '';
          $('rpHighlightBlock').classList.add('hidden');
          $('btnCopyReport').classList.add('hidden');
        }
        renderPartial(req, evt.result);
      } else if (evt.type === 'done') {
        if (evt.scenario) req.scenario = evt.scenario;
        finalData = evt;
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try { handleEvent(JSON.parse(line)); } catch (_) { /* 忽略半行 */ }
      }
    }
    if (buf.trim()) {
      try { handleEvent(JSON.parse(buf)); } catch (_) { /* 忽略 */ }
    }
    if (seq !== state.analyzeSeq) return; /* 过期请求：结果只存历史，不动当前界面 */
    if (!finalData) throw new Error('连接中断，未收到完整报告，请重试');
    if (!finalData.ok) throw new Error(finalData.error || '分析失败');
    state.lastResponse = { req, data: finalData, ts: Date.now() };
    renderReport(req, finalData);
    saveHistory(state.lastResponse); /* 内部自带 try/catch，失败不影响报告 */
    if (finalData.scenarioAutoDetected) {
      const detected = state.config.scenarios.find((s) => s.id === finalData.scenario);
      selectScenario(finalData.scenario);
      toast(`已自动识别为「${detected ? detected.name : finalData.scenario}」场景`);
    }
  } catch (e) {
    if (seq === state.analyzeSeq) showError(e.message || '网络异常，请稍后重试');
  } finally {
    if (seq === state.analyzeSeq) {
      state.busy = false;
      $('qaSubmit').disabled = false;
      $('docSubmit').disabled = false;
    }
  }
}

/* ═══════ 流式打字机渲染 ═══════
 * 事实解读逐字打出；风险/法条/规则建议逐条滑入；
 * 目标文本来自服务端 partial 推送，本地定时器平滑追赶。 */
const streamView = {
  active: false,
  plainTarget: '',
  plainShown: 0,
  timer: null,
  counts: { risks: 0, laws: 0, advice: 0 }
};

function startStreamView() {
  stopStreamView();
  streamView.active = true;
  streamView.plainTarget = '';
  streamView.plainShown = 0;
  streamView.counts = { risks: 0, laws: 0, advice: 0 };
  $('rpSummary').textContent = '事实与争点摘要：';
  $('rpPlain').textContent = '';
  $('rpRisks').innerHTML = '';
  $('rpLaws').innerHTML = '';
  $('rpAdvice').innerHTML = '<ol class="advice-list"></ol>';
  $('rpRiskCount').textContent = '';
  /* 每 24ms 追赶一次目标文本，速度随积压量自适应 */
  streamView.timer = setInterval(() => {
    const backlog = streamView.plainTarget.length - streamView.plainShown;
    if (backlog <= 0) return;
    const step = Math.max(1, Math.ceil(backlog / 14));
    streamView.plainShown = Math.min(streamView.plainTarget.length, streamView.plainShown + step);
    $('rpPlain').textContent = streamView.plainTarget.slice(0, streamView.plainShown);
    $('rpPlain').classList.add('typing');
  }, 24);
}

function stopStreamView() {
  clearInterval(streamView.timer);
  streamView.timer = null;
  streamView.active = false;
  $('rpPlain').classList.remove('typing');
}

function sourceMatchedRiskText(content, risk) {
  const text = String(content || '');
  for (const value of [risk && risk.excerpt, risk && risk.clause]) {
    const candidate = String(value || '').trim();
    if (candidate && text.includes(candidate)) return candidate;
  }
  return '';
}

function looksLikeClauseText(content) {
  const text = String(content || '').trim();
  if (!text) return false;
  if (/[？?]\s*$/.test(text) && !/(甲方|乙方|出租方|承租方|买方|卖方|用人单位|劳动者|第[一二三四五六七八九十百千万零〇\d]+\s*条)/.test(text)) {
    return false;
  }
  const hasClauseMarker = /(合同|协议|条款|约定)/.test(text) ||
    /(^|\n)\s*(?:第[一二三四五六七八九十百千万零〇\d]+\s*条|[（(]?[一二三四五六七八九十\d]+[）)、.])\s*/.test(text);
  const hasObligation = /(应当|必须|不得|不能|有权|保证|承诺|支付|交付|退还|赔偿|违约|解除|终止|管辖|保密|承担)/.test(text);
  const hasParty = /(甲方|乙方|出租方|承租方|买方|卖方|用人单位|劳动者|委托方|受托方|贷款人|借款人|当事人)/.test(text);
  return hasObligation && (hasClauseMarker || hasParty);
}

function riskSectionTitle(req, risks) {
  if (req.mode !== 'document') return '风险汇总';
  const source = String(req.content || '');
  const hasMatchedClause = Array.isArray(risks) && risks.some((risk) => sourceMatchedRiskText(source, risk));
  return looksLikeClauseText(source) || hasMatchedClause ? '风险条款汇总' : '风险汇总';
}

function riskDisplayText(req, risk) {
  return sourceMatchedRiskText(req.content, risk) || String(risk && (risk.clause || risk.reason) || '').trim();
}

function renderRiskTitle(req, risks) {
  $('rpRiskTitle').textContent = riskSectionTitle(req, risks);
}

/* 流式过程中的渐进渲染 */
function renderPartial(req, r) {
  if (!streamView.active) startStreamView();
  renderRiskTitle(req, r.risks);
  if (r.summary) $('rpSummary').textContent = '事实与争点摘要：' + r.summary;
  if (r.plain && r.plain.length > streamView.plainTarget.length) {
    streamView.plainTarget = r.plain;
  }
  /* 风险条款：只追加新完成的条目，带滑入动画 */
  if (Array.isArray(r.risks) && r.risks.length > streamView.counts.risks) {
    const box = $('rpRisks');
    for (let i = streamView.counts.risks; i < r.risks.length; i++) {
      const rk = r.risks[i];
      const div = document.createElement('div');
      div.className = 'risk-item stream-in lv-' + (['高', '中', '低'].includes(rk.level) ? rk.level : '中');
      div.innerHTML =
        `<div class="risk-top"><span class="risk-level">${esc(rk.level || '中')}风险</span><span class="risk-clause">${esc(riskDisplayText(req, rk))}</span></div>` +
        `<div class="risk-reason">${esc(rk.reason)}</div>`;
      box.appendChild(div);
    }
    streamView.counts.risks = r.risks.length;
    $('rpRiskCount').textContent = `（${r.risks.length} 项）`;
  }
  /* 法条：逐条追加 */
  if (Array.isArray(r.laws) && r.laws.length > streamView.counts.laws) {
    const box = $('rpLaws');
    for (let i = streamView.counts.laws; i < r.laws.length; i++) {
      const law = r.laws[i];
      const div = document.createElement('div');
      div.className = 'law-item stream-in';
      div.innerHTML =
        `<span class="law-badge">法</span><div><b>${esc(law.name)}<em>${esc(law.article)}</em></b><p>${esc(law.summary)}</p></div>`;
      box.appendChild(div);
    }
    streamView.counts.laws = r.laws.length;
  }
  /* 建议：逐条追加 */
  if (Array.isArray(r.advice) && r.advice.length > streamView.counts.advice) {
    let ol = $('rpAdvice').querySelector('ol');
    if (!ol) { ol = document.createElement('ol'); ol.className = 'advice-list'; $('rpAdvice').appendChild(ol); }
    for (let i = streamView.counts.advice; i < r.advice.length; i++) {
      const li = document.createElement('li');
      li.className = 'stream-in';
      li.textContent = r.advice[i];
      ol.appendChild(li);
    }
    streamView.counts.advice = r.advice.length;
  }
}

/* ---------- 报告渲染 ---------- */
function renderReport(req, data) {
  stopStreamView();
  hideLoading();
  $('emptyState').classList.add('hidden');
  $('errorState').classList.add('hidden');
  $('reportBox').classList.remove('hidden');
  $('btnCopyReport').classList.remove('hidden');

  const sc = state.config.scenarios.find((s) => s.id === req.scenario);
  $('rpScenario').textContent = sc ? sc.name : req.scenario;
  $('rpMode').textContent = req.mode === 'document' ? '文件解读' : '智能问答';
  const src = $('rpSource');
  src.textContent = data.source === 'demo' ? '演示数据' : 'AI 提取 + 规则校验';
  src.style.background = data.source === 'demo' ? 'var(--amber-bg)' : 'var(--green-bg)';
  src.style.color = data.source === 'demo' ? 'var(--amber)' : 'var(--green)';
  src.style.borderColor = data.source === 'demo' ? '#fde68a' : '#bbf7d0';
  $('rpTime').textContent = data.elapsedMs != null ? '耗时 ' + (data.elapsedMs / 1000).toFixed(1) + 's' : '';

  const r = data.result;
  renderRiskTitle(req, r.risks);
  $('rpSummary').textContent = '事实与争点摘要：' + r.summary;
  $('rpPlain').textContent = r.plain;

  /* 风险条款 */
  const risksBox = $('rpRisks');
  risksBox.innerHTML = '';
  $('rpRiskCount').textContent = r.risks.length ? `（${r.risks.length} 项）` : '';
  if (!r.risks.length) {
    risksBox.innerHTML = '<p class="muted">未识别到明显风险点。</p>';
  } else {
    r.risks.forEach((rk) => {
      const div = document.createElement('div');
      div.className = 'risk-item lv-' + (['高', '中', '低'].includes(rk.level) ? rk.level : '中');
      div.innerHTML =
        `<div class="risk-top"><span class="risk-level">${esc(rk.level)}风险</span><span class="risk-clause">${esc(riskDisplayText(req, rk))}</span></div>` +
        `<div class="risk-reason">${esc(rk.reason)}</div>`;
      risksBox.appendChild(div);
    });
  }

  /* 法律依据 */
  const lawsBox = $('rpLaws');
  lawsBox.innerHTML = '';
  if (r.citationNotice) {
    const notice = document.createElement('p');
    notice.className = 'muted';
    notice.textContent = r.citationNotice;
    lawsBox.appendChild(notice);
  }
  if (!r.laws.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = '暂无通过本地法规编号校验的法条信息。';
    lawsBox.appendChild(empty);
  } else {
    r.laws.forEach((law) => {
      const div = document.createElement('div');
      div.className = 'law-item';
      const verification = law.verification || {};
      const verifyLabel = verification.label || '未核验';
      const verifyNote = verification.note || '';
      const applicability = law.applicability || {};
      const applicabilityLabel = applicability.label || '需结合案情适用';
      const applicabilityNote = applicability.note || '';
      div.innerHTML =
        `<span class="law-badge">法</span><div><b>${esc(law.name)}<em>${esc(law.article)}</em></b>` +
        `<span class="chip subtle" title="${esc(verifyNote)}">${esc(verifyLabel)}</span>` +
        `<span class="chip subtle" title="${esc(applicabilityNote)}">${esc(applicabilityLabel)}</span>` +
        `<p>${esc(law.summary)}</p></div>`;
      lawsBox.appendChild(div);
    });
  }

  /* 维权建议 */
  const adviceBox = $('rpAdvice');
  adviceBox.innerHTML = '';
  if (Array.isArray(r.confirmationQuestions) && r.confirmationQuestions.length) {
    const confirm = document.createElement('div');
    confirm.className = 'risk-reason';
    const title = document.createElement('b');
    title.textContent = '提交前需要确认：';
    confirm.appendChild(title);
    const ul = document.createElement('ul');
    r.confirmationQuestions.forEach((q) => {
      const li = document.createElement('li');
      li.textContent = q;
      ul.appendChild(li);
    });
    confirm.appendChild(ul);
    adviceBox.appendChild(confirm);
  }
  if (Array.isArray(r.warnings) && r.warnings.length) {
    const warning = document.createElement('div');
    warning.className = 'risk-reason';
    const title = document.createElement('b');
    title.textContent = '规则校验提示：';
    warning.appendChild(title);
    const ul = document.createElement('ul');
    r.warnings.forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      ul.appendChild(li);
    });
    warning.appendChild(ul);
    adviceBox.appendChild(warning);
  }
  if (r.requiresHumanReview) {
    const confidence = document.createElement('p');
    confidence.className = 'muted';
    confidence.textContent = '以下内容由规则引擎根据已识别事实生成，仍需结合原始证据、地方裁判口径和律师复核。';
    adviceBox.appendChild(confidence);
  }
  const ol = document.createElement('ol');
  ol.className = 'advice-list';
  r.advice.forEach((a) => {
    const li = document.createElement('li');
    li.textContent = a;
    ol.appendChild(li);
  });
  adviceBox.appendChild(ol);

  /* 高危原文摘录（仅文件解读模式且开启高亮选项） */
  const hlBlock = $('rpHighlightBlock');
  const hasHighRisk = r.risks.some((rk) => rk.level === '高');
  if (req.mode === 'document' && req.options.highlight !== false && hasHighRisk) {
    hlBlock.classList.remove('hidden');
    $('rpHighlight').innerHTML = renderRiskExcerpts(req.content, r.risks);
  } else {
    hlBlock.classList.add('hidden');
    $('rpHighlight').textContent = '';
  }

  $('rpDisclaimer').textContent = data.disclaimer || '';
  $('resultPane').scrollTop = 0;
  $('reportBox').scrollTop = 0;
}

/** 只展示能与原文精确匹配的高危条款，避免整篇复制原文。 */
function renderRiskExcerpts(doc, risks) {
  const text = String(doc || '');
  const seen = new Set();
  const items = [];
  for (const risk of risks) {
    if (risk.level !== '高') continue;
    const excerpt = String(risk.excerpt || risk.clause || '').trim();
    if (!excerpt || seen.has(excerpt) || !text.includes(excerpt)) continue;
    seen.add(excerpt);
    items.push({ excerpt, reason: String(risk.reason || '') });
  }
  if (!items.length) {
    return '<p class="muted">未提取到可与原文精确匹配的高危条款，请参考上方风险条款汇总。</p>';
  }
  return '<div class="risk-excerpt-list">' + items.map((item) =>
    '<div class="risk-excerpt">' +
      '<span class="risk-excerpt-label">高危原文</span>' +
      '<p>' + esc(item.excerpt) + '</p>' +
      (item.reason ? '<small>' + esc(item.reason) + '</small>' : '') +
    '</div>'
  ).join('') + '</div>';
}

/* ---------- 复制报告 ---------- */
function buildReportText() {
  const lr = state.lastResponse;
  if (!lr) return '';
  const r = lr.data.result;
  const sc = state.config ? state.config.scenarios.find((s) => s.id === lr.req.scenario) : null;
  const riskTitle = riskSectionTitle(lr.req, r.risks);
  const isDemo = lr.data.source === 'demo';
  const lines = [
    '【法律AI智能解读助手 · 分析报告】' + (isDemo ? '（演示数据 · 示例分析，非实时AI报告）' : ''),
    `场景：${sc ? sc.name : lr.req.scenario}｜模式：${lr.req.mode === 'document' ? '文件解读' : '智能问答'}｜时间：${fmtTime(lr.ts)}`,
    `事实与争点摘要：${r.summary}`,
    '', '① 事实与条款解读', r.plain,
    '', '② ' + riskTitle
  ];
  r.risks.forEach((rk, i) => lines.push(`${i + 1}. [${rk.level}风险] ${riskDisplayText(lr.req, rk)} —— ${rk.reason}`));
  lines.push('', '③ 对应法律依据');
  if (r.citationNotice) lines.push(r.citationNotice);
  r.laws.forEach((l) => lines.push(
    `· ${l.name} ${l.article}［${l.verification ? l.verification.label : '未核验'}；${l.applicability ? l.applicability.label : '需结合案情适用'}］：${l.summary}`
  ));
  lines.push('', '④ 规则引擎核验建议');
  if (r.confirmationQuestions && r.confirmationQuestions.length) {
    lines.push('需确认：', ...r.confirmationQuestions.map((q) => '· ' + q));
  }
  if (r.warnings && r.warnings.length) {
    lines.push('规则提示：', ...r.warnings.map((w) => '· ' + w));
  }
  if (r.requiresHumanReview) {
    lines.push('规则引擎建议仍需结合原始证据、地方裁判口径和律师复核。');
  }
  r.advice.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
  /* ⑤ 高危原文摘录：与页面展示同源，逐字来自原文的高危条款 */
  const hasHighRisk = r.risks.some((rk) => rk.level === '高');
  if (lr.req.mode === 'document' && lr.req.options.highlight !== false && hasHighRisk) {
    const doc = String(lr.req.content || '');
    const seen = new Set();
    const excerpts = [];
    for (const rk of r.risks) {
      if (rk.level !== '高') continue;
      const ex = String(rk.excerpt || rk.clause || '').trim();
      if (!ex || seen.has(ex) || !doc.includes(ex)) continue;
      seen.add(ex);
      excerpts.push({ ex, reason: String(rk.reason || '') });
    }
    lines.push('', '⑤ 原文高危条款摘录');
    if (excerpts.length) {
      excerpts.forEach((it, i) => {
        lines.push(`${i + 1}. 「${it.ex}」`);
        if (it.reason) lines.push(`   风险说明：${it.reason}`);
      });
    } else {
      lines.push('未提取到可与原文精确匹配的高危条款，请参考上方风险条款汇总。');
    }
  }
  if (isDemo) lines.push('', '⚠️ 本报告为演示示例数据，非实时AI分析结果，请勿作为实际法律依据。');
  lines.push('', '免责声明：' + (lr.data.disclaimer || ''));
  return lines.join('\n');
}
async function copyReport() {
  const text = buildReportText();
  if (!text) { toast('暂无可复制的报告'); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast('报告已复制到剪贴板');
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const copied = document.execCommand('copy');
    ta.remove();
    toast(copied ? '报告已复制到剪贴板' : '复制失败，请手动选择报告内容复制');
  }
}

/* ---------- 历史记录（仅本机 localStorage） ---------- */
const HISTORY_TTL = 7 * 24 * 3600 * 1000; /* 7 天自动过期 */
const HISTORY_CONTENT_CAP = 4000;         /* 单条输入最多存 4000 字，减少敏感全文留存 */
function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY));
    const list = Array.isArray(parsed) ? parsed : [];
    const now = Date.now();
    const fresh = list.filter((h) => h && Number.isFinite(h.ts) && now - h.ts < HISTORY_TTL);
    if (fresh.length !== list.length) {
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify(fresh)); } catch (_) { /* 忽略 */ }
    }
    return fresh;
  } catch (_) { return []; }
}
function saveHistory(entry) {
  if (!state.historyEnabled) return;
  /* 写入失败（如存储已满）只记录警告，绝不影响已生成报告的展示 */
  try {
    const list = loadHistory();
    list.unshift({
      ts: entry.ts,
      mode: entry.req.mode,
      scenario: entry.req.scenario,
      question: entry.req.content.slice(0, 120),
      content: entry.req.content.slice(0, HISTORY_CONTENT_CAP),
      options: entry.req.options,
      data: entry.data
    });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
  } catch (e) {
    console.warn('历史记录保存失败（不影响本次报告）:', e && e.message);
  }
}
function bindHistory() {
  const toggle = $('optHistorySave');
  try { state.historyEnabled = localStorage.getItem(HISTORY_ENABLED_KEY) === '1'; } catch (_) { /* 忽略 */ }
  toggle.checked = state.historyEnabled;
  $('historyPrivacyHint').textContent = state.historyEnabled
    ? '已开启：新分析会保存到本机，7 天自动过期；共享电脑使用后请及时清空。'
    : '默认不保存问题、合同或报告；开启后才会写入本机浏览器。';
  toggle.addEventListener('change', () => {
    state.historyEnabled = toggle.checked;
    try { localStorage.setItem(HISTORY_ENABLED_KEY, state.historyEnabled ? '1' : '0'); } catch (_) { /* 忽略 */ }
    $('historyPrivacyHint').textContent = state.historyEnabled
      ? '已开启：新分析会保存到本机，7 天自动过期；共享电脑使用后请及时清空。'
      : '已关闭新历史保存；已有记录仍会保留至过期或手动清空。';
    toast(state.historyEnabled ? '已开启本机历史保存' : '已关闭新历史保存');
  });
  $('btnHistory').addEventListener('click', openHistory);
  $('historyClose').addEventListener('click', closeHistory);
  $('historyMask').addEventListener('click', closeHistory);
  $('btnClearHistory').addEventListener('click', () => {
    if (!loadHistory().length) { toast('暂无历史记录'); return; }
    if (confirm('确定清空本机保存的全部历史记录吗？此操作不可恢复。')) {
      localStorage.removeItem(HISTORY_KEY);
      renderHistoryList();
      toast('历史记录已清空');
    }
  });
}
function openHistory() {
  renderHistoryList();
  $('historyMask').classList.remove('hidden');
  $('historyDrawer').classList.remove('hidden');
}
function closeHistory() {
  $('historyMask').classList.add('hidden');
  $('historyDrawer').classList.add('hidden');
}
function renderHistoryList() {
  const list = loadHistory();
  $('historyCount').textContent = `（${list.length}/${HISTORY_MAX} 条 · ${state.historyEnabled ? '保存已开启' : '默认不保存'}）`;
  const box = $('historyList');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = state.historyEnabled
      ? '<div class="hist-empty">暂无历史记录<br>完成一次分析后会自动保存在这里</div>'
      : '<div class="hist-empty">历史保存未开启<br>开启上方开关后，新分析才会保存到本机</div>';
    return;
  }
  list.forEach((h) => {
    const sc = state.config ? state.config.scenarios.find((s) => s.id === h.scenario) : null;
    const div = document.createElement('div');
    div.className = 'hist-item';
    div.innerHTML =
      `<div class="hist-top"><span class="chip">${esc(sc ? sc.name : h.scenario)}</span>` +
      `<span class="chip subtle">${h.mode === 'document' ? '文件解读' : '智能问答'}</span>` +
      (h.data && h.data.source === 'demo' ? '<span class="chip subtle">演示</span>' : '') +
      `</div><div class="hist-q">${esc(h.question)}</div><div class="hist-time">${fmtTime(h.ts)}</div>`;
    div.addEventListener('click', () => {
      /* 在途分析进行中禁止回看：防止输入框、报告与复制内容错配 */
      if (state.busy) {
        toast('AI 正在分析中，请等本次报告完成后再回看历史');
        return;
      }
      closeHistory();
      navigate(h.mode === 'document' ? 'doc' : 'qa');
      selectScenario(h.scenario);
      if (h.mode === 'document') { $('docInput').value = h.content || ''; updateCount('doc'); }
      else { $('qaInput').value = h.content || ''; updateCount('qa'); }
      state.lastResponse = { req: { mode: h.mode, scenario: h.scenario, content: h.content, options: h.options || {} }, data: h.data, ts: h.ts };
      renderReport(state.lastResponse.req, h.data);
      toast('已载入历史报告');
    });
    box.appendChild(div);
  });
}

/* ---------- 关于弹窗 ---------- */
function bindAbout() {
  $('btnAbout').addEventListener('click', () => $('aboutMask').classList.remove('hidden'));
  $('aboutClose').addEventListener('click', () => $('aboutMask').classList.add('hidden'));
  $('aboutMask').addEventListener('click', (e) => { if (e.target === $('aboutMask')) $('aboutMask').classList.add('hidden'); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $('aboutMask').classList.add('hidden');
      closeHistory();
    }
  });
}

init();
