'use strict';
/**
 * 构建"单文件分享版"：把演示数据 + 前端界面打包成一个独立 HTML。
 * 无后端依赖，浏览器直接打开即可完整演示；用于生成千问作品分享链接。
 * 运行：node build-share.js  → 输出 分享版/法律AI智能解读助手-分享版.html
 */
const fs = require('fs');
const path = require('path');
const P = require('./lib/prompts');

const ROOT = __dirname;
const OUT_DIR = path.join(ROOT, '分享版');
const OUT = path.join(OUT_DIR, '法律AI智能解读助手-分享版.html');

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

/* demoResult / checkBlocked 依赖 prompts.js 模块内私有常量与函数，序列化时一并注入浏览器 */
const promptsSrc = fs.readFileSync(path.join(ROOT, 'lib', 'prompts.js'), 'utf8');
function extractBlock(marker) {
  const start = promptsSrc.indexOf(marker);
  if (start < 0) throw new Error('未找到代码块: ' + marker);
  let i = promptsSrc.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < promptsSrc.length; j++) {
    if (promptsSrc[j] === '{') depth++;
    else if (promptsSrc[j] === '}') { depth--; if (depth === 0) return promptsSrc.slice(start, j + 1); }
  }
  throw new Error('代码块括号不匹配: ' + marker);
}
function extractFn(name) {
  const start = promptsSrc.indexOf('function ' + name);
  if (start < 0) throw new Error('未找到函数: ' + name);
  let i = promptsSrc.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < promptsSrc.length; j++) {
    if (promptsSrc[j] === '{') depth++;
    else if (promptsSrc[j] === '}') { depth--; if (depth === 0) return promptsSrc.slice(start, j + 1); }
  }
  throw new Error('函数括号不匹配: ' + name);
}
const demoLibSrc = [
  extractBlock('const DEMO_QA_ENTRIES = {'),
  extractBlock('const DEMO_DOC_ENTRIES = ['),
  extractBlock('const DEMO_DOC_FALLBACK = {'),
  extractFn('matchEntry'),
  extractFn('stripKw')
].join('\n\n');

/* 浏览器端配置（与 /api/config 同构，demoMode 固定为 true） */
const config = {
  ok: true,
  scenarios: P.SCENARIOS.map((s) => ({ id: s.id, name: s.name, desc: s.desc, icon: s.icon, questions: s.questions })),
  modes: Object.values(P.MODES),
  sampleContract: P.SAMPLE_CONTRACT,
  disclaimer: P.DISCLAIMER,
  demoMode: true,
  limits: { question: 2000, document: 20000 }
};

/* 浏览器端演示分析器（复刻 server 演示路径，含违规拦截） */
const browserLib = `
/* ===== 内置演示引擎（单文件分享版，无后端） ===== */
const SHARE_CONFIG = ${JSON.stringify(config)};
const DEMO_RESULT = (function(){
  const checkBlocked = ${P.checkBlocked.toString()};
  const demoResult = ${P.demoResult.toString()};
  return { checkBlocked, demoResult };
})();
window.__LEGAL_SHARE__ = true;
/* fetch 拦截：把三个后端接口替换为本地演示实现 */
(function(){
  const origFetch = window.fetch.bind(window);
  const jsonResp = (obj) => Promise.resolve(new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  window.fetch = function(url, opts){
    const u = String(url);
    if (u.includes('/api/config')) return jsonResp(SHARE_CONFIG);
    if (u.includes('/api/extract')) return jsonResp({ ok:false, error:'分享版暂不支持 Word 上传，请粘贴文本或载入示例合同' });
    if (u.includes('/api/analyze-stream') || u.includes('/api/analyze')) {
      let req = {};
      try { req = JSON.parse(opts && opts.body || '{}'); } catch(_) {}
      const mode = req.mode === 'document' ? 'document' : 'qa';
      const scenario = SHARE_CONFIG.scenarios.some(s=>s.id===req.scenario) ? req.scenario : 'general';
      const content = String(req.content || '').trim();
      if (!content) return jsonResp({ ok:false, error: mode==='document' ? '请先粘贴需要解读的文本' : '请先输入您的法律问题' });
      const blocked = DEMO_RESULT.checkBlocked(content);
      if (blocked) return jsonResp({ ok:false, blocked:true, error:'抱歉，您的请求涉及违法或有害信息，本系统无法提供相关解答。如需合法维权帮助，请换一种描述方式，或拨打 12348 公共法律服务热线。' });
      const r = DEMO_RESULT.demoResult(mode, scenario, content);
      const enc = new TextEncoder();
      const steps = [
        { type:'partial', result:{ summary:r.summary } },
        { type:'partial', result:{ summary:r.summary, plain:r.plain } },
        { type:'partial', result:{ summary:r.summary, plain:r.plain, risks:r.risks } },
        { type:'partial', result:{ summary:r.summary, plain:r.plain, risks:r.risks, laws:r.laws } },
        { type:'done', ok:true, source:'demo', mode, scenario, elapsedMs:1500, disclaimer:SHARE_CONFIG.disclaimer, result:r }
      ];
      let i = 0;
      const stream = new ReadableStream({
        pull(controller){
          if (i >= steps.length) { controller.close(); return; }
          const line = JSON.stringify(steps[i++]) + '\\n';
          return new Promise(res => setTimeout(() => { controller.enqueue(enc.encode(line)); res(); }, 300));
        }
      });
      return Promise.resolve(new Response(stream, { status:200, headers:{ 'Content-Type':'application/x-ndjson; charset=utf-8' } }));
    }
    return origFetch(url, opts);
  };
})();
`;

/* 组装单文件：内联 CSS 与 JS，去掉外链引用 */
let out = html
  .replace(/<link rel="stylesheet" href="style\.css">/, () => '<style>\n' + css + '\n</style>')
  .replace(/<script src="app\.js"><\/script>/, () => '<script>\n' + browserLib + '\n' + app + '\n</script>');

/* 分享版角标：标题与徽标注明演示版 */
out = out.replace('<title>法律AI智能解读助手 · 让法律触手可及</title>', '<title>法律AI智能解读助手 · 分享演示版</title>');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');
console.log('构建完成:', OUT);
console.log('文件大小:', (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');
