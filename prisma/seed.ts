/**
 * Seed das regras de restrição de São Paulo capital.
 *
 * IMPORTANTE: aqui entram apenas as REGRAS (horário, limites, norma legal).
 * A geometria vem do GeoSampa e é anexada depois por scripts/import-geosampa.ts.
 * Nenhuma coordenada é inventada: restrição sem geometria não é aplicada na rota
 * e aparece como pendência no /api/health.
 *
 * Confiança: 0-100. Só sobe para 90+ depois de conferência manual contra a
 * fonte oficial, preenchendo verificadoEm/verificadoPor.
 */
import { PrismaClient } from "@prisma/client";
import { calendario } from "../src/lib/feriados";

const prisma = new PrismaClient();

const SEG_A_SEX = [1, 2, 3, 4, 5];
const SABADO = [6];

const restricoes = [
  {
    chave: "sp-zmrc-dias-uteis",
    tipo: "ZMRC" as const,
    fonte: "CET_MUNICIPAL" as const,
    municipio: "São Paulo",
    uf: "SP",
    descricao:
      "ZMRC — Zona de Máxima Restrição de Circulação, dias úteis. Caminhão acima dos limites do VUC não circula sem AETC.",
    normaLegal: "Decreto Municipal nº 51.701/2010",
    urlFonte: "https://www.cetsp.com.br/consultas/caminhoes/zmrc.aspx",
    diasSemana: SEG_A_SEX,
    horaInicio: "05:00",
    horaFim: "21:00",
    vigeEmFeriado: false,
    // Limites do VUC: divergência entre fontes (6,30 m no decreto de 2008;
    // 7,20 m e 7,50 m em fontes recentes). Deixado nulo de propósito —
    // preencher só após conferir o texto vigente na CET.
    comprimentoMax: null,
    pesoMaxKg: null,
    confianca: 60,
  },
  {
    chave: "sp-zmrc-sabado",
    tipo: "ZMRC" as const,
    fonte: "CET_MUNICIPAL" as const,
    municipio: "São Paulo",
    uf: "SP",
    descricao: "ZMRC — sábado. Domingo e feriado são livres.",
    normaLegal: "Decreto Municipal nº 51.701/2010",
    urlFonte: "https://www.cetsp.com.br/consultas/caminhoes/zmrc.aspx",
    diasSemana: SABADO,
    horaInicio: "10:00",
    horaFim: "14:00",
    vigeEmFeriado: false,
    comprimentoMax: null,
    pesoMaxKg: null,
    confianca: 60,
  },
  {
    chave: "sp-zerc",
    tipo: "VIA_PROIBIDA" as const,
    fonte: "CET_MUNICIPAL" as const,
    municipio: "São Paulo",
    uf: "SP",
    descricao:
      "ZERC — Zona Especial de Restrição de Circulação. Proibição integral, 24h, todos os dias, inclusive feriado.",
    normaLegal: "Portaria DSV — verificar número vigente",
    urlFonte: "https://www.cetsp.com.br/consultas/caminhoes/zmrc.aspx",
    diasSemana: [],
    horaInicio: null,
    horaFim: null,
    // ZERC vale 24h todos os dias, inclusive feriado
    vigeEmFeriado: true,
    comprimentoMax: null,
    pesoMaxKg: null,
    confianca: 50,
  },
  {
    chave: "sp-rodizio-minianel",
    tipo: "ZER" as const,
    fonte: "CET_MUNICIPAL" as const,
    municipio: "São Paulo",
    uf: "SP",
    descricao:
      "Rodízio no mini anel viário, por final de placa, 07h-10h e 17h-20h. A regra depende da placa e é avaliada fora da camada geográfica.",
    normaLegal: "Decreto Municipal nº 37.085/1997 e alterações",
    urlFonte: "https://www.cetsp.com.br/consultas/rodizio-municipal.aspx",
    diasSemana: SEG_A_SEX,
    horaInicio: "07:00",
    horaFim: "20:00",
    vigeEmFeriado: false,
    comprimentoMax: null,
    pesoMaxKg: null,
    confianca: 55,
  },
];

async function main() {
  for (const r of restricoes) {
    const { chave, ...dados } = r;
    const existente = await prisma.restricao.findFirst({
      where: { municipio: dados.municipio, descricao: dados.descricao },
    });

    if (existente) {
      await prisma.restricao.update({ where: { id: existente.id }, data: dados });
      console.log(`atualizada  ${chave}`);
    } else {
      await prisma.restricao.create({ data: dados });
      console.log(`criada      ${chave}`);
    }
  }

  // Feriados: do ano passado ao +5, para cobrir planejamento futuro
  const anoAtual = new Date().getUTCFullYear();
  const feriados = calendario(anoAtual - 1, anoAtual + 5);

  for (const f of feriados) {
    await prisma.feriado.upsert({
      where: { chave: f.chave },
      update: { nome: f.nome, tipo: f.tipo, normaLegal: f.normaLegal },
      create: f,
    });
  }
  console.log(`\n${feriados.length} feriados carregados (${anoAtual - 1}-${anoAtual + 5})`);

  // geom é Unsupported("geometry"): Prisma não aceita filtro nele, só SQL.
  const [{ sem_geom: semGeom }] = await prisma.$queryRaw<Array<{ sem_geom: bigint }>>`
    SELECT count(*) AS sem_geom FROM "Restricao" WHERE ativa = true AND geom IS NULL
  `;
  console.log(`\n${semGeom} restrição(ões) sem geometria — não serão aplicadas na rota.`);
  console.log("Rode: npm run db:geosampa -- data/zmrc.geojson\n");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
