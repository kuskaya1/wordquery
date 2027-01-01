# -*- coding: utf-8 -*-
"""
verify-lite/spm-js-impl.py —— 从 source.spm 的 precompiled charsmap 提取归一化规则表，
并实现 unigram Viterbi 分词，与 SentencePieceProcessor 官方输出逐句对拍。

产物：
  charsmap.json   —— { "原文": "归一化", ... }（只保留 key != value 的条目）
  viterbi 状态用于对拍报告。
"""
import struct
import json
import unicodedata

SPM = 'model-enzh/source.spm'
TSV = 'model-enzh/source.tsv'

# ---------- 1. 解析 ModelProto，取 precompiled_charsmap ----------
def read_varint(buf, pos):
    shift = 0
    val = 0
    while True:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7

def parse_model(path):
    buf = open(path, 'rb').read()
    pos = 0
    charsmap = None
    pieces = []
    while pos < len(buf):
        tag, pos = read_varint(buf, pos)
        field, wire = tag >> 3, tag & 7
        if field == 1 and wire == 2:  # pieces
            ln, pos = read_varint(buf, pos)
            pos += ln
        elif field == 2 and wire == 2:  # trainer_spec
            ln, pos = read_varint(buf, pos)
            pos += ln
        elif field == 3 and wire == 2:  # normalizer_spec
            ln, pos = read_varint(buf, pos)
            sub = buf[pos:pos + ln]
            pos += ln
            p2 = 0
            while p2 < len(sub):
                t2, p2 = read_varint(sub, p2)
                f2, w2 = t2 >> 3, t2 & 7
                if w2 == 2:
                    l2, p2 = read_varint(sub, p2)
                    if f2 == 2:  # precompiled_charsmap = 2
                        charsmap = sub[p2:p2 + l2]
                    p2 += l2
                elif w2 == 0:
                    _, p2 = read_varint(sub, p2)
                else:
                    break
        elif field == 4 and wire == 2:  # self_test_data
            ln, pos = read_varint(buf, pos)
            pos += ln
        elif wire == 2:
            ln, pos = read_varint(buf, pos)
            pos += ln
        elif wire == 0:
            _, pos = read_varint(buf, pos)
        elif wire == 5:
            pos += 4
        elif wire == 1:
            pos += 8
        else:
            raise ValueError('wire %d at field %d' % (wire, field))
    return charsmap

# ---------- 2. 解析 charsmap（[u32 trie_size][trie][normalized\0]）+ darts-clone 遍历 ----------
def parse_charsmap(blob):
    (tsz,) = struct.unpack_from('<I', blob, 0)
    trie = blob[4:4 + tsz]
    normalized = blob[4 + tsz:]
    n = len(trie) // 4
    units = struct.unpack('<%dI' % n, trie)
    assert normalized[-1] == 0

    def offset(u):
        return (u >> 10) << ((u >> 9) & 1)

    entries = {}

    def value_str(v):
        end = normalized.index(0, v)
        return normalized[v:end].decode('utf8')

    # DFS 枚举全部 key（字节序列）
    stack = [(0 ^ offset(units[0]), [])]
    steps = 0
    while stack:
        base, key = stack.pop()
        steps += 1
        for b in range(256):
            p = base ^ b
            if p >= n or p < 0:
                continue
            u = units[p]
            lbl = u & 0x800000FF
            if lbl != b:
                continue
            nkey = key + [b]
            p2 = p ^ offset(u)
            if (u >> 8) & 1:  # has_leaf
                leaf = units[p2]
                entries[bytes(nkey)] = value_str(leaf & 0x7FFFFFFF)
            if not (u & 0x80000000):  # 非叶才有子节点
                stack.append((p2, nkey))
    return entries

# ---------- 3. 归一化（复刻 normalizer.cc 语义） ----------
def normalize(text, cmap):
    # 逐码点 charsmap 替换（多码点 key 少见，此处先按最长匹配做代码点级替换）
    out = []
    i = 0
    keys = sorted(cmap.keys(), key=len, reverse=True)
    # 为性能预构建按首字符分组
    while i < len(text):
        matched = False
        for k in keys:
            if text.startswith(k, i):
                out.append(cmap[k])
                i += len(k)
                matched = True
                break
        if not matched:
            out.append(text[i])
            i += 1
    s = ''.join(out)
    # remove_extra_whitespaces：折叠连续空格 + 去首尾；escape：' '→'▁'；add_dummy_prefix
    s = ' '.join(s.split(' ')).strip(' ')
    return '\u2581' + s.replace(' ', '\u2581') if s else ''

