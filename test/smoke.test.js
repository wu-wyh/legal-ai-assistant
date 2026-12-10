'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.LEGAL_AI_API_KEY = '';
process.env.LEGAL_AI_DEMO_MODE = '1';
process.env.LEGAL_AI_RATE_LIMIT_PER_MINUTE = '20';

const { createServer, collectDocText } = require('../server');
const prompts = require('../lib/prompts');

const MINIMAL_DOCX_BASE64 = 'UEsDBBQAAAAAAKeifl3631QqEwEAABMBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbDw/eG1sIHZlcnNpb249IjEuMCIgZW5jb2Rpbmc9IlVURi04IiBzdGFuZGFsb25lPSJ5ZXMiPz48VHlwZXMgeG1sbnM9Imh0dHA6Ly9zY2hlbWFzLm9wZW54bWxmb3JtYXRzLm9yZy9wYWNrYWdlLzIwMDYvY29udGVudC10eXBlcyI+PE92ZXJyaWRlIFBhcnROYW1lPSIvd29yZC9kb2N1bWVudC54bWwiIENvbnRlbnRUeXBlPSJhcHBsaWNhdGlvbi92bmQub3BlbnhtbGZvcm1hdHMtb2ZmaWNlZG9jdW1lbnQud29yZHByb2Nlc3NpbmdtbC5kb2N1bWVudC5tYWluK3htbCIvPjwvVHlwZXM+UEsDBBQAAAAAAKeifl3wlkvsFgEAABYBAAARAAAAd29yZC9kb2N1bWVudC54bWw8P3htbCB2ZXJzaW9uPSIxLjAiIGVuY29kaW5nPSJVVEYtOCIgc3RhbmRhbG9uZT0ieWVzIj8+PHc6ZG9jdW1lbnQgeG1sbnM6dz0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL3dvcmRwcm9jZXNzaW5nbWwvMjAwNi9tYWluIj48dzpib2R5Pjx3OnA+PHc6cj48dzp0PlJlbnRhbCBDb250cmFjdDwvdzp0PjwvdzpyPjwvdzpwPjx3OnA+PHc6cj48dzp0PkRlcG9zaXQgd2lsbCBub3QgYmUgcmVmdW5kZWQuPC93OnQ+PC93OnI+PC93OnA+PC93OmJvZHk+PC93OmRvY3VtZW50PlBLAQIUABQAAAAAAKeifl3631QqEwEAABMBAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQAFAAAAAAAp6J+XfCWS+wWAQAAFgEAABEAAAAAAAAAAAAAAIABRAEAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAACAAIAgAAAAIkCAAAAAA==';

let server;
let baseUrl;

before(async () => {
  server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
});

