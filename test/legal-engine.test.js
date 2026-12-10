'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { extractFacts } = require('../lib/legal-facts');
const { evaluateCase, STATUS } = require('../lib/legal-rules');
const { finalizeResult } = require('../lib/legal-orchestrator');
const { verifyLawCitations } = require('../lib/legal-registry');

function assess(mode, content, scenarioId = 'general') {
  const facts = extractFacts({ mode, content, scenarioId, requestedScenario: scenarioId });
  return { facts, result: evaluateCase(facts, { mode, content }) };
}

test('只有劝退事实时阻断2N并保留N分支', () => {
  const content = '我在北京一家公司已经工作14个月，公司一直没和我签书面劳动合同，工资每月发到银行卡。最近公司拖欠我3个月工资，共36000元，还有考勤截图、工作群聊天和工资流水。公司领导只是口头让我主动提交辞职，说否则不给我离职证明；目前没有给我书面解除通知，我还在正常上班。如果我自己提交辞职，还能要求2N赔偿吗？';
  const { facts, result } = assess('qa', content, 'labor');
  const claim2N = result.claims.find((item) => item.id === 'illegal_dismissal_2n');
  const claimN = result.claims.find((item) => item.id === 'economic_compensation_n');
  assert.ok(facts.behaviors.includes('no_written_contract'));
  assert.ok(facts.behaviors.includes('forced_resignation'));
  assert.ok(!facts.behaviors.includes('written_dismissal'));
  assert.ok(!facts.behaviors.includes('employee_resignation'));
  assert.equal(claim2N.status, STATUS.BLOCKED);
  assert.equal(claimN.status, STATUS.CONDITIONAL);
  assert.match(result.summary, /不能直接确认2N/);
  assert.ok(result.confirmationQuestions.some((item) => item.includes('书面解除通知')));
  assert.ok(result.advice.some((item) => item.includes('不要先提交主动辞职申请')));
});

test('有明确解除和违法理由时才允许2N进入条件成立分支', () => {
  const { result } = assess('qa', '公司因为我举报违法加班，向我出具书面解除劳动合同通知。', 'labor');
  const claim2N = result.claims.find((item) => item.id === 'illegal_dismissal_2n');
  assert.equal(claim2N.status, STATUS.POTENTIAL);
});

test('社保补缴路由到行政渠道而非单纯劳动仲裁', () => {
  const { result } = assess('qa', '公司未依法缴纳社保，还让我签自愿放弃社保协议。', 'labor');
  const social = result.claims.find((item) => item.id === 'social_insurance');
  assert.equal(social.status, STATUS.CONDITIONAL);
  assert.ok(social.channels.some((item) => item.name.includes('社会保险费征收机构')));
  assert.ok(social.channels.some((item) => item.name.includes('劳动保障监察')));
  assert.ok(!social.channels.some((item) => item.name.includes('仲裁')));
});

test('竞业限制无补偿不直接推定全部条款无效', () => {
  const { result } = assess('document', '劳动合同约定：乙方离职后一年内不得从事同类行业，甲方无需支付竞业限制补偿。', 'labor');
  const noncompete = result.claims.find((item) => item.id === 'noncompete');
  assert.equal(noncompete.status, STATUS.CONDITIONAL);
  assert.match(noncompete.summary, /不等于.*当然.*无效/);
  assert.ok(result.advice.some((item) => item.includes('主张补偿或依法请求解除')));
});

