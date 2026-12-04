/** Prisma devolve Decimal; aceita number, string ou objeto com toString. */
export type Decimalish = number | string | { toString(): string };

export type Efetivo = {
  alturaEfetiva: number;
  larguraEfetiva: number;
  compEfetivo: number;
  pesoEfetivo: number;
};

/**
 * Dimensão efetiva = conjunto configurado + carga do dia.
 * É isso que vai pra rota. Nunca a dimensão do manual.
 */
export function calcularEfetivo(
  config: {
    altura: Decimalish;
    largura: Decimalish;
    comprimento: Decimalish;
    pbt: number;
  },
  carga?: { peso?: number | null; saliencia?: Decimalish | null }
): Efetivo {
  const n = (v: Decimalish | null | undefined) =>
    v == null ? 0 : typeof v === "number" ? v : Number(v.toString());

  return {
    alturaEfetiva: round2(n(config.altura) + n(carga?.saliencia)),
    larguraEfetiva: round2(n(config.largura)),
    compEfetivo: round2(n(config.comprimento)),
    // pbt já é o conjunto carregado; se a carga do dia for informada, usa o maior
    pesoEfetivo: Math.max(config.pbt, carga?.peso ?? 0),
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Sanidade: barra configuração absurda antes de gastar request na HERE */
export function validarConfig(e: Efetivo): string[] {
  const erros: string[] = [];
  if (e.alturaEfetiva < 1.5 || e.alturaEfetiva > 7) erros.push("Altura fora da faixa plausível (1,5–7,0 m)");
  if (e.larguraEfetiva < 1.5 || e.larguraEfetiva > 4.5) erros.push("Largura fora da faixa plausível (1,5–4,5 m)");
  if (e.compEfetivo < 3 || e.compEfetivo > 30) erros.push("Comprimento fora da faixa plausível (3–30 m)");
  if (e.pesoEfetivo < 1000 || e.pesoEfetivo > 91000) erros.push("PBT fora da faixa plausível (1–91 t)");
  // Limites legais CTB — aviso, não bloqueio (pode haver AET)
  if (e.alturaEfetiva > 4.4) erros.push("AVISO: altura acima de 4,40 m exige AET");
  if (e.larguraEfetiva > 2.6) erros.push("AVISO: largura acima de 2,60 m exige AET");
  return erros;
}