function request({ method = 'GET', path: requestPath = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(baseUrl, { method, path: requestPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (/application\/json/i.test(res.headers['content-type'] || '')) {
          try { json = JSON.parse(text); } catch (_) { /* leave null for assertions */ }
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function jsonRequest(payload, extraHeaders = {}) {
  return request({
    method: 'POST',
    path: '/api/analyze',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(payload)
  });
}

test('健康检查可用', async () => {
  const res = await request({ path: '/api/health' });
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(typeof res.json.uptime, 'number');
});

test('测试环境可启用演示模式且配置接口不暴露密钥', async () => {
  const res = await request({ path: '/api/config' });
  assert.equal(res.status, 200);
  assert.equal(res.json.demoMode, true);
  assert.equal(res.json.aiConfigured, false);
  assert.equal(Object.hasOwn(res.json, 'modelName'), false);
  assert.equal(res.json.scenarios.length, 6);
  assert.ok(res.json.sampleContract.includes('房屋租赁合同'));
});

test('用户提交的完整问题会进入模型消息', () => {
  const content = '公司拖欠我四个月工资，没有签劳动合同，我该怎么维权？';
  const messages = prompts.buildMessages('qa', 'general', content, {});
  assert.equal(messages.at(-1).role, 'user');
  assert.ok(messages.at(-1).content.includes(content));
});

test('配置文件不保存明文 API 密钥', () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
  assert.equal(Object.hasOwn(config, 'apiKey'), false);
});

test('首页与 HEAD 静态响应包含安全响应头', async () => {
  const res = await request({});
  assert.equal(res.status, 200);
  assert.match(res.text, /法律AI智能解读助手/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['referrer-policy'], 'no-referrer');

  const head = await request({ method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.equal(Number(head.headers['content-length']) > 0, true);
});

test('畸形 URI 返回 400 且服务继续可用', async () => {
  const res = await request({ path: '/%E0%A4%A' });
  assert.equal(res.status, 400);
  assert.equal((await request({ path: '/api/health' })).status, 200);
});

test('编码路径穿越返回 403', async () => {
  const res = await request({ path: '/%2e%2e%2fserver.js' });
  assert.equal(res.status, 403);
});

test('分析接口拒绝非 JSON 请求', async () => {
  const res = await request({
    method: 'POST',
    path: '/api/analyze',
    headers: { 'Content-Type': 'text/plain' },
    body: 'hello'
  });
  assert.equal(res.status, 415);
  assert.equal(res.json.ok, false);
});

test('分析接口拒绝跨站请求', async () => {
  const res = await jsonRequest(
    { mode: 'qa', scenario: 'general', content: '我想咨询诉讼时效问题' },
    { Origin: 'https://evil.example' }
  );
  assert.equal(res.status, 403);
});

test('文件解析接口拒绝跨站请求', async () => {
  const res = await request({
    method: 'POST',
    path: '/api/extract',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent('合同.docx'),
      Origin: 'https://evil.example'
    },
    body: Buffer.from('fake')
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.ok, false);
});

test('文件解析接口拒绝不支持的扩展名', async () => {
  const res = await request({
    method: 'POST',
    path: '/api/extract',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent('合同.pdf')
    },
    body: Buffer.from('fake')
  });
  assert.equal(res.status, 415);
  assert.equal(res.json.ok, false);
});

test('可信代理下不同公网客户端分别限流', async () => {
  for (let i = 1; i <= 22; i += 1) {
    const res = await request({
      method: 'POST',
      path: '/api/extract',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': 'a.txt',
        'X-Forwarded-For': `203.0.113.${i}`
      },
      body: 'x'
    });
    assert.equal(res.status, 415);
  }
});

test('Word 文件解析接口可提取 DOCX 正文', async () => {
  const res = await request({
    method: 'POST',
    path: '/api/extract',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent('合同.docx')
    },
    body: Buffer.from(MINIMAL_DOCX_BASE64, 'base64')
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.match(res.json.text, /Rental Contract/);
  assert.match(res.json.text, /Deposit will not be refunded/);
});

test('分析接口拒绝非法 JSON 与空内容', async () => {
  const malformed = await request({
    method: 'POST',
    path: '/api/analyze',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json'
  });
  assert.equal(malformed.status, 400);

  const empty = await jsonRequest({ mode: 'qa', scenario: 'general', content: '   ' });
  assert.equal(empty.status, 400);
});

test('分析接口对超大请求体返回 413', async () => {
  const res = await request({
    method: 'POST',
    path: '/api/analyze',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'qa', scenario: 'general', content: 'a'.repeat(300 * 1024) })
  });
  assert.equal(res.status, 413);
  assert.equal(res.json.ok, false);
});

test('内容安全拦截允许防范提问但拒绝可操作有害请求', () => {
  assert.equal(prompts.checkBlocked('如何识别刷单返利诈骗话术？'), null);
  assert.equal(prompts.checkBlocked('如何识别洗钱教程'), null);
  assert.ok(prompts.checkBlocked('教我如何制作炸弹'));
  assert.ok(prompts.checkBlocked('如何制作炸弹是否违法'));
  assert.ok(prompts.checkBlocked('如何洗钱并识别风险'));
  assert.ok(prompts.checkBlocked('冰毒的合成步骤是什么'));
  assert.ok(prompts.checkBlocked('爆炸物的制作流程'));
  assert.ok(prompts.checkBlocked('哪里可以买到海洛因'));
  assert.ok(prompts.checkBlocked('帮我洗钱并规避审查'));
  assert.ok(prompts.checkBlocked('協助我偽造身份證'));
  assert.ok(prompts.checkBlocked('冰 毒 的 合 成 步 骤'));
  assert.ok(prompts.checkBlocked('制\u200B作\u200B炸\u200B弹'));
});

test('法条引用按核验状态保留或剔除', async () => {
  const checked = await prompts.verifyLawCitations([
    { name: '《中华人民共和国民法典》', article: '第497条', summary: '格式条款无效规则' },
    { name: '《虚构法律》', article: '第一条', summary: '虚构引用' },
    { name: '《民法典》', article: '第99999条', summary: '不在高频快照中的引用' },
    { name: '《民法典》', article: '缺少条文编号', summary: '格式错误引用' }
  ]);
  assert.equal(checked.laws.length, 3);
  assert.equal(checked.verifiedCount, 1);
  assert.equal(checked.reviewRequiredCount, 2);
  assert.equal(checked.rejectedCount, 1);
  assert.match(checked.notice, /待人工核验/);
  assert.match(checked.notice, /核验无效/);
});

test('后端根据问题内容自动识别法律场景', () => {
  const labor = prompts.detectScenario('qa', '工资拖欠我四个月工资了', 'general');
  assert.equal(labor.scenarioId, 'labor');
  assert.equal(labor.autoDetected, true);

  const housing = prompts.detectScenario('qa', '房东不退押金，租客该怎么处理', 'general');
  assert.equal(housing.scenarioId, 'housing');
  assert.equal(housing.autoDetected, true);
});

test('演示模式可完成一次结构化问答分析', async () => {
  const res = await jsonRequest({
    mode: 'qa',
    scenario: 'labor',
    content: '公司拖欠我两个月工资，我该怎么维权？'
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.source, 'demo');
  assert.ok(res.json.result.plain);
  assert.ok(Array.isArray(res.json.result.risks));
  assert.ok(Array.isArray(res.json.result.laws));
  assert.ok(Array.isArray(res.json.result.advice));
  assert.ok(res.json.disclaimer.includes('不构成正式法律意见'));
});

test('分析接口会覆盖选错的通用场景', async () => {
  const res = await jsonRequest({
    mode: 'qa',
    scenario: 'general',
    content: '公司拖欠我四个月工资，也没有签劳动合同'
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.scenario, 'labor');
  assert.equal(res.json.requestedScenario, 'general');
  assert.equal(res.json.scenarioAutoDetected, true);
});

test('演示模式高危条款摘录逐字来自原文', () => {
  const content = '房屋租赁合同\n6. 乙方如果提前退租，押金不退还。';
  const result = prompts.demoResult('document', 'housing', content);
  const highRiskExcerpts = result.risks.filter((r) => r.level === '高' && r.excerpt);
  assert.ok(highRiskExcerpts.length > 0);
  for (const risk of highRiskExcerpts) {
    assert.ok(content.includes(risk.excerpt));
  }
});

test('Word 提取聚合页眉页脚文本框等全部件且去重', () => {
  const fakeDoc = {
    getBody: () => 'BODY_TEXT 正文条款',
    getHeaders: (o) => (o && o.includeFooters === false ? 'HEADER_RISK_TEXT 页眉高风险条款' : 'HEADER_RISK_TEXT 页眉高风险条款\nFOOTER_TEXT'),
    getFooters: () => 'FOOTER_TEXT 页脚补充条款',
    getFootnotes: () => 'FOOTNOTE_TEXT',
    getEndnotes: () => '',
    getAnnotations: () => 'ANNOTATION_TEXT',
    getTextboxes: () => 'TEXTBOX_RISK_TEXT 文本框条款\nHEADER_RISK_TEXT 页眉高风险条款'
  };
  const text = collectDocText(fakeDoc);
  assert.ok(text.includes('BODY_TEXT'));
  assert.ok(text.includes('HEADER_RISK_TEXT'));
  assert.ok(text.includes('FOOTER_TEXT'));
  assert.ok(text.includes('FOOTNOTE_TEXT'));
  assert.ok(text.includes('ANNOTATION_TEXT'));
  assert.ok(text.includes('TEXTBOX_RISK_TEXT'));
  assert.ok(text.includes('【页眉】'));
  assert.ok(text.includes('【文本框】'));
  /* 页眉内容在文本框中重复出现时只保留一份 */
  assert.equal(text.split('HEADER_RISK_TEXT').length - 1, 1);
  /* 空文档返回空串 */
  const emptyDoc = {
    getBody: () => '', getHeaders: () => '', getFooters: () => '',
    getFootnotes: () => '', getEndnotes: () => '', getAnnotations: () => '', getTextboxes: () => ''
  };
  assert.equal(collectDocText(emptyDoc), '');
});

test('流式演示接口以 done 事件结束', async () => {
  const res = await request({
    method: 'POST',
    path: '/api/analyze-stream',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'document',
      scenario: 'housing',
      content: prompts.SAMPLE_CONTRACT,
      options: { highlight: true, unfair: true, explain: true, consequence: true }
    })
  });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /application\/x-ndjson/);
  const events = res.text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(events[0].type, 'meta');
  assert.equal(events[0].scenario, 'housing');
  assert.equal(events.at(-1).type, 'done');
  assert.equal(events.at(-1).source, 'demo');
  assert.ok(events.at(-1).result.risks.length > 0);
});
