import crypto from "node:crypto";
import zonasRaw from "@/data/zonas-sp.json";
import type { AvoidArea } from "./here";

export type Zona = {
  id: string;
  nome: string;
  /** [west, south, east, north] — mesma ordem que a HERE espera em avoid[areas] */
  bbox: [number, number, number, number];
  fonte: string;
  verificadoEm: string;
  observacao?: string;
};

const zonas = zonasRaw as Zona[];

/** Limite duro da HERE Routing v8 para avoid[areas]. */
export const MAX_AVOID_AREAS = 20;

export type ZonasAplicaveis = {
  evitar: AvoidArea[];
  descartadas: AvoidArea[];
};

function paraAvoidArea(z: Zona): AvoidArea {
  const [west, south, east, north] = z.bbox;
  return { id: z.id, tipo: "ZONA_RESTRICAO", descricao: z.nome, bbox: { west, south, east, north } };
}

/**
 * Todo conjunto cadastrado no Gabarito é carga pesada: as zonas de SP valem
 * para todos, sem filtro por dimensão. Zona legal não muda de mês em mês —
 * ver seção 2 do CLAUDE.md sobre a simplificação de 2026-12-05.
 */
export function zonasAplicaveis(): ZonasAplicaveis {
  const todas = zonas.map(paraAvoidArea);
  return {
    evitar: todas.slice(0, MAX_AVOID_AREAS),
    descartadas: todas.slice(MAX_AVOID_AREAS),
  };
}

/** Zonas sem fonte citada não deveriam existir no arquivo — ver /api/health. */
export function zonasSemFonte(): Zona[] {
  return zonas.filter((z) => !z.fonte);
}

export function totalZonas(): number {
  return zonas.length;
}

/**
 * Hash do arquivo de zonas vigente — entra na composição do routeHash. A
 * prova em auditoria passa a dizer não só "o conjunto media X", mas
 * "as zonas vigentes eram essas" (o JSON está em git, reconstruível).
 */
export function hashZonas(): string {
  return crypto.createHash("sha256").update(JSON.stringify(zonas)).digest("hex").slice(0, 32);
}
