'use strict';

const CHANNELS = {
  labor_wage: [
    { name: '劳动保障监察', purpose: '投诉欠薪，要求责令限期支付' },
    { name: '劳动人事争议仲裁委员会', purpose: '主张工资、二倍工资差额及解除相关请求' },
    { name: '人民法院', purpose: '对符合条件的非终局仲裁裁决不服时依法起诉' }
  ],
  social_insurance: [
    { name: '社会保险费征收机构', purpose: '申请核查并责令补缴社会保险' },
    { name: '劳动保障监察', purpose: '投诉用人单位未依法参保缴费' }
  ],
  labor_termination: [
    { name: '劳动人事争议仲裁委员会', purpose: '判断解除性质并主张相应补偿或赔偿' },
    { name: '劳动保障监察', purpose: '投诉用人单位拒绝出具解除或终止劳动合同证明' }
  ],
  noncompete: [
    { name: '劳动人事争议仲裁委员会', purpose: '主张竞业限制补偿、确认竞业限制义务范围或请求解除' }
  ],
  labor_contract: [
    { name: '劳动人事争议仲裁委员会', purpose: '处理调岗调薪、加班工资、违约金和劳动合同条款效力争议' },
    { name: '劳动保障监察', purpose: '投诉用人单位违反劳动保障法律规定的情形' }
  ],
  lease: [
    { name: '人民调解组织或街道调解机构', purpose: '先行协商处理租赁争议' },
    { name: '人民法院', purpose: '主张继续履行、退还押金或赔偿维修损失' }
  ],
  consumer: [
    { name: '全国12315平台或市场监督管理部门', purpose: '投诉虚假宣传、欺诈消费和平台责任' },
    { name: '人民法院', purpose: '主张退货、退款及符合条件的惩罚性赔偿' }
  ],
  private_lending: [
    { name: '协商', purpose: '核算实际本金和合法本息并留存书面沟通' },
    { name: '人民法院', purpose: '处理还本付息、利率上限和合同效力争议' }
  ],
  unlawful_collection: [
    { name: '公安机关', purpose: '遇到威胁、骚扰、泄露隐私或暴力催收时及时报案' }
  ],
  licensed_finance: [
    { name: '金融监督管理部门或12378', purpose: '持牌金融机构违规催收时进行监管投诉' }
  ],
  general_contract: [
    { name: '调解或协商', purpose: '先核对事实并固定书面证据' },
    { name: '人民法院或约定仲裁机构', purpose: '根据合同性质和有效争议解决条款处理' }
  ]
};

function channelsFor(keys) {
  const result = [];
  for (const key of keys || []) {
    for (const channel of CHANNELS[key] || []) {
      if (!result.some((item) => item.name === channel.name)) result.push(channel);
    }
  }
  return result;
}

module.exports = {
  CHANNELS,
  channelsFor
};
