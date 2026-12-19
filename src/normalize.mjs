// 归一层：把三个来源各自形状的原始响应，转成统一的目录记录（未分类）。

// 落库时剥离第三方敏感字段。
//
// sec_uid 是抖音用来直接定位到某个人的标识，落库一律置空；
// signature（抖音公开简介）默认保留，设 DOUYIN_STRIP_SIGNATURE=1 时一并置空。
// author.uid / nickname / follower_count 属于公开账号信息，保留。

const str = (v) => (v === null || v === undefined ? '' : String(v));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// 简介是否强制置空（环境变量开关）。
const stripSignature = () => process.env.DOUYIN_STRIP_SIGNATURE === '1';

// 落库用的 sec_uid：一律空字符串。
const safeSecUid = () => '';

// 落库用的简介：默认原样保留，开关打开时置空。
const safeSignature = (value) => (stripSignature() ? '' : str(value));

// 从文案里抠出 #话题标签。
export function extractHashtags(desc) {
  const out = [];
  const re = /#([^#\s，。！？、；：,.!?;:"'"()（）[\]【】]+)/g;
  let m = re.exec(desc || '');
  while (m) {
    const tag = m[1].trim();
    if (tag && !out.includes(tag)) out.push(tag);
    m = re.exec(desc || '');
  }
  return out;
}

const coverOf = (list) => (Array.isArray(list) && list.length ? str(list[0]) : '');

// 点赞列表里的一个 aweme。
function normalizeAweme(aweme, capturedAt) {
  const author = aweme.author || {};
  const stats = aweme.statistics || {};
  const video = aweme.video || {};
  const hashtags = [
    ...(Array.isArray(aweme.text_extra) ? aweme.text_extra : [])
      .map((t) => str(t.hashtag_name).trim())
      .filter(Boolean),
  ];
  const desc = str(aweme.desc);

  return {
    id: str(aweme.aweme_id || aweme.group_id),
    source: 'like',
    type: 'video',
    desc,
    create_time: num(aweme.create_time),
    duration_ms: num(aweme.duration),
    author: {
      nickname: str(author.nickname),
      uid: str(author.uid),
      sec_uid: safeSecUid(),
      follower_count: num(author.follower_count),
      signature: safeSignature(author.signature),
    },
    statistics: {
      digg: num(stats.digg_count),
      comment: num(stats.comment_count),
      share: num(stats.share_count),
      collect: num(stats.collect_count),
    },
    url: `https://www.douyin.com/video/${str(aweme.aweme_id || aweme.group_id)}`,
    cover: coverOf(video.cover?.url_list) || coverOf(video.origin_cover?.url_list),
    hashtags: hashtags.length ? hashtags : extractHashtags(desc),
    captured_at: capturedAt,
  };
}

// 关注列表里的一个账号。
function normalizeFollowing(user, capturedAt) {
  const nickname = str(user.nickname);
  const signature = safeSignature(user.signature);

  return {
    id: str(user.uid || user.short_id || user.unique_id),
    source: 'follow',
    type: 'account',
    desc: [nickname, signature].filter(Boolean).join(' / '),
    create_time: num(user.create_time),
    duration_ms: 0,
    author: {
      nickname,
      uid: str(user.uid),
      sec_uid: safeSecUid(),
      follower_count: num(user.follower_count),
      signature,
    },
    statistics: {
      digg: num(user.total_favorited),
      comment: 0,
      share: 0,
      collect: num(user.favoriting_count),
    },
    // 账号主页链接不带 sec_uid：那个串本身就是可直接定位到人的标识。
    url: 'https://www.douyin.com/user/',
    cover: coverOf(user.avatar_larger?.url_list) || coverOf(user.avatar_thumb?.url_list),
    hashtags: [],
    captured_at: capturedAt,
  };
}

// 官方 CLI 收藏项：作品真实 id 藏在分享链接里。
//
// BaseInfo.Id 是 int64，官方 CLI 序列化时按 float64 输出，尾部被抹平了
// （7452965553276341563 -> 7452965553276341000）。ShareInfo.Url 里的路径
// 才是没被抹的全精度 id，用它去抖音详情页才打得开。
function collectAwemeId(item) {
  const url = str(item?.ItemInfo?.ShareInfo?.Url);
  const matched = url.match(/\/(?:video|note|slides)\/(\d+)/);
  return matched ? matched[1] : str(item?.ItemInfo?.BaseInfo?.Id);
}

// 官方 CLI 收藏项：从 RelatedUserInfo 里按作品 id 反查作者。
//
// RelatedUserInfo 的键是「作品 id.作者 uid」，
// 所以要拿作品 id 去撞键的第一段，不能拿被抹平的 BaseInfo.Id 去撞。
function collectAuthor(item, awemeId) {
  const related = item.RelatedUserInfo || {};
  const key = Object.keys(related).find((k) => k.split('.')[0] === awemeId);
  const base = key ? related[key]?.BaseInfo || {} : {};
  return {
    nickname: str(base.Nickname),
    uid: key ? str(key.split('.')[1]) : '',
    sec_uid: safeSecUid(),
    follower_count: 0,
    signature: safeSignature(base.Signature),
  };
}

// 官方 CLI 收藏项：一条 Items。
function normalizeCollectItem(item, capturedAt) {
  const info = item?.ItemInfo || {};
  const base = info.BaseInfo || {};
  const stats = info.StatisticsInfo || {};
  const id = collectAwemeId(item);
  const shareUrl = str(info.ShareInfo?.Url);
  const isNote = shareUrl.includes('/share/note/');
  const desc = str(base.Desc || base.Caption);

  return {
    id,
    source: 'collect',
    type: 'video',
    desc,
    create_time: num(base.CreateTime),
    duration_ms: num(info.VideoInfo?.Duration),
    author: collectAuthor(item, id),
    statistics: {
      digg: num(stats.DiggCountI64),
      comment: num(stats.CommentCountI64),
      share: num(stats.ShareCountI64),
      collect: num(stats.CollectCount),
    },
    url: `https://www.douyin.com/${isNote ? 'note' : 'video'}/${id}`,
    cover: coverOf(info.VideoInfo?.Cover?.UrlList),
    hashtags: extractHashtags(desc),
    captured_at: capturedAt,
  };
}

// 把 raw/*.jsonl 里的每一页展开成记录数组。
export function normalizePages(source, pages) {
  const records = [];

  for (const page of pages) {
    const capturedAt = page.fetched_at;
    const res = page.response || {};

    if (source === 'like') {
      for (const aweme of res.aweme_list || []) records.push(normalizeAweme(aweme, capturedAt));
    } else if (source === 'follow') {
      for (const user of res.followings || []) records.push(normalizeFollowing(user, capturedAt));
    } else if (source === 'collect') {
      for (const item of res.Items || []) records.push(normalizeCollectItem(item, capturedAt));
    }
  }

  return records.filter((r) => r.id);
}

// 去重键：source + ':' + id。重复抓不产生重复行。
export const dedupKey = (record) => `${record.source}:${record.id}`;

// 合并多批记录，同键后者覆盖前者（数据更新，captured_at 取最新）。
export function dedupe(records) {
  const map = new Map();
  for (const r of records) map.set(dedupKey(r), r);
  return [...map.values()];
}

