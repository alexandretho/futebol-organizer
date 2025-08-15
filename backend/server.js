// server.js — presença + reservas + salvar placar/label + histórico/desfazer + **AVALIAÇÕES PÓS-JOGO**
import express from 'express';
import morgan from 'morgan';
import cors from 'cors';
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

const app = express();
const PORT = process.env.PORT || 8080;

// Security headers
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(),microphone=(),camera=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.use(cors());
app.use(express.json());
app.use(morgan('dev'));

const dataDir = '/data';
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'app.db');
let db;
try {
  db = new Database(dbPath);
  console.log('SQLite aberto em', dbPath);
} catch (e) {
  console.error('Falha ao abrir SQLite:', e);
  process.exit(1);
}

// schema
db.exec(`
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  rating REAL NOT NULL DEFAULT 5.0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  matches INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  available INTEGER NOT NULL DEFAULT 1
);
CREATE TRIGGER IF NOT EXISTS trg_players_updated_at
AFTER UPDATE ON players
FOR EACH ROW BEGIN
  UPDATE players SET updated_at = datetime('now') WHERE id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  played_at TEXT NOT NULL DEFAULT (datetime('now')),
  team1 TEXT NOT NULL,
  team2 TEXT NOT NULL,
  result TEXT CHECK (result IN ('team1','team2','draw')),
  team1_score INTEGER,
  team2_score INTEGER,
  label TEXT,
  ratings_committed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS last_draw (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  team1 TEXT NOT NULL,
  team2 TEXT NOT NULL
);

-- avaliações por partida
CREATE TABLE IF NOT EXISTS player_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL,
  rater_id INTEGER NOT NULL,
  ratee_id INTEGER NOT NULL,
  score REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(match_id, rater_id, ratee_id)
);
`);

