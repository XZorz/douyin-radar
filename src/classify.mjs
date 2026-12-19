// 分类层：按业务口径打一级分类、二级品类，写明命中理由，并抽取业务关键词。
import {
  ALL_CATEGORY_TERMS,
  ALL_CONTENT_TYPE_TERMS,
  BUSINESS_TERMS,
  CATEGORY_NAMES,
  CONTENT_TYPES,
  CONTENT_TERMS,
  DEFAULT_CONTENT_TYPE,
  GENERAL_GOODS_TERMS,
  NON_BRAND_LATIN,
  NON_PRODUCT_CATEGORY,
  OTHER_CATEGORY,
  SELLING_TERMS,
  STRONG_SELLING_TERMS,
  STOPWORDS,
  SUPPLY_TERMS,
} from './lexicon.mjs';

export const CATEGORIES = ['选品候选', '竞品对标', '内容素材', '灵感待定'];

// 命中的词：去掉被更长命中词包含的短词，剩下的按长度倒序。
const matchTerms = (text, terms) => {
  const hits = terms.filter((t) => text.includes(t));
  return hits
    .filter((t) => !hits.some((o) => o !== t && o.length > t.length && o.includes(t)))
    .sort((a, b) => b.length - a.length);
};

// 二级品类：取最具体的那个品类词，长度相同按品类表顺序。
const pickCategory = (text) => {
  const hits = [];
  for (const { category, term } of ALL_CATEGORY_TERMS) {
    if (text.includes(term)) hits.push({ category, term });
  }
  if (hits.length) {
    hits.sort(
      (a, b) =>
        b.term.length - a.term.length
        || CATEGORY_NAMES.indexOf(a.category) - CATEGORY_NAMES.indexOf(b.category),
    );
    return hits[0];
  }

  // 没命中 12 个品类，但出现了通用商品词 —— 依然算「具体商品」，品类落到其他品类。
  const goods = matchTerms(text, GENERAL_GOODS_TERMS);
  if (goods.length) return { category: OTHER_CATEGORY, term: goods[0], generic: true };
  return { category: OTHER_CATEGORY, term: '', generic: false };
};

// 疑似品牌名（拉丁字母开头、长度 >= 3），用来兜住「品牌名 + 商品」这一路。
const hasBrandToken = (text) => {
  for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9.+-]{1,}/g)) {
    const token = m[0];
    if (token.length < 3) continue;
    if (NON_BRAND_LATIN.has(token.toUpperCase())) continue;
    if (STOPWORDS.has(token)) continue;
    return true;
  }
  return false;
};

// 分类时把文案和作者信息拼在一起看：工厂号发的短视频同样有选品价值。
const buildText = (record) =>
  [record.desc, record.author?.nickname, record.author?.signature]
    .filter(Boolean)
    .join(' ');

// 去掉文案里的 #话题 片段，话题本身单独存在 hashtags 字段。
export const stripHashtags = (desc) =>
  (desc || '')
    .replace(/#[^#\s，。！？、；：,.!?;:"'"()（）[\]【】]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const LEXICON = [
  ...new Set([
    ...BUSINESS_TERMS,
    ...CONTENT_TERMS,
    ...SELLING_TERMS,
    ...SUPPLY_TERMS,
    ...ALL_CATEGORY_TERMS.map((x) => x.term),
    ...ALL_CONTENT_TYPE_TERMS,
    ...GENERAL_GOODS_TERMS,
  ]),
];

// 拉丁词按词边界定位，避免从 "Remotion" 里切出 "emo"、从 "AIGC" 里切出 "AI"。
const latinIndex = (body, term) => {
  const escaped = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matched = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').exec(body);
  return matched ? matched.index : -1;
};

const isLatinTerm = (term) => /^[\x20-\x7e]+$/.test(term) && /[a-z]/i.test(term);

const termIndex = (body, term) => (
  isLatinTerm(term) ? latinIndex(body, term) : body.indexOf(term)
);

// ---------------------------------------------------------------------------
// 内容类型（content_type）
//
// 判据同时看文案、话题标签、关键词三处；命中多个类型时按词表顺序取第一个，
// 但所有命中词都写进 content_type_reason，方便人工核对和纠正。
// ---------------------------------------------------------------------------

const LATIN_ONLY = /^[\x20-\x7e]+$/;

