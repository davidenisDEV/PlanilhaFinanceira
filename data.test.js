import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import handler from "./api/data.js";

test("API da casa em uma planilha simulada", async (t) => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: "test@example.invalid",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
  process.env.SHEET_ID = "mock";
  process.env.ACCESS_TOKEN = "x".repeat(40);
  const header =
    "Mes Vencimento Responsavel Ambito Tipo Categoria Descricao Natureza Forma Cartao Valor Status Observacoes ID PagamentoFatura Pet Cofrinho Rateio Desconto".split(
      " ",
    );
  const db = [header],
    prefs = [],
    plans = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const u = decodeURIComponent(url);
    let value;
    if (u.includes("oauth2.googleapis.com"))
      value = { access_token: "test", expires_in: 1 };
    else if (u.includes("Lancamentos!A1:S5001")) value = { values: db };
    else if (u.includes("Planejamento!A:E:append")) {
      plans.push(JSON.parse(opts.body).values[0]);
      value = {};
    } else if (u.includes("Planejamento!A2:E")) value = { values: plans };
    else if (u.includes("Metas!")) value = { values: [] };
    else if (u.includes("Preferencias!A2:F3")) value = { values: prefs };
    else if (u.includes("Preferencias!A3:F3")) {
      prefs[0] = JSON.parse(opts.body).values[0];
      value = {};
    } else if (u.endsWith("/values:batchUpdate")) {
      const change = JSON.parse(opts.body).data[0];
      assert.equal(change.range, "Lancamentos!O2");
      db[1][14] = change.values[0][0];
      value = {};
    } else if (u.endsWith(":batchUpdate")) {
      db.push(
        ...JSON.parse(opts.body).requests[0].appendCells.rows.map((row) =>
          row.values.map((c) => Object.values(c.userEnteredValue)[0]),
        ),
      );
      value = {};
    } else throw Error("Rota inesperada");
    return { ok: true, json: async () => value };
  });
  const call = (method, body) =>
    handler(
      {
        method,
        body,
        headers: {
          authorization: "Bearer " + process.env.ACCESS_TOKEN,
          "content-type": "application/json",
        },
      },
      {
        setHeader() {},
        status(n) {
          this.code = n;
          return this;
        },
        json(j) {
          return { ...j, code: this.code };
        },
      },
    );
  const entry = {
    ID: crypto.randomUUID(),
    Tipo: "Despesa",
    Categoria: "Beleza - cabelos",
    Valor: 12.3,
    Natureza: "Variável",
    Descricao: "Teste",
    Forma: "Crédito",
    Cartao: "A",
    Status: "Realizado",
    Responsavel: "Hillary",
    Ambito: "Pessoal",
    Mes: "2026-12",
  };
  assert.equal((await call("POST", entry)).code, 400);
  entry.Vencimento = "2027-01-07";
  assert.equal((await call("POST", entry)).code, 200);
  const [r] = (await call("GET")).entries;
  assert.equal(r.Vencimento, entry.Vencimento);
  const pay = {
    invoice: [{ row: r.row, version: r.version }],
    paid: "2027-01",
  };
  assert.equal((await call("PATCH", pay)).code, 200);
  assert.equal((await call("PATCH", pay)).code, 409);
  assert.equal((await call("GET")).entries[0].PagamentoFatura, pay.paid);
  const split = {
    ...entry,
    ID: crypto.randomUUID(),
    Pet: "Marley",
    Categoria: "Pets - ração",
    Valor: 100,
    Parcelas: 3,
    Vencimento: "2027-01-31",
  };
  for (let i = 0; i < 2; i++)
    assert.equal((await call("POST", split)).code, 200);
  const all = (await call("GET")).entries;
  assert.equal(all.length, 4);
  assert.deepEqual(
    all.slice(1).map((x) => x.Valor),
    [33.34, 33.33, 33.33],
  );
  assert.deepEqual(
    all.slice(1).map((x) => x.Vencimento),
    ["2027-01-31", "2027-02-28", "2027-03-31"],
  );
  assert.equal(all[2].Pet, "Marley");
  assert.equal((await call("POST", { ...split, Parcelas: 61 })).code, 400);
  const plan = ["Orçamento", "Casal", "2027-01", "Lazer", 150];
  assert.equal((await call("PATCH", { plan })).code, 200);
  assert.deepEqual((await call("GET")).plans, [plan]);
  const bill = {
    ...entry,
    ID: crypto.randomUUID(),
    Ambito: "Casa",
    Forma: "Boleto",
    Categoria: "Água",
    Rateio: "50/50",
    Desconto: "2026-12-10",
    Valor: 142.87,
  };
  assert.equal((await call("POST", bill)).code, 200);
  assert.equal((await call("POST", bill)).code, 200);
  const saved = (await call("GET")).entries.filter((x) => x.ID === bill.ID);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].Desconto, bill.Desconto);
  assert.equal(saved[0].Rateio, "50/50");
  assert.equal(
    (
      await call("POST", {
        ...bill,
        Desconto: "2027-01-10",
        ID: crypto.randomUUID(),
      })
    ).code,
    400,
  );
  assert.equal(
    (await call("PATCH", { plan: ["Dia", "Casal", "", "Desconto", 10] })).code,
    200,
  );
  assert.equal(
    (await call("PATCH", { plan: ["Dia", "Casal", "", "Desconto", 32] })).code,
    400,
  );
  const config = {
    theme: "dark",
    accent: "#333333",
    expense: "#112233",
    income: "#334455",
    scope: "all",
  };
  assert.equal(
    (await call("PATCH", { profile: "Hillary", prefs: config })).code,
    200,
  );
  assert.deepEqual((await call("GET")).preferences.Hillary, config);
});
import { shift, shares, planList, parts } from "./public/logic.js";
test("Calendário e divisão proporcional em centavos", () => {
  assert.equal(shift("2026-01", -1), "2025-12");
  assert.equal(shift("2027-12-31", 2), "2028-02-29");
  assert.deepEqual(shares(100, 2, 1), [66.67, 33.33]);
  assert.equal(shares(100, 0, 0), null);
  assert.throws(() => parts({ Valor: 0.02, Parcelas: 3 }));
});
test("Atualizar ou remover um limite preserva o outro perfil", () => {
  const p = ["Limite", "Denis", "", "Meu cartão", 100];
  const rows = [
    p,
    [...p.slice(0, 4), 150],
    ["Limite", "Hillary", "", "Meu cartão", 300],
  ];
  assert.equal(planList(rows)[0].value, 150);
  assert.equal(planList([...rows, [...p.slice(0, 4), 0]])[0].owner, "Hillary");
});
import {
  parseBill,
  today,
  portion,
  scheduled,
  effective,
} from "./public/bill.js";
test("Rateio em centavos, desconto e data local", () => {
  const bill = {
    Tipo: "Despesa",
    Ambito: "Casa",
    Responsavel: "Hillary",
    Rateio: "50/50",
    Valor: 142.87,
    Desconto: "2027-01-10",
  };
  assert.equal(portion(bill, "Denis"), 71.44);
  assert.equal(portion(bill, "Hillary"), 71.43);
  assert.equal(portion({ ...bill, Rateio: "Individual" }, "Denis"), 0);
  assert.equal(portion({ ...bill, Rateio: "Individual" }, "Hillary"), 142.87);
  assert.equal(effective(bill, "2027-01-09"), "Pendente");
  assert.equal(effective(bill, "2027-01-10"), "Realizado");
  assert.equal(today(new Date("2027-01-10T02:59Z")), "2027-01-09");
  assert.equal(scheduled("2028-02", 31), "2028-02-29");
});
test("Leitura de contas", () => {
  assert.deepEqual(
    parseBill(
      "CAGECE Água emissão 01/12/2026 vencimento 10/01/2027 Total a pagar R$ 1.234,56",
    ),
    { category: "Água", date: "2027-01-10", amount: 1234.56 },
  );
  assert.equal(parseBill("Vencimento 31/02/2026").date, "");
});
