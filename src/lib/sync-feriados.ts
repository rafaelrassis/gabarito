import { prisma } from "./prisma";
import { calendario, feriadosNacionais } from "./feriados";

export type ResultadoSync = {
  anos: number[];
  nacionaisApi: number;
  locais: number;
  fonteNacionais: "brasilapi" | "local";
  avisos: string[];
};

type FeriadoApi = { date: string; name: string; type: string };

async function buscarBrasilApi(ano: number): Promise<FeriadoApi[]> {
  const res = await fetch(`https://brasilapi.com.br/api/feriados/v1/${ano}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`BrasilAPI ${ano}: HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data) || data.length < 10) {
    throw new Error(`BrasilAPI ${ano}: resposta suspeita (${data?.length} itens)`);
  }
  return data;
}

/**
 * Sincroniza o calendário de feriados.
 *
 * Nacionais vêm da BrasilAPI quando ela responde; se falhar, cai no cálculo
 * local — nunca deixa o calendário vencer por indisponibilidade de terceiro.
 * Estaduais e municipais vêm sempre do cálculo local.
 *
 * Idempotente: upsert por chave. Rodar de novo não duplica nada.
 */
export async function sincronizarFeriados(
  anoInicio = new Date().getUTCFullYear(),
  anoFim = new Date().getUTCFullYear() + 5
): Promise<ResultadoSync> {
  const anos: number[] = [];
  for (let a = anoInicio; a <= anoFim; a++) anos.push(a);

  const avisos: string[] = [];
  let nacionaisApi = 0;
  let fonteNacionais: "brasilapi" | "local" = "brasilapi";

  for (const ano of anos) {
    try {
      const api = await buscarBrasilApi(ano);

      // Conferência: a Paixão de Cristo calculada aqui tem que existir na API.
      // Divergência significa mudança de formato — melhor não gravar.
      const paixao = feriadosNacionais(ano)
        .find((f) => f.nome === "Paixão de Cristo")!
        .data.toISOString()
        .slice(0, 10);

      if (!api.some((f) => f.date === paixao)) {
        throw new Error(`Paixão de Cristo (${paixao}) não consta na resposta`);
      }

      for (const f of api) {
        const chave = `${f.date}|NACIONAL|-|-`;
        await prisma.feriado.upsert({
          where: { chave },
          update: { nome: f.name, tipo: "FERIADO" },
          create: {
            chave,
            data: new Date(`${f.date}T00:00:00.000Z`),
            nome: f.name,
            abrangencia: "NACIONAL",
            tipo: "FERIADO",
            uf: null,
            municipio: null,
            normaLegal: "BrasilAPI",
            movel: false,
          },
        });
        nacionaisApi++;
      }
    } catch (e) {
      fonteNacionais = "local";
      avisos.push(`${ano}: BrasilAPI indisponível (${msg(e)}) — usando cálculo local`);
    }
  }

  // Locais: nacionais calculados (incluindo FACULTATIVO, que a API não traz)
  // mais estaduais e municipais. Upsert com update parcial para não sobrescrever
  // o nome que veio da API.
  const locais = calendario(anoInicio, anoFim);
  for (const f of locais) {
    await prisma.feriado.upsert({
      where: { chave: f.chave },
      update: { tipo: f.tipo, normaLegal: f.normaLegal },
      create: f,
    });
  }

  return { anos, nacionaisApi, locais: locais.length, fonteNacionais, avisos };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