// migrations defensivas
function ensureColumn(table, col, defSql) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some(c => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${defSql}`);
      console.log(`Migration: added ${table}.${col}`);
    }
  } catch (e) { console.error('Migration failed', e); }
}
ensureColumn('players','available','available INTEGER NOT NULL DEFAULT 1');
ensureColumn('matches','label','label TEXT');
ensureColumn('matches','ratings_committed','ratings_committed INTEGER NOT NULL DEFAULT 0');

// static
app.use('/', express.static(path.join(process.cwd(), 'public')));

// health
app.get('/api/health', (req, res) => res.json({ ok: true }));

const getAllPlayers = () => db.prepare('SELECT * FROM players ORDER BY name').all();
const getAvailablePlayers = () => db.prepare('SELECT * FROM players WHERE available = 1 ORDER BY name').all();

// players CRUD + availability
app.get('/api/players', (req, res) => res.json(getAllPlayers()));
app.post('/api/players', (req, res) => {
  const { name, rating } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name is required' });
  const r = Number(rating ?? 5);
  try {
    const info = db.prepare('INSERT INTO players (name, rating, available) VALUES (?, ?, 1)').run(String(name).trim(), r);
    res.json(db.prepare('SELECT * FROM players WHERE id = ?').get(info.lastInsertRowid));
  } catch (e) {
    res.status(400).json({ error: e.message || String(e) });
  }
});
app.put('/api/players/:id', (req, res) => {
  const id = Number(req.params.id);
  const { name, rating } = req.body || {};
  const player = db.prepare('SELECT * FROM players WHERE id = ?').get(id);
  if (!player) return res.status(404).json({ error: 'not found' });
  const newName = name != null ? String(name).trim() : player.name;
  const newRating = rating != null ? Number(rating) : player.rating;
  try {
    db.prepare('UPDATE players SET name = ?, rating = ? WHERE id = ?').run(newName, newRating, id);
    res.json(db.prepare('SELECT * FROM players WHERE id = ?').get(id));
  } catch (e) {
    res.status(400).json({ error: e.message || String(e) });
  }
});
app.put('/api/players/:id/availability', (req, res) => {
  const id = Number(req.params.id);
  const { available } = req.body || {};
  const v = available ? 1 : 0;
  db.prepare('UPDATE players SET available = ? WHERE id = ?').run(v, id);
  res.json({ ok: true });
});
app.delete('/api/players/:id', (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM players WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/ranking', (req, res) => {
  const rows = db.prepare(`
    SELECT id, name, rating, wins, draws, losses, points, matches,
      CASE WHEN matches = 0 THEN 0.0 ELSE CAST(wins AS REAL)/matches END AS win_rate
    FROM players
    ORDER BY points DESC, win_rate DESC, rating DESC, name ASC
  `).all();
  res.json(rows);
});

// ---------- Sorteio base e com reservas ----------
function balancedBaseTeams(players) {
  const jittered = players.map(p => ({ ...p, jr: p.rating + (Math.random() - 0.5) })).sort((a,b)=> b.jr - a.jr);
  const n = jittered.length;
  const target1 = Math.ceil(n/2), target2 = Math.floor(n/2);
  const t1=[], t2=[]; let s1=0, s2=0;

  for (const p of jittered) {
    const room1 = t1.length < target1;
    const room2 = t2.length < target2;
    if (room1 && room2) {
      if (s1 <= s2) { t1.push(p); s1 += p.rating; }
      else          { t2.push(p); s2 += p.rating; }
    } else if (room1) {
      t1.push(p); s1 += p.rating;
    } else {
      t2.push(p); s2 += p.rating;
    }
  }
  return { t1, t2, sum1: s1, sum2: s2 };
}

function splitStartersAndBench(team, onField=5) {
  const sorted = [...team].sort((a,b)=> b.rating - a.rating);
  const starters = sorted.slice(0, onField);
  const bench = sorted.slice(onField);
  const sum = starters.reduce((a,b)=> a + b.rating, 0);
  return { starters, bench, sum };
}

function tryLocalSwap(A,B){
  let improved = true;
  while (improved) {
    improved = false;
    for (let i=0; i<A.starters.length; i++) {
      for (let j=0; j<B.starters.length; j++) {
        const a=A.starters[i], b=B.starters[j];
        const newA = A.sum - a.rating + b.rating;
        const newB = B.sum - b.rating + a.rating;
        const oldD = Math.abs(A.sum - B.sum);
        const newD = Math.abs(newA - newB);
        if (newD + 0.01 < oldD) {
          A.starters[i] = b; B.starters[j] = a; A.sum = newA; B.sum = newB; improved = true;
        }
      }
    }
  }
}

function makeBalancedTeamsWithSubs(players, onField=5){
  const { t1, t2 } = balancedBaseTeams(players);
  const A = splitStartersAndBench(t1, onField);
  const B = splitStartersAndBench(t2, onField);
  tryLocalSwap(A, B);
  return {
    team1: { starters: A.starters, bench: A.bench, sumStarters: A.sum },
    team2: { starters: B.starters, bench: B.bench, sumStarters: B.sum },
    diffStarters: Math.abs(A.sum - B.sum)
  };
}

function buildRotationSchedule(team, slots=6, slotMinutes=10){
  const roster=[...team.starters, ...team.bench];
  const s=team.bench.length;
  if(s===0){
    return Array.from({length:slots},(_,k)=>({slot:k+1, minutes:slotMinutes, onField: roster.map(p=>p.id), off: []}));
  }
  const byAsc=[...roster].sort((a,b)=> a.rating-b.rating);
  let q=byAsc.map(p=>p.id);
  const out=[];
  for(let k=0;k<slots;k++){
    const off=q.slice(0,s);
    const on=roster.filter(p=>!off.includes(p.id)).map(p=>p.id);
    q=q.slice(s).concat(off);
    out.push({slot:k+1, minutes:slotMinutes, onField:on, off});
  }
  return out;
}

function buildBalancedRotations(t1,t2,totalMinutes=60,slotMinutes=10,tolerance=1.5){
  const slots=Math.max(1, Math.floor(totalMinutes/slotMinutes));
  const sched1=buildRotationSchedule(t1,slots,slotMinutes);
  const sched2=buildRotationSchedule(t2,slots,slotMinutes);
  function lineupSum(roster, onIds){
    const map=new Map(roster.map(p=>[p.id,p.rating]));
    return onIds.reduce((a,id)=>a+(map.get(id)||0),0);
  }
  const roster1=[...t1.starters, ...t1.bench];
  const roster2=[...t2.starters, ...t2.bench];
  for(let i=0;i<slots;i++){
    let on1=[...sched1[i].onField], on2=[...sched2[i].onField];
    let sum1=lineupSum(roster1,on1), sum2=lineupSum(roster2,on2);
    let improved=true, guard=0;
    while(Math.abs(sum1-sum2)>tolerance && improved && guard<20){
      improved=false; guard++;
      const off1=roster1.map(p=>p.id).filter(id=>!on1.includes(id));
      const off2=roster2.map(p=>p.id).filter(id=>!on2.includes(id));
      function bestLocalSwap(roster,on,off,curr,target){
        let best=null, bestDiff=Math.abs(curr-target);
        for(const idOn of on){
          const rOn=roster.find(p=>p.id===idOn).rating;
          for(const idOff of off){
            const rOff=roster.find(p=>p.id===idOff).rating;
            const newSum=curr - rOn + rOff;
            const nd=Math.abs(newSum-target);
            if(nd + 0.01 < bestDiff){ best={idOn,idOff,newSum,newDiff:nd}; bestDiff=nd; }
          }
        }
        return best;
      }
      const sw1=bestLocalSwap(roster1,on1,off1,sum1,sum2);
      const sw2=bestLocalSwap(roster2,on2,off2,sum2,sum1);
      let ch=null;
      if(sw1 && sw2) ch = (sw1.newDiff <= sw2.newDiff) ? {side:1,...sw1} : {side:2,...sw2};
      else if(sw1) ch={side:1,...sw1};
      else if(sw2) ch={side:2,...sw2};
      if(ch){
        if(ch.side===1){ on1=on1.filter(id=>id!==ch.idOn).concat(ch.idOff); sum1=ch.newSum; }
        else { on2=on2.filter(id=>id!==ch.idOn).concat(ch.idOff); sum2=ch.newSum; }
        improved=true;
      }
    }
    sched1[i].onField=on1; sched2[i].onField=on2;
    sched1[i].sum=sum1; sched2[i].sum=sum2; sched1[i].diff=Math.abs(sum1-sum2);
  }
  return {sched1,sched2};
}

// endpoints de sorteio
app.post('/api/draw_subs', (req,res)=>{
  const { onFieldPerTeam=5, totalMinutes=60, slotMinutes=10 } = req.body || {};
  const players = getAvailablePlayers();
  if(players.length < 2*onFieldPerTeam) return res.status(400).json({ error: `precisa de pelo menos ${2*onFieldPerTeam} jogadores confirmados` });
  const base = makeBalancedTeamsWithSubs(players,onFieldPerTeam);
  const {team1, team2, diffStarters} = base;
  const rot = buildBalancedRotations(team1,team2,totalMinutes,slotMinutes);
  res.json({
    starters:{ team1: team1.starters, team2: team2.starters,
      sum1: Number(team1.sumStarters.toFixed(1)), sum2: Number(team2.sumStarters.toFixed(1)),
      diffStarters: Number(diffStarters.toFixed(2)) },
    bench:{ team1: team1.bench, team2: team2.bench },
    rotation: rot
  });
});

// helpers para aplicar/retirar resultado
function applyOutcome(ids, outcome, mult=1){
  if(outcome==='win'){
    const stmt = db.prepare('UPDATE players SET wins = wins + ?, points = points + ?, matches = matches + ? WHERE id = ?');
    ids.forEach(id => stmt.run(1*mult, 3*mult, 1*mult, id));
  } else if(outcome==='loss'){
    const stmt = db.prepare('UPDATE players SET losses = losses + ?, matches = matches + ? WHERE id = ?');
    ids.forEach(id => stmt.run(1*mult, 1*mult, id));
  } else { // draw
    const stmt = db.prepare('UPDATE players SET draws = draws + ?, points = points + ?, matches = matches + ? WHERE id = ?');
    ids.forEach(id => stmt.run(1*mult, 1*mult, 1*mult, id));
  }
}

// salvar partida
app.post('/api/match', (req,res)=>{
  const { team1Ids, team2Ids, result, team1Score=null, team2Score=null, label=null, playedAt=null } = req.body || {};
  if (!Array.isArray(team1Ids) || !Array.isArray(team2Ids) || !['team1','team2','draw'].includes(result)) {
    return res.status(400).json({ error: 'invalid payload' });
  }
  const t1 = team1Ids.map(Number), t2 = team2Ids.map(Number);
  const when = playedAt || new Date().toISOString();
  const lbl = label && String(label).trim() ? String(label).trim() : null;

  db.prepare('INSERT INTO matches (played_at, team1, team2, result, team1_score, team2_score, label) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(when, JSON.stringify(t1), JSON.stringify(t2), result, team1Score, team2Score, lbl);

  if (result==='team1'){ applyOutcome(t1,'win',+1); applyOutcome(t2,'loss',+1); }
  else if (result==='team2'){ applyOutcome(t2,'win',+1); applyOutcome(t1,'loss',+1); }
  else { applyOutcome(t1,'draw',+1); applyOutcome(t2,'draw',+1); }

  res.json({ ok:true });
});

// histórico
app.get('/api/matches', (req,res)=>{
  const limit = Math.max(1, Math.min(200, Number(req.query.limit || 30)));
  const rows = db.prepare('SELECT * FROM matches ORDER BY played_at DESC, id DESC LIMIT ?').all(limit);
  const out = rows.map(r => ({
    id: r.id,
    played_at: r.played_at,
    label: r.label,
    result: r.result,
    team1Ids: JSON.parse(r.team1),
    team2Ids: JSON.parse(r.team2),
    team1_score: r.team1_score,
    team2_score: r.team2_score,
    ratings_committed: r.ratings_committed
  }));
  res.json(out);
});

// desfazer partida
app.delete('/api/matches/:id', (req,res)=>{
  const id = Number(req.params.id);
  const r = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
  if (!r) return res.status(404).json({ error: 'not found' });
  const t1 = JSON.parse(r.team1), t2 = JSON.parse(r.team2);

  if (r.result==='team1'){ applyOutcome(t1,'win',-1); applyOutcome(t2,'loss',-1); }
  else if (r.result==='team2'){ applyOutcome(t2,'win',-1); applyOutcome(t1,'loss',-1); }
  else { applyOutcome(t1,'draw',-1); applyOutcome(t2,'draw',-1); }

  // também removemos avaliações desse jogo, se houver
  db.prepare('DELETE FROM player_ratings WHERE match_id = ?').run(id);

  db.prepare('DELETE FROM matches WHERE id = ?').run(id);
  res.json({ ok:true });
});

// sorteio simples
app.post('/api/draw', (req,res)=>{
  const { teamSize } = req.body || {};
  const players = getAvailablePlayers();
  if (players.length < 2) return res.status(400).json({ error: 'need at least 2 players' });
  function balancedDraw(allPlayers, teamSize=null){
    const jittered = allPlayers.map(p=>({...p, jr:p.rating+(Math.random()-0.5)})).sort((a,b)=> b.jr-a.jr);
    const n = jittered.length, size = teamSize ?? Math.ceil(n/2);
    const t1=[], t2=[]; let s1=0,s2=0;
    jittered.forEach(p=>{ if(s1<=s2){t1.push(p); s1+=p.rating;} else {t2.push(p); s2+=p.rating;} });
    while(t1.length>size){const p=t1.pop(); t2.push(p); s1-=p.rating; s2+=p.rating;}
    while(t2.length>size){const p=t2.pop(); t1.push(p); s2-=p.rating; s1+=p.rating;}
    return { team1:t1, team2:t2, sum1:s1, sum2:s2 };
    }
  let result;
  const last = db.prepare('SELECT team1, team2 FROM last_draw WHERE id = 1').get();
  const prevKey = last ? new Set([last.team1, last.team2]) : null;
  for(let i=0;i<20;i++){
    const r=balancedDraw(players,teamSize);
    const ids1=JSON.stringify(r.team1.map(p=>p.id).sort((a,b)=>a-b));
    const ids2=JSON.stringify(r.team2.map(p=>p.id).sort((a,b)=>a-b));
    if(!prevKey || !(prevKey.has(ids1)&&prevKey.has(ids2))){ result={...r, ids1, ids2}; break; }
  }
  if(!result) result = balancedDraw(players, teamSize);
  db.prepare('INSERT INTO last_draw (id, team1, team2) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET team1=excluded.team1, team2=excluded.team2')
    .run(result.ids1, result.ids2);
  res.json({ team1:result.team1, team2:result.team2, sum1:result.sum1, sum2:result.sum2, diff: Math.abs(result.sum1-result.sum2).toFixed(2) });
});

// ======== AVALIAÇÕES PÓS-JOGO ========

// participantes do jogo
app.get('/api/match/:id/participants', (req,res)=>{
  const id = Number(req.params.id);
  const r = db.prepare('SELECT team1, team2 FROM matches WHERE id = ?').get(id);
  if (!r) return res.status(404).json({ error: 'not found' });
  const ids = Array.from(new Set([...JSON.parse(r.team1), ...JSON.parse(r.team2)]));
  if (ids.length === 0) return res.json([]);
  const placeholders = ids.map(()=>'?').join(',');
  const rows = db.prepare(`SELECT id, name FROM players WHERE id IN (${placeholders}) ORDER BY name`).all(...ids);
  res.json(rows);
});

// rater envia votos
app.post('/api/ratings', (req,res)=>{
  const { matchId, raterId, votes } = req.body || {};
  if (!matchId || !raterId || !Array.isArray(votes)) return res.status(400).json({ error: 'invalid payload' });
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(Number(matchId));
  if (!match) return res.status(404).json({ error: 'match not found' });
  const team1 = JSON.parse(match.team1), team2 = JSON.parse(match.team2);
  const participants = new Set([...team1, ...team2]);
  if (!participants.has(Number(raterId))) return res.status(400).json({ error: 'rater not in match' });

  const insert = db.prepare('INSERT INTO player_ratings (match_id, rater_id, ratee_id, score) VALUES (?, ?, ?, ?) ON CONFLICT(match_id, rater_id, ratee_id) DO UPDATE SET score=excluded.score');
  const tx = db.transaction((arr) => {
    for (const v of arr) {
      const rid = Number(v.rateeId);
      const sc = Number(v.score);
      if (!participants.has(rid)) continue;
      if (rid === Number(raterId)) continue; // sem self-rating
      if (!(sc >= 1 && sc <= 10)) continue;
      insert.run(Number(matchId), Number(raterId), rid, sc);
    }
  });
  tx(votes);
  res.json({ ok: true });
});

// sumário por partida (médias e contagens por avaliado, e contagem por avaliador)
app.get('/api/ratings/:matchId/summary', (req,res)=>{
  const matchId = Number(req.params.matchId);
  const rows = db.prepare('SELECT ratee_id as rateeId, COUNT(*) as n, AVG(score) as avg FROM player_ratings WHERE match_id = ? GROUP BY ratee_id').all(matchId);
  const raters = db.prepare('SELECT rater_id as raterId, COUNT(*) as n FROM player_ratings WHERE match_id = ? GROUP BY rater_id').all(matchId);
  res.json({ byRatee: rows, byRater: raters });
});

// consolidar notas no rating dos jogadores
app.post('/api/ratings/commit', (req,res)=>{
  const { matchId, alpha = 0.2, minVotes = 3 } = req.body || {};
  const m = db.prepare('SELECT id, ratings_committed FROM matches WHERE id = ?').get(Number(matchId));
  if (!m) return res.status(404).json({ error: 'match not found' });
  if (m.ratings_committed) return res.status(400).json({ error: 'already committed' });

  const stats = db.prepare('SELECT ratee_id as id, COUNT(*) as n, AVG(score) as avg FROM player_ratings WHERE match_id = ? GROUP BY ratee_id').all(Number(matchId));
  const upd = db.prepare('UPDATE players SET rating = ((1 - ?) * rating + (? * ?)) WHERE id = ?');
  const tx = db.transaction((arr) => {
    for (const row of arr) {
      if (row.n >= Number(minVotes)) {
        upd.run(Number(alpha), Number(alpha), Number(row.avg), Number(row.id));
      }
    }
  });
  tx(stats);

  db.prepare('UPDATE matches SET ratings_committed = 1 WHERE id = ?').run(Number(matchId));
  res.json({ ok: true, updated: stats.filter(r => r.n >= Number(minVotes)).map(r => r.id) });
});

// =====================================

app.get('*', (req,res)=> res.sendFile(path.join(process.cwd(), 'public', 'index.html')));

app.listen(PORT, ()=> console.log(`Server running on http://localhost:${PORT}`));
