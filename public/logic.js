export const norm = (s) =>
  String(s || "")
    .trim()
    .toLowerCase();
export function shift(date, offset) {
  const [y, m, d = 1] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + offset, 0));
  last.setUTCDate(Math.min(d, last.getUTCDate()));
  return last.toISOString().slice(0, date.length);
}
export function parts(d) {
  const count = Number(d.Parcelas ?? 1),
    cents = Math.round(d.Valor * 100);
  if (!Number.isInteger(count) || count < 1 || count > 60 || cents < count)
    throw Error(
      "Parcelamento inválido. Cada parcela precisa ter pelo menos R$ 0,01.",
    );
  if (count === 1) return [d];
  if (
    d.Tipo !== "Despesa" ||
    d.Forma !== "Crédito" ||
    !d.Vencimento ||
    d.PagamentoFatura ||
    d.Vencimento.slice(0, 7) < d.Mes
  )
    throw Error("Confira o primeiro vencimento e deixe a fatura em aberto.");
  return Array.from({ length: count }, (_, i) => ({
    ...d,
    Parcelas: 1,
    ID:
      d.ID.slice(0, -8) +
      ((parseInt(d.ID.slice(-8), 16) + i) >>> 0).toString(16).padStart(8, "0"),
    Valor: (Math.floor(cents / count) + (i < cents % count ? 1 : 0)) / 100,
    Vencimento: shift(d.Vencimento, i),
    Descricao: d.Descricao + " (" + (i + 1) + "/" + count + ")",
  }));
}
export function planList(rows) {
  const plans = new Map();
  for (const [kind, owner, period, name, value] of rows) {
    const key = JSON.stringify([kind, owner, period, norm(name)]);
    if (Number(value) > 0)
      plans.set(key, { kind, owner, period, name, value: Number(value) });
    else plans.delete(key);
  }
  return [...plans.values()];
}
export function shares(cost, a, b) {
  if (!(a + b)) return null;
  const first = Math.round((Math.round(cost * 100) * a) / (a + b));
  return [first / 100, (Math.round(cost * 100) - first) / 100];
}
