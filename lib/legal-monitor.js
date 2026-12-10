'use strict';

const counters = {
  total: 0,
  ruleChecked: 0,
  needsClarification: 0,
  highRisk: 0,
  claims: {},
  claimStatuses: {}
};

const HIGH_RISK_CLAIMS = new Set([
  'illegal_dismissal_2n',
  'consumer_triple_damages',
  'social_insurance',
  'noncompete',
  'unlawful_collection'
]);

function recordLegalAssessment(assessment, riskLevel) {
  counters.total += 1;
  if (assessment.status === 'needs_clarification') counters.needsClarification += 1;
  else counters.ruleChecked += 1;
  if (riskLevel === 'high') counters.highRisk += 1;

  for (const item of assessment.claims || []) {
    counters.claims[item.id] = (counters.claims[item.id] || 0) + 1;
    const key = item.id + ':' + item.status;
    counters.claimStatuses[key] = (counters.claimStatuses[key] || 0) + 1;
    if (HIGH_RISK_CLAIMS.has(item.id) && (item.status === 'potential' || item.status === 'conditional')) {
      console.warn('[legal-monitor] 高风险请求权触发：', item.id, item.status);
    }
  }
}

function snapshot() {
  return {
    total: counters.total,
    ruleChecked: counters.ruleChecked,
    needsClarification: counters.needsClarification,
    highRisk: counters.highRisk,
    claims: { ...counters.claims },
    claimStatuses: { ...counters.claimStatuses }
  };
}

module.exports = {
  recordLegalAssessment,
  snapshot
};
