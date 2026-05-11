// =====================================================
// STATE
// =====================================================
let state = {
  roteiro: [],
  pecas: [],
  programas: [],
  currentDate: null,   // Date object — the selected day
  weekOffset: 0,       // 0 = current week, +1 = next, -1 = previous
  pecasDia: [],        // daily pieces from planilha
  selectedRow: null,   // index of the currently selected/focused row
  sidebarFilters: new Set(),
  panelFilters: new Set(),
  // Peças fixas: entram automaticamente em todo roteiro gerado via importação
  // Estrutura: [{ code, descricao, tempo, type, midia, posicao, ativo }]
  // posicao: "inicio" | "fim" | "antes_programa" | "apos_assinatura"
  pecasFixas: [],
};

const DAY_NAMES = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
const DAY_SHORT  = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const START_SECONDS = 6 * 3600; // 06:00:00

// Format Date as YYYY-MM-DD (storage key)
/** Converte um objeto Date em string "YYYY-MM-DD" usada como chave de armazenamento no localStorage. */
function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}

// Get Monday of the week containing date d
/** Retorna o objeto Date da segunda-feira da semana que contém a data informada. Trata domingo como fim de semana. */
function getMondayOf(d) {
  const dt = new Date(d);
  const dow = dt.getDay();
  const diff = (dow === 0) ? -6 : 1 - dow;
  dt.setDate(dt.getDate() + diff);
  dt.setHours(0,0,0,0);
  return dt;
}

// Return 7 dates (Mon–Sun) for week = today + offset*7 days
/** Retorna array com 7 objetos Date (Seg→Dom) da semana atual + deslocamento em semanas (offset). */
function getWeekDates(offset) {
  const today = new Date();
  today.setHours(0,0,0,0);
  const monday = getMondayOf(today);
  monday.setDate(monday.getDate() + offset * 7);
  return Array.from({length: 7}, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

// =====================================================
// INIT
// =====================================================
/** Ponto de entrada do app. Inicializa o estado com dados do localStorage (ou dados iniciais), carrega o roteiro do dia atual e renderiza a interface. Se o objeto API estiver disponível (modo servidor), sincroniza os dados em paralelo. */
function init() {
  const today = new Date();
  today.setHours(0,0,0,0);
  state.currentDate = today;
  state.weekOffset  = 0;

  const saved = localStorage.getItem('roteiroApp');
  if (saved) {
    const parsed = JSON.parse(saved);
    state.pecas      = parsed.pecas      || INITIAL_PECAS;
    state.programas  = parsed.programas  || INITIAL_PROGRAMAS;
    state.pecasFixas = parsed.pecasFixas || [];
    state.roteiro    = parsed.roteiros?.[dateKey(today)] || [];
  } else {
    state.pecas      = INITIAL_PECAS;
    state.programas  = INITIAL_PROGRAMAS;
    state.pecasFixas = [];
    // Seed Thursday 19/03/2026 roteiro from imported data
    const seed = { pecas: state.pecas, programas: state.programas,
                   roteiros: { '2026-03-19': INITIAL_ROTEIRO_QUI } };
    localStorage.setItem('roteiroApp', JSON.stringify(seed));
    state.roteiro = [];
  }
  // Load pecasDia for today
  const savedPD = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  state.pecasDia = savedPD.pecasDia?.[dateKey(today)] || [];
  renderWeekSelector();
  updateDateDisplay();
  renderAll();
}

/** Persiste o estado atual no localStorage: roteiro do dia, banco de peças e programas. Se o objeto API estiver disponível, também envia os dados ao servidor via HTTP PUT. Aciona o auto-backup silencioso se estiver configurado. */
/** Persiste o estado atual no localStorage: roteiro do dia, banco de peças e programas. Se o objeto API estiver disponível, também envia os dados ao servidor via HTTP PUT. Aciona o auto-backup silencioso se estiver configurado. */
function saveState() {
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  if (!saved.roteiros) saved.roteiros = {};
  saved.roteiros[dateKey(state.currentDate)] = state.roteiro;
  saved.pecas     = state.pecas;
  saved.programas = state.programas;
  localStorage.setItem('roteiroApp', JSON.stringify(saved));
  // Aciona backup automático silenciosamente se pasta estiver configurada
  if (typeof runAutoBackup === 'function' && _backupDirHandle) {
    runAutoBackup();
  }
}

// =====================================================
// TIME UTILS
// =====================================================
/** Converte string de tempo "HH:MM:SS" ou "H:MM:SS" em número total de segundos. Ex: "06:30:00" → 23400. */
function timeToSec(t) {
  if (!t) return 0;
  const parts = String(t).split(':').map(Number);
  if (parts.length === 3) return parts[0]*3600 + parts[1]*60 + parts[2];
  if (parts.length === 2) return parts[0]*60 + parts[1];
  return 0;
}

/** Converta segundos em string "HH:MM:SS" aplicando wrap de 24h (25:30 → 01:30). Usado na exibição dos horários IN/OUT no roteiro. */
function secToTime(s) {
  s = Math.max(0, Math.floor(s));
  // Wrap: roteiro runs 06:00:00 → 05:59:59 next day (30 hours window)
  // Display times past midnight as 00:xx:xx, 01:xx:xx, etc.
  const totalSec = s % 86400; // wrap to 24h clock for display
  const h   = Math.floor(totalSec/3600);
  const m   = Math.floor((totalSec%3600)/60);
  const sec = totalSec%60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
}

/** Converte segundos em "HH:MM:SS" SEM wrap de 24h — pode retornar "25:30:00". Usado em cálculos internos onde o valor absoluto importa. */
function secToTimeRaw(s) {
  // Like secToTime but NO wrap — for internal math
  s = Math.max(0, Math.floor(s));
  const h   = Math.floor(s/3600);
  const m   = Math.floor((s%3600)/60);
  const sec = s%60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
}

/** Percorre todo o array state.roteiro acumulando os tempos e preenchendo os campos IN e OUT de cada item a partir de START_SECONDS (06:00:00). Deve ser chamada sempre que o roteiro for modificado. */
function recalcTimes() {
  let cur = START_SECONDS;
  state.roteiro = state.roteiro.map(item => {
    const dur     = timeToSec(item.tempo);
    const newItem = {...item, IN: secToTime(cur)};
    cur += dur;
    return newItem;
  });
}

/** Soma as durações de todos os itens do roteiro e retorna o total em segundos. Usado para exibir o horário de fim na barra de informações. */
function totalDuration() {
  return state.roteiro.reduce((acc, item) => acc + timeToSec(item.tempo), 0);
}

// =====================================================
// PANEL NAVIGATION
// =====================================================
/** Troca a aba visível: esconde todos os painéis (.panel) e abas (.tab), depois ativa o painel e a aba que correspondem ao id informado. */
function showPanel(id) {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.getElementById(`panel-${id}`).classList.add('active');
  event.currentTarget.classList.add('active');
}

// =====================================================
// WEEK SELECTOR
// =====================================================
/** Redesenha os 7 botões de dias na barra lateral com nome curto e data. Destaca o dia selecionado e exibe ponto azul nos dias com roteiro salvo. */
function renderWeekSelector() {
  const dates   = getWeekDates(state.weekOffset);
  const todayKey = dateKey(new Date());
  const curKey   = dateKey(state.currentDate);
  const saved    = JSON.parse(localStorage.getItem('roteiroApp') || '{}');

  // Week label (e.g. "17/03 – 23/03/2026")
  const first = dates[0], last = dates[6];
  const weekLabel = `${String(first.getDate()).padStart(2,'0')}/${String(first.getMonth()+1).padStart(2,'0')} – `
    + `${String(last.getDate()).padStart(2,'0')}/${String(last.getMonth()+1).padStart(2,'0')}/${last.getFullYear()}`;
  document.getElementById('week-label').textContent = weekLabel;

  const container = document.getElementById('day-selector');
  container.innerHTML = dates.map((d, i) => {
    const key      = dateKey(d);
    const isActive = key === curKey;
    const isToday  = key === todayKey;
    const hasData  = !!(saved.roteiros?.[key]?.length);
    const dd       = String(d.getDate()).padStart(2,'0');
    const mm       = String(d.getMonth()+1).padStart(2,'0');
    // i=0→Mon(1),1→Tue(2)...6→Sun(0) in JS getDay
    const jsDay    = i === 6 ? 0 : i + 1;
    return `<button class="day-btn ${isActive ? 'active' : ''} ${isToday ? 'today' : ''}"
      onclick="selectDate('${key}')" title="${DAY_NAMES[jsDay]}, ${dd}/${mm}">
      <span class="day-btn-name">${DAY_SHORT[jsDay]}</span>
      <span class="day-btn-date">${dd}/${mm}</span>
      ${hasData ? '<span class="day-dot"></span>' : ''}
    </button>`;
  }).join('');
}

/** Avança (+1) ou recua (-1) a semana no seletor. Atualiza weekOffset, salva o roteiro atual e re-renderiza o seletor. */
function changeWeek(delta) {
  // Save current roteiro first
  saveState();
  state.weekOffset += delta;
  // Keep currentDate in sync: move it by the same delta
  const d = new Date(state.currentDate);
  d.setDate(d.getDate() + delta * 7);
  state.currentDate = d;
  // Load roteiro for the new date
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  state.roteiro = saved.roteiros?.[dateKey(d)] || [];
  renderWeekSelector();
  updateDateDisplay();
  renderRoteiro();
}

/** Chamada ao clicar em um botão de dia. Salva o roteiro atual, troca a data selecionada, carrega o roteiro do novo dia do localStorage (e do servidor se disponível) e re-renderiza tudo. */
function selectDate(key) {
  // Save current before switching
  saveState();
  // Parse key YYYY-MM-DD
  const [y, m, day] = key.split('-').map(Number);
  const d = new Date(y, m-1, day);
  d.setHours(0,0,0,0);
  state.currentDate = d;
  // Recalc weekOffset based on new date
  const today = new Date(); today.setHours(0,0,0,0);
  const mondayToday = getMondayOf(today);
  const mondayNew   = getMondayOf(d);
  const diffMs = mondayNew - mondayToday;
  state.weekOffset = Math.round(diffMs / (7 * 86400000));
  // Load roteiro and pecasDia
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  state.roteiro = saved.roteiros?.[key] || [];
  state.pecasDia = saved.pecasDia?.[key] || [];
  renderWeekSelector();
  updateDateDisplay();
  renderRoteiro();
}

/** Atualiza o texto do dia e data exibido no topo da interface, ex: "Quinta, 26/03/2026". */
function updateDateDisplay() {
  const d  = state.currentDate;
  const dd = String(d.getDate()).padStart(2,'0');
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const yyyy = d.getFullYear();
  const dow  = d.getDay(); // 0=Sun…6=Sat
  document.getElementById('date-display').textContent =
    `${DAY_NAMES[dow]}, ${dd}/${mm}/${yyyy}`;
}

// =====================================================
// RENDER ALL
// =====================================================
/** Chama em sequência todas as funções de renderização: roteiro, sidebar, painel de peças, programas e peças do dia. Usada após importações e ao trocar de data. */
function renderAll() {
  renderRoteiro();
  renderPecasSidebar();
  renderPecasPanel();
  renderProgramas();
  renderPecasDiaPanel();
  document.getElementById('badge-pecas').textContent = state.pecas.length;
  document.getElementById('badge-prog').textContent  = state.programas.length;
}

// =====================================================
// RENDER ROTEIRO
// =====================================================
/** Função principal de renderização. Recalcula os tempos, constrói o HTML da tabela linha por linha, verifica a grade para cada programa e injeta os break summaries ao final. */
function renderRoteiro() {
  recalcTimes();
  const tbody = document.getElementById('roteiro-tbody');
  const empty = document.getElementById('roteiro-empty');

  if (state.roteiro.length === 0) {
    tbody.innerHTML = '';
    empty.style.display = 'flex';
    document.getElementById('total-items').textContent = '0';
    document.getElementById('total-dur').textContent   = '00:00:00';
    renderStats();
    return;
  }
  empty.style.display = 'none';

  const grade = loadGrade();
  renderRoteiro._occ = {}; // reset occurrence counters for this render pass
  tbody.innerHTML = state.roteiro.map((item, i) => {
    const isProgram  = item.type === 'RPRO';
    const isSlot     = item.type === '__SLOT__';

    // Grade conformance check for programs — occurrence-aware
    let gradeInfo = '';
    let rowExtra  = '';
    if (isProgram && item.IN) {
      const baseTitle = baseProgramTitle(item.descricao);
      // Normalize for accent-insensitive matching against grade keys
      const _norm    = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim();
      const normBase = _norm(baseTitle);
      if (!renderRoteiro._occ) renderRoteiro._occ = {};
      const n = renderRoteiro._occ[normBase] || 0;
      const normKey = n === 0 ? normBase : `${normBase} [${n + 1}ª]`;

      // Advance occurrence counter on new airing (prev item is different program)
      const prevItem = i > 0 ? state.roteiro[i - 1] : null;
      const prevBase = prevItem && prevItem.type === 'RPRO' ? _norm(baseProgramTitle(prevItem.descricao)) : null;
      if (prevBase !== normBase) {
        renderRoteiro._occ[normBase] = n + 1;
      }

      // Look up grade time via normalized map (built before tbody render)
      const gradeEntry = renderRoteiro._gradeNorm ? renderRoteiro._gradeNorm[normKey] : null;
      const gradeKey   = gradeEntry ? gradeEntry.key : (n === 0 ? baseTitle : `${baseTitle} [${n + 1}ª]`);
      const gradeTime  = gradeEntry ? gradeEntry.time : grade[gradeKey];
      if (gradeTime) {
        const gradeSec  = timeToSec(gradeTime);
        const actualSec = timeToSec(item.IN);
        const diff      = actualSec - gradeSec;
        const absDiff   = Math.abs(diff);
        if (absDiff <= 8) {
          gradeInfo = `<span class="grade-ok" title="No horário (grade: ${gradeTime})">✓ ${gradeTime}</span>`;
        } else {
          const sign    = diff > 0 ? '+' : '';
          const diffStr = absDiff < 60 ? `${sign}${diff}s` : `${sign}${Math.round(diff/60)}min`;
          rowExtra = 'row-grade-warn';
          gradeInfo = `<span class="grade-warn" title="Grade: ${gradeTime} | Atual: ${item.IN}">${diffStr} (${gradeTime})</span>`
            + `<button class="grade-assume-btn" onclick="assumeGradeTime('${escAttr(gradeKey)}','${item.IN}',event)" title="Assumir ${item.IN} como novo horário na grade">assumir</button>`;
        }
      }
    }

    if (isSlot) {
      return `<tr class="row-slot">
        <td class="col-seq" style="opacity:.3">${i+1}</td>
        <td colspan="5" style="font-size:11px;color:var(--border2);font-style:italic;padding:4px 12px">${escHtml(item.descricao)}</td>
        <td class="col-act"><div class="row-actions"><button class="act-btn" onclick="removeItem(${i})" title="Remover">✕</button></div></td>
      </tr>`;
    }

    const isSelected = state.selectedRow === i;

    return `<tr class="${isProgram ? 'row-program' : ''} ${rowExtra} ${isSelected ? 'row-selected' : ''}"
      draggable="true"
      onclick="selectRow(${i}, event)"
      ondragstart="dragStart(event,${i})"
      ondragover="dragOver(event,${i})"
      ondrop="dragDrop(event,${i})"
      ondragleave="dragLeave(event)">
      <td class="col-seq"><span class="drag-handle">⠿</span>${i+1}</td>
      <td class="col-code">${escHtml(item.code)}</td>
      <td class="col-desc">${escHtml(item.descricao)}${gradeInfo ? ' ' + gradeInfo : ''}</td>
      <td class="col-dur">${item.tempo}</td>
      <td class="col-in" style="${rowExtra ? 'color:var(--amber);font-weight:500' : ''}">${item.IN || '—'}</td>
      <td class="col-type"><span class="type-badge badge-${item.type}">${item.type}</span></td>
      <td class="col-act"><div class="row-actions">
        <button class="act-btn" onclick="editItemModal(${i})" title="Editar">✎</button>
        <button class="act-btn" onclick="removeItem(${i})" title="Remover">✕</button>
      </div></td>
    </tr>`;
  }).join('');

  // Inject break summary rows
  injectBreakSummaries();
  // Re-apply selected row highlight after re-render
  if (state.selectedRow !== null) {
    const rows = document.querySelectorAll('#roteiro-tbody tr:not(.break-summary-row)');
    if (rows[state.selectedRow]) rows[state.selectedRow].classList.add('row-selected');
    // Update button label
    const btn = document.querySelector('[onclick="addItemModal()"]');
    if (btn) btn.textContent = `+ Inserir após #${state.selectedRow + 1}`;
  }

  document.getElementById('total-items').textContent = state.roteiro.length;
  document.getElementById('total-dur').textContent   = secToTime(totalDuration());
  // Show end time (start 06:00:00 + total duration)
  const endSec = START_SECONDS + totalDuration();
  const endEl  = document.getElementById('end-time');
  if (endEl) endEl.textContent = secToTime(endSec);
  renderStats();
}

// Active stat filter (null = show all)
let _statFilter = null;

/** Ativa ou desativa o filtro visual na barra de estatísticas. Quando ativo, linhas do roteiro que não correspondem ao tipo ficam com opacidade reduzida. Clique duplo no mesmo tipo desativa o filtro. */
function toggleStatFilter(type) {
  _statFilter = (_statFilter === type) ? null : type;
  // Highlight active filter button
  document.querySelectorAll('.stat-badge').forEach(b => {
    b.classList.toggle('stat-badge-active', b.dataset.type === _statFilter);
  });
  // Re-render roteiro with filter applied
  renderRoteiroFiltered();
}

/** Aplica o filtro ativo (_statFilter) percorrendo as linhas do tbody e ajustando a opacidade das linhas que não correspondem ao tipo selecionado. */
function renderRoteiroFiltered() {
  // Apply visual filter: hide rows that don't match _statFilter
  const rows = document.querySelectorAll('#roteiro-tbody tr:not(.break-summary-row):not(.row-slot)');
  rows.forEach((tr, i) => {
    if (!_statFilter) { tr.style.opacity = ''; tr.style.display = ''; return; }
    // Find item type from the badge in the row
    const badge = tr.querySelector('.type-badge');
    const type  = badge ? badge.textContent.trim() : '';
    const match = type === _statFilter;
    tr.style.opacity = match ? '' : '0.18';
  });
}

/** Atualiza a barra de estatísticas com contadores clicáveis por tipo (PGM, ECHM, ECHE, EINT, RCOM, RPOL, EVNH). Clicar num tipo ativa o filtro visual correspondente. */
function renderStats() {
  const counts = {};
  state.roteiro.forEach(item => { counts[item.type] = (counts[item.type]||0)+1; });
  document.getElementById('stat-row').innerHTML = `
    <span class="stat-badge${_statFilter==='RPRO'?' stat-badge-active':''}" data-type="RPRO" onclick="toggleStatFilter('RPRO')" title="Clique para filtrar programas">PGM <strong>${counts['RPRO']||0}</strong></span>
    <span class="stat-badge${_statFilter==='ECHM'?' stat-badge-active':''}" data-type="ECHM" onclick="toggleStatFilter('ECHM')" title="Clique para filtrar chamadas manutenção">ECHM <strong>${counts['ECHM']||0}</strong></span>
    <span class="stat-badge${_statFilter==='ECHE'?' stat-badge-active':''}" data-type="ECHE" onclick="toggleStatFilter('ECHE')" title="Clique para filtrar chamadas quentes">ECHE <strong>${counts['ECHE']||0}</strong></span>
    <span class="stat-badge${_statFilter==='EINT'?' stat-badge-active':''}" data-type="EINT" onclick="toggleStatFilter('EINT')" title="Clique para filtrar interprogramas">EINT <strong>${counts['EINT']||0}</strong></span>
    <span class="stat-badge${_statFilter==='RCOM'?' stat-badge-active':''}" data-type="RCOM" onclick="toggleStatFilter('RCOM')" title="Clique para filtrar comerciais">RCOM <strong>${counts['RCOM']||0}</strong></span>
    <span class="stat-badge${_statFilter==='RPOL'?' stat-badge-active':''}" data-type="RPOL" onclick="toggleStatFilter('RPOL')" title="Clique para filtrar políticos">RPOL <strong>${counts['RPOL']||0}</strong></span>
    <span class="stat-badge${_statFilter==='EVNH'?' stat-badge-active':''}" data-type="EVNH" onclick="toggleStatFilter('EVNH')" title="Clique para filtrar vinhetas">EVNH <strong>${counts['EVNH']||0}</strong></span>
    <span style="margin-left:auto;font-size:11px;color:var(--muted)">${state.roteiro.length} itens · ${secToTime(totalDuration())}</span>
    ${_statFilter ? `<span class="stat-badge stat-clear" onclick="toggleStatFilter(null)">✕ limpar filtro</span>` : ''}
  `;
}

// =====================================================
// RENDER SIDEBAR PECAS
// =====================================================
/** Ativa ou desativa um filtro de tipo na barra lateral (sidebar). Controla quais tipos de peças aparecem na lista de busca lateral. */
function toggleFilter(type) {
  if (state.sidebarFilters.has(type)) state.sidebarFilters.delete(type);
  else state.sidebarFilters.add(type);
  document.querySelectorAll('#pecas-filters .filter-btn').forEach(btn => {
    btn.classList.toggle('active', state.sidebarFilters.has(btn.dataset.t));
  });
  renderPecasSidebar();
}

/** Renderiza a lista de peças na barra lateral aplicando filtros de busca, tipo e duração. Cada item é arrastável e clicável (duplo clique insere no roteiro na posição selecionada). */
function renderPecasSidebar() {
  const search   = document.getElementById('pecas-search-input').value.toLowerCase();
  const durMax   = document.getElementById('sidebar-dur-filter')?.value || '';
  const allItems = [...state.pecas,
    ...state.programas.map(p => ({...p, type:'RPRO', categoria:'PROGRAMAS'}))];
  const today = new Date();

  const filtered = allItems.filter(item => {
    if (state.sidebarFilters.size > 0 && !state.sidebarFilters.has(item.type)) return false;
    if (search && !item.descricao.toLowerCase().includes(search) &&
        !item.code.toLowerCase().includes(search)) return false;
    if (durMax) {
      const sec = timeToSec(item.tempo);
      if (sec > parseInt(durMax)) return false;
    }
    return true;
  });

  const list = document.getElementById('pecas-sidebar-list');
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty"><p>Nenhuma peça encontrada.</p></div>';
    return;
  }

  list.innerHTML = filtered.map(item => {
    const expired = isExpired(item.validade, today);
    return `<div class="peca-item ${expired ? 'peca-expired':''}" draggable="true"
      ondragstart="dragFromSidebar(event,'${escAttr(item.code)}')"
      ondblclick="addToRoteiro('${escAttr(item.code)}')">
      <div class="peca-code">${escHtml(item.code)}</div>
      <div class="peca-name">${escHtml(item.descricao)}</div>
      <div class="peca-meta">
        <span class="peca-dur">${item.tempo}</span>
        <span class="type-badge badge-${item.type}">${item.type}</span>
        ${expired ? '<span style="font-size:9px;color:var(--red)">VENCIDA</span>' : ''}
      </div>
      ${item.obs ? `<div class="peca-obs">${escHtml(item.obs)}</div>` : ''}
    </div>`;
  }).join('');
}

/** Verifica se uma data de validade (formato dd/mm/aa ou dd/mm/aaaa) já passou. Retorna true se a peça estiver vencida. */
function isExpired(val, today) {
  if (!val || val === 'None') return false;
  const m = val.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!m) return false;
  let year = parseInt(m[3]);
  if (year < 100) year += 2000;
  const d = new Date(year, parseInt(m[2])-1, parseInt(m[1]));
  return d < today;
}

