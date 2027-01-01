"""Bergamot student -> two ONNX graphs with the interface bc-audio marian.rs drives
(the optimum OPUS-MT one), then int8 (quantize_dynamic QInt8, ORT 1.22.0). The same input gives the same bytes.

encoder_model.int8.onnx: input_ids, attention_mask -> last_hidden_state (2*depth, heads, S, dim/heads): not the
  hidden state but what the decoder needs of it, the keys and values of its cross attention, layer by layer. The
  engines hand it to the decoder without looking inside.
decoder_model_merged.int8.onnx: input_ids (1x1), encoder_attention_mask, encoder_hidden_states (the above),
  use_cache_branch (unused), past_key_values.{l}.decoder.key (1,1,T,dim) = the SSRU cell of layer l
  (T = 0 on the first step: a zero cell), past_key_values.{depth}.decoder.key (1,1,P,1) = a 1 per
  step already taken (their sum = the position) -> logits (1,1,V+1), present.* (the new cells, the counter + 1).
The target vocabulary gets "<pad>" = V with an all-zero embedding: Marian's first decoder input.
Its logit is -1e4. Files: encoder/decoder, source.tsv, source.spm, target.spm, vocab.json (source),
target_vocab.json, model.yml.

usage: export_bergamot.py <dir with npz + vocab.<src>.spm + vocab.<tgt>.spm, or one vocab.spm> <src> <tgt> <out>
(torch: the TorchScript exporter, dynamo=False; torch 2.15 defaults to the dynamo one.)
"""
import json
import shutil
import sys
from pathlib import Path

import onnx
import sentencepiece as spm
import torch
from onnx import TensorProto, helper
from onnxruntime.quantization import QuantType, quantize_dynamic

sys.path.insert(0, str(Path(__file__).parent))
from bergamot_model import DecoderStep, Encoder, Weights

d, src, tgt, out = Path(sys.argv[1]), sys.argv[2], sys.argv[3], Path(sys.argv[4])
out.mkdir(parents=True, exist_ok=True)
tmp = out / "fp32"
tmp.mkdir(exist_ok=True)
W = Weights(d / "final.model.npz.best-chrf.npz")
enc, dec = Encoder(W).eval(), DecoderStep(W).eval()
dim, depth = dec.dim, dec.depth
V = W["decoder_Wemb"].shape[0]
table = torch.cat([W["decoder_Wemb"], torch.zeros(1, dim)])


class Dec(torch.nn.Module):
    def forward(self, input_ids, encoder_attention_mask, encoder_hidden_states, *past):
        cells = torch.stack([p.sum(2)[:, 0] for p in past[:depth]])
        position = past[depth].sum(dim=(2, 3)).long()
        logits, new = dec(table[input_ids], position, encoder_hidden_states, encoder_attention_mask, cells)
        logits = torch.cat([logits, torch.full((1, 1, 1), -1e4)], dim=-1)
        presents = [new[layer].view(1, 1, 1, dim) for layer in range(depth)]
        presents.append(torch.cat([past[depth], torch.ones(1, 1, 1, 1)], dim=2))
        return (logits, *presents)


with torch.no_grad():
    ids = torch.tensor([[5, 6, 7, 0]])
    mask = torch.ones_like(ids)
    torch.onnx.export(enc, (ids, mask), tmp / "encoder_model.onnx", input_names=["input_ids", "attention_mask"],
                      output_names=["last_hidden_state"], opset_version=17, dynamo=False,
                      dynamic_axes={"input_ids": {1: "src"}, "attention_mask": {1: "src"}, "last_hidden_state": {2: "src"}})
    h = enc(ids, mask)
    past = [torch.zeros(1, 1, 0, dim) for _ in range(depth)] + [torch.zeros(1, 1, 0, 1)]
    names = [f"past_key_values.{layer}.decoder.key" for layer in range(depth + 1)]
    pres = [n.replace("past_key_values", "present") for n in names]
    dyn = {"encoder_attention_mask": {1: "src"}, "encoder_hidden_states": {2: "src"}}
    dyn.update({n: {2: "past"} for n in names})
    dyn.update({pres[-1]: {2: "steps"}})
    torch.onnx.export(Dec(), (torch.tensor([[V]]), mask, h, *past), tmp / "decoder_model_merged.onnx",
                      input_names=["input_ids", "encoder_attention_mask", "encoder_hidden_states", *names],
                      output_names=["logits", *pres], opset_version=17, dynamic_axes=dyn, dynamo=False)



def constants_to_initializers(m):
    """The weights are plain tensors, so the tracer wrote them as Constant nodes; quantize_dynamic
    only quantizes initializers."""
    keep = []
    for n in m.graph.node:
        if n.op_type == "Constant" and n.attribute[0].name == "value" and len(n.attribute[0].t.dims) == 2:
            t = n.attribute[0].t
            t.name = n.output[0]
            m.graph.initializer.append(t)
        else:
            keep.append(n)
    del m.graph.node[:]
    m.graph.node.extend(keep)


for name in ["encoder_model", "decoder_model_merged"]:
    m = onnx.load(tmp / f"{name}.onnx")
    constants_to_initializers(m)
    if name == "decoder_model_merged":
        m.graph.input.append(helper.make_tensor_value_info("use_cache_branch", TensorProto.BOOL, [1]))
    onnx.save(m, tmp / f"{name}.onnx")
for name in ["encoder_model", "decoder_model_merged"]:
    quantize_dynamic(tmp / f"{name}.onnx", out / f"{name}.int8.onnx", weight_type=QuantType.QInt8)
shutil.rmtree(tmp)

def vocab(lang: str, side: str) -> Path:
    """vocab.<lang>.spm (the 2024 CJK runs), else the run's one shared vocab.spm, else srcvocab/trgvocab.spm."""
    for name in (f"vocab.{lang}.spm", "vocab.spm", f"{side}vocab.spm"):
        if (d / name).exists():
            return d / name
    raise SystemExit(f"no vocabulary for {lang} in {d}")


ssp = spm.SentencePieceProcessor(model_file=str(vocab(src, "src")))
tsp = spm.SentencePieceProcessor(model_file=str(vocab(tgt, "trg")))
with open(out / "source.tsv", "w", encoding="utf-8", newline="\n") as f:
    for i in range(ssp.get_piece_size()):
        if ssp.is_control(i) or ssp.is_unknown(i) or ssp.is_unused(i):
            continue
        f.write(f"{ssp.id_to_piece(i)}\t{ssp.get_score(i)}\n")
(out / "vocab.json").write_text(json.dumps({ssp.id_to_piece(i): i for i in range(ssp.get_piece_size())}, ensure_ascii=False), encoding="utf-8")
tv = {tsp.id_to_piece(i): i for i in range(tsp.get_piece_size())}
tv["<pad>"] = V
(out / "target_vocab.json").write_text(json.dumps(tv, ensure_ascii=False), encoding="utf-8")
shutil.copy(vocab(src, "src"), out / "source.spm")
shutil.copy(vocab(tgt, "trg"), out / "target.spm")
(out / "model.yml").write_text("\n".join(f"{k}: {v}" for k, v in W.cfg.items()) + "\n")
print("ok", out, "depth", depth, "dim", dim)
