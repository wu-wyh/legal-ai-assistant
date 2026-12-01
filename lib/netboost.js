'use strict';
/**
 * 网络加速：DNS 预解析缓存 + keep-alive 连接复用。
 * 实测本机 DNS 对模型域名偶发 ENOTFOUND / 数秒超时，是耗时长与 fetch failed 的主因。
 * 本模块周期性提前解析域名并缓存 IP，请求时直接使用缓存，
 * 并用内置 https Agent 复用 TLS 连接。零第三方依赖。
 */
const dns = require('dns');
const http = require('http');
const https = require('https');

const cache = new Map(); /* host -> { ips, family, at } */
const TTL = 10 * 60 * 1000;
const REFRESH = 60 * 1000;

function resolveHost(host) {
  return new Promise((resolve) => {
    dns.resolve4(host, (err, ips) => {
      if (!err && ips && ips.length) {
        cache.set(host, { ips, family: 4, at: Date.now() });
        return resolve(true);
      }
      dns.resolve6(host, (err6, ips6) => {
        if (!err6 && ips6 && ips6.length) {
          cache.set(host, { ips: ips6, family: 6, at: Date.now() });
          return resolve(true);
        }
        resolve(false);
      });
    });
  });
}

/** 启动预热 + 周期刷新（刷新失败保留旧缓存直到 TTL 过期） */
function warm(host) {
  if (!host) return;
  resolveHost(host).then((ok) => {
    if (ok) console.log('[netboost] DNS 预解析完成:', host, '->', cache.get(host).ips.join(','));
    else console.warn('[netboost] DNS 预解析失败（稍后自动重试）:', host);
  });
  const timer = setInterval(() => { resolveHost(host); }, REFRESH);
  timer.unref();
}

/** 自定义 lookup：命中新鲜缓存直接返回 IP，否则回退系统解析 */
function lookup(hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  const wantFamily = options && options.family;
  const all = options && options.all;
  const hit = cache.get(hostname);
  if (hit && Date.now() - hit.at < TTL && (!wantFamily || wantFamily === hit.family)) {
    if (all) {
      const addrs = hit.ips.map((address) => ({ address, family: hit.family }));
      return process.nextTick(() => callback(null, addrs));
    }
    return process.nextTick(() => callback(null, hit.ips[0], hit.family));
  }
  return dns.lookup(hostname, options, callback);
}

const agent = new https.Agent({ keepAlive: true, keepAliveMsecs: 30000, lookup });

/**
 * 内置 https 请求（支持流式逐块回调）。
 * onData 存在时为流式：每块回调一次，结束时 resolve { status, headers }；
 * 否则聚合完整 body 后 resolve { status, headers, body }。
 */
function request(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 90000, onData = null, signal = null, maxBytes = 2 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return reject(Object.assign(new Error('仅支持 http/https 模型接口'), { code: 'LLM_BAD_URL' }));
    }
    const transport = u.protocol === 'https:' ? https : http;
    const options = { method, headers, timeout: timeoutMs };
    if (u.protocol === 'https:') options.agent = agent;

    let settled = false;
    let abortHandler = null;
    const cleanup = () => {
      if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };

    const req = transport.request(u, options, (res) => {
      res.setEncoding('utf8');
      let received = 0;
      const acceptChunk = (chunk) => {
        received += Buffer.byteLength(chunk);
        if (received <= maxBytes) return true;
        req.destroy(Object.assign(new Error('模型响应内容过大'), { code: 'LLM_RESPONSE_TOO_LARGE' }));
        return false;
      };
      if (onData) {
        res.on('data', (chunk) => {
          if (!acceptChunk(chunk)) return;
          try { onData(chunk); } catch (_) { /* 忽略 */ }
        });
        res.on('end', () => finish(resolve, { status: res.statusCode, headers: res.headers }));
      } else {
        let buf = '';
        res.on('data', (chunk) => {
          if (acceptChunk(chunk)) buf += chunk;
        });
        res.on('end', () => finish(resolve, { status: res.statusCode, headers: res.headers, body: buf }));
      }
      res.on('error', (e) => finish(reject, e));
    });
    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('模型响应超时，请稍后重试或缩短文本'), { code: 'LLM_TIMEOUT' }));
    });
    if (signal) {
      abortHandler = () => {
        req.destroy(Object.assign(new Error('客户端已断开，中止上游请求'), { code: 'CLIENT_ABORT' }));
      };
      if (signal.aborted) abortHandler();
      else signal.addEventListener('abort', abortHandler, { once: true });
    }
    req.on('error', (e) => finish(reject, e));
    if (body) req.write(body);
    req.end();
  });
}

module.exports = { warm, request };
