"use client";

import { useState } from "react";
import { CHECKLIST, pendenciasChecklist, type RespostasChecklist } from "@/lib/checklist";
import MapaRota, { type Caixa } from "./MapaRota";

type Ponto = { label: string; lat: number; lng: number };

type Config = {
  id: string;
  apelido: string | null;
  altura: string;
  largura: string;
  comprimento: string;
  pbt: number;
  eixosTotal: number;
};

type Veiculo = {
  id: string;
  placa: string;
  tipo: string;
  configs: Config[];
};

type Aviso = { code: string; title: string; severity: string };

type Manobra = { acao: string; instrucao: string; distanciaM: number; duracaoS: number };

type Resultado = {
  trip: {
    id: string;
    routeHash: string | null;
    routePolyline: string | null;
    distanciaM: number | null;
    duracaoS: number | null;
  };
  avisos: Aviso[];
  manobras: Manobra[];
  restricoesEvitadas: Caixa[];
  restricoesDescartadas: Caixa[];
};

const HAZMAT = [
  "NENHUM", "EXPLOSIVO", "GAS", "INFLAMAVEL", "COMBUSTIVEL",
  "ORGANICO", "VENENO", "RADIOATIVO", "CORROSIVO", "OUTRO",
] as const;

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(",", ".")));

const duracao = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};

