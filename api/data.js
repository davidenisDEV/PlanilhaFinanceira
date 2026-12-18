import { parts } from "../public/logic.js";
import {
  createSign,
  createHash,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
const cols = [
  "Mes",
  "Vencimento",
  "Responsavel",
  "Ambito",
  "Tipo",
  "Categoria",
  "Descricao",
  "Natureza",
  "Forma",
  "Cartao",
  "Valor",
  "Status",
  "Observacoes",
  "ID",
  "PagamentoFatura",
  "Pet",
  "Cofrinho",
  "Rateio",
  "Desconto",
];
const cats = {
  Despesa: [
    "Moradia",
    "Casa - produtos e utensílios",
    "Casa - móveis e decoração",
    "Casa - manutenção",
    "Beleza - skincare",
    "Beleza - cabelos",
    "Beleza - maquiagem",
    "Beleza - perfumaria",
    "Beleza - unhas e cutículas",
    "Beleza - higiene pessoal",
    "Água",
    "Energia",
    "Internet",
    "Mercantil",
    "Pets - ração",
    "Pets - areia",
    "Pets - sachês",
    "Pets - outros",
    "Academia",
    "Higiene e limpeza",
    "Saúde",
    "Transporte",
    "Lazer",
    "Compras pessoais",
    "Cartão - juros e tarifas",
    "Outras despesas",
  ],
  Receita: [
    "Salário CLT",
    "Recebimento PJ",
    "Salário",
    "Renda extra",
    "Outras receitas",
  ],
  Investimento: ["Investimento"],
};
const err = (m, status = 400) => Object.assign(new Error(m), { status });
const hash = (s) => createHash("sha256").update(s).digest();
const auth = (req) => {
  const secret = process.env.ACCESS_TOKEN;
  if (!secret || secret.length < 32)
    throw err("Acesso ainda não configurado.", 503);
  const got = String(req.headers.authorization || "");
  if (!timingSafeEqual(hash(got), hash("Bearer " + secret)))
    throw err("Abra o link privado compartilhado pelo Denis.", 401);
};
let token,
  expiry = 0;
async function access() {
  if (token && Date.now() < expiry - 60000) return token;
  const k = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000),
    enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  let b =
    enc({ alg: "RS256", typ: "JWT" }) +
    "." +
    enc({
      iss: k.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    });
  b +=
    "." +
    createSign("RSA-SHA256")
      .update(b)
      .sign(k.private_key)
      .toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: b,
    }),
  });
  if (!r.ok) throw err("Falha na conta de serviço Google.", 502);
  const j = await r.json();
  token = j.access_token;
  expiry = Date.now() + j.expires_in * 1000;
  return token;
}
async function google(endpoint, method = "GET", data) {
  const r = await fetch(
    "https://sheets.googleapis.com/v4/spreadsheets/" +
      encodeURIComponent(process.env.SHEET_ID) +
      endpoint,
    {
      method,
      headers: {
        Authorization: "Bearer " + (await access()),
        "Content-Type": "application/json",
      },
      body: data ? JSON.stringify(data) : undefined,
    },
  );
  if (!r.ok)
    throw err("Google Sheets: " + r.status + ". Confira as permissões.", 502);
  return r.json();
}
const range = (s) => "/values/" + encodeURIComponent(s);
const pad = (r) => cols.map((_, i) => r[i] ?? "");
const version = (r) => hash(JSON.stringify(pad(r))).toString("hex");
function serial(s) {
  if (!s) return "";
  const ms = Date.parse(s + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== s
  )
    throw err("Data inválida.");
  return (ms - Date.UTC(1899, 11, 30)) / 86400000;
}
function entry(r, i) {
  const o = Object.fromEntries(cols.map((c, j) => [c, pad(r)[j]]));
  if (typeof o.Vencimento === "number")
    o.Vencimento = new Date(Date.UTC(1899, 11, 30) + o.Vencimento * 86400000)
      .toISOString()
      .slice(0, 10);
  if (typeof o.Desconto === "number")
    o.Desconto = new Date(Date.UTC(1899, 11, 30) + o.Desconto * 86400000)
      .toISOString()
      .slice(0, 10);
  return { ...o, row: i + 2, version: version(r) };
}
async function rows() {
  const v =
    (
      await google(
        range("Lancamentos!A1:S5001") + "?valueRenderOption=UNFORMATTED_VALUE",
      )
    ).values || [];
  if (cols.some((c, i) => v[0]?.[i] !== c))
    throw err("Cabeçalhos da planilha incompatíveis.", 409);
  return v.slice(1);
}
function validate(d) {
  const x = Object.fromEntries(
    cols.slice(0, 13).map((k) => [k, String(d[k] ?? "").trim()]),
  );
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(x.Mes)) throw err("Mês inválido.");
  for (const [k, opts] of Object.entries({
    Responsavel: ["Denis", "Hillary"],
    Ambito: ["Casa", "Pessoal"],
    Tipo: Object.keys(cats),
    Natureza: ["Fixa", "Variável", "Não se aplica"],
    Forma: [
      "Pix",
      "Débito",
      "Crédito",
      "Dinheiro",
      "Boleto",
      "Transferência",
      "Outro",
    ],
    Status: ["Realizado", "Pendente"],
  }))
    if (!opts.includes(x[k])) throw err(k + " inválido.");
  if (
    !cats[x.Tipo].includes(x.Categoria) ||
    !x.Descricao ||
    x.Descricao.length > 160 ||
    x.Observacoes.length > 300 ||
    x.Cartao.length > 60
  )
    throw err("Revise categoria e descrição.");
  x.Valor = Number(x.Valor);
  if (
    !Number.isFinite(x.Valor) ||
    x.Valor <= 0 ||
    x.Valor > 1e9 ||
    Math.abs(x.Valor * 100 - Math.round(x.Valor * 100)) > 0.00001
  )
    throw err("Valor inválido.");
  x.Vencimento = serial(x.Vencimento);
  if (x.Forma === "Crédito" && !x.Cartao) throw err("Informe o cartão.");
  if (x.Forma !== "Crédito") x.Cartao = "";
  if (x.Tipo !== "Despesa") x.Natureza = "Não se aplica";
  if (x.Forma === "Crédito" && x.Tipo === "Despesa" && !x.Vencimento)
    throw err("Informe o vencimento da fatura.");
  x.PagamentoFatura =
    x.Forma === "Crédito" && x.Tipo === "Despesa"
      ? String(d.PagamentoFatura || "")
      : "";
  if (x.PagamentoFatura && !/^\d{4}-(0[1-9]|1[0-2])$/.test(x.PagamentoFatura))
    throw err("Mês de pagamento inválido.");
  x.Pet =
    x.Tipo === "Despesa" && x.Categoria.startsWith("Pets -")
      ? String(d.Pet || "")
      : "";
  x.Cofrinho = x.Tipo === "Investimento" ? String(d.Cofrinho || "").trim() : "";
  if (!["", "Ice", "Marley", "Ambos"].includes(x.Pet) || x.Cofrinho.length > 60)
    throw err("Revise pet e cofrinho.");
  const house = x.Tipo === "Despesa" && x.Ambito === "Casa";
  x.Rateio =
    house && d.Rateio === "50/50" ? "50/50" : house ? "Individual" : "";
  x.Desconto = "";
  if (d.Desconto) {
    if (
      !house ||
      x.Forma === "Crédito" ||
      String(d.Desconto).slice(0, 7) !== x.Mes
    )
      throw err("Confira a data de desconto e o mês.");
    x.Desconto = serial(d.Desconto);
    x.Status = "Pendente";
  }
  return x;
}
async function mutate(method, d) {
  const rr = await rows();
  if (method === "POST") {
    const x = validate(d),
      id = String(d.ID || "");
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id,
      )
    )
      throw err("ID inválido.");
    let batch;
    try {
      batch = parts({ ...d, ID: id, Valor: x.Valor });
    } catch (e) {
      throw err(e.message);
    }
    const pending = [];
    for (const item of batch) {
      const validated = validate(item);
      const row = cols.map((k) => (k === "ID" ? item.ID : validated[k]));
      const existing = rr.filter((r) => r[13] === item.ID);
      if (existing.length) {
        if (existing.length === 1 && version(existing[0]) === version(row))
          continue;
        throw err("Lançamento já alterado. Atualize a página.", 409);
      }
      pending.push({
        values: row.map((v) => ({
          userEnteredValue:
            typeof v === "number" ? { numberValue: v } : { stringValue: v },
        })),
      });
    }
    if (!pending.length) return;
    if (rr.length + pending.length > 5000)
      throw err("Capacidade de 5.000 linhas atingida.", 409);
    await google(":batchUpdate", "POST", {
      requests: [
        {
          appendCells: {
            sheetId: 0,
            rows: pending,
            fields: "userEnteredValue",
          },
        },
      ],
    });
    return;
  }
  const matches = rr
    .map((r, i) => ({ r, i }))
    .filter(({ r, i }) => (d.ID ? r[13] === d.ID : i + 2 === Number(d.row)));
  if (matches.length !== 1 || version(matches[0].r) !== d.version)
    throw err("O lançamento mudou. Atualize antes de tentar novamente.", 409);
  const { r, i } = matches[0],
    target = range("Lancamentos!A" + (i + 2) + ":S" + (i + 2));
  if (method === "DELETE") {
    await google(target + ":clear", "POST", {});
    return;
  }
  const x = validate(d);
  await google(target + "?valueInputOption=RAW", "PUT", {
    values: [cols.map((k) => (k === "ID" ? r[13] || randomUUID() : x[k]))],
  });
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    auth(req);
    if (!process.env.SHEET_ID || !process.env.GOOGLE_SERVICE_ACCOUNT_JSON)
      throw err("Configure a planilha no ambiente da Vercel.", 503);
    if (req.method === "GET") {
      const rr = await rows(),
        g =
          (
            await google(
              range("Metas!A2:B100") + "?valueRenderOption=UNFORMATTED_VALUE",
            )
          ).values || [];
      return res.status(200).json({
        mode: "live",
        preferences: await readPrefs(),
        plans:
          (
            await google(
              range("Planejamento!A2:E") +
                "?valueRenderOption=UNFORMATTED_VALUE",
            )
          ).values || [],
        entries: rr.flatMap((r, i) =>
          r.some((v) => v !== "" && v !== null) ? [entry(r, i)] : [],
        ),
        goals: Object.fromEntries(
          g
            .filter((r) => ["Denis", "Hillary"].includes(r[0]))
            .map((r) => [r[0], Number(r[1]) || 0]),
        ),
      });
    }
    if (!["POST", "PUT", "DELETE", "PATCH"].includes(req.method))
      throw err("Método inválido.", 405);
    if (
      !String(req.headers["content-type"] || "").startsWith("application/json")
    )
      throw err("Formato inválido.", 415);
    const d = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    if (!d || JSON.stringify(d).length > 20000) throw err("Dados inválidos.");
    if (req.method === "PATCH") await configure(d);
    else await mutate(req.method, d);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(e.status || 500).json({
      error: e.status ? e.message : "Erro de configuração ou conexão.",
    });
  }
}

