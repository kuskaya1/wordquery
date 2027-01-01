# -*- coding: utf-8 -*-
"""
verify-lite/diag-steps.py —— 对 "Hello, world!" 记录 Python(ORT CPU) 每步解码：
  step, argmax, top1, top2, gap(top1-top2)。产出 diag-py.json 供与浏览器 wasm 对拍。
"""
import json
import numpy as np
import onnxruntime as ort

TVOCAB = json.load(open('model-enzh/target_vocab.json', encoding='utf8'))
ID2PIECE = {v: k for k, v in TVOCAB.items()}

so = ort.SessionOptions()
so.intra_op_num_threads = 2
so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
enc = ort.InferenceSession('model-enzh/encoder_model.int8.onnx', so, providers=['CPUExecutionProvider'])
dec = ort.InferenceSession('model-enzh/decoder_model_merged.int8.onnx', so, providers=['CPUExecutionProvider'])

ids = [15090, 264, 357, 470, 0]  # "Hello, world!" spm + </s>
W = len(ids)
idarr = np.asarray([ids], dtype=np.int64)
mask = np.ones_like(idarr)
ehs = enc.run(None, {'input_ids': idarr, 'attention_mask': mask})[0]
print('ehs shape', ehs.shape, 'min/max/mean', float(ehs.min()), float(ehs.max()), float(ehs.mean()))
print('ehs head[0,:8]', [round(float(v), 6) for v in ehs[0, 0, :8]])

pasts = [np.zeros((1, 1, 0, 384), dtype=np.float32) for _ in range(4)]
pos = np.zeros((1, 1, 0, 1), dtype=np.float32)
tok = 32000
steps = []
out_ids = []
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
    steps.append({
        'step': step,
        'input': tok,
        'argmax': top1,
        'piece': ID2PIECE.get(top1, '?'),
        'top1': round(float(l0[top1]), 5),
        'top2id': top2,
        'top2piece': ID2PIECE.get(top2, '?'),
        'top2': round(float(l0[top2]), 5),
        'gap': round(float(l0[top1] - l0[top2]), 5),
    })
    tok = top1
    if tok == 0:
        break
    out_ids.append(tok)
    pasts = [presents[l] for l in range(4)]
    pos = presents[4]

json.dump({'ehs': {'min': float(ehs.min()), 'max': float(ehs.max()), 'mean': float(ehs.mean()),
                   'head': [round(float(v), 6) for v in ehs[0, 0, :8]]},
           'steps': steps}, open('diag-py.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print('out_ids', out_ids)
print('pieces', [ID2PIECE.get(t, '?') for t in out_ids])
print('text', ''.join([ID2PIECE.get(t, '?') for t in out_ids]).replace('\u2581', ' ').strip())
for s in steps:
    print(s)