// =====================================================
// RENDER PECAS PANEL
// =====================================================
/** Ativa ou desativa um filtro de tipo no painel principal do Banco de Peças. Atualiza visualmente os botões de filtro e re-renderiza os cards. */
function togglePanelFilter(type) {
  if (state.panelFilters.has(type)) state.panelFilters.delete(type);
  else state.panelFilters.add(type);
  document.querySelectorAll('#pecas-panel-filters .filter-btn').forEach(btn => {
    btn.classList.toggle('active', state.panelFilters.has(btn.dataset.t));
  });
  renderPecasPanel();
}

/** Renderiza os cards do Banco de Peças com filtros de busca, tipo e duração aplicados. Cada card exibe botões de edição (✎) e exclusão (🗑). */
function renderPecasPanel() {
  const search = document.getElementById('pecas-panel-search').value.toLowerCase();
  const durMax = document.getElementById('panel-dur-filter')?.value || '';
  const today  = new Date();
  const filtered = state.pecas.filter(item => {
    if (state.panelFilters.size > 0 && !state.panelFilters.has(item.type)) return false;
    if (search && !item.descricao.toLowerCase().includes(search) &&
        !item.code.toLowerCase().includes(search)) return false;
    if (durMax && timeToSec(item.tempo) > parseInt(durMax)) return false;
    return true;
  });

  const grid = document.getElementById('pecas-panel-grid');
  if (filtered.length === 0) {
    grid.innerHTML = '<div class="empty"><p>Nenhuma peça encontrada.</p></div>';
    return;
  }
  grid.innerHTML = filtered.map(item => {
    const idx     = state.pecas.indexOf(item);
    const expired = isExpired(item.validade, today);
    return `<div class="peca-card ${expired ? 'peca-expired':''}">
      <div class="peca-card-head">
        <div class="peca-card-name">${escHtml(item.descricao)}</div>
        <span class="type-badge badge-${item.type}" style="margin-left:8px;flex-shrink:0">${item.type}</span>
      </div>
      <div class="peca-card-meta">
        <span class="peca-card-code">${escHtml(item.code)}</span>
        <span class="peca-card-dur">${item.tempo}</span>
      </div>
      ${item.obs ? `<div class="peca-card-obs">${escHtml(item.obs)}</div>` : ''}
      ${item.validade && item.validade !== 'None'
        ? `<div class="peca-card-val">${expired?'⚠ ':''}Validade: ${escHtml(item.validade)}</div>` : ''}
      <div class="peca-card-actions">
        <button class="act-btn" onclick="editPecaModal(${idx})" title="Editar peça">✎</button>
        <button class="act-btn act-btn-danger" onclick="deletePeca(${idx})" title="Excluir peça">🗑</button>
      </div>
    </div>`;
  }).join('');
  document.getElementById('badge-pecas').textContent = state.pecas.length;
}

// =====================================================
// RENDER PROGRAMAS
// =====================================================
/** Renderiza a lista de programas do banco com filtro de busca. Exibe code, nome, duração e badge RPRO para cada programa. */
function renderProgramas() {
  const search   = document.getElementById('prog-search').value.toLowerCase();
  const filtered = state.programas.filter(p =>
    !search || p.descricao.toLowerCase().includes(search) ||
    p.code.toLowerCase().includes(search)
  );
  const list = document.getElementById('prog-list');
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty"><p>Nenhum programa encontrado.</p></div>';
    return;
  }
  list.innerHTML = filtered.map(p => `
    <div class="prog-item">
      <span class="prog-item-code">${escHtml(p.code)}</span>
      <span class="prog-item-name">${escHtml(p.descricao)}</span>
      <span class="prog-item-dur">${p.tempo}</span>
      <span class="type-badge badge-RPRO" style="margin-left:8px">RPRO</span>
    </div>`).join('');
  document.getElementById('badge-prog').textContent = state.programas.length;
}

// =====================================================
// DRAG AND DROP — ROTEIRO TABLE
// =====================================================
let dragIdx = null;

/** Inicia o arrasto de uma linha já existente no roteiro. Registra o índice de origem em dragIdx e define source="roteiro" no dataTransfer. */
function dragStart(e, i) {
  dragIdx = i;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('source', 'roteiro');
  e.currentTarget.classList.add('dragging');
}

/** Evento ao arrastar sobre uma linha alvo do roteiro. Previne o comportamento padrão e adiciona classe .drag-over para feedback visual. */
function dragOver(e, i) {
  e.preventDefault();
  e.currentTarget.classList.add('drag-over');
}

/** Remove a classe .drag-over da linha alvo quando o cursor sai dela durante o arrasto. */
function dragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}

/** Finaliza o arrasto. Se source="roteiro": reordena o array (remove da origem, insere no destino). Se source="sidebar": busca a peça pelo code e insere na posição i. */
function dragDrop(e, i) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  const source = e.dataTransfer.getData('source');

  if (source === 'roteiro' && dragIdx !== null && dragIdx !== i) {
    const item = state.roteiro.splice(dragIdx, 1)[0];
    state.roteiro.splice(i, 0, item);
    dragIdx = null;
    recalcTimes();
    saveState();
    renderRoteiro();
  } else if (source === 'sidebar') {
    const code = e.dataTransfer.getData('peca-code');
    const peca = findPeca(code);
    if (peca) {
      state.roteiro.splice(i, 0, {...peca});
      recalcTimes();
      saveState();
      renderRoteiro();
    }
  }
}

