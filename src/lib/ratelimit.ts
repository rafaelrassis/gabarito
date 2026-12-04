/**
 * Limite de requisições por IP, em memória.
 *
 * Protege endpoints que gastam cota paga (HERE) de ficarem abertos. Não é
 * solução definitiva: cada instância serverless tem o próprio mapa, então o
 * limite real é por instância, não global. Serve para impedir o caso óbvio —
 * um laço esgotando a cota — e não para conter ataque distribuído.
 *
 * Quando houver sessão de motorista, o limite deve passar a ser por usuário,
 * com contador compartilhado (Postgres ou Redis).
 */
type Janela = { contagem: number; expiraEm: number };

const janelas = new Map<string, Janela>();

/** Teto de chaves: Map sem limite em serverless de vida longa é vazamento. */
const MAX_CHAVES = 5000;

export type Veredito = {
  permitido: boolean;
  restantes: number;
  /** Segundos até a janela reabrir — vai no Retry-After. */
  esperarS: number;
};

export function limitar(params: {
  chave: string;
  limite: number;
  janelaS: number;
}): Veredito {
  const { chave, limite, janelaS } = params;
  const agora = Date.now();

  // Limpeza oportunista: sem cron, a expiração precisa acontecer no caminho.
  if (janelas.size > MAX_CHAVES) {
    for (const [k, v] of janelas) if (v.expiraEm <= agora) janelas.delete(k);
    // Ainda cheio depois da limpeza: zera. Perder contagem é melhor que vazar.
    if (janelas.size > MAX_CHAVES) janelas.clear();
  }

  const atual = janelas.get(chave);

  if (!atual || atual.expiraEm <= agora) {
    janelas.set(chave, { contagem: 1, expiraEm: agora + janelaS * 1000 });
    return { permitido: true, restantes: limite - 1, esperarS: 0 };
  }

  atual.contagem += 1;
  const esperarS = Math.max(1, Math.ceil((atual.expiraEm - agora) / 1000));

  if (atual.contagem > limite) {
    return { permitido: false, restantes: 0, esperarS };
  }

  return { permitido: true, restantes: limite - atual.contagem, esperarS };
}

/** IP do cliente atrás do proxy da Vercel. */
export function ipDe(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  return (
    xff?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "desconhecido"
  );
}
