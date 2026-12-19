export function fmtNumber(
  val: string | number | null | undefined,
  minFractionDigits = 0,
  maxFractionDigits = 2,
): string {
  if (val === null || val === undefined || val === "") return "—";
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(num)) return String(val);
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: minFractionDigits,
    maximumFractionDigits: maxFractionDigits,
  }).format(num);
}

export function fmtMoney(
  val: string | number | null | undefined,
  decimals = 2,
): string {
  return fmtNumber(val, decimals, decimals);
}

export function fmtGhs(
  val: string | number | null | undefined,
  decimals = 2,
): string {
  const formatted = fmtMoney(val, decimals);
  return formatted === "—" ? "—" : `GHS ${formatted}`;
}

export function fmtQty(
  val: string | number | null | undefined,
  decimals = 0,
): string {
  return fmtNumber(val, decimals, decimals);
}

export function fmtQtyCompact(
  val: string | number | null | undefined,
  maxDecimals = 0,
): string {
  return fmtNumber(val, 0, maxDecimals);
}

export function fmtInt(val: string | number | null | undefined): string {
  return fmtNumber(val, 0, 0);
}
