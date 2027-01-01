"""Mozilla Firefox Translations (Bergamot) student models in PyTorch, from the float Marian
checkpoint (final.model.npz.best-chrf.npz): transformer encoder + SSRU decoder, as in Marian
v1.12 (transformer.h, rnn/cells.h):

- embeddings * sqrt(dim) + sinusoid positions (sin half, cos half, log(1e4)/(n/2 - 1) step);
- every sublayer "dan": dropout (none at inference), + residual, layer norm (eps 1e-9);
- decoder layer: SSRU (c = s*c' + (1-s)*xW, s = sigmoid(xWf + bf), out = relu(c)), then
  cross attention, then FFN; the first step's input is an all-zero embedding;
- output = h . decoder_Wemb^T + decoder_ff_logit_out_b (tied target embeddings).
"""
import math

import numpy as np
import torch
from torch import nn

EPS = 1e-9


def sinusoid(positions: torch.Tensor, dim: int) -> torch.Tensor:
    n = dim // 2
    inc = np.float32(-math.log(10000.0) / (n - 1))
    # Python's exp, rounded once: torch's own differs in the last bit between processors, and so would the file.
    scales = torch.tensor([math.exp(np.float32(i) * inc) for i in range(n)], dtype=torch.float32)
    v = positions.float().unsqueeze(-1) * scales
    return torch.cat([torch.sin(v), torch.cos(v)], dim=-1)


def ln(x, g, b):
    mu = x.mean(-1, keepdim=True)
    var = ((x - mu) ** 2).mean(-1, keepdim=True)
    return (x - mu) / torch.sqrt(var + EPS) * g + b


class Weights:
    def __init__(self, npz):
        z = np.load(npz)
        self.t = {k: torch.from_numpy(z[k].astype(np.float32)) for k in z.files if not k.startswith("special:")}
        cfg = bytes(z["special:model.yml"].astype("uint8")).decode()
        self.cfg = {line.split(":")[0].strip(): line.split(":", 1)[1].strip() for line in cfg.splitlines() if ":" in line and not line.startswith(" ")}

    def __getitem__(self, k):
        # tied-embeddings-all: one table, "Wemb", for the source and the target.
        if k in ("encoder_Wemb", "decoder_Wemb") and k not in self.t:
            return self.t["Wemb"]
        return self.t[k]


def split_heads(x, heads):
    """(1, words, dim) -> (1, heads, words, dim / heads)"""
    return x.reshape(1, -1, heads, int(x.shape[-1]) // heads).transpose(1, 2)


def keys_values(W, p, x, heads):
    return tuple(split_heads(x @ W[f"{p}_W{n}"] + W[f"{p}_b{n}"], heads) for n in "kv")


def attention(W, p, x, keys, values, heads, mask):
    dim = int(x.shape[-1])
    q = split_heads(x @ W[p + "_Wq"] + W[p + "_bq"], heads)
    s = (q @ keys.transpose(-1, -2)) / math.sqrt(dim // heads)
    s = s + (1.0 - mask[:, None, None, :].float()) * -1e9
    a = (torch.softmax(s, dim=-1) @ values).transpose(1, 2).reshape(1, -1, dim)
    return a @ W[p + "_Wo"] + W[p + "_bo"]


def ffn(W, p, x):
    return torch.relu(x @ W[p + "_W1"] + W[p + "_b1"]) @ W[p + "_W2"] + W[p + "_b2"]


class Encoder(nn.Module):
    """-> (2 * decoder layers, heads, words, dim / heads): keys and values of each cross attention, layer by layer."""

    def __init__(self, W: Weights):
        super().__init__()
        self.W = W
        self.dim = W["encoder_Wemb"].shape[1]
        self.heads = int(W.cfg["transformer-heads"])
        self.depth = int(W.cfg["enc-depth"])
        self.decoder_depth = int(W.cfg["dec-depth"])

    def forward(self, input_ids, attention_mask):
        W = self.W
        x = W["encoder_Wemb"][input_ids] * math.sqrt(self.dim)
        x = x + sinusoid(torch.arange(input_ids.shape[1]), self.dim)
        for layer in range(1, self.depth + 1):
            p = f"encoder_l{layer}_self"
            x = ln(x + attention(W, p, x, *keys_values(W, p, x, self.heads), self.heads, attention_mask), W[p + "_Wo_ln_scale"], W[p + "_Wo_ln_bias"])
            p = f"encoder_l{layer}_ffn"
            x = ln(x + ffn(W, p, x), W[p + "_ffn_ln_scale"], W[p + "_ffn_ln_bias"])
        return torch.cat([t for layer in range(1, self.decoder_depth + 1) for t in keys_values(W, f"decoder_l{layer}_context", x, self.heads)])


class DecoderStep(nn.Module):
    """One step. cross: what `Encoder` returns; states: (layers, batch, dim) SSRU cells; position: number of previous steps."""

    def __init__(self, W: Weights):
        super().__init__()
        self.W = W
        self.dim = W["decoder_Wemb"].shape[1]
        self.heads = int(W.cfg["transformer-heads"])
        self.depth = int(W.cfg["dec-depth"])

    def forward(self, embedding, position, cross, mask, states):
        W = self.W
        x = embedding * math.sqrt(self.dim) + sinusoid(position, self.dim)
        new = []
        for layer in range(1, self.depth + 1):
            p = f"decoder_l{layer}_rnn"
            xw = x @ W[p + "_W"]
            f = torch.sigmoid(x @ W[p + "_Wf"] + W[p + "_bf"])
            c = f * states[layer - 1].unsqueeze(1) + (1 - f) * xw
            new.append(c.squeeze(1))
            x = ln(x + torch.relu(c), W[p + "_ffn_ln_scale"], W[p + "_ffn_ln_bias"])
            p = f"decoder_l{layer}_context"
            x = ln(x + attention(W, p, x, cross[2 * layer - 2:2 * layer - 1], cross[2 * layer - 1:2 * layer], self.heads, mask), W[p + "_Wo_ln_scale"], W[p + "_Wo_ln_bias"])
            p = f"decoder_l{layer}_ffn"
            x = ln(x + ffn(W, p, x), W[p + "_ffn_ln_scale"], W[p + "_ffn_ln_bias"])
        logits = x @ W["decoder_Wemb"].T + W["decoder_ff_logit_out_b"]
        return logits, torch.stack(new)


def greedy(W, enc_m, dec_m, src_ids, max_len=None):
    ids = torch.tensor([src_ids])
    mask = torch.ones_like(ids)
    enc = enc_m(ids, mask)
    dim = dec_m.dim
    states = torch.zeros(dec_m.depth, 1, dim)
    emb = torch.zeros(1, 1, dim)
    out = []
    for step in range(max_len or 2 * len(src_ids) + 10):
        logits, states = dec_m(emb, torch.tensor([[step]]), enc, mask, states)
        tok = int(logits[0, -1].argmax())
        if tok == 0:
            break
        out.append(tok)
        emb = W["decoder_Wemb"][tok].view(1, 1, dim)
    return out