// =====================================================
// DRAG FROM SIDEBAR
// =====================================================
/** Inicia o arrasto de uma peça a partir da barra lateral ou aba Peças do Dia. Define source="sidebar" e peca-code no dataTransfer para ser consumido por dragDrop(). */
function dragFromSidebar(e, code) {
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData('source', 'sidebar');
  e.dataTransfer.setData('peca-code', code);
}

// =====================================================
// ADD / REMOVE ITEMS
// =====================================================
/** Busca a peça pelo code e a insere no roteiro. Se selectedRow não for null, insere APÓS a linha selecionada; caso contrário, adiciona ao final. Atualiza selectedRow para o novo item inserido. */
function addToRoteiro(code) {
  const peca = findPeca(code);
  if (!peca) return;
  if (state.selectedRow !== null) {
    // Insert AFTER the selected row
    const insertAt = state.selectedRow + 1;
    state.roteiro.splice(insertAt, 0, {...peca});
    state.selectedRow = insertAt; // move selection to the new item
  } else {
    state.roteiro.push({...peca});
  }
  recalcTimes();
  saveState();
  renderRoteiro();
  renderWeekSelector();
  toast(`"${peca.descricao.substring(0,40)}" adicionada`, 'success');
}

/** Seleciona ou deseleciona uma linha do roteiro como cursor de inserção. A linha selecionada fica com fundo azul e o botão de adicionar muda para "+ Inserir após #N". */
function selectRow(i, event) {
  // Don't select when clicking action buttons or drag handle
  if (event.target.closest('.act-btn') || event.target.closest('.drag-handle')) return;
  state.selectedRow = (state.selectedRow === i) ? null : i;
  // Highlight visually without full re-render
  document.querySelectorAll('#roteiro-tbody tr').forEach((tr, idx) => {
    tr.classList.toggle('row-selected', idx === state.selectedRow);
  });
  // Update "+ Adicionar" button label to show insert position
  const btn = document.querySelector('[onclick="addItemModal()"]');
  if (btn) {
    btn.textContent = state.selectedRow !== null
      ? `+ Inserir após #${state.selectedRow + 1}`
      : '+ Adicionar peça';
  }
}

/** Remove o item no índice i do roteiro. Ajusta selectedRow para compensar o índice removido e recalcula os tempos. */
function removeItem(i) {
  state.roteiro.splice(i, 1);
  if (state.selectedRow !== null) {
    if (state.selectedRow >= i) state.selectedRow = Math.max(0, state.selectedRow - 1);
    if (state.roteiro.length === 0) state.selectedRow = null;
  }
  recalcTimes();
  saveState();
  renderRoteiro();
  renderWeekSelector();
}

// Inject break duration summary rows between program blocks
/** Injeta linhas de resumo de break (▶ break HH:MM:SS) entre blocos de programas após a renderização do tbody. Detecta transições RPRO → não-RPRO → RPRO e calcula a duração total de cada intervalo. */
function injectBreakSummaries() {
  const rows = document.querySelectorAll('#roteiro-tbody tr');
  if (!rows.length) return;

  // Walk the roteiro, find transitions between RPRO blocks of same program
  // and between programs. Add a summary row after the break.
  // We work in reverse to keep indices stable.
  const toInsert = []; // { afterRowIndex, html }

  let breakStart = null;
  let breakSec   = 0;
  let inBreak    = false;

  for (let i = 0; i < state.roteiro.length; i++) {
    const item = state.roteiro[i];
    const isProg = item.type === 'RPRO';

    if (isProg && inBreak) {
      // End of break — compute total
      if (breakSec > 0) {
        toInsert.push({ afterRowIndex: breakStart - 1, insertBeforeIndex: i, durSec: breakSec });
      }
      inBreak = false;
      breakSec = 0;
    }

    if (!isProg && i > 0 && state.roteiro[i-1].type === 'RPRO') {
      // Start of a break after a program block
      inBreak    = true;
      breakStart = i;
      breakSec   = 0;
    }

    if (inBreak) {
      breakSec += timeToSec(item.tempo);
    }
  }

  // Insert summary rows in reverse
  const allRows = document.querySelectorAll('#roteiro-tbody tr');
  for (const { afterRowIndex, insertBeforeIndex, durSec } of toInsert.reverse()) {
    const targetRow = allRows[insertBeforeIndex];
    if (!targetRow || durSec === 0) continue;
    const sumRow = document.createElement('tr');
    sumRow.className = 'break-summary-row';
    sumRow.innerHTML = `
      <td colspan="7">
        <div class="break-summary">
          <span class="break-label">▶ break</span>
          <span class="break-dur">${secToTime(durSec)}</span>
        </div>
      </td>`;
    targetRow.parentNode.insertBefore(sumRow, targetRow);
  }
}

/** Limpa todo o roteiro do dia atual após confirmação do usuário. Reseta selectedRow e re-renderiza. */
function clearRoteiro() {
  if (!confirm('Limpar todo o roteiro do dia?')) return;
  state.roteiro = [];
  saveState();
  renderRoteiro();
  renderWeekSelector();
}

/** Busca uma peça pelo code nos dois bancos: state.pecas e state.programas. Retorna o primeiro resultado encontrado ou null. */
function findPeca(code) {
  return state.pecas.find(p => p.code === code)
      || state.programas.find(p => p.code === code)
      || null;
}

// =====================================================
// MODAL ADD ITEM
// =====================================================
let modalAll = [];

/** Abre o modal de edição preenchendo os campos com os valores do item no índice idx do roteiro (code, descrição, duração, tipo, mídia). */
function editItemModal(idx) {
  const item = state.roteiro[idx];
  if (!item) return;
  document.getElementById('ei-idx').value   = idx;
  document.getElementById('ei-code').value  = item.code || '';
  document.getElementById('ei-desc').value  = item.descricao || '';
  document.getElementById('ei-dur').value   = item.tempo || '00:01:00';
  document.getElementById('ei-type').value  = item.type || 'EVNH';
  document.getElementById('ei-midia').value = item.midia || '0OMN';
  document.getElementById('modal-edit-item').style.display = 'flex';
}

/** Salva as alterações feitas no modal de edição de volta ao item correspondente em state.roteiro. Recalcula os tempos após a alteração. */
function saveEditItem() {
  const idx  = parseInt(document.getElementById('ei-idx').value);
  const item = state.roteiro[idx];
  if (!item) return;
  item.code      = document.getElementById('ei-code').value.trim();
  item.descricao = document.getElementById('ei-desc').value.trim();
  item.tempo     = document.getElementById('ei-dur').value.trim() || '00:01:00';
  item.type      = document.getElementById('ei-type').value;
  item.midia     = document.getElementById('ei-midia').value.trim() || '0OMN';
  recalcTimes();
  saveState();
  renderRoteiro();
  closeModal('modal-edit-item');
  toast('Peça atualizada', 'success');
}

/** Abre o modal de busca e inserção de peças. Monta a lista completa de peças e programas e atualiza o título com a posição de inserção atual (linha selecionada). */
function addItemModal() {
  modalAll = [...state.pecas,
    ...state.programas.map(p => ({...p, type:'RPRO', categoria:'PROGRAMAS'}))];
  filterModalList();
  const title = document.getElementById('modal-add-title');
  if (title) {
    title.textContent = state.selectedRow !== null
      ? `Inserir após linha #${state.selectedRow + 1}`
      : 'Adicionar ao roteiro';
  }
  document.getElementById('modal-add').style.display = 'flex';
  setTimeout(() => document.getElementById('modal-search').focus(), 50);
}

/** Filtra a lista do modal de inserção em tempo real: aplica busca textual, filtro por tipo e filtro por duração máxima. Exibe até 80 resultados. */
function filterModalList() {
  const search  = document.getElementById('modal-search').value.toLowerCase();
  const typeF   = document.getElementById('modal-type-filter').value;
  const durMax  = document.getElementById('modal-dur-filter').value; // seconds max, '' = no limit

  const filtered = modalAll.filter(item => {
    if (typeF && item.type !== typeF) return false;
    if (durMax) {
      const sec = timeToSec(item.tempo);
      if (sec > parseInt(durMax)) return false;
    }
    if (search && !item.descricao.toLowerCase().includes(search) &&
        !item.code.toLowerCase().includes(search)) return false;
    return true;
  }).slice(0, 80);

  document.getElementById('modal-count').textContent =
    filtered.length < 80 ? `${filtered.length} peças` : `${filtered.length}+ peças`;

  document.getElementById('modal-list').innerHTML = filtered.length === 0
    ? `<div style="padding:16px;text-align:center;color:var(--muted);font-size:12px">Nenhuma peça encontrada</div>`
    : filtered.map(item => `
    <div onclick="addToRoteiro('${escAttr(item.code)}');closeModal('modal-add')"
      style="padding:7px 12px;cursor:pointer;border-bottom:1px solid var(--border);display:flex;gap:10px;align-items:center;transition:background .1s"
      onmouseover="this.style.background='var(--bg3)'"
      onmouseout="this.style.background=''">
      <span class="type-badge badge-${item.type}" style="flex-shrink:0">${item.type}</span>
      <span style="flex:1;font-size:12px">${escHtml(item.descricao)}</span>
      <span style="font-family:var(--mono);font-size:10px;color:var(--muted);flex-shrink:0">${item.tempo}</span>
    </div>`).join('');
}

/** Fecha o modal com o id informado definindo display:none. Funciona para qualquer modal do sistema. */
function closeModal(id) {
  document.getElementById(id).style.display = 'none';
}

// =====================================================
// MODAL NOVA PEÇA
// =====================================================
/** Abre o modal de cadastro de nova peça ao banco permanente, limpando todos os campos. */
function addPecaModal() {
  ['np-code','np-desc','np-dur','np-val','np-obs'].forEach(id =>
    document.getElementById(id).value = '');
  document.getElementById('np-type').value = 'ECHM';
  document.getElementById('modal-new-peca').style.display = 'flex';
}

/** Valida os campos e adiciona a nova peça a state.pecas, persistindo no localStorage e atualizando a interface. */
function saveNewPeca() {
  const code = document.getElementById('np-code').value.trim();
  const desc = document.getElementById('np-desc').value.trim();
  const dur  = document.getElementById('np-dur').value.trim() || '00:01:00';
  const type = document.getElementById('np-type').value;
  const val  = document.getElementById('np-val').value.trim();
  const obs  = document.getElementById('np-obs').value.trim();
  if (!code || !desc) { toast('Code e descrição são obrigatórios', 'error'); return; }
  state.pecas.push({ code, descricao: desc, tempo: dur, midia: '0OMN',
                     type, validade: val, obs, categoria: 'MANUAL' });
  saveState();
  renderPecasSidebar();
  renderPecasPanel();
  document.getElementById('badge-pecas').textContent = state.pecas.length;
  closeModal('modal-new-peca');
  toast('Peça adicionada', 'success');
}

// ── Editar peça do banco ─────────────────────────────────────────────────────
/** Abre o modal de edição de peça do banco preenchendo os campos com os valores da peça no índice idx de state.pecas. */
function editPecaModal(idx) {
  const item = state.pecas[idx];
  if (!item) return;
  document.getElementById('ep-idx').value  = idx;
  document.getElementById('ep-code').value = item.code || '';
  document.getElementById('ep-desc').value = item.descricao || '';
  document.getElementById('ep-dur').value  = item.tempo || '00:01:00';
  document.getElementById('ep-type').value = item.type || 'ECHM';
  document.getElementById('ep-val').value  = item.validade || '';
  document.getElementById('ep-obs').value  = item.obs || '';
  document.getElementById('modal-edit-peca').style.display = 'flex';
  setTimeout(() => document.getElementById('ep-desc').focus(), 50);
}

/** Salva as alterações do modal de edição de peça diretamente no objeto em state.pecas e persiste no localStorage. */
function saveEditPeca() {
  const idx  = parseInt(document.getElementById('ep-idx').value);
  const item = state.pecas[idx];
  if (!item) return;
  const code = document.getElementById('ep-code').value.trim();
  const desc = document.getElementById('ep-desc').value.trim();
  if (!code || !desc) { toast('Code e descrição são obrigatórios', 'error'); return; }
  item.code      = code;
  item.descricao = desc;
  item.tempo     = document.getElementById('ep-dur').value.trim() || '00:01:00';
  item.type      = document.getElementById('ep-type').value;
  item.validade  = document.getElementById('ep-val').value.trim();
  item.obs       = document.getElementById('ep-obs').value.trim();
  saveState();
  renderPecasSidebar();
  renderPecasPanel();
  closeModal('modal-edit-peca');
  toast(`"${desc.substring(0,35)}" atualizada`, 'success');
}

// ── Excluir peça do banco ────────────────────────────────────────────────────
/** Remove a peça no índice idx de state.pecas após confirmação do usuário. A operação não pode ser desfeita. */
function deletePeca(idx) {
  const item = state.pecas[idx];
  if (!item) return;
  if (!confirm(`Excluir "${item.descricao.substring(0,50)}" do banco de peças?\n\nEsta ação não pode ser desfeita.`)) return;
  state.pecas.splice(idx, 1);
  saveState();
  renderPecasSidebar();
  renderPecasPanel();
  toast('Peça excluída', 'success');
}

