'use strict';
/**
 * 法律AI智能解读助手 —— Node.js 后端
 * 运行：node server.js  （或 npm start）
 *
 * 职责：
 *  1. 托管前端静态页面（public/）
 *  2. /api/config   下发场景、模式、示例合同等元数据
 *  3. /api/analyze  接收 模式+场景+内容+解读选项 → 匹配专属提示词 → 调用大模型 → 结构化四段式返回
 *  4. 异常处理：参数校验、违规内容拦截、限流、超时、模型返回解析容错
 *  5. 模型只负责事实、风险与法条候选；请求权分支和维权渠道由规则引擎输出
 *  6. 未配置 API 密钥时明确报错；演示模式仅可通过配置显式开启
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const P = require('./lib/prompts');
const NET = require('./lib/netboost');
const LEGAL_ORCHESTRATOR = require('./lib/legal-orchestrator');
const WordExtractor = require('word-extractor');
const wordExtractor = new WordExtractor();

/* ---------------- 配置 ---------------- */
const CONFIG_PATH = path.join(__dirname, 'config.json');
function positiveInt(value, fallback, min = 1) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min ? n : fallback;
}
function loadConfig() {
  const defaults = {
    host: '127.0.0.1',
    port: 3000,
    apiBaseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    timeoutMs: 90000,
    demoMode: false,
    maxQuestionLength: 2000,
    maxDocumentLength: 20000,
    rateLimitPerMinute: 20
  };
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    console.warn('[config] 读取 config.json 失败，使用默认配置：', e.message);
  }
  const cfg = Object.assign({}, defaults, raw);
  cfg.host = process.env.LEGAL_AI_HOST || cfg.host || '127.0.0.1';
  cfg.port = positiveInt(process.env.PORT || cfg.port, 3000);
  cfg.apiBaseUrl = process.env.LEGAL_AI_API_BASE_URL || cfg.apiBaseUrl || defaults.apiBaseUrl;
  cfg.model = process.env.LEGAL_AI_MODEL || cfg.model || defaults.model;
  cfg.timeoutMs = positiveInt(process.env.LEGAL_AI_TIMEOUT_MS || cfg.timeoutMs, 90000, 1000);
  cfg.maxQuestionLength = positiveInt(process.env.LEGAL_AI_MAX_QUESTION_LENGTH || cfg.maxQuestionLength, 2000);
  cfg.maxDocumentLength = positiveInt(process.env.LEGAL_AI_MAX_DOCUMENT_LENGTH || cfg.maxDocumentLength, 20000);
  cfg.rateLimitPerMinute = positiveInt(process.env.LEGAL_AI_RATE_LIMIT_PER_MINUTE || cfg.rateLimitPerMinute, 20);
  cfg.apiKey = process.env.LEGAL_AI_API_KEY || '';
  if (process.env.LEGAL_AI_DEMO_MODE !== undefined) {
    cfg.demoMode = /^(1|true|yes|on)$/i.test(process.env.LEGAL_AI_DEMO_MODE);
  } else {
    cfg.demoMode = raw.demoMode === true;
  }
  if (cfg.apiKey) cfg.demoMode = false;
  return cfg;
}
const CONFIG = loadConfig();
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ---------------- 工具 ---------------- */
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(body);
}

function normalizeIp(value) {
  const ip = String(value || '').trim().replace(/^\[|\]$/g, '');
  return net.isIP(ip) ? ip : '';
}

function isPrivateAddr(ip) {
  if (!ip) return false;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  const m = ip.match(/^172\.(\d+)\./);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  if (/^(f[cd][0-9a-f]{2}:)/i.test(ip)) return true; // IPv6 ULA
  return false;
}

function clientIp(req) {
  const remote = normalizeIp(req.socket.remoteAddress) || 'unknown';
  // 本机回环或云平台/反向代理内网地址时，直连 IP 无意义，需读转发头取真实访客 IP
  if (!['127.0.0.1', '::1'].includes(remote) && !isPrivateAddr(remote)) return remote;
  const cloudflareIp = normalizeIp(String(req.headers['cf-connecting-ip'] || '').split(',')[0]);
  if (cloudflareIp) return cloudflareIp;
  const forwardedIp = normalizeIp(String(req.headers['x-forwarded-for'] || '').split(',')[0]);
  return forwardedIp || remote;
}

