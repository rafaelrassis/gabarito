import { prisma } from "./prisma";
import type { Efetivo } from "./dimensions";

export type AvoidArea = {
  id: string;
  tipo: string;
  descricao: string;
  // bounding box no formato da HERE: west,south,east,north
  bbox: { west: number; south: number; east: number; north: number };
};

/**
 * A HERE aceita no máximo 20 avoid[areas]. Acima disso alguma restrição
 * violada FICA DE FORA da rota. Separar explicitamente é obrigatório:
 * descartar em silêncio produziria rota "limpa" mentindo pro motorista.
 */
export type RestricoesCorredor = {
  evitar: AvoidArea[];
  descartadas: AvoidArea[];
};

/** Limite duro da HERE Routing v8 para avoid[areas]. */
export const MAX_AVOID_AREAS = 20;

/** Quantas restrições buscar antes de cortar — teto para não varrer o país. */
const TETO_CONSULTA = 60;

/**
 * Busca, na nossa camada PostGIS, as restrições que o conjunto VIOLA
 * dentro do corredor entre origem e destino.
 * Só devolve o que de fato bloqueia este veículo — não tudo que existe.
 */
export async function restricoesAplicaveis(params: {
  origem: { lat: number; lng: number };
  destino: { lat: number; lng: number };
  efetivo: Efetivo;
  quando?: Date;
  bufferKm?: number;
}): Promise<RestricoesCorredor> {
  const { origem, destino, efetivo } = params;
  const quando = params.quando ?? new Date();
  const bufferM = (params.bufferKm ?? 50) * 1000;

  const dia = quando.getDay();
  const hora = quando.toTimeString().slice(0, 5);

  const achadas = await prisma.$queryRaw<AvoidArea[]>`
    WITH corredor AS (
      SELECT ST_Buffer(
        ST_MakeLine(
          ST_SetSRID(ST_MakePoint(${origem.lng}, ${origem.lat}), 4326)::geography,
          ST_SetSRID(ST_MakePoint(${destino.lng}, ${destino.lat}), 4326)::geography
        ),
        ${bufferM}
      )::geometry AS g
    )
    SELECT
      r.id,
      r.tipo::text          AS tipo,
      r.descricao,
      json_build_object(
        'west',  ST_XMin(r.geom), 'south', ST_YMin(r.geom),
        'east',  ST_XMax(r.geom), 'north', ST_YMax(r.geom)
      ) AS bbox
    FROM "Restricao" r, corredor c
    WHERE r.ativa = true
      AND r.geom IS NOT NULL
      AND ST_Intersects(r.geom, c.g)
      -- vigência de calendário
      AND (r."vigenciaInicio" IS NULL OR r."vigenciaInicio" <= ${quando})
      AND (r."vigenciaFim"    IS NULL OR r."vigenciaFim"    >= ${quando})
      -- feriado libera ZMRC e VER; ZERC vige 24h e marca vigeEmFeriado = true.
      -- Ponto facultativo (Carnaval) não libera: só tipo = 'FERIADO' conta.
      AND (
        r."vigeEmFeriado" = true
        OR NOT EXISTS (
          SELECT 1 FROM "Feriado" f
           WHERE f.data = ${quando}::date
             AND f.tipo = 'FERIADO'
             AND (
                  f.abrangencia = 'NACIONAL'
               OR (f.abrangencia = 'ESTADUAL'  AND f.uf = r.uf)
               OR (f.abrangencia = 'MUNICIPAL' AND f.uf = r.uf AND f.municipio = r.municipio)
             )
        )
      )
      -- janela horária
      AND (cardinality(r."diasSemana") = 0 OR ${dia} = ANY(r."diasSemana"))
      AND (r."horaInicio" IS NULL OR r."horaFim" IS NULL OR ${hora} BETWEEN r."horaInicio" AND r."horaFim")
      -- só o que ESTE conjunto viola
      AND (
           (r."alturaMax"      IS NOT NULL AND ${efetivo.alturaEfetiva}  > r."alturaMax")
        OR (r."larguraMax"     IS NOT NULL AND ${efetivo.larguraEfetiva} > r."larguraMax")
        OR (r."comprimentoMax" IS NOT NULL AND ${efetivo.compEfetivo}    > r."comprimentoMax")
        OR (r."pesoMaxKg"      IS NOT NULL AND ${efetivo.pesoEfetivo}    > r."pesoMaxKg")
        OR (r.tipo IN ('VIA_PROIBIDA', 'ZMRC', 'ZER'))
      )
    -- Severidade antes de confiança: gálibo e peso destroem o veículo ou a ponte;
    -- ZMRC e rodízio geram multa. Ordenar por confiança descartaria um gálibo
    -- certo para caber uma zona administrativa duvidosa.
    ORDER BY
      CASE r.tipo
        WHEN 'GALIBO'             THEN 1
        WHEN 'PESO_MAXIMO'        THEN 2
        WHEN 'LARGURA_MAXIMA'     THEN 3
        WHEN 'COMPRIMENTO_MAXIMO' THEN 4
        WHEN 'HAZMAT_PROIBIDO'    THEN 5
        WHEN 'VIA_PROIBIDA'       THEN 6
        WHEN 'ZMRC'               THEN 7
        WHEN 'ZER'                THEN 8
        ELSE 9
      END,
      r.confianca DESC
    LIMIT ${TETO_CONSULTA}
  `;

  return {
    evitar: achadas.slice(0, MAX_AVOID_AREAS),
    descartadas: achadas.slice(MAX_AVOID_AREAS),
  };
}
