import {
  today,
  shared,
  scheduled,
  portion,
  effective,
  readBill,
} from "./bill.js";
import { parts, shift, shares, planList, norm } from "./logic.js";
let plans = [];
("use strict");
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
    (scope() === "house"
      ? r.Ambito === "Casa"
      : r.Responsavel === profile() || shared(r))
  );
}
function view(r) {
  const obj = { ...r, original: r, Status: effective(r, currentDay) };
  if (scope() === "mine" && shared(r)) {
    obj.Valor = portion(r, profile());
    obj.Responsavel = profile();
  }
  return obj;
}
function scoped(m) {
  return entries.filter((r) => r.Mes === m && visible(r)).map(view);
}
function byPerson(rows) {
  return rows.flatMap((r) =>
    shared(r) && scope() !== "mine"
      ? ["Denis", "Hillary"].map((w) => ({
          ...r,
          Responsavel: w,
          Valor: portion(r, w),
        }))
      : r,
  );
}
function displayStatus(r) {
  return r.Desconto
    ? (r.Desconto <= currentDay ? "Descontado em " : "Agendado para ") +
        localDate(r.Desconto)
    : r.Status;
}
function localDate(d) {
  return String(d).split("-").reverse().join("/");
}
function billDay() {
  return planList(plans).find((x) => x.kind === "Dia")?.value || 10;
}
function credit(r) {
  return r.Tipo === "Despesa" && r.Forma === "Crédito";
}
function due(r) {
  return String(r.Vencimento || r.Mes).slice(0, 7);
}
function cash(m) {
  const regular = type(scoped(m), "Despesa").filter((r) => !credit(r));
  const cards = entries.filter((r) => visible(r) && credit(r)).map(view);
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
  currentDay = today();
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
  renderCosts();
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
          esc(
            shared(r) && scope() !== "mine" ? "Denis e Hillary" : r.Responsavel,
          ) +
          " · " +
          esc(
            credit(r)
              ? r.PagamentoFatura
                ? "Fatura paga · " + r.PagamentoFatura
                : "Fatura em aberto"
              : displayStatus(r),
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
  renderPlanning(a);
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
          esc(
            shared(r) && scope() !== "mine" ? "Denis e Hillary" : r.Responsavel,
          ) +
          " · " +
          esc(r.Categoria) +
          "</small></div><div><small>" +
          esc(r.Vencimento ? localDate(r.Vencimento) : r.Mes) +
          " · " +
          esc(
            credit(r)
              ? r.PagamentoFatura
                ? "Fatura paga · " + r.PagamentoFatura
                : "Fatura em aberto"
              : displayStatus(r),
          ) +
          "</small>" +
          esc(credit(r) ? "Crédito · " + r.Cartao : r.Tipo) +
          " · " +
          esc(r.Ambito) +
          (shared(r) ? " · 50/50" : "") +
          '</div><strong class="' +
          (r.Tipo === "Receita" ? "positive" : "negative") +
          '">' +
          brl(r.Valor) +
          '</strong><div class="record-actions"><button data-edit="' +
          entries.indexOf(r.original || r) +
          '">Editar</button><button data-delete="' +
          entries.indexOf(r.original || r) +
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
    plans = JSON.parse(localStorage.getItem("casa.demo.plans") || "[]");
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
    plans = j.plans || [];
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
    plans = [];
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
  $("install-label").hidden = f.Parcelas.disabled = !is || !!editing;
  extraFields();
  preview();
  updateSplit();
}
function form(r, preset) {
  editing = r || null;
  pendingID = r?.ID || crypto.randomUUID();
  const f = $("entry-form");
  f.reset();
  const names = new Set(
    planList(plans)
      .filter((x) => x.kind === "Cofrinho")
      .map((x) => x.name),
  );
  if (r?.Cofrinho) names.add(r.Cofrinho);
  f.elements.Cofrinho.replaceChildren(
    new Option("Sem cofrinho", ""),
    ...[...names].map((n) => new Option(n, n)),
  );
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
      "Pet",
      "Cofrinho",
    ])
      f.elements[k].value = r[k] ?? "";
  f.elements.Pessoa.value = r?.Responsavel || profile();
  f.elements.Rateio.value = r ? r.Rateio || "Individual" : "50/50";
  f.elements.Desconto.value = r?.Desconto || "";
  if (r?.Desconto) f.elements.Status.value = "Agendar";
  if (!r && scope() === "house" && f.elements.Tipo.value === "Despesa")
    f.elements.Ambito.value = "Casa";
  payment();
  $("save-error").textContent = "";
  $("entry").showModal();
}
async function write(method, d) {
  if (mode === "demo") {
    if (d.plan) {
      plans.push(d.plan);
      localStorage.setItem("casa.demo.plans", JSON.stringify(plans));
      return;
    }
    if (method === "PATCH") {
      for (const x of d.invoice) entries[x.row - 2].PagamentoFatura = d.paid;
      localStorage.setItem("casa.demo.entries", JSON.stringify(entries));
      return;
    }
    const i = entries.findIndex((r) => r.ID === d.ID);
    if (method === "POST") entries.push(...parts(d));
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
  if (
    credit(d) &&
    Number(d.Parcelas) > 1 &&
    !confirm($("preview").textContent + " Confirmar compra?")
  )
    return;
  if (d.Pessoa) d.Responsavel = d.Pessoa;
  if (d.Ambito !== "Casa" || d.Tipo !== "Despesa") d.Rateio = "";
  if (d.Status === "Agendar") d.Status = "Pendente";
  if (credit(d) || !d.Desconto) d.Desconto = "";
  if (
    !editing &&
    d.Ambito === "Casa" &&
    d.Tipo === "Despesa" &&
    entries.some(
      (r) =>
        r.Tipo === "Despesa" &&
        r.Ambito === "Casa" &&
        r.Categoria === d.Categoria &&
        r.Mes === d.Mes &&
        (Number(r.Valor) === d.Valor ||
          ["Energia", "Água", "Internet"].includes(d.Categoria)),
    ) &&
    !confirm("Já há uma conta semelhante neste mês. Deseja adicionar outra?")
  )
    return;
  if (credit(d)) d.Status = "Realizado";
  else d.PagamentoFatura = "";
  busy = true;
  $("save").disabled = true;
  try {
    await write(editing ? "PUT" : "POST", d);
    $("month").value = d.Mes;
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
    if (
      !confirm(
        "Excluir " + r.Descricao + (shared(r) ? " dos dois perfis" : "") + "?",
      )
    )
      return;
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
let currentDay = today();
const now = new Date(currentDay + "T12:00:00");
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
$("category").onchange = () => {
  sourceLabel();
  extraFields();
};
$("entry-form").addEventListener("input", preview);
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
    $("planning").hidden &&
    $("goals").hidden &&
    $("cards").hidden
  )
    load();
});

