"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import "leaflet/dist/leaflet.css";
import { decodificarSecoes, type Ponto } from "@/lib/flexpolyline";
import { distanciaM, projetarNaRota } from "@/lib/geo";

type Manobra = { acao: string; instrucao: string; distanciaM: number; duracaoS: number };

type TripInicial = {
  id: string;
  driverId: string;
  status: string;
  origemLabel: string;
  destinoLabel: string;
  destinoLat: number;
  destinoLng: number;
  routePolyline: string | null;
  manobras: Manobra[];
  distanciaM: number | null;
  duracaoS: number | null;
};

const ICONES: Record<string, string> = {
  depart: "↑",
  arrive: "■",
  continue: "↑",
  straight: "↑",
  turn: "↱",
  uTurn: "↩",
  rampLeft: "↖",
  rampRight: "↗",
  exit: "↗",
  merge: "⤵",
  roundaboutEnter: "↻",
  roundaboutExit: "↱",
  ferry: "~",
};
const icone = (acao: string) => ICONES[acao] ?? "➔";

const fmtKm = (m: number) => (m / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " km";
const fmtM = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : fmtKm(m));
const fmtMin = (s: number) => {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
};

/** Ponto ao longo da rota decodificada a `alvoM` metros do início — usado pela simulação. */
function pontoNaDistancia(pontos: Ponto[], alvoM: number): Ponto | null {
  if (!pontos.length) return null;
  let acumulado = 0;
  for (let i = 0; i < pontos.length - 1; i++) {
    const d = distanciaM(pontos[i], pontos[i + 1]);
    if (acumulado + d >= alvoM) {
      const t = d === 0 ? 0 : (alvoM - acumulado) / d;
      return {
        lat: pontos[i].lat + (pontos[i + 1].lat - pontos[i].lat) * t,
        lng: pontos[i].lng + (pontos[i + 1].lng - pontos[i].lng) * t,
      };
    }
    acumulado += d;
  }
  return pontos[pontos.length - 1];
}

const VELOCIDADE_SIMULACAO_MS = 15; // ~54 km/h

/** Rumo (0–360°, 0 = norte) de A para B — gira a seta igual Maps/Waze. */
function calcularRumo(a: Ponto, b: Ponto): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(b.lng - a.lng);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const y = Math.sin(dLng) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Seta de direção — div icon do Leaflet, girada por CSS conforme o rumo. */
function htmlSeta(rumoGraus: number): string {
  return `<div style="width:0;height:0;margin:5px;border-left:10px solid transparent;border-right:10px solid transparent;border-bottom:24px solid var(--ok, #3ecf8e);filter:drop-shadow(0 1px 3px rgba(0,0,0,.6));transform:rotate(${rumoGraus}deg);transform-origin:50% 60%;"></div>`;
}