function readBuffer(req, limitBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > limitBytes) {
        settled = true;
        chunks.length = 0;
        reject(Object.assign(new Error('请求体过大'), { code: 'BODY_TOO_LARGE' }));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!settled) resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function readBody(req, limitBytes) {
  return readBuffer(req, limitBytes).then((buf) => buf.toString('utf8'));
}

function guardSameOrigin(req, res) {
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        sendJSON(res, 403, { ok: false, error: '不允许跨站调用分析接口' });
        return true;
      }
    } catch (_) {
      sendJSON(res, 403, { ok: false, error: '请求来源无效' });
      return true;
    }
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    sendJSON(res, 403, { ok: false, error: '不允许跨站调用分析接口' });
    return true;
  }
  return false;
}

function guardJSONRequest(req, res) {
  const contentType = String(req.headers['content-type'] || '');
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    sendJSON(res, 415, { ok: false, error: '请求必须使用 application/json' });
    return true;
  }
  return guardSameOrigin(req, res);
}

function clientAbortError() {
  return Object.assign(new Error('客户端已断开，中止上游请求'), { code: 'CLIENT_ABORT' });
}

function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(clientAbortError());
    const onAbort = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(clientAbortError());
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function linkAbort(signal, controller) {
  if (!signal) return () => {};
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return () => signal.removeEventListener('abort', abort);
}

/* 简易限流：每 IP 每分钟 N 次 */
const rateBuckets = new Map();
const RATE_MAX_ENTRIES = 10000; /* 硬上限：超出即整体清空重建，内存有界 */
function rateLimited(ip) {
  const now = Date.now();
  const win = Math.floor(now / 60000);
  const key = ip + ':' + win;
  const n = (rateBuckets.get(key) || 0) + 1;
  rateBuckets.set(key, n);
  if (rateBuckets.size > 5000) {
    for (const k of rateBuckets.keys()) {
      if (!k.endsWith(':' + win)) rateBuckets.delete(k);
    }
    if (rateBuckets.size > RATE_MAX_ENTRIES) rateBuckets.clear();
  }
  return n > CONFIG.rateLimitPerMinute;
}

/* ---------------- 大模型调用 ---------------- */
async function callLLM(messages, signal) {
  /* 瞬时网络错误（fetch failed / 连接重置等）自动重试一次 */
  try {
    return await callLLMOnce(messages, signal);
  } catch (e) {
    if (e.code === 'CLIENT_ABORT') throw e;
    const transient = !e.code && /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket hang up/i.test(e.message + ' ' + (e.cause ? e.cause.code || '' : ''));
    if (!transient) throw e;
    console.warn('[llm] 瞬时网络错误，1秒后自动重试：', e.message);
    await abortableDelay(1000, signal);
    return await callLLMOnce(messages, signal);
  }
}

async function callLLMOnce(messages, signal) {
  const url = CONFIG.apiBaseUrl.replace(/\/+$/, '') + '/chat/completions';
  const controller = new AbortController();
  const unlink = linkAbort(signal, controller);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CONFIG.timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + CONFIG.apiKey
      },
      body: JSON.stringify({
        model: CONFIG.model,
        messages,
        temperature: 0.3,
        response_format: { type: 'json_object' }
      })
    });
    if (!resp.ok) {
      await resp.text().catch(() => '');
      const err = new Error('模型服务返回异常（HTTP ' + resp.status + '）');
      err.code = 'LLM_HTTP_' + resp.status;
      throw err;
    }
    const data = await resp.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content || !String(content).trim()) {
      throw Object.assign(new Error('模型返回内容为空'), { code: 'LLM_EMPTY' });
    }
    return String(content);
  } catch (e) {
    if (e.name === 'AbortError') {
      if (signal && signal.aborted) throw clientAbortError();
      if (timedOut) {
        throw Object.assign(new Error('模型响应超时，请稍后重试或缩短文本'), { code: 'LLM_TIMEOUT' });
      }
    }
    throw e;
  } finally {
    clearTimeout(timer);
    unlink();
  }
}