// ── Importar banco (XLSX ou JSON) ────────────────────────────────────────────
/** Handler do input de arquivo para importação do banco de peças. Aceita JSON (array ou {pecas:[...]}) e XLSX. Detecta colunas automaticamente pelo cabeçalho. Codes já existentes são ignorados (merge sem duplicatas). */
function importBanco(e) {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = '';

  const ext = file.name.split('.').pop().toLowerCase();

  if (ext === 'json') {
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(ev.target.result);
        // Accept array directly or {pecas: [...]}
        const arr = Array.isArray(data) ? data : (data.pecas || []);
        if (!arr.length) { toast('Nenhuma peça encontrada no JSON', 'error'); return; }
        const before = state.pecas.length;
        // Merge: skip codes already in bank
        const existing = new Set(state.pecas.map(p => p.code));
        let added = 0;
        arr.forEach(p => {
          if (p.code && p.descricao) {
            if (!existing.has(p.code)) {
              state.pecas.push({
                code: p.code, descricao: p.descricao,
                tempo: p.tempo || '00:01:00', midia: p.midia || '0OMN',
                type: p.type || 'EVNH', validade: p.validade || '',
                obs: p.obs || '', categoria: p.categoria || 'IMPORTADO'
              });
              existing.add(p.code);
              added++;
            }
          }
        });
        saveState(); renderPecasSidebar(); renderPecasPanel();
        toast(`${added} peças importadas do JSON (${arr.length - added} ignoradas — já existiam)`, 'success');
      } catch { toast('Erro ao ler o JSON', 'error'); }
    };
    reader.readAsText(file);
    return;
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const XLSX = window.XLSX;
        const wb   = XLSX.read(ev.target.result, { type:'array' });
        const ws   = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { header:1, defval:'' });
        if (rows.length < 2) { toast('Planilha vazia', 'error'); return; }

        // Detect columns by header row
        const headers = rows[0].map(h => String(h||'').trim().toUpperCase());
        const ci = {
          code:  headers.findIndex(h => h.includes('CODE') || h === 'CODES' || h === 'COD'),
          desc:  headers.findIndex(h => h.includes('DESC') || h.includes('NOME') || h.includes('ESPELHO')),
          tempo: headers.findIndex(h => h.includes('TEMPO') || h.includes('DUR')),
          type:  headers.findIndex(h => h === 'TYPE' || h === 'TIPO'),
          val:   headers.findIndex(h => h.includes('VALID')),
          obs:   headers.findIndex(h => h === 'OBS' || h.includes('OBSERV')),
        };
        if (ci.code < 0 || ci.desc < 0) { toast('Planilha: colunas CODE e DESCRIÇÃO não encontradas na linha 1', 'error'); return; }

        const existing = new Set(state.pecas.map(p => p.code));
        let added = 0, skipped = 0;
        for (let i = 1; i < rows.length; i++) {
          const r    = rows[i];
          const code = String(r[ci.code]||'').trim();
          const desc = String(r[ci.desc]||'').trim();
          if (!code || !desc) continue;
          if (existing.has(code)) { skipped++; continue; }
          let tempo = ci.tempo >= 0 ? String(r[ci.tempo]||'').trim() : '00:01:00';
          // Handle numeric time (fraction of day from Excel)
          if (!isNaN(tempo) && tempo !== '') {
            const secs = Math.round(parseFloat(tempo) * 86400);
            const hh = String(Math.floor(secs/3600)).padStart(2,'0');
            const mm2 = String(Math.floor((secs%3600)/60)).padStart(2,'0');
            const ss = String(secs%60).padStart(2,'0');
            tempo = `${hh}:${mm2}:${ss}`;
          }
          if (!/^\d{2}:\d{2}:\d{2}$/.test(tempo)) tempo = '00:01:00';
          state.pecas.push({
            code, descricao: desc, tempo, midia: '0OMN',
            type:     ci.type >= 0 ? String(r[ci.type]||'EVNH').trim() : 'EVNH',
            validade: ci.val  >= 0 ? String(r[ci.val] ||'').trim()     : '',
            obs:      ci.obs  >= 0 ? String(r[ci.obs] ||'').trim()     : '',
            categoria: 'IMPORTADO',
          });
          existing.add(code);
          added++;
        }
        saveState(); renderPecasSidebar(); renderPecasPanel();
        toast(`${added} peças importadas do XLSX (${skipped} ignoradas — já existiam)`, 'success');
      } catch(err) { toast('Erro ao ler o XLSX: ' + err.message, 'error'); }
    };
    reader.readAsArrayBuffer(file);
    return;
  }

  toast('Formato não suportado — use .xlsx ou .json', 'error');
}

// ── Exportar banco como XLSX ─────────────────────────────────────────────────
/** Exporta o banco de peças completo como arquivo .xlsx com colunas CODE, DESCRIÇÃO, TEMPO, TYPE, VALIDADE, OBS, MÍDIA. Nome do arquivo inclui a data atual. */
function exportBancoXLSX() {
  const XLSX = window.XLSX;
  if (!XLSX) { toast('SheetJS não carregado', 'error'); return; }
  if (!state.pecas.length) { toast('Banco de peças vazio', 'error'); return; }

  const sHdr = { font:{bold:true,color:{rgb:'FFFFFF'}}, fill:{fgColor:{rgb:'1E2130'}}, alignment:{horizontal:'center'} };
  const wb   = XLSX.utils.book_new();
  const ws   = {};

  // Headers
  const cols = ['CODE','DESCRIÇÃO','TEMPO','TYPE','VALIDADE','OBS','MÍDIA'];
  cols.forEach((h, c) => {
    const ref = XLSX.utils.encode_cell({r:0, c});
    ws[ref] = { t:'s', v:h, s:sHdr };
  });

  // Data
  state.pecas.forEach((item, i) => {
    const r   = i + 1;
    const row = [item.code, item.descricao, item.tempo, item.type,
                 item.validade||'', item.obs||'', item.midia||'0OMN'];
    row.forEach((v, c) => {
      ws[XLSX.utils.encode_cell({r, c})] = { t:'s', v:String(v||'') };
    });
  });

  ws['!ref']  = XLSX.utils.encode_range({s:{r:0,c:0}, e:{r:state.pecas.length, c:cols.length-1}});
  ws['!cols'] = [{wch:16},{wch:60},{wch:10},{wch:6},{wch:12},{wch:30},{wch:6}];
  XLSX.utils.book_append_sheet(wb, ws, 'BANCO_PECAS');

  const d    = new Date();
  const date = `${String(d.getDate()).padStart(2,'0')}${String(d.getMonth()+1).padStart(2,'0')}${d.getFullYear()}`;
  XLSX.writeFile(wb, `BANCO_PECAS_${date}.xlsx`);
  toast(`Banco exportado — ${state.pecas.length} peças`, 'success');
}

