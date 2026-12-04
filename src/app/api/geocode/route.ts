import { NextResponse } from "next/server";
import { ipDe, limitar } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HERE_GEOCODE = "https://geocode.search.hereapi.com/v1/geocode";

// Cada chamada gasta cota da HERE. 30/min cobre um motorista digitando origem
// e destino com folga, e corta o laço que esgotaria a cota do projeto.
const LIMITE_POR_MINUTO = 30;

/**
 * GET /api/geocode?q=... — endereço para lat/lng, restrito ao Brasil.
 *
 * Existe para o motorista não digitar coordenada. A chave da HERE fica no
 * servidor: expor no cliente deixaria qualquer um consumir a cota do projeto.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim();
  if (!q || q.length < 3) {
    return NextResponse.json({ error: "q obrigatório (3+ caracteres)" }, { status: 400 });
  }

  // Limite antes da chamada externa: depois já teria custado a cota.
  const v = limitar({
    chave: `geocode:${ipDe(req)}`,
    limite: LIMITE_POR_MINUTO,
    janelaS: 60,
  });
  if (!v.permitido) {
    return NextResponse.json(
      { error: "Muitas buscas. Tente em alguns segundos." },
      { status: 429, headers: { "Retry-After": String(v.esperarS) } }
    );
  }

  const apiKey = process.env.HERE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "HERE_API_KEY ausente" }, { status: 503 });
  }

  const url = `${HERE_GEOCODE}?${new URLSearchParams({
    q,
    in: "countryCode:BRA",
    limit: "5",
    lang: "pt-BR",
    apiKey,
  })}`;

  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    return NextResponse.json(
      { error: `HERE geocode ${res.status}: ${body.slice(0, 200)}` },
      { status: 502 }
    );
  }

  const data = await res.json();

  type HereItem = {
    title: string;
    position?: { lat: number; lng: number };
    address?: { city?: string; state?: string };
    scoring?: { queryScore?: number };
  };

  const lugares = ((data.items ?? []) as HereItem[])
    .filter((i) => i.position)
    .map((i) => ({
      label: i.title,
      lat: i.position!.lat,
      lng: i.position!.lng,
      municipio: i.address?.city ?? null,
      uf: i.address?.state ?? null,
      // Score baixo costuma ser casamento por cidade quando se pediu rua.
      score: i.scoring?.queryScore ?? null,
    }));

  return NextResponse.json({ lugares });
}
