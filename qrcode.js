/* Lightweight, zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Versions 1-24, ECC M) */
(function (global) {
  "use strict";

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1];
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  // ECC Level M block definitions for Versions 1..24:
  // [ecPerBlock, g1Blocks, g1DataCW, g2Blocks, g2DataCW]
  const ECC_M_SPEC = [
    null,
    [10, 1, 16, 0, 0],  // V1
    [16, 1, 28, 0, 0],  // V2
    [26, 1, 44, 0, 0],  // V3
    [18, 2, 32, 0, 0],  // V4
    [24, 2, 43, 0, 0],  // V5
    [16, 4, 27, 0, 0],  // V6
    [18, 4, 31, 0, 0],  // V7
    [22, 2, 38, 2, 39], // V8
    [22, 3, 36, 2, 37], // V9
    [26, 4, 43, 1, 44], // V10
    [30, 1, 50, 4, 51], // V11
    [22, 6, 36, 2, 37], // V12
    [22, 8, 37, 1, 38], // V13
    [24, 4, 40, 5, 41], // V14
    [24, 5, 41, 5, 42], // V15
    [28, 7, 45, 3, 46], // V16
    [28, 10, 46, 1, 47], // V17
    [26, 9, 43, 4, 44],  // V18
    [26, 3, 44, 11, 45], // V19
    [26, 3, 41, 13, 42], // V20
    [26, 17, 42, 0, 0],  // V21
    [28, 17, 46, 0, 0],  // V22
    [28, 4, 47, 14, 48], // V23
    [28, 6, 45, 14, 46]  // V24
  ];

  const ALIGN_POS = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
    [6, 28, 50, 72, 94],
    [6, 26, 50, 74, 98],
    [6, 30, 54, 78, 102],
    [6, 28, 54, 80, 106]
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
  }

  function pickVersion(byteLen) {
    for (let v = 1; v < ECC_M_SPEC.length; v++) {
      const s = ECC_M_SPEC[v];
      const totalDataCW = s[1] * s[2] + s[3] * s[4];
      const ccBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + ccBits + byteLen * 8;
      if (neededBits <= totalDataCW * 8) return v;
    }
    throw new Error("QR payload too long (max V24 ECC-M)");
  }

  function buildCodewords(bytes, version) {
    const [ecPerBlock, g1B, g1D, g2B, g2D] = ECC_M_SPEC[version];
    const totalDataCW = g1B * g1D + g2B * g2D;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0x4, 4); // Byte mode
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const maxBits = totalDataCW * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCW = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCW.push(b);
    }
    const pads = [0xec, 0x11];
    let pIdx = 0;
    while (dataCW.length < totalDataCW) {
      dataCW.push(pads[pIdx++ & 1]);
    }

    const blocks = [];
    const ecs = [];
    let offset = 0;
    for (let i = 0; i < g1B; i++) {
      const blk = dataCW.slice(offset, offset + g1D);
      offset += g1D;
      blocks.push(blk);
      ecs.push(rsRemainder(blk, ecPerBlock));
    }
    for (let i = 0; i < g2B; i++) {
      const blk = dataCW.slice(offset, offset + g2D);
      offset += g2D;
      blocks.push(blk);
      ecs.push(rsRemainder(blk, ecPerBlock));
    }

    const out = [];
    const maxDataLen = Math.max(g1D, g2D);
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < blocks.length; b++) {
        if (i < blocks[b].length) out.push(blocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecs.length; b++) {
        out.push(ecs[b][i]);
      }
    }
    return out;
  }

  function makeBaseMatrix(version) {
    const size = 17 + 4 * version;
    const mat = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      mat[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const dark =
            (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
            (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6)) ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
          setFunc(r, c, dark);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, (i & 1) === 0);
      setFunc(i, 6, (i & 1) === 0);
    }

    // Alignment patterns
    const pos = ALIGN_POS[version];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const cr = pos[i], cc = pos[j];
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist !== 1);
          }
        }
      }
    }

    // Reserve format info + dark module
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
      setFunc(size - 1 - i, 8, false);
    }
    setFunc(size - 8, 8, true);

    // Version info for v >= 7
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) {
        rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
      }
      const bits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(b, a, dark);
        setFunc(a, b, dark);
      }
    }

    return { size, mat, isFunc };
  }

  function placeData(mat, isFunc, size, codewords) {
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? (size - 1 - step) : step;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (isFunc[r][c]) continue;
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          mat[r][c] = dark;
        }
      }
      upward = !upward;
    }
  }

  function formatBitsForMask(mask) {
    // ECC Level M = 0b00
    const data = (0 << 3) | (mask & 7);
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function applyFormat(mat, size, mask) {
    const bits = formatBitsForMask(mask);
    const bitAt = i => (bits >> i) & 1;

    // Copy 1: top-left (MSB=14 at (8,0) .. LSB=0 at (0,8))
    const coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let i = 0; i < 15; i++) {
      const [r, c] = coords1[i];
      mat[r][c] = bitAt(14 - i);
    }

    // Copy 2: bottom-left (14..8) and top-right (7..0)
    for (let i = 0; i < 7; i++) {
      mat[size - 1 - i][8] = bitAt(14 - i);
    }
    for (let i = 0; i < 8; i++) {
      mat[8][size - 8 + i] = bitAt(7 - i);
    }
    mat[size - 8][8] = 1;
  }

  const MASK_FNS = [
    (r, c) => ((r + c) & 1) === 0,
    (r) => (r & 1) === 0,
    (r, c) => (c % 3) === 0,
    (r, c) => ((r + c) % 3) === 0,
    (r, c) => (((r >> 1) + Math.floor(c / 3)) & 1) === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => ((((r * c) % 2) + ((r * c) % 3)) & 1) === 0,
    (r, c) => ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0
  ];

  function calcPenalty(mat, size) {
    let penalty = 0;
    // Rule 1: adjacent runs >= 5
    for (let r = 0; r < size; r++) {
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (mat[r][c] === mat[r][c - 1]) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (mat[r][c] === mat[r - 1][c]) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runLen = 1;
        }
      }
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }
    // Rule 3: finder-like patterns
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        const a = mat[r][c], b = mat[r][c + 1], d = mat[r][c + 2], e = mat[r][c + 3],
              f = mat[r][c + 4], g = mat[r][c + 5], h = mat[r][c + 6], i = mat[r][c + 7],
              j = mat[r][c + 8], k = mat[r][c + 9], l = mat[r][c + 10];
        if ((a && !b && d && e && f && !g && h && !i && !j && !k && !l) ||
            (!a && !b && !d && !e && f && !g && h && i && j && !k && l)) {
          penalty += 40;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      for (let r = 0; r <= size - 11; r++) {
        const a = mat[r][c], b = mat[r + 1][c], d = mat[r + 2][c], e = mat[r + 3][c],
              f = mat[r + 4][c], g = mat[r + 5][c], h = mat[r + 6][c], i = mat[r + 7][c],
              j = mat[r + 8][c], k = mat[r + 9][c], l = mat[r + 10][c];
        if ((a && !b && d && e && f && !g && h && !i && !j && !k && !l) ||
            (!a && !b && !d && !e && f && !g && h && i && j && !k && l)) {
          penalty += 40;
        }
      }
    }
    // Rule 4: dark ratio balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += mat[r][c];
    }
    const total = size * size;
    const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
    penalty += k * 10;
    return penalty;
  }

  function encode(text) {
    const bytes = toUtf8Bytes(String(text));
    const version = pickVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const { size, mat, isFunc } = makeBaseMatrix(version);
    placeData(mat, isFunc, size, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMat = null;

    for (let mask = 0; mask < 8; mask++) {
      const fn = MASK_FNS[mask];
      const cand = mat.map(row => new Uint8Array(row));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!isFunc[r][c] && fn(r, c)) cand[r][c] ^= 1;
        }
      }
      applyFormat(cand, size, mask);
      const score = calcPenalty(cand, size);
      if (score < bestScore) {
        bestScore = score;
        bestMask = mask;
        bestMat = cand;
      }
    }

    return { version, size, mask: bestMask, modules: bestMat };
  }

  function drawToCanvas(ctx, qr, x, y, pixelSize, options) {
    const opts = options || {};
    const quiet = opts.quiet !== undefined ? opts.quiet : 4;
    const darkColor = opts.dark || "#1F1B18";
    const lightColor = opts.light || "#FFFFFF";
    const totalModules = qr.size + quiet * 2;
    const cell = Math.max(1, Math.floor(pixelSize / totalModules));
    const actualSize = cell * totalModules;
    const ox = Math.round(x + (pixelSize - actualSize) / 2);
    const oy = Math.round(y + (pixelSize - actualSize) / 2);

    ctx.fillStyle = lightColor;
    ctx.fillRect(ox, oy, actualSize, actualSize);

    ctx.fillStyle = darkColor;
    for (let r = 0; r < qr.size; r++) {
      const row = qr.modules[r];
      const py = oy + (r + quiet) * cell;
      for (let c = 0; c < qr.size; c++) {
        if (row[c]) {
          ctx.fillRect(ox + (c + quiet) * cell, py, cell, cell);
        }
      }
    }
    return { x: ox, y: oy, size: actualSize, cell };
  }

  function toDataUrl(text, targetSize, options) {
    const qr = encode(text);
    const quiet = (options && options.quiet !== undefined) ? options.quiet : 4;
    const totalModules = qr.size + quiet * 2;
    const cell = Math.max(2, Math.floor((targetSize || 220) / totalModules));
    const dim = cell * totalModules;
    const canvas = document.createElement("canvas");
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    drawToCanvas(ctx, qr, 0, 0, dim, Object.assign({}, options, { quiet }));
    return canvas.toDataURL("image/png");
  }

  global.ChagaoQR = { encode, drawToCanvas, toDataUrl };
})(typeof window !== "undefined" ? window : globalThis);
