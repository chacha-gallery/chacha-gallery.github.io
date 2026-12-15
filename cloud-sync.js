/* Lightweight, zero-dependency Supabase RPC client + pure-JS SHA-256 for Chagao Gallery */
(function (global) {
  "use strict";

  const HASH_SALT = "chacha-gallery:passphrase:v1:";

  const WEAK_CODES = new Set([
    "123456", "1234567", "12345678", "123456789", "1234567890",
    "000000", "111111", "222222", "333333", "444444", "555555",
    "666666", "777777", "888888", "999999", "654321", "88888888",
    "abcdef", "qwerty", "password", "admin123", "chagao", "chacha",
    "chacha123", "chagao123", "茶稿图鉴", "茶稿打卡", "茶稿123", "茶稿1234"
  ]);

  // Pure-JS SHA-256 (UTF-8) so passphrase hashing works identically across HTTPS, HTTP, file:// and older WebViews
  const K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function utf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(str);
    }
    const arr = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) arr.push(c);
      else if (c < 0x800) arr.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const c2 = str.charCodeAt(++i);
        const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        arr.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        arr.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(arr);
  }

  function sha256Hex(str) {
    const data = utf8Bytes(String(str));
    const bitLen = data.length * 8;
    const totalLen = Math.ceil((data.length + 9) / 64) * 64;
    const buf = new Uint8Array(totalLen);
    buf.set(data);
    buf[data.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(totalLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let offset = 0; offset < totalLen; offset += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map(n => n.toString(16).padStart(8, "0"))
      .join("");
  }

  function normalizePassphrase(raw) {
    let s = String(raw || "").trim();
    if (typeof s.normalize === "function") s = s.normalize("NFKC");
    return s.replace(/\s+/g, "");
  }

  function maskPassphrase(norm) {
    const chars = Array.from(norm);
    if (chars.length <= 4) return chars[0] + "***";
    if (chars.length <= 6) return chars.slice(0, 2).join("") + "***" + chars.slice(-1).join("");
    return chars.slice(0, 2).join("") + "****" + chars.slice(-2).join("");
  }

  function validatePassphrase(raw) {
    const norm = normalizePassphrase(raw);
    const chars = Array.from(norm);
    if (chars.length < 6) {
      return { ok: false, reason: "暗号至少需要 6 个字/字符（推荐「昵称 + 4位数字」，如：芋泥波波0812）" };
    }
    if (chars.length > 48) {
      return { ok: false, reason: "暗号长度请控制在 48 字以内" };
    }
    const lower = norm.toLowerCase();
    if (WEAK_CODES.has(lower) || /^(.)\1+$/.test(norm)) {
      return { ok: false, reason: "这个暗号太常见啦，容易和别人撞车，请在昵称后加上专属数字哦~" };
    }
    return {
      ok: true,
      normalized: norm,
      masked: maskPassphrase(norm),
      hash: sha256Hex(HASH_SALT + norm)
    };
  }

  function getConfig() {
    const cfg = global.CHAGAO_SYNC_CONFIG || {};
    const url = String(cfg.supabaseUrl || "").trim().replace(/\/+$/, "");
    const key = String(cfg.supabaseKey || "").trim();
    if (!url || !key) return null;
    if (!/^https:\/\/[a-z0-9.-]+/i.test(url)) return null;
    if (/sb_secret_|service_role/i.test(key)) return null;
    return { url, key };
  }

  function isConfigured() {
    return getConfig() !== null;
  }

  function buildHeaders(key) {
    const headers = {
      "Content-Type": "application/json",
      "apikey": key
    };
    // Legacy JWT anon key needs Authorization: Bearer; new sb_publishable_* key must only use apikey.
    if (key.startsWith("eyJ") && key.split(".").length === 3) {
      headers["Authorization"] = "Bearer " + key;
    }
    return headers;
  }

  async function callRpc(fnName, payload, options) {
    const cfg = getConfig();
    if (!cfg) {
      const err = new Error("CLOUD_NOT_CONFIGURED");
      err.code = "NOT_CONFIGURED";
      throw err;
    }
    const opts = options || {};
    const controller = (!opts.keepalive && typeof AbortController !== "undefined") ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), opts.timeoutMs || 10000) : null;
    try {
      const fetchOpts = {
        method: "POST",
        headers: buildHeaders(cfg.key),
        body: JSON.stringify(payload || {})
      };
      if (opts.keepalive) fetchOpts.keepalive = true;
      if (controller) fetchOpts.signal = controller.signal;
      const res = await fetch(`${cfg.url}/rest/v1/rpc/${fnName}`, fetchOpts);
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) {}
      if (!res.ok) {
        const err = new Error((data && (data.message || data.error)) || `HTTP_${res.status}`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function load(codeHash, options) {
    return callRpc("sync_load", { p_code_hash: codeHash }, options);
  }

  function save(codeHash, stateCode, markedCount, ownedCount, expectedRev, options) {
    return callRpc("sync_save", {
      p_code_hash: codeHash,
      p_state_code: stateCode,
      p_marked_count: markedCount,
      p_owned_count: ownedCount,
      p_expected_rev: expectedRev === undefined ? null : expectedRev
    }, options);
  }

  function formatCloudTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  global.ChagaoCloud = {
    sha256Hex,
    normalizePassphrase,
    maskPassphrase,
    validatePassphrase,
    isConfigured,
    buildHeaders,
    load,
    save,
    formatCloudTime
  };
})(typeof window !== "undefined" ? window : globalThis);
