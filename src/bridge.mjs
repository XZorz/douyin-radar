// 能力层：封装 opencli（浏览器桥接）与抖音官方开放平台 CLI 的调用。
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const OPENCLI_ENTRY =
  process.env.OPENCLI_ENTRY
  || 'C:/nvm4w/nodejs/node_modules/@jackwener/opencli/dist/src/main.js';

const OPENCLI_SESSION = process.env.OPENCLI_SESSION || 'dy';

const DOUYIN_CLI =
  process.env.DOUYIN_OPEN_CLI
  || path.join(process.env.LOCALAPPDATA || '', 'douyin-open-cli', 'bin', 'douyin-open-cli.exe');

const MAX_BUFFER = 256 * 1024 * 1024;

export const bridgeConfig = {
  opencliEntry: OPENCLI_ENTRY,
  session: OPENCLI_SESSION,
  douyinCli: DOUYIN_CLI,
};

// 跑 opencli doctor，确认 daemon 与扩展都在线。
export function doctor() {
  const r = spawnSync(process.execPath, [OPENCLI_ENTRY, 'doctor'], {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  const output = `${r.stdout || ''}${r.stderr || ''}`.trim();
  const connected = /Extension:\s*connected/.test(output);
  return { ok: r.status === 0 && connected, connected, output };
}

// 在已连接的 Chrome 会话里执行一段 JS，返回页面求值的结果。
// 页面侧约定：成功返回 JSON 字符串，失败返回 { __error: '...' }。
export function execEval(js, session = OPENCLI_SESSION) {
  const r = spawnSync(
    process.execPath,
    [OPENCLI_ENTRY, 'browser', session, 'eval', js],
    { encoding: 'utf8', maxBuffer: MAX_BUFFER },
  );

  if (r.error) throw new Error(`opencli eval 启动失败: ${r.error.message}`);
  if (r.status !== 0) {
    const why = `${r.stderr || ''}`.replace(/\s+/g, ' ').trim();
    throw new Error(`opencli eval 退出码 ${r.status}: ${why || '无 stderr'}`);
  }

  const raw = `${r.stdout || ''}`.trim();
  if (!raw) throw new Error('opencli eval 没有输出');

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw;
  }

  if (parsed && typeof parsed === 'object' && parsed.__error) {
    throw new Error(`页面执行失败: ${parsed.__error}`);
  }
  return parsed;
}

// 调用抖音官方开放平台 CLI（收藏列表用），返回解析后的 JSON。
export function execDouyinCli(args) {
  const r = spawnSync(DOUYIN_CLI, args, {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });

  if (r.error) throw new Error(`douyin-open-cli 启动失败: ${r.error.message}`);

  const stdout = `${r.stdout || ''}`.trim();
  if (!stdout) {
    const why = `${r.stderr || ''}`.replace(/\s+/g, ' ').trim();
    throw new Error(`douyin-open-cli 没有输出: ${why || '无 stderr'}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (e) {
    throw new Error(`douyin-open-cli 输出不是合法 JSON: ${e.message}`);
  }

  if (parsed.ok === false) {
    const detail = parsed.error?.details || parsed.message || parsed.error_msg || '未知错误';
    throw new Error(`douyin-open-cli 调用失败: ${JSON.stringify(detail).slice(0, 300)}`);
  }
  return parsed;
}

// 拼一个「在页面里 fetch 抖音 web 接口」的 JS 片段。
// 查询串用 String.fromCharCode(38) 拼 '&'，彻底避开 shell / cmd 的解析问题。
export function buildFetchJs(baseUrl, pairs, extraHeaders = {}) {
  const query = pairs
    .map(([k, v]) => `${encodeURIComponent(String(k))}=${encodeURIComponent(String(v))}`)
    .join('__AMP__');
  const headers = Object.entries(extraHeaders)
    .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(String(v))}`)
    .join(',');

  return `(async()=>{try{
    const A=String.fromCharCode(38);
    const u=${JSON.stringify(`${baseUrl}?__AMP__${query}`)}.split('__AMP__').join(A);
    const res=await fetch(u,{credentials:'include',headers:{accept:'application/json'${headers ? `,${headers}` : ''}}});
    const text=await res.text();
    let data;
    try{data=JSON.parse(text);}catch(e){return JSON.stringify({__error:'HTTP '+res.status+' 返回非 JSON: '+text.slice(0,200)});}
    return JSON.stringify(data);
  }catch(e){return JSON.stringify({__error:String((e&&e.message)||e)});}})()`;
}
