import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { calcularEfetivo, validarConfig } from "@/lib/dimensions";
import { diaJornada, validadoNestaJornada } from "@/lib/jornada";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PontoSchema = z.object({
  label: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const ViagemSchema = z.object({
  driverId: z.string().min(1),
  vehicleId: z.string().min(1),
  origem: PontoSchema,
  destino: PontoSchema,
  waypoints: z.array(PontoSchema).max(10).optional(),
  cargaDescricao: z.string().optional(),
  cargaPeso: z.number().int().positive().optional(),
  // Saliência da carga acima do implemento — é o que muda a altura efetiva.
  cargaSaliencia: z.number().min(0).max(3).optional(),
  hazmat: z
    .enum([
      "NENHUM", "EXPLOSIVO", "GAS", "INFLAMAVEL", "COMBUSTIVEL",
      "ORGANICO", "VENENO", "RADIOATIVO", "CORROSIVO", "OUTRO",
    ])
    .default("NENHUM"),
});

/**
 * GET /api/viagens?driverId= — viagens da jornada de hoje, com o estado da
 * validação já resolvido para o fuso de operação (o cliente não recalcula isso).
 */
export async function GET(req: Request) {
  const driverId = new URL(req.url).searchParams.get("driverId");
  if (!driverId) {
    return NextResponse.json({ error: "driverId obrigatório" }, { status: 400 });
  }

  // Janela generosa: a jornada local pode começar antes do dia UTC.
  const desde = new Date(Date.now() - 36 * 3600 * 1000);

  const viagens = await prisma.trip.findMany({
    where: { driverId, createdAt: { gte: desde } },
    orderBy: { createdAt: "desc" },
    include: { config: { include: { vehicle: true, implemento: true } } },
  });

  type T = (typeof viagens)[number];
  return NextResponse.json({
    jornada: diaJornada(),
    viagens: viagens.map((t: T) => ({
      ...t,
      validadoNestaJornada: validadoNestaJornada(t.validadoEm),
    })),
  });
}

/**
 * POST /api/viagens — cria a viagem da jornada usando a config ATIVA do veículo.
 * Nasce em AGUARDANDO_VALIDACAO: a rota só calcula depois do PUT /api/rotas.
 */
export async function POST(req: Request) {
  const parsed = ViagemSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;

  // Mesma regra de autoria da validação: o motorista precisa estar vinculado
  // ao veículo, senão a prova de auditoria aponta para o conjunto errado.
  const vinculo = await prisma.driverVehicle.findUnique({
    where: { driverId_vehicleId: { driverId: d.driverId, vehicleId: d.vehicleId } },
  });
  if (!vinculo || (vinculo.ate && vinculo.ate < new Date())) {
    return NextResponse.json(
      { error: "Motorista não está vinculado a este veículo" },
      { status: 403 }
    );
  }

  const config = await prisma.vehicleConfig.findFirst({
    where: { vehicleId: d.vehicleId, ativa: true },
    orderBy: { vigenciaInicio: "desc" },
  });
  if (!config) {
    return NextResponse.json(
      {
        error:
          "Veículo sem configuração de conjunto ativa. Configure o conjunto antes de abrir a viagem.",
      },
      { status: 409 }
    );
  }

  const efetivo = calcularEfetivo(config, {
    peso: d.cargaPeso,
    saliencia: d.cargaSaliencia,
  });

  const problemas = validarConfig(efetivo);
  const bloqueios = problemas.filter((p) => !p.startsWith("AVISO"));
  if (bloqueios.length) {
    return NextResponse.json({ error: bloqueios }, { status: 422 });
  }

  const trip = await prisma.trip.create({
    data: {
      driverId: d.driverId,
      configId: config.id,
      status: "AGUARDANDO_VALIDACAO",
      origemLabel: d.origem.label,
      origemLat: d.origem.lat,
      origemLng: d.origem.lng,
      destinoLabel: d.destino.label,
      destinoLat: d.destino.lat,
      destinoLng: d.destino.lng,
      waypoints: d.waypoints ?? [],
      cargaDescricao: d.cargaDescricao,
      cargaPeso: d.cargaPeso,
      cargaSaliencia: d.cargaSaliencia,
      hazmat: d.hazmat,
      // Snapshot inicial. O definitivo é regravado no cálculo da rota.
      alturaEfetiva: efetivo.alturaEfetiva,
      larguraEfetiva: efetivo.larguraEfetiva,
      compEfetivo: efetivo.compEfetivo,
      pesoEfetivo: efetivo.pesoEfetivo,
      eventos: {
        create: {
          tipo: "CONFIG_SELECIONADA",
          payload: { configId: config.id, efetivo },
        },
      },
    },
  });

  return NextResponse.json(
    { trip, efetivo, avisos: problemas.filter((p) => p.startsWith("AVISO")) },
    { status: 201 }
  );
}
