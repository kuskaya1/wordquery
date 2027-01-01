---
license: mpl-2.0
language:
- en
- zh
- ja
- ko
- ar
- hi
- ru
- uk
- tr
- nl
- es
- pl
- de
- pt
- fr
- it
- af
- bg
- bs
- ca
- cs
- da
- el
- et
- eu
- fa
- fi
- gl
- hr
- hu
- id
- is
- lt
- lv
- mr
- ms
- nb
- ro
- sk
- sl
- sq
- sr
- sv
- th
- tl
- ur
- vi
pipeline_tag: translation
library_name: onnx
tags:
- translation
- marian
- bergamot
- firefox-translations
- onnx
- int8
---

# Firefox Translations, ONNX int8 (ucast.me)

ONNX Runtime int8 builds of seventy-four translation models made by Mozilla for Firefox Translations, all to or
from English: the twenty-three described first, and fifty-one added on 2026-12-24 (their own section below). The ucast.me desktop app uses them in Local mode, on the CPU: into Arabic, Hindi, Russian,
Ukrainian, Turkish, Dutch, Spanish, Polish, Chinese, Japanese and Korean, and from German, Dutch, Polish,
Russian and Ukrainian; between two other languages it chains two of them (or one with OPUS-MT) through
English. Each is the exact model Firefox ships (version below): the float checkpoint of the run whose
quantized file has the SHA-256 of Firefox's attachment.

| folder | Firefox version | original (bucket path) | FLEURS chrF | COMET |
|---|---|---|---|---|
| `de-en` | 2.0 | `models/de-en/retrain_hr2_WZOW24i4QJmIib61LeHfwg/student-finetuned/final.model.npz.best-chrf.npz` | 67.8 | 0.883 |
| `nl-en` | 2.0 | `models/nl-en/retrain_hr_JbTCb42HREGvK8d6aOCjFQ/student-finetuned/final.model.npz.best-chrf.npz` | 58.8 | 0.862 |
| `pl-en` | 2.0 | `models/pl-en/retrain_hr_HLLa6ZwsSomB0kyBr7Iz6w/student-finetuned/final.model.npz.best-chrf.npz` | 57.1 | 0.853 |
| `ru-en` | 2.1 | `models/ru-en/next26_RSpwfHrcSUC_rKTnhOEXzw/student-finetuned/final.model.npz.best-chrf.npz` | 60.9 | 0.852 |
| `uk-en` | 1.1 | `models/uk-en/spring-2024_Xz5QuLXISN-0zX-SJ56f8g/student-finetuned/final.model.npz.best-chrf.npz` | 60.9 | 0.845 |
| `en-ar` | 2.2 | `models/en-ar/retrain_base-memory_G3CmhwG_TZext3cys-udHg/student-finetuned/final.model.npz.best-chrf.npz` | 61.9 | 0.862 |
| `en-es` | 2.1 | `models/en-es/retrain_hr_fix_names_CUAEXUHoQum_cFqh-ZAryw/student-finetuned/final.model.npz.best-chrf.npz` | 57.6 | 0.853 |
| `en-hi` | 1.0 | `models/en-hi/h1-2025_KoJuCNf_Q42R2Bz6j2jlOQ/student-finetuned/final.model.npz.best-chrf.npz` | 59.3 | 0.786 |
| `en-nl` | 2.1 | `models/en-nl/retrain_hr_fix_names_fR8XhBiBQniIbi4I_ebJ2Q/student-finetuned/final.model.npz.best-chrf.npz` | 58.6 | 0.865 |
| `en-pl` | 2.1 | `models/en-pl/retrain_hr_fix_names_YmTlfuUsSKCbUp75UXaUuw/student-finetuned/final.model.npz.best-chrf.npz` | 52.5 | 0.867 |
| `en-ru` | 2.1 | `models/en-ru/retrain_base-memory_KJ23-iDVTcymG1ZldWY17w/student-finetuned/final.model.npz.best-chrf.npz` | 58.2 | 0.871 |
| `en-tr` | 1.0 | `models/en-tr/spring-2024_LiFGeNrEQpKdNlziG2qP_A/student-finetuned/final.model.npz.best-chrf.npz` | 61.3 | 0.873 |
| `en-uk` | 2.2 | `models/en-uk/docmt-vocab_a2OVwdI-Sg-SBZ_0Joqb0w/student-finetuned/final.model.npz.best-chrf.npz` | 57.7 | 0.879 |
| `en-zh` | 2.2 | `models/en-zh/llmaat_finetune10M_qe8_f2_ByQcSxGXQRqGi-UTxYE43g/student-finetuned/final.model.npz.best-chrf.npz` | 35.6 | 0.858 |
| `en-ja` | 2.3 | `models/en-ja/llmaat_finetune10M_qe8_f2_ApiGGQIwTKuF9i_k3n9Q2Q/student-finetuned/final.model.npz.best-chrf.npz` | 38.6 | 0.901 |
| `en-ko` | 2.1 | `models/en-ko/cjk_retrain_base-memory_GP50C3MpQ9apCWZOW-f3PA/student-finetuned/final.model.npz.best-chrf.npz` | 39.9 | 0.878 |
| `pt-en` | not checked | `models/pt-en/retrain_hr_drxrs5bGSsOWvfK9lyZISw/student-finetuned/final.model.npz.best-chrf.npz` | 72.6 | – |
| `en-fr` | not checked | `models/en-fr/retrain_hr_NLIxDbE1TBGyOTI-zwZagw/student-finetuned/final.model.npz.best-chrf.npz` | 70.9 | – |
| `fr-en` | not checked | `models/fr-en/retrain_hr_YJF8DPvTTn-ESLFnGkZcKA/student-finetuned/final.model.npz.best-chrf.npz` | 67.6 | – |
| `en-pt` | not checked | `models/en-pt/retrain_hr_fix_names_Vnb0RUXTTd67hR-oLHM3eg/student-finetuned/final.model.npz.best-chrf.npz` | 73.0 | – |
| `es-en` | not checked | `models/es-en/retrain_hr_HbNjJ60BTwmVTbhfFxuduA/student-finetuned/final.model.npz.best-chrf.npz` | 60.1 | – |
| `it-en` | not checked | `models/it-en/retrain_hr_d1nPDwVeSD6t-HdtWA4xNg/student-finetuned/final.model.npz.best-chrf.npz` | 60.8 | – |
| `en-it` | not checked | `models/en-it/retrain_hr_fix_names_GPSr_u8PSmC9fOx1ZDCHoA/student-finetuned/final.model.npz.best-chrf.npz` | 58.4 | – |

