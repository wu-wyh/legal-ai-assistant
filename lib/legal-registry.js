'use strict';

/**
 * 法条核验适配层。
 *
 * 第一层使用项目内置的高频法规快照；快照未覆盖的引用不再静默删除，
 * 而是标记为“待人工核验”。如配置 LEGAL_VERIFICATION_URL，则会向
 * 独立权威核验服务发送法律名称和条文编号，由服务返回是否有效、是否
 * 现行以及官方来源链接。案件正文不会发送给核验服务。
 */
const LAW_ARTICLES = {
  '民法典': [
    143, 148, 188, 189, 192, 193, 195, 236, 465, 496, 497, 563, 577, 579,
    509, 510, 511, 563, 577, 579, 584, 585, 591, 668, 670, 679, 680, 703,
    704, 705, 706, 707, 708, 709,
    710, 711, 712, 713, 714, 715, 716, 717, 718, 719, 720, 721, 722,
    723, 724, 725, 726, 727, 728, 729, 730, 731, 732, 733, 734, 1032,
    1165
  ],
  '劳动法': [44, 50, 72, 77, 79],
  '劳动合同法': [7, 9, 10, 17, 19, 20, 21, 23, 25, 26, 30, 31, 35, 38, 39, 40, 41, 46, 47, 48, 50, 68, 70, 72, 82, 85, 87, 89],
  '劳动合同法实施条例': [6, 7],
  '劳动争议调解仲裁法': [5, 27],
  '社会保险法': [58, 60, 63, 86],
  '民事诉讼法': [66, 67, 84, 165],
  '消费者权益保护法': [20, 24, 25, 26, 44, 53, 55],
  '消费者权益保护法实施条例': [22],
  '电子商务法': [17, 27, 38],
  '广告法': [56],
  '刑法': [224, 266, '287之2'],
  '反电信网络诈骗法': [20, 31],
  '反不正当竞争法': [8],
  '法律援助法': [2, 22, 31, 32, 41],
  '人民调解法': [31, 33],
  '仲裁法': [4, 9],
  '关于确立劳动关系有关事项的通知': [1, 2],
  '关于贯彻执行劳动法若干问题的意见': [12],
  '职业学校学生实习管理规定': [17, 35],
  '关于审理网络消费纠纷案件适用法律若干问题的规定（一）': [11, 12],
  '关于审理民间借贷案件适用法律若干问题的规定': [2, 25, 26],
  '关于民事诉讼证据的若干规定': [15, 68, 93],
  '最高人民法院、最高人民检察院相关司法解释': [12]
};

const CN_DIGITS = {
  '〇': 0, '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
  '五': 5, '六': 6, '七': 7, '八': 8, '九': 9
};
const CN_UNITS = { '十': 10, '百': 100, '千': 1000, '万': 10000 };

function normalizeChars(value) {
  return String(value == null ? '' : value)
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[《》〈〉《》\s]/g, '')
    .replace(/^中华人民共和国/, '');
}

function canonicalLawName(value) {
  const name = normalizeChars(value);
  const names = Object.keys(LAW_ARTICLES).sort((a, b) => b.length - a.length);
  const exact = names.find((item) => name === item);
  if (exact) return exact;
  return names.find((item) => name.endsWith(item)) || '';
}

function chineseNumberToInt(value) {
  if (/^\d+$/.test(value)) return Number(value);
  let total = 0;
  let section = 0;
  let number = 0;
  for (const ch of value) {
    if (Object.prototype.hasOwnProperty.call(CN_DIGITS, ch)) {
      number = CN_DIGITS[ch];
      continue;
    }
    const unit = CN_UNITS[ch];
    if (!unit) continue;
    if (unit === 10000) {
      section = (section + number) * unit;
      total += section;
      section = 0;
      number = 0;
    } else {
      section += (number || 1) * unit;
      number = 0;
    }
  }
  return total + section + number;
}

