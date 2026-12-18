export function today(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Fortaleza",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return p.year + "-" + p.month + "-" + p.day;
}
export function scheduled(m, day) {
  const [y, n] = m.split("-").map(Number);
  return (
    m +
    "-" +
    String(Math.min(day, new Date(Date.UTC(y, n, 0)).getUTCDate())).padStart(
      2,
      "0",
    )
  );
}
export const shared = (r) =>
  r.Tipo === "Despesa" && r.Ambito === "Casa" && r.Rateio === "50/50";
export function portion(r, who) {
  if (!shared(r)) return r.Responsavel === who ? Number(r.Valor) : 0;
  const cents = Math.round(Number(r.Valor) * 100);
  return (who === "Denis" ? Math.ceil(cents / 2) : Math.floor(cents / 2)) / 100;
}
export function effective(r, date) {
  return r.Desconto && r.Tipo === "Despesa" && r.Forma !== "Crédito"
    ? r.Desconto <= date
      ? "Realizado"
      : "Pendente"
    : r.Status;
}
export function parseBill(text) {
  const s = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
  const category = /cagece|agua|esgoto/.test(s)
    ? "Água"
    : /energia|enel|kwh/.test(s)
      ? "Energia"
      : /internet|banda larga|fibra|mbps/.test(s)
        ? "Internet"
        : "Outras despesas";
  const prices = [
    ...s.matchAll(/(?:r\$\s*)?\b(?:\d{1,3}(?:\.\d{3})+|\d+),\s*\d{2}\b/g),
  ]
    .map((x) => {
      const before = s.slice(Math.max(0, x.index - 95), x.index);
      const score =
        /total a pagar|valor (?:total|a pagar|da fatura|do documento|cobrado)|total da (?:fatura|conta)/.test(
          before,
        )
          ? 10
          : /total/.test(before)
            ? 5
            : 0;
      return {
        amount: Number(x[0].replace(/r\$|\s|\./g, "").replace(",", ".")),
        score: score + (x[0].includes("r$") ? 3 : 0),
      };
    })
    .filter((x) => x.score && x.amount > 0)
    .sort((a, b) => b.score - a.score);
  const dates = [...s.matchAll(/\b(\d{2})[\/.-](\d{2})[\/.-](\d{4}|\d{2})\b/g)];
  const match = dates.find((x) =>
    /vencimento|vence em|venc\./.test(
      s.slice(Math.max(0, x.index - 65), x.index),
    ),
  );
  const date = match
    ? [match[3].padStart(4, "20"), match[2], match[1]].join("-")
    : "";
  return {
    date:
      date &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().startsWith(date)
        ? date
        : "",
    category,
    amount: prices[0]?.amount || "",
  };
}
export async function readBill(file, notify) {
  if (file.size > 20 * 1024 * 1024)
    throw Error("Escolha um arquivo de até 20 MB.");
  let worker, doc, bitmap;
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d");
  async function ocr() {
    notify("Lendo a imagem neste dispositivo…");
    if (!worker) {
      const { default: T } = await import("/vendor/tesseract.esm.min.js");
      const root = location.origin + "/vendor";
      worker = await T.createWorker("por", 1, {
        workerPath: root + "/worker.min.js",
        corePath: root,
        langPath: root,
        workerBlobURL: false,
      });
    }
    return (await worker.recognize(canvas)).data.text;
  }
  try {
    let text = "";
    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      const pdf = await import("/vendor/pdf.min.mjs");
      pdf.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
      doc = await pdf.getDocument({
        data: await file.arrayBuffer(),
        isEvalSupported: false,
        useSystemFonts: true,
      }).promise;
      for (let i = 1; i <= Math.min(3, doc.numPages); i++) {
        const page = await doc.getPage(i);
        let pageText = (await page.getTextContent()).items
          .map((x) => x.str)
          .join(" ");
        if (!parseBill(pageText).amount) {
          const v = page.getViewport({ scale: 1 }),
            viewport = page.getViewport({
              scale: 2200 / Math.max(v.width, v.height),
            });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: ctx, viewport }).promise;
          pageText += " " + (await ocr());
        }
        text += " " + pageText;
        const info = parseBill(text);
        if (info.amount && info.date) break;
      }
    } else {
      bitmap = await createImageBitmap(file);
      const ratio = Math.min(2, 2200 / Math.max(bitmap.width, bitmap.height));
      canvas.width = bitmap.width * ratio;
      canvas.height = bitmap.height * ratio;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      text = await ocr();
    }
    return parseBill(text);
  } finally {
    bitmap?.close();
    await worker?.terminate();
    await doc?.destroy();
  }
}
