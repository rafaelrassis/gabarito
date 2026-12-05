import crypto from "node:crypto";
import { prisma } from "./prisma";
import { calcularEfetivo, validarConfig } from "./dimensions";
import { zonasAplicaveis, hashZonas, MAX_AVOID_AREAS } from "./zonas";
import { calcularRota, type HazmatHere } from "./here";
import { gerarDeeplinks } from "./deeplink";
import { diaJornada, validadoNestaJornada } from "./jornada";
import { decodificarSecoes } from "./flexpolyline";
import { projetarNaRota, proximaManobra as acharProximaManobra } from "./geo";
import {
  CHECKLIST_VERSAO,
  pendenciasChecklist,
  type RespostasChecklist,
} from "./checklist";

/** Erro de estado da viagem — a rota vira 409, não 500. */
export class JornadaInvalidaError extends Error {}
/** Erro de autoria — motorista tentando agir em viagem que não é dele. */
export class AutoriaInvalidaError extends Error {}

const HAZMAT_MAP: Record<string, HazmatHere | null> = {
  NENHUM: null, EXPLOSIVO: "explosive", GAS: "gas", INFLAMAVEL: "flammable",
  COMBUSTIVEL: "combustible", ORGANICO: "organic", VENENO: "poison",
  RADIOATIVO: "radioactive", CORROSIVO: "corrosive", OUTRO: "other",
};

/**
 * Fluxo completo: config ativa -> dimensão efetiva -> restrições nossas ->
 * rota HERE -> snapshot imutável na Trip.
 */
export async function calcularEGravarRota(tripId: string) {
  const trip = await prisma.trip.findUniqueOrThrow({
    where: { id: tripId },
    include: { config: { include: { vehicle: true } } },
  });

  // Bloqueio, não aviso: sem validação DA JORNADA DE HOJE a rota não sai.
  if (!validadoNestaJornada(trip.validadoEm)) {
    throw new JornadaInvalidaError(
      "Dimensionamento não validado pelo motorista nesta jornada"
    );
  }

  const efetivo = calcularEfetivo(trip.config, {
    peso: trip.cargaPeso,
    saliencia: trip.cargaSaliencia,
  });

  const problemas = validarConfig(efetivo);
  const bloqueios = problemas.filter((p) => !p.startsWith("AVISO"));
  if (bloqueios.length) throw new Error(bloqueios.join("; "));

  const origem = { lat: trip.origemLat, lng: trip.origemLng };
  const destino = { lat: trip.destinoLat, lng: trip.destinoLng };

  const { evitar, descartadas } = zonasAplicaveis();

  // Restrição violada que não caber no limite da HERE precisa aparecer para o
  // motorista e ficar no snapshot: a rota não a contorna.
  const avisoDescarte = descartadas.length
    ? [
        {
          code: "GABARITO_AVOID_TRUNCADO",
          title:
            `${descartadas.length} restrição(ões) violada(s) não entraram na rota ` +
            `(limite de ${MAX_AVOID_AREAS} áreas da HERE). Conferir trecho manualmente.`,
          severity: "critical",
        },
      ]
    : [];

  const rota = await calcularRota({
    origem,
    destino,
    waypoints: (trip.waypoints as any) ?? [],
    efetivo,
    eixos: trip.config.eixosTotal,
    hazmat: HAZMAT_MAP[trip.hazmat],
    evitar,
  });

  // routeHash passa a incluir as zonas vigentes: a prova em auditoria diz não
  // só "o conjunto media X", mas "as zonas vigentes eram essas" nesse dia.
  const routeHash = combinarComZonas(rota.routeHash);

  const deeplinks = gerarDeeplinks({
    origem,
    destino,
    waypoints: (trip.waypoints as Array<{ lat: number; lng: number }>) ?? [],
  });

  const atualizada = await prisma.trip.update({
    where: { id: tripId },
    data: {
      status: "VALIDADA",
      alturaEfetiva: efetivo.alturaEfetiva,
      larguraEfetiva: efetivo.larguraEfetiva,
      compEfetivo: efetivo.compEfetivo,
      pesoEfetivo: efetivo.pesoEfetivo,
      provider: "here",
      routeHash,
      routePolyline: rota.polyline,
      manobras: rota.manobras,
      distanciaM: rota.distanciaM,
      duracaoS: rota.duracaoS,
      avisos: [
        ...avisoDescarte,
        ...rota.avisos,
        ...problemas.filter((p) => p.startsWith("AVISO")),
      ],
      restricoesEvitadas: {
        aplicadas: rota.restricoesEvitadas,
        descartadas: descartadas.map((d) => ({
          id: d.id,
          tipo: d.tipo,
          descricao: d.descricao,
        })),
      },
      eventos: {
        create: {
          tipo: "ROTA_CALCULADA",
          payload: {
            routeHash,
            restricoes: evitar.length,
            descartadas: descartadas.length,
          },
        },
      },
    },
  });

  return {
    trip: atualizada,
    restricoesEvitadas: evitar,
    restricoesDescartadas: descartadas,
    manobras: rota.manobras,
    avisos: [...avisoDescarte, ...rota.avisos],
    deeplinks,
  };
}

