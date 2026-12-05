import type { Ponto } from "./flexpolyline";

const RAIO_TERRA_M = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Haversine — distância em metros entre dois pontos lat/lng. */
export function distanciaM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * RAIO_TERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type Projecao = {
  /** metros, perpendicular ao segmento mais próximo da rota — mede o desvio. */
  distanciaAoTracoM: number;
  /** metros acumulados da rota desde a origem até a projeção. */
  distanciaPercorridaM: number;
  indiceSegmento: number;
};

/**
 * Metros pra trás/frente do progresso anterior que a janela ainda cobre.
 * Em metros, não em quantidade de pontos: a HERE adensa pontos nas curvas
 * (uma rotatória pode ter um ponto a cada 1-2 m) e uma janela contada em
 * índices ficava pra trás da posição real nesses trechos, obrigando a
 * escolher o "mais próximo" entre pontos que não eram os certos — exatamente
 * o corte reto que aparecia atravessando rotatórias no mapa.
 */
const JANELA_TRAS_M = 50;
const JANELA_FRENTE_M = 1500;
/** Acima disso o resultado da janela não é confiável — ela não pegou o
 * segmento certo — e vale mais buscar de novo na rota inteira do que
 * desenhar um traçado cortando até o "mais próximo" errado. */
const DISTANCIA_SUSPEITA_M = 60;

function buscarMaisProximo(
  pontos: Ponto[],
  alvo: { x: number; y: number },
  proj: (p: { lat: number; lng: number }) => { x: number; y: number },
  inicio: number,
  fim: number,
  acumuladoInicial: number
): Projecao | null {
  let acumulado = acumuladoInicial;
  let melhor: Projecao | null = null;

  for (let i = inicio; i <= fim; i++) {
    const p1 = proj(pontos[i]);
    const p2 = proj(pontos[i + 1]);
    const segDx = p2.x - p1.x;
    const segDy = p2.y - p1.y;
    const segLen2 = segDx * segDx + segDy * segDy;
    const comprimentoSegmento = Math.sqrt(segLen2);

    let t = segLen2 === 0 ? 0 : ((alvo.x - p1.x) * segDx + (alvo.y - p1.y) * segDy) / segLen2;
    t = Math.max(0, Math.min(1, t));

    const px = p1.x + t * segDx;
    const py = p1.y + t * segDy;
    const dist = Math.hypot(alvo.x - px, alvo.y - py);
    const percorridoNoSegmento = t * comprimentoSegmento;

    if (!melhor || dist < melhor.distanciaAoTracoM) {
      melhor = {
        distanciaAoTracoM: dist,
        distanciaPercorridaM: acumulado + percorridoNoSegmento,
        indiceSegmento: i,
      };
    }

    acumulado += comprimentoSegmento;
  }

  return melhor;
}

/**
 * Projeta a posição atual sobre a polilinha da rota.
 * Converte lat/lng para metros com equirretangular local (referência no
 * primeiro ponto) — erro desprezível na escala de uma rota urbana/intermunicipal
 * e dispensa trazer uma lib de projeção geodésica só pra isto.
 *
 * `progressoAnteriorM`, se informado, restringe a busca do ponto mais
 * próximo a uma janela (em metros percorridos) ao redor do progresso
 * conhecido. Sem isso, numa rota que passa perto de si mesma (retorno,
 * trevo, rua paralela) o "mais próximo global" pode saltar pra um trecho
 * bem distante e o traçado percorrido/restante vira um corte sem sentido.
 * Se a janela não achar nada plausível, cai pra busca na rota inteira.
 */
export function projetarNaRota(
  pontos: Ponto[],
  atual: { lat: number; lng: number },
  progressoAnteriorM?: number
): Projecao | null {
  if (pontos.length < 2) return null;

  const mPorGrauLat = 111320;
  const mPorGrauLng = 111320 * Math.cos(toRad(pontos[0].lat));
  const proj = (p: { lat: number; lng: number }) => ({
    x: p.lng * mPorGrauLng,
    y: p.lat * mPorGrauLat,
  });
  const alvo = proj(atual);

  if (progressoAnteriorM == null) {
    return buscarMaisProximo(pontos, alvo, proj, 0, pontos.length - 2, 0);
  }

  let acumulado = 0;
  let inicio = 0;
  for (; inicio < pontos.length - 1; inicio++) {
    if (acumulado >= progressoAnteriorM - JANELA_TRAS_M) break;
    const p1 = proj(pontos[inicio]);
    const p2 = proj(pontos[inicio + 1]);
    acumulado += Math.hypot(p2.x - p1.x, p2.y - p1.y);
  }

  let fim = inicio;
  let acumuladoFim = acumulado;
  for (; fim < pontos.length - 1; fim++) {
    if (acumuladoFim >= progressoAnteriorM + JANELA_FRENTE_M) break;
    const p1 = proj(pontos[fim]);
    const p2 = proj(pontos[fim + 1]);
    acumuladoFim += Math.hypot(p2.x - p1.x, p2.y - p1.y);
  }
  fim = Math.min(fim, pontos.length - 2);

  const naJanela = buscarMaisProximo(pontos, alvo, proj, inicio, fim, acumulado);
  if (naJanela && naJanela.distanciaAoTracoM <= DISTANCIA_SUSPEITA_M) return naJanela;

  return buscarMaisProximo(pontos, alvo, proj, 0, pontos.length - 2, 0);
}

/**
 * Acha a manobra ainda não alcançada a partir da distância já percorrida.
 * `distanciaM` de cada manobra é o trecho que ela cobre antes da próxima —
 * soma até passar do ponto percorrido e essa é a manobra corrente.
 */
export function proximaManobra(
  manobras: Array<{ distanciaM: number }>,
  distanciaPercorridaM: number
): { indice: number; distanciaRestanteM: number } | null {
  let acumulado = 0;
  for (let i = 0; i < manobras.length; i++) {
    acumulado += manobras[i].distanciaM;
    if (acumulado > distanciaPercorridaM) {
      return { indice: i, distanciaRestanteM: acumulado - distanciaPercorridaM };
    }
  }
  return null;
}