FLEURS test, 100 sentences, greedy, COMET = Unbabel/wmt22-comet-da. 25–90 ms per sentence on 4 threads of an
Apple M-series CPU; 35–58 MB each.

`pt-en`, `en-fr`, `fr-en`, `en-pt`, `es-en`, `it-en` and `en-it` (added 2026-11-08) are used by the ucast.me browser extension, with `en-es`, for every pair among English, French, Portuguese, Spanish and Italian except Italian → English (directly, or two of them through English). They are the `student-finetuned` checkpoints of the runs above; unlike the other sixteen, they were not checked against the SHA-256 of Firefox's attachment, so the Firefox version is not stated. In the extension's onnxruntime-web on 2 threads (Intel i7-6700HQ): 128 ms per sentence pt → en, 256 ms pt → fr.

## Added on 2026-12-24

Fifty-one more pairs, from the float checkpoints of the runs below. chrF and COMET are the ones Mozilla publishes for
these runs (FLORES), not measured on these files. A sample measured here on FLEURS (chrF): cs-en 64.0, ja-en 56.3,
en-cs 58.4, en-sv 68.3.

| folder | version | original (bucket path) | size class | chrF | COMET |
|---|---|---|---|---|---|
| `ar-en` | 3.0 | `models/ar-en/retrain_base-memory_X9fDxFreTOCslPKzb1CXTg/student-finetuned/` | base-memory | 64.8 | 0.860 |
| `bg-en` | 3.0 | `models/bg-en/retrain_hr_WvwHu4k6TgmJ2YTvL4Mu2g/student-finetuned/` | base-memory | 66.3 | 0.872 |
| `cs-en` | 3.0 | `models/cs-en/retrain_hr_EwWhUov8TP6D_oolATvbUA/student-finetuned/` | base-memory | 64.8 | 0.875 |
| `da-en` | 3.0 | `models/da-en/spring-2024_crE38R0zQO-SppXcyaSLYw/student-finetuned/` | tiny | 70.4 | 0.891 |
| `el-en` | 3.0 | `models/el-en/spring-2024_RJucgx7LRMKB9E4oSSzdtA/student-finetuned/` | tiny | 59.4 | 0.855 |
| `en-af` | 3.0 | `models/en-af/next26_CqoXSiBvSUq9Co3ePAYA1w/student-finetuned/` | base-memory | 69.2 | 0.865 |
| `en-bg` | 3.0 | `models/en-bg/retrain_hr_eAF9fkYRScmBmvvfdT4XWw/student-finetuned/` | base-memory | 68.6 | 0.898 |
| `en-bs` | 3.0 | `models/en-bs/hbs-topk10_HBBkp2ozSYaY9f7WVGRtpA/student-finetuned/` | base-memory | 61.5 | 0.896 |
| `en-ca` | 3.0 | `models/en-ca/short-sentences_dqpjVFEaT2WLVB2nV0_H2g/student-finetuned/` | base-memory | 67.3 | 0.870 |
| `en-cs` | 3.0 | `models/en-cs/retrain_hr_F_JF0vqvSjSwn3caQQcicA/student-finetuned/` | base-memory | 59.8 | 0.891 |
| `en-da` | 3.0 | `models/en-da/spring-2024_XUm0Ij8WSfabkKeKA_Xv_g/student-finetuned/` | tiny | 69.6 | 0.891 |
| `en-el` | 3.0 | `models/en-el/spring-2024_Y3ThG3XkTxG4ROUQK2LpVg/student-finetuned/` | tiny | 53.7 | 0.872 |
| `en-et` | 3.0 | `models/en-et/retrain_hr_GubU3EaMRY2VkR8p1dPUNw/student-finetuned/` | base-memory | 62.1 | 0.904 |
| `en-eu` | 3.0 | `models/en-eu/eneu-baseline_IXuA7hOrQPCVZJOp6LIYVw/student-finetuned/` | base-memory | 59.6 | 0.863 |
| `en-fa` | 3.0 | `models/en-fa/h1-2025_c_TYU1BOTByxOnnkAunO7g/student-finetuned/` | tiny | 53.3 | 0.846 |
| `en-fi` | 3.0 | `models/en-fi/retrain_hr_b45LsGaNQFyDRhHAvBbKrA/student-finetuned/` | base-memory | 60.4 | 0.908 |
| `en-gl` | 3.1 | `models/en-gl/engl-finetranslations_d_vpGU94Qz-VGUAvC-QW1w/student-finetuned/` | base-memory | 62.4 | 0.862 |
| `en-hr` | 3.1 | `models/en-hr/hbs-topk10_PLHJ-5OxSNyWlwZM12Kghw/student-finetuned/` | base-memory | 61.5 | 0.896 |
| `en-hu` | 3.1 | `models/en-hu/next26_Tzv045N-SASkA8X287pEqg/student-finetuned/` | base-memory | 60.4 | 0.886 |
| `en-id` | 3.0 | `models/en-id/spring-2024_bbjDBFoDTNGSUo2if3ET_A/student-finetuned/` | tiny | 71.2 | 0.905 |
| `en-is` | 3.0 | `models/en-is/docmt-vocab_EkZBaZqDS5Cce_lC2BpxlA/student-finetuned/` | base-memory | 55.4 | 0.837 |
| `en-lt` | 3.0 | `models/en-lt/h1-2025_CpawQ31iTrmnax9Xi0DkBw/student-finetuned/` | base-memory | 60.0 | 0.883 |
| `en-lv` | 3.0 | `models/en-lv/h1-2025_L9sajlF2TCKfEzDro4tK3Q/student-finetuned/` | base-memory | 60.6 | 0.869 |
| `en-mr` | 3.0 | `models/en-mr/indictrans2-teacher_YxWwPatgTHy0imIiIafh5A/student-finetuned/` | base-memory | 55.3 | 0.760 |
| `en-ms` | 3.0 | `models/en-ms/h1-2025_Ba76abX1Qtums6Vbv95tzg/student-finetuned/` | tiny | 69.0 | 0.881 |
| `en-nb` | 3.0 | `models/en-no/h1-2025_A0d8NsivR6Szy2dI4Nz6FQ/student-finetuned/` | tiny | 76.7 | 0.901 |
| `en-ro` | 3.0 | `models/en-ro/spring-2024_Ov3G4D_DRJa-4qTlILkPhg/student-finetuned/` | tiny | 65.1 | 0.885 |
| `en-sk` | 3.0 | `models/en-sk/h1-2025_NbGVkenLTPiss8w800509A/student-finetuned/` | base-memory | 62.4 | 0.886 |
| `en-sl` | 3.0 | `models/en-sl/h1-2025_Ph0DK4RhRMe7z4cLk-f7eg/student-finetuned/` | base-memory | 59.0 | 0.879 |
| `en-sq` | 3.0 | `models/en-sq/h1-2025_HIreYm8_RDymI1qFdn0V5Q/student-finetuned/` | tiny | 59.5 | 0.867 |
| `en-sr` | 3.0 | `models/en-sr/hbs-topk10_KZK68xhrQWWeK6xcMRtd9A/student-finetuned/` | base-memory | 63.9 | 0.885 |
| `en-sv` | 3.0 | `models/en-sv/spring-2024_bQQme71PS4eZRDl3NM-kgA/student-finetuned/` | tiny | 69.5 | 0.892 |
| `en-th` | 3.0 | `models/en-th/new-opuscleaner-en-th-onestage-topk10_WIvJuHhrSyiXLtJBJOUrsA/student-finetuned/` | base-memory | 56.0 | 0.859 |
| `en-tl` | 3.0 | `models/en-tl/next26-nllb-bc09_DGa0cH2-QKOhfrPkVbnJFQ/student-finetuned/` | base-memory | 62.4 | 0.834 |
| `en-ur` | 3.0 | `models/en-ur/indictrans2_SUOSu0mESlOMc6IkS5_3sQ/student-finetuned/` | base-memory | 52.7 | 0.832 |
| `en-vi` | 3.0 | `models/en-vi/test_prompsit_Ep8JhBQ3QRizDT91JVy8KQ/student-finetuned/` | base-memory | 60.5 | 0.871 |
| `et-en` | 3.0 | `models/et-en/retrain_hr_RNXxp-Q9Q4GRExCoMAT77Q/student-finetuned/` | base-memory | 63.0 | 0.881 |
| `fi-en` | 3.0 | `models/fi-en/retrain_hr_C7-zSzS7Tm6zkOfVP7k0Gw/student-finetuned/` | base-memory | 60.6 | 0.886 |
| `hr-en` | 3.1 | `models/hbs-en/hbs_d85wHYN_SUmGIqekvLSNjA/student-finetuned/` | base-memory | – | – |
| `hu-en` | 3.1 | `models/hu-en/next26_ehk9UNnTTNCsQ0eZhWcNXg/student-finetuned/` | base-memory | 62.3 | 0.874 |
| `ja-en` | 3.1 | `models/ja-en/cjk_retrain_base-memory_NLRJLD_pQFyrvgKtbie2nA/student-finetuned/` | base-memory | 56.3 | 0.862 |
| `ko-en` | 3.1 | `models/ko-en/cjk_retrain_base-memory_QgYNtG3BTzKBFSV1wl06Pg/student-finetuned/` | base-memory | 56.8 | 0.864 |
| `lt-en` | 3.0 | `models/lt-en/spring-2024_P-di8ZhOT0WZwTuBnXYxaA/student-finetuned/` | tiny | 58.0 | 0.837 |
| `lv-en` | 3.0 | `models/lv-en/spring-2024_VadxViXgQxiIEQ_crRpF5g/student-finetuned/` | tiny | 60.4 | 0.850 |
| `ro-en` | 3.0 | `models/ro-en/spring-2024_RwH0W_MDRK2BmZA6VzAmBg/student-finetuned/` | tiny | 66.6 | 0.877 |
| `sk-en` | 3.0 | `models/sk-en/spring-2024_TD01UwWXRKacv3wnYeVKbg/student-finetuned/` | tiny | 62.9 | 0.856 |
| `sl-en` | 3.0 | `models/sl-en/h1-2025_TCeLyjkQRL2YbTXrUhTlAg/student-finetuned/` | base-memory | 60.4 | 0.860 |
| `sv-en` | 3.0 | `models/sv-en/spring-2024_ObaRXwXeSW6HA_-J5_dE-g/student-finetuned/` | tiny | 69.2 | 0.885 |
| `th-en` | 3.0 | `models/th-en/new-opuscleaner-en-th_aIiNAAZbRny4ODcYGOMlEA/student-finetuned/` | base-memory | 57.6 | 0.865 |
| `vi-en` | 3.0 | `models/vi-en/spring-2024_Nc0SHbrgQaiFt4_FmKBXOA/student-finetuned/` | tiny | 59.1 | 0.849 |
| `zh-en` | 3.1 | `models/zh-en/cjk_retrain_base-memory_cNY_yaJCStGwnTeXgW8A5w/student-finetuned/` | base-memory | 57.4 | 0.860 |

