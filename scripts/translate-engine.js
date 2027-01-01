/*!
 * translate-engine.js —— WordQuery 纯本地离线中译英引擎（ES5，零网络请求）
 *
 * 设计原则：
 *   1. 词典驱动：数据全部来自 window.__WQ_TRANSLATE_DICT__，可独立替换/扩充。
 *   2. 正向最大匹配（FMM）+ 数字/量词/叠词/标点处理，逐句翻译后按原位置拼回。
 *   3. 轻量句式组装：系动词、否定、疑问、进行时、过去、所有格、Wh 前置。
 *   4. 不臆造：词典未覆盖的中文片段原样保留为【未覆盖：原文】并计入覆盖率；
 *      引擎返回 covered / uncovered 供 UI 明确提示；无可译内容时返回 error。
 *
 * 对外 API：window.__WQ_TRANSLATE__.translate(text) -> {
 *   text, coverage, covered, total, uncovered, error, empty, tooLong, maxChars
 * }
 */
(function () {
  'use strict';

  var DICT = window.__WQ_TRANSLATE_DICT__;
  if (!DICT) return;

  var MAX_CHARS = DICT.MAX_CHARS || 2000;
  var MAX_KEY_LEN = 14;
  var BY_LEN = [];
  var PARTICLES = {
    '\u7684': 1, '\u5730': 1, '\u5f97': 1, '\u7740': 1, '\u4e86': 1, '\u8fc7': 1,
    '\u5417': 1, '\u5462': 1, '\u5427': 1, '\u554a': 1, '\u5440': 1, '\u54e6': 1, '\u55ef': 1,
    '\u561b': 1, '\u5566': 1, '\u54d1': 1, '\u54df': 1, '\u54ce': 1, '\u55bd': 1, '\u556a': 1
  };
  var CN_NUM = {
    '\u96f6': 0, '\u3007': 0, '\u4e00': 1, '\u58f9': 1, '\u4e8c': 2, '\u4e24': 2, '\u8d30': 2,
    '\u4e09': 3, '\u53c1': 3, '\u56db': 4, '\u8086': 4, '\u4e94': 5, '\u4f0d': 5, '\u516d': 6,
    '\u9646': 6, '\u4e03': 7, '\u67d2': 7, '\u516b': 8, '\u634c': 8, '\u4e5d': 9, '\u7396': 9
  };
  var CN_UNIT = { '\u5341': 10, '\u62fe': 10, '\u767e': 100, '\u4f70': 100, '\u5343': 1000, '\u4edf': 1000, '\u4e07': 10000, '\u4ebf': 100000000 };
  var CN_DIGIT_CHAR = {
    '\u96f6': '0', '\u3007': '0', '\u4e00': '1', '\u58f9': '1', '\u4e8c': '2', '\u4e24': '2', '\u8d30': '2',
    '\u4e09': '3', '\u53c1': '3', '\u56db': '4', '\u8086': '4', '\u4e94': '5', '\u4f0d': '5', '\u516d': '6',
    '\u9646': '6', '\u4e03': '7', '\u67d2': '7', '\u516b': '8', '\u634c': '8', '\u4e5d': '9', '\u7396': '9'
  };
  var NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
    'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
    'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy',
    'eighty', 'ninety'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  var ORDINAL_SUFFIX = { '1': 'st', '2': 'nd', '3': 'rd' };
  var CONTAINERS = {
    'cup of': 'cups of', 'bottle of': 'bottles of', 'bowl of': 'bowls of',
    'box of': 'boxes of', 'bag of': 'bags of', 'plate of': 'plates of',
    'pair of': 'pairs of', 'group of': 'groups of', 'batch of': 'batches of',
    'serving of': 'servings of', 'kind of': 'kinds of', 'type of': 'types of'
  };
  var BE = {
    'I': 'am', 'we': 'are', 'you': 'are', 'they': 'are',
    'these': 'are', 'those': 'are', 'he': 'is', 'she': 'is', 'it': 'is', 'this': 'is'
  };
  var THIRD_SINGULAR = { 'he': 1, 'she': 1, 'it': 1, 'this': 1 };
  var WH_VALUES = {};
  var MEANINGFUL_KINDS = { 'word': 1, 'phrase': 1, 'proper': 1, 'idiom': 1, 'num': 1, 'month': 1, 'unknown': 1 };
  var KIND_OF = { 'WORDS': 'word', 'PROPER': 'proper', 'IDIOMS': 'idiom', 'PHRASES': 'phrase' };

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }
  function enOf(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    return typeof v.en === 'string' ? v.en : '';
  }
  function entryOf(v, kind) {
    return {
      en: enOf(v),
      kind: kind,
      past: (typeof v === 'object' && v && typeof v.past === 'string') ? v.past : '',
      ing: (typeof v === 'object' && v && typeof v.ing === 'string') ? v.ing : '',
      plural: (typeof v === 'object' && v && typeof v.plural === 'string') ? v.plural : '',
      article: (typeof v === 'object' && v && typeof v.article === 'string') ? v.article : ''
    };
  }

  /* 按长度建立正向最大匹配索引；同长度优先级：短语 > 成语 > 专名 > 常用词。
     单字专名若与常用词冲突则让位给常用词，避免「金/高/红」被误作姓氏。 */
  function buildLookup() {
    var i, k, len, bucket, order = ['WORDS', 'PROPER', 'IDIOMS', 'PHRASES'];
    BY_LEN = [];
    for (len = 1; len <= MAX_KEY_LEN; len++) BY_LEN[len] = {};
    for (var o = 0; o < order.length; o++) {
      var group = DICT[order[o]] || {};
      var keys = [];
      for (k in group) if (has(group, k)) keys.push(k);
      keys.sort(function (a, b) { return a.length - b.length; });
      for (i = 0; i < keys.length; i++) {
        k = keys[i];
        len = k.length;
        if (len < 1 || len > MAX_KEY_LEN) continue;
        if (order[o] === 'PROPER' && len === 1 && has(DICT.WORDS, k)) continue;
        bucket = BY_LEN[len];
        bucket[k] = entryOf(group[k], KIND_OF[order[o]]);
      }
    }
    var wh = DICT.WH || {};
    for (k in wh) if (has(wh, k)) WH_VALUES[wh[k]] = 1;
  }
  buildLookup();

  function isCJK(c) {
    return (c >= '\u4e00' && c <= '\u9fff') || (c >= '\u3400' && c <= '\u4dbf');
  }
  function isCJKPunct(c) {
    var cc = c.charCodeAt(0);
    return (cc >= 0x3000 && cc <= 0x303f) || (cc >= 0xff00 && cc <= 0xffef);
  }
  function isAsciiRun(c) {
    return /[A-Za-z0-9+\-_./#@%&]/.test(c);
  }
  function isSentenceEnd(c) {
    return c === '\u3002' || c === '\uff01' || c === '\uff1f' || c === '!' ||
      c === '?' || c === '\uff1b' || c === ';' || c === '\u2026';
  }

  function numWords(n) {
    if (n < 0 || n > 99) return String(n);
    if (n < 20) return NUM_WORDS[n];
    return NUM_WORDS[18 + Math.floor(n / 10)] + (n % 10 ? '-' + NUM_WORDS[n % 10] : '');
  }

  function ordinal(n) {
    var s = String(n);
    var last2 = n % 100;
    if (last2 >= 11 && last2 <= 13) return s + 'th';
    return s + (has(ORDINAL_SUFFIX, s.charAt(s.length - 1)) ? ORDINAL_SUFFIX[s.charAt(s.length - 1)] : 'th');
  }

  function parseChineseNumber(s) {
    var digitsOnly = true, digits = '', i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charAt(i);
      if (has(CN_DIGIT_CHAR, c)) digits += CN_DIGIT_CHAR[c];
      else digitsOnly = false;
    }
    if (digitsOnly && digits.length >= 4) {
      return { en: digits, value: parseInt(digits, 10) || 0 };
    }
    var total = 0, section = 0, num = 0, unit;
    for (i = 0; i < s.length; i++) {
      c = s.charAt(i);
      if (has(CN_NUM, c)) num = CN_NUM[c];
      else if (has(CN_UNIT, c)) {
        unit = CN_UNIT[c];
        if (unit >= 10000) {
          section = (section + num) * unit;
          total += section;
          section = 0;
          num = 0;
        } else {
          section += (num || 1) * unit;
          num = 0;
        }
      }
    }
    var val = total + section + num;
    return { en: val <= 99 ? numWords(val) : String(val), value: val };
  }

  function parseNumberAt(text, i) {
    var c = text.charAt(i), j = i;
    if (c >= '0' && c <= '9') {
      while (j < text.length && /[0-9.,%]/.test(text.charAt(j))) j++;
      var raw = text.slice(i, j);
      return { raw: raw, en: raw, value: parseFloat(raw.replace(/[,%]/g, '')) || 0, len: j - i };
    }
    if (has(CN_NUM, c) || has(CN_UNIT, c)) {
      while (j < text.length && (has(CN_NUM, text.charAt(j)) || has(CN_UNIT, text.charAt(j)))) j++;
      var cn = text.slice(i, j);
      var parsed = parseChineseNumber(cn);
      return { raw: cn, en: parsed.en, value: parsed.value, len: j - i };
    }
    return null;
  }

  function matchClassifier(text, i) {
    var len, key;
    for (len = 2; len >= 1; len--) {
      key = text.substr(i, len);
      if (has(DICT.CLASSIFIERS, key)) return { raw: key, en: DICT.CLASSIFIERS[key], len: len };
    }
    return null;
  }

  function tokenize(sentence) {
    var units = [], i = 0, n = sentence.length, len, found, k, j;
    while (i < n) {
      var c = sentence.charAt(i);
      if (c === ' ' || c === '\t' || c === '\r') {
        units.push({ raw: c, en: ' ', kind: 'space', known: true });
        i++;
        continue;
      }
      if (has(DICT.PUNCT, c)) {
        units.push({ raw: c, en: DICT.PUNCT[c], kind: 'punct', known: true });
        i++;
        continue;
      }
      if (isCJKPunct(c)) {
        units.push({ raw: c, en: ' ', kind: 'punct', known: true });
        i++;
        continue;
      }
      var num = parseNumberAt(sentence, i);
      if (num) {
        var nu = { raw: num.raw, en: num.en, value: num.value, kind: 'num', known: true };
        units.push(nu);
        i += num.len;
        if (num.value >= 1 && num.value <= 12 && sentence.charAt(i) === '\u6708') {
          nu.en = MONTHS[num.value - 1];
          nu.kind = 'month';
          units.push({ raw: '\u6708', en: '', kind: 'classifier', known: true, drop: true });
          i++;
        } else {
          var cls = matchClassifier(sentence, i);
          if (cls) {
            // 四位年份 + 年 → 直接保留年份数字；日 → 序数词
            if (cls.raw === '\u5e74' && num.value >= 1000 && num.value <= 2999) {
              units.push({ raw: cls.raw, en: '', kind: 'classifier', known: true, drop: true });
            } else if (cls.raw === '\u65e5' && num.value >= 1 && num.value <= 31) {
              nu.en = ordinal(num.value);
              units.push({ raw: cls.raw, en: '', kind: 'classifier', known: true, drop: true });
            } else {
              units.push({ raw: cls.raw, en: cls.en, kind: 'classifier', known: true });
            }
            i += cls.len;
          }
        }
        continue;
      }
      if (isAsciiRun(c)) {
        j = i + 1;
        while (j < n && isAsciiRun(sentence.charAt(j))) j++;
        var latin = sentence.slice(i, j);
        units.push({ raw: latin, en: latin, kind: 'latin', known: true });
        i = j;
        continue;
      }
      if (/[A-Za-z0-9\u4e00-\u9fff]/.test(c) === false) {
        units.push({ raw: c, en: c, kind: 'punct', known: true });
        i++;
        continue;
      }
      found = null;
      for (len = Math.min(MAX_KEY_LEN, n - i); len >= 1; len--) {
        var key = sentence.substr(i, len);
        if (has(BY_LEN[len], key)) { found = BY_LEN[len][key]; break; }
      }
      if (found) {
        units.push({
          raw: sentence.substr(i, len), en: found.en, kind: found.kind,
          entry: found, known: true
        });
        i += len;
        continue;
      }
      units.push({ raw: c, en: '', kind: 'unknown', known: false });
      i++;
    }
    var merged = [];
    for (k = 0; k < units.length; k++) {
      var u = units[k];
      if (u.kind === 'unknown' && merged.length && merged[merged.length - 1].kind === 'unknown') {
        merged[merged.length - 1].raw += u.raw;
      } else merged.push(u);
    }
    return merged;
  }

  function isEntry(u) {
    return !!u && (u.kind === 'word' || u.kind === 'phrase' || u.kind === 'proper' || u.kind === 'idiom');
  }
  function isParticle(u, zh) {
    return !!u && u.raw === zh && u.kind === 'word';
  }
  function isVerb(u) {
    return isEntry(u) && !!u.entry && (!!u.entry.past || !!u.entry.ing);
  }
  function lastContentBefore(list, end) {
    for (var i = end - 1; i >= 0; i--) {
      var u = list[i];
      if (u.kind === 'punct' || u.kind === 'space' || u.kind === 'classifier' || u.drop) continue;
      if (u.kind === 'word' && has(PARTICLES, u.raw)) continue;
      return u;
    }
    return null;
  }
  function firstContent(list, from) {
    for (var i = (from || 0); i < list.length; i++) {
      var u = list[i];
      if (u.kind === 'punct' || u.kind === 'space' || u.kind === 'classifier' || u.drop) continue;
      if (u.kind === 'word' && has(PARTICLES, u.raw)) continue;
      return u;
    }
    return null;
  }
  function beOf(subject) {
    return (subject && has(BE, subject.en)) ? BE[subject.en] : 'is';
  }
  function doOf(subject, past) {
    if (past) return 'did';
    return (subject && has(THIRD_SINGULAR, subject.en)) ? 'does' : 'do';
  }
  function drop(u) {
    if (!u) return;
    u.en = '';
    u.drop = true;
  }
  function mkAux(en) {
    return { raw: '', en: en, kind: 'aux', known: true, aux: true };
  }

  function thirdPerson(v) {
    if (v === 'have') return 'has';
    if (v === 'do') return 'does';
    if (v === 'go') return 'goes';
    if (/[^aeiou]y$/.test(v)) return v.slice(0, -1) + 'ies';
    if (/(s|sh|ch|x|o)$/.test(v)) return v + 'es';
    return v + 's';
  }

  var TIME_ZH = {
    '\u4eca\u5929': 1, '\u660e\u5929': 1, '\u6628\u5929': 1, '\u540e\u5929': 1,
    '\u4eca\u5e74': 1, '\u660e\u5e74': 1, '\u53bb\u5e74': 1, '\u73b0\u5728': 1,
    '\u4e0a\u5348': 1, '\u4e0b\u5348': 1, '\u665a\u4e0a': 1, '\u4e0a\u5468': 1,
    '\u4e0b\u5468': 1, '\u6bcf\u5929': 1, '\u5468\u672b': 1
  };
  var DEGREE_ZH = {
    '\u5f88': 1, '\u975e\u5e38': 1, '\u592a': 1, '\u6700': 1, '\u6bd4\u8f83': 1,
    '\u6709\u70b9': 1, '\u7279\u522b': 1, '\u66f4': 1, '\u771f': 1, '\u633a': 1
  };
  var GERUND_HEADS = { 'like': 1, 'love': 1, 'enjoy': 1, 'prefer': 1, 'finish': 1, 'avoid': 1, 'mind': 1 };
  var INFINITIVE_HEADS = { 'want': 1, 'hope': 1, 'decide': 1, 'plan': 1, 'would like': 1 };
  var SPEECH_ZH = { '\u8bf4': 1, '\u95ee': 1, '\u7b54': 1, '\u8bb2': 1, '\u558a': 1, '\u8bf4\u9053': 1, '\u5199\u9053': 1 };
  var GREETING_EN = { 'Hello': 1, 'Hi': 1, 'Good morning': 1, 'Good afternoon': 1, 'Good evening': 1 };
  var PREDICATE_EN = {
    'go': 1, 'do': 1, 'make': 1, 'take': 1, 'have': 1, 'come': 1, 'get': 1,
    'let': 1, "let's": 1, 'say': 1, 'speak': 1, 'write': 1, 'read': 1,
    'eat': 1, 'drink': 1, 'work': 1, 'live': 1, 'study': 1, 'play': 1,
    'help': 1, 'like': 1, 'love': 1, 'want': 1, 'need': 1, 'hope': 1,
    'think': 1, 'know': 1, 'see': 1, 'look': 1, 'listen': 1, 'use': 1,
    'open': 1, 'close': 1, 'buy': 1, 'sell': 1, 'give': 1, 'find': 1,
    'learn': 1, 'teach': 1, 'start': 1, 'stop': 1, 'wait': 1, 'search': 1,
    'travel': 1, 'visit': 1, 'build': 1, 'change': 1, 'is': 1, 'are': 1,
    'am': 1, 'was': 1, 'were': 1, 'can': 1, 'will': 1, 'should': 1,
    'must': 1, 'please': 1, 'thank': 1, 'excuse': 1, 'goes': 1, 'works': 1
  };
  function isPredicateUnit(u) {
    if (!u || u.drop) return false;
    if (u.aux || isVerb(u)) return true;
    if (!isEntry(u)) return false;
    var w = u.en.split(' ')[0].toLowerCase();
    return has(PREDICATE_EN, w);
  }
  var CLAUSE_END = { ', ': 1, '; ': 1, '. ': 1, '! ': 1, '? ': 1 };

  function clauseRanges(units) {
    var out = [], start = 0, i;
    for (i = 0; i < units.length; i++) {
      if (units[i].kind === 'punct' && (units[i].en === ', ' || units[i].en === '; ')) {
        out.push([start, i]);
        start = i + 1;
      }
    }
    out.push([start, units.length]);
    return out;
  }
  function clauseHasPredicate(units, s, e) {
    for (var i = s; i < e; i++) {
      if (units[i].aux || isVerb(units[i])) return true;
    }
    return false;
  }
  function clauseFirstContent(units, s, e) {
    for (var i = s; i < e; i++) {
      if (units[i].kind === 'punct' || units[i].kind === 'space' || units[i].drop) continue;
      if (units[i].kind === 'word' && has(PARTICLES, units[i].raw)) continue;
      return units[i];
    }
    return null;
  }
  function clauseLastContentIndex(units, s, e) {
    for (var i = e - 1; i >= s; i--) {
      if (units[i].kind === 'punct' || units[i].kind === 'space' || units[i].drop) continue;
      if (units[i].kind === 'word' && has(PARTICLES, units[i].raw)) continue;
      return i;
    }
    return -1;
  }

  /* 年月日 → Month D, YYYY */
  function passDateAssembly(units) {
    var ranges = clauseRanges(units), k, s, e, mi, yi, di, year, day, month, start, end, replacement;
    for (k = 0; k < ranges.length; k++) {
      s = ranges[k][0]; e = ranges[k][1];
      for (mi = s; mi < e; mi++) if (units[mi].kind === 'month') break;
      if (mi >= e) continue;
      month = units[mi];
      yi = mi - 1;
      while (yi >= s && (units[yi].drop || units[yi].kind === 'classifier')) yi--;
      di = mi + 1;
      while (di < e && (units[di].drop || units[di].kind === 'classifier')) di++;
      if (yi < s || di >= e) continue;
      year = units[yi]; day = units[di];
      if (year.kind !== 'num' || year.value < 1900 || year.value > 2999) continue;
      if (day.kind !== 'num' || day.value < 1 || day.value > 31) continue;
      start = Math.min(yi, mi); end = Math.max(di, mi);
      replacement = [
        month,
        { raw: '', en: String(day.value), kind: 'num', known: true },
        { raw: '', en: ', ', kind: 'punct', known: true },
        { raw: '', en: String(year.value), kind: 'num', known: true }
      ];
      units.splice.apply(units, [start, end - start + 1].concat(replacement));
      return;
    }
  }

  /* 句首时间状语后置：今天天气很好 → The weather is very good today. */
  function passTimePostpone(units) {
    var ranges = clauseRanges(units), k, s, e, ti, last, t, before, i, cnt = 0;
    for (k = 0; k < ranges.length; k++) {
      s = ranges[k][0]; e = ranges[k][1];
      ti = -1; cnt = 0;
      for (i = s; i < e; i++) {
        if (units[i].kind === 'punct' || units[i].kind === 'space' || units[i].drop) continue;
        if (ti < 0 && units[i].kind === 'phrase' && has(TIME_ZH, units[i].raw)) ti = i;
        cnt++;
      }
      if (ti < 0 || cnt < 4) continue;
      last = clauseLastContentIndex(units, s, e);
      if (last < 0 || last === ti) continue;
      t = units.splice(ti, 1)[0];
      if (last > ti) last--;
      units.splice(last + 1, 0, t);
    }
  }

  /* 地点状语后置：张三在上海工作 → Zhang San works in Shanghai. */
  function passLocationPostpone(units) {
    var ranges = clauseRanges(units), k, s, e, i, j, placeEnd, vIdx, place, zai;
    for (k = 0; k < ranges.length; k++) {
      s = ranges[k][0]; e = ranges[k][1];
      for (i = s; i < e; i++) {
        if (!isParticle(units[i], '\u5728')) continue;
        j = i + 1;
        while (j < e && (units[j].kind === 'space' || units[j].drop)) j++;
        placeEnd = -1;
        if (j < e && (units[j].kind === 'proper' || isEntry(units[j]))) placeEnd = j;
        if (placeEnd < 0) continue;
        vIdx = -1;
        for (var m = placeEnd + 1; m < e; m++) {
          if (isVerb(units[m]) || (isEntry(units[m]) && units[m].entry && units[m].entry.past)) { vIdx = m; break; }
          if (units[m].kind === 'punct' && units[m].en === ', ') break;
        }
        if (vIdx < 0) continue;
        zai = units[i];
        place = units[placeEnd];
        units.splice(i, placeEnd - i + 1);
        vIdx -= (placeEnd - i + 1);
        units.splice(vIdx + 1, 0, zai, place);
        break;
      }
    }
  }

  /* like / enjoy / want + 并列动名词或不定式 */
  function passVerbalComplement(units) {
    var ranges = clauseRanges(units), k, s, e, i, j, head, u, ing;
    for (k = 0; k < ranges.length; k++) {
      s = ranges[k][0]; e = ranges[k][1];
      head = null;
      for (i = s; i < e; i++) {
        if (isEntry(units[i]) && (has(GERUND_HEADS, units[i].en) || has(INFINITIVE_HEADS, units[i].en))) {
          head = units[i]; break;
        }
      }
      if (!head) continue;
      for (j = i + 1; j < e; j++) {
        u = units[j];
        if (u.kind === 'punct' || u.kind === 'space' || u.drop) continue;
        if (!isEntry(u) || !u.entry || !u.entry.ing) continue;
        if (has(GERUND_HEADS, head.en)) {
          ing = u.entry.ing;
          if (ing === u.en || ing === u.entry.en) u.en = ing;
          else u.en = ing;
          u.gerund = true;
        } else {
          if (u.en.indexOf('to ') !== 0) u.en = 'to ' + u.entry.en;
          u.infinitive = true;
        }
      }
    }
  }

  /* 呼格：Hello, the world! → Hello, world! */
  function passVocative(units) {
    var first = clauseFirstContent(units, 0, units.length);
    var i = units.indexOf(first);
    if (!first || !has(GREETING_EN, first.en)) return;
    for (var j = i + 1; j < units.length; j++) {
      if (units[j].kind === 'punct' || units[j].kind === 'space') continue;
      if (units[j].en && units[j].en.indexOf('the ') === 0) { units[j].en = units[j].en.slice(4); return; }
      if (units[j].en) return;
    }
  }

  /* 言语动词后的冒号改逗号，句号移入引号内 */
  function passSpeechQuote(units) {
    var i, prev, next, quoteOpen = -1, quoteClose = -1;
    for (i = 0; i < units.length; i++) {
      if (units[i].kind !== 'punct') continue;
      if (units[i].en === ': ') {
        prev = lastContentBefore(units, i);
        next = units[i + 1];
        if (prev && SPEECH_ZH[prev.raw] && next && next.raw === '"') units[i].en = ', ';
      }
      if (units[i].raw === '"') {
        if (quoteOpen < 0) quoteOpen = i;
        else if (quoteClose < 0) quoteClose = i;
      }
    }
    if (quoteClose > quoteOpen && quoteClose + 1 < units.length) {
      var after = units[quoteClose + 1];
      if (after && after.kind === 'punct' && (after.raw === '\u3002' || after.raw === '.')) {
        var last = lastContentBefore(units, quoteClose);
        if (last && !/[.!?]$/.test(last.en)) last.en += '.';
        drop(after);
      }
    }
  }

  /* 形容词谓语补 be 动词：天气很好 → The weather is very good */
  function passCopulaAdjective(units) {
    var ranges = clauseRanges(units), k, s, e, i, subjIdx, degIdx, subj;
    for (k = 0; k < ranges.length; k++) {
      s = ranges[k][0]; e = ranges[k][1];
      var hasBe = false;
      for (i = s; i < e; i++) if (units[i].aux && /^(am|is|are|was|were)$/.test(units[i].en)) hasBe = true;
      if (hasBe) continue;
      subjIdx = -1; degIdx = -1;
      for (i = s; i < e; i++) {
        var u = units[i];
        if (u.kind === 'punct' || u.kind === 'space' || u.drop || (u.kind === 'word' && has(PARTICLES, u.raw))) continue;
        if (subjIdx < 0) { subjIdx = i; continue; }
        if (has(DEGREE_ZH, u.raw)) { degIdx = i; break; }
        if (isVerb(u)) break;
      }
      if (subjIdx < 0 || degIdx < 0) continue;
      subj = units[subjIdx];
      if (subj.entry && subj.entry.article === 'the' && subj.en.indexOf('the ') !== 0) subj.en = 'the ' + subj.en;
      units.splice(degIdx, 0, mkAux(beOf(subj)));
      break;
    }
  }

  /* 并列独立分句逗号改句号 */
  function passClausePunct(units) {
    var ranges = clauseRanges(units), k, s, e, leftHas, rightStart, rightV, i, comma;
    for (k = 0; k < ranges.length - 1; k++) {
      comma = units[ranges[k][1]];
      if (!comma || comma.en !== ', ') continue;
      leftHas = clauseHasPredicate(units, ranges[k][0], ranges[k][1]);
      s = ranges[k + 1][0]; e = ranges[k + 1][1];
      rightStart = clauseFirstContent(units, s, e);
      if (!leftHas || !rightStart) continue;
      if (!(rightStart.kind === 'word' && has(DICT.POSSESSIVE, rightStart.raw)) &&
          rightStart.kind !== 'proper' && rightStart.en !== "Let's") continue;
      rightV = false;
      for (i = s; i < e; i++) if (isPredicateUnit(units[i])) { rightV = true; break; }
      if (!rightV) continue;
      comma.en = '. ';
      comma.sentenceBreak = true;
    }
  }

  function applyGrammar(units, flags) {
    var i, u, next, prev, subj, comp, be, body, term, whIdx, auxIdx, subjIdx, auxEn, rest;

    /* 0) 句法预处理：日期、时间/地点状语位置、动名词搭配、呼格、引号 */
    passDateAssembly(units);
    passTimePostpone(units);
    passLocationPostpone(units);
    passVerbalComplement(units);
    passVocative(units);
    passSpeechQuote(units);

    /* 1) 所有格与结构助词（含跨修饰语的名词所有格，如「中国最重要的节日」） */
    for (i = 0; i < units.length; i++) {
      u = units[i];
      if (!isParticle(u, '\u7684')) continue;
      prev = lastContentBefore(units, i);
      if (prev && has(DICT.POSSESSIVE, prev.raw) && prev.kind === 'word') {
        prev.en = DICT.POSSESSIVE[prev.raw];
        prev.possessive = true;
        drop(u);
      } else if (prev && prev.kind === 'proper') {
        prev.en += "'s";
        drop(u);
      } else {
        var owner = null, steps = 0;
        for (var j = i - 1; j >= 0 && steps < 5; j--) {
          var cand = units[j];
          if (cand.kind === 'punct' || cand.kind === 'space' || cand.drop ||
              (cand.kind === 'word' && has(PARTICLES, cand.raw))) continue;
          if (isVerb(cand)) break;
          if (cand.kind === 'proper' || (cand.kind === 'word' && has(DICT.POSSESSIVE, cand.raw))) {
            owner = cand; break;
          }
          steps++;
        }
        if (owner) {
          if (has(DICT.POSSESSIVE, owner.raw) && owner.kind === 'word') {
            owner.en = DICT.POSSESSIVE[owner.raw];
            owner.possessive = true;
          } else owner.en += "'s";
          drop(u);
        } else if (i + 1 < units.length && isEntry(units[i + 1])) {
          drop(u);
        }
      }
    }
    for (i = 0; i < units.length; i++) {
      u = units[i];
      if (u.kind === 'word' && has(PARTICLES, u.raw)) {
        if (u.raw === '\u4e86') flags.hasLe = true;
        if (u.raw === '\u5417') flags.qMa = true;
        if (u.raw === '\u5462') flags.qNe = true;
        if (u.raw === '\u5427') flags.qBa = true;
        drop(u);
      }
    }
    if (flags.qMa || flags.qNe) flags.q = true;

    /* 2) 数量 + 量词 + 复数 */
    for (i = 0; i < units.length - 2; i++) {
      var nu = units[i], cl = units[i + 1], head = units[i + 2];
      if (nu.kind !== 'num' || cl.kind !== 'classifier' || cl.drop) continue;
      if (head.kind === 'unknown') continue;
      if (cl.en && has(CONTAINERS, cl.en)) {
        if (nu.value === 1) { cl.en = 'a ' + cl.en; drop(nu); }
        else cl.en = CONTAINERS[cl.en];
      } else if (!cl.en && head.entry && head.entry.plural && nu.value > 1) {
        head.en = head.entry.plural;
      }
    }

    /* 3) 系动词「是 / 不是」 */
    for (i = 0; i < units.length; i++) {
      u = units[i];
      if (!((u.kind === 'word' && u.raw === '\u662f') || (u.kind === 'phrase' && u.raw === '\u4e0d\u662f'))) continue;
      subj = firstContent(units.slice(0, i));
      be = beOf(subj);
      if (u.raw === '\u4e0d\u662f') be += ' not';
      u.en = be;
      u.aux = true;
      comp = firstContent(units, i + 1);
      if (comp && comp.entry && comp.entry.article && !comp.possessive) {
        var art = comp.entry.article;
        if (art === 'a' || art === 'an') {
          art = /^[aeiou]/i.test(comp.en) ? 'an' : 'a';
        }
        comp.en = art + ' ' + comp.en;
      }
      break;
    }
    passCopulaAdjective(units);

    /* 4) 否定：不 / 没 / 没有 / 别 + 动词 */
    for (i = 0; i < units.length - 1; i++) {
      u = units[i];
      next = units[i + 1];
      if (u.kind !== 'word' || (u.raw !== '\u4e0d' && u.raw !== '\u6ca1' &&
          u.raw !== '\u6ca1\u6709' && u.raw !== '\u522b')) continue;
      if (!isEntry(next) || next.raw === '\u662f') continue;
      var neg = (u.raw === '\u6ca1' || u.raw === '\u6ca1\u6709' || flags.hasLe) ? 'did not' : 'do not';
      if (next.raw === '\u6709') { neg = 'do not'; next.en = 'have'; }
      u.en = neg;
      u.aux = true;
      flags.negated = true;
      if (next.entry && next.entry.past && neg === 'did not') next.en = next.entry.en;
    }
    for (i = 0; i < units.length; i++) {
      if (isParticle(units[i], '\u6ca1\u6709') && !units[i].drop) {
        next = units[i + 1];
        if (next && next.raw === '\u6709') { drop(units[i]); continue; }
        units[i].en = 'do not have';
      }
    }

    /* 5) 进行时：正在 / 在 + 动词 */
    for (i = 0; i < units.length - 1; i++) {
      u = units[i];
      next = units[i + 1];
      if (!((u.raw === '\u6b63\u5728' && u.kind === 'phrase') || isParticle(u, '\u5728'))) continue;
      if (!isVerb(next) || !next.entry.ing) continue;
      subj = firstContent(units.slice(0, i));
      u.en = beOf(subj);
      u.aux = true;
      next.en = next.entry.ing;
      flags.progressive = true;
      break;
    }

    /* 6) 过去：了 / 已经 + 动词（无否定、无情态时） */
    if (flags.hasLe || has(flags, 'already')) {
      for (i = 0; i < units.length; i++) {
        u = units[i];
        if (!isVerb(u) || !u.entry.past) continue;
        prev = units[i - 1];
        if (prev && (prev.aux || prev.en === 'to' || prev.en === 'Please')) continue;
        if (flags.negated) continue;
        u.en = u.entry.past;
        break;
      }
    }

    /* 6b) 第三人称单数一般现在时（-s） */
    subj = firstContent(units);
    if ((subj && has(THIRD_SINGULAR, subj.en)) || (subj && subj.kind === 'proper')) {
      for (i = 0; i < units.length; i++) {
        u = units[i];
        if (!isVerb(u) || !u.entry.past) continue;
        prev = units[i - 1];
        if (prev && (prev.aux || prev.en === 'to' || prev.en === 'Please')) continue;
        if (flags.negated || flags.hasLe || flags.progressive || flags.q) continue;
        if (u.en !== u.entry.en) continue;
        u.en = thirdPerson(u.en);
        break;
      }
    }

    /* 7) 吧 / 呢 语气句型 */
    if (flags.qBa) {
      var hasWe = false;
      for (i = 0; i < units.length; i++) if (units[i].raw === '\u6211\u4eec') { hasWe = true; break; }
      if (hasWe) {
        for (i = 0; i < units.length; i++) if (units[i].raw === '\u6211\u4eec') { units[i].en = "Let's"; break; }
        flags.q = false;
        flags.letUs = true;
      } else {
        flags.q = true;
      }
    }
    var hasCommaNe = false;
    for (i = 0; i < units.length; i++) {
      if (units[i].kind === 'punct' && (units[i].en === ', ' || units[i].en === '; ')) hasCommaNe = true;
    }
    if (flags.qNe && !hasCommaNe) {
      // 「你呢？」→ What about you?
      var bodyNe = [], termNe = null;
      for (i = 0; i < units.length; i++) {
        u = units[i];
        if (u.drop || u.kind === 'space') continue;
        if (u.kind === 'punct') { termNe = u; continue; }
        bodyNe.push(u);
      }
      if (bodyNe.length <= 3) {
        flags.q = true;
        units = [mkAux('What about')].concat(bodyNe, termNe ? [termNe] : []);
      } else flags.q = true;
    }

    /* 8) 疑问句语序调整（只处理末个分句，且无未覆盖片段，避免臆造语序） */
    if (flags.q && !flags.negated && !flags.progressive) {
      var splitAt = -1;
      for (i = 0; i < units.length; i++) {
        if (units[i].kind === 'punct' && (units[i].en === ', ' || units[i].en === '; ')) splitAt = i;
      }
      var prefix = splitAt >= 0 ? units.slice(0, splitAt + 1) : [];
      var clause = splitAt >= 0 ? units.slice(splitAt + 1) : units;
      body = [];
      term = null;
      var hasUnknown = false;
      for (i = 0; i < clause.length; i++) {
        u = clause[i];
        if (u.drop || u.kind === 'space') continue;
        if (u.kind === 'punct') { term = u; continue; }
        if (u.kind === 'unknown') hasUnknown = true;
        body.push(u);
      }
      if (!hasUnknown && body.length >= 2) {
        whIdx = -1;
        for (i = 0; i < body.length; i++) {
          if (has(WH_VALUES, body[i].en)) { whIdx = i; break; }
        }
        auxIdx = -1;
        auxEn = '';
        for (i = 0; i < body.length; i++) {
          if (body[i].aux && /^(am|is|are|was|were)$/.test(body[i].en)) { auxIdx = i; auxEn = body[i].en; break; }
        }
        if (auxIdx < 0) {
          for (i = 0; i < body.length; i++) {
            if (has(DICT.MODALS, body[i].raw) && (body[i].en === 'can' || body[i].en === 'should' || body[i].en === 'must')) {
              auxIdx = i; auxEn = body[i].en; break;
            }
          }
        }
        subjIdx = firstContentIndex(body, whIdx === 0 ? 1 : 0);
        if (subjIdx < 0) subjIdx = 0;
        subj = body[subjIdx];
        if (whIdx >= 0) {
          // Wh 前置：Where is Beijing? / Do you like coffee?
          if (auxIdx < 0 && body[whIdx].en === 'where') {
            for (i = 0; i < body.length; i++) {
              if (isParticle(body[i], '\u5728')) { body[i] = mkAux(beOf(subj)); auxIdx = i; auxEn = body[i].en; break; }
            }
          }
          if (auxIdx < 0) {
            auxEn = doOf(subj, flags.hasLe);
            var mainVerb = null;
            for (i = 0; i < body.length; i++) {
              if (i !== whIdx && isVerb(body[i]) && body[i].entry && body[i].entry.past) { mainVerb = body[i]; break; }
            }
            if (mainVerb) mainVerb.en = mainVerb.entry.en;
          }
          rest = [];
          for (i = 0; i < body.length; i++) {
            if (i === whIdx || i === auxIdx || i === subjIdx) continue;
            rest.push(body[i]);
          }
          var whHead = [body[whIdx], mkAux(auxEn), body[subjIdx]];
          if (auxIdx >= 0 && body[subjIdx] === body[auxIdx]) whHead = [body[whIdx], mkAux(auxEn)];
          clause = whHead.concat(rest, term ? [term] : []);
        } else if (flags.qMa) {
          // 「……吗？」→ Be/Do + 主语 + 谓语?
          if (auxIdx < 0) {
            auxEn = doOf(subj, flags.hasLe);
            var mv = null;
            for (i = 0; i < body.length; i++) {
              if (i !== subjIdx && isVerb(body[i]) && body[i].entry && body[i].entry.past) { mv = body[i]; break; }
            }
            if (mv) mv.en = mv.entry.en;
          }
          rest = [];
          for (i = 0; i < body.length; i++) {
            if (i === auxIdx || i === subjIdx) continue;
            rest.push(body[i]);
          }
          clause = [mkAux(auxEn), body[subjIdx]].concat(rest, term ? [term] : []);
        }
      }
      units = prefix.concat(clause);
    }
    passClausePunct(units);
    return units;
  }

  function firstContentIndex(list, from) {
    for (var i = (from || 0); i < list.length; i++) {
      var u = list[i];
      if (u.kind === 'punct' || u.kind === 'space' || u.kind === 'classifier' || u.drop) continue;
      if (u.kind === 'word' && has(PARTICLES, u.raw)) continue;
      return i;
    }
    return -1;
  }

  function joinUnits(units, flags) {
    var out = '', i, t, closeP, openP, inQuote = false, afterQuote = false;
    for (i = 0; i < units.length; i++) {
      t = units[i].en;
      if (!t) continue;
      if (t === ' ') {
        if (out && !/\s$/.test(out)) out += ' ';
        continue;
      }
      if (t === '"' || t === "'") {
        inQuote = !inQuote;
        if (inQuote) {
          // 开引号：保留标点后的一个空格， otherwise 紧贴前文
          if (/[,;:]$/.test(out.replace(/\s+$/, ''))) out = out.replace(/\s+$/, '') + ' ' + t;
          else out = out.replace(/\s+$/, '') + t;
          afterQuote = true;
        } else {
          out = out.replace(/\s+$/, '') + t + ' ';
          afterQuote = false;
        }
        continue;
      }
      closeP = /^[,.;:!?)\]}]/.test(t);
      openP = /^[([{]/.test(t);
      if (closeP) {
        out = out.replace(/\s+$/, '') + t;
        afterQuote = false;
        continue;
      }
      if (openP) {
        out += (out && !/\s$/.test(out) ? ' ' : '') + t;
        afterQuote = false;
        continue;
      }
      if (out && !/\s$/.test(out) && !afterQuote && !/[([{]$/.test(out)) out += ' ';
      if (units[i].sentenceStart && /^[a-z]/.test(t)) t = t.charAt(0).toUpperCase() + t.slice(1);
      out += t;
      afterQuote = false;
    }
    out = out.replace(/\s+([,.;:!?)\]])/g, '$1')
      .replace(/\(\s+/g, '(').replace(/\s+\(/g, ' (')
      .replace(/\s{2,}/g, ' ').trim();
    out = out.replace(/\.\.\./g, '...');
    if (!out) return '';
    // 句首大写（含引号后首字母）
    out = out.replace(/^["']?[a-z]/, function (m) { return m.toUpperCase(); });
    var last = out.charAt(out.length - 1);
    if (out.slice(-3) !== '...' && ',.;:!?)"'.indexOf(last) === -1) {
      out += flags.q ? '?' : (flags.exclaim ? '!' : '.');
    } else if (flags.q && last === '.') {
      out = out.slice(0, -1) + '?';
    } else if (flags.exclaim && last === '.' && !flags.q) {
      out = out.slice(0, -1) + '!';
    }
    return out;
  }

  function splitSentences(line) {
    var out = [], buf = '', i, c;
    for (i = 0; i < line.length; i++) {
      c = line.charAt(i);
      buf += c;
      if (isSentenceEnd(c)) {
        var nxt = line.charAt(i + 1);
        if (nxt === '"' || nxt === '\u201d' || nxt === '\u300d' || nxt === '\u300f') {
          buf += nxt;
          i++;
        }
        out.push(buf);
        buf = '';
      }
    }
    if (buf) out.push(buf);
    return out;
  }

  function translateSentence(raw) {
    var flags = { exclaim: /[\uff01!]/.test(raw), q: /[\uff1f?]/.test(raw) };
    var units = tokenize(raw);
    units = applyGrammar(units, flags);
    var uncovered = [], seenU = {};
    var covered = 0, total = 0, i, u;
    for (i = 0; i < units.length; i++) {
      u = units[i];
      if (!has(MEANINGFUL_KINDS, u.kind) || u.drop) continue;
      total++;
      if (u.known === false) {
        u.en = u.raw; // 译文正文保留原词，不臆造、不插入标注
        if (!has(seenU, u.raw)) { seenU[u.raw] = 1; uncovered.push(u.raw); }
      } else covered++;
    }
    return { text: joinUnits(units, flags), covered: covered, total: total, uncovered: uncovered };
  }

  function countChars(text) {
    return text.replace(/\s/g, '').length;
  }

  function translate(text) {
    var src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    var len = countChars(src);
    var result = {
      text: '', coverage: 0, covered: 0, total: 0, uncovered: [],
      error: '', empty: false, tooLong: false, maxChars: MAX_CHARS
    };
    if (!src.replace(/\s/g, '')) {
      result.empty = true;
      result.error = '\u8bf7\u8f93\u5165\u8981\u7ffb\u8bd1\u7684\u4e2d\u6587\u6587\u672c';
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
      var chunks = splitSentences(lines[li]), rendered = [];
      for (var ci = 0; ci < chunks.length; ci++) {
        var r = translateSentence(chunks[ci]);
        if (r.text) rendered.push(r.text);
        covered += r.covered;
        total += r.total;
        for (var ui = 0; ui < r.uncovered.length; ui++) {
          var frag = r.uncovered[ui];
          if (!has(seenU, frag)) { seenU[frag] = 1; uncovered.push(frag); }
        }
      }
      outLines.push(rendered.join(' '));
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

  function dictStats() {
    var stats = {}, groups = ['PHRASES', 'PROPER', 'IDIOMS', 'WORDS'];
    for (var i = 0; i < groups.length; i++) {
      var n = 0;
      for (var k in DICT[groups[i]]) if (has(DICT[groups[i]], k)) n++;
      stats[groups[i]] = n;
    }
    return stats;
  }

  window.__WQ_TRANSLATE__ = {
    MAX_CHARS: MAX_CHARS,
    translate: translate,
    countChars: countChars,
    dictStats: dictStats,
    debug: function (s) {
      var f = { exclaim: /[\uff01!]/.test(s) };
      var units = applyGrammar(tokenize(s), f);
      return { flags: f, units: units.map(function (u) {
        return { raw: u.raw, en: u.en, kind: u.kind, aux: !!u.aux, drop: !!u.drop };
      }) };
    }
  };
})();