/** Compõe o hash da rota com o hash do arquivo de zonas vigente no momento. */
function combinarComZonas(routeHashHere: string): string {
  return crypto
    .createHash("sha256")
    .update(`${routeHashHere}:${hashZonas()}`)
    .digest("hex")
    .slice(0, 32);
}

/** Validação diária — sem isso a rota não calcula */
export async function validarJornada(params: {
  tripId: string;
  driverId: string;
  checklist: RespostasChecklist;
  ip?: string;
}) {
  const trip = await prisma.trip.findUnique({
    where: { id: params.tripId },
    select: { driverId: true },
  });
  if (!trip) throw new JornadaInvalidaError("Viagem não encontrada");

  // A assinatura é a prova em auditoria. Sem conferir autoria, qualquer
  // driverId estamparia validação em qualquer viagem e a prova não valeria nada.
  if (trip.driverId !== params.driverId) {
    throw new AutoriaInvalidaError("Viagem não pertence a este motorista");
  }

  // Validar com item obrigatório em branco seria assinar um checklist vazio:
  // a conferência é o bloqueio, não o clique no botão.
  const pendencias = pendenciasChecklist(params.checklist);
  if (pendencias.length) {
    throw new JornadaInvalidaError(
      `Checklist incompleto: ${pendencias.join("; ")}`
    );
  }

  const agora = new Date();

  return prisma.trip.update({
    where: { id: params.tripId },
    data: {
      validadoEm: agora,
      validadoPor: params.driverId,
      validacaoIp: params.ip,
      // A versão vem do servidor, não do cliente: senão o registro de
      // auditoria aceitaria a versão que o cliente dissesse ter respondido.
      checklist: {
        versao: CHECKLIST_VERSAO,
        jornada: diaJornada(agora),
        respostas: params.checklist,
      },
      status: "VALIDADA",
      eventos: {
        create: {
          tipo: "CHECKLIST_RESPONDIDO",
          payload: {
            versao: CHECKLIST_VERSAO,
            jornada: diaJornada(agora),
            respostas: params.checklist,
          },
        },
      },
    },
  });
}

/** Acima disso o GPS não está só com ruído: o motorista saiu da rota calculada. */
export const LIMITE_DESVIO_M = 100;

/** Perto o bastante do destino pra liberar o botão de concluir viagem. */
const RAIO_CHEGADA_M = 80;

/** Inicia o modo direção — só depois da rota calculada (status VALIDADA). */
export async function iniciarViagem(params: { tripId: string; driverId: string }) {
  const trip = await prisma.trip.findUnique({
    where: { id: params.tripId },
    select: { driverId: true, status: true },
  });
  if (!trip) throw new JornadaInvalidaError("Viagem não encontrada");
  if (trip.driverId !== params.driverId) {
    throw new AutoriaInvalidaError("Viagem não pertence a este motorista");
  }
  if (trip.status !== "VALIDADA") {
    throw new JornadaInvalidaError("Rota ainda não calculada para esta viagem");
  }

  return prisma.trip.update({
    where: { id: params.tripId },
    data: {
      status: "EM_CURSO",
      iniciadaEm: new Date(),
      eventos: { create: { tipo: "VIAGEM_INICIADA" } },
    },
  });
}

export async function concluirViagem(params: { tripId: string; driverId: string }) {
  const trip = await prisma.trip.findUnique({
    where: { id: params.tripId },
    select: { driverId: true, status: true },
  });
  if (!trip) throw new JornadaInvalidaError("Viagem não encontrada");
  if (trip.driverId !== params.driverId) {
    throw new AutoriaInvalidaError("Viagem não pertence a este motorista");
  }
  if (trip.status !== "EM_CURSO") {
    throw new JornadaInvalidaError("Viagem não está em curso");
  }

  return prisma.trip.update({
    where: { id: params.tripId },
    data: {
      status: "CONCLUIDA",
      concluidaEm: new Date(),
      eventos: { create: { tipo: "VIAGEM_CONCLUIDA" } },
    },
  });
}

const n = (v: number | string | { toString(): string }) =>
  typeof v === "number" ? v : Number(v.toString());

