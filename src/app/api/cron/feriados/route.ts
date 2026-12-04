import { NextResponse } from "next/server";
import { sincronizarFeriados } from "@/lib/sync-feriados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Cron mensal: mantém o calendário de feriados sempre com 5 anos à frente.
 *
 * Mensal e não anual de propósito: cron anual que falha deixa o calendário
 * vencido por um ano inteiro, e a Vercel não faz retry. Mensal e idempotente
 * se autocorrige na execução seguinte.
 *
 * A Vercel envia Authorization: Bearer $CRON_SECRET em toda chamada.
 */
export async function GET(req: Request) {
  const esperado = process.env.CRON_SECRET;
  if (!esperado) {
    return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 500 });
  }
  if (req.headers.get("authorization") !== `Bearer ${esperado}`) {
    return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  }

  try {
    const r = await sincronizarFeriados();
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
