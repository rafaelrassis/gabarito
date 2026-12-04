import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  iniciarViagem,
  concluirViagem,
  processarPosicao,
  JornadaInvalidaError,
  AutoriaInvalidaError,
} from "@/lib/trip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AcaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("iniciar"), driverId: z.string().min(1) }),
  z.object({ acao: z.literal("concluir"), driverId: z.string().min(1) }),
  z.object({
    acao: z.literal("posicao"),
    driverId: z.string().min(1),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
]);

function erro(e: unknown) {
  const msg = e instanceof Error ? e.message : "erro";
  if (e instanceof AutoriaInvalidaError) return NextResponse.json({ error: msg }, { status: 403 });
  if (e instanceof JornadaInvalidaError) return NextResponse.json({ error: msg }, { status: 409 });
  return NextResponse.json({ error: msg }, { status: 422 });
}

/** GET /api/viagens/[id] — estado da viagem para abrir o modo direção. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const trip = await prisma.trip.findUnique({ where: { id } });
  if (!trip) return NextResponse.json({ error: "Viagem não encontrada" }, { status: 404 });
  return NextResponse.json({ trip });
}

/**
 * PATCH /api/viagens/[id] — ações do modo direção: iniciar, posição (tick de
 * GPS, pode disparar recálculo por desvio) e concluir.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = AcaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;

  try {
    if (d.acao === "iniciar") {
      const trip = await iniciarViagem({ tripId: id, driverId: d.driverId });
      return NextResponse.json({ trip });
    }
    if (d.acao === "concluir") {
      const trip = await concluirViagem({ tripId: id, driverId: d.driverId });
      return NextResponse.json({ trip });
    }
    const r = await processarPosicao({ tripId: id, driverId: d.driverId, lat: d.lat, lng: d.lng });
    return NextResponse.json(r);
  } catch (e) {
    return erro(e);
  }
}
