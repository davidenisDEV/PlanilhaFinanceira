"use strict";
const $ = (id) => document.getElementById(id),
  q = (s) => [...document.querySelectorAll(s)],
  brl = (n) =>
    Number(n || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    }),
  sum = (a) =>
    a.reduce((s, r) => s + Math.round((Number(r.Valor) || 0) * 100), 0) / 100,
  esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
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
let entries = [],
  goals = { Denis: 0, Hillary: 100 },
  mode = "offline",
  editing = null,
  pendingID,
  busy = false,
  seq = 0;
const defaults = {
    scope: "mine",
    theme: "light",
    accent: "#b4ee7d",
    income: "#65a950",
    expense: "#c97b6d",
  },
  palette = ["#b4ee7d", "#82a8f8", "#b79af3", "#f6b879", "#f0a5c4", "#57d5c5"];
const profile = () => $("profile").value,
  month = () => $("month").value,
  scope = () => $("scope").value;
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get("chave")) {
  localStorage.setItem("casa.access", fragment.get("chave"));
  history.replaceState(null, "", location.pathname + location.search);
}
let access = localStorage.getItem("casa.access") || "";
function prefs() {
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem("casa.prefs." + profile()) || "{}"),
    };
  } catch {
    return defaults;
  }
}
function apply() {
  const p = prefs();
  $("scope").value = p.scope || "mine";
  document.documentElement.dataset.theme = p.theme;
  for (const k of ["accent", "income", "expense"]) {
    document.documentElement.style.setProperty("--" + k, p[k]);
    $(k + "-color").value = p[k];
  }
  $("theme-select").value = p.theme;
  $("theme").textContent = p.theme === "dark" ? "☀" : "☾";
}
const prefKey = (p) => "casa.prefs." + p;
let saving = false,
  timer,
  prefRevision = 0;
function save(p) {
  prefRevision++;
  const who = profile(),
    value = JSON.stringify({ ...prefs(), ...p });
  localStorage.setItem(prefKey(who), value);
  if (mode !== "demo") localStorage.setItem(prefKey(who) + ".dirty", "1");
  apply();
  render();
  $("sync-pref").textContent =
    mode === "live" ? "Salvando…" : "Salvo neste navegador.";
  clearTimeout(timer);
  timer = setTimeout(flush, 350);
}
async function flush() {
  if (saving || mode !== "live") return;
  saving = true;
  try {
    for (const who of ["Denis", "Hillary"]) {
      const k = prefKey(who);
      while (localStorage.getItem(k + ".dirty")) {
        const value = localStorage.getItem(k);
        await api("PATCH", { profile: who, prefs: JSON.parse(value) });
        if (value === localStorage.getItem(k)) {
          localStorage.removeItem(k + ".dirty");
          prefRevision++;
        }
      }
    }
    $("sync-pref").textContent = "Preferências sincronizadas.";
  } catch (e) {
    $("sync-pref").textContent = "Salvo localmente. Sincronização pendente.";
    status("Preferências aguardando sincronização.", true);
  } finally {
    saving = false;
  }
}
function restore(remote) {
  for (const who of ["Denis", "Hillary"]) {
    const k = prefKey(who);
    if (localStorage.getItem(k + ".dirty") || saving) continue;
    if (remote?.[who]) localStorage.setItem(k, JSON.stringify(remote[who]));
    else if (localStorage.getItem(k)) localStorage.setItem(k + ".dirty", "1");
  }
  apply();
  flush();
}
function visible(r) {
  return (
    scope() === "all" ||
    (scope() === "house" ? r.Ambito === "Casa" : r.Responsavel === profile())
  );
}
function scoped(m) {
  return entries.filter((r) => r.Mes === m && visible(r));
}
function credit(r) {
  return r.Tipo === "Despesa" && r.Forma === "Crédito";
}
function due(r) {
  return String(r.Vencimento || r.Mes).slice(0, 7);
}
function cash(m) {
  const regular = type(scoped(m), "Despesa").filter((r) => !credit(r));
  const cards = entries.filter((r) => visible(r) && credit(r));
  const paid =
    sum(regular.filter((r) => r.Status === "Realizado")) +
    sum(cards.filter((r) => r.PagamentoFatura === m));
  const pending =
    sum(regular.filter((r) => r.Status === "Pendente")) +
    sum(cards.filter((r) => !r.PagamentoFatura && due(r) === m));
  return { paid, pending };
}
const type = (a, t, done = false) =>
    a.filter((r) => r.Tipo === t && (!done || r.Status === "Realizado")),
  group = (a, k) =>
    Object.entries(
      a.reduce(
        (o, r) => (
          (o[r[k] || "Outros"] =
            (o[r[k] || "Outros"] || 0) + Number(r.Valor || 0)),
          o
        ),
        Object.create(null),
      ),
    ).sort((a, b) => b[1] - a[1]);
