/** Money on every screen, one way: "$600", "$0.44", "$1,250.50". Cents show only when there are any. */
export const money = (n: number): string => {
  const cents = Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: cents })}`;
};