# ---------- 4. unigram Viterbi ----------
def load_scores():
    scores = {}
    with open(TSV, encoding='utf8') as f:
        for line in f:
            line = line.rstrip('\n')
            if not line:
                continue
            piece, score = line.split('\t')
            scores[piece] = float(score)
    return scores

def viterbi_encode(text, scores, max_len=32):
    n = len(text)
    best = [None] * (n + 1)
    best[0] = (0.0, [])
    min_score = min(scores.values())
    for i in range(n):
        if best[i] is None:
            continue
        base_score, path = best[i]
        # 尝试所有词表 piece
        for l in range(1, min(max_len, n - i) + 1):
            piece = text[i:i + l]
            sc = scores.get(piece)
            if sc is not None:
                cand = (base_score + sc, path + [piece])
                if best[i + l] is None or cand[0] > best[i + l][0]:
                    best[i + l] = cand
        # 未知字符 → byte fallback（UTF-8 字节逐个 <0xXX>）
        if best[i + 1] is None:
            ch = text[i]
            fb = []
            fsc = 0.0
            for b in ch.encode('utf8'):
                bp = '<0x%02X>' % b
                fb.append(bp)
                fsc += scores.get(bp, min_score - 10.0)
            cand = (base_score + fsc - 10.0, path + fb)
            best[i + 1] = cand
    return [i2b(p) if False else p for p in (best[n][1] if best[n] else [])]

# ---------- 5. 对拍 ----------
def main():
    blob = parse_model(SPM)
    entries = parse_charsmap(blob)
    # 只保留变化的条目
    cmap = {k.decode('utf8'): v for k, v in entries.items() if k.decode('utf8') != v}
    print('charsmap entries total:', len(entries), 'changed:', len(cmap))
    # 已知样例
    for probe in ['\u2019', '\u201c', '\u2014', '\u00a0', '\uff01', '\ufb01', '\u4e16']:
        print(' ', hex(ord(probe)), repr(probe), '->', repr(cmap.get(probe, probe)))

    scores = load_scores()
    print('tsv scores:', len(scores))

    # 对拍语料
    tests = json.load(open('ref-tokenize-enzh.json', encoding='utf8'))
    texts = list(tests.keys())
    # 补充刁钻样例
    texts += [
        '你好', ' caf\u00e9 na\u00efve r\u00e9sum\u00e9', '\U0001F600 emoji test',
        '\uff34\uff45\uff46\uff47 fullwidth', '\u2460\u2461 circled',
        'i.e. e.g. U.S.A. 3.14', 'x\u0301 combining', 'tom\u200bjerry zwj',
        '\u3000ideographic space', '\u2003em space here',
        'The\u00a0NBSP\u00a0test', 'mix\u4e2d\u6587en',
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '!!!???...,,,',
    ]
    import sentencepiece as spm
    sp = spm.SentencePieceProcessor(model_file=SPM)
    ok = 0
    fails = []
    for t in texts:
        ref_ids = sp.encode(t)
        norm = normalize(t, cmap)
        mine = viterbi_encode(norm, scores)
        mine_ids = [int(x[3:5], 16) if False else None for x in mine]
        # piece → id via vocab.json
        vj = json.load(open('model-enzh/vocab.json', encoding='utf8'))
        mine_ids = [vj.get(p, -1) for p in mine]
        # </s> 追加
        ref_ids_cmp = ref_ids
        if mine_ids == ref_ids_cmp:
            ok += 1
        else:
            fails.append((t, ref_ids, mine, mine_ids))
    print('MATCH %d/%d' % (ok, len(texts)))
    for t, ref, mine, ids in fails[:6]:
        print('FAIL', repr(t))
        print('  ref pieces:', sp.encode(t, out_type=str))
        print('  mine      :', mine)
        print('  ref ids   :', ref)
        print('  mine ids  :', ids)

    # 保存 charsmap（供 JS 使用）
    json.dump(cmap, open('charsmap.json', 'w', encoding='utf8'), ensure_ascii=False, sort_keys=True)
    print('saved charsmap.json (%d entries)' % len(cmap))

if __name__ == '__main__':
    main()
