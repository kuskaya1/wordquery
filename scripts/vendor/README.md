# scripts/vendor —— translate.html 的内嵌回退资源

这四个文件由 `scripts/build-translate.mjs` 读入并内嵌进 `translate.html`（CDN 不可用时的回退副本）。
模型权重**不在**这里：模型首次使用时由浏览器从 `huggingface.co` / `hf-mirror.com` 下载并缓存在 Cache Storage。

| 文件 | 来源 | 原始体积 | 内嵌形式 |
|---|---|---|---|
| `transformers-3.8.1.min.js` | `npm @huggingface/transformers@3.8.1` 的 `dist/transformers.min.js`（jsDelivr 默认入口） | 0.85 MB | base64 |
| `ort-wasm-simd-threaded.jsep.mjs` | 同包 `dist/ort-wasm-simd-threaded.jsep.mjs`（ONNX Runtime Web 胶水模块） | 43.4 KB | base64 |
| `ort-wasm-simd-threaded.jsep.wasm` | 同包 `dist/ort-wasm-simd-threaded.jsep.wasm`（ONNX Runtime Web 运行时） | 20.60 MB | gzip(9) → base64 |
| `ort-web-1.22.0.min.mjs` | `npm onnxruntime-web@1.22.0` 的 `dist/ort.min.mjs`（v3.3.0 轻量模式的 ORT JS API；与上面 wasm 同版本，embed 版本号实测一致） | 0.34 MB | gzip(9) → base64 |

## 刷新方式（升级 transformers.js 版本时）

```bash
V=3.8.1
B=https://cdn.jsdelivr.net/npm/@huggingface/transformers@$V/dist
curl -L -o scripts/vendor/transformers-$V.min.js $B/transformers.min.js
curl -L -o scripts/vendor/ort-wasm-simd-threaded.jsep.mjs $B/ort-wasm-simd-threaded.jsep.mjs
curl -L -o scripts/vendor/ort-wasm-simd-threaded.jsep.wasm $B/ort-wasm-simd-threaded.jsep.wasm
# 然后同步 scripts/translate-template.html 里的 TFJS_VERSION 与 build-translate.mjs 里的文件名，再重新构建
node scripts/build-translate.mjs
```

`cdn.jsdelivr.net` 在部分网络下不可达，可用同内容的镜像 `https://fastly.jsdelivr.net/npm/...` 或 `https://gcore.jsdelivr.net/npm/...` 下载。

## 为什么内嵌的是 ORT 的 wasm

`transformers.js` 在浏览器里通过 `env.backends.onnx.wasm.wasmPaths` 指定 ONNX Runtime 的
`ort-wasm-simd-threaded.jsep.{mjs,wasm}` 位置，默认指向 `cdn.jsdelivr.net`。
CDN 不可达时页面把这两个文件作为 Blob URL 交给 ONNX Runtime（`wasmPaths = { mjs, wasm }`），
从而实现「CDN 全挂也能跑」；wasm 做了 gzip 压缩，运行时用 `DecompressionStream('gzip')` 解压，避免 27 MB 的 base64 直塞。