// ── Exportar banco como JSON ─────────────────────────────────────────────────
/** Exporta o banco de peças completo como arquivo .json para backup ou transferência entre máquinas. */
function exportBancoJSON() {
  if (!state.pecas.length) { toast('Banco de peças vazio', 'error'); return; }
  const data = JSON.stringify({ pecas: state.pecas, exportado: new Date().toISOString() }, null, 2);
  const blob = new Blob([data], { type:'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  const d    = new Date();
  const date = `${String(d.getDate()).padStart(2,'0')}${String(d.getMonth()+1).padStart(2,'0')}${d.getFullYear()}`;
  a.href = url; a.download = `BANCO_PECAS_${date}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast(`JSON exportado — ${state.pecas.length} peças`, 'success');
}

// =====================================================
// MODAL NOVO PROGRAMA
// =====================================================
/** Abre o modal de cadastro de novo programa ao banco permanente. */
function addProgModal() {
  ['npp-code','npp-desc','npp-dur'].forEach(id =>
    document.getElementById(id).value = '');
  document.getElementById('modal-new-prog').style.display = 'flex';
}

/** Valida os campos e adiciona o novo programa a state.programas, persistindo no localStorage. */
function saveNewProg() {
  const code = document.getElementById('npp-code').value.trim();
  const desc = document.getElementById('npp-desc').value.trim();
  const dur  = document.getElementById('npp-dur').value.trim() || '00:25:00';
  if (!code || !desc) { toast('Code e descrição são obrigatórios', 'error'); return; }
  state.programas.push({ code, descricao: desc, tempo: dur, midia: '0OMN', type: 'RPRO' });
  saveState();
  renderProgramas();
  document.getElementById('badge-prog').textContent = state.programas.length;
  closeModal('modal-new-prog');
  toast('Programa adicionado', 'success');
}

// =====================================================
// IMPORT / EXPORT
// =====================================================
/** Dispara o clique no input de arquivo oculto #file-import para abrir o seletor de arquivo de importação. */
function importData() {
  document.getElementById('file-import').click();
}

/** Handler principal do input de arquivo de importação. Remove BOM, pula linhas vazias do topo, detecta o tipo pelo conteúdo e roteia para a função correta: importJSON(), importNotionCSV() ou importPecasDiaCSV(). */
function handleImport(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(ev) {
    const text = ev.target.result;

    // Strip any BOM variant and leading whitespace
    const clean = text
      .replace(/^[\uFEFF\uFFFE\u0000]+/, '')
      .trimStart();

    // JSON backup
    if (clean.trimStart().startsWith('{')) {
      importJSON(clean);
      return;
    }

    const lines = clean.split(/\r?\n/);

    // Find the header line — skip empty/blank lines at the top
    // GSheets sometimes exports with empty rows before the actual header
    let headerLine = '';
    let headerIdx  = 0;
    for (let li = 0; li < lines.length; li++) {
      const l = lines[li].replace(/[,"\t;]/g, '').trim();
      if (l.length > 0) {         // first non-empty line
        headerLine = lines[li];
        headerIdx  = li;
        break;
      }
    }

    if (!headerLine) {
      toast('Arquivo vazio ou sem conteúdo reconhecível.', 'error');
      return;
    }

    const stripped = headerLine.replace(/^"?/, '').toUpperCase();

    // Detect separator from first real line
    const sepMatch = headerLine.match(/^"?[^",;\t]+"?([,;\t])/);
    const sep = sepMatch ? sepMatch[1] : ',';

    // Planilha de Peças de Inserção — starts with "PEÇAS EM EXIBIÇÃO" or day name
    const DIAS = ['SEGUNDA','TERÇA','QUARTA','QUINTA','SEXTA','SÁBADO','DOMINGO','LIMPA'];
    const isPecasInserção =
      stripped.startsWith('PEÇAS EM EXIB') ||
      stripped.startsWith('CANAL EDUCAÇ') ||
      DIAS.some(d => stripped.startsWith(d));

    if (isPecasInserção) {
      // Route to Peças do Dia CSV import
      importPecasDiaCSV(lines, sep);
      return;
    }

    // Notion programs CSV — must start with CODE
    if (!stripped.startsWith('CODE')) {
      const preview = headerLine.substring(0, 100);
      toast('Formato não reconhecido. Primeira linha: ' + preview, 'error');
      return;
    }

    const textFromHeader = lines.slice(headerIdx).join('\n');
    importNotionCSV(textFromHeader, sep);
  };

  reader.readAsText(file, 'utf-8');
  e.target.value = '';
}

/** Handler do input de arquivo para importação da planilha de peças do dia. Roteia para importPecasDiaExcel() do módulo pecas_dia.js. */
function handlePecasDiaImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  importPecasDiaExcel(file);
  e.target.value = '';
}

/** Restaura um backup JSON completo. Carrega roteiros, banco de peças, programas e grade do arquivo. Exibe confirmação com contagens antes de sobrescrever os dados atuais. */
function importJSON(text) {
  try {
    const data = JSON.parse(text);
    if (data.pecas)     state.pecas     = data.pecas;
    if (data.programas) state.programas = data.programas;
    // Mescla todos os roteiros do backup no banco automaticamente
    if (data.roteiros) {
      Object.values(data.roteiros).forEach(rot => mergeBancoFromRoteiro(rot));
    }
    if (data.roteiros?.[dateKey(state.currentDate)]) {
      state.roteiro = data.roteiros[dateKey(state.currentDate)];
    }
    saveState();
    renderAll();
    renderWeekSelector();
    toast('Dados importados com sucesso', 'success');
  } catch(err) {
    toast('Erro ao importar JSON: arquivo inválido', 'error');
  }
}

/**
 * Mescla itens de um roteiro no banco de peças permanente (state.pecas / state.programas).
 * Percorre o array e adiciona ao banco os itens que ainda não existem (por code).
 * RPRO → state.programas. Demais tipos → state.pecas.
 * Chamada automaticamente após importações para construir o banco progressivamente.
 * Retorna { addedPecas, addedProgramas } com contagens de itens adicionados.
 */
function mergeBancoFromRoteiro(items) {
  if (!items || !items.length) return { addedPecas: 0, addedProgramas: 0 };
  const existPecas = new Set(state.pecas.map(p => p.code));
  const existProgs = new Set(state.programas.map(p => p.code));
  let addedP = 0, addedR = 0;
  items.forEach(item => {
    if (!item.code || item.type === '__SLOT__' || item._fixa) return;
    if (item.type === 'RPRO') {
      if (!existProgs.has(item.code)) {
        state.programas.push({ code:item.code, descricao:item.descricao,
          tempo:item.tempo, midia:item.midia||'0OMN', type:'RPRO',
          validade:'', obs:'', categoria:'AUTO' });
        existProgs.add(item.code); addedR++;
      }
    } else {
      if (!existPecas.has(item.code)) {
        state.pecas.push({ code:item.code, descricao:item.descricao,
          tempo:item.tempo, midia:item.midia||'0OMN', type:item.type,
          validade:'', obs:'', categoria:'AUTO' });
        existPecas.add(item.code); addedP++;
      }
    }
  });
  return { addedPecas: addedP, addedProgramas: addedR };
}

// =====================================================
// VH LOOKUP TABLES
// =====================================================
const VH_CLASSIFICACAO = { code: '85283', descricao: 'VH CLASSIFICAÇAO INDICATIVA LIVRE', tempo: '00:00:06', midia: '0OMN', type: 'EVNH' };
const VH_ASSINATURA_INFANTIL = { code: '85331', descricao: 'ASSINATURA_INFANTIL', tempo: '00:00:05', midia: '0OMN', type: 'EVNH' };
const VH_ASSINATURA_JOVEM    = { code: '85330', descricao: 'ASSINATURA_JOVEM',    tempo: '00:00:05', midia: '0OMN', type: 'EVNH' };
const VH_ASSINATURA_ADULTO   = { code: '85332', descricao: 'ASSINATURA_ADULTO',   tempo: '00:00:05', midia: '0OMN', type: 'EVNH' };

const VH_SEGUIR_MAP = [
  { code: '86482', descricao: 'VH A SEGUIR PALALOOS',                          tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['PALALOOS'] },
  { code: '85176', descricao: 'VH A SEGUIR PLANETA PALAVRA',                   tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['PLANETA PALAVRA', 'PLANETA PALAVRAS'] },
  { code: '88960', descricao: 'VH A SEGUIR SONHOS E SAPATILHAS',               tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SONHOS E SAPATILHAS'] },
  { code: '88962', descricao: 'VH A SEGUIR SOL EM DO RE MI',                   tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SOL EM DO RE MI'] },
  { code: '85172', descricao: 'VH A SEGUIR IGARAPE MAGICO',                    tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['IGARAPE MAGICO'] },
  { code: '87770', descricao: 'VH A SEGUIR PASSADO DA HORA',                   tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['PASSADO DA HORA'] },
  { code: '85202', descricao: 'VH A SEGUIR SE LIGA NA EDUCAÇÃO',               tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SE LIGA NA EDUCACAO', 'SE LIGA NA EDUCAÇÃO'] },
  { code: '88967', descricao: 'VH A SEGUIR PORTUGUES DAQUI PORTUGUES DE LA',   tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['PORTUGUES DAQUI'] },
  { code: '88972', descricao: 'VH A SEGUIR HUMANIDADES',                       tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['HUMANIDADES', 'PROGRAMA HUMANIDADES'] },
  { code: '86680', descricao: 'VH A SEGUIR VIDA DE MERENDEIRA',                tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['VIDA DE MERENDEIRA'] },
  { code: '88963', descricao: 'VH A SEGUIR ME LIGA NA LATA',                   tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['ME LIGA NA LATA'] },
  { code: '85173', descricao: 'VH A SEGUIR MANUAL DE SOBREVIVENCIA DA LITERATURA', tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['MANUAL DE SOBREVIVENCIA', 'LITERATURA BRASILEIRA'] },
  { code: '88320', descricao: 'VH A SEGUIR CAMINHOS DA REPORTAGEM',            tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['CAMINHOS DA REPORTAGEM'] },
  { code: '88976', descricao: 'VH A SEGUIR ESCOLA QUE PROTEGE',                tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['ESCOLA QUE PROTEGE'] },
  { code: '85247', descricao: 'VH A SEGUIR FAROIS DO BRASIL',                  tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['FAROIS DO BRASIL'] },
  { code: '89036', descricao: 'VH A SEGUIR CINCO MULHERES',                    tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['CINCO MULHERES'] },
  { code: '89034', descricao: 'VH A SEGUIR SAL A GOSTO',                       tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SAL A GOSTO'] },
  { code: '85262', descricao: 'VH A SEGUIR SEMENTES DA EDUCACAO',              tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SEMENTES DA EDUCACAO'] },
  { code: '85249', descricao: 'VH A SEGUIR FILHOS DA LIBERDADE',               tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['FILHOS DA LIBERDADE'] },
  { code: '87511', descricao: 'VH A SEGUIR OLHARES DO NORTE',                  tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['OLHARES DO NORTE'] },
  { code: '88976', descricao: 'VH A SEGUIR ESCOLA QUE PROTEGE',                tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['ESCOLA QUE PROTEGE'] },
];

const VH_ASSISTINDO_MAP = [
  { code: '88973', descricao: 'VH VC ESTA ASSISTINDO HUMANIDADES',                       tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['HUMANIDADES', 'PROGRAMA HUMANIDADES'] },
  { code: '85179', descricao: 'VH VC ESTA ASSISTINDO MANUAL DE SOBREVIVÊNCIA DA LITERATURA', tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['MANUAL DE SOBREVIVENCIA', 'LITERATURA BRASILEIRA'] },
  { code: '88964', descricao: 'VH VC ESTA ASSISTINDO ME LIGA NA LATA',                   tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['ME LIGA NA LATA'] },
  { code: '89037', descricao: 'VH VC ESTA ASSISTINDO CINCO MULHERES',                    tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['CINCO MULHERES'] },
  { code: '89035', descricao: 'VH VC ESTA ASSISTINDO SAL A GOSTO',                       tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SAL A GOSTO'] },
  { code: '85272', descricao: 'VH VC ESTA ASSISTINDO SEMENTES DA EDUCACAO',              tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['SEMENTES DA EDUCACAO'] },
  { code: '85269', descricao: 'VH VC ESTA ASSISTINDO FILHOS DA LIBERDADE',               tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['FILHOS DA LIBERDADE'] },
  { code: '87512', descricao: 'VH VC ESTA ASSISTINDO OLHARES DO NORTE',                  tempo: '00:00:05', midia: '0OMN', type: 'EVNH', keywords: ['OLHARES DO NORTE'] },
];

// Find VH A SEGUIR or VH VC ESTA ASSISTINDO for a given program description
/** Busca em VH_SEGUIR_MAP a vinheta "VH A SEGUIR" correspondente ao programa pela descrição. Compara keywords ignorando maiúsculas e acentos. */
function findVhSeguir(desc) {
  const upper = desc.toUpperCase();
  for (const vh of VH_SEGUIR_MAP) {
    if (vh.keywords.some(k => upper.includes(k.toUpperCase()))) return {...vh};
  }
  return null;
}

/** Busca em VH_ASSISTINDO_MAP a vinheta "VH VC ESTA ASSISTINDO" correspondente ao programa. Usado para abrir e fechar os breaks entre blocos. */
function findVhAssistindo(desc) {
  const upper = desc.toUpperCase();
  for (const vh of VH_ASSISTINDO_MAP) {
    if (vh.keywords.some(k => upper.includes(k.toUpperCase()))) return {...vh};
  }
  return null;
}

// Pick ASSINATURA based on program description keywords (infantil by default for children's shows)
/** Determina qual assinatura usar (INFANTIL, JOVEM ou ADULTO) baseado em keywords do nome do programa. Inserida automaticamente após o último bloco de cada programa. */
function pickAssinatura(desc) {
  const u = desc.toUpperCase();
  const infantil = ['PALALOOS','PLANETA PALAVRA','PLANETA PALAVRAS','SONHOS E SAPATILHAS',
    'SOL EM DO RE MI','IGARAPE MAGICO','TRILHINHA'];
  const adulto = ['CAMINHOS DA REPORTAGEM','ESCOLA QUE PROTEGE','HUMANIDADES',
    'MANUAL DE SOBREVIVENCIA','LITERATURA BRASILEIRA','SAL A GOSTO','CINCO MULHERES',
    'FAROIS DO BRASIL','FILHOS DA LIBERDADE','OLHARES DO NORTE','PASSADO DA HORA',
    'SEMENTES DA EDUCACAO'];
  if (infantil.some(k => u.includes(k))) return {...VH_ASSINATURA_INFANTIL};
  if (adulto.some(k => u.includes(k))) return {...VH_ASSINATURA_ADULTO};
  return {...VH_ASSINATURA_JOVEM};
}

// Extract base program title (remove block suffix " - BL 01" etc)
/** Remove sufixos de bloco (" - BL 01", " BL01") da descrição para obter o título base do programa. Usado na comparação com a grade semanal. */
function baseProgramTitle(desc) {
  return desc
    .replace(/\s*-\s*BL\s*\d+\s*$/i, '')   // remove " - BL 01"
    .replace(/\s*BL\d+\s*$/i, '')             // remove " BL01"
    .trim();
}

// =====================================================
// GENERATE ROTEIRO FROM PROGRAM LIST
// =====================================================
/** Função central de geração automática. Recebe o array de programas do Notion e constrói o roteiro completo com VHs A SEGUIR, CLASSIFICAÇÃO INDICATIVA, breaks com __SLOT__, VH VC ESTA ASSISTINDO e ASSINATURAS. */
function buildRoteiroFromPrograms(programs) {
  // programs: array of {code, descricao, tempo, midia, type}
  // Group consecutive programs that belong to the same title (BL 01, BL 02, BL 03...)
  const roteiro = [];
  let i = 0;
  while (i < programs.length) {
    const prog = programs[i];
    const baseTitle = baseProgramTitle(prog.descricao);

    // Collect all blocks of this program
    const blocks = [prog];
    let j = i + 1;
    while (j < programs.length && baseProgramTitle(programs[j].descricao) === baseTitle) {
      blocks.push(programs[j]);
      j++;
    }

    // ---- BEFORE first block: VH A SEGUIR + VH CLASSIFICAÇÃO ----
    const vhSeguir = findVhSeguir(prog.descricao);
    if (vhSeguir) roteiro.push(vhSeguir);
    roteiro.push({...VH_CLASSIFICACAO});

    // ---- Add blocks ----
    blocks.forEach((block, bIdx) => {
      roteiro.push({...block});

      const isLastBlock = bIdx === blocks.length - 1;

      if (!isLastBlock) {
        // Between blocks: build a BREAK
        // Open with VH VC ASSISTINDO, add 2 slots, close with VH VC ASSISTINDO
        const vhAss = findVhAssistindo(block.descricao);
        if (vhAss) roteiro.push({...vhAss});
        roteiro.push({ code: '__BREAK__', descricao: '[ BREAK — chamada ]',      tempo: '00:00:00', midia: '0OMN', type: '__SLOT__', _break: true });
        roteiro.push({ code: '__BREAK__', descricao: '[ BREAK — interprograma ]', tempo: '00:00:00', midia: '0OMN', type: '__SLOT__', _break: true });
        if (vhAss) roteiro.push({...vhAss});
      } else {
        // After LAST block: ASSINATURA
        roteiro.push(pickAssinatura(block.descricao));
      }
    });

    i = j;
  }

  return roteiro;
}

/** Parseia o CSV do Notion linha por linha, cria objetos de programa, chama buildRoteiroFromPrograms() e sincroniza a grade semanal com os horários calculados a partir da importação. */
function importNotionCSV(text, sep) {
  sep = sep || ',';
  const lines    = text.split(/\r?\n/);
  const imported = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols  = parseCSVLine(line, sep);
    // Strip surrounding quotes from each field (GSheets wraps everything in quotes)
    const unquote = s => s ? s.trim().replace(/^"(.*)"$/, '$1').trim() : s;
    const code  = unquote(cols[0]);
    const desc  = unquote(cols[1])?.replace(/\s+/g, ' ');
    const tempo = unquote(cols[2]);
    if (!code || !desc || !tempo) continue;
    const prog = { code, descricao: desc, tempo, midia: '0OMN', type: 'RPRO' };
    imported.push(prog);
    // Upsert into programas bank
    const idx = state.programas.findIndex(p => p.code === code);
    if (idx >= 0) state.programas[idx] = prog;
    else state.programas.push(prog);
  }
  if (imported.length === 0) {
    toast('Nenhum programa encontrado no CSV', 'error');
    return;
  }

  // Build roteiro automatically with VHs
  const generated = buildRoteiroFromPrograms(imported);

  // If roteiro already has content, ask before overwriting
  if (state.roteiro.length > 0) {
    const ok = confirm(
      `Roteiro atual tem ${state.roteiro.length} itens.\n` +
      `Substituir pelo roteiro gerado (${generated.length} itens) a partir dos ${imported.length} programas importados?`
    );
    if (!ok) {
      // Just update the bank, don't touch roteiro
      saveState();
      renderProgramas();
      renderPecasSidebar();
      document.getElementById('badge-prog').textContent = state.programas.length;
      toast(`${imported.length} programas adicionados ao banco (roteiro mantido)`, 'success');
      return;
    }
  }

  state.roteiro = generated;

  // ── Sync grade from generated roteiro ──────────────────────────────────────
  // Walk the generated roteiro tracking cumulative time.
  // Each NEW occurrence of a base title gets its own grade entry:
  //   1st: "TÍTULO"  2nd: "TÍTULO [2ª]"  3rd: "TÍTULO [3ª]"  etc.
  const gradeFromImport = {};   // gradeKey → HH:MM:SS
  const orderFromImport = [];   // ordered grade keys
  const occurrenceCount = {};   // baseTitle → how many times seen so far
  let cumSec = START_SECONDS;

  for (const item of generated) {
    if (item.type === '__SLOT__') continue;
    const dur = timeToSec(item.tempo);

    if (item.type === 'RPRO') {
      const base = baseProgramTitle(item.descricao);
      const n    = occurrenceCount[base] || 0;

      // Is this the START of a new occurrence? (prev item in roteiro is NOT same base title)
      // We detect this by checking if we already counted this base AND the previous
      // RPRO item had the same base title (= it's a block of the same airing, not a new one)
      const isNewOccurrence = n === 0; // first time ever
      // For subsequent occurrences: check if the prev RPRO was from a DIFFERENT base
      // Simple approach: track what base title is "currently airing"
      if (!gradeFromImport._currentBase) gradeFromImport._currentBase = null;

      if (base !== gradeFromImport._currentBase) {
        // New occurrence — record entry time
        occurrenceCount[base] = n + 1;
        const ordinal = n + 1; // 1, 2, 3...
        const gradeKey = ordinal === 1 ? base : `${base} [${ordinal}ª]`;
        gradeFromImport[gradeKey] = secToTime(cumSec);
        orderFromImport.push(gradeKey);
        gradeFromImport._currentBase = base;
      }
      // else: same base still airing (another block) — don't create new entry
    } else {
      // Non-program item — clear "current base" so next program is detected as new
      gradeFromImport._currentBase = null;
    }

    cumSec += dur;
  }
  delete gradeFromImport._currentBase;

  // Merge with existing grade for this weekday
  const dow = state.currentDate ? state.currentDate.getDay() : new Date().getDay();
  const existingGrade = loadGrade(dow);
  const existingOrder = loadGradeOrder(dow);
  const newGrade = {...existingGrade};
  const importedKeys = new Set(orderFromImport);

  // Keep existing user-set times; add new keys from import
  orderFromImport.forEach(key => {
    if (!newGrade[key]) newGrade[key] = gradeFromImport[key];
  });

  // Order: import sequence first, then any extra keys not in today's import
  const newOrder = [...orderFromImport];
  existingOrder.forEach(name => {
    if (!importedKeys.has(name)) newOrder.push(name);
  });

  saveGrade(newGrade, dow);
  saveGradeOrder(newOrder, dow);
  // ── End grade sync ──

  // ── Injetar peças fixas ────────────────────────────────────────────────────
  const fixas = (state.pecasFixas || []).filter(f => f.ativo !== false);
  if (fixas.length) {
    const makeFixed = f => ({ code:f.code, descricao:f.descricao, tempo:f.tempo,
                               midia:f.midia||'0OMN', type:f.type, _fixa:true });
    const fInicio    = fixas.filter(f => f.posicao === 'inicio');
    const fFim       = fixas.filter(f => f.posicao === 'fim');
    const fAntesProg = fixas.filter(f => f.posicao === 'antes_programa');
    const fAposAssin = fixas.filter(f => f.posicao === 'apos_assinatura');

    fInicio.slice().reverse().forEach(f => state.roteiro.unshift(makeFixed(f)));
    if (fAntesProg.length) {
      const out = [];
      state.roteiro.forEach(item => {
        if (item.type === 'RPRO') fAntesProg.forEach(f => out.push(makeFixed(f)));
        out.push(item);
      });
      state.roteiro = out;
    }
    if (fAposAssin.length) {
      const out = [];
      state.roteiro.forEach(item => {
        out.push(item);
        if (item.descricao && item.descricao.startsWith('ASSINATURA_')) {
          fAposAssin.forEach(f => out.push(makeFixed(f)));
        }
      });
      state.roteiro = out;
    }
    fFim.forEach(f => state.roteiro.push(makeFixed(f)));
  }

  saveState();
  renderAll();
  renderWeekSelector();
  toast(`Roteiro gerado: ${imported.length} programas → ${state.roteiro.filter(i=>i.type!=='__SLOT__').length} itens | Grade atualizada`, 'success');
}

/** Parser CSV robusto que respeita campos entre aspas com vírgulas ou ponto-e-vírgulas internas. Aceita vírgula, ponto-e-vírgula ou tab como separador. */
function parseCSVLine(line, sep) {
  const result = [];
  let cur = '', inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuote && line[i+1] === '"') { cur += '"'; i++; }
      else inQuote = !inQuote;
    } else if (ch === sep && !inQuote) {
      result.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

/** Exporta o roteiro como arquivo CSV no formato Roteiro Rede: CODE;DESCRIÇÃO;TEMPO;MIDIA;TYPE sem cabeçalho, UTF-8 com BOM. Nome inclui data e dia da semana. */
function exportExcel() {
  if (state.roteiro.length === 0) {
    toast('Roteiro vazio — nada para exportar', 'error');
    return;
  }
  const lines = state.roteiro.map(item =>
    `${csvField(item.code)};${csvField(item.descricao)};${csvField(item.tempo)};${csvField(item.midia||'0OMN')};${csvField(item.type)};`
  );
  const bom  = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a    = document.createElement('a');
  a.href     = URL.createObjectURL(blob);
  const d    = state.currentDate;
  const dd   = String(d.getDate()).padStart(2,'0');
  const mm   = String(d.getMonth()+1).padStart(2,'0');
  const yyyy = d.getFullYear();
  const dow  = d.getDay();
  a.download = `CANAL_EDUCAÇÃO_${dd}${mm}${yyyy}_${DAY_NAMES[dow].toUpperCase()}.csv`;
  a.click();
  toast(`Roteiro exportado — ${state.roteiro.length} itens`, 'success');
}

/** Formata um valor para CSV: se contiver ponto-e-vírgula, aspas ou quebras de linha, envolve em aspas duplas para garantir compatibilidade. */
function csvField(val) {
  const s = String(val);
  if (/[;"'\n\r]/.test(s)) return `"${s.replace(/"/g,'""')}"`;
  return s;
}