const empty = () => '<p class="empty">Nenhum lançamento neste período.</p>';
function render() {
  if (!month())
    $("month").value =
      now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  const a = scoped(month()),
    inc = sum(type(a, "Receita", true)),
    { paid: exp, pending } = cash(month()),
    inv = sum(type(a, "Investimento", true)),
    all = sum(type(a, "Despesa")),
    forecast =
      sum(type(a, "Receita")) - exp - pending - sum(type(a, "Investimento"));
  $("greeting").textContent = "Olá, " + profile() + ".";
  for (const [k, v] of Object.entries({
    balance: inc - exp - inv,
    income: inc,
    expenses: exp,
    forecast,
    pending,
    invested: inv,
    "expense-total": all,
    "income-big": inc,
    fixed: sum(type(a, "Despesa").filter((r) => r.Natureza === "Fixa")),
    variable: sum(type(a, "Despesa").filter((r) => r.Natureza === "Variável")),
  }))
    $(k).textContent = mode === "offline" ? "—" : brl(v);
  const g = group(type(a, "Despesa"), "Categoria"),
    colors = [
      prefs().accent,
      "#82a8f8",
      "#b79af3",
      "#f6b879",
      "#57d5c5",
      "#a9b4ad",
    ];
  let start = 0;
  const stops = g.map(([k, v], i) => {
    let end = start + (v / (all || 1)) * 100;
    let s = colors[i % colors.length] + " " + start + "% " + end + "%";
    start = end;
    return s;
  });
  $("donut").style.background = stops.length
    ? "conic-gradient(" + stops.join(",") + ")"
    : "var(--line)";
  $("legend").innerHTML =
    g
      .map(
        ([k, v], i) =>
          '<div class="line"><span><i class="dot-color" style="background:' +
          colors[i % colors.length] +
          '"></i>' +
          esc(k) +
          "</span><strong>" +
          brl(v) +
          "</strong></div>",
      )
      .join("") || empty();
  $("income-bars").innerHTML =
    group(type(a, "Receita", true), "Categoria")
      .map(
        ([k, v]) =>
          '<div class="line"><span>' +
          esc(k) +
          "</span><strong>" +
          brl(v) +
          '</strong></div><div class="track"><i style="width:' +
          Math.min(100, (v / (inc || 1)) * 100) +
          '%"></i></div>',
      )
      .join("") || empty();
  if ($("income-sources")) {
    const sources = Object.create(null);
    for (const r of type(a, "Receita", true)) {
      const source =
          String(r.Descricao || "Não informado").trim() || "Não informado",
        k = JSON.stringify([r.Categoria, source]);
      sources[k] = (sources[k] || 0) + Number(r.Valor || 0);
    }
    $("income-sources").innerHTML =
      Object.entries(sources)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => {
          const [cat, source] = JSON.parse(k);
          return (
            '<div class="line"><div>' +
            esc(source) +
            "<small>" +
            esc(cat) +
            "</small></div><strong>" +
            brl(v) +
            '</strong></div><div class="track"><i style="width:' +
            Math.min(100, (v / (inc || 1)) * 100) +
            '%"></i></div>'
          );
        })
        .join("") || empty();
  }
  $("recent").innerHTML =
    a
      .slice()
      .reverse()
      .slice(0, 5)
      .map(
        (r) =>
          '<div class="line"><div>' +
          esc(r.Descricao) +
          "<small>" +
          esc(r.Responsavel) +
          " · " +
          esc(
            credit(r)
              ? r.PagamentoFatura
                ? "Fatura paga · " + r.PagamentoFatura
                : "Fatura em aberto"
              : r.Status,
          ) +
          '</small></div><strong class="' +
          (r.Tipo === "Receita" ? "positive" : "negative") +
          '">' +
          (credit(r) ? "" : r.Tipo === "Receita" ? "+" : "−") +
          brl(r.Valor) +
          "</strong></div>",
      )
      .join("") || empty();
  const people =
    scope() === "all"
      ? ["Denis", "Hillary"]
      : scope() === "house"
        ? []
        : [profile()];
  const gh =
    people
      .map((p) => {
        let target = Number(goals[p] || 0),
          v = sum(
            type(
              entries.filter((r) => r.Mes === month() && r.Responsavel === p),
              "Investimento",
              true,
            ),
          );
        return (
          '<div class="goal"><small>' +
          p +
          "</small><strong>" +
          brl(v) +
          " / " +
          brl(target) +
          '</strong><div class="track"><i style="width:' +
          (target ? Math.min(100, (v / target) * 100) : 0) +
          '%"></i></div><small>' +
          (target
            ? "Falta " + brl(Math.max(0, target - v))
            : "Meta a definir") +
          "</small></div>"
        );
      })
      .join("") ||
    '<p class="empty">Selecione Minha visão ou Casal para ver as metas.</p>';
  $("mini-goals").innerHTML = $("goal-list").innerHTML = gh;
  renderExtras(a);
  const base = new Date(month() + "-01T12:00:00");
  const hist = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(base.getFullYear(), base.getMonth() - 5 + i, 1),
      m = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"),
      r = scoped(m);
    return [
      m.slice(5),
      sum(type(r, "Receita", true)),
      cash(m).paid + sum(type(r, "Investimento", true)),
    ];
  });
  const max = Math.max(1, ...hist.flatMap((r) => r.slice(1)));
  $("history").innerHTML = hist
    .map(
      ([m, i, e]) =>
        '<div class="hist"><div class="bars"><i title="' +
        brl(i) +
        '" style="height:' +
        (i / max) * 100 +
        '%"></i><i title="' +
        brl(e) +
        '" style="height:' +
        (e / max) * 100 +
        '%"></i></div><small>' +
        m +
        "</small></div>",
    )
    .join("");
  renderTable();
  $("add").disabled = busy || mode === "offline";
  if ($("add-income")) $("add-income").disabled = $("add").disabled;
}
function renderTable() {
  const s = $("search").value.toLowerCase(),
    t = $("type-filter").value;
  $("rows").innerHTML =
    scoped(month())
      .filter(
        (r) =>
          (!t || r.Tipo === t) &&
          [r.Descricao, r.Categoria, r.Responsavel].some((v) =>
            String(v).toLowerCase().includes(s),
          ),
      )
      .slice()
      .reverse()
      .map(
        (r) =>
          '<div class="record"><div><b>' +
          esc(r.Descricao) +
          "</b><small>" +
          esc(r.Responsavel) +
          " · " +
          esc(r.Categoria) +
          "</small></div><div><small>" +
          esc(r.Vencimento || r.Mes) +
          " · " +
          esc(
            credit(r)
              ? r.PagamentoFatura
                ? "Fatura paga · " + r.PagamentoFatura
                : "Fatura em aberto"
              : r.Status,
          ) +
          "</small>" +
          esc(credit(r) ? "Crédito · " + r.Cartao : r.Tipo) +
          " · " +
          esc(r.Ambito) +
          '</div><strong class="' +
          (r.Tipo === "Receita" ? "positive" : "negative") +
          '">' +
          brl(r.Valor) +
          '</strong><div class="record-actions"><button data-edit="' +
          entries.indexOf(r) +
          '">Editar</button><button data-delete="' +
          entries.indexOf(r) +
          '">Excluir</button></div></div>',
      )
      .join("") || empty();
}
function status(msg, error = false) {
  $("connection").textContent = msg;
  $("connection").classList.toggle("error", error);
}
async function api(method = "GET", d) {
  const r = await fetch("/api/data", {
    method,
    keepalive: !!d?.prefs,
    cache: "no-store",
    headers: {
      Authorization: "Bearer " + access,
      "Content-Type": "application/json",
    },
    body: d ? JSON.stringify(d) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw Error(j.error || "Falha de conexão.");
  return j;
}
async function load() {
  const n = ++seq,
    revision = prefRevision;
  if (mode === "demo") {
    entries = JSON.parse(localStorage.getItem("casa.demo.entries") || "[]").map(
      (r, i) => ({ ...r, row: i + 2 }),
    );
    status("DEMONSTRAÇÃO · somente neste navegador");
    render();
    return;
  }
  try {
    const j = await api();
    if (n !== seq) return;
    entries = j.entries;
    goals = j.goals;
    mode = "live";
    if (revision === prefRevision) restore(j.preferences);
    else flush();
    $("demo").hidden = true;
    status("Google Sheets · conectado");
    $("last-sync").textContent =
      "Atualizado " + new Date().toLocaleTimeString("pt-BR");
  } catch (e) {
    if (n !== seq) return;
    mode = "offline";
    entries = [];
    status(e.message, true);
    $("demo").hidden = false;
  }
  render();
}
function sourceLabel() {
  const t = $("entry-type").value,
    c = $("category").value,
    work =
      t === "Receita" &&
      ["Salário CLT", "Recebimento PJ", "Salário"].includes(c);
  if ($("description-label"))
    $("description-label").textContent = work
      ? "Empresa / cliente (fonte pagadora)"
      : "Descrição";
  if ($("description"))
    $("description").placeholder = work
      ? c === "Recebimento PJ"
        ? "Ex.: cliente ou contratante"
        : "Ex.: nome da empresa"
      : "Ex.: Mercantil da semana";
}
function categories(t, c) {
  $("category").replaceChildren(...cats[t].map((x) => new Option(x, x)));
  if (cats[t].includes(c)) $("category").value = c;
  $("nature").disabled = t !== "Despesa";
  if (t !== "Despesa") $("nature").value = "Não se aplica";
  else if ($("nature").value === "Não se aplica")
    $("nature").value = "Variável";
  sourceLabel();
}
function payment() {
  const f = $("entry-form").elements,
    b = f.Forma.value === "Crédito",
    is = b && f.Tipo.value === "Despesa";
  f.Vencimento.required = is;
  $("due-label").textContent = is ? "Vencimento da fatura" : "Vencimento";
  $("status-label").hidden = is;
  $("paid-label").hidden = !is;
  f.PagamentoFatura.disabled = !is;
  $("card-name").disabled = !b;
  $("card-name").required = b;
  if (!b) $("card-name").value = "";
}
function form(r, preset) {
  editing = r || null;
  pendingID = r?.ID || crypto.randomUUID();
  const f = $("entry-form");
  f.reset();
  $("entry-title").textContent = r ? "Editar lançamento" : "Novo lançamento";
  $("entry-owner").textContent =
    "Responsável: " + (r?.Responsavel || profile());
  f.elements.Mes.value = r?.Mes || month();
  f.elements.Tipo.value = r?.Tipo || preset || "Despesa";
  categories(f.elements.Tipo.value, r?.Categoria);
  if (!r && preset === "Receita") {
    f.elements.Forma.value = "Transferência";
    f.elements.Ambito.value = "Pessoal";
  }
  if (r)
    for (const k of [
      "Vencimento",
      "Ambito",
      "Descricao",
      "Natureza",
      "Status",
      "Forma",
      "Cartao",
      "Valor",
      "Observacoes",
      "PagamentoFatura",
    ])
      f.elements[k].value = r[k] ?? "";
  payment();
  $("save-error").textContent = "";
  $("entry").showModal();
}
async function write(method, d) {
  if (mode === "demo") {
    if (method === "PATCH") {
      for (const x of d.invoice) entries[x.row - 2].PagamentoFatura = d.paid;
      localStorage.setItem("casa.demo.entries", JSON.stringify(entries));
      return;
    }
    const i = entries.findIndex((r) => r.ID === d.ID);
    if (method === "POST") entries.push(d);
    else if (i < 0) throw Error("Registro não encontrado.");
    else if (method === "DELETE") entries.splice(i, 1);
    else entries[i] = d;
    localStorage.setItem("casa.demo.entries", JSON.stringify(entries));
    return;
  }
  if (mode !== "live") throw Error("Sem conexão.");
  await api(method, d);
}
$("entry-form").onsubmit = async (e) => {
  e.preventDefault();
  if (busy) return;
  const d = Object.fromEntries(new FormData(e.target));
  Object.assign(d, {
    Responsavel: editing?.Responsavel || profile(),
    Natureza: d.Natureza || "Não se aplica",
    Cartao: d.Cartao || "",
    Valor: Number(d.Valor),
    ID: editing ? editing.ID : pendingID,
    row: editing?.row,
    version: editing?.version,
  });
  if (credit(d)) d.Status = "Realizado";
  else d.PagamentoFatura = "";
  busy = true;
  $("save").disabled = true;
  try {
    await write(editing ? "PUT" : "POST", d);
    $("entry").close();
    await load();
  } catch (e) {
    $("save-error").textContent = e.message;
  } finally {
    busy = false;
    $("save").disabled = false;
    render();
  }
};
$("rows").onclick = async (e) => {
  const b = e.target.closest("button");
  if (!b || busy || mode === "offline") return;
  if (b.dataset.edit !== undefined) form(entries[Number(b.dataset.edit)]);
  if (b.dataset.delete !== undefined) {
    const r = entries[Number(b.dataset.delete)];
    if (!confirm("Excluir " + r.Descricao + "?")) return;
    busy = true;
    try {
      await write("DELETE", r);
      await load();
    } catch (e) {
      alert(e.message);
    } finally {
      busy = false;
      render();
    }
  }
};
const now = new Date();
$("month").value =
  now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
$("profile").value =
  localStorage.getItem("casa.profile") === "Hillary" ? "Hillary" : "Denis";
$("profile").onchange = () => {
  localStorage.setItem("casa.profile", profile());
  $("breakdown").value = "";
  apply();
  render();
};
$("month").onchange = render;
$("scope").onchange = () => save({ scope: scope() });
$("search").oninput = renderTable;
$("type-filter").onchange = renderTable;
$("refresh").onclick = () => {
  if (!busy) {
    if (mode === "demo") mode = "offline";
    load();
  }
};
$("demo").onclick = () => {
  mode = "demo";
  goals = { Denis: 0, Hillary: 100 };
  $("demo").hidden = true;
  load();
};
$("add").onclick = () => form();
if ($("add-income")) $("add-income").onclick = () => form(null, "Receita");
$("category").onchange = sourceLabel;
$("entry-type").onchange = (e) => {
  categories(e.target.value);
  payment();
};
$("payment").onchange = payment;
q("[data-close]").forEach(
  (b) =>
    (b.onclick = () => {
      if (!busy) $(b.dataset.close).close();
    }),
);
q("[data-tab]").forEach(
  (b) =>
    (b.onclick = () => {
      q(".view").forEach((v) => (v.hidden = v.id !== b.dataset.tab));
      q("nav button").forEach((v) =>
        v.classList.toggle("active", v.dataset.tab === b.dataset.tab),
      );
    }),
);
$("settings").onclick = () => $("prefs").showModal();
$("theme").onclick = () =>
  save({ theme: prefs().theme === "dark" ? "light" : "dark" });
$("theme-select").onchange = (e) => save({ theme: e.target.value });
for (const k of ["accent", "income", "expense"])
  $(k + "-color").oninput = (e) => save({ [k]: e.target.value });
$("swatches").innerHTML = palette
  .map(
    (c) =>
      '<button style="background:' +
      c +
      '" data-color="' +
      c +
      '" aria-label="Cor ' +
      c +
      '"></button>',
  )
  .join("");
$("swatches").onclick = (e) => {
  if (e.target.dataset.color) save({ accent: e.target.dataset.color });
};
$("reset-theme").onclick = () => save({ ...defaults, scope: scope() });
$("breakdown").onchange = render;
$("prefs").addEventListener("close", flush);
window.addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flush();
});
window.addEventListener("online", () => {
  if (!busy && mode !== "demo") load();
});
apply();
render();
load();
window.addEventListener("focus", () => {
  if (
    !busy &&
    mode === "live" &&
    !$("entry").open &&
    !$("prefs").open &&
    $("bills").hidden &&
    $("cards").hidden
  )
    load();
});

