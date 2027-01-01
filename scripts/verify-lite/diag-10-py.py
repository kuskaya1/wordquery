# -*- coding: utf-8 -*-
"""diag-10-py.py —— 对 #10 句记录 Python 侧逐步 argmax/gap，找是否存在极小 gap 步。"""
import json
import numpy as np
import onnxruntime as ort

TVOCAB = json.load(open('model-enzh/target_vocab.json', encoding='utf8'))
ID2PIECE = {v: k for k, v in TVOCAB.items()}
ref = json.load(open('ref-tokenize-enzh.json', encoding='utf8')) if False else None

# 与 ref-pipeline.py 相同的归一化 + Viterbi
import unicodedata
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

scores = {}
for line in open('model-enzh/source.tsv', encoding='utf8'):
    line = line.rstrip('\n')
    if line:
        piece, score = line.split('\t')
        scores[piece] = float(score)
MIN_SCORE = min(scores.values())
VOCAB = json.load(open('model-enzh/vocab.json', encoding='utf8'))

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

SRC = "Prof. Zhang\u2019s team published 3 papers in Nature & Science (impact factor: 50+)."
ids = viterbi(normalize(SRC)) + [0]
print('ids:', ids)

so = ort.SessionOptions()
so.intra_op_num_threads = 2
so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
enc = ort.InferenceSession('model-enzh/encoder_model.int8.onnx', so, providers=['CPUExecutionProvider'])
dec = ort.InferenceSession('model-enzh/decoder_model_merged.int8.onnx', so, providers=['CPUExecutionProvider'])
idarr = np.asarray([ids], dtype=np.int64)
mask = np.ones_like(idarr)
ehs = enc.run(None, {'input_ids': idarr, 'attention_mask': mask})[0]
pasts = [np.zeros((1, 1, 0, 384), dtype=np.float32) for _ in range(4)]
pos = np.zeros((1, 1, 0, 1), dtype=np.float32)
tok = 32000
steps = []
for step in range(64):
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
    l0 = logits[0, 0]
    order = np.argsort(l0)[::-1]
    top1, top2 = int(order[0]), int(order[1])
    steps.append({'step': step, 'argmax': top1, 'piece': ID2PIECE.get(top1, '?'),
                  'gap': round(float(l0[top1] - l0[top2]), 6), 'top2piece': ID2PIECE.get(top2, '?')})
    tok = top1
    if tok == 0:
        break
    pasts = [presents[l] for l in range(4)]
    pos = presents[4]
json.dump({'ids': ids, 'steps': steps}, open('diag-10-py.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
ming = min(steps, key=lambda s: s['gap'])
print('最小 gap 步:', ming)
for s in steps:
    print(s)
