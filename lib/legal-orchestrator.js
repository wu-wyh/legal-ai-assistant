'use strict';

const { extractFacts } = require('./legal-facts');
const { evaluateCase, STATUS } = require('./legal-rules');
const { verifyLawCitations, articleKeys } = require('./legal-registry');
const { recordLegalAssessment } = require('./legal-monitor');
const { mergeCitations, ruleCitations } = require('./legal-citations');

const UNSAFE_MODEL_SENTENCE = [
  /(?:通常|一般|可以|可|应当|有权|属于|构成|对应).{0,30}(?:2N|N|经济补偿|赔偿金|三倍赔偿|退一赔三|违法解除)/i,
  /(?:建议|应当|可以).{0,24}(?:申请劳动仲裁|向法院起诉|向.{0,20}投诉)/,
  /(?:主动辞职|自愿离职).{0,20}(?:经济补偿|赔偿金|N|2N)/i
];

const ARTICLE_CLAIM_MAP = {
  labor: {
    10: 'double_wage',
    82: 'double_wage',
    87: 'illegal_dismissal_2n',
    25: 'labor_liquidated_damages',
    26: 'labor_liquidated_damages',
    31: 'overtime_pay',
    35: 'contract_change',
    38: 'economic_compensation_n',
    46: 'economic_compensation_n',
    58: 'social_insurance',
    86: 'social_insurance',
    23: 'noncompete',
    44: 'overtime_pay',
    50: 'leaving_certificate',
    89: 'leaving_certificate',
    496: 'clause_notice',
    497: 'clause_notice'
  },
  lease: {
    725: 'lease_continuity',
    712: 'repair_cost',
    713: 'repair_cost',
    577: 'deposit_return'
  },
  consumer: {
    55: 'consumer_triple_damages'
  },
  lending: {
    670: 'loan_principal',
    25: 'loan_interest'
  }
};

function annotateApplicability(laws, assessment) {
  const mapping = ARTICLE_CLAIM_MAP[assessment.relationship] || {};
  for (const law of laws) {
    const claimId = articleKeys(law.article).map((key) => mapping[key]).find(Boolean);
    const matchedClaim = assessment.claims.find((item) => item.id === claimId);
    if (!matchedClaim) {
      law.applicability = {
        status: 'general',
        label: '需结合案情适用'
      };
      continue;
    }
    const status = matchedClaim.status;
    law.applicability = {
      status,
      label: status === 'potential'
        ? '与当前条件分支相关'
        : status === 'conditional'
          ? '条件适用'
          : status === 'blocked'
            ? '当前要件不足'
            : '当前未发生',
      note: matchedClaim.summary
    };
  }
}

function prepareCase({ mode, content, scenarioId, requestedScenario }) {
  return extractFacts({
    mode,
    content,
    scenarioId,
    requestedScenario
  });
}

function riskLevelFor(assessment) {
  if (assessment.warnings.length || assessment.confirmationQuestions.length) return 'high';
  if (assessment.claims.some((item) => item.status === STATUS.POTENTIAL)) return 'medium';
  return 'low';
}

function sanitizeModelExplanation(text, assessment) {
  const source = String(text || '');
  const sentences = source.split(/(?<=[。！？\n])/).filter(Boolean);
  const safe = sentences.filter((sentence) => !UNSAFE_MODEL_SENTENCE.some((re) => re.test(sentence)));
  if (safe.length === sentences.length) {
    return { text: source, suppressed: false };
  }
  const highRiskClaim = assessment.claims.find((item) => (
    item.id === 'illegal_dismissal_2n' ||
    item.id === 'consumer_triple_damages' ||
    item.id === 'economic_compensation_n'
  ));
  const tail = highRiskClaim
    ? `\n\n模型原文涉及“${highRiskClaim.label}”的部分结论已隐藏，以下方规则引擎的条件判断为准。`
    : '\n\n模型原文涉及最终请求权或救济渠道的部分结论已隐藏，以下方规则引擎结果为准。';
  return { text: safe.join('').trim() + tail, suppressed: true };
}

function sanitizeModelRisks(risks) {
  let changed = false;
  const safeRisks = (risks || []).map((risk) => {
    const reason = String(risk.reason || '');
    if (/(?:接受|选择|先行).{0,24}(?:退货|退款|收款).{0,32}(?:放弃|丧失|视为.{0,8}放弃)/.test(reason)) {
      changed = true;
      return {
        ...risk,
        reason: '接受退货或退款本身不当然导致放弃其他法定赔偿；只有存在明确的书面和解或权利放弃条款时，才需要单独审查其效力。'
      };
    }
    if (/(?:主动辞职|自愿离职).{0,24}(?:经济补偿|赔偿金|N|2N)/i.test(reason)) {
      changed = true;
      return {
        ...risk,
        reason: '主动辞职、被迫解除和用人单位违法解除属于不同分支，经济补偿或赔偿金必须由规则引擎根据解除主体和理由判断。'
      };
    }
    return risk;
  });
  return { risks: safeRisks, changed };
}

async function finalizeResult(modelResult, { facts, mode, content }) {
  const assessment = evaluateCase(facts, { mode, content });
  modelResult.laws = mergeCitations(
    modelResult.laws,
    ruleCitations(facts, assessment)
  );
  const citationVerification = await verifyLawCitations(modelResult.laws);
  modelResult.laws = citationVerification.laws;
  modelResult.citationNotice = citationVerification.notice;
  modelResult.citationVerification = {
    verifiedCount: citationVerification.verifiedCount,
    reviewRequiredCount: citationVerification.reviewRequiredCount,
    rejectedCount: citationVerification.rejectedCount,
    snapshotDate: citationVerification.snapshotDate
  };

  annotateApplicability(modelResult.laws, assessment);
  modelResult.summary = assessment.summary;
  const sanitized = sanitizeModelExplanation(modelResult.plain, assessment);
  modelResult.plain = sanitized.text;
  modelResult.modelConclusionSuppressed = sanitized.suppressed;
  const sanitizedRisks = sanitizeModelRisks(modelResult.risks);
  modelResult.risks = sanitizedRisks.risks;
  modelResult.riskConclusionSuppressed = sanitizedRisks.changed;
  modelResult.advice = assessment.advice;
  const modelAmbiguities = assessment.status === 'needs_clarification'
    ? []
    : (modelResult.ambiguities || []);
  modelResult.confirmationQuestions = [...new Set([
    ...assessment.confirmationQuestions,
    ...modelAmbiguities
  ])];
  modelResult.warnings = [...new Set(assessment.warnings)];
  modelResult.claims = assessment.claims;
  modelResult.channels = assessment.channels;
  modelResult.riskLevel = riskLevelFor(assessment);
  recordLegalAssessment(assessment, modelResult.riskLevel);
  modelResult.requiresHumanReview = true;
  modelResult.ruleEngine = {
    version: assessment.version,
    status: assessment.status,
    relationship: assessment.relationship,
    userRole: assessment.userRole,
    confidence: assessment.confidence
  };
  return modelResult;
}

module.exports = {
  finalizeResult,
  prepareCase
};