function articleKeys(value) {
  const text = normalizeChars(value).replace(/條/g, '条');
  const keys = [];
  const pattern = /第([〇零一二两三四五六七八九十百千万\d]+)条(?:之([〇零一二两三四五六七八九十百千万\d]+))?/g;
  for (const match of text.matchAll(pattern)) {
    const number = chineseNumberToInt(match[1]);
    const suffix = match[2] ? '之' + chineseNumberToInt(match[2]) : '';
    const key = number + suffix;
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

const NORMALIZED_ARTICLES = new Map(
  Object.entries(LAW_ARTICLES).map(([name, articles]) => [
    canonicalLawName(name),
    new Set(articles.map((item) => String(item)))
  ])
);

const SNAPSHOT_DATE = '2026-12-01';

async function verifyRemote(citation) {
  const endpoint = process.env.LEGAL_VERIFICATION_URL;
  if (!endpoint) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lawName: citation.name,
        article: citation.article,
        articleNumbers: articleKeys(citation.article)
      })
    });
    if (!response.ok) throw new Error('核验服务返回 HTTP ' + response.status);
    const data = await response.json();
    if (data.valid !== true) {
      return {
        status: 'invalid',
        label: '核验无效',
        source: data.source || '权威核验服务',
        sourceUrl: data.sourceUrl || '',
        note: data.note || '权威核验服务未确认该引用'
      };
    }
    return {
      status: data.current === false ? 'invalid' : 'verified',
      label: data.current === false ? '已废止' : '核验有效',
      source: data.source || '权威核验服务',
      sourceUrl: data.sourceUrl || '',
      note: data.note || ''
    };
  }
  catch (error) {
    return {
      status: 'review_required',
      label: '核验服务不可用，待人工复核',
      source: 'external_verifier',
      sourceUrl: '',
      note: error.message
    };
  }
  finally {
    clearTimeout(timer);
  }
}

async function verifyLawCitations(laws) {
  const verified = [];
  let rejectedCount = 0;
  let reviewRequiredCount = 0;

  const results = await Promise.all((Array.isArray(laws) ? laws : []).map(async (law) => {
    const name = String(law && law.name || '').trim();
    const article = String(law && law.article || '').trim();
    const summary = String(law && law.summary || '').trim();
    const keys = articleKeys(article);
    if (!name || !article || !keys.length) {
      return { invalid: true };
    }

    const canonical = canonicalLawName(name);
    const allowed = NORMALIZED_ARTICLES.get(canonical);
    if (allowed && keys.every((key) => allowed.has(key))) {
      return {
        name,
        article,
        summary,
        verification: {
          status: 'verified',
          label: '编号已核验',
          source: '内置高频法规快照',
          sourceUrl: 'https://flk.npc.gov.cn/',
          note: '仅确认法律名称和条文编号，具体适用仍需结合案情'
        }
      };
    }

    const remote = await verifyRemote({ name, article });
    return {
      name,
      article,
      summary,
      verification: remote || {
        status: 'review_required',
        label: '待人工核验',
        source: '内置快照未收录',
        sourceUrl: 'https://flk.npc.gov.cn/',
        note: '未配置权威核验接口；引用已保留但不得视为已验证'
      }
    };
  }));

  for (const item of results) {
    if (item.invalid || (item.verification && item.verification.status === 'invalid')) {
      rejectedCount += 1;
      continue;
    }
    if (item.verification && item.verification.status === 'review_required') {
      reviewRequiredCount += 1;
    }
    verified.push(item);
  }

  const notices = [];
  if (rejectedCount) notices.push(`已剔除 ${rejectedCount} 条核验无效的法条引用。`);
  if (reviewRequiredCount) notices.push(`${reviewRequiredCount} 条非高频引用标记为待人工核验。`);
  return {
    laws: verified,
    verifiedCount: verified.filter((item) => item.verification.status === 'verified').length,
    reviewRequiredCount,
    rejectedCount,
    snapshotDate: SNAPSHOT_DATE,
    notice: notices.join(' ')
  };
}

module.exports = {
  LAW_ARTICLES,
  articleKeys,
  canonicalLawName,
  verifyLawCitations
};
