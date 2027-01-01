# -*- coding: utf-8 -*-
"""最小 ONNX 图检查器：列出 graph inputs/outputs 名称与维度（不依赖第三方库）"""
import struct
import sys

def read_varint(buf, pos):
    shift = 0
    val = 0
    while True:
        b = buf[pos]; pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7

def fields(buf):
    pos = 0
    n = len(buf)
    while pos < n:
        tag, pos = read_varint(buf, pos)
        f, w = tag >> 3, tag & 7
        if w == 0:
            v, pos = read_varint(buf, pos)
            yield f, w, v
        elif w == 2:
            ln, pos = read_varint(buf, pos)
            yield f, w, buf[pos:pos + ln]
            pos += ln
        elif w == 5:
            yield f, w, buf[pos:pos + 4]; pos += 4
        elif w == 1:
            yield f, w, buf[pos:pos + 8]; pos += 8
        else:
            raise ValueError('wire %d field %d' % (w, f))

def tensor_shape(buf):
    dims = []
    for f, w, v in fields(buf):
        if f == 1 and w == 2:  # dim
            dname = None
            dval = None
            for f2, w2, v2 in fields(v):
                if f2 == 1 and w2 == 0: dval = v2
                elif f2 == 3 and w2 == 2: dname = v2.decode('utf8')
            dims.append(dval if dval is not None else ("'" + dname + "'" if dname else '?'))
    return dims

def inspect(path):
    buf = open(path, 'rb').read()
    # ModelProto: field 7 = graph
    graph = None
    for f, w, v in fields(buf):
        if f == 7 and w == 2:
            graph = v
    ins, outs = [], []
    vi_inits = 0
    nodes = 0
    for f, w, v in fields(graph):
        if f == 11:  # input ValueInfoProto
            for f2, w2, v2 in fields(v):
                if f2 == 1: name = v2.decode('utf8')
                elif f2 == 2: dims = tensor_shape(v2)
            ins.append((name, dims))
        elif f == 12:  # output
            for f2, w2, v2 in fields(v):
                if f2 == 1: name = v2.decode('utf8')
                elif f2 == 2: dims = tensor_shape(v2)
            outs.append((name, dims))
        elif f == 5:  # initializer
            vi_inits += 1
        elif f == 1:  # node
            nodes += 1
    print('== %s' % path)
    print('   nodes: %d initializers: %d' % (nodes, vi_inits))
    print('   inputs:')
    for n2, d in ins:
        print('     %-42s %s' % (n2, d))
    print('   outputs:')
    for n2, d in outs:
        print('     %-42s %s' % (n2, d))

for p in sys.argv[1:]:
    inspect(p)
