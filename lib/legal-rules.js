'use strict';

const { channelsFor } = require('./legal-channels');

const STATUS = {
  POTENTIAL: 'potential',
  CONDITIONAL: 'conditional',
  BLOCKED: 'blocked',
  NOT_CURRENT: 'not_current'
};

function requirement(label, status, detail) {
  return { label, status, detail };
}

function claim(id, label, status, summary, requirements, channelKeys) {
  return {
    id,
    label,
    status,
    summary,
    requirements,
    channels: channelsFor(channelKeys)
  };
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

function has(facts, behavior) {
  return facts.behaviors.includes(behavior);
}

function evaluateLabor(facts, mode, content) {
  const claims = [];
  const advice = [];
  const questions = [];
  const warnings = [];
  const employeeKnown = facts.userRole === 'employee';
  const employerKnown = facts.userRole === 'employer';

  if (has(facts, 'wage_arrears')) {
    claims.push(claim(
      'unpaid_wages',
      '追索拖欠工资',
      employeeKnown ? STATUS.POTENTIAL : STATUS.CONDITIONAL,
      '已有欠薪事实描述；可先投诉并同步准备劳动仲裁，但应核对金额、期间和劳动关系证据。',
      [
        requirement('存在劳动关系', employeeKnown ? 'satisfied' : 'unknown', '需以用工、管理、工资支付等证据确认'),
        requirement('存在未足额支付劳动报酬事实', 'satisfied', '仍需用工资流水、考勤和欠薪明细固定具体金额')
      ],
      ['labor_wage']
    ));
    advice.push('先制作欠薪明细，按月份列明应发、实发和差额，并备份工资流水、考勤及工作沟通记录。');
    advice.push('可向劳动保障监察投诉，同时评估劳动仲裁；两条渠道不能替代必要的证据准备。');
  }

  if (has(facts, 'no_written_contract')) {
    const months = facts.months.length ? Math.max(...facts.months) : null;
    claims.push(claim(
      'double_wage',
      '未签书面劳动合同二倍工资',
      STATUS.CONDITIONAL,
      '可能涉及二倍工资差额，但须核对起算月份、最多十一个月上限和仲裁时效。',
      [
        requirement('存在劳动关系', employeeKnown ? 'satisfied' : 'unknown', '需证明实际用工'),
        requirement('超过一个月未订立书面劳动合同', 'satisfied', '文本明确描述了未签书面合同'),
        requirement('在仲裁时效范围内', 'unknown', months ? `文本提到 ${months} 个月，仍需结合入职、应发工资和申请日期逐月计算` : '缺少入职和申请日期')
      ],
      ['labor_wage']
    ));
    advice.push('二倍工资差额通常按月计算并受仲裁时效影响，应尽快核对入职日期，不能只按工作年限粗略估算。');
  }

  if (has(facts, 'written_dismissal') || has(facts, 'oral_dismissal') || has(facts, 'forced_resignation')) {
    const formalTermination = has(facts, 'written_dismissal') || has(facts, 'oral_dismissal');
    const unlawfulReasonKnown = /(怀孕|产假|工伤|拒绝违法|举报|维权|歧视).{0,20}(辞退|解除|开除)|(?:辞退|解除|开除).{0,20}(怀孕|产假|工伤|拒绝违法|举报|维权|歧视)/.test(content);
    let status = STATUS.BLOCKED;
    let summary = '现有事实只能显示公司要求或劝说离职，不能直接认定已经发生违法解除。';
    if (formalTermination && unlawfulReasonKnown) {
      status = STATUS.POTENTIAL;
      summary = '文本显示已有解除行为且解除理由存在明显违法风险；仍应以解除通知和证据核验为准。';
    } else if (formalTermination) {
      status = STATUS.CONDITIONAL;
      summary = '已有解除劳动关系的迹象，但解除理由、送达方式或证据尚不完整，暂不能直接确定2N。';
    }
    claims.push(claim(
      'illegal_dismissal_2n',
      '违法解除赔偿金（2N）',
      status,
      summary,
      [
        requirement('双方存在劳动关系', employeeKnown ? 'satisfied' : 'unknown', '需以用工证据确认'),
        requirement('用人单位已作出明确解除意思表示', formalTermination ? 'satisfied' : 'not_satisfied', formalTermination ? '需保存通知、录音或送达凭证' : '要求主动离职、劝退本身不等于解除已经发生'),
        requirement('解除理由或程序违法', unlawfulReasonKnown ? 'satisfied' : 'unknown', '需审查解除通知载明的理由和程序')
      ],
      ['labor_termination']
    ));
    if (!formalTermination) {
      questions.push('公司是否已经出具书面解除通知，或者明确通知你从某日开始不用上班？你目前是否仍在正常上班？');
      advice.push('不要先提交主动辞职申请；要求公司书面说明是否解除、解除日期和解除理由，并保留录音、聊天和送达证据。');
      warnings.push('在明确解除行为发生前，不能把违法解除赔偿金2N作为已经成立的请求。');
    } else {
      advice.push('先核对解除通知载明的理由、作出主体、日期和送达方式；解除性质未核清前，不同时并列主张N和2N。');
    }
  }

  if (has(facts, 'employee_resignation') || has(facts, 'forced_resignation') || facts.claims.includes('economic_compensation_n')) {
    claims.push(claim(
      'economic_compensation_n',
      '劳动者依法解除后的经济补偿（N）',
      STATUS.CONDITIONAL,
      '若劳动者因欠薪或未依法缴社保，以法定理由书面解除劳动合同，可能进入经济补偿N分支。',
      [
        requirement('存在劳动关系', employeeKnown ? 'satisfied' : 'unknown', '需确认用工关系'),
        requirement('存在法定解除事由', has(facts, 'wage_arrears') || has(facts, 'social_insurance_missing') ? 'satisfied' : 'unknown', '欠薪或未依法缴纳社保可能构成法定事由'),
        requirement('劳动者依法作出解除并送达通知', 'unknown', '应在解除通知中明确写明法定理由并留存送达证据')
      ],
      ['labor_termination']
    ));
  }

  if (has(facts, 'social_insurance_missing') || has(facts, 'social_insurance_waiver')) {
    claims.push(claim(
      'social_insurance',
      '社会保险补缴',
      STATUS.CONDITIONAL,
      '补缴社保原则上属于行政征收和监察事项，不宜把劳动仲裁作为唯一渠道。',
      [
        requirement('存在劳动关系', employeeKnown ? 'satisfied' : 'unknown', '需证明实际用工'),
        requirement('用人单位未依法参保缴费', 'satisfied', '文本显示未缴或约定放弃'),
        requirement('补缴期间和金额可核算', 'unknown', '需向社保经办机构核查缴费记录')
      ],
      ['social_insurance']
    ));
    advice.push('社保补缴优先向社保费征收机构和劳动保障监察投诉，单纯“要求补缴社保”的请求未必由劳动仲裁受理。');
  }

  if (has(facts, 'noncompete_clause') || has(facts, 'noncompete_no_compensation')) {
    claims.push(claim(
      'noncompete',
      '竞业限制补偿与义务范围',
      STATUS.CONDITIONAL,
      '无补偿约定不等于竞业限制条款当然完全无效；还要判断岗位是否属于可约定对象、是否实际履行以及欠付补偿时长。',
      [
        requirement('劳动者属于可约定竞业限制的人员', 'unknown', '需核对是否接触商业秘密或保密信息'),
        requirement('存在竞业限制约定', 'satisfied', '文本已出现竞业限制条款'),
        requirement('用人单位支付或欠付补偿', has(facts, 'noncompete_no_compensation') ? 'not_satisfied' : 'unknown', '需核对离职后是否按月支付补偿')
      ],
      ['noncompete']
    ));
    advice.push('竞业限制问题应先核对岗位、保密范围、期限和补偿支付记录；可主张补偿或依法请求解除，但不能仅凭“没有补偿”概括认定全部条款无效。');
  }

  if (has(facts, 'overtime_clause')) {
    claims.push(claim(
      'overtime_pay',
      '加班工资与审批条款',
      STATUS.CONDITIONAL,
      '实际加班是否成立取决于劳动安排、考勤、工作指令和审批制度是否合理，不能只凭内部审批结论。',
      [
        requirement('存在延长工作时间的事实', 'unknown', '需保存排班、考勤、工作指令和成果记录'),
        requirement('审批制度未成为变相排除加班工资的工具', 'unknown', '需审查审批是否可实际操作、是否存在事前申请障碍')
      ],
      ['labor_contract']
    ));
    warnings.push('“未经审批不算加班”不是绝对的免责依据；有考勤、工作指令或实际履行证据时，仍可能主张加班工资。');
    advice.push('把加班审批条款改为“事前审批与事后补录并行”，并保留考勤、排班、工作指令和成果记录；审批程序不能单独消灭实际加班事实。');
  }
  if (has(facts, 'unilateral_transfer')) {
    claims.push(claim(
      'contract_change',
      '调岗调薪变更',
      STATUS.CONDITIONAL,
      '岗位、地点和薪酬变更原则上需要劳动者与用人单位协商一致，并审查调整是否具有合理性和必要性。',
      [
        requirement('存在劳动合同变更', 'satisfied', '文本约定单方调整岗位、地点和工资'),
        requirement('双方协商一致并采用书面形式', 'not_satisfied', '文本将决定权交给甲方单方'),
        requirement('调整具有合理经营必要且不明显降低待遇', 'unknown', '需结合实际岗位和薪酬变化判断')
      ],
      ['labor_contract']
    ));
    warnings.push('单方调岗调薪条款的效力要结合岗位调整是否合理、是否显著降低待遇以及是否实际履行判断。');
    advice.push('将单方调岗调薪改为双方协商一致，并写明合理调整条件、岗位范围、薪酬不得显著降低及拒绝不合理调整的后果。');
  }
  if (has(facts, 'blanket_liquidated_damages')) {
    claims.push(claim(
      'labor_liquidated_damages',
      '劳动合同违约金条款效力',
      STATUS.CONDITIONAL,
      '劳动合同中的违约金应严格限于培训服务期、竞业限制等法定情形；概括性固定违约金存在明显效力风险。',
      [
        requirement('明确对应的法定违约金情形', 'unknown', '需核对是否属于专项培训服务期或有效竞业限制'),
        requirement('违约金与实际损失及劳动者收入相当', 'unknown', '需核对金额、岗位和损失基础')
      ],
      ['labor_contract']
    ));
    warnings.push('劳动合同中的一般违约金约定受到严格限制，除培训服务期和竞业限制等法定情形外，用人单位难以当然主张。');
    advice.push('删除“违反任何条款即付固定违约金”的概括约定；确需约定责任时，应逐项对应法定情形、实际损失和合理计算标准。');
  }
  if (has(facts, 'acknowledgment_clause')) {
    claims.push(claim(
      'clause_notice',
      '格式条款提示说明',
      STATUS.CONDITIONAL,
      '概括确认已经阅读不能替代对重大利害关系条款的实际提示和说明。',
      [
        requirement('存在重大利害关系条款', 'satisfied', '文本涉及社保、竞业限制、调岗和违约金'),
        requirement('用人单位已逐项提示并说明', 'unknown', '需核对签署过程和条款呈现方式')
      ],
      ['labor_contract']
    ));
    warnings.push('“已阅读、已理解、不得异议”的概括确认不能替代用人单位对重大条款的提示说明，也不能排除法定权利。');
    advice.push('对社保、竞业限制、调岗调薪和违约金条款逐项提示并要求双方单独确认；不要用一条概括声明替代实际协商。');
  }
  if (has(facts, 'leaving_certificate_refusal')) {
    claims.push(claim(
      'leaving_certificate',
      '出具解除或终止劳动合同证明',
      STATUS.CONDITIONAL,
      '出具书面证明属于用人单位法定义务，不能以劳动者主动辞职或放弃赔偿作为交换条件。',
      [
        requirement('劳动关系已经解除或终止', 'unknown', '目前仍可能处于劳动关系存续状态'),
        requirement('用人单位拒绝或附条件出具证明', 'satisfied', '文本显示以主动辞职作为出具条件')
      ],
      ['labor_termination']
    ));
    warnings.push('解除或终止劳动合同时出具书面证明是法定义务，不能以劳动者是否主动辞职作为交换条件。');
    advice.push('要求公司立即出具解除或终止劳动合同证明；如因拒开证明造成实际损失，保存新单位入职受阻等证据。');
  }

  advice.push('劳动仲裁申请前应核对劳动关系证据、工资明细、解除材料和当地时效口径。');
  const issues = [];
  if (has(facts, 'wage_arrears')) issues.push('欠薪');
  if (has(facts, 'no_written_contract')) issues.push('未签书面合同');
  if (has(facts, 'forced_resignation') || has(facts, 'written_dismissal') || has(facts, 'oral_dismissal')) issues.push('离职方式');
  if (has(facts, 'social_insurance_missing') || has(facts, 'social_insurance_waiver')) issues.push('社会保险');
  if (has(facts, 'noncompete_clause')) issues.push('竞业限制');
  if (has(facts, 'overtime_clause')) issues.push('加班工资');
  if (has(facts, 'unilateral_transfer')) issues.push('调岗调薪');
  if (has(facts, 'acknowledgment_clause')) issues.push('格式条款提示');
  if (has(facts, 'leaving_certificate_refusal')) issues.push('离职证明');
  const issueText = issues.length ? issues.join('、') : '劳动合同履行';
  const hasTerminationIssue = has(facts, 'forced_resignation') || has(facts, 'written_dismissal') || has(facts, 'oral_dismissal') || has(facts, 'employee_resignation');
  const summary = hasTerminationIssue
    ? (!formalTerminationRiskResolved(claims)
      ? `主要涉及${issueText}。现有材料尚未确认公司已经正式解除劳动关系，不能直接确认2N；劳动者依法被迫解除更可能进入N分支。`
      : `主要涉及${issueText}。N与2N必须根据解除主体、解除理由和送达证据分开判断。`)
    : `合同或事实主要涉及${issueText}。本报告只核验条款与风险要件，不在用户身份和实际履行情况不明时推定请求权。`;
  const channelKeys = [];
  const addChannel = (key) => {
    if (!channelKeys.includes(key)) channelKeys.push(key);
  };
  if (claims.some((item) => ['unpaid_wages', 'double_wage'].includes(item.id))) addChannel('labor_wage');
  if (claims.some((item) => ['illegal_dismissal_2n', 'economic_compensation_n'].includes(item.id)) ||
      has(facts, 'leaving_certificate_refusal')) addChannel('labor_termination');
  if (claims.some((item) => item.id === 'social_insurance')) addChannel('social_insurance');
  if (claims.some((item) => item.id === 'noncompete')) addChannel('noncompete');
  if (claims.some((item) => ['overtime_pay', 'contract_change', 'labor_liquidated_damages', 'clause_notice'].includes(item.id))) {
    addChannel('labor_contract');
  }
  return { claims, advice, questions, warnings, summary, channelKeys };
}

function formalTerminationRiskResolved(claims) {
  const item = claims.find((entry) => entry.id === 'illegal_dismissal_2n');
  return item && item.status === STATUS.POTENTIAL;
}

function evaluateLease(facts) {
  const claims = [];
  const advice = [];
  const questions = [];
  const warnings = [];
  const tenantKnown = facts.userRole === 'tenant';

  if (has(facts, 'landlord_forced_move') || has(facts, 'sale_during_lease')) {
    claims.push(claim(
      'lease_continuity',
      '租赁合同继续履行',
      tenantKnown ? STATUS.POTENTIAL : STATUS.CONDITIONAL,
      '租赁期间发生房屋所有权变动，原则上不影响原租赁合同继续履行。',
      [
        requirement('存在有效租赁合同', 'satisfied', '文本描述了租赁期限和租金'),
        requirement('承租人在租赁期内占有房屋', has(facts, 'lease_active') ? 'satisfied' : 'unknown', '需以交房、居住和付款记录确认'),
        requirement('发生租赁物所有权变动或出租人要求腾房', 'satisfied', '文本已有卖房和限期搬离描述')
      ],
      ['lease']
    ));
    advice.push('书面拒绝在租期内无依据腾房，并保存合同、租金支付和房东要求搬走的记录。');
  }

  if (has(facts, 'deposit_withheld')) {
    claims.push(claim(
      'deposit_return',
      '押金返还',
      STATUS.CONDITIONAL,
      '若承租人无欠租或其他违约，押金通常应在合同解除并完成结算后返还；租赁仍存续时不宜提前认定为已到期债权。',
      [
        requirement('租赁关系已经解除或届满', 'unknown', '需确认用户是否退租、交房并完成结算'),
        requirement('承租人无应扣款项', 'unknown', '需核对欠租、损坏和费用结算')
      ],
      ['lease']
    ));
    if (!/退租|交房|合同到期|解除租赁/.test(facts.rawText || '')) {
      questions.push('租赁合同是否已经解除或到期？你是否已经退租并交还房屋？');
    }
  }

  if (has(facts, 'repair_failure')) {
    claims.push(claim(
      'repair_cost',
      '维修义务与费用承担',
      STATUS.CONDITIONAL,
      '房屋主体或固有设施维修原则上属于出租人义务；承租人自行修前应履行合理催告并保存费用凭证。',
      [
        requirement('租赁物需要维修且非承租人原因', 'satisfied', '文本明确描述漏水且长期未修'),
        requirement('承租人已催告出租人维修', 'unknown', '需保留催告及合理期限证据'),
        requirement('维修费用真实发生', 'unknown', '需提供维修合同、付款凭证和发票')
      ],
      ['lease']
    ));
    advice.push('对漏水拍照录像并书面催告维修；给出租人合理期限仍未处理时再自行维修，保留维修清单和付款凭证。');
  }

  if (has(facts, 'inspection_clause')) {
    warnings.push('“随时进入且不得拒绝”的条款可能不合理限制承租人的居住安宁，但承租人仍可配合基于合理通知和必要目的的检查。');
  }

  advice.push('押金与维修费的主张应分开列明时间、金额、依据和证据，避免把尚未到期的押金返还与维修赔偿混为一项。');
  return {
    claims,
    advice,
    questions,
    warnings,
    summary: '主要涉及租赁期内卖房、押金返还和维修义务。租赁可继续履行，但押金是否已到返还时点取决于合同是否解除。',
    channelKeys: ['lease']
  };
}

function evaluateConsumer(facts) {
  const claims = [];
  const advice = [];
  const questions = [];
  const warnings = [];
  const sellerKnown = has(facts, 'merchant_seller');

  if (has(facts, 'false_description')) {
    claims.push(claim(
      'consumer_triple_damages',
      '消费者惩罚性赔偿',
      sellerKnown ? STATUS.CONDITIONAL : STATUS.BLOCKED,
      sellerKnown
        ? '经营者作出与实际不符的重要承诺时，存在欺诈三倍赔偿的可能，仍需证明主观欺诈和交易身份。'
        : '尚不能确认销售方属于经营者，不能直接套用消费者三倍赔偿规则。',
      [
        requirement('购买者为生活消费需要', 'unknown', '需核对购买目的和数量'),
        requirement('销售方属于经营者', sellerKnown ? 'satisfied' : 'unknown', '需核实实际销售主体和经营性质'),
        requirement('存在虚假宣传或故意隐瞒', 'satisfied', '文本描述了明确承诺与检测结果不符'),
        requirement('承诺与结果之间存在因果关系', 'unknown', '需保存商品页面、直播录屏和检测报告')
      ],
      ['consumer']
    ));
  }

  if (has(facts, 'partial_return_only') || /退货|退款/.test(facts.rawText || '')) {
    advice.push('接受退货或退款本身不当然等于放弃其他法定赔偿；只有明确签署和解、放弃权利条款时才需特别审查。');
  }
  if (has(facts, 'platform_involved')) {
    questions.push('实际销售者是谁？平台是否披露了商家真实名称、地址和有效联系方式？');
    advice.push('平台责任需要另行核对平台是否履行商家信息核验、必要处置等法定义务，不能只凭“主播是推广者”直接下结论。');
  }
  if (has(facts, 'livestream_involved')) {
    advice.push('保存完整直播回放、商品链接、下单页面、客服聊天和官方检测报告，固定主播承诺对应的是哪笔订单。');
  }
  advice.push('先向12315投诉并固定证据；起诉主体应根据实际销售者、广告发布者和平台义务分别判断。');
  warnings.push('二手商品同样可能适用消费者保护规则，但必须证明卖方属于经营者，且其行为达到欺诈程度。');
  return {
    claims,
    advice,
    questions,
    warnings,
    summary: '主要涉及主播宣传与实际商品不一致、三倍赔偿以及商家和平台责任。三倍赔偿需要先核实卖方经营者身份和欺诈证据。',
    channelKeys: ['consumer']
  };
}

function evaluateLending(facts, mode) {
  const claims = [];
  const advice = [];
  const questions = [];
  const warnings = [];
  const roleKnown = facts.userRole === 'borrower' || facts.userRole === 'lender';
  const conflict = facts.ambiguities.some((item) => item.code === 'party_role_conflict');

  if (!roleKnown || conflict) {
    questions.push('你是合同中的甲方还是乙方？你实际是借款人还是出借人？');
    warnings.push('合同中的借款人、出借人和逾期主体存在冲突，解决该冲突前不能可靠计算谁向谁承担何种责任。');
    advice.push('先确认合同主体身份和实际转账方向，再分别从借款人和出借人角度核对本金、利息、逾期责任和催收条款。');
    advice.push('保留合同原件、实际转账记录、服务费扣款记录和全部催收沟通，不要仅凭合同甲乙方字样推定自己的身份。');
  }

  if (has(facts, 'cut_head_interest')) {
    claims.push(claim(
      'loan_principal',
      '按实际到账金额认定借款本金',
      roleKnown && !conflict ? STATUS.CONDITIONAL : STATUS.BLOCKED,
      '预先扣除服务费或利息时，应以实际到账金额核对本金，不能直接按合同名义金额计算。',
      [
        requirement('确认用户是借款人或出借人', roleKnown ? 'satisfied' : 'unknown', '用户身份未明确'),
        requirement('存在预扣或砍头息事实', 'satisfied', '文本描述合同金额与实际到账金额不一致'),
        requirement('实际转账金额可核实', facts.evidence.includes('payment_records') ? 'satisfied' : 'unknown', '需调取银行流水')
      ],
      ['private_lending']
    ));
  }

  if (has(facts, 'interest_clause') || has(facts, 'overdue_penalty')) {
    const contractDateKnown = /(合同|借款).{0,20}\d{4}年|\d{4}[-年]\d{1,2}[-月]\d{1,2}/.test(facts.rawText || '');
    claims.push(claim(
      'loan_interest',
      '借款利息与逾期费用上限',
      roleKnown && !conflict ? STATUS.CONDITIONAL : STATUS.BLOCKED,
      '民间借贷利率上限应以合同成立时一年期LPR为基准判断，当前文本缺少合同成立日期。',
      [
        requirement('确认用户是借款人或出借人', roleKnown ? 'satisfied' : 'unknown', '用户身份未明确'),
        requirement('合同成立日期可确定', contractDateKnown ? 'satisfied' : 'unknown', '需对应当时的LPR'),
        requirement('本金、利率和逾期费用可分别核算', 'satisfied', '文本提供了名义利率和逾期比例')
      ],
      ['private_lending']
    ));
    questions.push('合同的准确签订日期是什么？实际到账的本金是多少？');
  }

  if (has(facts, 'aggressive_collection')) {
    claims.push(claim(
      'unlawful_collection',
      '违法催收与隐私保护',
      roleKnown && !conflict ? STATUS.POTENTIAL : STATUS.BLOCKED,
      '威胁、骚扰、联系无关第三人或公开个人信息可能涉及行政、治安甚至刑事责任。',
      [
        requirement('存在现实催收或威胁行为', 'unknown', '合同约定不等同于已经实施违法催收'),
        requirement('行为方式涉及骚扰、威胁或隐私泄露', 'satisfied', '合同文本约定联系亲友和公开信息')
      ],
      ['unlawful_collection', 'private_lending']
    ));
    advice.push('如果已经发生威胁、骚扰、联系无关亲友或公开个人信息，立即固定录音、截图和来电记录并报警；不要以合同约定换取人身安全。');
    warnings.push('普通自然人借贷不当然属于金融监管投诉范围；只有持牌金融机构违规催收时才考虑相应监管渠道。');
  }

  if (has(facts, 'jurisdiction_clause')) {
    warnings.push('争议解决条款是否有效需要结合条款表述、当事人身份和履行地判断，不能直接认定应当移送某一方所在地。');
    advice.push('如果被起诉，可在答辩期内结合争议解决条款和案件性质评估管辖权异议，但不要预设一定会移送。');
  }

  claims.push(claim(
    'loan_document_validity',
    '合同主体与条款一致性审查',
    conflict ? STATUS.BLOCKED : STATUS.CONDITIONAL,
    conflict ? '合同主体和逾期责任存在前后冲突，应先修正或确认真实意思表示。' : '合同条款还应结合双方身份和实际履行逐项核对。',
    [
      requirement('合同主体身份一致', conflict ? 'not_satisfied' : 'unknown', '需确认甲乙方与实际借款人、出借人'),
      requirement('金额和利率可核算', 'satisfied', '需以合同签订日期和实际到账金额复核'),
      requirement('争议解决条款明确', has(facts, 'jurisdiction_clause') ? 'satisfied' : 'unknown', '需核对是诉讼还是仲裁以及具体管辖机构')
    ],
    ['private_lending']
  ));

  return {
    claims,
    advice,
    questions,
    warnings,
    summary: conflict
      ? '合同主体和违约责任表述存在冲突，尚不能确定谁是实际借款人或出借人，也不能可靠形成单方索赔结论。'
      : '主要涉及实际本金、利率上限、逾期费用和催收条款。需先确认用户身份与合同成立日期。',
    channelKeys: ['private_lending', 'unlawful_collection']
  };
}

function evaluateUnknown(facts) {
  const questions = ['请补充双方身份、交易或用工背景、争议发生经过和希望实现的诉求。'];
  for (const ambiguity of facts.ambiguities) {
    if (ambiguity.message && !questions.includes(ambiguity.message)) questions.push(ambiguity.message);
  }
  return {
    claims: [],
    advice: ['先保存合同、付款、沟通和履行证据，再根据补充事实确定法律关系。'],
    questions,
    warnings: ['当前事实不足以可靠判断法律关系和请求权。'],
    summary: '已整理输入事实，但关键法律关系或主体身份仍不明确。',
    channelKeys: ['general_contract']
  };
}

function evaluateCase(facts, { mode, content }) {
  const enrichedFacts = { ...facts, rawText: String(content || '') };
  let result;
  if (facts.relationship === 'labor') {
    result = evaluateLabor(enrichedFacts, mode, String(content || ''));
  } else if (facts.relationship === 'lease') {
    result = evaluateLease(enrichedFacts);
  } else if (facts.relationship === 'consumer') {
    result = evaluateConsumer(enrichedFacts);
  } else if (facts.relationship === 'lending') {
    result = evaluateLending(enrichedFacts, mode);
  } else {
    result = evaluateUnknown(enrichedFacts);
  }

  for (const ambiguity of enrichedFacts.ambiguities) {
    if (!ambiguity.message) continue;
    if (ambiguity.code === 'party_role_conflict') {
      if (!result.questions.some((item) => item.includes('借款人还是出借人') || item.includes('甲方还是乙方'))) {
        result.questions.push(ambiguity.message);
      }
      if (!result.warnings.some((item) => item.includes('合同主体') || item.includes('主体权责'))) {
        result.warnings.push(ambiguity.message);
      }
    } else if (ambiguity.code === 'user_role_unknown') {
      if (!result.questions.some((item) => item.includes('甲方还是乙方'))) result.questions.push(ambiguity.message);
      if (!result.warnings.some((item) => item.includes('身份'))) result.warnings.push(ambiguity.message);
    } else {
      result.questions.push(ambiguity.message);
      if (ambiguity.severity === 'high') result.warnings.push(ambiguity.message);
    }
  }

  if (mode === 'document' && enrichedFacts.userRole === 'unknown' && enrichedFacts.hasPartyLabels &&
      !result.warnings.some((item) => item.includes('假定') || item.includes('未说明用户身份'))) {
    result.warnings.push('提交的是合同文本但未说明用户身份，本报告不替用户假定甲方或乙方立场。');
  }

  const uniqueClaims = [];
  for (const item of result.claims) {
    if (!uniqueClaims.some((existing) => existing.id === item.id)) uniqueClaims.push(item);
  }

  return {
    version: '1.0',
    status: enrichedFacts.ambiguities.some((item) => item.severity === 'high') ? 'needs_clarification' : 'rule_checked',
    relationship: enrichedFacts.relationship,
    userRole: enrichedFacts.userRole,
    summary: result.summary,
    claims: uniqueClaims,
    channels: channelsFor(result.channelKeys),
    advice: unique(result.advice),
    confirmationQuestions: unique(result.questions),
    warnings: unique(result.warnings),
    facts: enrichedFacts,
    requiresHumanReview: true,
    confidence: 'rule_checked',
    disclaimer: '规则引擎只能基于已识别事实给出条件性信息；证据、地方裁判口径和细节事实仍会影响最终结果。'
  };
}

module.exports = {
  STATUS,
  evaluateCase
};
