"""Greedy output of bergamot_model.py against Marian's own (Mozilla's evaluation/student-finetuned/devtest.*).

usage: bergamot_parity.py <dir with npz, vocabs, devtest.<src>, devtest.<tgt>> <src> <tgt> <n sentences>
"""
import sys
from pathlib import Path

import sentencepiece as spm
import torch

sys.path.insert(0, str(Path(__file__).parent))
from bergamot_model import DecoderStep, Encoder, Weights, greedy

d = Path(sys.argv[1])
src, tgt, n = sys.argv[2], sys.argv[3], int(sys.argv[4])
W = Weights(d / "final.model.npz.best-chrf.npz")
ssp = spm.SentencePieceProcessor(model_file=str(d / f"vocab.{src}.spm"))
tsp = spm.SentencePieceProcessor(model_file=str(d / f"vocab.{tgt}.spm"))
enc, dec = Encoder(W).eval(), DecoderStep(W).eval()
srcs = (d / f"devtest.{src}").read_text(encoding="utf-8").splitlines()[:n]
refs = (d / f"devtest.{tgt}").read_text(encoding="utf-8").splitlines()[:n]
same = 0
with torch.no_grad():
    for s, r in zip(srcs, refs, strict=True):
        h = tsp.decode(greedy(W, enc, dec, ssp.encode(s) + [0]))
        same += h == r
        if h != r:
            print("MINE:", h, "\nMARIAN:", r)
print(f"identical {same}/{n}")