const keys = ["theme", "accent", "income", "expense", "scope"];
async function readPrefs() {
  const rows = (await google(range("Preferencias!A2:F3"))).values || [];
  return Object.fromEntries(
    rows
      .filter((r) => r[1])
      .map((r) => [
        r[0].slice(5),
        Object.fromEntries(keys.map((k, i) => [k, r[i + 1]])),
      ]),
  );
}
async function configure(d) {
  if (d.plan) {
    const [kind, owner, period, name, value] = d.plan;
    const valid =
      kind === "Dia"
        ? owner === "Casal" &&
          period === "" &&
          name === "Desconto" &&
          Number.isInteger(value) &&
          value >= 1 &&
          value <= 31
        : kind === "Orçamento"
          ? ["Casa", "Casal", "Denis", "Hillary"].includes(owner) &&
            /^\d{4}-(0[1-9]|1[0-2])$/.test(period) &&
            cats.Despesa.includes(name)
          : period === "" &&
            (kind === "Limite"
              ? ["Denis", "Hillary"].includes(owner)
              : kind === "Cofrinho" && owner === "Casal");
    if (
      !valid ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 60 ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1e9 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.00001
    )
      throw err("Planejamento inválido.");
    return google(
      range("Planejamento!A:E") +
        ":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS",
      "POST",
      { values: [[kind, owner, period, name.trim(), value]] },
    );
  }

  if (d.invoice) {
    const m = d.paid || "";
    if (m && !/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw err("Mês inválido.");
    if (!Array.isArray(d.invoice) || !d.invoice.length)
      throw err("Seleção vazia.");
    const rr = await rows();
    const data = d.invoice.map(({ row, version: v }) => {
      const r = rr[row - 2];
      if (
        !Number.isInteger(row) ||
        !r ||
        r[4] !== "Despesa" ||
        r[8] !== "Crédito" ||
        version(r) !== v
      )
        throw err("Fatura alterada. Atualize a página.", 409);
      return { range: "Lancamentos!O" + row, values: [[m]] };
    });
    return google("/values:batchUpdate", "POST", {
      valueInputOption: "RAW",
      data,
    });
  }
  const p = d.prefs;
  if (
    !["Denis", "Hillary"].includes(d.profile) ||
    !p ||
    !["light", "dark"].includes(p.theme) ||
    !["mine", "all", "house"].includes(p.scope) ||
    !keys.slice(1, 4).every((k) => /^#[0-9a-f]{6}$/i.test(p[k]))
  )
    throw err("Preferências inválidas.");
  const n = d.profile === "Denis" ? 2 : 3;
  return google(
    range("Preferencias!A" + n + ":F" + n) + "?valueInputOption=RAW",
    "PUT",
    { values: [["casa." + d.profile, ...keys.map((k) => p[k])]] },
  );
}
