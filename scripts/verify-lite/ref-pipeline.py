# -*- coding: utf-8 -*-
"""
verify-lite/ref-pipeline.py —— Python 参考推理管线（金标准）：
  我的分词器 → ONNX int8 encoder → SSRU 贪心解码循环 → target piece 解码 → 中文译文。
产出 gold-enzh.json，供浏览器 JS 实现逐句对拍。
"""
import json
import math
import numpy as np
import onnxruntime as ort

VOCAB = json.load(open('model-enzh/vocab.json', encoding='utf8'))
TVOCAB = json.load(open('model-enzh/target_vocab.json', encoding='utf8'))
ID2PIECE = {v: k for k, v in TVOCAB.items()}

# 归一化（NFKC + delta + suppress，与 JS 实现同一逻辑）
nd = json.load(open('norm-delta.json', encoding='utf8'))
DELTA = nd['delta']
SUPPRESS = set(nd['suppress'])

def normalize(text):
    out = []
    i = 0
    n = len(text)
    keys = sorted(DELTA.keys(), key=len, reverse=True)
    while i < n:
        m = None
        for k in keys:
            if text.startswith(k, i):
                m = k
                break
        if m is not None:
            out.append(DELTA[m])
            i += len(m)
        else:
            ch = text[i]
            out.append(ch if ch in SUPPRESS else unicodedata.normalize('NFKC', ch))
            i += 1
    s = ''.join(out)
    s = ' '.join(s.split(' ')).strip(' ')
    return '\u2581' + s.replace(' ', '\u2581') if s else ''

import unicodedata  # noqa: E402  (归一化函数要用)

scores = {}
for line in open('model-enzh/source.tsv', encoding='utf8'):
    line = line.rstrip('\n')
    if line:
        piece, score = line.split('\t')
        scores[piece] = float(score)
MIN_SCORE = min(scores.values())

def viterbi(text, max_len=32):
    n = len(text)
    best = [None] * (n + 1)
    best[0] = (0.0, [])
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
                fsc += scores.get(bp, MIN_SCORE - 10.0)
            best[i + 1] = (bs + fsc - 10.0, path + fb)
    return [VOCAB.get(p, 1) for p in (best[n][1] if best[n] else [])]

def encode(s):
    return viterbi(normalize(s)) + [0]  # </s>

# ---------- ONNX ----------
so = ort.SessionOptions()
so.intra_op_num_threads = 2
so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
enc = ort.InferenceSession('model-enzh/encoder_model.int8.onnx', so, providers=['CPUExecutionProvider'])
dec = ort.InferenceSession('model-enzh/decoder_model_merged.int8.onnx', so, providers=['CPUExecutionProvider'])

def translate(s, max_steps=256):
    ids = np.asarray([encode(s)], dtype=np.int64)
    mask = np.ones_like(ids)
    ehs = enc.run(None, {'input_ids': ids, 'attention_mask': mask})[0]
    N = ehs.shape[1]
    pasts = [np.zeros((1, 1, 0, 384), dtype=np.float32) for _ in range(4)]
    pos = np.zeros((1, 1, 0, 1), dtype=np.float32)
    tok = 32000  # <pad>
    out = []
    for step in range(max_steps):
        feeds = {
            'input_ids': np.asarray([[tok]], dtype=np.int64),
            'encoder_attention_mask': mask,
            'encoder_hidden_states': ehs,
            'use_cache_branch': np.zeros((1,), dtype=bool),
            'past_key_values.4.decoder.key': pos,
        }
        for l in range(4):
            feeds['past_key_values.%d.decoder.key' % l] = pasts[l]
        logits, *presents = dec.run(None, feeds)
        tok = int(np.argmax(logits[0, 0]))
        if tok == 0:  # </s>
            break
        out.append(tok)
        pasts = [presents[l] for l in range(4)]
        pos = presents[4]
    # 解码：piece 拼接 → ▁→空格 → byte 还原
    pieces = [ID2PIECE.get(t, '<unk>') for t in out]
    buf = []
    bytes_buf = []
    for p in pieces:
        if p.startswith('<0x') and p.endswith('>') and len(p) == 6:
            bytes_buf.append(int(p[3:5], 16))
            continue
        if bytes_buf:
            buf.append(bytes(bytes_buf).decode('utf8', errors='replace'))
            bytes_buf = []
        buf.append(p)
    if bytes_buf:
        buf.append(bytes(bytes_buf).decode('utf8', errors='replace'))
    text = ''.join(buf).replace('\u2581', ' ').strip()
    return text, pieces

tests = json.load(open('ref-tokenize-enzh.json', encoding='utf8'))
corpus = list(tests.keys()) + [
    'Machine learning models convert text from one language to another automatically.',
    'On December 19, 2026, the temperature dropped to -12\u00b0C in Harbin; over 100 flights were cancelled.',
    'Prof. Zhang\u2019s team published 3 papers in Nature & Science (impact factor: 50+).',
    'E-mail me at user@example.com or visit https://example.com/path?q=1.',
    "It's a test\u2014with em\u2013dash and\u2026 ellipsis.",
    'The Great Wall of China attracts millions of tourists every year.',
    'She said: "Learning never exhausts the mind." \u2014 Leonardo da Vinci',
    'My phone number is +86 138 0000 0000.',
]

results = []
for t in corpus:
    text, pieces = translate(t)
    results.append({'src': t, 'translation': text, 'npieces': len(pieces)})
    print(repr(t))
    print('  ->', text)

json.dump(results, open('gold-enzh.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print('\nsaved gold-enzh.json (%d sentences)' % len(results))