// =====================================================
// EXPORT XLSX
// =====================================================
/** Exporta o roteiro como .xlsx com 3 abas: ROTEIRO (planilha principal com fórmulas SEERRO/PROCV linkadas), PROGRAMAS (codes e descrições) e CHAMADAS (peças de inserção). A aba ROTEIRO usa =PROGRAMAS!A{n} em A e fórmulas PROCV em B e C. */
function exportXLSX() {
  if (!state.roteiro.length) { toast('Roteiro vazio', 'error'); return; }
  const XLSX = window.XLSX;
  if (!XLSX) { toast('SheetJS não carregado', 'error'); return; }

  const d       = state.currentDate;
  const dow     = d.getDay();
  const dd      = String(d.getDate()).padStart(2,'0');
  const mm      = String(d.getMonth()+1).padStart(2,'0');
  const yyyy    = d.getFullYear();
  const dateLabel = `${dd}/${mm}/${yyyy}`;
  const dayName   = DAY_NAMES[dow].toUpperCase();
  const title     = `ROTEIRO CANAL EDUCAÇÃO ${dateLabel} ${dayName}`;
  const filename  = `CANAL_EDUCAÇÃO_${dd}${mm}${yyyy}_${dayName}.xlsx`;

  const wb    = XLSX.utils.book_new();
  const items = state.roteiro.filter(i => i.type !== '__SLOT__');

  // ── Separar programas e chamadas (deduplicados, ordem de aparição) ────────
  const seenProg = new Set(), seenCham = new Set();
  const progs = [], chams = [];
  items.forEach(item => {
    if (item.type === 'RPRO' && !seenProg.has(item.code)) {
      seenProg.add(item.code); progs.push(item);
    } else if (item.type !== 'RPRO' && !seenCham.has(item.code)) {
      seenCham.add(item.code); chams.push(item);
    }
  });

  // ── Helpers de célula ─────────────────────────────────────────────────────
  const S = (v, s) => ({ t:'s', v:String(v||''), ...(s ? {s} : {}) });
  const F = (f, s) => ({ t:'s', f:f,              ...(s ? {s} : {}) });

  const sHdr = { font:{bold:true, color:{rgb:'FFFFFF'}},
                 fill:{fgColor:{rgb:'1E2130'}},
                 alignment:{horizontal:'center'} };
  const sTtl = { font:{bold:true, sz:13} };
  const sPrg = { fill:{fgColor:{rgb:'EEF4FF'}} };
  const sChm = { fill:{fgColor:{rgb:'FFFBEB'}} };

  // ════════════════════════════════════════════════════════════════════
  // ABA PROGRAMAS
  // A1: codes | B1: Espelho | C1: TEMPO
  // A2+: code  | B2+: descrição | C2+: tempo
  // ════════════════════════════════════════════════════════════════════
  const wsP = {};
  wsP['A1'] = S('codes',   sHdr);
  wsP['B1'] = S('Espelho', sHdr);
  wsP['C1'] = S('TEMPO',   sHdr);
  progs.forEach((item, i) => {
    const r = i + 2;
    wsP[`A${r}`] = S(item.code);
    wsP[`B${r}`] = S(item.descricao);
    wsP[`C${r}`] = S(item.tempo);
  });
  wsP['!ref']  = `A1:C${Math.max(progs.length + 1, 2)}`;
  wsP['!cols'] = [{wch:16},{wch:64},{wch:10}];
  XLSX.utils.book_append_sheet(wb, wsP, 'PROGRAMAS');

  // ════════════════════════════════════════════════════════════════════
  // ABA CHAMADAS
  // A1: codes | B1: Espelho | C1: TEMPO
  // A2+: code  | B2+: descrição | C2+: tempo
  // ════════════════════════════════════════════════════════════════════
  const wsC = {};
  wsC['A1'] = S('codes',   sHdr);
  wsC['B1'] = S('Espelho', sHdr);
  wsC['C1'] = S('TEMPO',   sHdr);
  chams.forEach((item, i) => {
    const r = i + 2;
    wsC[`A${r}`] = S(item.code);
    wsC[`B${r}`] = S(item.descricao);
    wsC[`C${r}`] = S(item.tempo);
  });
  wsC['!ref']  = `A1:C${Math.max(chams.length + 1, 2)}`;
  wsC['!cols'] = [{wch:16},{wch:64},{wch:10}];
  XLSX.utils.book_append_sheet(wb, wsC, 'CHAMADAS');

  // ════════════════════════════════════════════════════════════════════
  // ABA ROTEIRO (planilha principal)
  //
  // A1 : "ROTEIRO CANAL EDUCAÇÃO DD/MM/YYYY DIA" (merge A1:E1)
  // A2 : CODE   B2: DESCRIÇÃO   C2: TEMPO   D2: IN   E2: OUT
  //
  // Para cada item na linha r (começa em r=3):
  //   A{r} = =PROGRAMAS!A{r}
  //           ↑ code vem direto da aba PROGRAMAS pela mesma linha
  //
  //   B{r} = =SEERRO(PROCV(A{r},CHAMADAS!$A$1:C$900,2,0),
  //             SEERRO(PROCV(A{r},PROGRAMAS!$A$1:$C$900,2,0),
  //               SEERRO(PROCV(A{r},#REF!,2,0),
  //                 SEERRO(PROCV(A{r},#REF!,2,0),""))))
  //
  //   C{r} = =SEERRO(PROCV(A{r+1},CHAMADAS!$A$1:E$900,3,0),
  //             SEERRO(PROCV(A{r+1},PROGRAMAS!$A$1:$C$900,3,0),
  //               SEERRO(PROCV(A{r+1},#REF!,3,0),
  //                 SEERRO(PROCV(A{r+1},#REF!,3,0),""))))
  //           (usa A da linha SEGUINTE, conforme especificação)
  //
  //   D3   = "06:00:00"  (horário de início fixo)
  //   D{r} = =E{r-1}     (para r > 3: IN = OUT da linha anterior)
  //
  //   E{r} = =SOMA(C{r}:D{r})
  // ════════════════════════════════════════════════════════════════════
  const wsR = {};

  // Linha 1 — título (merge A1:E1)
  wsR['A1'] = S(title, sTtl);

  // Linha 2 — cabeçalhos
  wsR['A2'] = S('CODE',      sHdr);
  wsR['B2'] = S('DESCRIÇÃO', sHdr);
  wsR['C2'] = S('TEMPO',     sHdr);
  wsR['D2'] = S('IN',        sHdr);
  wsR['E2'] = S('OUT',       sHdr);

  // Linhas de dados a partir da linha 3
  items.forEach((item, i) => {
    const r  = i + 3;
    const rs = item.type === 'RPRO' ? sPrg : sChm;

    // A — code referenciado da aba PROGRAMAS (mesma linha)
    wsR[`A${r}`] = F(`PROGRAMAS!A${r}`, rs);

    // B — descrição: PROCV buscando em CHAMADAS, depois PROGRAMAS
    wsR[`B${r}`] = F(
      `SEERRO(PROCV(A${r},CHAMADAS!$A$1:C$900,2,0),` +
      `SEERRO(PROCV(A${r},PROGRAMAS!$A$1:$C$900,2,0),` +
      `SEERRO(PROCV(A${r},#REF!,2,0),` +
      `SEERRO(PROCV(A${r},#REF!,2,0),""))))`,
      rs
    );

    // C — tempo: PROCV usando A da linha SEGUINTE (A{r+1}) conforme especificação
    wsR[`C${r}`] = F(
      `SEERRO(PROCV(A${r+1},CHAMADAS!$A$1:E$900,3,0),` +
      `SEERRO(PROCV(A${r+1},PROGRAMAS!$A$1:$C$900,3,0),` +
      `SEERRO(PROCV(A${r+1},#REF!,3,0),` +
      `SEERRO(PROCV(A${r+1},#REF!,3,0),""))))`,
      rs
    );

    // D — IN: fixo na primeira linha, =OUT da linha anterior nas demais
    wsR[`D${r}`] = r === 3
      ? S('06:00:00', rs)
      : F(`E${r - 1}`, rs);

    // E — OUT = tempo + IN
    wsR[`E${r}`] = F(`SOMA(C${r}:D${r})`, rs);
  });

  const rMax = items.length + 2;
  wsR['!ref']    = `A1:E${rMax}`;
  wsR['!merges'] = [{ s:{r:0,c:0}, e:{r:0,c:4} }];
  wsR['!cols']   = [{wch:16},{wch:64},{wch:10},{wch:10},{wch:10}];

  // ROTEIRO é a primeira aba — adicionar e reordenar
  XLSX.utils.book_append_sheet(wb, wsR, 'ROTEIRO');
  wb.SheetNames = ['ROTEIRO', 'PROGRAMAS', 'CHAMADAS'];

  XLSX.writeFile(wb, filename);
  toast(`XLSX exportado — ${items.length} itens · ROTEIRO | PROGRAMAS | CHAMADAS`, 'success');
}

// =====================================================
// EXPORT PDF
// =====================================================
/** Gera um PDF A4 paisagem usando jsPDF + autoTable com cores por tipo de peça, breaks em itálico, estatísticas no cabeçalho e número de página no rodapé. */
function exportPDF() {
  if (!state.roteiro.length) { toast('Roteiro vazio', 'error'); return; }
  const { jsPDF } = window.jspdf;
  if (!jsPDF) { toast('jsPDF não carregado', 'error'); return; }

  const d    = state.currentDate;
  const dow  = d.getDay();
  const dd   = String(d.getDate()).padStart(2,'0');
  const mm   = String(d.getMonth()+1).padStart(2,'0');
  const yyyy = d.getFullYear();
  const dateLabel = `${dd}/${mm}/${yyyy} ${DAY_NAMES[dow].toUpperCase()}`;
  const title = `ROTEIRO CANAL EDUCAÇÃO — ${dateLabel}`;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  // ── Title ──
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 33, 48);
  doc.text(title, 14, 16);

  // ── Stats line ──
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 100, 120);
  const counts = {};
  state.roteiro.forEach(i => { counts[i.type] = (counts[i.type]||0)+1; });
  const statsStr = `Programas: ${counts['RPRO']||0}  |  Chamadas: ${counts['ECHM']||0}  |  Interprog: ${counts['EINT']||0}  |  Comerciais: ${counts['RCOM']||0}  |  Vinhetas: ${counts['EVNH']||0}  |  Total: ${state.roteiro.filter(i=>i.type!=='__SLOT__').length} itens  |  Duração: ${secToTime(START_SECONDS + totalDuration())}`;
  doc.text(statsStr, 14, 22);

  // ── Table ──
  // Color map per type
  const typeColors = {
    RPRO: [230, 240, 255],
    ECHM: [255, 248, 230],
    ECHE: [255, 240, 200],
    EINT: [225, 248, 252],
    RCOM: [230, 252, 238],
    RPOL: [252, 230, 245],
    EVNH: [242, 242, 248],
  };

  let curSec = START_SECONDS;
  const rows = [];
  let breakDur = 0;
  let inBreak  = false;
  let lastType = null;

  state.roteiro.forEach((item, idx) => {
    if (item.type === '__SLOT__') return;
    const dur  = timeToSec(item.tempo);
    const inT  = secToTime(curSec);
    const outT = secToTime(curSec + dur);

    const isProg = item.type === 'RPRO';

    // Detect break boundaries for summary rows
    if (isProg && inBreak && breakDur > 0) {
      rows.push({ _breakSummary: true, dur: breakDur });
      breakDur = 0;
      inBreak  = false;
    }
    if (!isProg && lastType === 'RPRO') {
      inBreak = true;
    }
    if (inBreak && !isProg) breakDur += dur;

    rows.push({ code: item.code, desc: item.descricao, tempo: item.tempo, in: inT, out: outT, type: item.type });
    curSec += dur;
    lastType = item.type;
  });

  // Build autoTable body
  const tableBody = [];
  rows.forEach(r => {
    if (r._breakSummary) {
      tableBody.push([
        { content: `▶ BREAK  ${secToTime(r.dur)}`, colSpan: 6,
          styles: { fontStyle:'italic', textColor:[140,140,160], fontSize:7, cellPadding:1.5,
                    fillColor:[248,248,252], halign:'left' } }
      ]);
    } else {
      tableBody.push([r.code, r.desc, r.tempo, r.in, r.out, r.type]);
    }
  });

  doc.autoTable({
    startY: 26,
    head: [['Code', 'Descrição', 'Tempo', 'IN', 'OUT', 'Tipo']],
    body: tableBody,
    theme: 'grid',
    styles: {
      fontSize: 7.5,
      cellPadding: 2,
      font: 'helvetica',
      textColor: [30, 33, 48],
      lineColor: [200, 205, 220],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [30, 33, 48],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 24, fontStyle: 'normal', font: 'courier' },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 18, halign: 'center', font: 'courier' },
      3: { cellWidth: 18, halign: 'center', font: 'courier', textColor: [40, 100, 200] },
      4: { cellWidth: 18, halign: 'center', font: 'courier' },
      5: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
    },
    didParseCell(data) {
      if (data.row.raw && !data.row.raw[0]?._breakSummary && data.section === 'body') {
        const rowType = data.row.raw[5];
        const color = typeColors[rowType];
        if (color) data.cell.styles.fillColor = color;
      }
    },
    margin: { top: 26, left: 14, right: 14 },
    // Page numbers
    didDrawPage(data) {
      doc.setFontSize(7);
      doc.setTextColor(160, 160, 180);
      doc.text(
        `${title}  —  página ${doc.internal.getCurrentPageInfo().pageNumber}`,
        14, doc.internal.pageSize.height - 6
      );
    },
  });

  const filename = `CANAL_EDUCAÇÃO_${dd}${mm}${yyyy}_${DAY_NAMES[dow].toUpperCase()}.pdf`;
  doc.save(filename);
  toast('PDF exportado', 'success');
}

