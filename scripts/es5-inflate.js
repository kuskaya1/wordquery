/*!
 * ES5 gzip/deflate 解压回退（RFC 1951 / RFC 1952）。
 * 仅在现代浏览器缺少 DecompressionStream 时使用；语法严格保持 ES5。
 * 输入：Uint8Array（gzip 或 zlib 包装或裸 deflate），输出：Uint8Array。
 */
(function (root) {
  'use strict';

  var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  var FIXED_LL = new Uint8Array(288);
  var FIXED_D = new Uint8Array(30);
  var i;
  for (i = 0; i < 288; i++) FIXED_LL[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
  for (i = 0; i < 30; i++) FIXED_D[i] = 5;

  function buildTree(lengths, maxLen) {
    var counts = new Int32Array(maxLen + 1);
    var offs = new Int32Array(maxLen + 1);
    var n = lengths.length, k;
    for (k = 0; k < n; k++) counts[lengths[k]]++;
    var left = 1;
    for (k = 1; k <= maxLen; k++) {
      left <<= 1;
      left -= counts[k];
      if (left < 0) throw new Error('invalid Huffman code lengths');
    }
    offs[1] = 0;
    for (k = 1; k < maxLen; k++) offs[k + 1] = offs[k] + counts[k];
    var syms = new Int32Array(n);
    for (k = 0; k < n; k++) {
      if (lengths[k]) syms[offs[lengths[k]]++] = k;
    }
    return { counts: counts, syms: syms, maxLen: maxLen };
  }

  var FIXED_LL_TREE = buildTree(FIXED_LL, 9);
  var FIXED_D_TREE = buildTree(FIXED_D, 5);

  function inflateRaw(src, start, expectedSize) {
    var pos = start, bitBuf = 0, bitCnt = 0, len = src.length;
    function bits(n) {
      while (bitCnt < n) {
        if (pos >= len) throw new Error('unexpected end of deflate stream');
        bitBuf |= src[pos++] << bitCnt;
        bitCnt += 8;
      }
      var v = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCnt -= n;
      return v;
    }
    function decode(tree) {
      var code = 0, first = 0, index = 0, counts = tree.counts, syms = tree.syms;
      for (var l = 1; l <= tree.maxLen; l++) {
        code |= bits(1);
        var c = counts[l];
        if (code - c < first) return syms[index + (code - first)];
        index += c;
        first = (first + c) << 1;
        code <<= 1;
      }
      throw new Error('invalid Huffman code');
    }
    var cap = expectedSize > 0 ? expectedSize : 65536;
    var out = new Uint8Array(cap), olen = 0;
    function ensure(add) {
      if (olen + add <= out.length) return;
      var next = out.length * 2;
      while (next < olen + add) next *= 2;
      var grown = new Uint8Array(next);
      grown.set(out.subarray(0, olen));
      out = grown;
    }
    var last = 0;
    while (!last) {
      last = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        if (pos + 4 > len) throw new Error('unexpected end of stored block');
        var blen = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        ensure(blen);
        for (var s = 0; s < blen; s++) out[olen++] = src[pos++];
      } else if (type === 1 || type === 2) {
        var llTree, dTree;
        if (type === 1) {
          llTree = FIXED_LL_TREE;
          dTree = FIXED_D_TREE;
        } else {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          var cl = new Uint8Array(19), ci;
          for (ci = 0; ci < hclen; ci++) cl[CLORDER[ci]] = bits(3);
          var clTree = buildTree(cl, 7);
          var all = new Uint8Array(hlit + hdist), ai = 0;
          while (ai < all.length) {
            var sym = decode(clTree);
            if (sym < 16) {
              all[ai++] = sym;
            } else {
              var rep, val = 0;
              if (sym === 16) {
                if (ai === 0) throw new Error('invalid repeat');
                val = all[ai - 1]; rep = 3 + bits(2);
              } else if (sym === 17) {
                rep = 3 + bits(3);
              } else {
                rep = 11 + bits(7);
              }
              while (rep-- > 0) all[ai++] = val;
            }
          }
          llTree = buildTree(all.subarray(0, hlit), 15);
          dTree = buildTree(all.subarray(hlit), 15);
        }
        for (;;) {
          var sym2 = decode(llTree);
          if (sym2 < 256) {
            ensure(1);
            out[olen++] = sym2;
          } else if (sym2 === 256) {
            break;
          } else {
            var li = sym2 - 257;
            if (li >= 29) throw new Error('invalid length symbol');
            var length = LBASE[li] + bits(LEXT[li]);
            var dsym = decode(dTree);
            if (dsym >= 30) throw new Error('invalid distance symbol');
            var dist = DBASE[dsym] + bits(DEXT[dsym]);
            if (dist > olen) throw new Error('distance too far back');
            ensure(length);
            var from = olen - dist;
            for (var r = 0; r < length; r++) out[olen++] = out[from + r];
          }
        }
      } else {
        throw new Error('invalid deflate block type');
      }
    }
    return out.subarray(0, olen);
  }

  root.__wqInflate = function (input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var start = 0, n = bytes.length;
    if (n < 2) throw new Error('invalid compressed data');
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      var flags = bytes[3];
      start = 10;
      if (flags & 4) {
        var xlen = bytes[start] | (bytes[start + 1] << 8);
        start += 2 + xlen;
      }
      if (flags & 8) {
        while (start < n && bytes[start] !== 0) start++;
        start++;
      }
      if (flags & 16) {
        while (start < n && bytes[start] !== 0) start++;
        start++;
      }
      if (flags & 2) start += 2;
      var isize = bytes[n - 4] | (bytes[n - 3] << 8) | (bytes[n - 2] << 16) | (bytes[n - 1] << 24);
      return inflateRaw(bytes, start, isize >>> 0);
    }
    // zlib 包装（RFC 1950）或裸 deflate
    var cmf = bytes[0], flg = bytes[1];
    if ((cmf & 0x0f) === 8 && (((cmf << 8) | flg) % 31) === 0) start = 2;
    return inflateRaw(bytes, start, 0);
  };
  /* ===== base64 / UTF-8 / 异步解码统一入口（ES5） ===== */
  var B64 = new Int16Array(128);
  for (i = 0; i < 128; i++) B64[i] = -1;
  var B64CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (i = 0; i < 64; i++) B64[B64CHARS.charCodeAt(i)] = i;

  root.__wqB64ToBytes = function (b64) {
    if (typeof atob === 'function') {
      var bin = atob(b64);
      var fast = new Uint8Array(bin.length);
      for (var k = 0; k < bin.length; k++) fast[k] = bin.charCodeAt(k);
      return fast;
    }
    // 纯 ES5 base64 回退（无 atob 的老浏览器）
    var len = b64.length, out = new Uint8Array((len >> 2) * 3 + 3), o = 0, acc = 0, bits = 0;
    for (var j = 0; j < len; j++) {
      var c = b64.charCodeAt(j);
      if (c === 61) break; // '='
      var v = c < 128 ? B64[c] : -1;
      if (v < 0) continue;
      acc = (acc << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[o++] = (acc >>> bits) & 255;
      }
    }
    return out.subarray(0, o);
  };

  root.__wqUtf8 = function (bytes) {
    if (typeof TextDecoder === 'function') return new TextDecoder('utf-8').decode(bytes);
    var out = '', parts = [], n = bytes.length, i2 = 0;
    while (i2 < n) {
      var c = bytes[i2++];
      if (c < 128) {
        parts.push(String.fromCharCode(c));
      } else if (c >= 194 && c < 224) {
        var c2 = bytes[i2++];
        parts.push(String.fromCharCode(((c & 31) << 6) | (c2 & 63)));
      } else if (c >= 224 && c < 240) {
        var c3 = bytes[i2++], c4 = bytes[i2++];
        parts.push(String.fromCharCode(((c & 15) << 12) | ((c3 & 63) << 6) | (c4 & 63)));
      } else if (c >= 240 && c < 248) {
        var e2 = bytes[i2++], e3 = bytes[i2++], e4 = bytes[i2++];
        var cp = (((c & 7) << 18) | ((e2 & 63) << 12) | ((e3 & 63) << 6) | (e4 & 63)) - 0x10000;
        parts.push(String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023)));
      } else {
        parts.push('\ufffd');
      }
      if (parts.length >= 4096) { out += parts.join(''); parts.length = 0; }
    }
    return out + parts.join('');
  };

  /**
   * 异步解压 gzip→base64 文本：优先原生 DecompressionStream，缺失时回退到纯 ES5 inflate。
   * 回调形式 cb(err, text)，不依赖 Promise。
   */
  root.__wqDecodeGzipB64 = function (b64, cb) {
    setTimeout(function () {
      try {
        var bytes = root.__wqB64ToBytes(b64);
        if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
          throw new Error('内嵌词库不是有效的 gzip 数据');
        }
        if (typeof DecompressionStream === 'function' && typeof Blob === 'function' && typeof Response === 'function') {
          var stream;
          try {
            stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          } catch (e) {
            throw e;
          }
          new Response(stream).text().then(function (t) { cb(null, t); }, function (e) { cb(e); });
          return;
        }
        cb(null, root.__wqUtf8(root.__wqInflate(bytes)));
      } catch (e) {
        cb(e);
      }
    }, 0);
  };

  /** 同步解压（仅用于小块词条按需解码，避免 UI 闪烁） */
  root.__wqDecodeGzipB64Sync = function (b64) {
    var bytes = root.__wqB64ToBytes(b64);
    if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      throw new Error('invalid gzip data');
    }
    return root.__wqUtf8(root.__wqInflate(bytes));
  };
})(typeof window !== 'undefined' ? window : this);