These folders hold only the five files the engine reads (no `.spm`, no `model.yml`; `conversion/build_translators.py` with
`conversion/translators.json` names the originals, with their SHA-256, and builds the files again). Their encoder gives, in
`last_hidden_state`, the keys and values of the decoder's cross attention instead of the hidden state: hand it to the
decoder's `encoder_hidden_states` as it is. An encoder and a decoder of different exports do not work together.

## Weights in a second file (`split/`)

Each folder also has a `split/`: the same `.onnx` with its weights in a `.onnx.data` beside it; the other files (vocabulary, styles) stay where they are. The networks and the weights are the same; only their place changes. ONNX Runtime maps the second file into memory
instead of copying it, so a program needs less private memory: `pt-en` 91 → 53 MB after translating (Linux, 2 threads, ONNX Runtime 1.22; not measured on
Windows, macOS or phones). Keep `<name>.onnx` and `<name>.onnx.data` in one folder: the first names the second. Made by
`scripts/split-weights.py` of https://github.com/marcosremar/ucast-engine; authors, licences and changes in `split-NOTICE.md`.

## Files in each folder

- `encoder_model.int8.onnx`: `input_ids`, `attention_mask` → `last_hidden_state`.
- `decoder_model_merged.int8.onnx`: one decoding step. Inputs `input_ids` (1×1), `encoder_attention_mask`,
  `encoder_hidden_states`, `use_cache_branch` (unused), `past_key_values.{0..L-1}.decoder.key` (1×1×T×dim:
  the SSRU cell of each of the L decoder layers, T = 0 on the first step) and `past_key_values.L.decoder.key`
  (1×1×P×1, one 1 per step already taken: their sum is the position). Outputs `logits` (1×1×V+1) and the
  matching `present.*`. Token V is `<pad>`, an all-zero embedding: Marian's first decoder input. (L = 4,
  dim = 384 for most; `uk-en`, `en-tr`, `en-hi` are the older tiny models: L = 2, dim = 256.)
- `vocab.json` (source pieces → ids), `target_vocab.json` (target pieces → ids, plus `<pad>`),
  `source.tsv` (source pieces and scores), `source.spm`, `target.spm` (Mozilla's SentencePiece models),
  `model.yml` (the Marian configuration).

## Conversion (source form)

`conversion/` holds the code: `bergamot_model.py` re-implements the Marian v1.12 student (transformer
encoder, SSRU decoder, "dan" post-processing, tied target embeddings) in PyTorch, `bergamot_parity.py`
checks it against Marian's own greedy output stored in the bucket (`evaluation/student-finetuned/devtest.*`:
identical on all the sentences checked), and `export_bergamot.py` exports and quantizes
(`onnxruntime.quantization.quantize_dynamic`, QInt8, ONNX Runtime 1.22.0). The weights are only converted
and quantized; nothing was retrained.

## Licence and attribution

Mozilla Public License 2.0 (see `LICENSE`), the licence of the original models. These files are a
modified form of Mozilla's Firefox Translations models: <https://github.com/mozilla/firefox-translations-models>,
<https://github.com/mozilla/translations>.