test('劳动合同规则覆盖调岗、加班、社保、竞业、违约金和概括确认', async () => {
  const content = `劳动合同补充协议
甲方：公司
乙方：员工
第一条 甲方可单方调整乙方岗位、地点和工资。
第二条 加班未经审批不视为加班，也不支付加班费。
第三条 乙方自愿放弃社保。
第四条 乙方离职后一年内不得从事同类行业，甲方无需支付竞业限制补偿。
第五条 乙方违反任何条款均支付违约金50000元。
第六条 乙方确认已阅读并完全理解，不得提出异议。`;
  const facts = extractFacts({ mode: 'document', content, scenarioId: 'labor', requestedScenario: 'labor' });
  const assessment = evaluateCase(facts, { mode: 'document', content });
  const finalized = await finalizeResult({
    summary: '测试',
    plain: '客观条款摘录。',
    risks: [],
    laws: [],
    advice: ['模型自由方案'],
    ambiguities: []
  }, { facts, mode: 'document', content });
  assert.ok(finalized.advice.some((item) => item.includes('双方协商一致')));
  assert.ok(finalized.advice.some((item) => item.includes('事后补录')));
  assert.ok(finalized.advice.some((item) => item.includes('社保费征收机构')));
  assert.ok(finalized.advice.some((item) => item.includes('竞业限制')));
  assert.ok(finalized.advice.some((item) => item.includes('概括约定')));
  assert.ok(finalized.advice.some((item) => item.includes('单独确认')));
  assert.ok(!finalized.channels.some((item) => item.name === '劳动人事争议仲裁委员会' && item.purpose.includes('工资')));
  const articles = finalized.laws.map((item) => item.article).join(',');
  for (const article of ['第二十三条', '第二十五条', '第二十六条', '第三十五条']) assert.ok(articles.includes(article));
  assert.ok(articles.includes('第四十四条'));
});

test('退货或退款不推定放弃其他消费者权利', () => {
  const { result } = assess('qa', '商家只同意退货但不赔偿，主播承诺全原装，官方检测显示屏幕被更换。', 'consumer');
  assert.ok(result.advice.some((item) => item.includes('不当然等于放弃')));
});

test('无法确认经营者身份时不直接套用三倍赔偿', () => {
  const { result } = assess('qa', '我在闲鱼向个人卖家买了一部二手手机，对方说全原装，检测后发现换过屏幕。', 'consumer');
  const triple = result.claims.find((item) => item.id === 'consumer_triple_damages');
  assert.equal(triple.status, STATUS.BLOCKED);
  assert.match(triple.summary, /不能直接套用消费者三倍赔偿/);
});

test('消费退货风险不得推定放弃赔偿，并补全真实法条', async () => {
  const content = '直播间主播承诺全原装无维修，检测发现屏幕和电池更换。商家只同意退货退款，平台没有提供商家真实名称和联系方式。';
  const facts = extractFacts({ mode: 'qa', content, scenarioId: 'consumer', requestedScenario: 'consumer' });
  const finalized = await finalizeResult({
    summary: '测试',
    plain: '客观事实。',
    risks: [{
      clause: '商家仅同意退货退款',
      level: '中',
      reason: '接受退货退款可能使您放弃主张惩罚性赔偿的权利。'
    }],
    laws: [],
    advice: [],
    ambiguities: []
  }, { facts, mode: 'qa', content });
  assert.equal(finalized.riskConclusionSuppressed, true);
  assert.doesNotMatch(finalized.risks[0].reason, /接受退货退款可能使您放弃/);
  assert.match(finalized.risks[0].reason, /不当然导致放弃/);
  const articleText = finalized.laws.map((item) => item.article).join(',');
  assert.ok(articleText.includes('第二十七条'));
  assert.ok(articleText.includes('第三十八条'));
  assert.ok(articleText.includes('第一百四十八条'));
  assert.ok(articleText.includes('第四十四条'));
  assert.ok(finalized.laws.filter((item) => ['第二十七条', '第四十四条', '第一百四十八条'].includes(item.article))
    .every((item) => item.verification.status === 'verified'));
});

