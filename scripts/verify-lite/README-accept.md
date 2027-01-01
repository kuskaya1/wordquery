# verify-lite —— v3.3.0 轻量引擎选型验证与验收记录

## 验收结论（2026-12，headless Edge + CDP，产物 translate.html v3.3.0）

- **加载**：本地 mirror 源首次加载 9~17s（含内嵌 ORT API 回退 + 内嵌 wasm Blob 解压 + 55.7MB 模型下载 + 双会话创建）；缓存命中重载 1s。
- **对拍**：worker 原始输出（liteTranslateSentence）16 句金标准 **15/16 逐字一致**。
  - 唯一分歧 #10：int8 量化模型跨运行时的浮点核差异在近平并列 token 上翻转——
    Python(CPU) 侧 step7 gap 仅 **0.0686**（《 vs ,），worker(wasm) 侧 ehs mean 差 6.5e-5 量级，
    翻转后两条贪心路径各自合理延续（"三篇论文《自然与科学》…50多篇" vs "三篇论文,发表于《自然与科学》…50+"），
    语义等价。证据：diag-5.mjs 逐步对比（前 7 步两平台 argmax 完全一致）、diag-10-py.py、diag-steps.mjs（#0 逐步 7/7 一致）。
- **UI 通路**：setText+translate → 译文产出、lite 标注（modelId=Bergamot en→zh（ucast int8 轻量）、subtitle 标注）正常。
- **释放/缓存**：release 后 status=idle；重载走 Cache Storage 命中（cached=true）。
- **CDN 回退**：验收用 --host-resolver-rules 把 4 个 ORT CDN 域名指向空地址，强制走「内嵌 ort-api（ort.min.mjs gzip base64）+ 内嵌 wasm Blob」离线链路，全链路可用。
- **构建校验**：三产物（translate.html 7.92MB / index.html 3.89MB / wordquery-full.html 34.59MB）重建通过；es5-check 无 FAIL（主脚本 ES5 违禁扫描干净、Worker 块 ES2020 PASS、ort-api-gz-inline 已入跳过列表）。

## 对拍口径（重要）

UI 最终译文 = `ensureZhEnd(normalizeZh(workerRaw))`：主线程 normalizeZh 把 CJK 上下文的半角
`, ! ? : ;` 转全角、压缩重复标点，ensureZhEnd 补句末句号——**页面既有排版行为，常规 opus-mt
路径同样经过**。引擎对拍必须用 worker 原始输出（verify-lite-accept.mjs 的 Worker hook probe 口径），
不能拿 UI 译文与 Python 金标准逐字比。

## 踩坑记录（症状 → 病根 → 处方）

1. **词表角色**：`vocab.json`（32000 条）与 `target_vocab.json`（32001 条，含 `<pad>`=32000）有 **3045 条 piece→id 不一致**（源/目标词表本就不同）。
   症状：用 target 词表反查源句 ids 得到乱码；编码必须用 vocab.json（缺 piece → `<unk>`=1），解码必须用 target_vocab.json 的 id→piece。
2. **int8 模型跨平台数值**：ORT wasm（浏览器）与 ORT CPU（Python）对同一 int8 ONNX 的输出有 1e-5~1e-2 级差异（ehs mean 差 6.5e-5，长句更大）。
   贪心解码在 gap<0.1 的步上会翻转并级联。**逐字对拍金标准时，logit 接近的 token 分歧属平台差异而非实现错误**；判定实现正确性的证据是多数句逐字一致 + 分歧步的 gap 量级。
3. **module Worker 顶层不可被 CDP 全局求值**：`Runtime.evaluate` 在 module worker 里看不到顶层 function/变量（模块词法作用域 ≠ globalThis）。
   处方：hook `window.Worker`（addScriptToEvaluateOnNewDocument），从 DOM `#neural-worker-src` 取 worker 源码、尾部追加 probe 监听器后重建 Blob URL 再 `new Worker`，probe 在 module 作用域内可直接访问 liteEng/liteTranslateSentence。
4. **Worker 内相对 URL fetch 报错**：blob worker 无 base URL，`fetch('/path')` 抛 "Failed to parse URL"。处方：一律绝对 URL。
5. **v3.2.5 既有 bug（本次修复）**：Worker onmessage 构造 CFG 时漏掉 `noStream` 字段，`NO_STREAM` 恒为 false——无流式下载环境的 30s 停顿误判防护从未生效。已在 'load'/'load-lite' 合并分支中补上。

## 文件清单

- 选型验证：fetch-model.mjs（模型下载/SHA）、verify-ort-browser.mjs（ORT int8 可运行性 VERIFY_OK）、ref-pipeline.py + gold-enzh.json（Python 金标准）、inspect-spm.py / spm-js-impl.py / norm-delta.py（SentencePiece 归一化+Viterbi 对拍 30/30）、inspect-onnx.py、README-model.md
- 实现：insert-lite-worker.mjs（lite 引擎块插入脚本，可重放）、lite-norm-table.js（归一化差集表：delta 45 条 + suppress 122 字符）
- 验收：verify-lite-accept.mjs（端到端验收主脚本）、check-tokenizer.mjs（node 分词对拍 8/8）、diag-steps.py/.mjs、diag-2/3/4/5.mjs、diag-10-py.py（分歧根因诊断链）
- ort.min.mjs（onnxruntime-web@1.22.0 API 壳，已 vendored 至 scripts/vendor/ort-web-1.22.0.min.mjs）
