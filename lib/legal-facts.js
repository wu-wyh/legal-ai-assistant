'use strict';

const SCENARIO_RELATIONSHIP = {
  labor: 'labor',
  housing: 'lease',
  consumer: 'consumer',
  campus: 'labor',
  lending: 'lending',
  general: 'unknown'
};

function has(text, re) {
  return re.test(text);
}

function countTerms(text, terms) {
  return terms.reduce((score, term) => score + (text.includes(term) ? term.length + 1 : 0), 0);
}

function detectRelationship({ mode, content, scenarioId }) {
  const text = String(content || '');
  const scores = {
    labor: countTerms(text, [
      '劳动合同', '用人单位', '劳动者', '工资', '劳动仲裁', '辞退', '开除',
      '试用期', '社保', '加班', '竞业限制', '实习协议', '兼职'
    ]),
    lease: countTerms(text, [
      '租赁合同', '出租人', '承租人', '房东', '租客', '租房', '租金', '押金',
      '退租', '房屋', '维修'
    ]),
    consumer: countTerms(text, [
      '消费者', '商品', '商家', '网购', '直播', '退款', '退货', '假货',
      '虚假宣传', '三倍赔偿', '12315', '卖家', '买了', '购买', '二手'
    ]),
    lending: countTerms(text, [
      '借款合同', '借条', '欠条', '出借人', '借款人', '本金', '利息', 'LPR',
      '逾期', '砍头息'
    ]),
    service: countTerms(text, ['服务合同', '服务费', '服务协议', '委托服务'])
  };

  const scenarioRelationship = SCENARIO_RELATIONSHIP[scenarioId];
  if (scenarioRelationship && scores[scenarioRelationship] !== undefined) {
    scores[scenarioRelationship] += 2;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  return ranked[0][1] >= 3 ? ranked[0][0] : (scenarioRelationship || 'unknown');
}

function detectUserRole(text, relationship) {
  if (has(text, /(我是|我作为).{0,8}(员工|劳动者|职员)|我.{0,20}(入职|上班|工作)|我的工资|我被.{0,8}(辞退|开除)|(?:公司|单位).{0,12}我.{0,12}(工资|劳动报酬|辞退|离职)/)) {
    return 'employee';
  }
  if (has(text, /(我是|我作为).{0,8}(老板|用人单位|公司|人事|HR)|我公司.{0,6}(员工|劳动者)/i)) {
    return 'employer';
  }
  if (has(text, /(我是|我作为).{0,8}(租客|承租人)|我.{0,20}(租房|承租)/)) {
    return 'tenant';
  }
  if (has(text, /(我是|我作为).{0,8}(房东|出租人)|我的房子.{0,6}出租/)) {
    return 'landlord';
  }
  if (has(text, /(我是|我作为).{0,8}(消费者|买家)|我.{0,20}(购买|买下|下单|买了)/)) {
    return 'buyer';
  }
  if (has(text, /(我是|我作为).{0,8}(商家|卖家|经营者)/)) {
    return 'seller';
  }
  if (has(text, /我.{0,8}(向|找).{0,8}借款|我是借款人/)) {
    return 'borrower';
  }
  if (has(text, /我.{0,8}(借给|出借给)|我是出借人/)) {
    return 'lender';
  }
  if (relationship === 'labor') return 'unknown';
  return 'unknown';
}

const INCOMPATIBLE_ROLES = [
  ['employee', 'employer'],
  ['tenant', 'landlord'],
  ['buyer', 'seller'],
  ['borrower', 'lender']
];
const ROLE_LABELS = {
  employee: '劳动者',
  employer: '用人单位',
  tenant: '承租人',
  landlord: '出租人',
  buyer: '买家',
  seller: '经营者',
  borrower: '借款人',
  lender: '出借人'
};

function detectPartyConflicts(text, relationship) {
  const assignments = { 甲方: new Set(), 乙方: new Set() };
  const add = (label, role) => assignments[label].add(role);

  if (has(text, /甲方.{0,8}(为|是|系).{0,4}(出租方|出租人)/)) add('甲方', 'landlord');
  if (has(text, /乙方.{0,8}(为|是|系).{0,4}(承租方|承租人)/)) add('乙方', 'tenant');
  if (has(text, /甲方.{0,8}(为|是|系).{0,4}(承租方|承租人)/)) add('甲方', 'tenant');
  if (has(text, /乙方.{0,8}(为|是|系).{0,4}(出租方|出租人)/)) add('乙方', 'landlord');
  if (has(text, /甲方.{0,8}支付.{0,6}租金/)) add('甲方', 'tenant');
  if (has(text, /乙方.{0,8}支付.{0,6}租金/)) add('乙方', 'tenant');
  if (has(text, /甲方.{0,8}收取.{0,6}租金/)) add('甲方', 'landlord');
  if (has(text, /乙方.{0,8}收取.{0,6}租金/)) add('乙方', 'landlord');

  if (has(text, /(?:甲方向乙方借款|乙方向甲方出借)/)) {
    add('甲方', 'borrower');
    add('乙方', 'lender');
  }
  if (relationship === 'lending' && has(text, /乙方.{0,8}(逾期|还款|偿还借款)/)) add('乙方', 'borrower');
  if (relationship === 'lending' && has(text, /甲方.{0,8}(逾期|还款|偿还借款)/)) add('甲方', 'borrower');
  if (relationship === 'lending' && has(text, /甲方.{0,12}(催收|收取利息|出借款项)/)) add('甲方', 'lender');
  if (relationship === 'lending' && has(text, /乙方.{0,12}(催收|收取利息|出借款项)/)) add('乙方', 'lender');

  if (has(text, /甲方.{0,12}(支付工资|发放工资)/)) add('甲方', 'employer');
  if (has(text, /乙方.{0,12}(提供劳动|接受管理|获得工资)/)) add('乙方', 'employee');
  if (has(text, /甲方.{0,12}(提供劳动|接受管理|获得工资)/)) add('甲方', 'employee');
  if (has(text, /乙方.{0,12}(支付工资|发放工资)/)) add('乙方', 'employer');

  const conflicts = [];
  for (const [label, roles] of Object.entries(assignments)) {
    for (const pair of INCOMPATIBLE_ROLES) {
      if (pair.every((role) => roles.has(role))) {
        conflicts.push({
          code: 'party_role_conflict',
          severity: 'high',
          parties: [label],
          roles: pair,
          message: `${label}同时被描述为${pair.map((role) => ROLE_LABELS[role] || role).join('和')}，合同主体权责存在冲突。`
        });
      }
    }
  }

  if (
    relationship === 'lending' &&
    has(text, /甲方向乙方借款/) &&
    (has(text, /乙方.{0,8}逾期/) || has(text, /甲方.{0,12}催收/))
  ) {
    const exists = conflicts.some((item) => item.code === 'party_role_conflict');
    if (!exists) {
      conflicts.push({
        code: 'party_role_conflict',
        severity: 'high',
        parties: ['甲方', '乙方'],
        roles: ['borrower', 'lender'],
        message: '借款人与出借人的权利义务表述前后不一致。'
      });
    }
  }

  const roleConflicts = conflicts.filter((item) => item.code === 'party_role_conflict');
  if (roleConflicts.length <= 1) return conflicts;
  const parties = [...new Set(roleConflicts.flatMap((item) => item.parties))];
  const roles = [...new Set(roleConflicts.flatMap((item) => item.roles))];
  return [
    {
      code: 'party_role_conflict',
      severity: 'high',
      parties,
      roles,
      message: `${parties.join('、')}之间的${roles.map((role) => ROLE_LABELS[role] || role).join('、')}角色前后冲突，合同主体权责不一致。`
    },
    ...conflicts.filter((item) => item.code !== 'party_role_conflict')
  ];
}

function extractMoney(text) {
  const result = [];
  const re = /(?:人民币)?\s*(\d+(?:\.\d+)?)\s*(万元|元)/g;
  for (const match of text.matchAll(re)) {
    const value = Number(match[1]) * (match[2] === '万元' ? 10000 : 1);
    if (!result.some((item) => item.value === value && item.text === match[0].trim())) {
      result.push({ value, text: match[0].trim() });
    }
  }
  return result;
}

function extractMonths(text) {
  const values = [];
  for (const match of text.matchAll(/(\d+)\s*个月/g)) {
    const value = Number(match[1]);
    if (!values.includes(value)) values.push(value);
  }
  return values;
}

function extractFacts({ mode = 'qa', content = '', scenarioId = 'general', requestedScenario = 'general' }) {
  const text = String(content || '');
  const relationship = detectRelationship({ mode, content: text, scenarioId });
  const behaviors = new Set();
  const claims = new Set();

  const tag = (id, re) => {
    if (re.test(text)) behaviors.add(id);
  };

  tag('wage_arrears', /(拖欠|欠薪|未支付|没发).{0,12}(工资|劳动报酬)|(?:工资|劳动报酬).{0,12}(拖欠|未发|未付)/);
  tag('no_written_contract', /(?:未|没有|没|尚未|一直没|一直未).{0,12}(?:签|签订|订立).{0,8}劳动合同|劳动合同.{0,12}(?:未|没有|没)(?:签|签订|订立)/);
  tag('forced_resignation', /(?:要求|让|劝).{0,8}我.{0,8}(?:主动)?(?:离职|辞职|提交辞职)|主动离职|劝退|逼迫.{0,6}(离职|辞职)|逼我.{0,6}(离职|辞职)|自离/);
  tag('written_dismissal', /(?:公司|单位|用人单位).{0,16}(?:向我|给我)?(?:已经|已|正式)?(?:作出|出具|发出|送达|通知).{0,12}(?:解除|辞退|开除|终止劳动合同)|(?:收到|已收到|拿到).{0,12}(?:解除劳动合同|辞退|开除).{0,6}通知/);
  tag('oral_dismissal', /口头.{0,8}(辞退|解除|开除)|让我.{0,8}(不用来|别来|走人)/);
  tag('employee_resignation', /我(?:已经|已|决定|准备|打算|将要|正式)?(?:提交|提出|签署).{0,10}(?:辞职|离职|辞职申请)|我(?:已经|已)辞职/);
  tag('social_insurance_missing', /(未缴|不缴|不交|没有缴).{0,8}(社保|社会保险)|放弃.{0,8}(社保|社会保险)/);
  tag('noncompete_clause', /竞业限制|竞业禁止|同类行业/);
  tag('noncompete_no_compensation', /竞业.{0,30}(不支付|无需支付|没有).{0,6}补偿|竞业.{0,50}补偿.{0,10}无/);
  tag('overtime_clause', /加班.{0,30}(不计|不支付|不视为加班|书面审批)/);
  tag('unilateral_transfer', /单方.{0,8}(调岗|调整.{0,6}(岗位|工作地点))|工资随岗位调整/);
  tag('social_insurance_waiver', /自愿放弃.{0,10}(社保|社会保险)/);
  tag('blanket_liquidated_damages', /(?:违约金|赔偿).{0,20}(?:[一二三四五六七八九十百千万0-9]+)\s*(?:元|万元)/);
  tag('acknowledgment_clause', /确认.{0,8}已阅读.{0,30}(?:不得|不能).{0,8}(?:异议|提出)|不得以.{0,8}未阅读|已阅读并完全理解/);
  tag('leaving_certificate_refusal', /不(?:给|出具|提供).{0,8}离职证明|拒绝.{0,8}离职证明|不出具.{0,10}(?:解除|终止).{0,6}证明/);

  tag('sale_during_lease', /(合同期内|租赁期间).{0,20}(卖房|出售|出卖)|(?:卖房|出售).{0,12}(合同期内|租赁期间)/);
  tag('landlord_forced_move', /(房东|出租人).{0,20}(要求|通知).{0,10}(搬走|搬离|腾房)/);
  tag('deposit_withheld', /押金.{0,12}(不退|扣|拒绝返还|没收)|(?:不退|扣除|没收).{0,8}押金/);
  tag('repair_failure', /(漏水|损坏|维修).{0,20}(未修|不修|拒绝维修|一直未)/);
  tag('inspection_clause', /随时.{0,8}(进入|检查).{0,20}(不得拒绝|无需同意)/);
  tag('lease_active', /(租期|合同).{0,10}(未到期|一年|期内)|已.{0,4}居住.{0,8}(\d+|[一二三四五六七八九十]+).{0,2}个月/);

  tag('merchant_seller', /(?:商家|经营者|销售者).{0,12}(销售|出售|发货|退款|退货|赔偿|收款|只愿|同意)|实际(?:商家|销售者|经营者)|销售方(?:是|为)/);
  tag('false_description', /(全原装|无维修|正品|全新).{0,30}(不符|实际|检测)|虚假宣传|欺诈/);
  tag('platform_involved', /平台/);
  tag('livestream_involved', /直播|主播/);
  tag('partial_return_only', /只愿退货|仅同意退货|不接受赔偿|只退不赔/);
  tag('wants_triple_damages', /退一赔三|三倍赔偿|三倍/);

  tag('cut_head_interest', /(?:预先|直接|先).{0,10}(扣除|扣).{0,12}(服务费|利息|手续费)|砍头息/);
  tag('interest_clause', /利息|利率/);
  tag('overdue_penalty', /逾期.{0,12}(违约金|罚息)|每日.{0,10}[0-9.]+%/);
  tag('aggressive_collection', /上门.{0,20}(催收|要债)|联系亲友|公开信息|骚扰|威胁/);
  tag('jurisdiction_clause', /管辖|由.{0,12}(法院|机构).{0,12}处理/);

  if (behaviors.has('wage_arrears')) claims.add('unpaid_wages');
  if (behaviors.has('no_written_contract')) claims.add('double_wage');
  if (behaviors.has('social_insurance_missing') || behaviors.has('social_insurance_waiver')) claims.add('social_insurance');
  if (behaviors.has('noncompete_clause')) claims.add('noncompete');
  if (/赔偿金|违法解除|2N/i.test(text)) claims.add('illegal_dismissal_2n');
  if (/经济补偿|被迫离职|第38条|第三十八条/.test(text)) claims.add('economic_compensation_n');
  if (behaviors.has('deposit_withheld')) claims.add('deposit_return');
  if (behaviors.has('repair_failure')) claims.add('repair_cost');
  if (behaviorHasClaim(text, /退一赔三|三倍赔偿|三倍/)) claims.add('consumer_triple_damages');
  if (relationship === 'consumer' && /退货|退款/.test(text)) claims.add('refund');
  if (relationship === 'lending') {
    if (behaviors.has('cut_head_interest')) claims.add('loan_principal');
    if (behaviors.has('interest_clause')) claims.add('loan_interest');
  }

  const partyConflicts = detectPartyConflicts(text, relationship);
  const ambiguities = [...partyConflicts];
  const userRole = detectUserRole(text, relationship);
  if (mode === 'document' && /甲方|乙方/.test(text) && userRole === 'unknown') {
    ambiguities.push({
      code: 'user_role_unknown',
      severity: 'high',
      message: '合同没有说明你是甲方还是乙方，系统不会替你假定合同身份。'
    });
  }
  if (relationship === 'unknown') {
    ambiguities.push({
      code: 'relationship_unknown',
      severity: 'medium',
      message: '尚无法可靠识别法律关系，需要补充交易背景和双方身份。'
    });
  }

  return {
    mode,
    relationship,
    userRole,
    userRoleExplicit: userRole !== 'unknown',
    behaviors: [...behaviors],
    claims: [...claims],
    ambiguities,
    money: extractMoney(text),
    months: extractMonths(text),
    hasPartyLabels: /甲方|乙方/.test(text),
    evidence: [
      /流水|转账/.test(text) ? 'payment_records' : null,
      /聊天|微信|短信|邮件/.test(text) ? 'messages' : null,
      /考勤|打卡/.test(text) ? 'attendance_records' : null,
      /检测报告|官方检测|售后检测/.test(text) ? 'inspection_report' : null,
      /合同|协议|借条|欠条/.test(text) ? 'written_instrument' : null
    ].filter(Boolean),
    requestedScenario,
    scenarioId
  };
}

function behaviorHasClaim(text, re) {
  return re.test(text);
}

module.exports = {
  detectRelationship,
  detectPartyConflicts,
  extractFacts
};