function renderExtras(a) {
  $("breakdown").disabled = scope() === "mine";
  if (scope() === "mine") $("breakdown").value = "";
  const blocked = busy || mode === "offline";
  renderBills(blocked);
  const report = type(byPerson(a), "Despesa").filter(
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
        (scope() === "mine" ? r.Responsavel === profile() : visible(r)) &&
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
    `<div class="split"><div><small>Em aberto com vencimento no mês</small><strong>${brl(sum(open))}</strong></div><div><small>Pago no mês</small><strong>${brl(sum(cards.filter((r) => r.PagamentoFatura === month())))}</strong></div></div><p>Compras, vencimentos e pagamentos ligados ao mês selecionado. Faturas pelo valor integral no perfil do titular. O saldo considera a parte de cada um.</p>` +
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

function extraFields() {
  const f = $("entry-form").elements;
  $("pet-label").hidden = f.Pet.disabled = !(
    f.Tipo.value === "Despesa" && f.Categoria.value.startsWith("Pets -")
  );
  $("jar-label").hidden = f.Cofrinho.disabled = f.Tipo.value !== "Investimento";
}
function preview() {
  const f = $("entry-form").elements;
  const card = f.Forma.value === "Crédito" && f.Tipo.value === "Despesa";
  const split = card && !editing && Number(f.Parcelas.value) > 1;
  $("preview").hidden = !card;
  $("paid-label").hidden = f.PagamentoFatura.disabled = !card || split;
  $("value-label").textContent = split
    ? "Valor total da compra (R$)"
    : "Valor (R$)";
  $("due-label").textContent = split
    ? "Primeiro vencimento"
    : card
      ? "Vencimento da fatura"
      : f.Tipo.value === "Receita"
        ? "Data de recebimento"
        : "Vencimento";
  f.Descricao.maxLength = split ? 152 : 160;
  $("preview").textContent = editing
    ? "Alterações valem apenas para este lançamento."
    : split
      ? "Informe o valor total e a data da primeira parcela."
      : "Deixe o mês de pagamento vazio até quitar a fatura.";
  if (split && f.Valor.value && f.Vencimento.value) {
    try {
      const rows = parts({
        ...Object.fromEntries(new FormData($("entry-form"))),
        ID: pendingID,
      });
      $("preview").textContent =
        rows.length +
        " parcelas de " +
        brl(rows[0].Valor) +
        (rows[0].Valor !== rows.at(-1).Valor
          ? " a " + brl(rows.at(-1).Valor)
          : "") +
        " • " +
        [rows[0], rows.at(-1)]
          .map((r) => r.Vencimento.split("-").reverse().join("/"))
          .join(" até ") +
        ". Total de " +
        brl(f.Valor.value) +
        " no mês da compra.";
    } catch (e) {
      $("preview").textContent = e.message;
    }
  }
}
function spent(a) {
  return a.filter(
    (r) => credit(r) || (r.Tipo === "Despesa" && r.Status === "Realizado"),
  );
}
function line(name, value, detail = "") {
  return `<div class="line"><div>${esc(name)}<small>${esc(detail)}</small></div><strong>${esc(value)}</strong></div>`;
}
function movements(rows) {
  return (
    rows
      .map((r) =>
        line(
          r.Descricao,
          brl(r.Valor),
          [
            r.Responsavel,
            r.Tipo,
            r.Categoria,
            credit(r)
              ? r.PagamentoFatura
                ? "Fatura paga"
                : "Crédito em aberto"
              : displayStatus(r),
          ].join(" · "),
        ),
      )
      .join("") || empty()
  );
}
function renderPlanning(a) {
  const current = spent(byPerson(a)),
    prior = spent(byPerson(scoped(shift(month(), -1))));
  const compareRows = $("breakdown").value
    ? (rows) => rows.filter((r) => r.Responsavel === $("breakdown").value)
    : (rows) => rows;
  const nowSpent = compareRows(current),
    previous = compareRows(prior);
  const diff = Math.round((sum(nowSpent) - sum(previous)) * 100) / 100;
  const pct = sum(previous)
    ? " (" + ((diff / sum(previous)) * 100).toFixed(1).replace(".", ",") + "%)"
    : "";
  const left = new Map(group(previous, "Categoria")),
    right = new Map(group(nowSpent, "Categoria"));
  const names = [...new Set([...left.keys(), ...right.keys()])];
  $("compare").innerHTML =
    `<details open><summary>Comparativo com o mês anterior</summary>${line("Mês anterior", brl(sum(previous)), shift(month(), -1))}${line("Variação", (diff > 0 ? "+" : "") + brl(diff) + pct)}${names.length ? "<details><summary>Comparar categorias</summary>" + names.map((k) => line(k, brl(right.get(k)), "Antes " + brl(left.get(k)) + " · Diferença " + brl((right.get(k) || 0) - (left.get(k) || 0)))).join("") + "</details>" : ""}</details>`;
  const pets = current.filter((r) => r.Categoria.startsWith("Pets -"));
  $("pet-data").innerHTML =
    line("Total do mês", brl(sum(pets))) +
    ["Ice", "Marley", "Ambos", ""]
      .map((name) => {
        const rows = pets.filter((r) => (r.Pet || "") === name);
        return `<details><summary>${name || "Não identificado"} · ${brl(sum(rows))}</summary>${movements(rows)}</details>`;
      })
      .join("");
  $("new-pet").disabled = busy || mode === "offline";
  $("new-pet").onclick = () => {
    form();
    const f = $("entry-form").elements;
    f.Ambito.value = "Casa";
    updateSplit();
    f.Categoria.value = "Pets - ração";
    extraFields();
  };
  const limits = entries.filter(
    (r) => credit(r) && r.Responsavel === profile(),
  );
  $("known-cards").replaceChildren(
    ...[
      ...new Set([
        ...limits.map((r) => r.Cartao),
        ...planList(plans)
          .filter((x) => x.kind === "Limite" && x.owner === profile())
          .map((x) => x.name),
      ]),
    ]
      .filter(Boolean)
      .map((n) => new Option(n, n)),
  );
  $("limit-note").textContent =
    "Cartões de " +
    profile() +
    " · Todas as parcelas em aberto, inclusive futuras, comprometem o limite. Use o mesmo nome da compra.";
  const owner =
    scope() === "mine" ? profile() : scope() === "house" ? "Casa" : "Casal";
  $("budget-note").textContent =
    owner +
    " · " +
    month() +
    " · Compras no crédito contam pelo valor total no mês da compra.";
  planningBox("limits", "Limite", profile(), "", (n) =>
    sum(limits.filter((r) => norm(r.Cartao) === norm(n) && !r.PagamentoFatura)),
  );
  planningBox("budgets", "Orçamento", owner, month(), (n) =>
    sum(current.filter((r) => r.Categoria === n)),
  );
  planningBox("jars", "Cofrinho", "Casal", "", (n) =>
    sum(
      type(
        entries.filter((r) => r.Mes <= month() && norm(r.Cofrinho) === norm(n)),
        "Investimento",
        true,
      ),
    ),
  );
  calendar(a);
}
function planningBox(id, kind, owner, period, usage) {
  const box = $(id),
    items = planList(plans).filter(
      (x) => x.kind === kind && x.owner === owner && x.period === period,
    );
  const jar = id === "jars",
    card = id === "limits";
  const disabled = busy || mode === "offline";
  const input =
    id === "budgets"
      ? '<select aria-label="Categoria" name="item">' +
        cats.Despesa.map((x) => "<option>" + esc(x) + "</option>").join("") +
        "</select>"
      : '<input name="item" ' +
        (card ? 'list="known-cards"' : "") +
        ' required maxlength="60" placeholder="' +
        (card ? "Nome do cartão" : "Ex.: Viagem") +
        '" aria-label="Nome">';
  const hint = jar ? "Meta" : card ? "Limite" : "Orçamento";
  box.innerHTML =
    `<form class="plan-form">${input}<input name="amount" aria-label="${hint} em reais" type="number" step="0.01" min="0.01" max="1000000000" inputmode="decimal" placeholder="${hint} (R$)" required><button class="primary">Salvar</button></form>` +
    items
      .map(({ name, value }, i) => {
        const actual = usage(name),
          rest = Math.round((value - actual) * 100) / 100;
        const desc = jar
          ? rest > 0
            ? "Faltam " + brl(rest)
            : "Meta atingida"
          : rest >= 0
            ? "Disponível " + brl(rest)
            : "Acima do limite " + brl(-rest);
        return `<div class="goal">${line(name, brl(actual) + " / " + brl(value), desc)}<div class="track"><i style="width:${Math.min(100, (100 * actual) / value)}%;background:var(--${!jar && rest < 0 ? "expense" : "income"})"></i></div><div class="actions">${jar ? '<button data-action="deposit">＋ Aporte</button>' : ""}<button data-action="edit">Editar</button><button data-action="remove">Remover</button></div></div>`;
      })
      .join("");
  const f = box.querySelector("form");
  const send = (n, v) => {
    if (!busy && !disabled && n.trim())
      return change("PATCH", { plan: [kind, owner, period, n.trim(), v] });
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    send(f.elements.namedItem("item").value, Number(f.elements.amount.value));
  };
  box.querySelectorAll(".goal").forEach(
    (node, i) =>
      (node.onclick = (e) => {
        const { name, value } = items[i];
        switch (e.target.dataset.action) {
          case "edit":
            f.elements.namedItem("item").value = name;
            f.elements.amount.value = value;
            f.elements.amount.focus();
            break;
          case "remove":
            if (
              confirm(
                "Remover " +
                  name +
                  " do planejamento? Os lançamentos serão preservados.",
              )
            )
              send(name, 0);
            break;
          case "deposit":
            form(null, "Investimento");
            $("entry-form").elements.Cofrinho.value = name;
            $("description").value = "Aporte · " + name;
            break;
        }
      }),
  );
  box.querySelectorAll("button").forEach((b) => (b.disabled = disabled));
}
function calendar(a) {
  const m = month(),
    first = new Date(m + "-01T12:00:00"),
    end = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const events = entries
    .filter(visible)
    .map(view)
    .flatMap((r) => {
      const out = [];
      if (r.Vencimento?.slice(0, 7) === m)
        out.push({
          ...r,
          Descricao:
            (r.Tipo === "Despesa" ? "Vencimento · " : "") + r.Descricao,
        });
      if (r.Desconto?.slice(0, 7) === m && r.Desconto !== r.Vencimento)
        out.push({
          ...r,
          Vencimento: r.Desconto,
          Descricao: "Desconto · " + r.Descricao,
        });
      return out;
    });
  const undated = a.filter((r) => !r.Vencimento && !r.Desconto);
  const days = Array.from({ length: end }, (_, i) =>
    events.filter((r) => Number(r.Vencimento.slice(-2)) === i + 1),
  );
  const grid = $("agenda");
  grid.innerHTML =
    '<div class="cal">' +
    ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]
      .map((x) => "<small>" + x + "</small>")
      .join("") +
    "<span></span>".repeat(first.getDay()) +
    days
      .map(
        (rows, i) =>
          `<button data-day="${i}" ${rows.length ? "" : "disabled"}>${i + 1}${rows.length ? "<small>" + rows.length + "</small>" : ""}</button>`,
      )
      .join("") +
    '</div><div class="top"><h2>Agenda do mês</h2><button data-all>Ver mês</button></div><div id="dates"></div>';
  const show = (index) => {
    $("dates").innerHTML =
      days
        .map((rows, i) =>
          !rows.length || (index !== undefined && index !== i)
            ? ""
            : `<h3>Dia ${i + 1}</h3>${movements(rows)}`,
        )
        .join("") || (index === undefined ? "<p>Sem datas neste mês.</p>" : "");
    if (index === undefined && undated.length)
      $("dates").innerHTML +=
        "<details><summary>Sem data definida · " +
        undated.length +
        "</summary>" +
        movements(undated) +
        "</details>";
  };
  grid.onclick = (e) => {
    const b = e.target.closest("button");
    if (b)
      show(b.dataset.day === undefined ? undefined : Number(b.dataset.day));
  };
  show();
}

function renderCosts() {
  const house = scope() === "house";
  $("cash-summary").hidden = house;
  $("house-cost").hidden = !house;
  const rows = entries.filter(
    (r) => r.Ambito === "Casa" && r.Mes === month() && r.Tipo === "Despesa",
  );
  const total = sum(rows);
  const each = (who) =>
    rows.reduce((s, r) => s + Math.round(portion(r, who) * 100), 0) / 100;
  const breakdown =
    line("Denis", brl(each("Denis"))) +
    line("Hillary", brl(each("Hillary"))) +
    line("Compartilhado", brl(sum(rows.filter(shared)))) +
    line("Individual", brl(sum(rows.filter((r) => !shared(r)))));
  $("division").innerHTML = breakdown;
  $("house-cost").innerHTML =
    "<small>CUSTO DA CASA · " +
    esc(month()) +
    '</small><h2 class="big">' +
    (mode === "offline" ? "—" : brl(total)) +
    "</h2><p>Despesas do mês, incluindo compras no crédito e contas agendadas. Os salários ficam nos perfis pessoais.</p>" +
    breakdown;
}
function updateSplit() {
  const f = $("entry-form").elements,
    house = f.Ambito.value === "Casa" && f.Tipo.value === "Despesa";
  const can = house && f.Forma.value !== "Crédito";
  const opt = [...f.Status.options].find((o) => o.value === "Agendar");
  if (opt) opt.disabled = !can;
  if (!can && f.Status.value === "Agendar") f.Status.value = "Realizado";
  const auto = can && f.Status.value === "Agendar";
  $("split-label").hidden = f.Rateio.disabled = !house;
  $("person-label").hidden = f.Pessoa.disabled = !house;
  $("entry-owner").hidden = house;
  $("schedule-label").hidden = f.Desconto.disabled = !auto;
  f.Desconto.required = auto;
  if (auto && f.Mes.value) {
    f.Desconto.min = f.Mes.value + "-01";
    f.Desconto.max = scheduled(f.Mes.value, 31);
    if (!f.Desconto.value.startsWith(f.Mes.value))
      f.Desconto.value = scheduled(f.Mes.value, billDay());
  }
  const row = {
    Tipo: "Despesa",
    Ambito: "Casa",
    Rateio: f.Rateio.value,
    Valor: Number(f.Valor.value),
    Responsavel: f.Pessoa.value,
  };
  $("portions").hidden = !house;
  $("portions").textContent = house
    ? "Denis " +
      brl(portion(row, "Denis")) +
      " · Hillary " +
      brl(portion(row, "Hillary")) +
      (auto ? " · Desconto automático no painel, sem pagamento bancário." : "")
    : "";
}
function startBill(info = {}) {
  form();
  const f = $("entry-form").elements;
  f.Ambito.value = "Casa";
  f.Natureza.value = "Fixa";
  f.Forma.value = "Boleto";
  f.Categoria.value = info.category || "Outras despesas";
  f.Descricao.value =
    info.category === "Outras despesas" ? "" : info.category || "";
  f.Valor.value = info.amount || "";
  f.Vencimento.value = info.date || "";
  f.Status.value = "Agendar";
  f.Mes.value = info.date?.slice(0, 7) || month();
  f.Desconto.value = scheduled(f.Mes.value, billDay());
  payment();
  $("entry-title").textContent = "Revisar conta da casa";
  $("save-error").textContent = info.imported
    ? "Confira valor total, categoria, mês de desconto e vencimento. Complete os campos em branco."
    : "";
}
function renderBills(blocked) {
  $("day").value = billDay();
  const rows = entries.filter(
    (r) => r.Mes === month() && r.Ambito === "Casa" && r.Tipo === "Despesa",
  );
  $("utilities").innerHTML =
    ["Energia", "Água", "Internet"]
      .map(
        (c) =>
          '<button data-new="' +
          c +
          '">＋ ' +
          (c === "Energia" ? "Luz" : c) +
          "</button>",
      )
      .join("") +
    rows
      .map(
        (r) =>
          `<div class="line"><div>${esc(r.Descricao)}<small>${shared(r) ? "50/50" : "Individual · " + esc(r.Responsavel)} · ${credit(r) ? "Crédito" : esc(displayStatus(r))}${r.Vencimento ? " · Vence " + esc(localDate(r.Vencimento)) : ""}</small></div><strong>${brl(r.Valor)}</strong><button data-bill="${entries.indexOf(r)}">Editar</button></div>`,
      )
      .join("");
  q("#bills button,#document").forEach((b) => (b.disabled = blocked));
}
const fields = $("entry-form").elements;
fields.Status.add(new Option("Agendar desconto", "Agendar"));
for (const k of ["Ambito", "Rateio", "Pessoa", "Status", "Mes", "Valor"])
  fields[k].addEventListener("input", updateSplit);
$("day-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!busy)
    await change("PATCH", {
      plan: ["Dia", "Casal", "", "Desconto", Number($("day").value)],
    });
};
$("manual-bill").onclick = () => startBill();
$("utilities").onclick = (e) => {
  if (busy) return;
  if (e.target.dataset.new) startBill({ category: e.target.dataset.new });
  if (e.target.dataset.bill !== undefined)
    form(entries[+e.target.dataset.bill]);
};
$("house-buy").onclick = () => {
  form();
  fields.Ambito.value = "Casa";
  fields.Categoria.value = "Casa - produtos e utensílios";
  updateSplit();
};
$("document").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file || busy) return;
  const notify = (msg) => ($("reading").textContent = msg);
  busy = true;
  render();
  notify("Lendo cobrança…");
  try {
    const info = await readBill(file, notify);
    notify("Confira os dados antes de salvar.");
    startBill({ ...info, imported: true });
  } catch {
    notify(
      "Não consegui ler o documento. Use uma foto nítida ou digite os dados.",
    );
  } finally {
    busy = false;
    e.target.value = "";
    render();
  }
};
setInterval(() => {
  if (currentDay !== today() && !busy) render();
}, 30000);
