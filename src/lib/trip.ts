import { prisma } from "./prisma";
import { calcularEfetivo, validarConfig } from "./dimensions";
import { restricoesAplicaveis, MAX_AVOID_AREAS } from "./restrictions";
import { calcularRota, type HazmatHere } from "./here";
import { diaJornada, validadoNestaJornada } from "./jornada";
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

  const { evitar, descartadas } = await restricoesAplicaveis({ origem, destino, efetivo });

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

  const atualizada = await prisma.trip.update({
    where: { id: tripId },
    data: {
      status: "VALIDADA",
      alturaEfetiva: efetivo.alturaEfetiva,
      larguraEfetiva: efetivo.larguraEfetiva,
      compEfetivo: efetivo.compEfetivo,
      pesoEfetivo: efetivo.pesoEfetivo,
      provider: "here",
      routeHash: rota.routeHash,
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
            routeHash: rota.routeHash,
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
  };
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
