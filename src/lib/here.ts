import crypto from "node:crypto";
import type { Efetivo } from "./dimensions";

const HERE_BASE = "https://router.hereapi.com/v8/routes";

export type AvoidArea = {
  id: string;
  tipo: string;
  descricao: string;
  // bounding box no formato da HERE: west,south,east,north
  bbox: { west: number; south: number; east: number; north: number };
};

export type HazmatHere =
  | "explosive" | "gas" | "flammable" | "combustible" | "organic"
  | "poison" | "radioactive" | "corrosive" | "other";

export type Manobra = {
  /** Código da HERE: depart, turn, arrive, etc. */
  acao: string;
  instrucao: string;
  distanciaM: number;
  duracaoS: number;
};

export type RotaResultado = {
  polyline: string;
  distanciaM: number;
  duracaoS: number;
  avisos: Array<{ code: string; title: string; severity: string }>;
  manobras: Manobra[];
  routeHash: string;
  restricoesEvitadas: string[];
};

/**
 * Calcula rota de caminhão na HERE, injetando nossa camada de restrições
 * via avoid[areas]. É assim que a configuração do veículo entra "em cima"
 * do mapa pronto, sem construir motor de rotas.
 */
export async function calcularRota(params: {
  origem: { lat: number; lng: number };
  destino: { lat: number; lng: number };
  waypoints?: Array<{ lat: number; lng: number }>;
  efetivo: Efetivo;
  eixos: number;
  hazmat?: HazmatHere | null;
  evitar?: AvoidArea[];
  evitarPedagio?: boolean;
  partida?: Date;
}): Promise<RotaResultado> {
  const apiKey = process.env.HERE_API_KEY;
  if (!apiKey) throw new Error("HERE_API_KEY ausente");

  const { origem, destino, efetivo, evitar = [] } = params;

  const q = new URLSearchParams({
    transportMode: "truck",
    origin: `${origem.lat},${origem.lng}`,
    destination: `${destino.lat},${destino.lng}`,
    return: "polyline,summary,actions,instructions,tolls",
    spans: "notices,truckAttributes",
    departureTime: params.partida?.toISOString() ?? "any",
    // HERE espera cm, kg
    "truck[height]": String(Math.round(efetivo.alturaEfetiva * 100)),
    "truck[width]": String(Math.round(efetivo.larguraEfetiva * 100)),
    "truck[length]": String(Math.round(efetivo.compEfetivo * 100)),
    "truck[grossWeight]": String(efetivo.pesoEfetivo),
    "truck[axleCount]": String(params.eixos),
    apiKey,
  });

  for (const w of params.waypoints ?? []) q.append("via", `${w.lat},${w.lng}`);
  if (params.hazmat) q.set("truck[shippedHazardousGoods]", params.hazmat);

  // Nossa camada entra aqui: bboxes a evitar (limite da HERE: 20)
  const areas = evitar
    .slice(0, 20)
    .map((a) => `bbox:${a.bbox.west},${a.bbox.south},${a.bbox.east},${a.bbox.north}`)
    .join("|");
  if (areas) q.set("avoid[areas]", areas);

  const features: string[] = [];
  if (params.evitarPedagio) features.push("tollRoad:-3");
  if (features.length) q.set("avoid[features]", features.join(","));

  const url = `${HERE_BASE}?${q}`;
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`HERE ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = await res.json();

  const rota = data.routes?.[0];
  if (!rota) throw new Error("HERE não retornou rota viável para este conjunto");

  const sections = rota.sections ?? [];
  const avisos = sections.flatMap((s: any) =>
    (s.notices ?? []).map((n: any) => ({
      code: n.code,
      title: n.title ?? n.code,
      severity: n.severity ?? "info",
    }))
  );

  // Já vêm na resposta (pedidas em `return`). Descartá-las era jogar fora
  // informação paga: sem elas o motorista vê distância, não caminho.
  const manobras: Manobra[] = sections.flatMap((s: any) =>
    (s.actions ?? []).map((a: any) => ({
      acao: a.action ?? "desconhecida",
      instrucao: a.instruction ?? "",
      distanciaM: a.length ?? 0,
      duracaoS: a.duration ?? 0,
    }))
  );

  return {
    polyline: sections.map((s: any) => s.polyline).join("|"),
    distanciaM: sections.reduce((a: number, s: any) => a + (s.summary?.length ?? 0), 0),
    duracaoS: sections.reduce((a: number, s: any) => a + (s.summary?.duration ?? 0), 0),
    avisos,
    manobras,
    routeHash: hash({ q: q.toString().replace(apiKey, ""), rota }),
    restricoesEvitadas: evitar.map((a) => a.id),
  };
}

const hash = (o: unknown) =>
  crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex").slice(0, 32);
