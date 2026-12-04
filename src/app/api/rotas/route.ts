import { NextResponse } from "next/server";
import { z } from "zod";
import {
  calcularEGravarRota,
  validarJornada,
  JornadaInvalidaError,
  AutoriaInvalidaError,
} from "@/lib/trip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CalcularSchema = z.object({ tripId: z.string().min(1) });

const ValidarSchema = z.object({
  tripId: z.string().min(1),
  driverId: z.string().min(1),
  checklist: z.record(z.union([z.boolean(), z.string()])),
});

/** POST /api/rotas — calcula e grava a rota da viagem */
export async function POST(req: Request) {
  const parsed = CalcularSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "tripId obrigatório" }, { status: 400 });
  }

  try {
    const r = await calcularEGravarRota(parsed.data.tripId);
    return NextResponse.json(r);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "erro ao calcular rota";
    // Validação pendente é conflito de estado, não erro do servidor.
    // Tipo de erro em vez de substring na mensagem: texto muda, contrato não.
    const status = e instanceof JornadaInvalidaError ? 409 : 422;
    return NextResponse.json({ error: msg }, { status });
  }
}

/** PUT /api/rotas — registra a validação diária do dimensionamento */
export async function PUT(req: Request) {
  const parsed = ValidarSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();

  try {
    const trip = await validarJornada({ ...parsed.data, ip });
    return NextResponse.json({ trip });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "erro ao validar jornada";
    if (e instanceof AutoriaInvalidaError) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (e instanceof JornadaInvalidaError) {
      return NextResponse.json({ error: msg }, { status: 404 });
    }
    return NextResponse.json({ error: msg }, { status: 422 });
  }
}
