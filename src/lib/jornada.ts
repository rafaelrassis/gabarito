/**
 * Uma jornada é o dia civil no fuso de operação — não o dia UTC.
 * A Vercel roda em UTC: comparar por dia UTC viraria a jornada às 21h local
 * e deixaria a validação de ontem autorizar rota hoje.
 */
const FUSO_OPERACAO = "America/Sao_Paulo";

/** Dia da jornada no formato YYYY-MM-DD, no fuso de operação. */
export function diaJornada(quando: Date = new Date()): string {
  // en-CA entrega ISO (YYYY-MM-DD) sem montar a string à mão.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO_OPERACAO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(quando);
}

/**
 * A validação do dimensionamento vale só para a jornada em que foi feita.
 * Sem isso "validação diária" vira validação única e vitalícia: o motorista
 * assinaria uma vez e trocaria de implemento pelo resto do mês sem reconferir.
 */
export function validadoNestaJornada(
  validadoEm: Date | null | undefined,
  agora: Date = new Date()
): boolean {
  if (!validadoEm) return false;
  return diaJornada(validadoEm) === diaJornada(agora);
}