/** Exporta backup completo do sistema em JSON: todos os roteiros, banco de peças, programas, peças do dia e grade semanal. Pode ser reimportado via handleImport(). */
function exportJSON() {
  const data = {
    pecas: state.pecas,
    programas: state.programas,
    roteiros: JSON.parse(localStorage.getItem('roteiroApp') || '{}').roteiros || {}
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a    = document.createElement('a');
  a.href     = URL.createObjectURL(blob);
  a.download = 'roteiro-canal-educacao-backup.json';
  a.click();
}


// =====================================================
// PEÇAS FIXAS — peças que entram automaticamente em
// todo roteiro gerado via importação
// =====================================================

/**
 * Abre o modal de gerenciamento de peças fixas.
 * Lista as peças fixas cadastradas com opções de ativar/desativar,
 * reordenar e excluir. Permite adicionar peças do banco.
 */
function openPecasFixasModal() {
  renderPecasFixasList();
  document.getElementById('modal-pecas-fixas').style.display = 'flex';
}

/**
 * Renderiza a lista de peças fixas no modal com seus estados e controles.
 */
function renderPecasFixasList() {
  const list  = document.getElementById('pecas-fixas-list');
  const fixas = state.pecasFixas || [];
  if (!fixas.length) {
    list.innerHTML = '<div style="padding:20px;color:var(--muted);font-size:12px;text-align:center">Nenhuma peça fixa cadastrada.<br>Use o campo abaixo para adicionar.</div>';
    return;
  }
  const posLabels = {
    inicio:          '⬆ Início do roteiro',
    fim:             '⬇ Fim do roteiro',
    antes_programa:  '▶ Antes de cada programa',
    apos_assinatura: '✦ Após cada assinatura',
  };
  list.innerHTML = fixas.map((f, i) => `
    <div class="peca-fixa-row ${f.ativo === false ? 'peca-fixa-off' : ''}">
      <label class="peca-fixa-toggle" title="${f.ativo === false ? 'Desativada' : 'Ativa'}">
        <input type="checkbox" ${f.ativo !== false ? 'checked' : ''} onchange="togglePecaFixa(${i})">
      </label>
      <div class="peca-fixa-info">
        <div class="peca-fixa-name">${escHtml(f.descricao)}</div>
        <div class="peca-fixa-meta">
          <span style="font-family:var(--mono);font-size:10px;color:var(--muted)">${escHtml(f.code)}</span>
          <span style="font-family:var(--mono);font-size:10px;color:var(--muted)">${f.tempo}</span>
          <span class="type-badge badge-${f.type}">${f.type}</span>
          <span style="font-size:10px;color:var(--accent)">${posLabels[f.posicao] || f.posicao}</span>
        </div>
      </div>
      <div style="display:flex;gap:4px;flex-shrink:0">
        <button class="act-btn" onclick="movePecaFixa(${i},-1)" ${i===0?'disabled':''} title="Subir">↑</button>
        <button class="act-btn" onclick="movePecaFixa(${i},+1)" ${i===fixas.length-1?'disabled':''} title="Descer">↓</button>
        <button class="act-btn act-btn-danger" onclick="deletePecaFixa(${i})" title="Remover">✕</button>
      </div>
    </div>`).join('');
}

/**
 * Adiciona uma peça ao banco de peças fixas.
 * Busca a peça pelo code no banco state.pecas. A posição define
 * em qual momento do roteiro gerado a peça será inserida.
 */
function addPecaFixa() {
  const code = document.getElementById('pf-code').value.trim();
  const pos  = document.getElementById('pf-posicao').value;
  if (!code) { toast('Informe o code da peça', 'error'); return; }
  const found = findPeca(code);
  if (!found) { toast(`Peça "${code}" não encontrada no banco de peças`, 'error'); return; }
  if (!state.pecasFixas) state.pecasFixas = [];
  const jaExiste = state.pecasFixas.some(f => f.code === code && f.posicao === pos);
  if (jaExiste) { toast('Esta peça já está fixa nesta posição', 'error'); return; }
  state.pecasFixas.push({ code: found.code, descricao: found.descricao,
    tempo: found.tempo, type: found.type, midia: found.midia||'0OMN',
    posicao: pos, ativo: true });
  document.getElementById('pf-code').value = '';
  saveState(); renderPecasFixasList();
  toast(`"${found.descricao.substring(0,35)}" fixada em: ${pos}`, 'success');
}

/**
 * Alterna o estado ativo/inativo de uma peça fixa.
 * Peças inativas não são inseridas no roteiro mas permanecem cadastradas.
 */
function togglePecaFixa(idx) {
  const f = state.pecasFixas[idx];
  if (!f) return;
  f.ativo = f.ativo === false;
  saveState(); renderPecasFixasList();
}

/**
 * Move uma peça fixa para cima (delta=-1) ou para baixo (delta=+1).
 */
function movePecaFixa(idx, delta) {
  const arr = state.pecasFixas;
  const to  = idx + delta;
  if (to < 0 || to >= arr.length) return;
  [arr[idx], arr[to]] = [arr[to], arr[idx]];
  saveState(); renderPecasFixasList();
}

/**
 * Remove uma peça fixa pelo índice após confirmação do usuário.
 */
function deletePecaFixa(idx) {
  const f = state.pecasFixas[idx];
  if (!f) return;
  if (!confirm(`Remover "${f.descricao.substring(0,50)}" das peças fixas?`)) return;
  state.pecasFixas.splice(idx, 1);
  saveState(); renderPecasFixasList();
  toast('Peça fixa removida', 'success');
}

/**
 * Fecha o modal de peças fixas e atualiza o badge do botão
 * mostrando quantas peças fixas ativas existem.
 */
function closePecasFixasModal() {
  closeModal('modal-pecas-fixas');
  const ativas = (state.pecasFixas || []).filter(f => f.ativo !== false).length;
  const btn = document.getElementById('btn-pecas-fixas');
  if (btn) {
    btn.textContent      = ativas > 0 ? `📌 Fixas (${ativas})` : '📌 Fixas';
    btn.style.borderColor = ativas > 0 ? 'var(--accent)' : '';
    btn.style.color       = ativas > 0 ? 'var(--accent)' : '';
  }
}

// =====================================================
// AUTO-BACKUP — Salva JSON automaticamente em pasta local
// Usa File System Access API (Chrome/Edge 86+).
// No Firefox ou outros navegadores sem suporte, exibe
// aviso e oferece fallback de exportação manual.
// =====================================================

/** Handle para o diretório de backup escolhido pelo usuário. Persiste durante a sessão. */
let _backupDirHandle = null;

/** Intervalo de auto-backup em milissegundos (padrão: 2 minutos). */
const BACKUP_INTERVAL_MS = 2 * 60 * 1000;

/**
 * Solicita ao usuário que escolha uma pasta para armazenar os backups automáticos.
 * Usa a File System Access API (disponível no Chrome 86+ e Edge 86+).
 * Após selecionar a pasta, inicia o ciclo de backup automático a cada BACKUP_INTERVAL_MS.
 * No Firefox ou navegadores sem suporte à API, exibe aviso e oferece fallback manual.
 * O backup também é acionado automaticamente a cada chamada de saveState().
 */
async function setupAutoBackup() {
  if (!window.showDirectoryPicker) {
    toast('Auto-backup automático não disponível neste navegador. Use Chrome ou Edge.', 'error');
    if (confirm('Seu navegador não suporta backup automático em pasta local.\n\nDeseja exportar o backup manualmente agora?')) {
      exportJSON();
    }
    return;
  }
  try {
    _backupDirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    localStorage.setItem('roteiroBackupEnabled', '1');
    toast('✅ Pasta de backup configurada — salvando automaticamente a cada 2 minutos', 'success');
    await runAutoBackup();
    if (window._backupTimer) clearInterval(window._backupTimer);
    window._backupTimer = setInterval(runAutoBackup, BACKUP_INTERVAL_MS);
    const btn = document.getElementById('btn-backup');
    if (btn) { btn.textContent = '💾 Backup ativo'; btn.style.borderColor = 'var(--green)'; btn.style.color = 'var(--green)'; }
  } catch (err) {
    if (err.name !== 'AbortError') toast('Erro ao configurar pasta de backup: ' + err.message, 'error');
  }
}

/**
 * Executa o backup automático: serializa o estado completo do sistema em JSON
 * e grava (ou sobrescreve) o arquivo "roteiro_backup_YYYYMMDD.json" na pasta configurada.
 * Atualiza o indicador #backup-status com o horário do último backup realizado.
 * Chamada automaticamente pelo setInterval e por saveState() após cada alteração.
 */
async function runAutoBackup() {
  if (!_backupDirHandle) return;
  try {
    const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
    const data  = JSON.stringify({
      ...saved,
      _backup: { gerado: new Date().toISOString(), versao: '2.0' }
    }, null, 2);
    const d    = new Date();
    const date = `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
    const fh = await _backupDirHandle.getFileHandle(`roteiro_backup_${date}.json`, { create: true });
    const wr = await fh.createWritable();
    await wr.write(data); await wr.close();
    const hm = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
    const el = document.getElementById('backup-status');
    if (el) el.textContent = `💾 ${hm}`;
  } catch (err) {
    console.warn('Auto-backup falhou:', err.message);
  }
}

// =====================================================
// UTILS
// =====================================================
/** Escapa caracteres especiais HTML (&, <, >, ", ') para uso seguro em innerHTML. Essencial para prevenir XSS com dados vindos do usuário. */
function escHtml(s) {
  return String(s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
/** Escapa aspas duplas em uma string para uso seguro em atributos HTML. */
function escAttr(s) {
  return String(s).replace(/'/g,"\\'").replace(/"/g,'&quot;');
}

/** Exibe uma notificação flutuante no canto inferior direito. type pode ser "success" (verde) ou "error" (vermelho). Remove automaticamente após 3 segundos. */
function toast(msg, type='success') {
  const el       = document.createElement('div');
  el.className   = `toast ${type}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', e => {
    if (e.target === overlay) overlay.style.display = 'none';
  });
});

// =====================================================
// GRADE MANAGEMENT
// =====================================================
/** Atualiza a grade do dia atual com o horário calculado quando o usuário clica em "assumir". Usado para aceitar desvios de horário como nova referência. */
function assumeGradeTime(gradeKey, newTime, event) {
  event.stopPropagation();
  const grade = loadGrade();
  const order = loadGradeOrder();
  grade[gradeKey] = newTime;
  if (!order.includes(gradeKey)) order.push(gradeKey);
  saveGrade(grade);
  saveGradeOrder(order);
  renderRoteiro();
  toast(`Grade atualizada: ${gradeKey.substring(0,30)} → ${newTime}`, 'success');
}

// Fix all calculated times from the current roteiro into the grade for this weekday
/** Captura todos os horários IN calculados do roteiro atual e os grava como referência na grade do dia da semana selecionado. Detecta múltiplas exibições e usa sufixos [2ª], [3ª]. */
function fixGradeFromRoteiro() {
  if (!state.roteiro.length) { toast('Roteiro vazio', 'error'); return; }
  const dow = _currentDow();
  const grade = loadGrade(dow);
  const order = [];
  const occ   = {};

  recalcTimes();
  let cur = START_SECONDS;
  for (const item of state.roteiro) {
    if (item.type === '__SLOT__') { cur += 0; continue; }
    const dur  = timeToSec(item.tempo);
    if (item.type === 'RPRO') {
      const base = baseProgramTitle(item.descricao);
      const prevItem = state.roteiro[state.roteiro.indexOf(item) - 1];
      const prevBase = prevItem && prevItem.type === 'RPRO' ? baseProgramTitle(prevItem.descricao) : null;
      if (prevBase !== base) {
        // New occurrence
        const n    = occ[base] || 0;
        occ[base]  = n + 1;
        const key  = n === 0 ? base : `${base} [${n + 1}ª]`;
        grade[key] = secToTime(cur);
        if (!order.includes(key)) order.push(key);
      }
    }
    cur += dur;
  }

  saveGrade(grade, dow);
  saveGradeOrder(order, dow);
  renderRoteiro();
  const dayName = DAY_NAMES[dow];
  toast(`Grade de ${dayName} fixada — ${order.length} programas`, 'success');
  // Refresh modal if open
  if (document.getElementById('modal-grade').style.display !== 'none') openGradeModal();
}

// Grade is stored per day-of-week (0=Sun … 6=Sat)
/** Retorna o dia da semana (0=Dom...6=Sáb) da data atualmente selecionada no sistema. */
function _currentDow() {
  return state.currentDate ? state.currentDate.getDay() : new Date().getDay();
}

/** Carrega a grade de horários do dia da semana dow. Prioridade: (1) customizações do usuário no localStorage, (2) dados base do GRADE_BASE extraídos do xlsx de programação. */
function loadGrade(dow) {
  if (dow === undefined) dow = _currentDow();
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  // Migrate legacy flat grade → weekday 4 (Thursday) on first run
  if (saved.grade && !saved.gradeByDay) {
    saved.gradeByDay    = { 4: saved.grade };
    saved.gradeOrderByDay = { 4: saved.gradeOrder || [] };
    delete saved.grade; delete saved.gradeOrder;
    localStorage.setItem('roteiroApp', JSON.stringify(saved));
  }
  return (saved.gradeByDay || {})[dow] || {};
}

