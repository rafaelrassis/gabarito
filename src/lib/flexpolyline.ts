/**
 * Decodificador do Flexible Polyline da HERE.
 *
 * Não é o encoded polyline do Google: o formato da HERE tem cabeçalho com
 * precisão e terceira dimensão, e a tabela de caracteres é outra. Usar um
 * decodificador do Google aqui devolve coordenadas plausíveis e erradas.
 *
 * Especificação: github.com/heremaps/flexible-polyline
 */

const TABELA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

const DECODE: Record<string, number> = {};
for (let i = 0; i < TABELA.length; i++) DECODE[TABELA[i]] = i;

export type Ponto = { lat: number; lng: number; z?: number };

/** Tipos de terceira dimensão previstos na especificação. */
const TERCEIRA_DIMENSAO: Record<number, string> = {
  0: "nenhuma", 1: "nivel", 2: "altitude", 3: "elevacao", 5: "subida", 6: "descida",
};

class Leitor {
  private i = 0;
  constructor(private readonly s: string) {}

  temMais() {
    return this.i < this.s.length;
  }

  /**
   * Varint em grupos de 6 bits, bit 0x20 como continuação.
   * Acumula com multiplicação em vez de `<<` de propósito: deslocamento em JS
   * opera em 32 bits e truncaria valores de latitude com precisão 7.
   */
  varint(): number {
    let resultado = 0;
    let escala = 1;

    while (this.temMais()) {
      const c = this.s[this.i++];
      const v = DECODE[c];
      if (v === undefined) throw new Error(`caractere inválido no polyline: ${c}`);

      resultado += (v & 0x1f) * escala;
      if ((v & 0x20) === 0) return resultado;
      escala *= 32;
    }

    throw new Error("polyline terminou no meio de um varint");
  }

  /** Zigzag: ímpar é negativo. */
  sinalizado(): number {
    const v = this.varint();
    return v & 1 ? -(v + 1) / 2 : v / 2;
  }
}

export type Decodificado = {
  pontos: Ponto[];
  precisao: number;
  terceiraDimensao: string;
};

export function decodificar(encoded: string): Decodificado {
  if (!encoded) return { pontos: [], precisao: 0, terceiraDimensao: "nenhuma" };

  const r = new Leitor(encoded);

  const versao = r.varint();
  if (versao !== 1) {
    throw new Error(`versão ${versao} do flexible polyline não suportada`);
  }

  const cabecalho = r.varint();
  const precisao = cabecalho & 15;
  const tipoZ = (cabecalho >> 4) & 7;
  const precisaoZ = (cabecalho >> 7) & 15;

  const fator = Math.pow(10, precisao);
  const fatorZ = Math.pow(10, precisaoZ);

  const pontos: Ponto[] = [];
  let lat = 0;
  let lng = 0;
  let z = 0;

  while (r.temMais()) {
    lat += r.sinalizado();
    lng += r.sinalizado();

    if (tipoZ) {
      z += r.sinalizado();
      pontos.push({ lat: lat / fator, lng: lng / fator, z: z / fatorZ });
    } else {
      pontos.push({ lat: lat / fator, lng: lng / fator });
    }
  }

  return {
    pontos,
    precisao,
    terceiraDimensao: TERCEIRA_DIMENSAO[tipoZ] ?? `desconhecida(${tipoZ})`,
  };
}

/**
 * A rota da HERE vem por seções e o here.ts junta as polylines com "|".
 * Decodifica cada uma e concatena, descartando o ponto repetido na emenda.
 */
export function decodificarSecoes(encodedComPipe: string): Ponto[] {
  const partes = encodedComPipe.split("|").filter(Boolean);
  const saida: Ponto[] = [];

  for (const parte of partes) {
    const { pontos } = decodificar(parte);
    if (!pontos.length) continue;

    // O fim de uma seção é o começo da próxima: sem isso o traçado ganha um
    // vértice duplicado em cada emenda.
    const inicio =
      saida.length &&
      saida[saida.length - 1].lat === pontos[0].lat &&
      saida[saida.length - 1].lng === pontos[0].lng
        ? 1
        : 0;

    for (let i = inicio; i < pontos.length; i++) saida.push(pontos[i]);
  }

  return saida;
}

/** Caixa envolvente, para enquadrar o mapa. */
export function envolvente(pontos: Ponto[]) {
  if (!pontos.length) return null;
  let sul = 90, norte = -90, oeste = 180, leste = -180;
  for (const p of pontos) {
    sul = Math.min(sul, p.lat);
    norte = Math.max(norte, p.lat);
    oeste = Math.min(oeste, p.lng);
    leste = Math.max(leste, p.lng);
  }
  return { sul, norte, oeste, leste };
}