/* ---------------- 流式大模型调用（SSE） ---------------- */
/**
 * 调用模型流式接口，每收到一段增量文本就回调 onDelta(累计文本)。
 * 仅在尚未收到任何内容时对瞬时网络错误重试一次。
 */
async function callLLMStream(messages, onDelta, signal) {
  let received = false;
  const wrapped = (acc) => { received = true; onDelta(acc); };
  try {
    return await callLLMStreamOnce(messages, wrapped, signal);
  } catch (e) {
    if (e.code === 'CLIENT_ABORT') throw e;
    const transient = !e.code && /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket hang up/i.test(e.message + ' ' + (e.cause ? e.cause.code || '' : ''));
    if (!transient || received) throw e;
    console.warn('[llm-stream] 瞬时网络错误，1秒后自动重试：', e.message);
    await abortableDelay(1000, signal);
    return await callLLMStreamOnce(messages, wrapped, signal);
  }
}

async function callLLMStreamOnce(messages, onDelta, signal) {
  const url = CONFIG.apiBaseUrl.replace(/\/+$/, '') + '/chat/completions';
  let buf = '';
  let acc = '';
  const resp = await NET.request(url, {
    method: 'POST',
    timeoutMs: CONFIG.timeoutMs,
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + CONFIG.apiKey
    },
    body: JSON.stringify({
      model: CONFIG.model,
      messages,
      temperature: 0.3,
      max_tokens: 2200,
      stream: true,
      response_format: { type: 'json_object' }
    }),
    onData: (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const payload = t.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload);
          const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
          if (delta) { acc += delta; onDelta(acc); }
        } catch (_) { /* 忽略不完整的行 */ }
      }
    }
  });
  if (resp.status < 200 || resp.status >= 300) {
    const err = new Error('模型服务返回异常（HTTP ' + resp.status + '）');
    err.code = 'LLM_HTTP_' + resp.status;
    throw err;
  }
  if (!acc.trim()) {
    throw Object.assign(new Error('模型返回内容为空'), { code: 'LLM_EMPTY' });
  }
  return acc;
}

/** 尝试解析"尚未写完"的 JSON：自动补全未闭合的字符串/括号，得到已完成的部分字段 */
function parsePartialJSON(text) {
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*)$/i);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  if (start < 0) return null;
  t = t.slice(start);
  try { return JSON.parse(t); } catch (_) { /* 继续补全 */ }
  /* 扫描字符串与括号状态 */
  let inStr = false, escFlag = false;
  const stack = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (escFlag) escFlag = false;
      else if (c === '\\') escFlag = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') inStr = true;
      else if (c === '{' || c === '[') stack.push(c);
      else if (c === '}' || c === ']') stack.pop();
    }
  }
  let fixed = t;
  if (escFlag) fixed = fixed.slice(0, -1);
  if (inStr) fixed += '"';
  /* 去掉末尾悬空的逗号或冒号（键刚写完还没值） */
  fixed = fixed.replace(/,\s*$/, '');
  if (/:\s*$/.test(fixed)) fixed = fixed.replace(/:\s*$/, ': null');
  while (stack.length) {
    const open = stack.pop();
    fixed += open === '{' ? '}' : ']';
  }
  try { return JSON.parse(fixed); } catch (_) { return null; }
}

/** 从模型输出中稳健地提取 JSON（容忍代码块包裹、前后杂文） */
function extractJSON(text) {
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch (_) { /* 继续尝试截取 */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch (_) { /* 放弃 */ }
  }
  throw Object.assign(new Error('模型输出无法解析为结构化结果'), { code: 'LLM_PARSE' });
}