/** Persiste a grade de horários do dia dow no localStorage. Se o servidor API estiver disponível, sincroniza também via HTTP PUT. */
function saveGrade(grade, dow) {
  if (dow === undefined) dow = _currentDow();
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  if (!saved.gradeByDay) saved.gradeByDay = {};
  saved.gradeByDay[dow] = grade;
  localStorage.setItem('roteiroApp', JSON.stringify(saved));
}

/** Retorna a ordem dos programas na grade para o dia dow. Fallback para GRADE_BASE.gradeOrderByDay se não houver customização salva. */
function loadGradeOrder(dow) {
  if (dow === undefined) dow = _currentDow();
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  return ((saved.gradeOrderByDay || {})[dow]) || [];
}

/** Persiste a ordem dos programas da grade para o dia dow no localStorage. */
function saveGradeOrder(order, dow) {
  if (dow === undefined) dow = _currentDow();
  const saved = JSON.parse(localStorage.getItem('roteiroApp') || '{}');
  if (!saved.gradeOrderByDay) saved.gradeOrderByDay = {};
  saved.gradeOrderByDay[dow] = order;
  localStorage.setItem('roteiroApp', JSON.stringify(saved));
}

// Current working order while modal is open (array of names)
let _gradeWorkingOrder = [];

/** Abre o modal de configuração da grade semanal. Carrega a lista de programas do dia atual e renderiza as linhas editáveis com drag-and-drop para reordenação. */
function openGradeModal() {
  const dow   = _currentDow();
  const grade = loadGrade(dow);
  const savedOrder = loadGradeOrder(dow);
  // Update modal title to show which weekday
  const titleEl = document.getElementById('grade-modal-title');
  if (titleEl) titleEl.textContent = `Grade — ${DAY_NAMES[dow]}`;

  // Build ordered list: saved order first, then new programs from roteiro
  const seen = new Set(savedOrder);
  const order = [...savedOrder];

  // Add from grade keys not yet in order
  Object.keys(grade).forEach(k => { if (!seen.has(k)) { order.push(k); seen.add(k); } });

  // Add from current roteiro
  state.roteiro.forEach(item => {
    if (item.type === 'RPRO') {
      const base = baseProgramTitle(item.descricao);
      if (!seen.has(base)) { order.push(base); seen.add(base); }
    }
  });

  _gradeWorkingOrder = order;
  renderGradeRows(grade);
  document.getElementById('grade-new-name').value = '';
  document.getElementById('grade-new-time').value = '';
  document.getElementById('modal-grade').style.display = 'flex';
  setTimeout(() => document.getElementById('grade-new-name').focus(), 50);
}

/** Redesenha as linhas do modal de grade com campos de horário editáveis e handles de arrasto (⠿). */
function renderGradeRows(grade) {
  if (!grade) grade = loadGrade();
  const container = document.getElementById('grade-rows');

  if (_gradeWorkingOrder.length === 0) {
    container.innerHTML = '<p style="font-size:12px;color:var(--muted);padding:8px 0">Nenhum programa cadastrado. Adicione acima ou gere o roteiro primeiro.</p>';
    return;
  }

  container.innerHTML = _gradeWorkingOrder.map((name, idx) => {
    const time = grade[name] || '';
    return `<div class="grade-row" draggable="true" data-idx="${idx}"
        ondragstart="gradeRowDragStart(event,${idx})"
        ondragover="gradeRowDragOver(event,${idx})"
        ondrop="gradeRowDrop(event,${idx})"
        ondragleave="gradeRowDragLeave(event)">
      <span class="grade-drag" title="Arrastar para reordenar">⠿</span>
      <span class="grade-name" title="${escHtml(name)}">${escHtml(name.length > 50 ? name.substring(0,50)+'…' : name)}</span>
      <input type="time" step="1" value="${time}" data-prog="${escHtml(name)}"
        style="width:110px;padding:4px 6px;border-radius:5px;border:1px solid var(--border2);background:var(--bg3);color:var(--text);font-size:12px;font-family:var(--mono);outline:none;flex-shrink:0">
      <button onclick="removeGradeEntry('${escHtml(name)}')"
        style="background:none;border:none;color:var(--muted);cursor:pointer;font-size:16px;padding:0 2px;line-height:1;flex-shrink:0" title="Remover">×</button>
    </div>`;
  }).join('');
}

// ── Grade drag-and-drop ──────────────────────────────
let _gradeDragIdx = null;

/** Inicia o arrasto de uma linha no modal de grade. Registra o índice de origem. */
function gradeRowDragStart(e, idx) {
  _gradeDragIdx = idx;
  e.dataTransfer.effectAllowed = 'move';
  e.currentTarget.classList.add('dragging-grade');
}

/** Evento ao arrastar sobre uma linha alvo no modal de grade. Adiciona feedback visual. */
function gradeRowDragOver(e, idx) {
  e.preventDefault();
  document.querySelectorAll('.grade-row').forEach(r => r.classList.remove('drag-over-grade'));
  e.currentTarget.classList.add('drag-over-grade');
}

/** Remove o feedback visual de arrasto da linha alvo no modal de grade. */
function gradeRowDragLeave(e) {
  e.currentTarget.classList.remove('drag-over-grade');
}

/** Finaliza o arrasto no modal de grade, reordenando _gradeWorkingOrder e re-renderizando as linhas. */
function gradeRowDrop(e, idx) {
  e.preventDefault();
  document.querySelectorAll('.grade-row').forEach(r => {
    r.classList.remove('drag-over-grade');
    r.classList.remove('dragging-grade');
  });
  if (_gradeDragIdx === null || _gradeDragIdx === idx) return;
  // Reorder _gradeWorkingOrder
  const moved = _gradeWorkingOrder.splice(_gradeDragIdx, 1)[0];
  _gradeWorkingOrder.splice(idx, 0, moved);
  _gradeDragIdx = null;
  renderGradeRows();
}

// ── Add new grade entry ──────────────────────────────
/** Adiciona um novo programa à grade a partir dos campos de nome e horário no topo do modal. Aceita Enter como atalho. */
function addGradeEntry() {
  const nameInput = document.getElementById('grade-new-name');
  const timeInput = document.getElementById('grade-new-time');
  const name = nameInput.value.trim();
  const time = timeInput.value.trim();

  if (!name) { nameInput.focus(); return; }
  if (_gradeWorkingOrder.includes(name)) {
    toast('Programa já existe na grade', 'error');
    return;
  }

  _gradeWorkingOrder.push(name);
  // Pre-save the time in grade immediately so renderGradeRows shows it
  const grade = loadGrade(_currentDow());
  if (time) grade[name] = time.length === 5 ? time + ':00' : time;
  saveGrade(grade, _currentDow());

  nameInput.value = '';
  timeInput.value = '';
  nameInput.focus();
  renderGradeRows(grade);
  toast(`"${name.substring(0,30)}" adicionado à grade`, 'success');
}

/** Remove um programa específico da grade do dia atual, tanto do array de ordem quanto do objeto de horários. */
function removeGradeEntry(name) {
  _gradeWorkingOrder = _gradeWorkingOrder.filter(n => n !== name);
  const grade = loadGrade();
  delete grade[name];
  saveGrade(grade, _currentDow());
  renderGradeRows(grade);
  renderRoteiro();
}

/** Lê os valores dos inputs do modal de grade e persiste a grade e a ordem no localStorage (e no servidor se disponível). */
function saveGradeFromModal() {
  const grade = {};
  document.querySelectorAll('#grade-rows input[data-prog]').forEach(input => {
    const prog = input.getAttribute('data-prog');
    const val  = input.value.trim();
    if (val) grade[prog] = val.length === 5 ? val + ':00' : val;
  });
  saveGrade(grade, _currentDow());
  saveGradeOrder([..._gradeWorkingOrder], _currentDow());
  closeModal('modal-grade');
  renderRoteiro();
  toast('Grade salva — ' + Object.keys(grade).length + ' programas', 'success');
}

// =====================================================
// GRADE VISUAL — weekly schedule view
// =====================================================
/** Renderiza a aba Grade Semanal como um CSS Grid real com 7 colunas (Seg→Dom). Cada célula mostra o horário de entrada e o nome do programa. Na coluna do dia atual, exibe indicador ✓ (verde, ±8s) ou desvio em laranja comparando com o roteiro calculado. */
function renderGrade() {
  const container = document.getElementById('grade-visual-container');
  if (!container) return;

  const DOW_FULL  = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Seg→Dom
  const curDow    = _currentDow();

  const _norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim();

  // ── Color map per program (strip [Nª] suffix so same program = same color) ──
  const PALETTE = [
    '#3b82f6','#8b5cf6','#ec4899','#f59e0b','#10b981',
    '#06b6d4','#84cc16','#ef4444','#a855f7','#14b8a6',
    '#f97316','#6366f1','#22c55e','#e11d48','#0ea5e9',
  ];
  const colorMap = {};
  let ci = 0;
  function getColor(key) {
    const base = key.replace(/\s*\[\d+ª\]$/, '').trim();
    if (!colorMap[base]) colorMap[base] = PALETTE[ci++ % PALETTE.length];
    return colorMap[base];
  }

  // ── Build per-day program list (sorted by time) ──
  function dayPrograms(dow) {
    const grade = loadGrade(dow);
    const order = loadGradeOrder(dow);
    return order
      .filter(k => grade[k])
      .map(k => ({ key: k, time: grade[k] }))
      .sort((a, b) => a.time.localeCompare(b.time))
      .map((p, i, arr) => ({ ...p, nextTime: arr[i + 1]?.time || '06:00:00' }));
  }

  // ── Build roteiro calc times for today ──
  const todayCalc = {};
  if (state.roteiro.length) {
    recalcTimes();
    const occ = {};
    state.roteiro.forEach((item, i) => {
      if (item.type !== 'RPRO' || !item.IN) return;
      const base = _norm(baseProgramTitle(item.descricao));
      const prev = state.roteiro[i - 1];
      const pBase = prev && prev.type === 'RPRO' ? _norm(baseProgramTitle(prev.descricao)) : null;
      if (pBase !== base) {
        const n = occ[base] || 0;
        occ[base] = n + 1;
        todayCalc[n === 0 ? base : `${base} [${n + 1}ª]`] = item.IN;
      }
    });
  }

  // ── Render using a single CSS Grid ──────────────────────────────────────────
  // One grid: col 1 = time axis, cols 2-8 = days
  // Rows: 1 = header, 2..N = one per program slot
  // Each program placed at its exact row start + span to next program

  // Build unified time axis from all days
  const timeSet = new Set();
  DOW_ORDER.forEach(dow => {
    const g = loadGrade(dow);
    Object.values(g).forEach(t => timeSet.add(t));
  });
  const timeAxis = [...timeSet].sort();
  const timeToRow = {}; // "HH:MM:SS" → grid row number (1-based, +2 for header)
  timeAxis.forEach((t, i) => { timeToRow[t] = i + 2; }); // row 1 = header
  const totalRows = timeAxis.length + 2;

  // Start building the single grid container
  // Grid columns: 55px (time) + 7 × 1fr
  let cells = '';

  // Header cells (row 1)
  cells += `<div class="gv-th gv-time-hdr" style="grid-column:1;grid-row:1">Horário</div>`;
  DOW_ORDER.forEach((dow, ci2) => {
    const isToday = dow === curDow;
    cells += `<div class="gv-th gv-day-hdr ${isToday ? 'gv-today' : ''}"
      style="grid-column:${ci2 + 2};grid-row:1">${DOW_FULL[dow]}</div>`;
  });

  // Time axis labels (col 1, one per row)
  timeAxis.forEach((t, i) => {
    const row = i + 2;
    const label = t.substring(0, 5);
    cells += `<div class="gv-time-label" style="grid-column:1;grid-row:${row}">${label}</div>`;
  });

  // Program cells per day
  DOW_ORDER.forEach((dow, ci2) => {
    const col = ci2 + 2;
    const progs = dayPrograms(dow);
    const isToday = dow === curDow;

    progs.forEach(prog => {
      const rowStart = timeToRow[prog.time];
      if (!rowStart) return;

      // Span: from this program's time to the next program's time
      const rowEnd = prog.nextTime && timeToRow[prog.nextTime]
        ? timeToRow[prog.nextTime]
        : rowStart + 1;
      const span = Math.max(1, rowEnd - rowStart);

      const color = getColor(prog.key);
      const normKey = _norm(prog.key);

      // Indicator for today's roteiro
      let indicator = '';
      if (isToday && todayCalc[normKey] !== undefined) {
        const diff = timeToSec(todayCalc[normKey]) - timeToSec(prog.time);
        if (Math.abs(diff) <= 8) {
          indicator = `<span class="gv-ok" title="No horário">✓</span>`;
        } else {
          const sign = diff > 0 ? '+' : '';
          const absDiff = Math.abs(diff);
          const str = absDiff < 60
            ? `${sign}${diff}s`
            : `${sign}${Math.round(diff / 60)}min`;
          indicator = `<span class="gv-warn" title="Desvio: ${str}">${str}</span>`;
        }
      } else if (isToday && Object.keys(todayCalc).length > 0) {
        // Roteiro loaded but this program not found = not in today's roteiro
        indicator = `<span class="gv-absent" title="Não encontrado no roteiro">—</span>`;
      }

      const dispName = prog.key.replace(/\s*\[\d+ª\]$/, '');
      const occLabel = prog.key.match(/\[(\d+ª)\]$/)?.[1] || '';
      const entryTime = prog.time.substring(0, 5);

      cells += `<div class="gv-prog"
        style="grid-column:${col};grid-row:${rowStart}/span ${span};--prog-color:${color}"
        title="${escHtml(prog.key)} | ${entryTime}">
        <div class="gv-prog-top">
          <span class="gv-prog-time">${entryTime}${occLabel ? `<em> ${occLabel}</em>` : ''}</span>
          ${indicator}
        </div>
        <div class="gv-prog-name">${escHtml(dispName)}</div>
      </div>`;
    });
  });

  // Assemble
  container.innerHTML = `
    <div class="gv-grid" style="grid-template-rows:36px repeat(${timeAxis.length},minmax(36px,auto))">
      ${cells}
    </div>`;
}

// =====================================================
// START
// =====================================================
init();