test('合同主体冲突时禁止替用户假定身份', () => {
  const content = '借款合同：甲方向乙方借款100000元。乙方逾期10日后，甲方有权通过公开信息催收。实际转账95000元。';
  const { facts, result } = assess('document', content, 'lending');
  assert.equal(facts.userRole, 'unknown');
  assert.ok(facts.ambiguities.some((item) => item.code === 'party_role_conflict'));
  assert.ok(result.confirmationQuestions.some((item) => item.includes('甲方还是乙方')));
  assert.ok(result.claims.filter((item) => item.id === 'loan_principal').every((item) => item.status === STATUS.BLOCKED));
});

test('租赁存续期间不把押金直接认定为已经到期应退', () => {
  const { result } = assess('qa', '我租的房子合同还没到期，房东卖房后要求我30天内搬走，并说不退押金。', 'housing');
  const deposit = result.claims.find((item) => item.id === 'deposit_return');
  assert.equal(deposit.status, STATUS.CONDITIONAL);
  assert.ok(result.confirmationQuestions.some((item) => item.includes('是否已经解除或到期')));
});

test('输出由规则引擎生成而不采用模型自由方案', () => {
  const { result } = assess('qa', '公司拖欠工资并要求我主动离职。', 'labor');
  assert.equal(result.requiresHumanReview, true);
  assert.ok(result.claims.length > 0);
  assert.ok(result.advice.length > 0);
  assert.equal(typeof result.summary, 'string');
});

test('模型即使返回方案也会被规则引擎覆盖', async () => {
  const content = '公司拖欠工资并要求我主动离职，我想主张2N。';
  const facts = extractFacts({ mode: 'qa', content, scenarioId: 'labor', requestedScenario: 'labor' });
  const modelResult = {
    summary: '可以直接主张2N',
    plain: '公司目前只要求你主动离职，尚未出具书面解除通知。根据情况，你可以主张2N并要求劳动仲裁。',
    risks: [],
    laws: [
      { name: '《中华人民共和国劳动合同法》', article: '第八十七条', summary: '违法解除时适用2N。' }
    ],
    ambiguities: [],
    advice: ['立即申请仲裁并主张2N']
  };
  const finalized = await finalizeResult(modelResult, { facts, mode: 'qa', content });
  assert.ok(!finalized.advice.some((item) => item.includes('立即申请仲裁并主张2N')));
  assert.ok(finalized.warnings.some((item) => item.includes('不能把违法解除赔偿金2N')));
  assert.equal(finalized.modelConclusionSuppressed, true);
  assert.match(finalized.plain, /尚未出具书面解除通知/);
  assert.doesNotMatch(finalized.plain, /你可以主张2N/);
  assert.equal(finalized.laws[0].applicability.status, STATUS.BLOCKED);
  assert.equal(finalized.laws[0].applicability.label, '当前要件不足');
  assert.equal(finalized.requiresHumanReview, true);
});

test('外部权威核验服务可区分有效与无效引用', async () => {
  const verifier = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body);
      const valid = payload.lawName.includes('个人信息保护法') && payload.article.includes('第六十九条');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ valid, current: valid, source: 'test-authority' }));
    });
  });
  await new Promise((resolve, reject) => {
    verifier.once('error', reject);
    verifier.listen(0, '127.0.0.1', resolve);
  });
  const oldEndpoint = process.env.LEGAL_VERIFICATION_URL;
  process.env.LEGAL_VERIFICATION_URL = `http://127.0.0.1:${verifier.address().port}/verify`;
  try {
    const checked = await verifyLawCitations([
      { name: '《个人信息保护法》', article: '第六十九条', summary: '测试引用' },
      { name: '《虚构法律》', article: '第一条', summary: '测试无效引用' }
    ]);
    assert.equal(checked.laws.length, 1);
    assert.equal(checked.rejectedCount, 1);
    assert.equal(checked.laws[0].verification.status, 'verified');
  }
  finally {
    if (oldEndpoint === undefined) delete process.env.LEGAL_VERIFICATION_URL;
    else process.env.LEGAL_VERIFICATION_URL = oldEndpoint;
    await new Promise((resolve) => verifier.close(resolve));
  }
});