/** Busca de endereço via /api/geocode — o motorista não digita coordenada. */
function BuscaEndereco({
  rotulo,
  valor,
  onEscolher,
}: {
  rotulo: string;
  valor: Ponto | null;
  onEscolher: (p: Ponto | null) => void;
}) {
  const [q, setQ] = useState("");
  const [opcoes, setOpcoes] = useState<Array<Ponto & { municipio: string | null; uf: string | null }>>([]);
  const [buscando, setBuscando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function buscar() {
    if (q.trim().length < 3) return;
    setBuscando(true);
    setErro(null);
    try {
      const r = await fetch(`/api/geocode?q=${encodeURIComponent(q.trim())}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "falha na busca");
      setOpcoes(j.lugares ?? []);
      if (!j.lugares?.length) setErro("Nenhum endereço encontrado.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha na busca");
    } finally {
      setBuscando(false);
    }
  }

  if (valor) {
    return (
      <div className="escolhido">
        <span>{rotulo}</span>
        <b>{valor.label}</b>
        <em>
          {valor.lat.toFixed(5)}, {valor.lng.toFixed(5)}
        </em>
        <button className="link" onClick={() => { onEscolher(null); setOpcoes([]); }}>
          trocar
        </button>
      </div>
    );
  }

  return (
    <div className="busca">
      <label className="full" style={{ marginTop: 0 }}>
        {rotulo}
        <div className="row">
          <input
            className="inp"
            value={q}
            placeholder="Av. Paulista 1000, São Paulo"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && buscar()}
          />
          <button className="btn" onClick={buscar} disabled={buscando || q.trim().length < 3}>
            {buscando ? "..." : "Buscar"}
          </button>
        </div>
      </label>
      {erro && <div className="alert erro">{erro}</div>}
      {!!opcoes.length && (
        <div className="opts" style={{ marginTop: 10, gridTemplateColumns: "1fr" }}>
          {opcoes.map((o, i) => (
            <button
              key={`${o.lat},${o.lng},${i}`}
              className="opt"
              onClick={() => { onEscolher({ label: o.label, lat: o.lat, lng: o.lng }); setOpcoes([]); }}
            >
              <b>{o.label}</b>
              <span>
                {[o.municipio, o.uf].filter(Boolean).join(" · ")} — {o.lat.toFixed(4)},{" "}
                {o.lng.toFixed(4)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Viagem() {
  const [driverId, setDriverId] = useState("");
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [vehicleId, setVehicleId] = useState("");

  const [origem, setOrigem] = useState<Ponto | null>(null);
  const [destino, setDestino] = useState<Ponto | null>(null);

  const [cargaDescricao, setCargaDescricao] = useState("");
  const [cargaPeso, setCargaPeso] = useState("");
  const [cargaSaliencia, setCargaSaliencia] = useState("");
  const [hazmat, setHazmat] = useState<(typeof HAZMAT)[number]>("NENHUM");

  const [tripId, setTripId] = useState<string | null>(null);
  const [validada, setValidada] = useState(false);
  const [respostas, setRespostas] = useState<RespostasChecklist>({});
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const veiculo = veiculos.find((v) => v.id === vehicleId);
  const config = veiculo?.configs[0];
  const pendencias = pendenciasChecklist(respostas);

  async function chamar<T>(url: string, body: unknown, metodo = "POST"): Promise<T> {
    const r = await fetch(url, {
      method: metodo,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) {
      const e = j.error;
      throw new Error(
        typeof e === "string" ? e : Array.isArray(e) ? e.join("; ") : JSON.stringify(e)
      );
    }
    return j as T;
  }

  async function buscarVeiculos() {
    if (!driverId.trim()) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await fetch(`/api/veiculos?driverId=${encodeURIComponent(driverId.trim())}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "falha ao buscar");
      setVeiculos(j.veiculos ?? []);
      if (!j.veiculos?.length) setErro("Nenhum veículo vinculado a este motorista.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao buscar");
    } finally {
      setOcupado(false);
    }
  }

  async function abrirViagem() {
    if (!origem || !destino || !vehicleId) return;
    setOcupado(true);
    setErro(null);
    try {
      const j = await chamar<{ trip: { id: string } }>("/api/viagens", {
        driverId: driverId.trim(),
        vehicleId,
        origem,
        destino,
        cargaDescricao: cargaDescricao.trim() || undefined,
        cargaPeso: Number.isNaN(num(cargaPeso)) ? undefined : Math.round(num(cargaPeso)),
        cargaSaliencia: Number.isNaN(num(cargaSaliencia)) ? undefined : num(cargaSaliencia),
        hazmat,
      });
      setTripId(j.trip.id);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao abrir viagem");
    } finally {
      setOcupado(false);
    }
  }

  async function validar() {
    if (!tripId || pendencias.length) return;
    setOcupado(true);
    setErro(null);
    try {
      await chamar("/api/rotas", { tripId, driverId: driverId.trim(), checklist: respostas }, "PUT");
      setValidada(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao validar");
    } finally {
      setOcupado(false);
    }
  }

  async function calcular() {
    if (!tripId || !validada) return;
    setOcupado(true);
    setErro(null);
    try {
      const j = await chamar<Resultado>("/api/rotas", { tripId });
      setResultado(j);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao calcular rota");
    } finally {
      setOcupado(false);
    }
  }

  const criticos = resultado?.avisos.filter((a) => a.severity === "critical") ?? [];
  const outros = resultado?.avisos.filter((a) => a.severity !== "critical") ?? [];

  /**
   * Atalho de teste: usa o motorista "teste" (scripts/seed-teste.ts) e a mesma
   * viagem do handoff (Franco da Rocha → Praça da Sé, atravessa a ZMRC).
   * `simular = true` conclui o fluxo inteiro e já abre o modo direção rodando.
   */
  async function viagemDeTeste(simular: boolean) {
    setOcupado(true);
    setErro(null);
    try {
      const dId = "teste";
      const rv = await fetch(`/api/veiculos?driverId=${dId}`);
      const jv = await rv.json();
      if (!rv.ok) throw new Error(jv.error ?? "falha ao buscar veículo de teste");
      const veic = (jv.veiculos ?? []).find((v: Veiculo) => v.configs[0]);
      if (!veic) {
        throw new Error(
          "Veículo de teste não encontrado — rode scripts/seed-teste.ts no banco primeiro."
        );
      }

      const origemTeste = { label: "Franco da Rocha, SP, Brasil", lat: -23.3227, lng: -46.7253 };
      const destinoTeste = {
        label: "Praça da Sé, Sé, São Paulo - SP, 01016-040, Brasil",
        lat: -23.549,
        lng: -46.633,
      };

      setDriverId(dId);
      setVeiculos(jv.veiculos ?? []);
      setVehicleId(veic.id);
      setOrigem(origemTeste);
      setDestino(destinoTeste);
      setCargaPeso("15000");
      setCargaSaliencia("0");
      setCargaDescricao("teste automático");

      if (!simular) return;

      const jt = await chamar<{ trip: { id: string } }>("/api/viagens", {
        driverId: dId,
        vehicleId: veic.id,
        origem: origemTeste,
        destino: destinoTeste,
        cargaDescricao: "teste automático",
        cargaPeso: 15000,
        cargaSaliencia: 0,
        hazmat: "NENHUM",
      });
      setTripId(jt.trip.id);

      const respostasCompletas = Object.fromEntries(CHECKLIST.map((i) => [i.id, true]));
      setRespostas(respostasCompletas);
      await chamar("/api/rotas", { tripId: jt.trip.id, driverId: dId, checklist: respostasCompletas }, "PUT");
      setValidada(true);

      await chamar("/api/rotas", { tripId: jt.trip.id });

      window.location.href = `/viagem/${jt.trip.id}/direcao?simular=1`;
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha no atalho de teste");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <main className="wrap">
      <div className="brand">
        <span className="mark">G</span> Gabarito
      </div>

      <h1 style={{ fontSize: 30, margin: "28px 0 10px" }}>Viagem da jornada</h1>
      <p className="lede">
        Abrir a viagem, conferir o dimensionamento e calcular a rota. A rota não
        sai sem o checklist desta jornada assinado.
      </p>

      {!tripId && (
        <div className="teste">
          Atalho de teste — usa o motorista &quot;teste&quot; já cadastrado (Franco da Rocha → Praça da Sé).
          <div className="row">
            <button className="btn fantasma" onClick={() => viagemDeTeste(false)} disabled={ocupado}>
              Preencher viagem pronta
            </button>
            <button className="btn fantasma" onClick={() => viagemDeTeste(true)} disabled={ocupado}>
              {ocupado ? "Montando..." : "Simular viagem completa"}
            </button>
          </div>
        </div>
      )}

      <section className="sec">
        <h2>1 · Motorista</h2>
        <div className="row">
          <input
            className="inp"
            placeholder="driverId"
            value={driverId}
            disabled={!!tripId}
            onChange={(e) => setDriverId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && buscarVeiculos()}
          />
          <button className="btn" onClick={buscarVeiculos} disabled={ocupado || !!tripId}>
            Buscar
          </button>
        </div>
        <p className="hint">Provisório até existir sessão de motorista.</p>
      </section>

      {erro && <div className="alert erro">{erro}</div>}

      {!!veiculos.length && (
        <section className="sec">
          <h2>2 · Conjunto</h2>
          <div className="opts">
            {veiculos.map((v) => (
              <button
                key={v.id}
                className={`opt ${vehicleId === v.id ? "sel" : ""}`}
                disabled={!v.configs[0] || !!tripId}
                onClick={() => setVehicleId(v.id)}
              >
                <b>{v.placa}</b>
                <span>{v.tipo}</span>
                {v.configs[0] ? (
                  <span className="tag">
                    {v.configs[0].apelido ?? "conjunto ativo"} ·{" "}
                    {String(v.configs[0].altura).replace(".", ",")} m ·{" "}
                    {v.configs[0].pbt.toLocaleString("pt-BR")} kg ·{" "}
                    {v.configs[0].eixosTotal} eixos
                  </span>
                ) : (
                  <span className="tag" style={{ color: "var(--warn)" }}>
                    sem configuração ativa — configure em /configurar
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {config && (
        <>
          <section className="sec">
            <h2>3 · Origem e destino</h2>
            <BuscaEndereco rotulo="Origem" valor={origem} onEscolher={setOrigem} />
            <div style={{ height: 14 }} />
            <BuscaEndereco rotulo="Destino" valor={destino} onEscolher={setDestino} />
          </section>

          <section className="sec">
            <h2>4 · Carga do dia</h2>
            <div className="campos">
              <label>
                Peso da carga (kg)
                <input className="inp" inputMode="numeric" value={cargaPeso} disabled={!!tripId}
                  onChange={(e) => setCargaPeso(e.target.value)} placeholder="opcional" />
              </label>
              <label>
                Saliência acima do implemento (m)
                <input className="inp" inputMode="decimal" value={cargaSaliencia} disabled={!!tripId}
                  onChange={(e) => setCargaSaliencia(e.target.value)} placeholder="0" />
              </label>
              <label>
                Produto perigoso
                <select className="inp" value={hazmat} disabled={!!tripId}
                  onChange={(e) => setHazmat(e.target.value as (typeof HAZMAT)[number])}>
                  {HAZMAT.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="full">
              Descrição da carga
              <input className="inp" value={cargaDescricao} disabled={!!tripId}
                onChange={(e) => setCargaDescricao(e.target.value)} placeholder="bobina de aço, 2 unidades" />
            </label>
            {!!num(cargaSaliencia) && (
              <div className="alert aviso">
                A saliência soma na altura efetiva:{" "}
                {(Number(String(config.altura)) + num(cargaSaliencia)).toFixed(2).replace(".", ",")} m
                contra {String(config.altura).replace(".", ",")} m do conjunto vazio.
              </div>
            )}
          </section>

          {!tripId && (
            <div className="acoes">
              <button className="btn grande" onClick={abrirViagem}
                disabled={ocupado || !origem || !destino}>
                {ocupado ? "Abrindo..." : "Abrir viagem"}
              </button>
            </div>
          )}
        </>
      )}

      {tripId && (
        <section className="sec">
          <h2>5 · Checklist desta jornada</h2>
          {validada ? (
            <div className="alert ok">
              Dimensionamento validado nesta jornada. A validação vale só hoje.
            </div>
          ) : (
            <>
              <div className="opts" style={{ gridTemplateColumns: "1fr" }}>
                {CHECKLIST.map((i) => (
                  <button
                    key={i.id}
                    className={`opt check ${respostas[i.id] === true ? "sel" : ""}`}
                    onClick={() => setRespostas((r) => ({ ...r, [i.id]: r[i.id] !== true }))}
                  >
                    <b>
                      <span className="box">{respostas[i.id] === true ? "✓" : ""}</span>
                      {i.pergunta}
                      {!i.obrigatorio && <i className="opc">opcional</i>}
                    </b>
                    {i.ajuda && <span>{i.ajuda}</span>}
                  </button>
                ))}
              </div>
              <div className="acoes">
                <button className="btn grande" onClick={validar}
                  disabled={ocupado || !!pendencias.length}>
                  {pendencias.length
                    ? `Faltam ${pendencias.length} item(ns) obrigatório(s)`
                    : ocupado
                      ? "Validando..."
                      : "Validar dimensionamento"}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {validada && (
        <section className="sec">
          <h2>6 · Rota</h2>
          {!resultado ? (
            <div className="acoes" style={{ marginTop: 0 }}>
              <button className="btn grande" onClick={calcular} disabled={ocupado}>
                {ocupado ? "Calculando..." : "Calcular rota"}
              </button>
            </div>
          ) : (
            <>
              {criticos.map((a) => (
                <div key={a.code} className="alert erro">
                  <b>{a.code}</b>
                  <br />
                  {a.title}
                </div>
              ))}

              <div className="efetivo" style={{ marginTop: 14, gridTemplateColumns: "repeat(2, 1fr)" }}>
                <div>
                  <span>Distância</span>
                  <b>
                    {resultado.trip.distanciaM
                      ? `${(resultado.trip.distanciaM / 1000).toFixed(1).replace(".", ",")} km`
                      : "—"}
                  </b>
                </div>
                <div>
                  <span>Duração</span>
                  <b>{resultado.trip.duracaoS ? duracao(resultado.trip.duracaoS) : "—"}</b>
                </div>
              </div>

              {resultado.trip.routePolyline && (
                <>
                  <MapaRota
                    polyline={resultado.trip.routePolyline}
                    contornadas={resultado.restricoesEvitadas}
                    descartadas={resultado.restricoesDescartadas}
                  />
                  <p className="hint">
                    Amarelo: zona contornada pela rota. Vermelho tracejado: zona violada
                    que <strong>não</strong> entrou no cálculo — confira o trecho.
                  </p>
                </>
              )}

              <p className="hint">
                Hash da rota: <code>{resultado.trip.routeHash ?? "—"}</code> — é o que
                prova, em auditoria, qual cálculo o motorista seguiu.
              </p>

              <p className="folha-link" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <a className="btn grande" href={`/viagem/${resultado.trip.id}/direcao`}
                   style={{ textDecoration: "none", flex: "1 1 220px", textAlign: "center" }}>
                  Entrar no modo direção
                </a>
                <a className="btn fantasma" href={`/viagem/${resultado.trip.id}/folha`}
                   target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>
                  Abrir folha de viagem
                </a>
              </p>

              {!!resultado.manobras.length && (
                <>
                  <h2 style={{ marginTop: 32 }}>
                    Manobras ({resultado.manobras.length})
                  </h2>
                  <ol className="manobras">
                    {resultado.manobras.map((m, i) => (
                      <li key={i}>
                        <span>{m.instrucao || m.acao}</span>
                        <em>
                          {m.distanciaM >= 1000
                            ? `${(m.distanciaM / 1000).toFixed(1).replace(".", ",")} km`
                            : `${m.distanciaM} m`}
                        </em>
                      </li>
                    ))}
                  </ol>
                </>
              )}

              {!!resultado.restricoesEvitadas.length && (
                <>
                  <h2 style={{ marginTop: 32 }}>
                    Restrições contornadas ({resultado.restricoesEvitadas.length})
                  </h2>
                  <div className="opts" style={{ gridTemplateColumns: "1fr" }}>
                    {resultado.restricoesEvitadas.map((r) => (
                      <div key={r.id} className="opt">
                        <b>{r.tipo}</b>
                        <span>{r.descricao}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {!!resultado.restricoesDescartadas.length && (
                <>
                  <h2 style={{ marginTop: 32, color: "var(--warn)" }}>
                    Não entraram na rota ({resultado.restricoesDescartadas.length})
                  </h2>
                  <p className="hint" style={{ marginBottom: 10 }}>
                    A HERE aceita 20 áreas por rota. Estas restrições são violadas pelo
                    seu conjunto e <strong>não foram contornadas</strong> — confira o
                    trecho antes de sair.
                  </p>
                  <div className="opts" style={{ gridTemplateColumns: "1fr" }}>
                    {resultado.restricoesDescartadas.map((r) => (
                      <div key={r.id} className="opt" style={{ borderColor: "var(--warn)" }}>
                        <b>{r.tipo}</b>
                        <span>{r.descricao}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {!!outros.length && (
                <>
                  <h2 style={{ marginTop: 32 }}>Avisos da HERE</h2>
                  {outros.map((a, i) => (
                    <div key={`${a.code}-${i}`} className="alert aviso">
                      {a.title}
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </section>
      )}

      <p className="hint" style={{ marginTop: 40 }}>
        <a href="/configurar">Configurar o conjunto</a> · <a href="/">Início</a>
      </p>
    </main>
  );
}
