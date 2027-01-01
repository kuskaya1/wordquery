/*!
 * translate-engine-enzh.js —— WordQuery 英→中离线引擎（ES5，零网络请求）
 *
 * 设计原则：
 *   1. 不重复内嵌大词典：通过 lookup(word) 回调复用页面已有的 30,000 / 770,611 词内嵌词库。
 *   2. 内置轻量短语、功能词、专名反查表（来自 translate-dict.js），保证无词库时也能基础工作。
 *   3. 未覆盖英文单词保留原文，不臆造中文；覆盖清单与提示交给 UI 展示。
 *
 * 依赖：window.__WQ_TRANSLATE_DICT__、window.__WQ_TRANSLATE__（translateZhEn / MAX_CHARS）
 */
(function () {
  'use strict';

  var DICT = window.__WQ_TRANSLATE_DICT__;
  var ENGINE = window.__WQ_TRANSLATE__;
  if (!DICT || !ENGINE) return;

  var EN_WORDS = DICT.EN_WORDS || {};
  var EN_PHRASES = DICT.EN_PHRASES || {};
  var MAX_CHARS = ENGINE.MAX_CHARS || 2000;
  var EN_PUNCT = {
    ',': '\uff0c', '.': '\u3002', '?': '\uff1f', '!': '\uff01',
    ':': '\uff1a', ';': '\uff1b', '(': '\uff08', ')': '\uff09',
    '[': '\uff3b', ']': '\uff3d', '-': '-', '\u2014': '\u2014',
    '/': '/', '+': '+', '&': '&', '%': '%', '@': '@'
  };
  var ADJ_ZH = {
    '\u597d': 1, '\u574f': 1, '\u5927': 1, '\u5c0f': 1, '\u5f88\u68d2': 1,
    '\u5f00\u5fc3': 1, '\u6f02\u4eae': 1, '\u91cd\u8981': 1,
    '\u6709\u8da3': 1, '\u4e30\u5bcc': 1, '\u5feb': 1, '\u6162': 1,
    '\u65b0': 1, '\u65e7': 1, '\u7f8e\u4e3d': 1, '\u660e\u767d': 1
  };
  var TIME_ZH_EN = {
    '\u4eca\u5929': 1, '\u660e\u5929': 1, '\u6628\u5929': 1, '\u73b0\u5728': 1,
    '\u8fd9\u91cc': 1, '\u90a3\u91cc': 1, '\u4eca\u5e74': 1, '\u660e\u5e74': 1, '\u53bb\u5e74': 1
  };
  var DEGREE_ZH = { '\u6700': 1, '\u5f88': 1, '\u975e\u5e38': 1, '\u66f4': 1, '\u592a': 1, '\u771f\u7684': 1 };
  var WH_EN = { 'where': '\u54ea\u91cc', 'what': '\u4ec0\u4e48', 'who': '\u8c01', 'why': '\u4e3a\u4ec0\u4e48', 'when': '\u4ec0\u4e48\u65f6\u5019', 'how': '\u600e\u4e48', 'which': '\u54ea\u4e2a' };
  var AUX_BE = { 'am': 1, 'is': 1, 'are': 1, 'was': 1, 'were': 1, 'be': 1 };
  var AUX_DO = { 'do': 1, 'does': 1, 'did': 1, "don't": 1, "doesn't": 1, "didn't": 1 };
  var AUX_MODAL = { 'can': 1, 'could': 1, 'will': 1, 'would': 1, 'should': 1, 'must': 1, 'may': 1, 'might': 1 };
  var PROPER_REV = {};
  var PHRASE_MAP = {};

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }
  function drop(u) { u.zh = ''; u.drop = true; }
  function isCJK(c) { return c >= '\u4e00' && c <= '\u9fff'; }
  function isContent(u) {
    return !!u && !u.drop && u.kind !== 'punct' && u.kind !== 'space' && u.kind !== 'particle';
  }
  function firstContent(list, from) {
    for (var i = (from || 0); i < list.length; i++) if (isContent(list[i])) return list[i];
    return null;
  }
  function lastContentBefore(list, end) {
    for (var i = end - 1; i >= 0; i--) if (isContent(list[i])) return list[i];
    return null;
  }

  /* 由中文 PROPER 表反向生成专名英译表，避免重复维护大词表 */
  (function buildMaps() {
    var p = DICT.PROPER || {}, k, v;
    for (k in p) {
      if (!has(p, k)) continue;
      v = typeof p[k] === 'string' ? p[k] : (p[k] && p[k].en);
      if (!v) continue;
      if (v.slice(0, 4) === 'the ') v = v.slice(4);
      if (v.indexOf(' ') < 0 && v.length <= 2) continue; // 跳过单字姓氏等易冲突项
      PROPER_REV[v.toLowerCase()] = { zh: k, display: v };
    }
    for (k in EN_PHRASES) if (has(EN_PHRASES, k)) PHRASE_MAP[k.toLowerCase()] = EN_PHRASES[k];
    for (k in EN_WORDS) if (has(EN_WORDS, k)) {
      if (!has(PHRASE_MAP, k.toLowerCase())) PHRASE_MAP[k.toLowerCase()] = EN_WORDS[k];
    }
  })();

  function extractZhMeaning(entry) {
    var t = entry && entry.exact !== undefined ? entry.exact : entry;
    if (!t || typeof t !== 'string' && !Array.isArray(t)) return null;
    var m = Array.isArray(t) ? t[2] : t;
    if (typeof m !== 'string' || !m) return null;
    var clean = m.replace(/\b(?:n|vt|vi|v|adj|adv|prep|conj|pron|int|num|art|aux|abbr|pl)\.\s*/gi, '');
    var parts = clean.split(/[\n\r,;\uff0c\uff1b]/), out = [], i, s;
    for (i = 0; i < parts.length; i++) {
      s = parts[i].replace(/^\s*[a-z]+\.\s*/i, '').trim();
      if (isCJK(s.charAt(0)) && s.length <= 14) {
        out.push(s);
        if (out.length >= 2) break;
      }
    }
    return out.length ? out.join('\u3001') : null;
  }

  function stemCandidates(w) {
    var out = [], base, i;
    if (w.length > 4 && /ies$/.test(w)) out.push(w.slice(0, -3) + 'y');
    if (w.length > 3 && /ing$/.test(w)) {
      base = w.slice(0, -3);
      out.push(base, base + 'e');
      if (base.length > 2 && base.charAt(base.length - 1) === base.charAt(base.length - 2)) out.push(base.slice(0, -1));
    }
    if (w.length > 3 && /ed$/.test(w)) {
      base = w.slice(0, -2);
      out.push(base, base + 'e');
      if (base.length > 2 && base.charAt(base.length - 1) === base.charAt(base.length - 2)) out.push(base.slice(0, -1));
    }
    if (w.length > 3 && /es$/.test(w)) out.push(w.slice(0, -2), w.slice(0, -1));
    if (w.length > 2 && /s$/.test(w) && !/ss$/.test(w)) out.push(w.slice(0, -1));
    if (w.length > 4 && /ly$/.test(w)) out.push(w.slice(0, -2));
    for (i = out.length - 1; i >= 0; i--) if (!out[i] || out[i] === w) out.splice(i, 1);
    return out;
  }

  function enLookup(word, lookup) {
    var w = String(word || '').toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
    if (!w) return null;
    if (has(EN_WORDS, w)) return EN_WORDS[w];
    if (has(EN_PHRASES, w)) return EN_PHRASES[w];
    if (typeof lookup === 'function') {
      var zh, cands, i;
      try { zh = extractZhMeaning(lookup(w)); if (zh) return zh; } catch (e) {}
      cands = stemCandidates(w);
      for (i = 0; i < cands.length; i++) {
        try { zh = extractZhMeaning(lookup(cands[i])); if (zh) return zh; } catch (e2) {}
      }
    }
    return null;
  }

  function tokenizeEn(sentence, lookup) {
    var units = [], i = 0, n = sentence.length, c, j, word, low, k, span, key, pr, zh, matched, end;
    while (i < n) {
      c = sentence.charAt(i);
      if (c === ' ' || c === '\t') {
        units.push({ raw: c, zh: ' ', kind: 'space', known: true });
        i++;
        continue;
      }
      if (/[A-Za-z]/.test(c)) {
        j = i + 1;
        while (j < n && /[A-Za-z'\-]/.test(sentence.charAt(j))) j++;
        word = sentence.slice(i, j);
        units.push({ raw: word, zh: '', kind: 'word', known: false });
        i = j;
        continue;
      }
      if (/[0-9]/.test(c)) {
        j = i + 1;
        while (j < n && /[0-9.,%]/.test(sentence.charAt(j))) j++;
        word = sentence.slice(i, j);
        units.push({ raw: word, zh: word, kind: 'num', known: true });
        i = j;
        continue;
      }
      if (isCJK(c)) {
        j = i + 1;
        while (j < n && isCJK(sentence.charAt(j))) j++;
        word = sentence.slice(i, j);
        units.push({ raw: word, zh: word, kind: 'cjk', known: true });
        i = j;
        continue;
      }
      units.push({ raw: c, zh: has(EN_PUNCT, c) ? EN_PUNCT[c] : c, kind: 'punct', known: true, punct: c });
      i++;
    }
    /* 短语 / 专名 / 单词匹配（最长优先，跳过空格单元） */
    function gather(from, maxWords) {
      var key = '', last = -1, count = 0, j, u;
      for (j = from; j < units.length && count < maxWords; j++) {
        u = units[j];
        if (u.kind === 'space') continue;
        if (u.kind !== 'word' || u.drop) break;
        key += (count ? ' ' : '') + u.raw.toLowerCase();
        last = j;
        count++;
      }
      return { key: key, last: last, count: count };
    }
    for (i = 0; i < units.length; i++) {
      if (units[i].kind !== 'word' || units[i].drop) continue;
      matched = false;
      if (/^[A-Z]/.test(units[i].raw)) {
        var gp = gather(i, 4);
        for (span = gp.count; span >= 1 && !matched; span--) {
          var p2 = gather(i, span);
          pr = PROPER_REV[p2.key];
          if (pr && pr.display.charAt(0) === units[i].raw.charAt(0)) {
            units[i].zh = pr.zh; units[i].known = true; units[i].kind = 'proper';
            for (k = i + 1; k <= p2.last; k++) drop(units[k]);
            matched = true;
          }
        }
      }
      if (!matched) {
        var g = gather(i, 6);
        for (span = g.count; span >= 1 && !matched; span--) {
          var g2 = gather(i, span);
          if (span > 1 && has(EN_PHRASES, g2.key)) {
            units[i].zh = EN_PHRASES[g2.key];
            units[i].known = true; units[i].kind = 'phrase';
            for (k = i + 1; k <= g2.last; k++) drop(units[k]);
            matched = true;
          } else if (span === 1 && has(EN_WORDS, g2.key)) {
            units[i].zh = EN_WORDS[g2.key];
            units[i].known = true;
            matched = true;
          }
        }
      }
      if (!matched) {
        zh = enLookup(units[i].raw, lookup);
        if (zh) { units[i].zh = zh; units[i].known = true; }
        else { units[i].zh = units[i].raw; units[i].known = false; }
      }
    }
    /* 引号成对转中文引号 */
    var qOpen = false;
    for (k = 0; k < units.length; k++) {
      if (units[k].punct === '"') {
        units[k].zh = qOpen ? '\u201d' : '\u201c';
        qOpen = !qOpen;
      } else if (units[k].punct === "'" && units[k].raw === "'") {
        units[k].zh = '\u2018';
      }
    }
    return units;
  }

  function enPassArticles(units) {
    var i, low;
    for (i = 0; i < units.length; i++) {
      if (units[i].kind !== 'word' || units[i].drop) continue;
      low = units[i].raw.toLowerCase();
      if (low === 'a' || low === 'an' || low === 'the') drop(units[i]);
    }
  }

  /* 名词所有格：China's → 中国 + 待补「的」标记 */
  function enPassPossessive(units) {
    var i, base, zh;
    for (i = 0; i < units.length; i++) {
      if (units[i].kind !== 'word' || units[i].drop) continue;
      if (/'s$/i.test(units[i].raw) && !/^(let|it|that|what|there|he|she|who|where|how)'s$/i.test(units[i].raw)) {
        base = units[i].raw.slice(0, -2);
        zh = enLookup(base, null);
        if (zh === null || zh === undefined) zh = units[i].zh.replace(/'s$/i, '');
        units[i].raw = base;
        units[i].zh = zh;
        units[i].known = true;
        units[i].possessive = true;
      }
    }
  }

  /* 形容词组 + 名词补「的」：most important festival → 最重要的节日 */
  function enPassAdjectiveDe(units) {
    var i, prev, cur, adjRun = 0, hasDe = false;
    for (i = 1; i < units.length; i++) {
      prev = units[i - 1]; cur = units[i];
      if (!isContent(prev) || !isContent(cur)) continue;
      if (has(DEGREE_ZH, prev.zh) || has(ADJ_ZH, prev.zh)) adjRun++;
      else adjRun = 0;
      if (adjRun >= 2 && !hasDe && !has(TIME_ZH_EN, cur.zh) && cur.kind !== 'num' && !/\u7684$/.test(cur.zh)) {
        // 仅当当前内容不像动词时补「的」
        if (cur.zh.length <= 8 && !has(WH_EN, cur.raw.toLowerCase())) {
          units.splice(i, 0, { raw: '', zh: '\u7684', kind: 'particle', known: true });
          i++;
          adjRun = 0;
          hasDe = true;
        }
      }
    }
  }

  /* be 动词：形容词谓语前省略，名词谓语保留「是」 */
  function enPassBe(units) {
    var i, u, next, low, q = false;
    for (i = 0; i < units.length; i++) if (units[i].punct === '?') q = true;
    for (i = 0; i < units.length; i++) {
      u = units[i];
      if (u.kind !== 'word' || u.drop || !has(AUX_BE, u.raw.toLowerCase())) continue;
      next = firstContent(units, i + 1);
      if (!next) { drop(u); continue; }
      if (has(ADJ_ZH, next.zh) || has(ADJ_ZH, u.zh) === false && /^(very|really|too|most|more)$/i.test(next.raw)) {
        drop(u);
      }
      break;
    }
  }

  /* 否定：do not / does not / did not + 动词 → 不 / 没有 + 动词 */
  function enPassNegation(units) {
    var i, u, next, low;
    for (i = 0; i < units.length - 1; i++) {
      u = units[i]; next = firstContent(units, i + 1);
      if (!u || !next || u.kind !== 'word' || u.drop) continue;
      low = u.raw.toLowerCase();
      if (low === 'not' || low === "don't" || low === "doesn't" || low === "didn't") {
        u.zh = low === "didn't" ? '\u6ca1\u6709' : '\u4e0d';
        u.kind = 'particle';
      } else if (low === 'do' || low === 'does' || low === 'did') {
        low = next.raw.toLowerCase();
        if (low === 'not' || low === "n't") { drop(u); }
      }
    }
  }

  /* 疑问语序：Where is Beijing? → 北京在哪里？ / Do you like coffee? → 你喜欢咖啡吗？ */
  function enPassQuestion(units, flags) {
    var i, wIdx = -1, auxIdx = -1, subjIdx = -1, aux, wh, subj, next, term = null, last;
    var splitAt = -1, prefix, clause;
    if (!flags.q) return units;
    for (i = 0; i < units.length; i++) {
      if (units[i].punct === ',') splitAt = i;
    }
    prefix = splitAt >= 0 ? units.slice(0, splitAt + 1) : [];
    clause = splitAt >= 0 ? units.slice(splitAt + 1) : units;
    for (i = 0; i < clause.length; i++) {
      if (clause[i].punct === '?') { term = clause[i]; break; }
    }
    for (i = 0; i < clause.length; i++) {
      if (clause[i].kind === 'word' && !clause[i].drop && has(WH_EN, clause[i].raw.toLowerCase())) { wIdx = i; break; }
    }
    for (i = 0; i < clause.length; i++) {
      var low = clause[i].raw ? clause[i].raw.toLowerCase() : '';
      if (clause[i].kind === 'word' && !clause[i].drop && (has(AUX_BE, low) || has(AUX_DO, low) || has(AUX_MODAL, low))) {
        auxIdx = i; break;
      }
    }
    subj = firstContent(clause, wIdx === 0 ? 1 : 0);
    if (subj && auxIdx >= 0 && clause.indexOf(subj) === auxIdx) subj = firstContent(clause, auxIdx + 1);
    if (!subj) return units;
    subjIdx = clause.indexOf(subj);
    aux = auxIdx >= 0 ? clause[auxIdx] : null;
    wh = wIdx >= 0 ? clause[wIdx] : null;
    if (wIdx >= 0 && wh) {
      if (aux && has(AUX_BE, aux.raw.toLowerCase()) && wh.raw.toLowerCase() === 'where') {
        // Where is Beijing? → 北京 + 在 + 哪里
        clause.splice(wIdx, 1);
        var auxAt = clause.indexOf(aux);
        clause.splice(auxAt, 1);
        aux.zh = '\u5728';
        subj = firstContent(clause, 0);
        clause.splice(clause.indexOf(subj) + 1, 0, aux, wh);
        return prefix.concat(clause);
      }
      // 其他 Wh 句：把疑问词移到主语之后
      clause.splice(wIdx, 1);
      if (wIdx < subjIdx) subjIdx--;
      subj = firstContent(clause, 0);
      clause.splice(clause.indexOf(subj) + 1, 0, wh);
      return prefix.concat(clause);
    }
    if (aux) {
      var lowAux = aux.raw.toLowerCase();
      if (has(AUX_DO, lowAux)) drop(aux);
      else if (has(AUX_BE, lowAux) || has(AUX_MODAL, lowAux)) {
        next = firstContent(clause, auxIdx + 1);
        if (has(AUX_BE, lowAux) && next && has(ADJ_ZH, next.zh)) drop(aux);
        else if (auxIdx < subjIdx) {
          clause.splice(auxIdx, 1);
          clause.splice(subjIdx, 0, aux);
        }
      }
      last = term ? clause.indexOf(term) : clause.length;
      clause.splice(last, 0, { raw: '', zh: '\u5417', kind: 'particle', known: true });
    }
    return prefix.concat(clause);
  }

  /* 时间/地点状语前置：The weather is very good today. → 今天天气很好 */
  function enPassTimeFront(units) {
    var ranges = [], start = 0, i, k, s, e, last, t, cnt = 0;
    for (i = 0; i < units.length; i++) {
      if (units[i].punct === ',') { ranges.push([start, i]); start = i + 1; }
    }
    ranges.push([start, units.length]);
    for (k = 0; k < ranges.length; k++) {
      s = ranges[k][0]; e = ranges[k][1];
      last = -1; cnt = 0;
      for (i = s; i < e; i++) {
        if (units[i].kind === 'punct' || units[i].drop) continue;
        if (has(TIME_ZH_EN, units[i].zh)) last = i;
        cnt++;
      }
      if (last < 0 || cnt < 3 || last !== e - 2 && last !== e - 1) continue;
      t = units.splice(last, 1)[0];
      units.splice(s, 0, t);
    }
  }

  /* Let's ... → 我们……吧 */
  function enPassLets(units) {
    var first = firstContent(units, 0), i, term = -1;
    if (!first || !/^(let's|let us)$/i.test(first.raw)) return;
    for (i = 0; i < units.length; i++) {
      if (units[i].kind === 'punct' && (units[i].punct === '?' || units[i].punct === '!' || units[i].punct === '.')) term = i;
    }
    if (term < 0) term = units.length;
    units.splice(term, 0, { raw: '', zh: '\u5427', kind: 'particle', known: true });
  }

  function enJoin(units, flags) {
    var out = '', i, zh, prev, c;
    for (i = 0; i < units.length; i++) {
      zh = units[i].zh;
      if (!zh) continue;
      if (units[i].kind === 'punct' || units[i].kind === 'particle' || units[i].kind === 'space') {
        if (units[i].kind !== 'space') out += zh;
        continue;
      }
      if (out) {
        prev = out.charAt(out.length - 1);
        c = zh.charAt(0);
        if (!isCJK(prev) && !isCJK(c) && /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(c)) out += ' ';
      }
      out += zh;
    }
    out = out.replace(/\s+([，。？！：；）])/g, '$1').replace(/([（])\s+/g, '$1').trim();
    if (!out) return '';
    if (out.slice(-1) !== '\u3002' && out.slice(-1) !== '\uff01' && out.slice(-1) !== '\uff1f' &&
        out.slice(-1) !== '\u2026' && out.slice(-1) !== '\u201d') {
      out += flags.q ? '\uff1f' : '\u3002';
    }
    return out;
  }

  function splitEnSentences(line) {
    var out = [], buf = '', i, c, nxt;
    for (i = 0; i < line.length; i++) {
      c = line.charAt(i);
      buf += c;
      if (c === '.' || c === '!' || c === '?') {
        nxt = line.charAt(i + 1);
        if (c === '.' && i > 0 && /[0-9]/.test(line.charAt(i - 1)) && /[0-9]/.test(nxt)) continue;
        if (!nxt || /[\s"')\u201d\u2019]/.test(nxt)) {
          if (nxt === '"' || nxt === '\u201d' || nxt === "'" || nxt === '\u2019') { buf += nxt; i++; }
          out.push(buf);
          buf = '';
        }
      }
    }
    if (buf) out.push(buf);
    return out;
  }

  function translateEnSentence(raw, lookup) {
    var flags = { q: /\?/.test(raw) };
    var tokenized = tokenizeEn(raw, lookup), units = [], i;
    for (i = 0; i < tokenized.length; i++) {
      if (tokenized[i].kind !== 'space') units.push(tokenized[i]);
    }
    enPassArticles(units);
    enPassPossessive(units);
    enPassBe(units);
    enPassNegation(units);
    units = enPassQuestion(units, flags);
    enPassLets(units);
    enPassTimeFront(units);
    enPassAdjectiveDe(units);
    var uncovered = [], seenU = {}, covered = 0, total = 0, i, u;
    for (i = 0; i < units.length; i++) {
      u = units[i];
      if (u.drop || !isContent(u) || u.kind === 'cjk') continue;
      total++;
      if (u.known === false) {
        if (!has(seenU, u.raw)) { seenU[u.raw] = 1; uncovered.push(u.raw); }
      } else covered++;
    }
    return { text: enJoin(units, flags), covered: covered, total: total, uncovered: uncovered };
  }

  function countChars(text) {
    return String(text == null ? '' : text).replace(/\s/g, '').length;
  }

  function translateEnZh(text, lookup) {
    var src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    var len = countChars(src);
    var result = {
      text: '', coverage: 0, covered: 0, total: 0, uncovered: [],
      error: '', empty: false, tooLong: false, maxChars: MAX_CHARS
    };
    if (!src.replace(/\s/g, '')) {
      result.empty = true;
      result.error = '\u8bf7\u8f93\u5165\u8981\u7ffb\u8bd1\u7684\u82f1\u6587\u6587\u672c';
      return result;
    }
    if (len > MAX_CHARS) {
      result.tooLong = true;
      result.error = '\u6587\u672c\u8fc7\u957f\uff0c\u8bf7\u63a7\u5236\u5728 ' + MAX_CHARS + ' \u5b57\u4ee5\u5185';
      return result;
    }
    var lines = src.split('\n'), outLines = [], seenU = {};
    var covered = 0, total = 0, uncovered = [];
    for (var li = 0; li < lines.length; li++) {
      var chunks = splitEnSentences(lines[li]), rendered = [];
      for (var ci = 0; ci < chunks.length; ci++) {
        var r = translateEnSentence(chunks[ci], lookup);
        if (r.text) rendered.push(r.text);
        covered += r.covered;
        total += r.total;
        for (var ui = 0; ui < r.uncovered.length; ui++) {
          var frag = r.uncovered[ui];
          if (!has(seenU, frag)) { seenU[frag] = 1; uncovered.push(frag); }
        }
      }
      outLines.push(rendered.join(''));
    }
    result.text = outLines.join('\n');
    result.covered = covered;
    result.total = total;
    result.uncovered = uncovered;
    result.coverage = total > 0 ? Math.round((covered / total) * 100) : 0;
    if (covered === 0) {
      result.error = '\u672c\u5730\u8bcd\u5e93\u672a\u8986\u76d6\u53ef\u8bfb\u5185\u5bb9\uff0c\u8bf7\u7f29\u77ed\u6216\u6539\u5199\u6587\u672c';
    }
    return result;
  }

  ENGINE.translateZhEn = ENGINE.translate;
  ENGINE.translateEnZh = translateEnZh;
  ENGINE.translate = function (text, dir, lookup) {
    return dir === 'en-zh' ? translateEnZh(text, lookup) : ENGINE.translateZhEn(text);
  };
  ENGINE.extractZhMeaning = extractZhMeaning;
  ENGINE.debugEn = function (s, lookup) { return tokenizeEn(s, lookup); };
  ENGINE.debugProperRev = PROPER_REV;
  ENGINE.debugEnPass = function (s, lookup) {
    var t = tokenizeEn(s, lookup), u = [], i;
    for (i = 0; i < t.length; i++) if (t[i].kind !== 'space') u.push(t[i]);
    enPassArticles(u); enPassPossessive(u); enPassBe(u); enPassNegation(u);
    enPassQuestion(u, { q: /\?/.test(s) }); enPassLets(u); enPassAdjectiveDe(u);
    return u;
  };
})();