const LEVELS = new Set(['高', '中', '低']);
function normalizeResult(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const str = (v, max) => String(v == null ? '' : v).slice(0, max);
  const out = {
    summary: str(raw.summary, 120) || '已完成解读',
    plain: str(raw.plain, 6000) || '（模型未返回通俗解读内容）',
    risks: [],
    laws: [],
    ambiguities: []
  };
  if (Array.isArray(raw.risks)) {
    out.risks = raw.risks.slice(0, 12).map((r) => ({
      clause: str(r && r.clause, 500),
      excerpt: str(r && r.excerpt, 2000),
      level: LEVELS.has(r && r.level) ? r.level : '中',
      reason: str(r && r.reason, 1000)
    })).filter((r) => r.clause || r.reason);
  }
  if (Array.isArray(raw.laws)) {
    out.laws = raw.laws.slice(0, 12).map((l) => ({
      name: str(l && l.name, 200),
      article: str(l && l.article, 100),
      summary: str(l && l.summary, 500)
    })).filter((l) => l.name && l.article && l.summary);
  }
  if (Array.isArray(raw.ambiguities)) {
    out.ambiguities = raw.ambiguities.slice(0, 10).map((item) => str(item, 500)).filter(Boolean);
  }
  return out;
}

/* ---------------- API 处理 ---------------- */
/**
 * 聚合 Word 文档全部文本部件：正文 + 页眉/页脚 + 脚注/尾注 + 批注 + 文本框。
 * 合同关键条款可能出现在页眉页脚或文本框中，只取正文会漏报。
 * 非正文部件带来源标签，便于模型理解上下文；内容去重避免重复分析。
 */
function collectDocText(doc) {
  const norm = (s) => String(s || '').replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  const body = norm(doc.getBody());
  /* 行级去重：同一句话在正文/页眉/文本框重复出现时只保留首次 */
  const seenLines = new Set(body.split('\n').map((l) => l.trim()).filter(Boolean));
  const extras = [];
  const addPart = (label, raw) => {
    const t = norm(raw);
    if (!t) return;
    const fresh = t.split('\n').filter((l) => {
      const key = l.trim();
      if (!key || seenLines.has(key)) return false;
      seenLines.add(key);
      return true;
    });
    if (!fresh.length) return;
    extras.push(`【${label}】\n${fresh.join('\n')}`);
  };
  addPart('页眉', doc.getHeaders({ includeFooters: false }));
  addPart('页脚', doc.getFooters());
  addPart('脚注', doc.getFootnotes());
  addPart('尾注', doc.getEndnotes());
  addPart('批注', doc.getAnnotations());
  addPart('文本框', doc.getTextboxes());
  const parts = [];
  if (body) parts.push(body);
  if (extras.length) parts.push(extras.join('\n\n'));
  return parts.join('\n\n').trim();
}

async function handleExtract(req, res) {
  if (guardSameOrigin(req, res)) return;
  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return sendJSON(res, 429, { ok: false, error: '请求过于频繁，请稍后再试' });
  }

  let fileName = '';
  try {
    fileName = decodeURIComponent(String(req.headers['x-file-name'] || ''));
  } catch (_) {
    return sendJSON(res, 400, { ok: false, error: '文件名无效' });
  }
  const ext = path.extname(fileName).toLowerCase();
  if (ext !== '.doc' && ext !== '.docx') {
    return sendJSON(res, 415, { ok: false, error: '仅支持 .doc 或 .docx 文件' });
  }

  let buffer;
  try {
    buffer = await readBuffer(req, 8 * 1024 * 1024);
  } catch (e) {
    return sendJSON(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, {
      ok: false,
      error: e.code === 'BODY_TOO_LARGE' ? '文件超过 8MB 上限' : '文件读取失败'
    });
  }
  if (!buffer.length) return sendJSON(res, 400, { ok: false, error: '文件内容为空' });

  try {
    const doc = await wordExtractor.extract(buffer);
    const text = collectDocText(doc);
    if (!text) return sendJSON(res, 422, { ok: false, error: '未能从文件中提取到文字，请确认文件不是扫描件' });
    if (text.length > CONFIG.maxDocumentLength) {
      return sendJSON(res, 413, { ok: false, error: `文件正文超过 ${CONFIG.maxDocumentLength} 字上限，请拆分后上传` });
    }
    return sendJSON(res, 200, { ok: true, fileName, text });
  } catch (e) {
    console.error('[extract] Word 文件解析失败：', e && e.message || e);
    return sendJSON(res, 422, { ok: false, error: 'Word 文件解析失败，请另存为 .docx 或 TXT 后重试' });
  }
}