function renderExtras(a) {
  $("breakdown").disabled = scope() === "mine";
  if (scope() === "mine") $("breakdown").value = "";
  const blocked = busy || mode === "offline";
  const key = profile() + "|" + month() + "|" + mode;
  const drafts = new Map(
    q(".utility").map((f) => [
      f.dataset.index,
      [...f.elements].map((el) => el.value),
    ]),
  );
  const same = $("utilities").dataset.context === key;
  $("utilities").dataset.context = key;
  const bills = ["Energia", "Água", "Internet"];
  const existing = entries.filter(
    (r) =>
      r.Mes === month() &&
      r.Tipo === "Despesa" &&
      r.Ambito === "Casa" &&
      r.Responsavel === profile(),
  );
  $("utilities").innerHTML =
    bills
      .map((c, i) => {
        const matches = existing.filter((r) => r.Categoria === c);
        const name = c === "Energia" ? "Luz" : c;
        return matches.length
          ? matches
              .map(
                (r) =>
                  `<div class="line"><span>${name}<small>${esc(r.Responsavel)} · ${credit(r) ? "Crédito" : esc(r.Status)}</small></span><strong>${brl(r.Valor)}</strong><button data-bill="${entries.indexOf(r)}">Editar</button></div>`,
              )
              .join("")
          : `<form class="utility line" data-index="${i}"><label for="cost${i}">${name}</label><input id="cost${i}" aria-label="${name}" type="number" placeholder="R$ 0,00" min="0.01" step="0.01" inputmode="decimal" required><select aria-label="Pagamento de ${name}"><option value="Realizado">Paga</option><option value="Pendente">Pendente</option></select><select aria-label="Forma de pagamento de ${name}"><option>Pix</option><option>Boleto</option><option>Débito</option><option>Dinheiro</option><option>Transferência</option><option>Outro</option></select><button class="primary">Salvar</button></form>`;
      })
      .join("") +
    "<p>Registro rápido para " +
    profile() +
    ". Para pagar no crédito, use Novo lançamento e informe o vencimento.</p>";
  q("#utilities button,#house-buy").forEach((b) => (b.disabled = blocked));
  if (same)
    q(".utility").forEach((f) => {
      const draft = drafts.get(f.dataset.index);
      if (draft) draft.forEach((v, i) => (f.elements[i].value = v));
    });
  q(".utility").forEach(
    (f) =>
      (f.onsubmit = async (e) => {
        e.preventDefault();
        if (busy || mode === "offline") return;
        const c = bills[f.dataset.index];
        const d = {
          ID: (f.dataset.uuid ||= crypto.randomUUID()),
          Mes: month(),
          Responsavel: profile(),
          Tipo: "Despesa",
          Ambito: "Casa",
          Natureza: "Fixa",
          Categoria: c,
          Descricao: c,
          Forma: f.querySelectorAll("select")[1].value,
          Status: f.querySelector("select").value,
          Valor: Number(f.querySelector("input").value),
        };
        await change("POST", d);
      }),
  );
  $("utilities").onclick = (e) => {
    if (!busy && e.target.dataset.bill) form(entries[+e.target.dataset.bill]);
  };
  $("house-buy").onclick = () => {
    form();
    const f = $("entry-form").elements;
    f.Ambito.value = "Casa";
    f.Categoria.value = "Casa - produtos e utensílios";
  };
  const report = type(a, "Despesa").filter(
    (r) =>
      (credit(r) || r.Status === "Realizado") &&
      (!$("breakdown").value || r.Responsavel === $("breakdown").value),
  );
  const total = sum(report);
  function bars(key) {
    return group(report, key)
      .map(
        ([k, v]) =>
          `<div class="line"><span>${esc(k)} · ${((100 * v) / total).toFixed(1)}%</span><strong>${brl(v)}</strong></div><div class="track"><i style="width:${(100 * v) / total}%"></i></div>`,
      )
      .join("");
  }
  $("report-data").innerHTML =
    `<h2 class="big">${brl(total)}</h2><div class="hero-grid"><div><h2>Por categoria</h2>${bars("Categoria")}</div><div><h2>Por pessoa</h2>${bars("Responsavel")}</div></div><h2>Do maior para o menor</h2>` +
    (report
      .sort((a, b) => b.Valor - a.Valor)
      .map(
        (r) =>
          `<div class="line"><div>${esc(r.Descricao)}<small>${esc(r.Categoria)} · ${esc(r.Responsavel)} · ${esc(r.Forma)}</small></div><strong>${brl(r.Valor)}</strong></div>`,
      )
      .join("") || empty());
  const cards = entries
    .filter(
      (r) =>
        visible(r) &&
        credit(r) &&
        (due(r) === month() ||
          r.Mes === month() ||
          r.PagamentoFatura === month()),
    )
    .sort((a, b) => String(a.Vencimento).localeCompare(String(b.Vencimento)));
  const byCard = new Map();
  for (const r of cards) {
    const k = JSON.stringify([
      String(r.Cartao).trim().toLowerCase(),
      r.Vencimento || r.Mes,
      r.Responsavel,
    ]);
    if (!byCard.has(k)) byCard.set(k, []);
    byCard.get(k).push(r);
  }
  const invoices = [...byCard.values()];
  const open = cards.filter((r) => due(r) === month() && !r.PagamentoFatura);
  $("card-list").innerHTML =
    `<div class="split"><div><small>Em aberto com vencimento no mês</small><strong>${brl(sum(open))}</strong></div><div><small>Pago no mês</small><strong>${brl(sum(cards.filter((r) => r.PagamentoFatura === month())))}</strong></div></div><p>Compras, vencimentos e pagamentos ligados ao mês selecionado. Os valores seguem o filtro de visualização.</p>` +
    (invoices
      .map((rows, i) => {
        const r = rows[0],
          unpaid = rows.filter((x) => !x.PagamentoFatura);
        return `<div class="goal"><div class="top"><h2>${esc(r.Cartao)} · ${esc(r.Responsavel)}</h2><strong>${brl(sum(rows))}</strong></div><p>Vencimento · ${r.Vencimento ? esc(String(r.Vencimento).split("-").reverse().join("/")) : "Sem data · " + esc(r.Mes)}</p>${rows.map((x) => `<div class="line"><div>${esc(x.Descricao)}<small>Compra ${esc(x.Mes)} · ${x.PagamentoFatura ? "Paga em " + esc(x.PagamentoFatura) : "Em aberto"}</small></div><strong>${brl(x.Valor)}</strong><button data-item="${entries.indexOf(x)}">Editar</button></div>`).join("")}
 <div class="actions">${unpaid.length ? `<input type="month" aria-label="Mês do pagamento" value="${esc(due(r))}"><button class="primary" data-pay="${i}">Pagar ${brl(sum(unpaid))}</button>` : ""}${unpaid.length < rows.length ? `<button data-undo="${i}">Desfazer pagamento</button>` : ""}</div></div>`;
      })
      .join("") || empty());
  $("card-list").onclick = async (e) => {
    const b = e.target;
    if (b.tagName !== "BUTTON" || busy || blocked) return;
    if (b.dataset.item !== undefined) return form(entries[+b.dataset.item]);
    const undo = b.dataset.undo !== undefined,
      rows = invoices[+(b.dataset.undo ?? b.dataset.pay)].filter(
        (x) => Boolean(x.PagamentoFatura) === undo,
      );
    const paid = undo ? "" : b.parentElement.querySelector("input").value;
    if (!undo && !paid) return alert("Informe o mês de pagamento.");
    if (
      confirm(
        (undo
          ? "Desfazer o pagamento de "
          : "Registrar pagamento em " + paid + " de ") +
          brl(sum(rows)) +
          " para os itens exibidos?",
      )
    )
      await change("PATCH", {
        invoice: rows.map(({ row, version }) => ({ row, version })),
        paid,
      });
  };
}
async function change(method, data) {
  busy = true;
  try {
    await write(method, data);
    await load();
  } catch (e) {
    alert(e.message);
  } finally {
    busy = false;
    render();
  }
}
