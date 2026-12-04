import { prisma } from "./prisma";
import { calcularEfetivo, validarConfig } from "./dimensions";
import { restricoesAplicaveis } from "./restrictions";
import { calcularRota, type HazmatHere } from "./here";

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

  if (!trip.validadoEm) {
    throw new Error("Dimensionamento não validado pelo motorista nesta jornada");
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

  const evitar = await restricoesAplicaveis({ origem, destino, efetivo });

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
      distanciaM: rota.distanciaM,
      duracaoS: rota.duracaoS,
      avisos: [...rota.avisos, ...problemas.filter((p) => p.startsWith("AVISO"))],
      restricoesEvitadas: rota.restricoesEvitadas,
      eventos: {
        create: {
          tipo: "ROTA_CALCULADA",
          payload: { routeHash: rota.routeHash, restricoes: evitar.length },
        },
      },
    },
  });

  return { trip: atualizada, restricoesEvitadas: evitar, avisos: rota.avisos };
}

/** Validação diária — sem isso a rota não calcula */
export async function validarJornada(params: {
  tripId: string;
  driverId: string;
  checklist: Record<string, boolean | string>;
  ip?: string;
}) {
  return prisma.trip.update({
    where: { id: params.tripId },
    data: {
      validadoEm: new Date(),
      validadoPor: params.driverId,
      validacaoIp: params.ip,
      checklist: params.checklist,
      status: "AGUARDANDO_VALIDACAO",
      eventos: { create: { tipo: "CHECKLIST_RESPONDIDO", payload: params.checklist } },
    },
  });
}
