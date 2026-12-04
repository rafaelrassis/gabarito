import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { CHECKLIST } from "@/lib/checklist";
import { diaJornada } from "@/lib/jornada";

export const dynamic = "force-dynamic";

/**
 * Folha de viagem imprimível — o artefato de auditoria.
 *
 * Em multa ou sinistro, o que defende a transportadora é poder mostrar quais
 * medidas foram usadas, quais restrições a rota contornou, o que o motorista
 * conferiu e quando. Tudo isto sai do snapshot do Trip, não de recálculo:
 * recalcular meses depois pode devolver outra rota, e aí a folha não prova
 * mais nada.
 *
 * As restrições que NÃO entraram no cálculo aparecem aqui também. Omitir
 * seria fabricar uma prova melhor do que a realidade.
 */

const m2 = (v: unknown) => Number(v).toFixed(2).replace(".", ",");
const kg = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("pt-BR")} kg`);

const dataHora = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Sao_Paulo",
      }).format(d)
    : "—";

const duracao = (s: number | null) => {
  if (s == null) return "—";
  const h = Math.floor(s / 3600);
  const min = Math.round((s % 3600) / 60);
  return h ? `${h} h ${min} min` : `${min} min`;
};

type Restricao = { id: string; tipo: string; descricao: string };
type Manobra = { acao: string; instrucao: string; distanciaM: number };

/** restricoesEvitadas mudou de formato: versão antiga era um array simples. */
function lerRestricoes(raw: unknown): {
  aplicadas: Restricao[];
  descartadas: Restricao[];
} {
  if (!raw) return { aplicadas: [], descartadas: [] };
  if (Array.isArray(raw)) return { aplicadas: raw as Restricao[], descartadas: [] };
  const o = raw as { aplicadas?: unknown; descartadas?: unknown };
  return {
    aplicadas: Array.isArray(o.aplicadas) ? (o.aplicadas as Restricao[]) : [],
    descartadas: Array.isArray(o.descartadas) ? (o.descartadas as Restricao[]) : [],
  };
}

export default async function Folha({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const trip = await prisma.trip.findUnique({
    where: { id },
    include: {
      driver: true,
      config: { include: { vehicle: true, implemento: true } },
      eventos: { orderBy: { ocorridoEm: "asc" } },
    },
  });

  if (!trip) notFound();

  const { aplicadas, descartadas } = lerRestricoes(trip.restricoesEvitadas);
  const manobras = (Array.isArray(trip.manobras) ? trip.manobras : []) as Manobra[];
  const avisos = (Array.isArray(trip.avisos) ? trip.avisos : []) as Array<{
    code?: string;
    title?: string;
    severity?: string;
  }>;

  const check = trip.checklist as {
    versao?: string;
    jornada?: string;
    respostas?: Record<string, boolean | string>;
  } | null;
  const respostas = check?.respostas ?? {};

  return (
    <main className="folha">
      <header>
        <div>
          <h1>Folha de viagem</h1>
          <p className="sub">
            Gabarito · emitida em {dataHora(new Date())} · jornada {check?.jornada ?? diaJornada(trip.createdAt)}
          </p>
        </div>
        <div className="id">
          <span>Viagem</span>
          <code>{trip.id}</code>
        </div>
      </header>

      {!trip.routeHash && (
        <p className="tarja">
          Rota ainda não calculada. Esta folha não serve como prova de roteirização.
        </p>
      )}

      {!!descartadas.length && (
        <p className="tarja grave">
          {descartadas.length} restrição(ões) violada(s) por este conjunto NÃO foram
          contornadas pela rota — ver seção “Restrições não contornadas”.
        </p>
      )}

      <section>
        <h2>Motorista e conjunto</h2>
        <dl>
          <div><dt>Motorista</dt><dd>{trip.driver.nome}</dd></div>
          <div><dt>CNH</dt><dd>{trip.driver.cnh} · cat. {trip.driver.cnhCategoria}</dd></div>
          <div><dt>Validade da CNH</dt><dd>{dataHora(trip.driver.cnhValidade).slice(0, 10)}</dd></div>
          <div><dt>Veículo</dt><dd>{trip.config.vehicle.placa} · {trip.config.vehicle.tipo}</dd></div>
          <div>
            <dt>Implemento</dt>
            <dd>
              {trip.config.implemento
                ? `${trip.config.implemento.tipo}${trip.config.implemento.identificacao ? ` · ${trip.config.implemento.identificacao}` : ""}`
                : "nenhum"}
            </dd>
          </div>
          <div><dt>Conjunto</dt><dd>{trip.config.apelido ?? "—"}</dd></div>
        </dl>
      </section>

      <section>
        <h2>Medidas usadas no cálculo</h2>
        <p className="nota">
          Snapshot do momento do cálculo. A dimensão de fábrica do veículo não entra
          aqui e nunca entrou na rota.
        </p>
        <table>
          <thead>
            <tr><th></th><th>Conjunto configurado</th><th>Efetivo na rota</th></tr>
          </thead>
          <tbody>
            <tr>
              <th>Altura</th>
              <td>{m2(trip.config.altura)} m</td>
              <td><b>{m2(trip.alturaEfetiva)} m</b></td>
            </tr>
            <tr>
              <th>Largura</th>
              <td>{m2(trip.config.largura)} m</td>
              <td><b>{m2(trip.larguraEfetiva)} m</b></td>
            </tr>
            <tr>
              <th>Comprimento</th>
              <td>{m2(trip.config.comprimento)} m</td>
              <td><b>{m2(trip.compEfetivo)} m</b></td>
            </tr>
            <tr>
              <th>Peso</th>
              <td>{kg(trip.config.pbt)}</td>
              <td><b>{kg(trip.pesoEfetivo)}</b></td>
            </tr>
            <tr>
              <th>Eixos</th>
              <td colSpan={2}>{trip.config.eixosTotal}</td>
            </tr>
          </tbody>
        </table>
        <dl>
          <div><dt>Origem da medida</dt><dd>{trip.config.origem}</dd></div>
          <div><dt>Vigência da config</dt><dd>desde {dataHora(trip.config.vigenciaInicio)}</dd></div>
          <div>
            <dt>Saliência da carga</dt>
            <dd>{trip.cargaSaliencia ? `${m2(trip.cargaSaliencia)} m` : "nenhuma declarada"}</dd>
          </div>
          <div><dt>Observação da medição</dt><dd>{trip.config.observacao ?? "—"}</dd></div>
        </dl>
      </section>

      <section>
        <h2>Carga e percurso</h2>
        <dl>
          <div><dt>Carga</dt><dd>{trip.cargaDescricao ?? "—"}</dd></div>
          <div><dt>Peso da carga</dt><dd>{kg(trip.cargaPeso)}</dd></div>
          <div><dt>Produto perigoso</dt><dd>{trip.hazmat}</dd></div>
          <div><dt>Origem</dt><dd>{trip.origemLabel}</dd></div>
          <div><dt>Destino</dt><dd>{trip.destinoLabel}</dd></div>
          <div>
            <dt>Distância</dt>
            <dd>
              {trip.distanciaM
                ? `${(trip.distanciaM / 1000).toFixed(1).replace(".", ",")} km`
                : "—"}
            </dd>
          </div>
          <div><dt>Duração estimada</dt><dd>{duracao(trip.duracaoS)}</dd></div>
          <div><dt>Motor de rotas</dt><dd>{trip.provider ?? "—"}</dd></div>
        </dl>
      </section>

      <section>
        <h2>Conferência do dimensionamento</h2>
        <dl>
          <div><dt>Validado em</dt><dd>{dataHora(trip.validadoEm)}</dd></div>
          <div><dt>Validado por</dt><dd>{trip.validadoPor ?? "—"}</dd></div>
          <div><dt>IP registrado</dt><dd>{trip.validacaoIp ?? "—"}</dd></div>
          <div><dt>Versão do checklist</dt><dd>{check?.versao ?? "—"}</dd></div>
        </dl>

        {check ? (
          <table className="check">
            <tbody>
              {CHECKLIST.map((i) => (
                <tr key={i.id}>
                  <td className="marca">{respostas[i.id] === true ? "SIM" : "—"}</td>
                  <td>{i.pergunta}</td>
                </tr>
              ))}
              {/* Respostas de versões anteriores do checklist, cujas perguntas
                  já não existem. Aparecem pelo id para a folha antiga não
                  perder informação. */}
              {Object.keys(respostas)
                .filter((k) => !CHECKLIST.some((i) => i.id === k))
                .map((k) => (
                  <tr key={k}>
                    <td className="marca">{respostas[k] === true ? "SIM" : String(respostas[k])}</td>
                    <td><i>{k} (pergunta de versão anterior)</i></td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <p className="nota">Checklist não respondido.</p>
        )}
      </section>

      <section>
        <h2>Restrições contornadas pela rota ({aplicadas.length})</h2>
        {aplicadas.length ? (
          <table>
            <tbody>
              {aplicadas.map((r) => (
                <tr key={r.id}>
                  <th>{r.tipo}</th>
                  <td>{r.descricao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="nota">
            Nenhuma restrição da camada foi violada por este conjunto no corredor.
          </p>
        )}
      </section>

      {!!descartadas.length && (
        <section className="grave">
          <h2>Restrições não contornadas ({descartadas.length})</h2>
          <p className="nota">
            O motor de rotas aceita no máximo 20 áreas de desvio por cálculo. Estas
            restrições são violadas por este conjunto e ficaram fora do desvio. A rota
            não as evita.
          </p>
          <table>
            <tbody>
              {descartadas.map((r) => (
                <tr key={r.id}>
                  <th>{r.tipo}</th>
                  <td>{r.descricao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {!!avisos.length && (
        <section>
          <h2>Avisos do cálculo</h2>
          <table>
            <tbody>
              {avisos.map((a, i) => (
                <tr key={i}>
                  <th>{a.severity ?? "—"}</th>
                  <td>{a.title ?? a.code ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {!!manobras.length && (
        <section className="quebra">
          <h2>Itinerário ({manobras.length} manobras)</h2>
          <ol>
            {manobras.map((mn, i) => (
              <li key={i}>
                {mn.instrucao || mn.acao}
                <span>
                  {mn.distanciaM >= 1000
                    ? ` ${(mn.distanciaM / 1000).toFixed(1).replace(".", ",")} km`
                    : ` ${mn.distanciaM} m`}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <h2>Registro de eventos</h2>
        <table>
          <tbody>
            {trip.eventos.map((e: { id: string; tipo: string; ocorridoEm: Date }) => (
              <tr key={e.id}>
                <th>{dataHora(e.ocorridoEm)}</th>
                <td>{e.tipo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <footer>
        <div>
          <span>Hash da rota</span>
          <code>{trip.routeHash ?? "—"}</code>
          <p className="nota">
            Identifica o cálculo exato. Confere a folha contra o registro do sistema.
          </p>
        </div>
        <div className="assinaturas">
          <div><span>Motorista</span></div>
          <div><span>Responsável pela expedição</span></div>
        </div>
      </footer>
    </main>
  );
}