// 纯拉丁词按词边界匹配，否则 "ai" 会命中 "email"、"explain"、"main"。
const termMatchers = new Map();
for (const type of CONTENT_TYPES) {
  for (const term of [...type.terms, ...type.signals]) {
    if (termMatchers.has(term)) continue;
    const lower = term.toLowerCase();
    if (LATIN_ONLY.test(term) && /[a-z]/i.test(term)) {
      const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      termMatchers.set(term, new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i'));
    } else {
      termMatchers.set(term, lower);
    }
  }
}

const matchContentTerms = (text, terms) => {
  const hits = [];
  for (const term of terms) {
    const matcher = termMatchers.get(term);
    if (matcher === undefined) continue;
    const found = typeof matcher === 'string'
      ? text.includes(matcher)
      : matcher.test(text);
    if (found) hits.push(term);
  }
  return hits;
};

// 文案 + 话题标签 + 关键词，三处拼一起再判。
const buildContentTypeText = (record) =>
  [
    record.desc || '',
    (record.hashtags || []).join(' '),
    (record.keywords || []).join(' '),
  ]
    .join('\n')
    .toLowerCase();

// 命中详情：strong 是强判据命中，weak 是弱信号命中。
// 两者都按词表顺序排好，strong[0] 就是最终分类。
export function contentTypeHits(record) {
  const text = buildContentTypeText(record);
  const strong = [];
  const weak = [];

  for (const type of CONTENT_TYPES) {
    const terms = matchContentTerms(text, type.terms);
    if (terms.length) {
      strong.push({ name: type.name, terms });
      continue;
    }
    const signals = matchContentTerms(text, type.signals);
    if (signals.length) weak.push({ name: type.name, terms: signals });
  }

  return { strong, weak };
}

// 给一条记录打内容类型。返回 content_type 和可解释的 content_type_reason。
export function classifyContentType(record) {
  const { strong, weak } = contentTypeHits(record);

  // 有强命中就用强命中里最靠前（最具体）的那个；一个都没有才退到弱信号。
  const picked = strong[0] || weak[0];
  const content_type = picked ? picked.name : DEFAULT_CONTENT_TYPE;
  const all = [...strong, ...weak];
  const content_type_reason = all.length
    ? `命中 ${all.map((h) => `「${h.name}」${h.terms.join('、')}`).join('；')}`
    : '未命中任何内容类型判据';

  return { content_type, content_type_reason };
}

// 没有词库命中时，从文案里兜底切片段。
const MAX_FALLBACK = 240;

const isCjk = (ch) => /[\u4e00-\u9fff]/.test(ch);
const isLatinish = (ch) => /[A-Za-z0-9]/.test(ch);

// 按语种把文案切成连续片段：中文一段、拉丁/数字一段，标点自然断开。
// 这样就不会切出「I搭」这种中英混血的碎片。
const scriptRuns = (body) => {
  const runs = [];
  let cur = '';
  let mode = null;
  const flush = () => {
    if (cur) runs.push({ mode, text: cur });
    cur = '';
    mode = null;
  };
  for (const ch of body) {
    const m = isCjk(ch) ? 'cjk' : (isLatinish(ch) ? 'lat' : null);
    if (!m) {
      flush();
      continue;
    }
    if (mode && m !== mode) flush();
    mode = m;
    cur += ch;
  }
  flush();
  return runs;
};

const fallbackCandidates = (body) => {
  const out = [];
  const seen = new Set();
  const push = (word) => {
    if (!word || out.length >= MAX_FALLBACK || seen.has(word)) return;
    seen.add(word);
    out.push(word);
  };

  for (const run of scriptRuns(body)) {
    if (run.mode === 'lat') {
      const w = run.text;
      if (w.length >= 2 && /[A-Za-z]/.test(w) && !/^\d/.test(w) && !STOPWORDS.has(w)) push(w);
      continue;
    }
    const clean = run.text;
    if (clean.length <= 8) {
      push(clean);
      continue;
    }
    // 长句只取前若干个 3/4 字片段，避免候选爆炸，也避免切出无意义的 2 字碎片。
    const span = Math.min(clean.length, 30);
    for (let i = 0; i < span - 2; i += 1) push(clean.slice(i, i + 3));
    for (let i = 0; i < span - 3; i += 1) push(clean.slice(i, i + 4));
  }
  return out;
};

const isTrivial = (word) =>
  !word
  || word.length < 2
  || STOPWORDS.has(word)
  || /^\d+$/.test(word)
  || [...word].every((ch) => STOPWORDS.has(ch));

// 抽 3–8 个业务关键词：词库优先，再用文案切片兜底；剔除话题词与停用词。
export function extractKeywords(desc, hashtagList = []) {
  const body = stripHashtags(desc);
  if (!body) return [];
  const tagSet = new Set((hashtagList || []).map((t) => String(t).toLowerCase()));

  const lexHits = [];
  const seen = new Set();
  for (const term of LEXICON) {
    const idx = termIndex(body, term);
    if (idx >= 0 && !seen.has(term)) {
      seen.add(term);
      lexHits.push({ word: term, index: idx });
    }
  }
  lexHits.sort((a, b) => a.index - b.index || b.word.length - a.word.length);
  // 「宠物」和「宠物用品」只留后者，别浪费关键词位。
  const lexTerms = lexHits.map((h) => h.word);
  const keptLex = lexHits.filter(
    (h) => !lexTerms.some((o) => o !== h.word && o.length > h.word.length && o.includes(h.word)),
  );

  const fbHits = [];
  for (const word of fallbackCandidates(body)) {
    if (isTrivial(word)) continue;
    if (tagSet.has(word.toLowerCase())) continue;
    if (seen.has(word)) continue;
    const idx = body.indexOf(word);
    if (idx < 0) continue;
    seen.add(word);
    fbHits.push({ word, index: idx });
  }
  fbHits.sort((a, b) => a.index - b.index || b.word.length - a.word.length);

  // 业务词优先，其次才是文案切片。
  const candidates = [...keptLex, ...fbHits];

  const picked = [];
  const pickedWords = new Set();
  for (const c of candidates) {
    if (picked.length >= 8) break;
    if (tagSet.has(c.word.toLowerCase())) continue;
    if (pickedWords.has(c.word)) continue;
    if ([...pickedWords].some((p) => p.includes(c.word))) continue;
    picked.push(c);
    pickedWords.add(c.word);
  }

  return picked.map((p) => p.word);
}

// 给一条记录打分类。返回 category / subcategory / category_reason / keywords。
export function classify(record) {
  const text = buildText(record);
  const product = pickCategory(text);
  const goodsWord = product.generic ? '通用商品词' : '商品词';
  const supply = matchTerms(text, SUPPLY_TERMS);
  const selling = matchTerms(text, SELLING_TERMS);
  const strongSelling = matchTerms(text, STRONG_SELLING_TERMS);
  const content = matchTerms(text, CONTENT_TERMS);
  const brand = hasBrandToken(text);

  let category = '灵感待定';
  let reason = '未命中任何分类规则';

  if (product.term && supply.length) {
    category = '选品候选';
    reason = `命中${goodsWord}「${product.term}」；命中供货/价格线索「${supply.join('、')}」`;
  } else if (product.term && selling.length) {
    category = '竞品对标';
    reason = `命中${goodsWord}「${product.term}」；命中带货信号「${selling.join('、')}」`;
  } else if (brand && strongSelling.length) {
    category = '竞品对标';
    reason = `命中品牌词；命中强带货信号「${strongSelling.join('、')}」`;
  } else if (content.length) {
    category = '内容素材';
    reason = `命中内容词「${content.join('、')}」`;
  } else if (supply.length) {
    reason = `只命中供货/价格线索「${supply.join('、')}」，但没出现具体商品`;
  } else if (selling.length) {
    reason = `只命中带货信号「${selling.join('、')}」，但没出现具体商品或品牌`;
  }

  const subcategory =
    category === '选品候选' || category === '竞品对标'
      ? product.category
      : NON_PRODUCT_CATEGORY;

  // 关键词先抽出来，内容类型要拿关键词当判据之一。
  const keywords = extractKeywords(record.desc, record.hashtags || []);
  const { content_type, content_type_reason } = classifyContentType({
    ...record,
    keywords,
  });

  return {
    category,
    subcategory,
    category_reason: reason,
    content_type,
    content_type_reason,
    keywords,
  };
}

// 批量分类。
export function classifyAll(records) {
  return records.map((r) => ({ ...r, ...classify(r) }));
}