async function handleAnalyze(req, res) {
  if (guardJSONRequest(req, res)) return;
  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return sendJSON(res, 429, { ok: false, error: '请求过于频繁，请稍后再试（每分钟限 ' + CONFIG.rateLimitPerMinute + ' 次）' });
  }

  let body;
  try {
    body = JSON.parse(await readBody(req, 256 * 1024));
  } catch (e) {
    return sendJSON(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, { ok: false, error: e.code === 'BODY_TOO_LARGE' ? '提交内容过长' : '请求格式错误，应为 JSON' });
  }

  const mode = body.mode === 'document' ? 'document' : 'qa';
  const requestedScenario = P.SCENARIO_MAP[body.scenario] ? body.scenario : 'general';
  const content = String(body.content || '').trim();
  const options = body.options && typeof body.options === 'object' ? body.options : {};

  if (!content) {
    return sendJSON(res, 400, { ok: false, error: mode === 'document' ? '请先粘贴需要解读的合同或条款文本' : '请先输入您的法律问题' });
  }
  const maxLen = mode === 'document' ? CONFIG.maxDocumentLength : CONFIG.maxQuestionLength;
  if (content.length > maxLen) {
    return sendJSON(res, 400, { ok: false, error: '内容超出长度限制（' + maxLen + ' 字），请精简后重试' });
  }
  const blocked = P.checkBlocked(content);
  if (blocked) {
    return sendJSON(res, 403, {
      ok: false,
      blocked: true,
      error: '抱歉，您的请求涉及违法或有害信息，本系统无法提供相关解答。如需合法维权帮助，请换一种描述方式，或拨打 12348 公共法律服务热线。'
    });
  }

  const scenarioDetection = P.detectScenario(mode, content, requestedScenario);
  const scenarioId = scenarioDetection.scenarioId;
  const facts = LEGAL_ORCHESTRATOR.prepareCase({
    mode,
    content,
    scenarioId,
    requestedScenario
  });
  const useDemo = CONFIG.demoMode && !CONFIG.apiKey;
  if (!CONFIG.apiKey && !useDemo) {
    return sendJSON(res, 503, {
      ok: false,
      code: 'AI_NOT_CONFIGURED',
      error: '尚未配置大模型 API 密钥。请双击项目中的“配置模型密钥.cmd”完成设置，然后重新启动项目。'
    });
  }

  const started = Date.now();
  const upstreamAbort = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) upstreamAbort.abort();
  };
  res.on('close', onClose);

  let result;
  try {
    let source;
    if (useDemo) {
      /* 演示模式：模拟分析耗时，保证加载动画可见 */
      await abortableDelay(1400, upstreamAbort.signal);
      result = normalizeResult(P.demoResult(mode, scenarioId, content));
      source = 'demo';
    } else {
      const messages = P.buildMessages(mode, scenarioId, content, options, facts);
      const rawText = await callLLM(messages, upstreamAbort.signal);
      result = normalizeResult(extractJSON(rawText));
      source = 'ai';
    }
    result = await LEGAL_ORCHESTRATOR.finalizeResult(result, { facts, mode, content });
    console.log(
      `[analyze] ${new Date().toLocaleTimeString()} 模式=${mode} 场景=${scenarioId}` +
      `${scenarioDetection.autoDetected ? '(自动识别)' : ''} ` +
      `来源=${source === 'demo' ? '演示数据(未调模型)' : '大模型实时调用(' + CONFIG.model + ')'} ` +
      `规则=${result.ruleEngine.status}/${result.riskLevel} ` +
      `耗时=${Date.now() - started}ms 输入长度=${content.length}字`
    );
    return sendJSON(res, 200, {
      ok: true,
      source,
      mode,
      scenario: scenarioId,
      requestedScenario,
      scenarioAutoDetected: scenarioDetection.autoDetected,
      elapsedMs: Date.now() - started,
      disclaimer: P.DISCLAIMER,
      result
    });
  } catch (e) {
    if (e.code === 'CLIENT_ABORT' || res.destroyed) return;
    console.error('[analyze] 失败：', e.code || 'UNKNOWN', e.message);
    const friendly =
      e.code === 'LLM_TIMEOUT' ? 'AI 分析超时，请稍后重试，或适当缩短文本长度。' :
      e.code === 'LLM_PARSE' || e.code === 'LLM_EMPTY' ? 'AI 返回结果异常，请重试一次。' :
      /^LLM_HTTP_401/.test(e.code || '') ? 'AI 服务暂不可用，请稍后重试。' :
      /^LLM_HTTP_429/.test(e.code || '') ? 'AI 服务繁忙，请稍后再试。' :
      'AI 服务暂时不可用，请稍后重试。';
    return sendJSON(res, 502, { ok: false, error: friendly });
  } finally {
    res.off('close', onClose);
  }
}

