# -*- coding: utf-8 -*-
"""用 source.spm 生成参考分词（JS Viterbi 对拍基准）"""
import sentencepiece as spm
import json

sp = spm.SentencePieceProcessor(model_file='model-enzh/source.spm')
tests = [
    'Hello, world!',
    'The weather is very good today.',
    "I don't know what you're talking about.",
    'In 2024, Beijing hosted over 1,000 events.',
    'Dr. Smith said: "it costs $5.50" — really?',
    "The People's Republic of China was founded in 1949.",
    'Tom & Jerry went to McDonald\u2019s at 3 p.m.',
    'Covid-19 changed everything; GDP fell by 5%.',
]
out = {}
for t in tests:
    out[t] = {'pieces': sp.encode(t, out_type=str), 'ids': sp.encode(t)}
json.dump(out, open('ref-tokenize-enzh.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
for t in tests:
    print(repr(t))
    print(' ', out[t]['pieces'])
print('bos/eos/unk/pad:', sp.bos_id(), sp.eos_id(), sp.unk_id(), sp.pad_id(), 'vocab', sp.get_piece_size())
