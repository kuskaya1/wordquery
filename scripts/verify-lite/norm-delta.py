# -*- coding: utf-8 -*-
"""计算 charsmap 与 JS NFKC 的差集（delta 表 + 抑制表），并验证合并归一化器与 spm 一致"""
import json
import unicodedata
import sentencepiece as spm

cmap = json.load(open('charsmap.json', encoding='utf8'))

def nfkc(s):
    return unicodedata.normalize('NFKC', s)

# delta：charsmap 条目与 NFKC 结果不同
delta = {}
same = 0
for k, v in cmap.items():
    if nfkc(k) == v:
        same += 1
    else:
        delta[k] = v
print('entries:', len(cmap), 'same-as-NFKC:', same, 'delta:', len(delta))
delta_multi = {k: v for k, v in delta.items() if len(k) > 1}
delta_single = {k: v for k, v in delta.items() if len(k) == 1}
print('delta single:', len(delta_single), 'delta multi:', len(delta_multi))

# 抑制表：NFKC 会变但 charsmap 没有条目的单码点（保持原样）
suppress = []
for cp in list(range(0xA0, 0x10000)) + list(range(0x10000, 0x110000)):
    ch = chr(cp)
    if nfkc(ch) != ch and ch not in cmap:
        suppress.append(ch)
print('suppress count:', len(suppress), suppress[:20])

json.dump({'delta': delta, 'suppress': suppress}, open('norm-delta.json', 'w', encoding='utf8'), ensure_ascii=False)

# ---------- 合并归一化器（与未来 JS 实现同一逻辑） ----------
def normalize(text, delta, suppress):
    keys = sorted(delta.keys(), key=len, reverse=True)
    out = []
    i = 0
    n = len(text)
    while i < n:
        m = None
        for k in keys:
            if text.startswith(k, i):
                m = k
                break
        if m is not None:
            out.append(delta[m])
            i += len(m)
        else:
            ch = text[i]
            if ch not in suppress:
                out.append(nfkc(ch))
            else:
                out.append(ch)
            i += 1
    s = ''.join(out)
    s = ' '.join(s.split(' ')).strip(' ')
    return '\u2581' + s.replace(' ', '\u2581') if s else ''

# ---------- Viterbi（同前） ----------
def load_scores():
    scores = {}
    for line in open('model-enzh/source.tsv', encoding='utf8'):
        line = line.rstrip('\n')
        if line:
            piece, score = line.split('\t')
            scores[piece] = float(score)
    return scores

def viterbi(text, scores, max_len=32):
    n = len(text)
    best = [None] * (n + 1)
    best[0] = (0.0, [])
    min_score = min(scores.values())
    for i in range(n):
        if best[i] is None:
            continue
        bs, path = best[i]
        for l in range(1, min(max_len, n - i) + 1):
            piece = text[i:i + l]
            sc = scores.get(piece)
            if sc is not None:
                cand = (bs + sc, path + [piece])
                if best[i + l] is None or cand[0] > best[i + l][0]:
                    best[i + l] = cand
        if best[i + 1] is None:
            ch = text[i]
            fsc = 0.0
            fb = []
            for b in ch.encode('utf8'):
                bp = '<0x%02X>' % b
                fb.append(bp)
                fsc += scores.get(bp, min_score - 10.0)
            best[i + 1] = (bs + fsc - 10.0, path + fb)
    return best[n][1] if best[n] else []

# ---------- 大语料对拍 ----------
sp = spm.SentencePieceProcessor(model_file='model-enzh/source.spm')
vj = json.load(open('model-enzh/vocab.json', encoding='utf8'))
base_tests = [
    'Hello, world!', 'The weather is very good today.', "I don't know what you're talking about.",
    'In 2024, Beijing hosted over 1,000 events.', 'Dr. Smith said: "it costs $5.50" — really?',
    "The People's Republic of China was founded in 1949.", 'Tom & Jerry went to McDonald\u2019s at 3 p.m.',
    'Covid-19 changed everything; GDP fell by 5%.', ' caf\u00e9 na\u00efve r\u00e9sum\u00e9',
    '\U0001F600 emoji test', '\uff34\uff45\uff46\uff47 fullwidth', '\u2460\u2461 circled',
    'i.e. e.g. U.S.A. 3.14', 'x\u0301 combining', 'tom\u200bjerry zwj', '\u3000ideographic space',
    '\u2003em space here', 'The\u00a0NBSP\u00a0test', 'mix\u4e2d\u6587en',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '!!!???...,,,', '\uff21\uff22 fullwidth caps',
    '\u02bcapostrophe', '\uff01\uff05\uff09\uff2c', 'ﬁ ligature and ㎡ m²',
]
corpus = base_tests
# 附加：维基风格长句 + 数字 + 标点
corpus += [
    'Machine learning models convert text from one language to another automatically.',
    'On December 19, 2026, the temperature dropped to -12\u00b0C in Harbin; over 100 flights were cancelled.',
    'Prof. Zhang\u2019s team published 3 papers in Nature & Science (impact factor: 50+).',
    'E-mail me at user@example.com or visit https://example.com/path?q=1.',
    "It's a test\u2014with em\u2013dash and\u2026 ellipsis.",
]
ok = 0
fails = []
scores = load_scores()
for t in corpus:
    ref = sp.encode(t)
    mine = [vj.get(p, -1) for p in viterbi(normalize(t, delta, suppress), scores)]
    if mine == ref:
        ok += 1
    else:
        fails.append((t, ref, mine, sp.encode(t, out_type=str), viterbi(normalize(t, delta, suppress), scores)))
print('MATCH %d/%d' % (ok, len(corpus)))
for f in fails[:8]:
    print('FAIL', repr(f[0]))
    print('  ref:', f[3])
    print('  mine:', f[4])
