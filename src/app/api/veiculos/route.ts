import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { calcularEfetivo, validarConfig } from "@/lib/dimensions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ConfigSchema = z.object({
  vehicleId: z.string().min(1),
  implementoId: z.string().optional(),
  apelido: z.string().optional(),
  altura: z.number().positive(),
  largura: z.number().positive(),
  comprimento: z.number().positive(),
  pbt: z.number().int().positive(),
  eixosTotal: z.number().int().positive(),
  pesoPorEixo: z.number().int().positive().optional(),
  raioGiro: z.number().positive().optional(),
  origem: z
    .enum(["MANUAL_FABRICANTE", "MEDIDO_MOTORISTA", "MEDIDO_BALANCA", "ESTIMADO_FOTO", "IMPORTADO_TMS"])
    .default("MEDIDO_MOTORISTA"),
  fotoUrl: z.string().url().optional(),
  observacao: z.string().optional(),
  createdBy: z.string().optional(),
});

/** GET /api/veiculos?driverId= — veículos do motorista com a config ativa */
export async function GET(req: Request) {
  const driverId = new URL(req.url).searchParams.get("driverId");
  if (!driverId) return NextResponse.json({ error: "driverId obrigatório" }, { status: 400 });

  const vinculos = await prisma.driverVehicle.findMany({
    where: { driverId, OR: [{ ate: null }, { ate: { gte: new Date() } }] },
    include: {
      vehicle: {
        include: {
          implementos: true,
          configs: {
            where: { ativa: true },
            orderBy: { vigenciaInicio: "desc" },
            take: 1,
            include: { implemento: true },
          },
        },
      },
    },
  });

  type Vinculo = (typeof vinculos)[number];
  return NextResponse.json({ veiculos: vinculos.map((v: Vinculo) => v.vehicle) });
}

/**
 * POST /api/veiculos — cria nova configuração do conjunto.
 * Encerra a vigência da anterior em vez de sobrescrever: o histórico é a auditoria.
 */
export async function POST(req: Request) {
  const parsed = ConfigSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;

  const efetivo = calcularEfetivo(d);
  const problemas = validarConfig(efetivo);
  const bloqueios = problemas.filter((p) => !p.startsWith("AVISO"));
  if (bloqueios.length) {
    return NextResponse.json({ error: bloqueios }, { status: 422 });
  }

  const agora = new Date();

  // Array transaction: roda em sequência numa única transação e dispensa
  // o tipo TransactionClient (que só existe após prisma generate).
  const [, config] = await prisma.$transaction([
    prisma.vehicleConfig.updateMany({
      where: { vehicleId: d.vehicleId, ativa: true },
      data: { ativa: false, vigenciaFim: agora },
    }),
    prisma.vehicleConfig.create({
      data: {
        vehicleId: d.vehicleId,
        implementoId: d.implementoId,
        apelido: d.apelido,
        altura: d.altura,
        largura: d.largura,
        comprimento: d.comprimento,
        pbt: d.pbt,
        pesoPorEixo: d.pesoPorEixo,
        eixosTotal: d.eixosTotal,
        raioGiro: d.raioGiro,
        origem: d.origem,
        fotoUrl: d.fotoUrl,
        observacao: d.observacao,
        createdBy: d.createdBy,
        vigenciaInicio: agora,
        ativa: true,
      },
    }),
  ]);

  return NextResponse.json({ config, avisos: problemas.filter((p) => p.startsWith("AVISO")) }, { status: 201 });
}