/* ---------------- 流式分析接口（NDJSON 逐段推送） ---------------- */
async function handleAnalyzeStream(req, res) {
  if (guardJSONRequest(req, res)) return;
  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return sendJSON(res, 429, { ok: false, error: '请求过于频繁，请稍后再试（每分钟限 ' + CONFIG.rateLimitPerMinute + ' 次）' });
  }
  let body;
  try {
    body = JSON.parse(await readBody(req, 256 * 1024));
  } catch (e) {
    return sendJSON(res, e.code === 'BODY_TOO_LARGE' ? 413 : 400, { ok: false, error: e.code === 'BODY_TOO_LARGE' ? '提交内容过长' : '请求格式错误，应为 JSON' });
  }
  const mode = body.mode === 'document' ? 'document' : 'qa';
  const requestedScenario = P.SCENARIO_MAP[body.scenario] ? body.scenario : 'general';
  const content = String(body.content || '').trim();
  const options = body.options && typeof body.options === 'object' ? body.options : {};
  if (!content) {
    return sendJSON(res, 400, { ok: false, error: mode === 'document' ? '请先粘贴需要解读的合同或条款文本' : '请先输入您的法律问题' });
  }
  const maxLen = mode === 'document' ? CONFIG.maxDocumentLength : CONFIG.maxQuestionLength;
  if (content.length > maxLen) {
    return sendJSON(res, 400, { ok: false, error: '内容超出长度限制（' + maxLen + ' 字），请精简后重试' });
  }
  const blocked = P.checkBlocked(content);
  if (blocked) {
    return sendJSON(res, 403, { ok: false, blocked: true, error: '抱歉，您的请求涉及违法或有害信息，本系统无法提供相关解答。如需合法维权帮助，请换一种描述方式，或拨打 12348 公共法律服务热线。' });
  }

  const scenarioDetection = P.detectScenario(mode, content, requestedScenario);
  const scenarioId = scenarioDetection.scenarioId;
  const facts = LEGAL_ORCHESTRATOR.prepareCase({
    mode,
    content,
    scenarioId,
    requestedScenario
  });
  const useDemo = CONFIG.demoMode && !CONFIG.apiKey;
  if (!CONFIG.apiKey && !useDemo) {
    return sendJSON(res, 503, {
      ok: false,
      code: 'AI_NOT_CONFIGURED',
      error: '尚未配置大模型 API 密钥。请双击项目中的“配置模型密钥.cmd”完成设置，然后重新启动项目。'
    });
  }

  const started = Date.now();
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Accel-Buffering': 'no'
  });
  const push = (obj) => {
    if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(obj) + '\n');
  };
  let clientGone = false;
  const upstreamAbort = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) {
      clientGone = true;
      upstreamAbort.abort(); /* 客户端断开：立即中止上游模型请求，止损 Token 费用 */
    }
  };
  res.on('close', onClose);

  let result;
  try {
    push({
      type: 'meta',
      scenario: scenarioId,
      requestedScenario,
      scenarioAutoDetected: scenarioDetection.autoDetected
    });
    if (useDemo) {
      /* 演示模式：分块推送，模拟流式体验 */
      result = await LEGAL_ORCHESTRATOR.finalizeResult(
        normalizeResult(P.demoResult(mode, scenarioId, content)),
        { facts, mode, content }
      );
      push({ type: 'partial', result: { summary: result.summary } });
      await abortableDelay(300, upstreamAbort.signal);
      push({ type: 'partial', result: { summary: result.summary, plain: result.plain } });
      await abortableDelay(300, upstreamAbort.signal);
      push({ type: 'partial', result: { summary: result.summary, plain: result.plain, risks: result.risks } });
      await abortableDelay(300, upstreamAbort.signal);
      push({ type: 'partial', result: { summary: result.summary, plain: result.plain, risks: result.risks } });
      await abortableDelay(300, upstreamAbort.signal);
      push({ type: 'done', ok: true, source: 'demo', mode, scenario: scenarioId, requestedScenario, scenarioAutoDetected: scenarioDetection.autoDetected, elapsedMs: Date.now() - started, disclaimer: P.DISCLAIMER, result });
    } else {
      const messages = P.buildMessages(mode, scenarioId, content, options, facts);
      let lastSent = 0;
      let lastKey = '';
      const rawText = await callLLMStream(messages, (acc) => {
        if (clientGone) return;
        const now = Date.now();
        if (now - lastSent < 250) return; /* 节流：每250ms最多推一次 */
        const partial = parsePartialJSON(acc);
        if (!partial || typeof partial !== 'object') return;
        const view = {};
        if (typeof partial.summary === 'string') view.summary = partial.summary;
        if (typeof partial.plain === 'string') view.plain = partial.plain;
        /* 数组只推送已完整闭合的元素，避免半截句子闪烁 */
        if (Array.isArray(partial.risks)) view.risks = partial.risks.filter((x) => x && typeof x === 'object' && x.reason);
        if (!Object.keys(view).length) return; /* 尚无任何可读字段，不推送 */
        const key = JSON.stringify(view);
        if (key === lastKey) return;
        lastKey = key;
        lastSent = now;
        push({ type: 'partial', result: view, elapsedMs: now - started });
      }, upstreamAbort.signal);
      result = await LEGAL_ORCHESTRATOR.finalizeResult(
        normalizeResult(extractJSON(rawText)),
        { facts, mode, content }
      );
      push({ type: 'done', ok: true, source: 'ai', mode, scenario: scenarioId, requestedScenario, scenarioAutoDetected: scenarioDetection.autoDetected, elapsedMs: Date.now() - started, disclaimer: P.DISCLAIMER, result });
    }
    console.log(
      `[stream] ${new Date().toLocaleTimeString()} 模式=${mode} 场景=${scenarioId}` +
      `${scenarioDetection.autoDetected ? '(自动识别)' : ''} ` +
      `来源=${useDemo ? '演示数据' : '大模型流式(' + CONFIG.model + ')'} ` +
      `规则=${result.ruleEngine.status}/${result.riskLevel} 总耗时=${Date.now() - started}ms 输入长度=${content.length}字`
    );
  } catch (e) {
    if (e.code === 'CLIENT_ABORT' || clientGone) {
      console.log('[stream] 客户端断开，已中止上游模型请求');
      if (!res.writableEnded) res.end();
      return;
    }
    console.error('[stream] 失败：', e.code || 'UNKNOWN', e.message);
    const friendly =
      e.code === 'LLM_TIMEOUT' ? 'AI 分析超时，请稍后重试，或适当缩短文本长度。' :
      e.code === 'LLM_PARSE' || e.code === 'LLM_EMPTY' ? 'AI 返回结果异常，请重试一次。' :
      /^LLM_HTTP_401/.test(e.code || '') ? 'AI 服务暂不可用，请稍后重试。' :
      /^LLM_HTTP_429/.test(e.code || '') ? 'AI 服务繁忙，请稍后再试。' :
      'AI 服务暂时不可用，请稍后重试。';
    push({ type: 'done', ok: false, error: friendly });
  } finally {
    res.off('close', onClose);
    if (!res.writableEnded) res.end();
  }
}

