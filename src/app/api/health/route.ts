import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { totalZonas, zonasSemFonte } from "@/lib/zonas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Check = { ok: boolean; detalhe: string };

/**
 * GET /api/health        — banco, zonas de restrição, calendário
 * GET /api/health?deep=1 — inclui uma chamada real à HERE (consome 1 request)
 *
 * Existe porque config errada da chave da HERE não quebra o build: quebraria
 * silenciosamente na primeira viagem.
 */
export async function GET(req: Request) {
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  const checks: Record<string, Check> = {};

  // 1. Banco
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = { ok: true, detalhe: "conectado" };
  } catch (e) {
    checks.database = { ok: false, detalhe: msg(e) };
    return NextResponse.json({ ok: false, checks }, { status: 503 });
  }

  // 2. Zonas de restrição — bbox sem fonte citada não deveria estar no arquivo
  try {
    const total = totalZonas();
    const semFonte = zonasSemFonte();
    checks.zonas = {
      ok: semFonte.length === 0,
      detalhe:
        `${total} zona(s) carregada(s)` +
        (semFonte.length ? ` · ${semFonte.length} sem fonte (${semFonte.map((z) => z.id).join(", ")})` : ""),
    };
  } catch (e) {
    checks.zonas = { ok: false, detalhe: msg(e) };
  }

  // 3. Calendário de feriados — sem ele a rota bloqueia ZMRC em 25/12
  try {
    const ano = new Date().getUTCFullYear();
    const r = await prisma.$queryRaw<Array<{ total: bigint }>>`
      SELECT count(*) AS total FROM "Feriado"
       WHERE date_part('year', data) = ${ano} AND tipo = 'FERIADO'
    `;
    const total = Number(r[0]?.total ?? 0);
    checks.feriados = {
      // 9 nacionais fixos + Paixão + estaduais/municipais
      ok: total >= 10,
      detalhe: `${total} feriados em ${ano}` + (total < 10 ? " — rode npm run db:seed" : ""),
    };
  } catch (e) {
    checks.feriados = { ok: false, detalhe: msg(e) };
  }

  // 4. HERE
  if (!process.env.HERE_API_KEY) {
    checks.here = { ok: false, detalhe: "HERE_API_KEY ausente" };
  } else if (!deep) {
    checks.here = { ok: true, detalhe: "chave presente (use ?deep=1 para testar)" };
  } else {
    try {
      const q = new URLSearchParams({
        transportMode: "truck",
        origin: "-23.5505,-46.6333",
        destination: "-23.5629,-46.6544",
        return: "summary",
        "truck[height]": "440",
        "truck[grossWeight]": "23000",
        apiKey: process.env.HERE_API_KEY,
      });
      const res = await fetch(`https://router.hereapi.com/v8/routes?${q}`);
      checks.here = res.ok
        ? { ok: true, detalhe: "rota de teste calculada" }
        : { ok: false, detalhe: `HTTP ${res.status}` };
    } catch (e) {
      checks.here = { ok: false, detalhe: msg(e) };
    }
  }

  const ok = Object.values(checks).every((c) => c.ok);
  return NextResponse.json({ ok, checks }, { status: ok ? 200 : 503 });
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
