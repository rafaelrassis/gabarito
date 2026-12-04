import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Check = { ok: boolean; detalhe: string };

/**
 * GET /api/health        — banco, PostGIS, índice espacial, camada de restrições
 * GET /api/health?deep=1 — inclui uma chamada real à HERE (consome 1 request)
 *
 * Existe porque config errada de PostGIS ou de chave da HERE não quebra o build:
 * quebraria silenciosamente na primeira viagem.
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

  // 2. PostGIS — sem isso restricoesAplicaveis falha em runtime
  try {
    const r = await prisma.$queryRaw<Array<{ v: string }>>`SELECT PostGIS_Version() AS v`;
    checks.postgis = { ok: true, detalhe: r[0]?.v ?? "presente" };
  } catch {
    checks.postgis = {
      ok: false,
      detalhe: 'extensão ausente — rode: CREATE EXTENSION postgis; (Vercel Postgres não suporta, use Neon ou Supabase)',
    };
  }

  // 3. Índice GiST — sem ele a query de corredor faz full scan
  try {
    const r = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'Restricao' AND indexname = 'restricao_geom_gist'
    `;
    checks.indiceEspacial = r.length
      ? { ok: true, detalhe: "restricao_geom_gist" }
      : { ok: false, detalhe: "faltando — rode npm run db:postgis" };
  } catch (e) {
    checks.indiceEspacial = { ok: false, detalhe: msg(e) };
  }

  // 4. Camada de restrições — contagem e quantas têm geometria
  try {
    const r = await prisma.$queryRaw<Array<{ total: bigint; com_geom: bigint; verificadas: bigint }>>`
      SELECT
        count(*)                                               AS total,
        count(*) FILTER (WHERE geom IS NOT NULL)               AS com_geom,
        count(*) FILTER (WHERE "verificadoEm" IS NOT NULL)     AS verificadas
      FROM "Restricao" WHERE ativa = true
    `;
    const { total, com_geom, verificadas } = r[0] ?? { total: 0n, com_geom: 0n, verificadas: 0n };
    checks.restricoes = {
      // sem geometria a rota sai "limpa" e mente para o motorista
      ok: Number(com_geom) > 0,
      detalhe: `${total} ativas · ${com_geom} com geometria · ${verificadas} verificadas`,
    };
  } catch (e) {
    checks.restricoes = { ok: false, detalhe: msg(e) };
  }

  // 4b. Canário: as funções do PostGIS respondem nesta conexão?
  // O check 2 usa PostGIS_Version(), que existe mesmo com search_path torto em
  // alguns provedores. ST_Intersects é o que a rota realmente chama.
  try {
    await prisma.$queryRaw`
      SELECT ST_Intersects(
        ST_Buffer(ST_SetSRID(ST_MakePoint(-46.63, -23.55), 4326)::geography, 1000)::geometry,
        ST_SetSRID(ST_MakePoint(-46.64, -23.56), 4326)
      ) AS v
    `;
    checks.postgisAlcancavel = { ok: true, detalhe: "ST_Intersects responde" };
  } catch (e) {
    checks.postgisAlcancavel = {
      ok: false,
      // Este é o modo de falha perigoso: a query de corredor quebra e, se
      // alguém engolir a exceção, a rota sai sem restrição nenhuma.
      detalhe: `${msg(e)} — provável search_path sem o schema da extensão (Supabase usa "extensions"); rode npm run db:postgis`,
    };
  }

  // 4c. A camada morde? Conjunto grande de propósito contra as restrições que
  // têm geometria. Zero significa que nenhuma regra é violável por um caminhão
  // de 4,40 m × 2,60 m × 19 m e 50 t — na prática, geometria errada ou
  // reprojeção faltando. O sintoma dessa quebra é uma rota bem-sucedida.
  try {
    const r = await prisma.$queryRaw<Array<{ mordem: bigint }>>`
      SELECT count(*) AS mordem FROM "Restricao"
       WHERE ativa = true
         AND geom IS NOT NULL
         AND (
              ("alturaMax"      IS NOT NULL AND "alturaMax"      < 4.40)
           OR ("larguraMax"     IS NOT NULL AND "larguraMax"     < 2.60)
           OR ("comprimentoMax" IS NOT NULL AND "comprimentoMax" < 19.00)
           OR ("pesoMaxKg"      IS NOT NULL AND "pesoMaxKg"      < 50000)
           OR tipo IN ('VIA_PROIBIDA', 'ZMRC', 'ZER')
         )
    `;
    const mordem = Number(r[0]?.mordem ?? 0);
    checks.camadaEfetiva = {
      ok: mordem > 0,
      detalhe:
        `${mordem} restrições com geometria barram um conjunto 4,40×2,60×19 m / 50 t` +
        (mordem ? "" : " — camada inerte: confira a reprojeção para 4326 no import"),
    };
  } catch (e) {
    checks.camadaEfetiva = { ok: false, detalhe: msg(e) };
  }

  // 5. Calendário de feriados — sem ele a rota bloqueia ZMRC em 25/12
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

  // 6. HERE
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
