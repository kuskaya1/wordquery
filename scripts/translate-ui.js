/*!
 * translate-ui.js —— WordQuery 离线中英互译页交互层（主版与全量版共用，ES5，零网络请求）
 *
 * 依赖：window.__WQ_TRANSLATE__（translate / countChars / MAX_CHARS）
 * 英→中优先复用页面内嵌词库 window.__wordquery.search，仅做只读查询，不改动查词状态。
 * 只负责 DOM 与状态呈现，方便独立替换翻译引擎。
 */
(function () {
  'use strict';

  var engine = window.__WQ_TRANSLATE__;
  var input = document.getElementById('translate-input');
  var submitBtn = document.getElementById('translate-submit');
  var clearBtn = document.getElementById('translate-clear');
  var countEl = document.getElementById('translate-count');
  var errorEl = document.getElementById('translate-error');
  var resultEl = document.getElementById('translate-result');
  var labelEl = document.getElementById('translate-label');
  var dirZhEn = document.getElementById('translate-dir-zh-en');
  var dirEnZh = document.getElementById('translate-dir-en-zh');
  var swapBtn = document.getElementById('translate-swap');
  if (!engine || !input || !submitBtn || !clearBtn || !countEl || !errorEl || !resultEl) return;

  var MAX_CHARS = engine.MAX_CHARS || 2000;
  var copyTimer = null;
  var lastResult = null;
  var dir = 'zh-en';

  var CONF = {
    'zh-en': {
      label: '输入中文',
      placeholder: '例如：你好，世界！\n今天天气很好，我们去公园吧。',
      idleTitle: '等待输入中文',
      idleHint: '输入中文后点击「翻译」或按 Ctrl/Cmd + Enter，译文将按原段落与换行呈现。',
      outTitle: '英文译文',
      empty: '请输入要翻译的中文文本'
    },
    'en-zh': {
      label: '输入英文',
      placeholder: '例如：Hello, world!\nThe weather is very good today.',
      idleTitle: '等待输入英文',
      idleHint: '输入英文后点击「翻译」或按 Ctrl/Cmd + Enter，译文将按原段落与换行呈现；优先复用页面内嵌词库。',
      outTitle: '中文译文',
      empty: '请输入要翻译的英文文本'
    }
  };

  /* 只读桥接页面内嵌词库：主版 search 返回元组数组，全量版返回 { exact, out }。 */
  function makeLookup() {
    return function (word) {
      var wq = window.__wordquery;
      if (!wq || typeof wq.search !== 'function') return null;
      var res, t = null, low = String(word || '').toLowerCase();
      try { res = wq.search(word, 1); } catch (e) { return null; }
      if (Object.prototype.toString.call(res) === '[object Array]') {
        if (typeof res[0] === 'string') t = res;
        else if (res.length && res[0] && typeof res[0][0] === 'string' &&
                 String(res[0][0]).toLowerCase() === low) t = res[0];
      } else if (res && res.exact) {
        t = res.exact;
      } else if (res && res.out && res.out.length && res.out[0] &&
                 String(res.out[0][0]).toLowerCase() === low) {
        t = res.out[0];
      }
      return t && typeof t[2] === 'string' ? t : null;
    };
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clearCopyTimer() {
    if (copyTimer) { clearTimeout(copyTimer); copyTimer = null; }
  }
  window.addEventListener('beforeunload', clearCopyTimer);

  function setError(msg) {
    if (!msg) {
      errorEl.hidden = true;
      errorEl.textContent = '';
      errorEl.removeAttribute('role');
      input.setAttribute('aria-invalid', 'false');
    } else {
      errorEl.hidden = false;
      errorEl.textContent = msg;
      errorEl.setAttribute('role', 'alert');
      input.setAttribute('aria-invalid', 'true');
    }
  }

  function updateCount() {
    var n = engine.countChars(input.value);
    countEl.textContent = n + ' / ' + MAX_CHARS + ' 字';
    if (n > MAX_CHARS) countEl.className = 'translate-count translate-count--over';
    else countEl.className = 'translate-count';
  }

  function setDir(next) {
    if (next !== 'zh-en' && next !== 'en-zh') return;
    dir = next;
    var c = CONF[dir];
    if (labelEl) labelEl.textContent = c.label;
    input.setAttribute('placeholder', c.placeholder);
    if (dirZhEn) {
      dirZhEn.setAttribute('aria-selected', dir === 'zh-en' ? 'true' : 'false');
      if (dir === 'zh-en') dirZhEn.classList.add('app-nav__link--active');
      else dirZhEn.classList.remove('app-nav__link--active');
    }
    if (dirEnZh) {
      dirEnZh.setAttribute('aria-selected', dir === 'en-zh' ? 'true' : 'false');
      if (dir === 'en-zh') dirEnZh.classList.add('app-nav__link--active');
      else dirEnZh.classList.remove('app-nav__link--active');
    }
    if (swapBtn) swapBtn.setAttribute('aria-label', dir === 'zh-en' ? '切换为英译中' : '切换为中译英');
  }

  function showIdle() {
    var c = CONF[dir];
    resultEl.innerHTML =
      '<div class="state-panel">' +
        '<div class="state-panel__emoji" aria-hidden="true">🌐</div>' +
        '<h2>' + esc(c.idleTitle) + '</h2>' +
        '<p>' + esc(c.idleHint) + '</p>' +
      '</div>';
  }

  function showError(msg) {
    resultEl.innerHTML =
      '<div class="state-panel state-panel--error" role="alert">' +
        '<div class="state-panel__emoji" aria-hidden="true">⚠️</div>' +
        '<h2>无法完成翻译</h2>' +
        '<p>' + esc(msg) + '</p>' +
      '</div>';
  }

  function showResult(res) {
    var c = CONF[dir];
    var full = res.coverage === 100 && res.uncovered.length === 0;
    var notice = '';
    if (!full) {
      var frags = [];
      for (var i = 0; i < res.uncovered.length && i < 20; i++) frags.push(esc(res.uncovered[i]));
      notice =
        '<div class="translate-notice" id="translate-notice" role="status">' +
          '<strong>部分内容本地词库未覆盖，已保留原文（覆盖率 ' + res.coverage + '%）</strong>' +
          '<span>未覆盖片段：' + frags.join('、') + (res.uncovered.length > 20 ? ' 等' : '') + '</span>' +
        '</div>';
    }
    resultEl.innerHTML =
      '<article class="translate-card">' +
        '<header class="translate-card__head">' +
          '<div>' +
            '<h2 class="panel__title">' + esc(c.outTitle) + '</h2>' +
            '<p class="panel__subtitle">离线词典 + 句式引擎 · 保留原文段落与换行</p>' +
          '</div>' +
          '<div class="translate-card__actions">' +
            '<span class="badge' + (full ? ' badge--accent' : '') + '">覆盖率 ' + res.coverage + '%</span>' +
            '<button class="btn btn--secondary btn--sm" type="button" id="translate-copy">复制译文</button>' +
          '</div>' +
        '</header>' +
        '<div class="translate-output" id="translate-output"></div>' +
        notice +
      '</article>';
    document.getElementById('translate-output').textContent = res.text;
    var copyBtn = document.getElementById('translate-copy');
    if (copyBtn) copyBtn.addEventListener('click', function () { copyOutput(copyBtn); });
  }

  function legacyCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = !!document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    done(ok);
  }

  function selectOutput() {
    var out = document.getElementById('translate-output');
    if (!out || !window.getSelection || !document.createRange) return false;
    try {
      var range = document.createRange();
      range.selectNodeContents(out);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    } catch (e) { return false; }
  }

  function copyOutput(btn) {
    var text = lastResult ? lastResult.text : '';
    if (!text) return;
    clearCopyTimer();
    function done(ok) {
      if (ok) btn.textContent = '已复制';
      else btn.textContent = selectOutput() ? '已选中，请按 Ctrl+C' : '复制失败';
      copyTimer = setTimeout(function () { btn.textContent = '复制译文'; copyTimer = null; }, 2400);
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { legacyCopy(text, done); });
        return;
      } catch (e) {}
    }
    legacyCopy(text, done);
  }

  function doTranslate() {
    clearCopyTimer();
    setError('');
    var raw = input.value;
    updateCount();
    var res;
    try {
      res = engine.translate(raw, dir, dir === 'en-zh' ? makeLookup() : null);
    } catch (e) {
      setError('翻译时发生异常：' + (e && e.message ? e.message : '未知错误'));
      showError('本地翻译引擎运行异常，请重试。');
      return;
    }
    lastResult = res;
    if (res.error) {
      setError(res.error);
      showError(res.error);
      return;
    }
    showResult(res);
  }

  function switchDir(next, carryOutput) {
    clearCopyTimer();
    var text = carryOutput && lastResult && !lastResult.error ? lastResult.text : '';
    setDir(next);
    input.value = text;
    lastResult = null;
    setError('');
    updateCount();
    showIdle();
    input.focus();
  }

  if (dirZhEn) dirZhEn.addEventListener('click', function () { switchDir('zh-en', false); });
  if (dirEnZh) dirEnZh.addEventListener('click', function () { switchDir('en-zh', false); });
  if (swapBtn) swapBtn.addEventListener('click', function () {
    switchDir(dir === 'zh-en' ? 'en-zh' : 'zh-en', true);
  });

  submitBtn.addEventListener('click', doTranslate);
  clearBtn.addEventListener('click', function () {
    clearCopyTimer();
    input.value = '';
    lastResult = null;
    setError('');
    updateCount();
    showIdle();
    input.focus();
  });
  input.addEventListener('input', function () {
    setError('');
    updateCount();
  });
  input.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      doTranslate();
    }
  });

  setDir('zh-en');
  updateCount();
  showIdle();

  // 只读调试接口，便于自动化验收（不发起网络请求）
  window.__wordqueryTranslate = {
    translate: function (text, d) { return engine.translate(text, d || dir, d === 'en-zh' ? makeLookup() : null); },
    direction: function () { return dir; },
    setDirection: function (d) { setDir(d); },
    maxChars: MAX_CHARS,
    render: doTranslate
  };
})();
