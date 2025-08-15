(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  let lastTeams = null;

  async function api(path, opts={}) {
    try {
      const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
      const text = await res.text();
      if (!res.ok) throw new Error(text || res.statusText);
      return text ? JSON.parse(text) : null;
    } catch (err) {
      console.error('API error:', err);
      alert('Erro na API: ' + (err.message || err));
      throw err;
    }
  }

  function renderTeamList(team, title) {
    const div = document.createElement('div');
    div.className = 'team';
    const sum = team.reduce((a,b)=>a+b.rating,0).toFixed(1);
    div.innerHTML = `<h3>${title} <span class="pill">Total: ${sum}</span></h3>` +
      `<ul>${team.map(p => '<li>' + p.name + ' — ' + p.rating + '</li>').join('')}</ul>`;
    return div;
  }

  async function setAvailability(id, available) {
    await api('/api/players/' + id + '/availability', {
      method: 'PUT',
      body: JSON.stringify({ available })
    });
  }

  async function loadPlayers() {
    const players = await api('/api/players').catch(()=>[]);
    const tbody = $('#players tbody');
    tbody.innerHTML = '';
    players.forEach(p => {
      const tr = document.createElement('tr');
      tr.innerHTML = [
        `<td><input type="checkbox" class="avail" data-id="${p.id}" ${p.available ? 'checked' : ''}></td>`,
        `<td>${p.name}</td>`,
        `<td><input data-id="${p.id}" class="rating" type="number" min="1" max="10" step="0.1" value="${p.rating}" style="width:70px" /></td>`,
        `<td>${p.wins}</td>`,
        `<td>${p.draws}</td>`,
        `<td>${p.losses}</td>`,
        `<td>${p.points}</td>`,
        `<td>${p.matches}</td>`,
        `<td><button data-del="${p.id}">Excluir</button></td>`
      ].join('');
      tbody.appendChild(tr);
    });

    $$('#players [data-del]').forEach(btn => btn.onclick = async () => {
      if (confirm('Excluir jogador?')) { await api('/api/players/' + btn.dataset.del, { method: 'DELETE' }); loadAll(); }
    });
    $$('#players .rating').forEach(inp => inp.onchange = async () => {
      const id = inp.dataset.id;
      const rating = parseFloat(inp.value);
      await api('/api/players/' + id, { method: 'PUT', body: JSON.stringify({ rating }) });
      loadRanking();
    });
    $$('#players .avail').forEach(chk => chk.onchange = async () => {
      const id = chk.dataset.id;
      await setAvailability(id, chk.checked);
    });
  }

  async function drawTeams() {
    const teamSize = parseInt($('#teamSize').value, 10);
    const res = await api('/api/draw', { method: 'POST', body: JSON.stringify({ teamSize }) });
    lastTeams = { team1: res.team1, team2: res.team2 };
    $('#diff').textContent = 'Diferença de força (soma de notas): ' + res.diff;
    const wrap = $('#teams');
    wrap.innerHTML = '';
    wrap.appendChild(renderTeamList(res.team1, 'Time 1'));
    wrap.appendChild(renderTeamList(res.team2, 'Time 2'));
  }

  function todayLabel(){
    const d = new Date();
    const dd = String(d.getDate()).padStart(2,'0');
    const mm = String(d.getMonth()+1).padStart(2,'0');
    return `${dd}/${mm}`;
  }

  async function drawSubs() {
    const totalMinutes = parseInt($('#totalMin').value, 10);
    const slotMinutes = parseInt($('#slotMin').value, 10);
    const res = await api('/api/draw_subs', { method: 'POST', body: JSON.stringify({ onFieldPerTeam: 5, totalMinutes, slotMinutes }) });

    const team1Full = [...res.starters.team1, ...res.bench.team1];
    const team2Full = [...res.starters.team2, ...res.bench.team2];
    lastTeams = { team1: team1Full, team2: team2Full };

    const box = $('#subs');
    box.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'row';
    header.innerHTML = `<span class="pill">Titulares: T1=${res.starters.sum1} vs T2=${res.starters.sum2} (Δ ${res.starters.diffStarters}) — Usando apenas presentes</span>`;
    box.appendChild(header);

    const teamsWrap = document.createElement('div');
    teamsWrap.className = 'teams';
    const t1s = renderTeamList(res.starters.team1, 'Time 1 — Titulares');
    const t2s = renderTeamList(res.starters.team2, 'Time 2 — Titulares');
    const t1b = renderTeamList(res.bench.team1, 'Time 1 — Banco');
    const t2b = renderTeamList(res.starters.team2, 'Time 2 — Banco');
    teamsWrap.appendChild(t1s); teamsWrap.appendChild(t2s);
    teamsWrap.appendChild(t1b); teamsWrap.appendChild(t2b);
    box.appendChild(teamsWrap);

    // Controles de salvar com placar + label
    const actions = document.createElement('div');
    actions.className = 'row';
    actions.style.marginTop = '10px';
    actions.innerHTML = `
      <input id="labelSubs" placeholder="Rótulo (ex.: Pelada ${todayLabel()})" style="min-width:220px" />
      <input id="score1" type="number" min="0" step="1" placeholder="Gols T1" style="width:90px" />
      <input id="score2" type="number" min="0" step="1" placeholder="Gols T2" style="width:90px" />
      <select id="resultSubs">
        <option value="team1">Vitória do Time 1</option>
        <option value="draw">Empate</option>
        <option value="team2">Vitória do Time 2</option>
      </select>
      <button id="saveMatchSubs">Salvar Resultado deste Sorteio</button>
    `;
    box.appendChild(actions);
    $('#labelSubs').value = `Pelada ${todayLabel()}`;

    $('#saveMatchSubs').onclick = async () => {
      if (!lastTeams) { alert('Faça o sorteio primeiro.'); return; }
      const result = $('#resultSubs').value;
      const team1Ids = lastTeams.team1.map(p => p.id);
      const team2Ids = lastTeams.team2.map(p => p.id);
      const team1Score = $('#score1').value ? parseInt($('#score1').value,10) : null;
      const team2Score = $('#score2').value ? parseInt($('#score2').value,10) : null;
      const label = $('#labelSubs').value.trim() || null;
      try {
        await api('/api/match', { method: 'POST', body: JSON.stringify({ team1Ids, team2Ids, result, team1Score, team2Score, label }) });
        alert('Resultado salvo! Ranking e histórico atualizados.');
        loadAll();
      } catch (e) {}
    };

    // Roteiro de substituições omitido no patch para foco (já existia)
  }

  async function saveMatch() {
    if (!lastTeams) { alert('Faça um sorteio primeiro (Times ou Reservas).'); return; }
    const result = $('#result').value;
    const team1Ids = lastTeams.team1.map(p => p.id);
    const team2Ids = lastTeams.team2.map(p => p.id);
    try {
      await api('/api/match', { method: 'POST', body: JSON.stringify({ team1Ids, team2Ids, result }) });
      alert('Resultado salvo! Ranking atualizado.');
      loadAll();
    } catch (e) {}
  }

  function renderRatingsBox(match) {
    const box = document.createElement('div');
    box.className = 'ratings';
    box.innerHTML = `
      <div class="row">
        <span class="k">Avaliar desempenho (partida #${match.id})</span>
        ${match.ratings_committed ? '<span class="pill">Consolidado</span>' : ''}
      </div>
      <div class="row" style="margin-top:6px;">
        <label>Quem está avaliando:
          <select id="rater-${match.id}"></select>
        </label>
        <button id="loadForm-${match.id}">Carregar jogadores</button>
      </div>
      <div id="ratingsForm-${match.id}" style="margin-top:10px;"></div>
      <div class="row" style="margin-top:10px;">
        <button id="sendVotes-${match.id}">Enviar notas</button>
        <button id="commit-${match.id}">Consolidar notas no rating</button>
      </div>
      <div id="ratingsSummary-${match.id}" class="muted" style="margin-top:8px;"></div>
    `;
    // handlers serão ligados após inserir no DOM
    return box;
  }

  async function openRatings(match) {
    // pega participantes
    const participants = await api('/api/match/' + match.id + '/participants');
    const nameById = new Map(participants.map(p=>[p.id, p.name]));

    // popula seletores e form
    const sel = $('#rater-' + match.id);
    sel.innerHTML = participants.map(p => `<option value="${p.id}">${p.name}</option>`).join('');

    $('#loadForm-' + match.id).onclick = () => {
      const raterId = parseInt(sel.value, 10);
      const container = $('#ratingsForm-' + match.id);
      const others = participants.filter(p => p.id !== raterId);
      container.innerHTML = others.map(p => `
        <div class="row">
          <div style="width:180px">${p.name}</div>
          <input type="range" min="1" max="10" step="1" value="7" class="slider" data-ratee="${p.id}" />
          <span class="pill"><span id="val-${match.id}-${p.id}">7</span>/10</span>
        </div>
      `).join('');
      others.forEach(p => {
        const slider = container.querySelector(`[data-ratee="${p.id}"]`);
        const out = $('#val-' + match.id + '-' + p.id);
        slider.oninput = () => out.textContent = slider.value;
      });
    };

    $('#sendVotes-' + match.id).onclick = async () => {
      const raterId = parseInt(sel.value, 10);
      const inputs = Array.from(document.querySelectorAll(`#ratingsForm-${match.id} [data-ratee]`));
      const votes = inputs.map(inp => ({ rateeId: parseInt(inp.dataset.ratee,10), score: parseFloat(inp.value) }));
      try {
        await api('/api/ratings', { method: 'POST', body: JSON.stringify({ matchId: match.id, raterId, votes }) });
        alert('Notas enviadas!');
        loadHistory(); // para atualizar resumo
      } catch(e){}
    };

    $('#commit-' + match.id).onclick = async () => {
      if (!confirm('Consolidar notas deste jogo no rating dos jogadores?')) return;
      try {
        await api('/api/ratings/commit', { method: 'POST', body: JSON.stringify({ matchId: match.id, alpha: 0.2, minVotes: 3 }) });
        alert('Ratings atualizados!');
        loadAll();
      } catch(e){}
    };

    // carrega um resumo inicial
    await renderRatingsSummary(match.id, nameById);
  }

  async function renderRatingsSummary(matchId, nameById) {
    const sum = await api('/api/ratings/' + matchId + '/summary').catch(()=>null);
    const wrap = $('#ratingsSummary-' + matchId);
    if (!sum) { wrap.textContent = 'Sem votos ainda.'; return; }
    const lines = [];
    if (sum.byRatee?.length) {
      lines.push('<div><b>Médias por jogador avaliado</b></div>');
      sum.byRatee.sort((a,b)=> (b.avg - a.avg)).forEach(r => {
        lines.push(`<div>${nameById.get(r.rateeId) || r.rateeId}: média ${Number(r.avg).toFixed(2)} (${r.n} votos)</div>`);
      });
    } else {
      lines.push('<div>Ninguém foi avaliado ainda.</div>');
    }
    if (sum.byRater?.length) {
      lines.push('<div style="margin-top:6px;"><b>Participação por avaliador</b></div>');
      sum.byRater.forEach(r => {
        lines.push(`<div>${nameById.get(r.raterId) || r.raterId}: ${r.n} votos feitos</div>`);
      });
    }
    wrap.innerHTML = lines.join('');
  }

  async function loadHistory() {
    const [matches, players] = await Promise.all([
      api('/api/matches?limit=30').catch(()=>[]),
      api('/api/players').catch(()=>[])
    ]);
    const nameById = new Map(players.map(p=>[p.id, p.name]));

    const wrap = $('#history');
    wrap.innerHTML = '';
    matches.forEach(m => {
      const d = new Date(m.played_at);
      const dd = String(d.getDate()).padStart(2,'0'), mm = String(d.getMonth()+1).padStart(2,'0');
      const dateStr = `${dd}/${mm}`;
      const title = m.label ? m.label : `Pelada ${dateStr}`;
      const t1 = m.team1Ids.map(id => nameById.get(id) || id).join(', ');
      const t2 = m.team2Ids.map(id => nameById.get(id) || id).join(', ');
      const score = (m.team1_score!=null && m.team2_score!=null) ? ` — Placar: ${m.team1_score} x ${m.team2_score}` : '';
      const div = document.createElement('div');
      div.className = 'history-item';
      div.innerHTML = `
        <div class="row"><span class="k">${title}</span> <span class="pill">Resultado: ${m.result}${score}</span></div>
        <div><span class="k">Time 1:</span> ${t1}</div>
        <div><span class="k">Time 2:</span> ${t2}</div>
        <div class="row" style="margin-top:6px;">
          <button data-undo="${m.id}">Desfazer</button>
          <button data-rate="${m.id}">Avaliar desempenho</button>
        </div>
      `;
      // Caixa de avaliações
      const ratingsBox = renderRatingsBox(m);
      div.appendChild(ratingsBox);
      wrap.appendChild(div);
      // Ativa handlers dessa caixa
      openRatings(m);
    });

    $$('#history [data-undo]').forEach(btn => btn.onclick = async () => {
      if (!confirm('Desfazer esta partida? Isso ajustará o ranking.')) return;
      const id = btn.getAttribute('data-undo');
      try {
        await api('/api/matches/' + id, { method: 'DELETE' });
        await loadAll();
      } catch (e) {}
    });

    // scroll até a caixa de rating quando clicar "Avaliar desempenho"
    $$('#history [data-rate]').forEach(btn => btn.onclick = (e) => {
      const id = btn.getAttribute('data-rate');
      const box = btn.closest('.history-item').querySelector('.ratings');
      box?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  async function loadRanking() {
    const rows = await api('/api/ranking').catch(()=>[]);
    const tbody = $('#ranking tbody');
    tbody.innerHTML = '';
    rows.forEach((r, idx) => {
      const winPct = r.matches ? Math.round((r.wins / r.matches) * 100) : 0;
      const tr = document.createElement('tr');
      tr.innerHTML = [
        `<td>${idx+1}</td>`,
        `<td>${r.name}</td>`,
        `<td class="right">${r.points}</td>`,
        `<td class="right">${r.wins}-${r.draws}-${r.losses}</td>`,
        `<td class="right">${winPct}%</td>`,
        `<td class="right">${r.rating}</td>`
      ].join('');
      tbody.appendChild(tr);
    });
  }

  async function loadAll() {
    await loadPlayers();
    await loadRanking();
    await loadHistory();
  }

  async function setAllAvailability(value) {
    const players = await api('/api/players').catch(()=>[]);
    for (const p of players) {
      await api('/api/players/' + p.id + '/availability', {
        method: 'PUT', body: JSON.stringify({ available: value })
      });
    }
    loadPlayers();
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('#add').onclick = async () => {
      const name = $('#nome').value.trim();
      const rating = parseFloat($('#nota').value) || 5;
      if (!name) return alert('Informe um nome');
      try {
        await api('/api/players', { method: 'POST', body: JSON.stringify({ name, rating }) });
        $('#nome').value = ''; $('#nota').value = '5';
        loadAll();
      } catch (e) {}
    };
    $('#draw').onclick = drawTeams;
    $('#drawSubs').onclick = drawSubs;
    $('#saveMatch').onclick = saveMatch;
    $('#markAll').onclick = () => setAllAvailability(true);
    $('#unmarkAll').onclick = () => setAllAvailability(false);
    loadAll();
  });
})();
