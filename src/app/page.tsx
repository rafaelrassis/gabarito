export default function Home() {
  return (
    <main className="wrap">
      <div className="brand">
        <span className="mark">G</span> Gabarito
      </div>

      <h1>O caminhão certo na rua certa.</h1>
      <p className="lede">
        Roteirização de cargas pesadas pela dimensão <strong>real</strong> do conjunto —
        não a do manual. Motor de rotas HERE, camada própria de restrições urbanas
        brasileiras e validação diária do dimensionamento pelo motorista.
      </p>

      <p className="row" style={{ marginTop: 22 }}>
        <a className="btn" href="/viagem" style={{ textDecoration: "none" }}>
          Abrir viagem
        </a>
        <a className="btn fantasma" href="/configurar" style={{ textDecoration: "none" }}>
          Configurar o conjunto
        </a>
      </p>

      <div className="grid">
        <div className="card">
          <h3>Dimensão real</h3>
          <p>
            Cavalo, implemento e saliência da carga somados por viagem. A medida de
            fábrica fica como referência e nunca entra no cálculo da rota.
          </p>
        </div>
        <div className="card">
          <h3>Restrição brasileira</h3>
          <p>
            ZMRC, rodízio, gálibo e via proibida em PostGIS, com vigência horária,
            norma legal e nível de confiança — injetados na rota.
          </p>
        </div>
        <div className="card">
          <h3>Prova em auditoria</h3>
          <p>
            Cada viagem guarda o snapshot imutável das medidas usadas e o hash da rota.
            Defesa concreta em multa ou sinistro.
          </p>
        </div>
      </div>

      <section className="sec">
        <h2>Modelo</h2>
        <pre>
          <code>{`Driver n──n Vehicle 1──n VehicleConfig 1──n Trip 1──n TripEvento
                   1──n Implemento ─┘

Restricao (PostGIS) ──> avoid[areas] na HERE Routing v8`}</code>
        </pre>
      </section>

      <section className="sec">
        <h2>Fluxo de uma jornada</h2>
        <ul className="flow">
          <li>
            <b>1. Conjunto</b> <span>— motorista escolhe o veículo e o implemento acoplado hoje.</span>
          </li>
          <li>
            <b>2. Carga</b> <span>— peso e saliência acima do implemento definem a altura efetiva.</span>
          </li>
          <li>
            <b>3. Validação</b> <span>— checklist assinado antes da jornada. Sem isso a rota não calcula.</span>
          </li>
          <li>
            <b>4. Rota</b> <span>— HERE com as medidas efetivas, mais nossas restrições como áreas a evitar.</span>
          </li>
          <li>
            <b>5. Registro</b> <span>— snapshot das medidas, hash da rota e avisos de restrição inevitável.</span>
          </li>
        </ul>
      </section>

      <section className="sec">
        <h2>API</h2>
        <pre>
          <code>{`POST /api/rotas
{
  "tripId": "clx..."
}

→ 200 { trip, restricoesEvitadas, avisos }
→ 409 { error: "Dimensionamento não validado pelo motorista nesta jornada" }

GET /api/health          # banco, PostGIS, índice GiST, camada de restrições
GET /api/health?deep=1   # inclui chamada real à HERE`}</code>
        </pre>
      </section>

      <section className="sec">
        <h2>Estado da camada</h2>
        <p className="lede" style={{ fontSize: 15 }}>
          Restrição sem geometria não é aplicada na rota e aparece como pendência em{" "}
          <a href="/api/health">/api/health</a>. As geometrias vêm do GeoSampa, não de
          coordenadas estimadas — e a confiança de cada regra só sobe depois de
          conferência manual contra a fonte oficial.
        </p>
      </section>

      <footer>
        Gabarito · Next.js, Prisma, PostgreSQL + PostGIS, HERE Routing v8
      </footer>
    </main>
  );
}
