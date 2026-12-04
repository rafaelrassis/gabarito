/**
 * Importa os feriados NACIONAIS da BrasilAPI.
 *
 *   npm run db:brasilapi            # ano atual até +5
 *   npm run db:brasilapi -- 2027 2030
 *
 * Cobre só nacionais. Estaduais e municipais continuam em src/lib/feriados.ts,
 * porque a BrasilAPI não os expõe.
 *
 * Confere contra o cálculo local da Páscoa e aborta se divergir: se a API mudar
 * de formato ou vier incompleta, é melhor falhar do que gravar feriado errado.
 */
import { PrismaClient } from "@prisma/client";
import { feriadosNacionais } from "../src/lib/feriados";

const prisma = new PrismaClient();

type FeriadoApi = { date: string; name: string; type: string };

async function buscar(ano: number): Promise<FeriadoApi[]> {
  const res = await fetch(`https://brasilapi.com.br/api/feriados/v1/${ano}`);
  if (!res.ok) throw new Error(`BrasilAPI ${ano}: HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data) || data.length < 10) {
    throw new Error(`BrasilAPI ${ano}: resposta suspeita (${data?.length} itens)`);
  }
  return data;
}

async function main() {
  const [a, b] = process.argv.slice(2).map(Number);
  const inicio = a || new Date().getUTCFullYear();
  const fim = b || inicio + 5;

  let gravados = 0;

  for (let ano = inicio; ano <= fim; ano++) {
    const api = await buscar(ano);

    // Conferência: a Paixão de Cristo calculada aqui tem que existir na API
    const paixaoLocal = feriadosNacionais(ano)
      .find((f) => f.nome === "Paixão de Cristo")!
      .data.toISOString()
      .slice(0, 10);

    if (!api.some((f) => f.date === paixaoLocal)) {
      throw new Error(
        `${ano}: Paixão de Cristo calculada em ${paixaoLocal} não aparece na BrasilAPI. ` +
          `Divergência de cálculo — abortando para não gravar feriado errado.`
      );
    }

    for (const f of api) {
      const data = new Date(`${f.date}T00:00:00.000Z`);
      const chave = `${f.date}|NACIONAL|-|-`;

      await prisma.feriado.upsert({
        where: { chave },
        update: { nome: f.name, tipo: "FERIADO" },
        create: {
          chave,
          data,
          nome: f.name,
          abrangencia: "NACIONAL",
          tipo: "FERIADO",
          uf: null,
          municipio: null,
          normaLegal: "BrasilAPI",
          movel: false,
        },
      });
      gravados++;
    }

    console.log(`${ano}: ${api.length} feriados nacionais`);
  }

  console.log(`\n${gravados} registros gravados (${inicio}-${fim}).`);
  console.log("Estaduais e municipais: npm run db:seed");
}

main()
  .catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