function handleConfig(req, res) {
  const demoMode = CONFIG.demoMode && !CONFIG.apiKey;
  sendJSON(res, 200, {
    ok: true,
    scenarios: P.SCENARIOS.map((s) => ({
      id: s.id, name: s.name, desc: s.desc, icon: s.icon, questions: s.questions
    })),
    modes: Object.values(P.MODES),
    sampleContract: P.SAMPLE_CONTRACT,
    disclaimer: P.DISCLAIMER,
    demoMode,
    aiConfigured: Boolean(CONFIG.apiKey),
    limits: { question: CONFIG.maxQuestionLength, document: CONFIG.maxDocumentLength }
  });
}

/* ---------------- 静态文件 ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function serveStatic(req, res, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch (_) {
    /* 非法百分号编码：返回400，绝不让 URIError 逸出导致进程崩溃 */
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400 Bad Request');
  }
  if (rel === '/') rel = '/index.html';
  if (rel.includes('\0')) {
    res.writeHead(400); return res.end('400 Bad Request');
  }
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  /* 必须严格位于 PUBLIC_DIR 内部（带分隔符比较，防 public-xxx 前缀绕过） */
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
}

/* ---------------- 路由 ---------------- */
function createServer() {
  return http.createServer((req, res) => {
    try {
      const u = new URL(req.url, 'http://localhost');
      const p = u.pathname;

      if (p === '/api/health') return sendJSON(res, 200, { ok: true, uptime: process.uptime() });
      if (p === '/api/config' && req.method === 'GET') return handleConfig(req, res);
      if (p === '/api/extract' && req.method === 'POST') {
        return handleExtract(req, res).catch((e) => routeFail(res, e));
      }
      if (p === '/api/analyze' && req.method === 'POST') {
        return handleAnalyze(req, res).catch((e) => routeFail(res, e));
      }
      if (p === '/api/analyze-stream' && req.method === 'POST') {
        return handleAnalyzeStream(req, res).catch((e) => routeFail(res, e));
      }
      if (p.startsWith('/api/')) return sendJSON(res, 404, { ok: false, error: '接口不存在' });
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405); return res.end('Method Not Allowed');
      }
      return serveStatic(req, res, p);
    } catch (e) {
      return routeFail(res, e);
    }
  });
}

