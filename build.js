import { mkdirSync, copyFileSync } from "node:fs";
mkdirSync("public/vendor", { recursive: true });
for (const file of [
  "pdfjs-dist/build/pdf.min.mjs",
  "pdfjs-dist/build/pdf.worker.min.mjs",
  "tesseract.js/dist/tesseract.esm.min.js",
  "tesseract.js/dist/worker.min.js",
  "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  "@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz",
])
  copyFileSync(
    "node_modules/" + file,
    "public/vendor/" + file.split("/").pop(),
  );
