# -*- coding: utf-8 -*-
"""解析 source.spm 的 normalizer 配置 + 对比 source.tsv 的 piece/score 覆盖"""
from sentencepiece import sentencepiece_model_pb2 as sp_pb2
import json

m = sp_pb2.ModelProto()
with open('model-enzh/source.spm', 'rb') as f:
    m.ParseFromString(f.read())

n = m.normalizer_spec
print('normalizer name:', n.name)
print('add_dummy_prefix:', n.add_dummy_prefix, 'remove_extra_whitespaces:', n.remove_extra_whitespaces, 'escape_whitespaces:', n.escape_whitespaces)
print('precompiled_charsmap bytes:', len(n.precompiled_charsmap))
print('trainer_spec user_defined_symbols:', list(m.trainer_spec.user_defined_symbols))
print('byte_fallback:', m.trainer_spec.byte_fallback, 'max_sentencepiece_length:', m.trainer_spec.max_sentencepiece_length)

# pieces + scores
pieces = {}
for p in m.pieces:
    pieces[p.piece] = p.score
print('spm piece count:', len(pieces))

# source.tsv
tsv = {}
order = []
with open('model-enzh/source.tsv', encoding='utf8') as f:
    for line in f:
        line = line.rstrip('\n')
        if not line:
            continue
        piece, score = line.split('\t')
        tsv[piece] = float(score)
        order.append(piece)
print('tsv piece count:', len(tsv))

missing = [p for p in pieces if p not in tsv]
extra = [p for p in tsv if p not in pieces]
print('in spm but not tsv:', missing[:20], len(missing))
print('in tsv but not spm:', extra[:20], len(extra))

# 分数是否一致
diff = [(p, pieces[p], tsv[p]) for p in pieces if p in tsv and abs(pieces[p] - tsv[p]) > 1e-6]
print('score diffs:', len(diff), diff[:5])

# vocab.json
vj = json.load(open('model-enzh/vocab.json', encoding='utf8'))
print('vocab.json size:', len(vj))
not_in_spm = [k for k in vj if k not in pieces]
print('in vocab.json but not spm:', not_in_spm[:10], len(not_in_spm))
# vocab.json id 与 spm 顺序对比
id_mismatch = 0
for i, p in enumerate(m.pieces):
    if vj.get(p.piece) != i:
        id_mismatch += 1
        if id_mismatch < 5:
            print('  mismatch:', p.piece, 'spm idx', i, 'vocab.json', vj.get(p.piece))
print('id mismatch count:', id_mismatch)

# tsv 行序与 spm 顺序对比（去掉 missing 后）
print('tsv first 10:', order[:10])
print('spm first 10:', [p.piece for p in m.pieces[:10]])