function routeFail(res, e) {
  console.error('[route] 未捕获异常（已兜底，进程不受影响）：', e && e.message);
  try {
    if (!res.headersSent) sendJSON(res, 500, { ok: false, error: '服务器内部错误' });
    else if (!res.writableEnded) res.end();
  } catch (_) { /* 连接已断开 */ }
}

if (require.main === module) {
  /* 最后一道防线：即使有漏网异常也不退出进程 */
  process.on('uncaughtException', (e) => {
    console.error('[fatal-guard] uncaughtException（进程保持运行）：', e && e.stack || e);
  });
  process.on('unhandledRejection', (e) => {
    console.error('[fatal-guard] unhandledRejection（进程保持运行）：', e && e.message || e);
  });

  const server = createServer();
  server.on('error', (e) => {
    console.error('[server] 启动失败：', e.message);
    process.exitCode = 1;
  });
  server.listen(CONFIG.port, CONFIG.host, () => {
    const demo = CONFIG.demoMode && !CONFIG.apiKey;
    if (CONFIG.apiKey) {
      try { NET.warm(new URL(CONFIG.apiBaseUrl).hostname); } catch (_) { /* 地址无效时跳过 */ }
    }
    const localOnly = ['127.0.0.1', '::1', 'localhost'].includes(CONFIG.host);
    console.log('==============================================');
    console.log('  法律AI智能解读助手 已启动');
    console.log('  访问地址: http://localhost:' + CONFIG.port + '（监听 ' + CONFIG.host + '，' + (localOnly ? '仅本机可访问' : '请确保已配置访问控制') + '）');
    console.log('  运行模式: ' + (
      CONFIG.apiKey ? 'AI 实时模式（模型: ' + CONFIG.model + '）' :
      demo ? '演示模式（使用内置示例数据）' :
      '未配置 API 密钥（分析请求会被拒绝，不会返回本地示例）'
    ));
    console.log('==============================================');
  });
}

module.exports = { createServer, collectDocText };
