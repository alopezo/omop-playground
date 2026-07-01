export interface RelativeRiskResult {
  outcome: string;
  rr: number;
  ciLow: number;
  ciHigh: number;
  p: number;
}

// Aproximación de la CDF normal estándar (Abramowitz & Stegun 26.2.17, error < 7.5e-8). Solo se usa
// con x >= 0 acá (vía Math.abs), así que no hace falta manejar el caso negativo.
function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * x);
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const tail = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return 1 - tail;
}

// Riesgo relativo (RR) de una exposición (grupo 1 vs grupo 2) sobre un outcome, con IC 95% (método
// delta en escala log) y p-value (test z sobre log RR) — el "statistical-correlation-report" de
// Snolytical: tabla 2x2 A=outcome+/expuesto, B=total expuesto, C=outcome+/no-expuesto, D=total no-expuesto.
// Corrección de Haldane-Anscombe (+0.5 en las 4 celdas) si alguna celda es 0/100%, para evitar log(0).
// Usado por Group Comparison y Treatment Effect.
export function relativeRisk(a: number, n1: number, c: number, n2: number): { rr: number; ciLow: number; ciHigh: number; p: number } {
  const corr = a === 0 || c === 0 || a === n1 || c === n2 ? 0.5 : 0;
  const A = a + corr, B = n1 - a + corr, C = c + corr, D = n2 - c + corr;
  const N1 = A + B, N2 = C + D;
  const rr = (A / N1) / (C / N2);
  const seLog = Math.sqrt(1 / A - 1 / N1 + 1 / C - 1 / N2);
  const logRr = Math.log(rr);
  const z = logRr / seLog;
  return {
    rr,
    ciLow: Math.exp(logRr - 1.96 * seLog),
    ciHigh: Math.exp(logRr + 1.96 * seLog),
    p: 2 * (1 - normalCdf(Math.abs(z))),
  };
}
