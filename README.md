
# ⚽ Sorteador de Times — Equilíbrio + Aleatoriedade + Ranking

Web app para montar **times equilibrados** (com fator aleatório), registrar resultados semanais e manter um **ranking** por pontos e vitórias.

## 🚀 Como subir (Docker Compose)

```bash
cd team-balancer
docker compose up -d --build
# acesse http://localhost:8080
```

> Os dados ficam em um volume Docker (`app-data`) dentro do container em `/data/app.db`.

## 📦 Estrutura

- `backend/server.js`: API + servidor web (Express + SQLite com better-sqlite3)
- `backend/public/index.html`: Frontend único (HTML/JS)
- `docker-compose.yml`: define o serviço
- `backend/Dockerfile`: imagem Node 20-alpine

## 🧠 Como funciona o sorteio

1. Embaralha a lista de jogadores
2. Aplica um **jitter** aleatório na nota para evitar resultados repetitivos
3. Faz um **draft balanceado** baseado nas notas para manter os times próximos
4. Evita repetir exatamente a mesma composição do sorteio anterior

## 🏆 Ranking

- Vitória = **3 pontos**
- Empate = **1 ponto**
- Derrota = **0**
- Critérios: Pontos > Win% > Nota > Nome

## 🔧 Endpoints (principais)

- `GET /api/players` — lista jogadores
- `POST /api/players` — cria (`{ name, rating }`)
- `PUT /api/players/:id` — atualiza nome/nota
- `DELETE /api/players/:id` — remove
- `POST /api/draw` — sorteia times (`{ teamSize }` opcional)
- `GET /api/ranking` — ranking atual
- `POST /api/match` — registra resultado (`{ team1Ids, team2Ids, result }`)

## 🛡️ Backup rápido

Como o banco fica em um volume, você pode fazer dump com:

```bash
docker exec -it team-balancer sh -lc "sqlite3 /data/app.db '.backup /data/backup-$(date +%F).db'"
```

## 🗺️ Roadmap (ideias)

- Exportar/importar jogadores via CSV
- Evitar que duplas se repitam com frequência
- Ajuste de **Elo** automático a cada jogo (além da nota manual)
- API de autenticação simples (pin de admin)
