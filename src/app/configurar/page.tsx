"use client";

import { useEffect, useMemo, useState } from "react";
import { calcularEfetivo, validarConfig } from "@/lib/dimensions";

type Implemento = {
  id: string;
  tipo: string;
  identificacao: string | null;
  altura: string;
  largura: string;
  comprimento: string;
  tara: number;
  eixos: number;
};

type Config = {
  id: string;
  apelido: string | null;
  altura: string;
  largura: string;
  comprimento: string;
  pbt: number;
  eixosTotal: number;
  origem: string;
  vigenciaInicio: string;
};

type Veiculo = {
  id: string;
  placa: string;
  tipo: string;
  marca: string | null;
  modelo: string | null;
  eixos: number;
  manualAltura: string | null;
  manualLargura: string | null;
  manualComprimento: string | null;
  manualTara: number | null;
  manualPbt: number | null;
  implementos: Implemento[];
  configs: Config[];
};

const num = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(",", ".")));
const fmt = (v: string | number | null) =>
  v == null ? "—" : String(v).replace(".", ",");

export default function Configurar() {
  const [driverId, setDriverId] = useState("");
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState<string | null>(null);

  const [vehicleId, setVehicleId] = useState("");
  const [implementoId, setImplementoId] = useState("");
  const [apelido, setApelido] = useState("");
  const [altura, setAltura] = useState("");
  const [largura, setLargura] = useState("");
  const [comprimento, setComprimento] = useState("");
  const [pbt, setPbt] = useState("");
  const [eixosTotal, setEixosTotal] = useState("");
  const [saliencia, setSaliencia] = useState("");
  const [observacao, setObservacao] = useState("");

  const veiculo = veiculos.find((v) => v.id === vehicleId);
  const implemento = veiculo?.implementos.find((i) => i.id === implementoId);

  // Eixos é o único campo que o sistema pode somar sem inventar medida:
  // vem do cadastro, não de estimativa.
  useEffect(() => {
    if (!veiculo) return;
    const soma = veiculo.eixos + (implemento?.eixos ?? 0);
    setEixosTotal(String(soma));
  }, [vehicleId, implementoId, veiculo, implemento]);

  async function buscar() {
    if (!driverId.trim()) return;
    setCarregando(true);
    setErro(null);
    try {
      const r = await fetch(`/api/veiculos?driverId=${encodeURIComponent(driverId.trim())}`);
      const j = await r.json();
      if (!r.ok) throw new Error(typeof j.error === "string" ? j.error : "falha ao buscar");
      setVeiculos(j.veiculos ?? []);
      if (!j.veiculos?.length) setErro("Nenhum veículo vinculado a este motorista.");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao buscar");
    } finally {
      setCarregando(false);
    }
  }

  const efetivo = useMemo(() => {
    const a = num(altura), l = num(largura), c = num(comprimento), p = num(pbt);
    if ([a, l, c, p].some(Number.isNaN)) return null;
    return calcularEfetivo(
      { altura: a, largura: l, comprimento: c, pbt: p },
      { saliencia: Number.isNaN(num(saliencia)) ? 0 : num(saliencia) }
    );
  }, [altura, largura, comprimento, pbt, saliencia]);

  const problemas = efetivo ? validarConfig(efetivo) : [];
  const bloqueios = problemas.filter((p) => !p.startsWith("AVISO"));
  const avisos = problemas.filter((p) => p.startsWith("AVISO"));
  const pronto = !!efetivo && !bloqueios.length && !!vehicleId && !Number.isNaN(num(eixosTotal));

  async function salvar() {
    if (!pronto) return;
    setCarregando(true);
    setErro(null);
    setSalvo(null);
    try {
      const r = await fetch("/api/veiculos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vehicleId,
          implementoId: implementoId || undefined,
          apelido: apelido.trim() || undefined,
          altura: num(altura),
          largura: num(largura),
          comprimento: num(comprimento),
          pbt: Math.round(num(pbt)),
          eixosTotal: Math.round(num(eixosTotal)),
          // Quem digita a medida é o motorista. Não há caminho nesta tela que
          // grave MANUAL_FABRICANTE: dimensão de fábrica não vai pra rota.
          origem: "MEDIDO_MOTORISTA",
          observacao: observacao.trim() || undefined,
          createdBy: driverId.trim(),
        }),
      });
      const j = await r.json();
      if (!r.ok) {
        throw new Error(
          Array.isArray(j.error) ? j.error.join("; ") : JSON.stringify(j.error)
        );
      }
      setSalvo(j.config.id);
      await buscar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao salvar");
    } finally {
      setCarregando(false);
    }
  }

  return (
    <main className="wrap">
      <div className="brand">
        <span className="mark">G</span> Gabarito
      </div>

      <h1 style={{ fontSize: 30, margin: "28px 0 10px" }}>Configurar o conjunto</h1>
      <p className="lede">
        A medida que você digitar aqui é a que vai para a rota. A dimensão de
        fábrica aparece só como referência — ela nunca entra no cálculo.
      </p>

      <section className="sec">
        <h2>Motorista</h2>
        <div className="row">
          <input
            className="inp"
            placeholder="driverId"
            value={driverId}
            onChange={(e) => setDriverId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && buscar()}
          />
          <button className="btn" onClick={buscar} disabled={carregando || !driverId.trim()}>
            {carregando ? "..." : "Buscar veículos"}
          </button>
        </div>
        <p className="hint">
          Sem autenticação ainda: este campo é provisório e será substituído pela
          sessão do motorista. Enquanto isso, qualquer driverId lista qualquer frota.
        </p>
      </section>

      {erro && <div className="alert erro">{erro}</div>}

      {!!veiculos.length && (
        <>
          <section className="sec">
            <h2>Veículo</h2>
            <div className="opts">
              {veiculos.map((v) => (
                <button
                  key={v.id}
                  className={`opt ${vehicleId === v.id ? "sel" : ""}`}
                  onClick={() => {
                    setVehicleId(v.id);
                    setImplementoId("");
                  }}
                >
                  <b>{v.placa}</b>
                  <span>
                    {v.tipo} · {v.eixos} eixos
                    {v.marca ? ` · ${v.marca} ${v.modelo ?? ""}` : ""}
                  </span>
                  {v.configs[0] && (
                    <span className="tag">
                      config ativa: {fmt(v.configs[0].altura)} m ·{" "}
                      {v.configs[0].pbt.toLocaleString("pt-BR")} kg
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>

          {veiculo && (
            <>
              <section className="sec">
                <h2>Implemento acoplado hoje</h2>
                <div className="opts">
                  <button
                    className={`opt ${implementoId === "" ? "sel" : ""}`}
                    onClick={() => setImplementoId("")}
                  >
                    <b>Nenhum</b>
                    <span>veículo rodando sem implemento</span>
                  </button>
                  {veiculo.implementos.map((i) => (
                    <button
                      key={i.id}
                      className={`opt ${implementoId === i.id ? "sel" : ""}`}
                      onClick={() => setImplementoId(i.id)}
                    >
                      <b>
                        {i.tipo}
                        {i.identificacao ? ` · ${i.identificacao}` : ""}
                      </b>
                      <span>
                        {fmt(i.altura)} × {fmt(i.largura)} × {fmt(i.comprimento)} m ·{" "}
                        {i.eixos} eixos · tara {i.tara.toLocaleString("pt-BR")} kg
                      </span>
                    </button>
                  ))}
                </div>
                {!veiculo.implementos.length && (
                  <p className="hint">Nenhum implemento cadastrado para este veículo.</p>
                )}
              </section>

              <section className="sec">
                <h2>Referência de fábrica (não vai pra rota)</h2>
                <div className="ref">
                  <span>Altura <b>{fmt(veiculo.manualAltura)} m</b></span>
                  <span>Largura <b>{fmt(veiculo.manualLargura)} m</b></span>
                  <span>Comprimento <b>{fmt(veiculo.manualComprimento)} m</b></span>
                  <span>PBT <b>{veiculo.manualPbt?.toLocaleString("pt-BR") ?? "—"} kg</b></span>
                </div>
                <p className="hint">
                  Os campos abaixo nascem vazios de propósito. Somar manual do cavalo
                  com manual do implemento daria um número plausível e errado — e um
                  número errado aqui vira rota por baixo de viaduto.
                </p>
              </section>

              <section className="sec">
                <h2>Medida real do conjunto montado</h2>
                <div className="campos">
                  <label>
                    Altura (m)
                    <input className="inp" inputMode="decimal" value={altura}
                      onChange={(e) => setAltura(e.target.value)} placeholder="4,20" />
                  </label>
                  <label>
                    Largura (m)
                    <input className="inp" inputMode="decimal" value={largura}
                      onChange={(e) => setLargura(e.target.value)} placeholder="2,60" />
                  </label>
                  <label>
                    Comprimento (m)
                    <input className="inp" inputMode="decimal" value={comprimento}
                      onChange={(e) => setComprimento(e.target.value)} placeholder="18,60" />
                  </label>
                  <label>
                    PBT carregado (kg)
                    <input className="inp" inputMode="numeric" value={pbt}
                      onChange={(e) => setPbt(e.target.value)} placeholder="48000" />
                  </label>
                  <label>
                    Eixos no total
                    <input className="inp" inputMode="numeric" value={eixosTotal}
                      onChange={(e) => setEixosTotal(e.target.value)} />
                  </label>
                  <label>
                    Saliência da carga (m)
                    <input className="inp" inputMode="decimal" value={saliencia}
                      onChange={(e) => setSaliencia(e.target.value)} placeholder="0" />
                  </label>
                </div>
                <label className="full">
                  Apelido do conjunto
                  <input className="inp" value={apelido} onChange={(e) => setApelido(e.target.value)}
                    placeholder="Cavalo + carreta sider 3 eixos" />
                </label>
                <label className="full">
                  Observação da medição
                  <input className="inp" value={observacao} onChange={(e) => setObservacao(e.target.value)}
                    placeholder="medido com trena no pátio, baú vazio" />
                </label>
              </section>

              <section className="sec">
                <h2>Dimensão efetiva</h2>
                {efetivo ? (
                  <div className="efetivo">
                    <div>
                      <span>Altura</span>
                      <b>{efetivo.alturaEfetiva.toFixed(2).replace(".", ",")} m</b>
                      {!!num(saliencia) && <em>inclui {fmt(saliencia)} m de saliência</em>}
                    </div>
                    <div>
                      <span>Largura</span>
                      <b>{efetivo.larguraEfetiva.toFixed(2).replace(".", ",")} m</b>
                    </div>
                    <div>
                      <span>Comprimento</span>
                      <b>{efetivo.compEfetivo.toFixed(2).replace(".", ",")} m</b>
                    </div>
                    <div>
                      <span>Peso</span>
                      <b>{efetivo.pesoEfetivo.toLocaleString("pt-BR")} kg</b>
                    </div>
                  </div>
                ) : (
                  <p className="hint">Preencha altura, largura, comprimento e PBT.</p>
                )}

                {bloqueios.map((b) => (
                  <div key={b} className="alert erro">{b}</div>
                ))}
                {avisos.map((a) => (
                  <div key={a} className="alert aviso">{a.replace("AVISO: ", "")}</div>
                ))}
              </section>

              <div className="acoes">
                <button className="btn grande" onClick={salvar} disabled={!pronto || carregando}>
                  {carregando ? "Salvando..." : "Salvar configuração do conjunto"}
                </button>
                {salvo && (
                  <div className="alert ok">
                    Configuração ativa. A anterior foi encerrada e fica no histórico.
                  </div>
                )}
              </div>

              <p className="hint" style={{ marginTop: 24 }}>
                Salvar a configuração não libera rota. A validação do dimensionamento
                é por jornada e acontece na abertura da viagem.
              </p>
            </>
          )}
        </>
      )}
    </main>
  );
}