/**
 * Tick do modo direção: projeta a posição GPS na rota gravada.
 *
 * Dentro do limite, só devolve progresso (manobra atual, distância restante).
 * Fora do limite, o desvio é real — recalcula da posição atual até o MESMO
 * destino e grava o novo snapshot, com os dois eventos de auditoria
 * (DESVIO_DETECTADO e ROTA_RECALCULADA) que o schema já previa.
 */
export async function processarPosicao(params: {
  tripId: string;
  driverId: string;
  lat: number;
  lng: number;
}) {
  const trip = await prisma.trip.findUniqueOrThrow({
    where: { id: params.tripId },
    include: { config: { include: { vehicle: true } } },
  });

  if (trip.driverId !== params.driverId) {
    throw new AutoriaInvalidaError("Viagem não pertence a este motorista");
  }
  if (trip.status !== "EM_CURSO") {
    throw new JornadaInvalidaError("Viagem não está em curso");
  }
  if (!trip.routePolyline) {
    throw new JornadaInvalidaError("Viagem sem rota calculada");
  }

  const atual = { lat: params.lat, lng: params.lng };
  const pontos = decodificarSecoes(trip.routePolyline);
  const projecao = projetarNaRota(pontos, atual);
  if (!projecao) throw new Error("Rota sem pontos suficientes para projeção");

  if (projecao.distanciaAoTracoM > LIMITE_DESVIO_M) {
    const efetivo = {
      alturaEfetiva: n(trip.alturaEfetiva),
      larguraEfetiva: n(trip.larguraEfetiva),
      compEfetivo: n(trip.compEfetivo),
      pesoEfetivo: trip.pesoEfetivo,
    };
    const destino = { lat: trip.destinoLat, lng: trip.destinoLng };

    const { evitar, descartadas } = zonasAplicaveis();

    const avisoDescarte = descartadas.length
      ? [
          {
            code: "GABARITO_AVOID_TRUNCADO",
            title:
              `${descartadas.length} restrição(ões) violada(s) não entraram na rota ` +
              `(limite de ${MAX_AVOID_AREAS} áreas da HERE). Conferir trecho manualmente.`,
            severity: "critical",
          },
        ]
      : [];

    const rota = await calcularRota({
      origem: atual,
      destino,
      efetivo,
      eixos: trip.config.eixosTotal,
      hazmat: HAZMAT_MAP[trip.hazmat],
      evitar,
    });

    const distanciaAoTracoM = Math.round(projecao.distanciaAoTracoM);
    const routeHash = combinarComZonas(rota.routeHash);

    const atualizada = await prisma.trip.update({
      where: { id: trip.id },
      data: {
        routeHash,
        routePolyline: rota.polyline,
        manobras: rota.manobras,
        distanciaM: rota.distanciaM,
        duracaoS: rota.duracaoS,
        avisos: [...avisoDescarte, ...rota.avisos],
        restricoesEvitadas: {
          aplicadas: rota.restricoesEvitadas,
          descartadas: descartadas.map((d) => ({ id: d.id, tipo: d.tipo, descricao: d.descricao })),
        },
        eventos: {
          create: [
            {
              tipo: "DESVIO_DETECTADO",
              lat: atual.lat,
              lng: atual.lng,
              payload: { distanciaAoTracoM },
            },
            {
              tipo: "ROTA_RECALCULADA",
              lat: atual.lat,
              lng: atual.lng,
              payload: { routeHash, restricoes: evitar.length },
            },
          ],
        },
      },
    });

    return {
      recalculada: true as const,
      distanciaAoTracoM,
      trip: atualizada,
      manobras: rota.manobras,
      distanciaRestanteM: rota.distanciaM,
      avisos: [...avisoDescarte, ...rota.avisos],
    };
  }

  const manobras = ((trip.manobras as unknown as Array<{
    acao: string;
    instrucao: string;
    distanciaM: number;
    duracaoS: number;
  }>) ?? []);

  const prox = acharProximaManobra(manobras, projecao.distanciaPercorridaM);
  const distanciaRestanteM = Math.max(0, (trip.distanciaM ?? 0) - projecao.distanciaPercorridaM);

  return {
    recalculada: false as const,
    distanciaPercorridaM: Math.round(projecao.distanciaPercorridaM),
    distanciaRestanteM: Math.round(distanciaRestanteM),
    proximaManobra: prox
      ? {
          indice: prox.indice,
          acao: manobras[prox.indice].acao,
          instrucao: manobras[prox.indice].instrucao,
          distanciaRestanteM: Math.round(prox.distanciaRestanteM),
        }
      : null,
    chegou: distanciaRestanteM < RAIO_CHEGADA_M,
  };
}
