# -*- coding: utf-8 -*-
"""把 nmt_nfkc precompiled charsmap 展开为逐码点映射表（供 JS 归一化使用）"""
import json
import sys

try:
    from sentencepiece import SentencePieceNormalizer
    norm = SentencePieceNormalizer(model_file='model-enzh/source.spm')
    HAVE_NORM = True
except Exception as e:
    print('SentencePieceNormalizer unavailable:', e)
    HAVE_NORM = False

changes = {}
if HAVE_NORM:
    # 每个有效标量码点单独过 normalizer（前后加可保留上下文？nmt_nfkc 的 trie 有跨码点匹配，
    # 单码点展开覆盖绝大多数情形；跨码点条目在真实英文/中文文本中极罕见）
    for cp in list(range(0x9, 0x10000)) + list(range(0x10000, 0x110000)):
        if 0xD800 <= cp <= 0xDFFF:
            continue
        ch = chr(cp)
        try:
            out = norm.normalize(ch)
        except Exception:
            continue
        if out != ch:
            changes[cp] = out

print('changed codepoints:', len(changes))
# 抽样看看都改了什么
samples = list(changes.items())[:40]
for cp, out in samples:
    print(hex(cp), repr(chr(cp)), '->', repr(out))

# 试一些多码点序列，看有没有跨码点映射差异
if HAVE_NORM:
    seq_tests = []
    for a, b in [('\u0130', ''), ('\uFB01', ''), ('\u3371', ''), ('\U0001F600', ''),
                 ('\u0041\u030A', ''), ('\uFB03', ''), ('\u3358', ''), ('\uFF9D', '')]:
        seq_tests.append((a, norm.normalize(a)))
    for a, out in seq_tests:
        expect = ''.join(changes.get(ord(c), c) for c in a)
        flag = 'OK ' if expect == out else 'MISMATCH'
        print(flag, repr(a), '->', repr(out), '| per-cp:', repr(expect))

json.dump({str(k): v for k, v in changes.items()}, open('norm-map.json', 'w', encoding='utf8'), ensure_ascii=False)
print('saved norm-map.json')