export default function ModoDirecao({ trip }: { trip: TripInicial }) {
  const autoSimular = useSearchParams().get("simular") === "1";

  const [status, setStatus] = useState(trip.status);
  const [polyline, setPolyline] = useState(trip.routePolyline ?? "");
  const [manobras, setManobras] = useState<Manobra[]>(trip.manobras);
  const [rotaBase, setRotaBase] = useState({
    distanciaM: trip.distanciaM ?? 0,
    duracaoS: trip.duracaoS ?? 0,
  });

  const [distanciaRestanteM, setDistanciaRestanteM] = useState(trip.distanciaM ?? 0);
  const [proxima, setProxima] = useState<{ acao: string; instrucao: string; distanciaRestanteM: number } | null>(
    manobras[0] ? { acao: manobras[0].acao, instrucao: manobras[0].instrucao, distanciaRestanteM: manobras[0].distanciaM } : null
  );
  const [chegou, setChegou] = useState(false);

  const [simulando, setSimulando] = useState(false);
  const [seguindoCamera, setSeguindoCamera] = useState(true);
  /** "rumo": mapa gira e o veículo sempre aponta pra cima (Maps/Waze). "norte": mapa fixo, só a seta gira. */
  const [modoCamera, setModoCamera] = useState<"rumo" | "norte">("rumo");
  const [rumoAtual, setRumoAtual] = useState(0);
  // Lado do quadrado que cobre a área visível em qualquer ângulo: a área do
  // mapa é bem mais larga que alta, então um percentual fixo não bastava —
  // só a diagonal garante cobertura pra toda rotação, não só 45°.
  const [rotorPx, setRotorPx] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const divMapa = useRef<HTMLDivElement>(null);
  const mapaRef = useRef<any>(null);
  const marcadorRef = useRef<any>(null);
  const tracoRestanteRef = useRef<any>(null);
  const tracoPercorridoRef = useRef<any>(null);
  const LRef = useRef<any>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const simIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const simDistRef = useRef(0);
  const pontosRotaRef = useRef<Ponto[]>([]);
  const posAnteriorRef = useRef<Ponto | null>(null);
  const indiceSegmentoRef = useRef<number | undefined>(undefined);
  const rumoRef = useRef(0);
  const desvioForcadoRef = useRef(false);
  const ultimoEnvioRef = useRef<{ lat: number; lng: number; t: number } | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const avisarToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  // Decodifica a rota atual sempre que ela muda (inicial ou recalculada).
  useEffect(() => {
    pontosRotaRef.current = polyline ? decodificarSecoes(polyline) : [];
  }, [polyline]);

  // Cria o mapa quando a div existir. Ela só nasce ao entrar em EM_CURSO —
  // sem `status` nas deps o efeito roda uma vez contra uma div que ainda
  // não existe e nunca tenta de novo depois que ela aparece.
  useEffect(() => {
    if (!divMapa.current || mapaRef.current) return;
    let cancelado = false;

    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelado || !divMapa.current) return;
      LRef.current = L;

      const m = L.map(divMapa.current, { zoomControl: false, attributionControl: false }).setView(
        [trip.destinoLat, trip.destinoLng],
        13
      );
      mapaRef.current = m;

      // Sem controle de atribuição aqui: ele giraria junto com o mapa no modo
      // "rumo" e ficaria ilegível de cabeça pra baixo. Uma linha fixa fora do
      // contêiner que gira resolve.
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
      }).addTo(m);

      const pontos = pontosRotaRef.current;
      if (pontos.length) {
        tracoRestanteRef.current = L.polyline(
          pontos.map((p) => [p.lat, p.lng] as [number, number]),
          { color: "#e8ecf2", weight: 6, opacity: 0.95 }
        ).addTo(m);
        m.fitBounds(tracoRestanteRef.current.getBounds(), { padding: [28, 28] });
      }

      m.on("dragstart", () => setSeguindoCamera(false));

      // Mede a área VISÍVEL (o pai, que corta com overflow:hidden) pra saber
      // o lado do quadrado giratório — tem que ser a diagonal dela, não um
      // percentual fixo, senão sobra triângulo sem tile numa área bem mais
      // larga que alta. O layout (topo + balão de manobra) também só termina
      // de acomodar depois do primeiro paint, e no celular a barra de
      // endereço muda o tamanho de novo — por isso ResizeObserver, não só o
      // cálculo do mount.
      const pai = divMapa.current.parentElement;
      if (pai) {
        resizeObserverRef.current = new ResizeObserver((entries) => {
          const { width, height } = entries[0].contentRect;
          setRotorPx(Math.ceil(Math.sqrt(width * width + height * height)));
        });
        resizeObserverRef.current.observe(pai);
      }
    })();

    return () => {
      cancelado = true;
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      mapaRef.current?.remove?.();
      mapaRef.current = null;
    };
  }, [status]);

  // O contêiner do Leaflet só muda de tamanho de verdade depois que o React
  // aplica o `rotorPx` novo no DOM — por isso invalida numa passada separada,
  // garantida a rodar depois desse commit, em vez de dentro do observer.
  useEffect(() => {
    if (rotorPx) mapaRef.current?.invalidateSize();
  }, [rotorPx]);

  // Redesenha o traçado quando a rota é recalculada — a posição atual (não
  // mais no meio da rota antiga) volta a ser o início do trecho "restante".
  useEffect(() => {
    const L = LRef.current;
    const m = mapaRef.current;
    if (!L || !m) return;
    const pontos = pontosRotaRef.current;
    if (!pontos.length) return;

    indiceSegmentoRef.current = undefined;
    tracoPercorridoRef.current?.remove?.();
    tracoPercorridoRef.current = null;
    tracoRestanteRef.current?.remove?.();
    tracoRestanteRef.current = L.polyline(
      pontos.map((p: Ponto) => [p.lat, p.lng] as [number, number]),
      { color: "#e8ecf2", weight: 6, opacity: 0.95 }
    ).addTo(m);
  }, [polyline]);

  /**
   * Marcador (seta girada pro rumo atual) + traçado em duas cores: o trecho
   * já andado em cinza apagado atrás do veículo, o restante bem visível à
   * frente — é o detalhe que faz a tela lembrar Maps/Waze de verdade.
   */
  const atualizarMarcador = useCallback((p: { lat: number; lng: number }, rumoGraus: number) => {
    const L = LRef.current;
    const m = mapaRef.current;
    if (!L || !m) return;

    const iconeSeta = L.divIcon({ className: "", html: htmlSeta(rumoGraus), iconSize: [20, 20], iconAnchor: [10, 10] });
    if (!marcadorRef.current) {
      marcadorRef.current = L.marker([p.lat, p.lng], { icon: iconeSeta, zIndexOffset: 1000 }).addTo(m);
    } else {
      marcadorRef.current.setLatLng([p.lat, p.lng]);
      marcadorRef.current.setIcon(iconeSeta);
    }

    const pontos = pontosRotaRef.current;
    const projecao =
      pontos.length >= 2 ? projetarNaRota(pontos, p, indiceSegmentoRef.current) : null;
    if (projecao) {
      indiceSegmentoRef.current = projecao.indiceSegmento;
      const i = projecao.indiceSegmento;
      const percorrido = [...pontos.slice(0, i + 1), p];
      const restante = [p, ...pontos.slice(i + 1)];

      tracoPercorridoRef.current?.remove?.();
      tracoPercorridoRef.current = L.polyline(
        percorrido.map((pt) => [pt.lat, pt.lng] as [number, number]),
        { color: "#4a5568", weight: 6, opacity: 0.6 }
      ).addTo(m);

      tracoRestanteRef.current?.remove?.();
      tracoRestanteRef.current = L.polyline(
        restante.map((pt) => [pt.lat, pt.lng] as [number, number]),
        { color: "#e8ecf2", weight: 6, opacity: 0.95 }
      ).addTo(m);
    }

    setRumoAtual(rumoGraus);
    if (seguindoCamera) m.setView([p.lat, p.lng], Math.max(m.getZoom(), 17));
  }, [seguindoCamera]);

  /** Processa uma posição nova (real ou simulada): manda pro servidor e atualiza a tela. */
  const processarPosicao = useCallback(
    async (p: { lat: number; lng: number }, headingGraus?: number | null) => {
      const rumo =
        headingGraus != null && !Number.isNaN(headingGraus)
          ? headingGraus
          : posAnteriorRef.current
            ? calcularRumo(posAnteriorRef.current, p)
            : rumoRef.current;
      rumoRef.current = rumo;
      posAnteriorRef.current = p;

      atualizarMarcador(p, rumo);

      const ultimo = ultimoEnvioRef.current;
      const deveEnviar =
        !ultimo || distanciaM(ultimo, p) > 15 || Date.now() - ultimo.t > 6000;
      if (!deveEnviar) return;
      ultimoEnvioRef.current = { ...p, t: Date.now() };

      try {
        const r = await fetch(`/api/viagens/${trip.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ acao: "posicao", driverId: trip.driverId, lat: p.lat, lng: p.lng }),
        });
        const j = await r.json();
        if (!r.ok) throw new Error(typeof j.error === "string" ? j.error : "falha ao processar posição");

        if (j.recalculada) {
          setPolyline(j.trip.routePolyline ?? "");
          setManobras(j.manobras ?? []);
          setRotaBase({ distanciaM: j.distanciaRestanteM ?? 0, duracaoS: j.trip.duracaoS ?? 0 });
          setDistanciaRestanteM(j.distanciaRestanteM ?? 0);
          setProxima(
            j.manobras?.[0]
              ? { acao: j.manobras[0].acao, instrucao: j.manobras[0].instrucao, distanciaRestanteM: j.manobras[0].distanciaM }
              : null
          );
          avisarToast(`Rota recalculada — desvio de ${Math.round(j.distanciaAoTracoM)} m detectado`);
        } else {
          setDistanciaRestanteM(j.distanciaRestanteM ?? 0);
          setProxima(j.proximaManobra ?? null);
          setChegou(!!j.chegou);
        }
      } catch (e) {
        setErro(e instanceof Error ? e.message : "falha ao sincronizar posição");
      }
    },
    [atualizarMarcador, avisarToast, trip.id, trip.driverId]
  );

  /** Zoom out pra ver origem → destino inteiros, igual ao botão "overview" do Maps/Waze. */
  const verRotaInteira = useCallback(() => {
    const L = LRef.current;
    const m = mapaRef.current;
    if (!L || !m) return;
    setSeguindoCamera(false);
    const bounds = L.latLngBounds([]);
    if (tracoPercorridoRef.current) bounds.extend(tracoPercorridoRef.current.getBounds());
    if (tracoRestanteRef.current) bounds.extend(tracoRestanteRef.current.getBounds());
    if (bounds.isValid()) m.fitBounds(bounds, { padding: [32, 32] });
  }, []);

  const pararRastreio = useCallback(() => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simIntervalRef.current) {
      clearInterval(simIntervalRef.current);
      simIntervalRef.current = null;
    }
  }, []);

  const iniciarGps = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setErro("Este navegador não tem GPS disponível. Use o modo simulação abaixo.");
      return;
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) =>
        processarPosicao(
          { lat: pos.coords.latitude, lng: pos.coords.longitude },
          pos.coords.heading
        ),
      () => setErro("Permissão de localização negada. Use o modo simulação pra testar sem GPS real."),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  }, [processarPosicao]);

  const iniciarSimulacao = useCallback(() => {
    simDistRef.current = 0;
    simIntervalRef.current = setInterval(() => {
      const pontos = pontosRotaRef.current;
      if (!pontos.length) return;
      simDistRef.current += VELOCIDADE_SIMULACAO_MS;
      let p = pontoNaDistancia(pontos, simDistRef.current);
      if (!p) return;
      if (desvioForcadoRef.current) {
        p = { lat: p.lat + 0.0014, lng: p.lng + 0.0014 };
        desvioForcadoRef.current = false;
      }
      processarPosicao(p);
    }, 1000);
  }, [processarPosicao]);

  const trocarParaSimulacao = useCallback(() => {
    pararRastreio();
    setErro(null);
    setSimulando(true);
    iniciarSimulacao();
  }, [pararRastreio, iniciarSimulacao]);

  // Retoma o rastreio sozinho quando a página carrega já EM_CURSO — recarregar
  // no meio da viagem (tela trava, navegador atualiza) não pode deixar o
  // motorista preso numa tela "ao vivo" sem ninguém mandando posição.
  // `?simular=1` (atalho de teste da tela /viagem) pula a tela de partida e
  // já inicia em modo simulação.
  useEffect(() => {
    if (trip.status === "EM_CURSO") iniciarGps();
    else if (trip.status === "VALIDADA" && autoSimular) abrirViagem("simulacao");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function abrirViagem(modo: "gps" | "simulacao") {
    setOcupado(true);
    setErro(null);
    try {
      const r = await fetch(`/api/viagens/${trip.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ acao: "iniciar", driverId: trip.driverId }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(typeof j.error === "string" ? j.error : "falha ao iniciar viagem");
      setStatus("EM_CURSO");
      setSimulando(modo === "simulacao");
      if (modo === "gps") iniciarGps();
      else iniciarSimulacao();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao iniciar viagem");
    } finally {
      setOcupado(false);
    }
  }

  async function concluirViagem() {
    setOcupado(true);
    setErro(null);
    try {
      const r = await fetch(`/api/viagens/${trip.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ acao: "concluir", driverId: trip.driverId }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(typeof j.error === "string" ? j.error : "falha ao concluir viagem");
      pararRastreio();
      setStatus("CONCLUIDA");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "falha ao concluir viagem");
    } finally {
      setOcupado(false);
    }
  }

  useEffect(() => pararRastreio, [pararRastreio]);

  const duracaoRestanteEstimadoS =
    rotaBase.distanciaM > 0 ? rotaBase.duracaoS * (distanciaRestanteM / rotaBase.distanciaM) : 0;

  if (status !== "EM_CURSO" && status !== "CONCLUIDA") {
    return (
      <main className="direcao">
        <div className="partida">
          <div className="brand">
            <span className="mark">G</span> Gabarito
          </div>
          <h1 style={{ fontSize: 26, margin: "10px 0 0" }}>Modo direção</h1>
          <div className="resumo">
            <b>{trip.origemLabel}</b>
            <span>até</span>
            <b>{trip.destinoLabel}</b>
            <span>
              {fmtKm(trip.distanciaM ?? 0)} · {fmtMin(trip.duracaoS ?? 0)}
            </span>
          </div>
          {erro && <div className="alert erro">{erro}</div>}
          <button className="btn grande" onClick={() => abrirViagem("gps")} disabled={ocupado}>
            Iniciar viagem (GPS do dispositivo)
          </button>
          <div className="teste">
            Sem GPS à mão (testando no computador)? Simula o trajeto sozinho.
            <button className="btn fantasma" onClick={() => abrirViagem("simulacao")} disabled={ocupado}>
              Iniciar em modo simulação
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (status === "CONCLUIDA") {
    return (
      <main className="direcao">
        <div className="fim">
          <div className="brand" style={{ justifySelf: "center" }}>
            <span className="mark">G</span> Gabarito
          </div>
          <h1 style={{ fontSize: 26 }}>Viagem concluída</h1>
          <p className="lede" style={{ margin: "0 auto" }}>
            {trip.origemLabel} → {trip.destinoLabel}
          </p>
          <a className="btn grande" href={`/viagem/${trip.id}/folha`} style={{ textAlign: "center", textDecoration: "none" }}>
            Abrir folha de viagem
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className="direcao">
      {toast && <div className="toast">{toast}</div>}

      <div className="topo">
        <div className="stat">
          <span>Restante</span>
          <b>{fmtKm(distanciaRestanteM)}</b>
        </div>
        <div className="stat">
          <span>Chegada em</span>
          <b>{fmtMin(duracaoRestanteEstimadoS)}</b>
        </div>
        <button className="btn fantasma" onClick={concluirViagem} disabled={ocupado}>
          {chegou ? "Finalizar viagem" : "Encerrar"}
        </button>
      </div>

      <div className="mapa-livre">
        <div
          ref={divMapa}
          className="mapa-rotor"
          style={{
            width: rotorPx ? `${rotorPx}px` : "180%",
            height: rotorPx ? `${rotorPx}px` : "180%",
            transform: `translate(-50%, -50%) rotate(${modoCamera === "rumo" && seguindoCamera ? -rumoAtual : 0}deg)`,
          }}
        />
        <div className="atribuicao">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap
          </a>
        </div>
        <div className="controles-mapa">
          <button
            className="controle-mapa"
            onClick={verRotaInteira}
            aria-label="Ver rota inteira"
            title="Ver rota inteira"
          >
            ⛶
          </button>
          <button
            className="controle-mapa"
            onClick={() => setModoCamera((m) => (m === "rumo" ? "norte" : "rumo"))}
            aria-label="Trocar ângulo da câmera"
            title={modoCamera === "rumo" ? "Câmera: rumo do veículo (Maps/Waze)" : "Câmera: norte sempre pra cima"}
          >
            {modoCamera === "rumo" ? "⟲" : "N"}
          </button>
          {!seguindoCamera && (
            <button
              className="controle-mapa"
              onClick={() => setSeguindoCamera(true)}
              aria-label="Recentralizar no veículo"
            >
              ◎
            </button>
          )}
        </div>
      </div>

      {erro && (
        <div className="alert erro" style={{ margin: "0 18px", display: "grid", gap: 8 }}>
          {erro}
          {!simulando && (
            <button className="btn fantasma" onClick={trocarParaSimulacao}>
              Usar modo simulação
            </button>
          )}
        </div>
      )}

      {proxima && (
        <div className="instrucao">
          <div className="icone">{icone(proxima.acao)}</div>
          <div className="texto">
            <b>{proxima.instrucao}</b>
            <span>{fmtM(proxima.distanciaRestanteM)}</span>
          </div>
        </div>
      )}

      {simulando && (
        <div className="acoes-direcao">
          <button className="btn fantasma" onClick={() => (desvioForcadoRef.current = true)}>
            Simular desvio de rota
          </button>
        </div>
      )}
    </main>
  );
}
