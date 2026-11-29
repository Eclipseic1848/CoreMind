type StockLine = { sku: string; units: number };

export function orderedUnits(lines: StockLine[], sku: string): number {
  let units = 0;
  for (const line of lines) {
    if (line.sku === sku) units = line.units;
  }
  return units;
}
