/* Acesso de Contingência — telas e fluxo */
(function () {
  'use strict';
  const VERSAO_APP = 'v4 · 08/12/2026';
  const R = window.Regras;
  const DB = window.DB;
  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal-raiz');

  const S = {
    usuario: null,          // usuário logado
    cont: null,             // contingência aberta (ou null)
    sentido: 'Entrada',
    veiculo: false,
    cfg: { ...R.CONFIG_PADRAO },
    pessoas: new Map(),     // cpf -> pessoa
    cartoes: new Map(),     // cartão normalizado -> cpf
    tela: '',
    ocupado: false,         // processando um acesso
    ultimoResultado: '',
    dentro: 0,
  };

  /* ---------------- utilitários ---------------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hora = t => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dataHoraCurta = t => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const PAPEIS = { admin: 'Administrador', supervisor: 'Supervisor', operador: 'Operador' };
  const nivel = p => ({ operador: 1, supervisor: 2, admin: 3 }[p] || 0);
  const pode = (u, p) => !!u && nivel(u.papel) >= nivel(p);
  const SENT_TXT = s => (s === 'Entrada' ? 'ENTRADA' : 'SAÍDA');
  const OPOSTO = s => (s === 'Entrada' ? 'Saida' : 'Entrada');
  /* cor do modo: pedestre entrada azul · pedestre saída verde · veículo entrada âmbar · veículo saída fúcsia */
  const corModo = (sentido, veiculo) => (veiculo ? (sentido === 'Entrada' ? 'ambar' : 'fucsia') : (sentido === 'Entrada' ? 'azul' : 'verde'));
  const classeTela = (sentido, veiculo) => (veiculo ? (sentido === 'Entrada' ? 'veic-ent' : 'veic-sai') : (sentido === 'Entrada' ? 'entrada' : 'saida'));

  function toast(msg, ms) {
    const d = document.createElement('div');
    d.className = 'toast'; d.textContent = msg; document.body.appendChild(d);
    setTimeout(() => d.remove(), ms || 2600);
  }

  let audio = null;
  function som(tipo) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const notas = { ok: [[880, 0.12]], aviso: [[660, 0.12], [660, 0.12]], erro: [[220, 0.25], [180, 0.35]] }[tipo] || [[880, 0.1]];
      let t = audio.currentTime;
      notas.forEach(([f, d]) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; o.type = tipo === 'erro' ? 'square' : 'sine';
        g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
        o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + d);
        t += d + 0.05;
      });
    } catch (e) { /* sem som */ }
  }

  async function hashPin(login, pin) {
    const txt = `acesso:${login}:${pin}`;
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 2166136261; // FNV-1a (quando o navegador não oferece SHA-256)
    for (let i = 0; i < txt.length; i++) { h ^= txt.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 'f' + (h >>> 0).toString(16);
  }

  /* ---------------- modal ---------------- */
  let modalAtual = null;
  function abrirModal(html, aoMontar) {
    fecharModal();
    const fundo = document.createElement('div');
    fundo.className = 'fundo-modal';
    fundo.innerHTML = `<div class="modal">${html}</div>`;
    $modal.appendChild(fundo);
    const ctl = { raiz: fundo.firstElementChild, fechar: () => { if (modalAtual === ctl) fecharModal(); } };
    modalAtual = ctl;
    if (aoMontar) aoMontar(ctl.raiz, ctl);
    return ctl;
  }
  function fecharModal() { $modal.innerHTML = ''; modalAtual = null; }

  function confirmar(titulo, texto, rotuloSim, cor) {
    return new Promise(ok => {
      abrirModal(`<div class="mt ${cor || ''}">${esc(titulo)}</div><div class="texto">${texto}</div>
        <div class="rod"><button class="bt ${cor || 'azul'}" data-s>${esc(rotuloSim || 'Confirmar')}</button><button class="bt" data-n>Cancelar</button></div>`,
        (r, c) => {
          r.querySelector('[data-s]').onclick = () => { c.fechar(); ok(true); };
          r.querySelector('[data-n]').onclick = () => { c.fechar(); ok(false); };
        });
    });
  }

  /* Teclado numérico reutilizável. */
  function tecladoHtml(rotuloOk) {
    return `<div class="teclado">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}
      <button class="esp" data-k="del">⌫</button><button data-k="0">0</button><button class="ok" data-k="ok">${esc(rotuloOk || 'OK')}</button></div>`;
  }
  function ligarTeclado(raiz, aoDigitar) {
    raiz.querySelectorAll('.teclado [data-k]').forEach(b => { b.onclick = () => aoDigitar(b.dataset.k); });
  }

  /* Pede PIN de supervisor/admin. Se o logado já tem o papel, usa ele. Retorna usuário ou null. */
  async function autorizar(papelMin, motivoTxt) {
    if (pode(S.usuario, papelMin)) return S.usuario;
    const lista = (await DB.all('usuarios')).filter(u => u.ativo !== false && pode(u, papelMin));
    if (!lista.length) { toast('Nenhum supervisor cadastrado.'); return null; }
    return new Promise(ok => {
      let escolhido = lista.length === 1 ? lista[0] : null, pin = '';
      const desenhar = (r, c) => {
        if (!escolhido) {
          r.innerHTML = `<div class="mt vermelho">Autorização do supervisor</div><div class="texto">${esc(motivoTxt || '')}</div><br>
            <div class="usuarios">${lista.map((u, i) => `<button data-i="${i}">${esc(u.nome)}<small>${PAPEIS[u.papel]}</small></button>`).join('')}</div>
            <div class="rod"><button class="bt" data-n>Cancelar</button></div>`;
          r.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => { escolhido = lista[+b.dataset.i]; desenhar(r, c); }; });
          r.querySelector('[data-n]').onclick = () => { c.fechar(); ok(null); };
          return;
        }
        r.innerHTML = `<div class="mt vermelho">PIN de ${esc(escolhido.nome)}</div><div class="texto">${esc(motivoTxt || '')}</div>
          <div class="pin-pontos">${[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, pin.length)).map(i => `<span class="${i < pin.length ? 'f' : ''}"></span>`).join('')}</div>
          ${tecladoHtml('OK')}<div class="rod"><button class="bt" data-n>Cancelar</button></div>`;
        r.querySelector('[data-n]').onclick = () => { c.fechar(); ok(null); };
        ligarTeclado(r, async k => {
          if (k === 'del') pin = pin.slice(0, -1);
          else if (k === 'ok') {
            if ((await hashPin(escolhido.login, pin)) === escolhido.pinHash) { c.fechar(); ok(escolhido); return; }
            som('erro'); toast('PIN incorreto'); pin = '';
          } else if (pin.length < 6) pin += k;
          desenhar(r, c);
        });
      };
      abrirModal('', desenhar);
    });
  }

  /* ---------------- carga inicial ---------------- */
  async function carregarPessoas() {
    const todas = await DB.all('pessoas');
    S.pessoas = new Map(todas.map(p => [p.cpf, p]));
    S.cartoes = new Map(todas.filter(p => p.cartao).map(p => [p.cartao, p.cpf]));
  }
  async function salvarPessoa(p) {
    const antiga = S.pessoas.get(p.cpf);
    if (antiga && antiga.cartao && antiga.cartao !== p.cartao) S.cartoes.delete(antiga.cartao);
    await DB.put('pessoas', p);
    S.pessoas.set(p.cpf, p);
    if (p.cartao) S.cartoes.set(p.cartao, p.cpf);
  }
  async function carregarContingencia() {
    const todas = await DB.all('contingencias');
    S.cont = todas.find(c => !c.fim) || null;
    if (S.cont) await contarDentro();
  }
  async function registrosDaCont(id) { return DB.porIndice('registros', 'contingencia', id); }
  async function contarDentro() {
    if (!S.cont) { S.dentro = 0; return; }
    const ult = new Map();
    (await registrosDaCont(S.cont.id)).filter(r => !r.cancelado).sort((a, b) => a.t - b.t).forEach(r => ult.set(r.cpf, r.sentido));
    S.dentro = [...ult.values()].filter(s => s === 'Entrada').length;
  }

  async function iniciar() {
    try {
      await DB.abrir();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      S.cfg = await DB.config();
      await carregarPessoas();
      await carregarContingencia();
      const usuarios = await DB.all('usuarios');
      if (!usuarios.length) return telaPrimeiroUso();
      telaLogin();
    } catch (e) {
      $app.innerHTML = `<div class="painel"><div class="corpo"><div class="centro"><div class="titulo">Não foi possível abrir o banco do tablet</div>
        <div class="texto">${esc(e.message || e)}</div><div class="texto">Abra pelo Chrome (não em aba anônima).</div></div></div></div>`;
    }
  }

  /* ---------------- primeiro uso ---------------- */
  function telaPrimeiroUso() {
    S.tela = 'setup';
    $app.innerHTML = `<div class="painel"><div class="cab">Acesso de Contingência <span class="sub">primeiro uso</span></div>
      <div class="corpo"><div class="centro"><div class="titulo">Criar o administrador</div>
      <div class="texto">É a conta que importa a base, cria supervisores e operadores e exporta os acessos.</div>
      <div style="width:min(620px,100%)">
        <div class="campo"><label>NOME</label><input id="n" autocomplete="off"></div>
        <div class="campo"><label>LOGIN (sem espaços)</label><input id="l" autocomplete="off" autocapitalize="none"></div>
        <div class="dois"><div class="campo"><label>PIN (4 a 6 números)</label><input id="p1" type="password" inputmode="numeric" maxlength="6"></div>
        <div class="campo"><label>REPITA O PIN</label><input id="p2" type="password" inputmode="numeric" maxlength="6"></div></div>
        <button class="bt azul grande" id="criar" style="width:100%">CRIAR ADMINISTRADOR</button>
      </div></div></div></div>`;
    document.getElementById('criar').onclick = async () => {
      const nome = R.normNome(document.getElementById('n').value);
      const login = document.getElementById('l').value.trim().toLowerCase();
      const p1 = document.getElementById('p1').value, p2 = document.getElementById('p2').value;
      if (!nome || !/^[a-z0-9._-]{2,}$/.test(login)) return toast('Preencha nome e login (letras/números, sem espaço).');
      if (!/^\d{4,6}$/.test(p1)) return toast('O PIN precisa ter de 4 a 6 números.');
      if (p1 !== p2) return toast('Os dois PINs não são iguais.');
      await DB.put('usuarios', { login, nome, papel: 'admin', ativo: true, pinHash: await hashPin(login, p1), criado: Date.now() });
      await DB.log('usuario_criado', `${login} (admin)`, login);
      toast('Administrador criado.');
      telaLogin();
    };
  }

  /* ---------------- login ---------------- */
  async function telaLogin() {
    S.tela = 'login'; S.usuario = null; fecharModal();
    const usuarios = (await DB.all('usuarios')).filter(u => u.ativo !== false).sort((a, b) => a.nome.localeCompare(b.nome));
    $app.innerHTML = `<div class="painel"><div class="cab">Acesso de Contingência <span class="sub">${esc(S.cfg.nomePortao || 'Portão principal')}</span>
      <span class="dir sub">${S.cont ? '🟢 Contingência aberta' : '⚪ Sem contingência aberta'} · ${VERSAO_APP}</span></div>
      <div class="corpo"><div class="centro"><div class="titulo">Quem vai operar?</div>
      <div class="usuarios">${usuarios.map(u => `<button data-l="${esc(u.login)}">${esc(u.nome)}<small>${PAPEIS[u.papel]}</small></button>`).join('')}</div>
      </div></div></div>`;
    $app.querySelectorAll('[data-l]').forEach(b => {
      b.onclick = () => pedirPin(usuarios.find(u => u.login === b.dataset.l));
    });
  }

  function pedirPin(u) {
    let pin = '';
    abrirModal('', function desenhar(r, c) {
      r.innerHTML = `<div class="mt">${esc(u.nome)}</div><div class="texto">${PAPEIS[u.papel]} — digite o PIN</div>
        <div class="pin-pontos">${[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, pin.length)).map(i => `<span class="${i < pin.length ? 'f' : ''}"></span>`).join('')}</div>
        ${tecladoHtml('ENTRAR')}<div class="rod"><button class="bt" data-n>Voltar</button></div>`;
      r.querySelector('[data-n]').onclick = () => c.fechar();
      ligarTeclado(r, async k => {
        if (k === 'del') pin = pin.slice(0, -1);
        else if (k === 'ok') {
          if ((await hashPin(u.login, pin)) === u.pinHash) {
            c.fechar(); S.usuario = u; S.veiculo = false; await DB.log('login', '', u.login); manterTelaLigada(); return irParaOperacao();
          }
          som('erro'); toast('PIN incorreto'); pin = '';
        } else if (pin.length < 6) pin += k;
        desenhar(r, c);
      });
    });
  }

  let wakeLock = null;
  async function manterTelaLigada() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* ok */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.usuario) manterTelaLigada(); });

  function irParaOperacao() { return S.cont ? telaPrincipal() : telaSemContingencia(); }

  /* ---------------- sem contingência ---------------- */
  async function telaSemContingencia() {
    S.tela = 'sem';
    const todas = (await DB.all('contingencias')).sort((a, b) => b.inicio - a.inicio);
    const ult = todas[0];
    $app.innerHTML = `<div class="painel"><div class="cab">Acesso de Contingência <span class="sub">${esc(S.usuario.nome)} · ${PAPEIS[S.usuario.papel]}</span>
      <span class="dir"><button class="bt peq" id="menu">⚙ Menu</button><button class="bt peq" id="sair">Trocar operador</button></span></div>
      <div class="corpo"><div class="centro">
        <div class="titulo">Nenhuma contingência aberta</div>
        <div class="texto">Enquanto não houver contingência aberta, o tablet não registra acessos.<br>Use o sistema principal.</div>
        ${ult ? `<div class="texto" style="font-size:17px">Última: nº ${ult.id} · ${dataHoraCurta(ult.inicio)} → ${ult.fim ? dataHoraCurta(ult.fim) : '—'}</div>` : ''}
        <button class="bt vermelho grande" id="abrir">⚠ ABRIR CONTINGÊNCIA</button>
        <div class="texto" style="font-size:16px">Só supervisor ou administrador.</div>
      </div></div></div>`;
    document.getElementById('abrir').onclick = abrirContingencia;
    document.getElementById('sair').onclick = telaLogin;
    document.getElementById('menu').onclick = abrirMenu;
  }

  async function abrirContingencia() {
    const sup = await autorizar('supervisor', 'Abrir contingência');
    if (!sup) return;
    const motivos = ['Sistema principal fora do ar', 'Catraca/leitor do portão com defeito', 'Falta de energia/rede', 'Outro'];
    abrirModal(`<div class="mt vermelho">Abrir contingência</div>
      <div class="texto">Motivo:</div><br><div class="opcoes">${motivos.map((m, i) => `<button data-i="${i}" class="${i === 0 ? 'sel' : ''}">${esc(m)}</button>`).join('')}</div>
      <div class="cartao-info amarelo" style="margin-top:18px"><div class="a">A contingência começa do zero</div>
      <div class="b">Registros de contingências anteriores não contam. Quem já está dentro entrou pelo sistema principal: a primeira SAÍDA dessas pessoas é aceita.</div></div>
      <div class="rod"><button class="bt vermelho grande" data-s>ABRIR AGORA</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
      let motivo = motivos[0];
      r.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => { motivo = motivos[+b.dataset.i]; r.querySelectorAll('[data-i]').forEach(x => x.classList.toggle('sel', x === b)); }; });
      r.querySelector('[data-n]').onclick = () => c.fechar();
      r.querySelector('[data-s]').onclick = async () => {
        if ((await DB.all('contingencias')).some(x => !x.fim)) { c.fechar(); await carregarContingencia(); return irParaOperacao(); }
        const id = await DB.put('contingencias', { inicio: Date.now(), fim: null, abertoPor: sup.login, abertoPorNome: sup.nome, motivo, portao: S.cfg.nomePortao || 'Portão principal' });
        await DB.log('contingencia_aberta', `nº ${id} · ${motivo}`, sup.login);
        c.fechar(); await carregarContingencia(); S.sentido = 'Entrada'; S.veiculo = false; S.ultimoResultado = '';
        toast(`Contingência nº ${id} aberta`); telaPrincipal();
      };
    });
  }

  /* ---------------- tela principal ---------------- */
  function telaPrincipal() {
    S.tela = 'principal';
    const ent = S.sentido === 'Entrada';
    $app.innerHTML = `<div class="principal ${classeTela(S.sentido, S.veiculo)}" id="pri">
      ${relogioSuspeito() ? '<div class="aviso-relogio">⚠ O relógio do tablet parece errado (anterior ao último registro). Avise o supervisor.</div>' : ''}
      <div class="topo"><span>Operador: <b>${esc(S.usuario.nome)}</b></span>
        <span class="contador">· Contingência nº ${S.cont.id} desde ${dataHoraCurta(S.cont.inicio)} · <b id="dentro">${S.dentro}</b> dentro</span>
        <span class="dir"><span class="relogio" id="relogio">${hora(Date.now())}</span><button class="btn-menu" id="menu">⚙</button></span></div>
      <div class="seletor"><button class="ent ${ent ? 'ativo' : ''}" id="bEnt">▶ ENTRADA</button><button class="sai ${!ent ? 'ativo' : ''}" id="bSai">▶ SAÍDA</button></div>
      <div class="faixa-modo">${S.veiculo ? '🚗 MODO VEÍCULO' : '🚶 MODO A PÉ'}</div>
      <div class="dica">Aproxime o cartão do leitor</div>
      <div class="area-resultado" id="res">${S.ultimoResultado}</div>
      <div class="rodape"><button id="bVei" class="${S.veiculo ? 'ligado' : ''}">${S.veiculo ? '🚶 A PÉ' : '🚗 VEÍCULO'}</button>
        <button id="bBus">🔎 BUSCAR</button><button id="bCpf">ACESSO POR CPF</button></div>
    </div>`;
    document.getElementById('bEnt').onclick = () => trocarSentido('Entrada');
    document.getElementById('bSai').onclick = () => trocarSentido('Saida');
    document.getElementById('bVei').onclick = () => { S.veiculo = !S.veiculo; S.ultimoResultado = ''; telaPrincipal(); };
    document.getElementById('bBus').onclick = () => buscar();
    document.getElementById('bCpf').onclick = () => acessoPorCpf();
    document.getElementById('menu').onclick = abrirMenu;
    ligarAcoesResultado();
  }
  function trocarSentido(s) { if (S.sentido !== s) { S.sentido = s; S.ultimoResultado = ''; telaPrincipal(); } }

  let ultimoRegistroT = 0;
  function relogioSuspeito() { return ultimoRegistroT && Date.now() < ultimoRegistroT - 60000; }
  setInterval(() => { const r = document.getElementById('relogio'); if (r) r.textContent = hora(Date.now()); }, 5000);

  let acoesResultado = {};
  function mostrarResultado(cls, ic, a, b, acoesHtml, acoes, sentidoReg, veiculoReg) {
    const modo = cls === 'ok' ? ' m-' + corModo(sentidoReg || S.sentido, veiculoReg == null ? S.veiculo : veiculoReg) : '';
    S.ultimoResultado = `<div class="resultado ${cls}${modo}"><div class="ic">${ic}</div><div><div class="a">${a}</div><div class="b">${b}</div></div>
      ${acoesHtml ? `<div class="acoes">${acoesHtml}</div>` : ''}</div>`;
    acoesResultado = acoes || {};
    const res = document.getElementById('res');
    if (res) { res.innerHTML = S.ultimoResultado; ligarAcoesResultado(); }
    const pri = document.getElementById('pri');
    if (pri && cls === 'erro') { pri.classList.remove('flash-erro'); void pri.offsetWidth; pri.classList.add('flash-erro'); }
    const d = document.getElementById('dentro'); if (d) d.textContent = S.dentro;
  }
  function ligarAcoesResultado() {
    document.querySelectorAll('#res [data-acao]').forEach(b => { const f = acoesResultado[b.dataset.acao]; if (f) b.onclick = f; });
  }

  /* ---------------- leitor de cartão (teclado USB) ---------------- */
  let buffer = '', ultimaTecla = 0, timerLeitor = null;
  document.addEventListener('keydown', e => {
    const alvo = e.target;
    const digitando = alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'TEXTAREA' || alvo.tagName === 'SELECT');
    if (digitando) return;                                  // campo de texto aberto: o leitor digita nele
    if (S.leitorDestino) {                                  // tela de vincular cartão aguardando leitura
      capturar(e, cod => { const f = S.leitorDestino; S.leitorDestino = null; f(cod); });
      return;
    }
    if (S.tela !== 'principal' || modalAtual) {             // nada fica gravado por baixo de uma janela aberta
      if (e.key === 'Enter' && buffer && modalAtual) toast('Feche a janela aberta antes de passar o cartão.');
      if (e.key === 'Enter') buffer = '';
      return;
    }
    capturar(e, cod => processarCartao(cod));
  });
  function capturar(e, fim) {
    const agora = Date.now();
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      if (buffer.length >= 3) { const c = buffer; buffer = ''; clearTimeout(timerLeitor); fim(c); }
      buffer = '';
      return;
    }
    if (e.key.length === 1 && /[0-9a-zA-Z]/.test(e.key)) {
      if (agora - ultimaTecla > 250) buffer = '';
      buffer += e.key; ultimaTecla = agora;
      clearTimeout(timerLeitor);
      // leitor sem Enter no final: fecha a leitura após 400 ms sem teclas
      timerLeitor = setTimeout(() => { if (buffer.length >= 6) { const c = buffer; buffer = ''; fim(c); } }, 400);
    }
  }

  async function processarCartao(bruto) {
    if (S.ocupado) return;
    const cartao = R.normCartao(bruto);
    const cpf = S.cartoes.get(cartao);
    const p = cpf && S.pessoas.get(cpf);
    if (!p) {
      som('erro');
      return mostrarResultado('erro', '✖', 'CARTÃO NÃO CADASTRADO', `Cartão ${esc(bruto)} — nada foi gravado. Use ACESSO POR CPF.`);
    }
    if (R.TIPOS_SEM_CARTAO.includes(p.tipo)) {
      som('erro');
      return mostrarResultado('erro', '✖', 'CARTÃO ROTATIVO', `${esc(p.tipo)} acessa só por CPF. Nada foi gravado.`);
    }
    await registrarAcesso(p, { viaCartao: true, cartao });
  }

  /* ---------------- registrar acesso (cartão ou CPF) ---------------- */
  async function registrarAcesso(p, op, sentidoForcado) {
    if (S.ocupado) return;
    S.ocupado = true;
    try {
      const sentido = sentidoForcado || S.sentido;
      const regs = await DB.porIndice('registros', 'cont_cpf', [S.cont.id, p.cpf]);
      const av = R.avaliarAcesso(regs, sentido, Date.now(), Number(S.cfg.janelaRepeticaoSeg) || 60);
      if (av.tipo === 'aviso') {
        som('aviso');
        return mostrarResultado('aviso', '!', `${esc(p.nome)} — já registrado agora`, `${SENT_TXT(sentido)} às ${hora(av.ultimo.t)}. Repetição ignorada, nada foi gravado.`);
      }
      if (av.tipo === 'bloqueio') {
        som('erro');
        const txt = av.dentro ? `Já está DENTRO desde ${hora(av.ultimo.t)} (${dataHoraCurta(av.ultimo.t)}).` : `Já SAIU às ${hora(av.ultimo.t)} e não tem entrada depois disso.`;
        mostrarResultado('erro', '⛔', `BLOQUEADO — ${esc(p.nome)}`, `${txt} Nada foi gravado.`,
          '<button class="bt escuro" data-acao="justificar">JUSTIFICAR</button><button class="bt vermelho" data-acao="liberar">LIBERAR (supervisor)</button>',
          { justificar: () => justificarBloqueio(p, op, av, sentido), liberar: () => liberarBloqueio(p, op, av, sentido) });
        return;
      }
      await gravar(p, op, sentido, av, null);
    } finally { S.ocupado = false; }
  }

  /* Operador resolve o bloqueio sozinho: cria o acesso que faltou (5 min antes) e registra o atual. */
  function justificarBloqueio(p, op, av, sentido) {
    const faltou = OPOSTO(sentido);                      // o acesso que não foi registrado
    const motivoPadrao = faltou === 'Saida' ? 'Saiu sem registrar' : 'Entrou sem registrar';
    const tPrev = R.horarioAjuste(Date.now(), av.ultimo.t);
    abrirModal(`<div class="mt">Justificar o bloqueio</div>
      <div class="texto"><b>${esc(p.nome)}</b> · ${av.dentro ? `consta DENTRO desde ${hora(av.ultimo.t)}` : `consta que SAIU às ${hora(av.ultimo.t)}`}</div>
      <div class="cartao-info amarelo" style="margin:14px 0"><div class="a">O sistema vai:</div>
        <div class="b">1) criar uma <b>${SENT_TXT(faltou)}</b> de ajuste por volta das <b>${hora(tPrev)}</b>, marcada como “acesso de ajuste criado pelo operador”;<br>
        2) registrar a <b>${SENT_TXT(sentido)}</b> agora.</div></div>
      <div class="texto">O que aconteceu?</div><br>
      <div class="opcoes"><button data-m="padrao">${esc(motivoPadrao)}</button><button data-m="outro">Outro motivo</button></div>
      <div class="campo" id="co" style="margin-top:14px;display:none"><label>DESCREVA O MOTIVO</label><input id="txt" maxlength="120" autocomplete="off"><div class="msg" id="mo"></div></div>
      <div class="rod"><button class="bt escuro grande" data-s disabled>REGISTRAR ${SENT_TXT(sentido)}</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
      let escolha = '';
      r.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => {
        escolha = b.dataset.m; r.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('sel', x === b));
        r.querySelector('#co').style.display = escolha === 'outro' ? 'block' : 'none';
        r.querySelector('[data-s]').disabled = false;
        if (escolha === 'outro') setTimeout(() => r.querySelector('#txt').focus(), 50);
      }; });
      r.querySelector('[data-n]').onclick = () => c.fechar();
      r.querySelector('[data-s]').onclick = async () => {
        let justificativa = motivoPadrao;
        if (escolha === 'outro') {
          const t = r.querySelector('#txt').value.trim().replace(/\s+/g, ' ');
          if (t.length < 5) { som('erro'); r.querySelector('#co').className = 'campo ruim'; r.querySelector('#mo').textContent = 'Escreva o motivo (pelo menos 5 letras).'; return; }
          justificativa = t;
        }
        c.fechar();
        S.ocupado = true;
        try { await gravar(p, op, sentido, { ...av, tipo: 'ok', sistemaPrincipal: false }, null, { justificativa }); }
        finally { S.ocupado = false; }
      };
    });
  }

  async function liberarBloqueio(p, op, av, sentido) {
    const sup = await autorizar('supervisor', `Liberar o bloqueio de ${p.nome}`);
    if (!sup) return;
    const motivos = ['Erro de sentido no registro anterior', 'Saiu/entrou por outro portão', 'Entrou/saiu pelo sistema principal', 'Outro'];
    abrirModal(`<div class="mt vermelho">⛔ Liberar bloqueio</div><div class="texto"><b>${esc(p.nome)}</b> · registrar ${SENT_TXT(sentido)} mesmo assim<br>
      <span style="font-size:17px">“Erro de sentido” corrige o registro anterior (${SENT_TXT(av.ultimo.sentido)} de ${hora(av.ultimo.t)} vira ${SENT_TXT(av.ultimo.sentido === 'Entrada' ? 'Saida' : 'Entrada')}). Os outros motivos só liberam e ficam na planilha de conferência.</span></div><br>
      <div class="opcoes">${motivos.map((m, i) => `<button data-i="${i}">${esc(m)}</button>`).join('')}</div>
      <div class="rod"><button class="bt vermelho" data-s disabled>LIBERAR E REGISTRAR</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
      let motivo = '';
      r.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => { motivo = motivos[+b.dataset.i]; r.querySelectorAll('[data-i]').forEach(x => x.classList.toggle('sel', x === b)); r.querySelector('[data-s]').disabled = false; }; });
      r.querySelector('[data-n]').onclick = () => c.fechar();
      r.querySelector('[data-s]').onclick = async () => {
        if (motivo === motivos[0]) {
          // o registro anterior estava com o sentido trocado: corrige ele em vez de gravar dois iguais seguidos
          if (av.ultimo.exportado) { som('erro'); toast('O registro anterior já foi exportado e não pode ser corrigido. Escolha outro motivo.', 5000); return; }
          const corrigido = { ...av.ultimo, sentido: av.ultimo.sentido === 'Entrada' ? 'Saida' : 'Entrada', sentidoOriginal: av.ultimo.sentido,
            corrigidoPor: sup.login, corrigidoEm: Date.now() };
          await DB.put('registros', corrigido);
          await DB.log('sentido_corrigido', `#${corrigido.id} ${corrigido.cpf} ${corrigido.sentidoOriginal}→${corrigido.sentido}`, sup.login);
        }
        c.fechar();
        S.ocupado = true;
        try { await gravar(p, op, sentido, { ...av, tipo: 'ok', sistemaPrincipal: false }, { por: sup.login, porNome: sup.nome, motivo }); }
        finally { S.ocupado = false; }
      };
    });
  }

  async function gravar(p, op, sentido, av, liberacao, ajuste) {
    const veiculo = S.veiculo;
    let placa = '';
    if (veiculo) {
      placa = await pedirPlaca(p, sentido);
      if (placa === null) { mostrarResultado('aviso', '!', 'Registro de veículo cancelado', 'Nada foi gravado.'); return; }
    }
    const agora = Date.now();
    const base = { contingencia: S.cont.id, cpf: p.cpf, nome: p.nome, empresa: p.empresa || '', tipo: p.tipo || '',
      operador: S.usuario.login, cancelado: false, exportado: false };
    let regAjuste = null;
    if (ajuste) {
      // acesso que faltou: sentido oposto, 5 min antes (nunca antes do registro anterior), no mesmo modo do acesso que ele fecha
      regAjuste = { ...base, sentido: OPOSTO(sentido), t: R.horarioAjuste(agora, av.ultimo.t), placa: av.ultimo.placa || '',
        viaCartao: false, cartao: '', semCartaoComCartao: false, sistemaPrincipal: false, liberacao: null,
        ajuste: true, justificativa: ajuste.justificativa };
      regAjuste.id = await DB.put('registros', regAjuste);
    }
    const reg = { ...base, sentido, t: agora, placa, viaCartao: !!op.viaCartao, cartao: op.cartao || '',
      semCartaoComCartao: !op.viaCartao && !!p.cartao, sistemaPrincipal: !!av.sistemaPrincipal,
      liberacao: liberacao || null, comAjuste: !!ajuste };
    reg.id = await DB.put('registros', reg);
    ultimoRegistroT = Math.max(ultimoRegistroT, reg.t);
    if (liberacao) await DB.log('bloqueio_liberado', `${p.cpf} ${sentido} · ${liberacao.motivo}`, liberacao.por);
    if (regAjuste) await DB.log('ajuste_operador', `${p.cpf} ${regAjuste.sentido} criada ${R.dataHora(regAjuste.t)} · ${ajuste.justificativa}`, S.usuario.login);
    if (placa && placa !== p.placa) await salvarPessoa({ ...p, placa });
    await contarDentro();
    som('ok');
    const extra = [p.tipo ? p.tipo.charAt(0) + p.tipo.slice(1).toLowerCase() : '', p.empresa, placa ? `🚗 ${placa}` : '',
      op.viaCartao ? `cartão ${op.cartao}` : 'por CPF', av.sistemaPrincipal ? 'entrou pelo sistema principal' : '',
      liberacao ? `liberado por ${liberacao.porNome}` : '',
      regAjuste ? `ajuste: ${SENT_TXT(regAjuste.sentido)} criada às ${hora(regAjuste.t)} (${ajuste.justificativa})` : '']
      .filter(Boolean).map(esc).join(' · ');
    mostrarResultado('ok', '✔', `${esc(p.nome)} — ${SENT_TXT(sentido)} ${hora(reg.t)}`, extra, '', null, sentido, veiculo);
  }

  function pedirPlaca(p, sentido) {
    return new Promise(ok => {
      abrirModal(`<div class="mt ${corModo(sentido, true)}">🚗 ${SENT_TXT(sentido)} DE VEÍCULO</div><div class="texto"><b>${esc(p.nome)}</b>${p.empresa ? ' · ' + esc(p.empresa) : ''}</div><br>
        <div class="campo" id="cp"><label>PLACA</label><input id="pl" value="${esc(p.placa || '')}" maxlength="8" autocomplete="off" autocapitalize="characters"
          style="font-size:44px;font-weight:900;letter-spacing:6px"><div class="msg" id="pm"></div></div>
        <div class="rod"><button class="bt ${corModo(sentido, true)} grande" data-s>CONFIRMAR</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
        const inp = r.querySelector('#pl'), cp = r.querySelector('#cp'), pm = r.querySelector('#pm');
        const validar = () => {
          const v = R.normPlaca(inp.value);
          const okp = R.placaValida(v);
          cp.className = 'campo ' + (v ? (okp ? 'bom' : 'ruim') : '');
          pm.textContent = v ? (okp ? '✔ placa válida' : '✖ placa inválida (ex.: ABC1D23 ou ABC1234)') : '';
          return okp ? v : '';
        };
        inp.oninput = () => { inp.value = R.normPlaca(inp.value); validar(); };
        validar();
        if (!p.placa) setTimeout(() => inp.focus(), 50);
        r.querySelector('[data-n]').onclick = () => { c.fechar(); ok(null); };
        r.querySelector('[data-s]').onclick = () => { const v = validar(); if (!v) { som('erro'); inp.focus(); return; } c.fechar(); ok(v); };
      });
    });
  }

  /* ---------------- buscar (CPF ou nome) com último acesso ---------------- */
  function buscar() {
    let modo = 'cpf', cpf = '', nome = '';
    abrirModal('', function desenhar(r, c) {
      const termo = modo === 'cpf' ? cpf : nome;
      const res = modo === 'cpf' ? (cpf.length === 11 ? R.buscarPessoas([...S.pessoas.values()], cpf) : []) : R.buscarPessoas([...S.pessoas.values()], nome);
      const cpfInvalido = modo === 'cpf' && cpf.length === 11 && !R.cpfValido(cpf);
      let lista = '';
      if (cpfInvalido) lista = '<div class="cartao-info vermelho"><div class="a">✖ CPF inválido</div><div class="b">Confira os números com o documento.</div></div>';
      else if (res.length) lista = res.map(p => `<button class="item-busca" data-cpf="${p.cpf}"><b>${esc(p.nome)}</b><small>${esc(p.tipo || '')}${p.empresa ? ' · ' + esc(p.empresa) : ''} · CPF ***.${p.cpf.slice(3, 6)}.${p.cpf.slice(6, 9)}-**</small></button>`).join('');
      else if (modo === 'cpf' && cpf.length === 11) lista = `<div class="cartao-info amarelo"><div class="a">CPF válido — não está na base</div><div class="b">Faça o cadastro rápido.</div></div>
          <div class="rod"><button class="bt escuro grande" data-cad>CADASTRAR</button></div>`;
      else if (modo === 'nome' && R.normNome(nome).replace(/\s/g, '').length >= 3) lista = '<div class="texto">Ninguém encontrado com esse nome.</div>';
      else lista = `<div class="texto">${modo === 'cpf' ? 'Digite os 11 números do CPF.' : 'Digite pelo menos 3 letras do nome.'}</div>`;
      r.innerHTML = `<div class="mt">🔎 Buscar pessoa</div>
        <div class="opcoes" style="margin-bottom:14px"><button data-modo="cpf" class="${modo === 'cpf' ? 'sel' : ''}">Por CPF</button><button data-modo="nome" class="${modo === 'nome' ? 'sel' : ''}">Por nome</button></div>
        <div class="cpf-layout"><div class="esq">
          ${modo === 'cpf' ? `<div class="visor ${cpf.length === 11 ? (cpfInvalido ? 'ruim' : 'bom') : ''}">${R.formatarCpf(cpf) || '<span style="color:#9ca3af">digite o CPF</span>'}</div>`
            : `<input id="bn" class="busca" placeholder="Nome da pessoa" value="${esc(nome)}" autocomplete="off" autocapitalize="characters">`}
          <div class="lista-busca">${lista}</div>
        </div>${modo === 'cpf' ? tecladoHtml('OK') : ''}</div>
        <div class="rod"><button class="bt" data-n>Voltar</button></div>`;
      r.querySelector('[data-n]').onclick = () => c.fechar();
      r.querySelectorAll('[data-modo]').forEach(b => { b.onclick = () => { modo = b.dataset.modo; desenhar(r, c); if (modo === 'nome') setTimeout(() => { const i = r.querySelector('#bn'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 50); }; });
      if (modo === 'cpf') ligarTeclado(r, k => { if (k === 'del') cpf = cpf.slice(0, -1); else if (k !== 'ok' && cpf.length < 11) cpf += k; desenhar(r, c); });
      const bn = r.querySelector('#bn');
      if (bn) bn.oninput = () => { nome = bn.value; const pos = bn.selectionStart; desenhar(r, c); const n = r.querySelector('#bn'); n.focus(); n.setSelectionRange(pos, pos); };
      r.querySelectorAll('[data-cpf]').forEach(b => { b.onclick = () => detalheBusca(S.pessoas.get(b.dataset.cpf)); });
      const bk = r.querySelector('[data-cad]'); if (bk) bk.onclick = () => cadastroRapido(cpf);
      if (cpfInvalido) som('erro');
    });
  }

  async function detalheBusca(p) {
    const regsCont = (await DB.porIndice('registros', 'cont_cpf', [S.cont.id, p.cpf])).filter(x => !x.cancelado).sort((a, b) => a.t - b.t);
    const ultCont = regsCont[regsCont.length - 1] || null;
    let ultAnt = null;
    if (!ultCont) {
      const todos = (await DB.porIndice('registros', 'cpf', p.cpf)).filter(x => !x.cancelado && x.contingencia !== S.cont.id).sort((a, b) => a.t - b.t);
      ultAnt = todos[todos.length - 1] || null;
    }
    const prox = R.proximoSentido(regsCont);
    const descr = x => `${SENT_TXT(x.sentido)} ${dataHoraCurta(x.t)}${x.placa ? ' · 🚗 ' + esc(x.placa) : ' · a pé'}`;
    const botao = s => `<button class="bt ${corModo(s, S.veiculo)} grande" data-reg="${s}">REGISTRAR ${SENT_TXT(s)}${S.veiculo ? ' 🚗' : ''}</button>`;
    abrirModal(`<div class="mt">${esc(p.nome)}</div>
      <div class="texto">${esc(p.tipo || '')}${p.empresa ? ' · ' + esc(p.empresa) : ''} · CPF ${R.formatarCpf(p.cpf)}${p.cartao ? ' · cartão ' + esc(p.cartao) : ''}</div>
      <div class="cartao-info ${ultCont ? (ultCont.sentido === 'Entrada' ? '' : 'verde') : 'amarelo'}" style="margin:16px 0">
        <div class="a">${ultCont ? 'Último acesso nesta contingência: ' + descr(ultCont) : 'Nenhum acesso nesta contingência'}</div>
        <div class="b">${ultCont ? (ultCont.sentido === 'Entrada' ? 'Consta DENTRO.' : 'Consta FORA.') : (ultAnt ? 'Último acesso em contingência anterior (só informação): ' + descr(ultAnt) : 'Pode ter entrado pelo sistema principal. Escolha o sentido.')}</div></div>
      <div class="rod">${prox ? botao(prox) : botao('Entrada') + botao('Saida')}<button class="bt" data-n>Voltar</button></div>`, (r, c) => {
      r.querySelector('[data-n]').onclick = () => buscar();
      r.querySelectorAll('[data-reg]').forEach(b => { b.onclick = () => { c.fechar(); registrarAcesso(p, { viaCartao: false }, b.dataset.reg); }; });
    });
  }

  /* ---------------- acesso por CPF ---------------- */
  function acessoPorCpf() {
    let cpf = '';
    const cor = corModo(S.sentido, S.veiculo);
    abrirModal('', function desenhar(r, c) {
      const completo = cpf.length === 11;
      const valido = completo && R.cpfValido(cpf);
      const p = valido ? S.pessoas.get(cpf) : null;
      let info = '';
      if (completo && !valido) info = `<div class="cartao-info vermelho"><div class="a">✖ CPF inválido</div><div class="b">Confira os números com o documento.</div></div>`;
      else if (p) info = `<div class="cartao-info ${R.TIPOS_SEM_CARTAO.includes(p.tipo) ? 'amarelo' : 'verde'}"><div class="a">${esc(p.nome)}</div>
          <div class="b">${esc(p.tipo || '')}${p.empresa ? ' · ' + esc(p.empresa) : ''}${p.cartao ? ' · tem cartão ' + esc(p.cartao) + ' (vai marcar “acesso sem cartão”)' : ''}</div></div>
          <div class="rod"><button class="bt ${cor} grande" data-conf>CONFIRMAR ${SENT_TXT(S.sentido)}${S.veiculo ? ' 🚗' : ''}</button></div>`;
      else if (valido) info = `<div class="cartao-info amarelo"><div class="a">✔ CPF válido — não está na base</div><div class="b">Faça o cadastro rápido.</div></div>
          <div class="rod"><button class="bt ${cor} grande" data-cad>CADASTRAR</button></div>`;
      r.innerHTML = `<div class="mt ${cor}">Acesso por CPF — ${SENT_TXT(S.sentido)}${S.veiculo ? ' 🚗 VEÍCULO' : ''}</div>
        <div class="cpf-layout"><div class="esq">
          <div class="visor ${completo ? (valido ? 'bom' : 'ruim') : ''}">${R.formatarCpf(cpf) || '<span style="color:#9ca3af">digite o CPF</span>'}</div><br>${info}
        </div>${tecladoHtml('OK')}</div>
        <div class="rod"><button class="bt" data-n>Voltar</button></div>`;
      r.querySelector('[data-n]').onclick = () => c.fechar();
      ligarTeclado(r, k => {
        if (k === 'del') cpf = cpf.slice(0, -1);
        else if (k === 'ok') { if (completo && !valido) som('erro'); }
        else if (cpf.length < 11) cpf += k;
        desenhar(r, c);
      });
      const bc = r.querySelector('[data-conf]');
      if (bc) bc.onclick = () => { c.fechar(); registrarAcesso(p, { viaCartao: false }); };
      const bk = r.querySelector('[data-cad]');
      if (bk) bk.onclick = () => cadastroRapido(cpf);
      if (completo && !valido) som('erro');
    });
  }

  function cadastroRapido(cpf, aoSalvar) {
    const tipos = ['VISITANTE', 'PRESTADOR', 'CARRETEIRO', 'TERCEIRO', 'COLABORADOR'];
    abrirModal(`<div class="mt">Novo cadastro</div><div class="texto">CPF <b>${R.formatarCpf(cpf)}</b> · fica salvo no tablet, sem cartão</div><br>
      <div class="campo"><label>TIPO</label><div class="opcoes">${tipos.map((t, i) => `<button data-t="${t}" class="${i === 0 ? 'sel' : ''}">${t}</button>`).join('')}</div></div>
      <div class="campo" id="cn"><label>NOME COMPLETO</label><input id="nome" autocomplete="off" autocapitalize="characters"><div class="msg" id="mn"></div></div>
      <div class="dois"><div class="campo"><label>EMPRESA</label><input id="emp" autocomplete="off" autocapitalize="characters"></div>
      <div class="campo" id="cpl"><label>PLACA (opcional)</label><input id="pl" maxlength="8" autocomplete="off" autocapitalize="characters"><div class="msg" id="mpl"></div></div></div>
      <div class="rod"><button class="bt azul grande" data-s>SALVAR E REGISTRAR ${SENT_TXT(S.sentido)}</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
      let tipo = 'VISITANTE';
      r.querySelectorAll('[data-t]').forEach(b => { b.onclick = () => { tipo = b.dataset.t; r.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('sel', x === b)); }; });
      const nome = r.querySelector('#nome'), emp = r.querySelector('#emp'), pl = r.querySelector('#pl');
      nome.oninput = () => { nome.value = nome.value.toUpperCase(); };
      emp.oninput = () => { emp.value = emp.value.toUpperCase(); };
      pl.oninput = () => {
        pl.value = R.normPlaca(pl.value);
        const v = pl.value, ok = R.placaValida(v);
        r.querySelector('#cpl').className = 'campo ' + (v ? (ok ? 'bom' : 'ruim') : '');
        r.querySelector('#mpl').textContent = v && !ok ? '✖ placa inválida' : '';
      };
      setTimeout(() => nome.focus(), 50);
      r.querySelector('[data-n]').onclick = () => c.fechar();
      r.querySelector('[data-s]').onclick = async () => {
        const n = R.normNome(nome.value);
        const partes = n.split(' ').filter(x => !['DA', 'DE', 'DO', 'DAS', 'DOS', 'E'].includes(x));
        if (partes.length < 2) { r.querySelector('#cn').className = 'campo ruim'; r.querySelector('#mn').textContent = 'Digite nome e sobrenome.'; som('erro'); return; }
        const placa = R.normPlaca(pl.value);
        if (placa && !R.placaValida(placa)) { som('erro'); return; }
        if (S.pessoas.has(cpf)) { c.fechar(); return registrarAcesso(S.pessoas.get(cpf), { viaCartao: false }); }
        const p = { cpf, nome: n, empresa: R.normNome(emp.value), tipo, cartao: '', placa, origem: 'contingencia',
          criadoEm: Date.now(), criadoPor: S.usuario.login, criadoNaContingencia: S.cont ? S.cont.id : null };
        await salvarPessoa(p);
        await DB.log('cadastro_novo', `${cpf} ${n} (${tipo})`, S.usuario.login);
        c.fechar();
        if (aoSalvar) return aoSalvar(p);
        registrarAcesso(p, { viaCartao: false });
      };
    });
  }

  /* ---------------- menu ---------------- */
  async function abrirMenu() {
    const u = await autorizar('supervisor', 'Menu do supervisor/administrador');
    if (!u) return;
    telaMenu(u);
  }

  function telaMenu(u) {
    S.tela = 'menu'; fecharModal();
    const adm = pode(u, 'admin');
    const itens = [
      S.cont ? ['encerrar', '🛑 Encerrar contingência', `Nº ${S.cont.id}, aberta em ${dataHoraCurta(S.cont.inicio)}`, 'perigo'] : ['abrir', '⚠ Abrir contingência', 'Sistema principal fora do ar', 'perigo'],
      ['exportar', '📤 Exportar acessos', 'Modelo ACESSO, por contingência. Bluetooth, cabo ou outro app.'],
      ['registros', '📋 Registros', 'Consultar acessos. Administrador pode cancelar com motivo.'],
      ['dentro', '🏭 Quem está dentro', 'Pela contingência aberta.'],
      adm && ['importar', '📥 Importar base', 'Carga inicial e atualização (CPF, nome, empresa, tipo, cartão, placa).'],
      adm && ['pessoas', '🪪 Pessoas e cartões', 'Buscar, corrigir e vincular cartão passando no leitor.'],
      adm && ['usuarios', '👤 Usuários', 'Administrador, supervisores e operadores.'],
      adm && ['config', '⚙ Configurações', 'Portão e valores fixos do modelo ACESSO.'],
      adm && ['backup', '💾 Backup', 'Cópia completa do tablet e restauração.'],
    ].filter(Boolean);
    $app.innerHTML = `<div class="painel"><div class="cab">Menu <span class="sub">${esc(u.nome)} · ${PAPEIS[u.papel]}</span>
      <span class="dir"><button class="bt peq" id="voltar">◀ Voltar para o acesso</button><button class="bt peq" id="sair">Trocar operador</button></span></div>
      <div class="corpo"><div class="grade">${itens.map(([k, t, d, cls]) => `<button class="bloco ${cls || ''}" data-k="${k}">${t}<small>${esc(d)}</small></button>`).join('')}</div>
      <p class="texto" style="margin-top:24px;font-size:15px">Pessoas na base: ${S.pessoas.size} · com cartão: ${S.cartoes.size} · versão do sistema: ${VERSAO_APP}</p></div></div>`;
    document.getElementById('voltar').onclick = () => irParaOperacao();
    document.getElementById('sair').onclick = telaLogin;
    $app.querySelectorAll('[data-k]').forEach(b => {
      b.onclick = () => ({
        encerrar: () => encerrarContingencia(u), abrir: () => abrirContingencia(), exportar: () => telaExportar(u),
        registros: () => telaRegistros(u), dentro: () => telaDentro(u), importar: () => telaImportar(u), pessoas: () => telaPessoas(u),
        usuarios: () => telaUsuarios(u), config: () => telaConfig(u), backup: () => telaBackup(u),
      }[b.dataset.k])();
    });
  }

  function cabecalho(titulo, u, extra) {
    return `<div class="cab">${esc(titulo)} <span class="dir">${extra || ''}<button class="bt peq" data-menu>◀ Menu</button></span></div>`;
  }
  function ligarVoltarMenu(u) { const b = $app.querySelector('[data-menu]'); if (b) b.onclick = () => telaMenu(u); }

  /* ---------------- encerrar ---------------- */
  async function situacaoCont(id) {
    const regs = (await registrosDaCont(id)).sort((a, b) => a.t - b.t);
    const validos = regs.filter(r => !r.cancelado);
    const ult = new Map();
    validos.forEach(r => ult.set(r.cpf, r));
    const dentro = [...ult.values()].filter(r => r.sentido === 'Entrada');
    return { regs, validos, dentro };
  }

  async function encerrarContingencia(u) {
    const { validos, dentro } = await situacaoCont(S.cont.id);
    const novos = [...S.pessoas.values()].filter(p => p.criadoNaContingencia === S.cont.id).length;
    const lib = validos.filter(r => r.liberacao).length;
    const aju = validos.filter(r => r.ajuste).length;
    const vei = validos.filter(r => r.placa).length;
    $app.innerHTML = `<div class="painel">${cabecalho(`Encerrar contingência nº ${S.cont.id}`, u)}
      <div class="corpo"><div class="centro">
      <div class="cartao-info"><div class="a">${validos.length} acessos registrados</div><div class="b">${validos.length - vei} pedestre · ${vei} veículo · ${novos} cadastros novos · ${lib} bloqueios liberados · ${aju} ajustes do operador</div></div>
      <div class="cartao-info amarelo"><div class="a">${dentro.length} pessoas ainda constam DENTRO</div><div class="b">Vão sair pelo sistema principal. A lista vai na planilha de conferência da exportação.</div></div>
      <div class="texto">Depois de encerrar, o tablet para de registrar acessos.</div>
      <div class="linha-bt"><button class="bt vermelho grande" id="enc">🛑 ENCERRAR CONTINGÊNCIA</button></div>
      </div></div></div>`;
    ligarVoltarMenu(u);
    document.getElementById('enc').onclick = async () => {
      if (!(await confirmar('Encerrar a contingência?', 'O tablet vai parar de registrar acessos.', 'Encerrar', 'vermelho'))) return;
      const c = { ...S.cont, fim: Date.now(), encerradoPor: u.login, encerradoPorNome: u.nome, dentroNoFim: dentro.map(r => r.cpf) };
      await DB.put('contingencias', c);
      await DB.log('contingencia_encerrada', `nº ${c.id}`, u.login);
      const id = c.id;
      S.cont = null; S.ultimoResultado = '';
      toast(`Contingência nº ${id} encerrada`);
      telaExportar(u, id);
    };
  }

  /* ---------------- quem está dentro ---------------- */
  async function telaDentro(u) {
    if (!S.cont) { toast('Não há contingência aberta.'); return; }
    const { dentro } = await situacaoCont(S.cont.id);
    $app.innerHTML = `<div class="painel">${cabecalho(`Quem está dentro — contingência nº ${S.cont.id}`, u)}
      <div class="corpo"><table class="tabela"><tr><th>Nome</th><th>CPF</th><th>Tipo</th><th>Empresa</th><th>Entrada</th><th>Veículo</th></tr>
      ${dentro.sort((a, b) => a.nome.localeCompare(b.nome)).map(r => `<tr><td>${esc(r.nome)}</td><td>${R.formatarCpf(r.cpf)}</td><td>${esc(r.tipo)}</td><td>${esc(r.empresa)}</td>
        <td>${dataHoraCurta(r.t)}</td><td>${esc(r.placa)}</td></tr>`).join('') || '<tr><td colspan="6">Ninguém registrado como dentro nesta contingência.</td></tr>'}
      </table><p class="texto" style="margin-top:12px;font-size:15px">Quem entrou pelo sistema principal e ainda não saiu não aparece aqui.</p></div></div>`;
    ligarVoltarMenu(u);
  }

  /* ---------------- registros ---------------- */
  async function telaRegistros(u, contId) {
    const conts = (await DB.all('contingencias')).sort((a, b) => b.id - a.id);
    if (!conts.length) { toast('Nenhuma contingência ainda.'); return; }
    const id = contId || conts[0].id;
    const regs = (await registrosDaCont(id)).sort((a, b) => b.t - a.t);
    const adm = pode(u, 'admin');
    $app.innerHTML = `<div class="painel">${cabecalho('Registros', u, `<select id="sc" class="bt peq">${conts.map(c => `<option value="${c.id}" ${c.id === id ? 'selected' : ''}>Contingência nº ${c.id} · ${dataHoraCurta(c.inicio)}${c.fim ? '' : ' (aberta)'}</option>`).join('')}</select>`)}
      <div class="corpo"><input class="busca" id="bus" placeholder="Buscar por nome, CPF ou placa">
      <div id="lista"></div></div></div>`;
    ligarVoltarMenu(u);
    document.getElementById('sc').onchange = e => telaRegistros(u, Number(e.target.value));
    const desenhar = () => {
      const q = R.normNome(document.getElementById('bus').value);
      const qd = R.soDigitos(q);
      const f = regs.filter(r => !q || r.nome.includes(q) || (qd && r.cpf.includes(qd)) || (r.placa && r.placa.includes(q))).slice(0, 300);
      document.getElementById('lista').innerHTML = `<table class="tabela"><tr><th>Hora</th><th>Sentido</th><th>Nome</th><th>CPF</th><th>Como</th><th>Obs.</th>${adm ? '<th></th>' : ''}</tr>
        ${f.map(r => `<tr class="${r.cancelado ? 'cancelado' : ''}"><td>${dataHoraCurta(r.t)}</td>
          <td><span class="tag ${r.sentido === 'Entrada' ? 'ent' : 'sai'}">${SENT_TXT(r.sentido)}</span> ${r.placa ? `<span class="tag vei">🚗 ${esc(r.placa)}</span>` : ''}</td>
          <td>${esc(r.nome)}</td><td>${R.formatarCpf(r.cpf)}</td><td>${r.viaCartao ? 'cartão' : 'CPF'}</td>
          <td>${[r.sistemaPrincipal ? '<span class="tag ama">entrou pelo sist. principal</span>' : '', r.liberacao ? `<span class="tag verm">liberado: ${esc(r.liberacao.motivo)}</span>` : '', r.ajuste ? `<span class="tag ama">ajuste do operador: ${esc(r.justificativa)}</span>` : '',
            r.semCartaoComCartao ? '<span class="tag cinza">tem cartão</span>' : '', r.sentidoOriginal ? `<span class="tag ama">corrigido de ${SENT_TXT(r.sentidoOriginal)}</span>` : '', r.exportado ? '<span class="tag cinza">exportado</span>' : '',
            r.cancelado ? `<span class="tag verm">cancelado: ${esc(r.cancelMotivo || '')}</span>` : ''].join(' ')}</td>
          ${adm ? `<td>${r.cancelado ? '' : `<button class="bt peq" data-c="${r.id}">Cancelar</button>`}</td>` : ''}</tr>`).join('') || '<tr><td colspan="7">Nenhum registro.</td></tr>'}
        </table>`;
      document.querySelectorAll('[data-c]').forEach(b => { b.onclick = () => cancelarRegistro(u, regs.find(r => r.id === Number(b.dataset.c)), () => telaRegistros(u, id)); });
    };
    document.getElementById('bus').oninput = desenhar;
    desenhar();
  }

  function cancelarRegistro(u, r, depois) {
    const motivos = ['Sentido errado', 'Pessoa errada', 'Registro duplicado', 'Teste', 'Outro'];
    abrirModal(`<div class="mt vermelho">Cancelar registro</div><div class="texto"><b>${esc(r.nome)}</b> · ${SENT_TXT(r.sentido)} · ${dataHoraCurta(r.t)}${r.exportado ? '<br><b>Atenção: este registro já foi exportado.</b> Cancelar aqui não desfaz o que já foi importado.' : ''}</div><br>
      <div class="opcoes">${motivos.map((m, i) => `<button data-i="${i}">${m}</button>`).join('')}</div>
      <div class="rod"><button class="bt vermelho" data-s disabled>CANCELAR REGISTRO</button><button class="bt" data-n>Voltar</button></div>`, (m, c) => {
      let motivo = '';
      m.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => { motivo = motivos[+b.dataset.i]; m.querySelectorAll('[data-i]').forEach(x => x.classList.toggle('sel', x === b)); m.querySelector('[data-s]').disabled = false; }; });
      m.querySelector('[data-n]').onclick = () => c.fechar();
      m.querySelector('[data-s]').onclick = async () => {
        await DB.put('registros', { ...r, cancelado: true, cancelMotivo: motivo, canceladoPor: u.login, canceladoEm: Date.now() });
        await DB.log('registro_cancelado', `#${r.id} ${r.cpf} · ${motivo}`, u.login);
        await contarDentro(); c.fechar(); toast('Registro cancelado'); depois();
      };
    });
  }

  /* ---------------- planilhas ---------------- */
  function planilha(abas) {
    const wb = XLSX.utils.book_new();
    abas.forEach(([nome, linhas, larguras]) => {
      const ws = XLSX.utils.aoa_to_sheet(linhas);
      // tudo como texto (CPF com zero à esquerda e data no formato do modelo)
      Object.keys(ws).forEach(k => { if (k[0] !== '!' && ws[k].v != null) { ws[k].t = 's'; ws[k].v = String(ws[k].v); } });
      if (larguras) ws['!cols'] = larguras.map(w => ({ wch: w }));
      XLSX.utils.book_append_sheet(wb, ws, nome.slice(0, 31));
    });
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  }
  const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  /* Envia arquivos pelo "Compartilhar" do Android; se não der, baixa. Retorna 'compartilhado' | 'baixado' | 'cancelado'. */
  async function entregarArquivos(arquivos) {
    const files = arquivos.map(([nome, dados, tipo]) => new File([dados], nome, { type: tipo || MIME_XLSX }));
    if (navigator.canShare && navigator.canShare({ files })) {
      try { await navigator.share({ files, title: 'Acesso de Contingência' }); return 'compartilhado'; }
      catch (e) { if (e && e.name === 'AbortError') return 'cancelado'; }
    }
    files.forEach(f => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    });
    return 'baixado';
  }

  /* ---------------- exportar ---------------- */
  async function telaExportar(u, contId) {
    const conts = (await DB.all('contingencias')).sort((a, b) => b.id - a.id);
    if (!conts.length) { toast('Nenhuma contingência ainda.'); return telaMenu(u); }
    const id = contId || conts[0].id;
    const cont = conts.find(c => c.id === id);
    const regs = await registrosDaCont(id);
    const validos = regs.filter(r => !r.cancelado);
    const pend = validos.filter(r => !r.exportado);
    $app.innerHTML = `<div class="painel">${cabecalho('Exportar acessos', u)}
      <div class="corpo"><div class="centro">
      <div class="campo" style="width:min(900px,100%)"><label>CONTINGÊNCIA</label><select id="sc">${conts.map(c => `<option value="${c.id}" ${c.id === id ? 'selected' : ''}>Nº ${c.id} · ${dataHoraCurta(c.inicio)} → ${c.fim ? dataHoraCurta(c.fim) : 'aberta'}</option>`).join('')}</select></div>
      <div class="cartao-info"><div class="a">${pend.length} acessos ainda não exportados</div>
        <div class="b">${validos.length} válidos no total · ${pend.filter(r => !r.placa).length} pedestre · ${pend.filter(r => r.placa).length} veículo pendentes${cont.fim ? '' : ' · <b>contingência ainda aberta</b>'}</div></div>
      <div class="opcoes"><button id="oPend" class="sel">Só os não exportados</button><button id="oTudo">Todos da contingência (reenvio)</button></div>
      <div class="texto" style="font-size:17px">Gera: ACESSO pedestre, ACESSO veicular e uma planilha de conferência (cadastros novos, quem ficou dentro, saídas de quem entrou pelo sistema principal, bloqueios liberados, cancelados).</div>
      <button class="bt azul grande" id="ger">📤 GERAR E COMPARTILHAR</button>
      </div></div></div>`;
    ligarVoltarMenu(u);
    let tudo = false;
    document.getElementById('sc').onchange = e => telaExportar(u, Number(e.target.value));
    document.getElementById('oPend').onclick = () => { tudo = false; document.getElementById('oPend').classList.add('sel'); document.getElementById('oTudo').classList.remove('sel'); };
    document.getElementById('oTudo').onclick = () => { tudo = true; document.getElementById('oTudo').classList.add('sel'); document.getElementById('oPend').classList.remove('sel'); };
    document.getElementById('ger').onclick = async () => {
      const sel = tudo ? validos : pend;
      if (!sel.length) return toast('Nada para exportar.');
      const pessoasObj = Object.fromEntries([...S.pessoas.entries()]);
      const { pedestre, veicular } = R.linhasAcesso(sel, pessoasObj, S.cfg);
      const d0 = new Date(), p2 = n => String(n).padStart(2, '0');
      const carimbo = `${p2(d0.getDate())}${p2(d0.getMonth() + 1)}${String(d0.getFullYear()).slice(2)}_${p2(d0.getHours())}${p2(d0.getMinutes())}`;
      const base = `contingencia_${String(id).padStart(2, '0')}_${carimbo}`;
      const arquivos = [];
      const larg = [16, 40, 18, 10, 18, 16, 14, 13, 28, 60];
      if (pedestre.length) arquivos.push([`ACESSO_pedestre_${base}.xlsx`, planilha([['ACESSO', [R.CABECALHO_PEDESTRE, ...pedestre], larg]])]);
      if (veicular.length) arquivos.push([`ACESSO_veicular_${base}.xlsx`, planilha([['ACESSO', [R.CABECALHO_VEICULAR, ...veicular], larg]])]);
      arquivos.push([`Conferencia_${base}.xlsx`, await planilhaConferencia(id, cont, regs)]);
      const r = await entregarArquivos(arquivos);
      if (r === 'cancelado') return toast('Compartilhamento cancelado. Nada foi marcado como exportado.');
      let marcar = true;
      if (r === 'baixado') marcar = await confirmar('Arquivos baixados', 'Os arquivos foram salvos em Downloads. Marcar esses acessos como exportados?', 'Marcar como exportados');
      if (marcar) {
        const agora = Date.now();
        await DB.putVarios('registros', sel.filter(x => !x.exportado).map(x => ({ ...x, exportado: true, exportadoEm: agora })));
        await DB.log('exportacao', `contingência ${id} · ${sel.length} acessos`, u.login);
        toast(`${sel.length} acessos marcados como exportados`);
      }
      telaExportar(u, id);
    };
  }

  async function planilhaConferencia(id, cont, regs) {
    const validos = regs.filter(r => !r.cancelado).sort((a, b) => a.t - b.t);
    const ult = new Map(); validos.forEach(r => ult.set(r.cpf, r));
    const dentro = [...ult.values()].filter(r => r.sentido === 'Entrada');
    const novos = [...S.pessoas.values()].filter(p => p.criadoNaContingencia === id);
    const dh = R.dataHora;
    return planilha([
      ['Resumo', [['Contingência', String(id)], ['Início', dh(cont.inicio)], ['Fim', cont.fim ? dh(cont.fim) : 'aberta'], ['Aberta por', cont.abertoPorNome || cont.abertoPor],
        ['Motivo', cont.motivo || ''], ['Acessos válidos', String(validos.length)], ['Cancelados', String(regs.length - validos.length)], ['Ficaram dentro', String(dentro.length)],
        ['Cadastros novos', String(novos.length)], ['Gerado em', dh(Date.now())]], [22, 40]],
      ['Cadastros novos', [['CPF', 'NOME', 'EMPRESA', 'TIPO', 'PLACA', 'CRIADO EM', 'CRIADO POR'],
        ...novos.map(p => [p.cpf, p.nome, p.empresa, p.tipo, p.placa, dh(p.criadoEm), p.criadoPor])], [14, 40, 30, 14, 10, 18, 14]],
      ['Ficaram dentro', [['CPF', 'NOME', 'EMPRESA', 'TIPO', 'ENTRADA', 'PLACA'],
        ...dentro.map(r => [r.cpf, r.nome, r.empresa, r.tipo, dh(r.t), r.placa])], [14, 40, 30, 14, 18, 10]],
      ['Saida sem entrada', [['CPF', 'NOME', 'SAÍDA', 'OBS'],
        ...validos.filter(r => r.sistemaPrincipal).map(r => [r.cpf, r.nome, dh(r.t), 'entrou pelo sistema principal'])], [14, 40, 18, 30]],
      ['Bloqueios liberados', [['CPF', 'NOME', 'SENTIDO', 'DATA/HORA', 'MOTIVO', 'LIBERADO POR'],
        ...validos.filter(r => r.liberacao).map(r => [r.cpf, r.nome, r.sentido, dh(r.t), r.liberacao.motivo, r.liberacao.porNome])], [14, 40, 10, 18, 36, 20]],
      ['Bloqueios justificados', [['CPF', 'NOME', 'ACESSO CRIADO', 'DATA/HORA CRIADA', 'JUSTIFICATIVA', 'OPERADOR'],
        ...validos.filter(r => r.ajuste).map(r => [r.cpf, r.nome, r.sentido, dh(r.t), r.justificativa, r.operador])], [14, 40, 14, 18, 40, 14]],
      ['Acesso por CPF c cartao', [['CPF', 'NOME', 'SENTIDO', 'DATA/HORA'],
        ...validos.filter(r => r.semCartaoComCartao).map(r => [r.cpf, r.nome, r.sentido, dh(r.t)])], [14, 40, 10, 18]],
      ['Cancelados', [['CPF', 'NOME', 'SENTIDO', 'DATA/HORA', 'MOTIVO', 'CANCELADO POR', 'JÁ EXPORTADO'],
        ...regs.filter(r => r.cancelado).map(r => [r.cpf, r.nome, r.sentido, dh(r.t), r.cancelMotivo, r.canceladoPor, r.exportado ? 'SIM' : 'NÃO'])], [14, 40, 10, 18, 22, 14, 12]],
    ]);
  }

  /* ---------------- importar base ---------------- */
  const SINONIMOS = {
    CPF: ['CPF', 'NUMERO DOCUMENTO', 'DOCUMENTO', 'NUMERO DO DOCUMENTO'],
    NOME: ['NOME', 'NOME COMPLETO', 'NOME DO AUTORIZADO', 'COLABORADOR'],
    EMPRESA: ['EMPRESA', 'RAZAO SOCIAL'],
    TIPO: ['TIPO', 'CATEGORIA', 'VINCULO'],
    CARTAO: ['CARTAO', 'NUMERO DO CARTAO', 'N CARTAO', 'CRACHA', 'NUMERO CARTAO'],
    PLACA: ['PLACA', 'PLACA VEICULO', 'PLACAVEICULO'],
  };
  const semAcento = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

  function lerPlanilhaBase(buf) {
    const wb = XLSX.read(buf, { type: 'array', raw: false });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const linhas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    if (!linhas.length) throw new Error('Planilha vazia.');
    const cab = linhas[0].map(semAcento);
    const idx = {};
    Object.entries(SINONIMOS).forEach(([k, alts]) => { idx[k] = cab.findIndex(c => alts.includes(c)); });
    if (idx.CPF < 0 || idx.NOME < 0) throw new Error('A primeira linha precisa ter as colunas CPF e NOME (e de preferência EMPRESA, TIPO, CARTAO, PLACA).');
    return linhas.slice(1).map(l => Object.fromEntries(Object.keys(SINONIMOS).map(k => [k, idx[k] >= 0 ? l[idx[k]] : ''])));
  }

  function telaImportar(u) {
    $app.innerHTML = `<div class="painel">${cabecalho('Importar base', u)}
      <div class="corpo"><div class="centro">
      <div class="texto">Planilha Excel (.xlsx) ou CSV com as colunas: <b>CPF, NOME, EMPRESA, TIPO, CARTAO, PLACA</b>.<br>
      TIPO = COLABORADOR, TERCEIRO, PRESTADOR, CARRETEIRO ou VISITANTE. Prestador, carreteiro e visitante são importados <b>sem cartão</b> (cartão rotativo).<br>
      O CPF já existente é atualizado e o cartão novo é vinculado. Conflitos não são gravados.</div>
      <div class="linha-bt"><label class="bt azul grande" style="display:inline-block">📂 ESCOLHER ARQUIVO<input type="file" id="arq" accept=".xlsx,.xls,.csv" hidden></label>
      <button class="bt grande" id="modelo">⬇ Baixar modelo vazio</button></div>
      <div id="previa" style="width:min(1000px,100%)"></div></div></div></div>`;
    ligarVoltarMenu(u);
    document.getElementById('modelo').onclick = () => entregarArquivos([['modelo_base_acesso_contingencia.xlsx',
      planilha([['BASE', [['CPF', 'NOME', 'EMPRESA', 'TIPO', 'CARTAO', 'PLACA'], ['529.982.247-25', 'NOME DE EXEMPLO', 'EMPRESA', 'COLABORADOR', '004512', 'ABC1D23']], [16, 40, 30, 14, 14, 10]]])]]);
    document.getElementById('arq').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      let linhas;
      try { linhas = lerPlanilhaBase(await f.arrayBuffer()); } catch (err) { som('erro'); toast(err.message, 5000); return; }
      const plano = R.planejarImportacao(linhas, [...S.pessoas.values()]);
      const novos = plano.gravar.filter(p => !S.pessoas.has(p.cpf)).length;
      const comCartao = plano.gravar.filter(p => p.cartao).length;
      const tabela = (lista, cor) => lista.length ? `<table class="tabela" style="margin-top:8px"><tr><th>Linha</th><th>CPF</th><th>Nome</th><th>Motivo</th></tr>
        ${lista.slice(0, 200).map(x => `<tr><td>${x.linha}</td><td>${esc(R.formatarCpf(x.cpf))}</td><td>${esc(x.nome)}</td><td><span class="tag ${cor}">${esc(x.motivo)}</span></td></tr>`).join('')}</table>` : '';
      document.getElementById('previa').innerHTML = `
        <div class="cartao-info verde"><div class="a">${plano.gravar.length} pessoas para gravar</div><div class="b">${novos} novas · ${plano.gravar.length - novos} atualizadas · ${comCartao} com cartão · arquivo: ${esc(f.name)}</div></div><br>
        ${plano.conflitos.length ? `<div class="cartao-info vermelho"><div class="a">${plano.conflitos.length} conflitos (não gravados)</div>${tabela(plano.conflitos, 'verm')}</div><br>` : ''}
        ${plano.avisos.length ? `<div class="cartao-info amarelo"><div class="a">${plano.avisos.length} avisos</div>${tabela(plano.avisos, 'ama')}</div><br>` : ''}
        <div class="linha-bt"><button class="bt verde grande" id="conf" ${plano.gravar.length ? '' : 'disabled'}>✔ CONFIRMAR IMPORTAÇÃO</button>
        ${plano.conflitos.length + plano.avisos.length ? '<button class="bt grande" id="rel">⬇ Relatório de conflitos</button>' : ''}</div>`;
      const rel = document.getElementById('rel');
      if (rel) rel.onclick = () => entregarArquivos([[`conflitos_importacao.xlsx`, planilha([['CONFLITOS', [['LINHA', 'CPF', 'NOME', 'TIPO', 'MOTIVO'],
        ...plano.conflitos.map(x => [x.linha, x.cpf, x.nome, 'CONFLITO', x.motivo]), ...plano.avisos.map(x => [x.linha, x.cpf, x.nome, 'AVISO', x.motivo])]]])]]);
      document.getElementById('conf').onclick = async () => {
        const agora = Date.now();
        const lista = plano.gravar.map(p => ({ ...p, atualizadoEm: agora }));
        await DB.putVarios('pessoas', lista);
        await carregarPessoas();
        await DB.log('importacao_base', `${f.name}: ${lista.length} gravadas, ${plano.conflitos.length} conflitos`, u.login);
        toast(`${lista.length} pessoas gravadas`);
        telaMenu(u);
      };
    };
  }

  /* ---------------- pessoas e cartões ---------------- */
  function telaPessoas(u) {
    $app.innerHTML = `<div class="painel">${cabecalho('Pessoas e cartões', u)}
      <div class="corpo"><input class="busca" id="bus" placeholder="Buscar por nome, CPF, cartão ou placa (mínimo 3 letras)"><div id="lista"></div></div></div>`;
    ligarVoltarMenu(u);
    const desenhar = () => {
      const q = R.normNome(document.getElementById('bus').value), qd = R.soDigitos(q);
      if (q.length < 3) { document.getElementById('lista').innerHTML = `<p class="texto">${S.pessoas.size} pessoas na base. Digite para buscar.</p>`; return; }
      const f = [...S.pessoas.values()].filter(p => p.nome.includes(q) || (qd.length >= 3 && (p.cpf.includes(qd) || (p.cartao || '').includes(R.normCartao(qd)))) || (p.placa || '').includes(q)).slice(0, 100);
      document.getElementById('lista').innerHTML = `<table class="tabela"><tr><th>Nome</th><th>CPF</th><th>Tipo</th><th>Empresa</th><th>Cartão</th><th>Placa</th><th>Origem</th><th></th></tr>
        ${f.map(p => `<tr><td>${esc(p.nome)}</td><td>${R.formatarCpf(p.cpf)}</td><td>${esc(p.tipo)}</td><td>${esc(p.empresa)}</td><td>${esc(p.cartao || '—')}</td><td>${esc(p.placa || '')}</td>
          <td>${p.origem === 'contingencia' ? '<span class="tag ama">contingência</span>' : '<span class="tag cinza">base</span>'}</td><td><button class="bt peq" data-e="${p.cpf}">Editar</button></td></tr>`).join('') || '<tr><td colspan="8">Nada encontrado.</td></tr>'}</table>`;
      document.querySelectorAll('[data-e]').forEach(b => { b.onclick = () => editarPessoa(u, S.pessoas.get(b.dataset.e), desenhar); });
    };
    document.getElementById('bus').oninput = desenhar;
    desenhar();
  }

  function editarPessoa(u, p, depois) {
    const tipos = R.TIPOS;
    abrirModal(`<div class="mt">Editar — ${R.formatarCpf(p.cpf)}</div>
      <div class="campo"><label>TIPO</label><div class="opcoes">${tipos.map(t => `<button data-t="${t}" class="${p.tipo === t ? 'sel' : ''}">${t}</button>`).join('')}</div></div>
      <div class="campo"><label>NOME COMPLETO</label><input id="nome" value="${esc(p.nome)}"></div>
      <div class="dois"><div class="campo"><label>EMPRESA</label><input id="emp" value="${esc(p.empresa || '')}"></div>
      <div class="campo"><label>PLACA</label><input id="pl" value="${esc(p.placa || '')}" maxlength="8"></div></div>
      <div class="campo"><label>CARTÃO (fixo)</label><div class="linha-bt"><input id="car" value="${esc(p.cartao || '')}" style="flex:1;font-size:26px;padding:14px;border:3px solid var(--borda);border-radius:14px">
        <button class="bt laranja" id="ler">Passar no leitor</button><button class="bt" id="tirar">Tirar cartão</button></div><div class="msg" id="mc"></div></div>
      <div class="rod"><button class="bt verde grande" data-s>SALVAR</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
      let tipo = p.tipo || 'TERCEIRO';
      r.querySelectorAll('[data-t]').forEach(b => { b.onclick = () => { tipo = b.dataset.t; r.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('sel', x === b)); }; });
      const car = r.querySelector('#car');
      r.querySelector('#ler').onclick = () => {
        car.blur(); r.querySelector('#mc').textContent = 'Aguardando o cartão no leitor…';
        S.leitorDestino = cod => { car.value = R.normCartao(cod); r.querySelector('#mc').textContent = 'Cartão lido.'; };
      };
      r.querySelector('#tirar').onclick = () => { car.value = ''; };
      r.querySelector('[data-n]').onclick = () => { S.leitorDestino = null; c.fechar(); };
      r.querySelector('[data-s]').onclick = async () => {
        S.leitorDestino = null;
        const cartao = R.TIPOS_SEM_CARTAO.includes(tipo) ? '' : R.normCartao(car.value);
        const dono = cartao && S.cartoes.get(cartao);
        if (dono && dono !== p.cpf) { som('erro'); r.querySelector('#mc').textContent = `Cartão já pertence a ${S.pessoas.get(dono).nome}. Tire o cartão de lá primeiro.`; return; }
        const placa = R.normPlaca(r.querySelector('#pl').value);
        if (placa && !R.placaValida(placa)) { som('erro'); toast('Placa inválida'); return; }
        const novo = { ...p, tipo, nome: R.normNome(r.querySelector('#nome').value) || p.nome, empresa: R.normNome(r.querySelector('#emp').value), placa, cartao, atualizadoEm: Date.now() };
        await salvarPessoa(novo);
        await DB.log('pessoa_editada', `${p.cpf} cartão ${p.cartao || '-'}→${cartao || '-'}`, u.login);
        c.fechar(); toast('Salvo'); depois();
      };
    });
  }

  /* ---------------- usuários ---------------- */
  async function telaUsuarios(u) {
    const lista = (await DB.all('usuarios')).sort((a, b) => nivel(b.papel) - nivel(a.papel) || a.nome.localeCompare(b.nome));
    $app.innerHTML = `<div class="painel">${cabecalho('Usuários', u, '<button class="bt peq verde" id="novo">+ Novo usuário</button>')}
      <div class="corpo"><table class="tabela"><tr><th>Nome</th><th>Login</th><th>Papel</th><th>Situação</th><th></th></tr>
      ${lista.map(x => `<tr><td>${esc(x.nome)}</td><td>${esc(x.login)}</td><td>${PAPEIS[x.papel]}</td><td>${x.ativo === false ? '<span class="tag verm">bloqueado</span>' : '<span class="tag sai">ativo</span>'}</td>
        <td class="linha-bt"><button class="bt peq" data-pin="${esc(x.login)}">Trocar PIN</button>${x.login !== u.login ? `<button class="bt peq" data-at="${esc(x.login)}">${x.ativo === false ? 'Desbloquear' : 'Bloquear'}</button>` : ''}</td></tr>`).join('')}
      </table><p class="texto" style="margin-top:14px;font-size:16px">Operador: só registra acessos. Supervisor: abre/encerra contingência, libera bloqueio, exporta. Administrador: tudo.</p></div></div>`;
    ligarVoltarMenu(u);
    document.getElementById('novo').onclick = () => formUsuario(u, null);
    $app.querySelectorAll('[data-pin]').forEach(b => { b.onclick = () => formUsuario(u, lista.find(x => x.login === b.dataset.pin)); });
    $app.querySelectorAll('[data-at]').forEach(b => {
      b.onclick = async () => {
        const x = lista.find(y => y.login === b.dataset.at);
        if (x.papel === 'admin' && x.ativo !== false && lista.filter(y => y.papel === 'admin' && y.ativo !== false).length < 2) return toast('Precisa existir pelo menos um administrador ativo.');
        await DB.put('usuarios', { ...x, ativo: x.ativo === false });
        await DB.log('usuario_situacao', `${x.login} → ${x.ativo === false ? 'ativo' : 'bloqueado'}`, u.login);
        telaUsuarios(u);
      };
    });
  }

  function formUsuario(u, x) {
    const papeis = ['operador', 'supervisor', 'admin'];
    abrirModal(`<div class="mt">${x ? 'Trocar PIN — ' + esc(x.nome) : 'Novo usuário'}</div>
      ${x ? '' : `<div class="campo"><label>PAPEL</label><div class="opcoes">${papeis.map((p, i) => `<button data-p="${p}" class="${i === 0 ? 'sel' : ''}">${PAPEIS[p]}</button>`).join('')}</div></div>
      <div class="dois"><div class="campo"><label>NOME</label><input id="n" autocomplete="off"></div><div class="campo"><label>LOGIN</label><input id="l" autocomplete="off" autocapitalize="none"></div></div>`}
      <div class="dois"><div class="campo"><label>PIN (4 a 6 números)</label><input id="p1" type="password" inputmode="numeric" maxlength="6"></div>
      <div class="campo"><label>REPITA O PIN</label><input id="p2" type="password" inputmode="numeric" maxlength="6"></div></div>
      <div class="rod"><button class="bt verde grande" data-s>SALVAR</button><button class="bt" data-n>Cancelar</button></div>`, (r, c) => {
      let papel = 'operador';
      r.querySelectorAll('[data-p]').forEach(b => { b.onclick = () => { papel = b.dataset.p; r.querySelectorAll('[data-p]').forEach(y => y.classList.toggle('sel', y === b)); }; });
      r.querySelector('[data-n]').onclick = () => c.fechar();
      r.querySelector('[data-s]').onclick = async () => {
        const p1 = r.querySelector('#p1').value, p2 = r.querySelector('#p2').value;
        if (!/^\d{4,6}$/.test(p1)) return toast('O PIN precisa ter de 4 a 6 números.');
        if (p1 !== p2) return toast('Os dois PINs não são iguais.');
        if (x) {
          await DB.put('usuarios', { ...x, pinHash: await hashPin(x.login, p1) });
          await DB.log('pin_trocado', x.login, u.login);
        } else {
          const nome = R.normNome(r.querySelector('#n').value), login = r.querySelector('#l').value.trim().toLowerCase();
          if (!nome || !/^[a-z0-9._-]{2,}$/.test(login)) return toast('Preencha nome e login (letras/números, sem espaço).');
          if (await DB.get('usuarios', login)) return toast('Esse login já existe.');
          await DB.put('usuarios', { login, nome, papel, ativo: true, pinHash: await hashPin(login, p1), criado: Date.now() });
          await DB.log('usuario_criado', `${login} (${papel})`, u.login);
        }
        c.fechar(); toast('Salvo'); telaUsuarios(u);
      };
    });
  }

  /* ---------------- configurações ---------------- */
  function telaConfig(u) {
    const campos = [
      ['nomePortao', 'Nome do portão', S.cfg.nomePortao || 'Portão principal'],
      ['area', 'AREA (modelo ACESSO)', S.cfg.area], ['cpfResponsavel', 'CPF RESPONSAVEL', S.cfg.cpfResponsavel],
      ['identPedestre', 'IDENTIFICADOR — pedestre', S.cfg.identPedestre], ['identVeiculoEntrada', 'IDENTIFICADOR — veículo entrada', S.cfg.identVeiculoEntrada],
      ['identVeiculoSaida', 'IDENTIFICADOR — veículo saída', S.cfg.identVeiculoSaida], ['tipoVeiculo', 'TIPO VEÍCULO', S.cfg.tipoVeiculo],
      ['janelaRepeticaoSeg', 'Ignorar o mesmo cartão repetido por (segundos)', S.cfg.janelaRepeticaoSeg],
    ];
    $app.innerHTML = `<div class="painel">${cabecalho('Configurações', u)}
      <div class="corpo"><div style="max-width:900px;margin:0 auto">${campos.map(([k, l, v]) => `<div class="campo"><label>${esc(l)}</label><input data-k="${k}" value="${esc(v)}"></div>`).join('')}
      <button class="bt verde grande" id="sal">SALVAR</button></div></div></div>`;
    ligarVoltarMenu(u);
    document.getElementById('sal').onclick = async () => {
      const obj = {};
      $app.querySelectorAll('[data-k]').forEach(i => { obj[i.dataset.k] = i.value.trim(); });
      obj.janelaRepeticaoSeg = Math.max(5, Number(obj.janelaRepeticaoSeg) || 60);
      await DB.salvarConfig(obj); S.cfg = await DB.config();
      await DB.log('config', JSON.stringify(obj), u.login);
      toast('Configurações salvas');
    };
  }

  /* ---------------- backup ---------------- */
  function telaBackup(u) {
    $app.innerHTML = `<div class="painel">${cabecalho('Backup', u)}
      <div class="corpo"><div class="centro">
      <div class="texto">O backup guarda <b>tudo</b>: pessoas, registros, contingências, usuários e configurações.<br>Faça depois de cada contingência e guarde fora do tablet.</div>
      <button class="bt azul grande" id="bk">💾 GERAR BACKUP</button>
      <div class="cartao-info vermelho"><div class="a">Restaurar backup</div><div class="b">Apaga tudo o que está no tablet e coloca o conteúdo do arquivo no lugar.</div><br>
      <label class="bt vermelho" style="display:inline-block">Escolher arquivo de backup<input type="file" id="rs" accept=".json,application/json" hidden></label></div>
      </div></div></div>`;
    ligarVoltarMenu(u);
    document.getElementById('bk').onclick = async () => {
      const dados = JSON.stringify(await DB.exportarTudo());
      const d0 = new Date(), p2 = n => String(n).padStart(2, '0');
      const nome = `backup_acesso_${d0.getFullYear()}${p2(d0.getMonth() + 1)}${p2(d0.getDate())}_${p2(d0.getHours())}${p2(d0.getMinutes())}.json`;
      const r = await entregarArquivos([[nome, dados, 'application/json']]);
      if (r !== 'cancelado') await DB.log('backup', nome, u.login);
    };
    document.getElementById('rs').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      let obj; try { obj = JSON.parse(await f.text()); } catch (err) { return toast('Arquivo inválido.'); }
      if (!(await confirmar('Restaurar backup?', `Tudo o que está no tablet será substituído por <b>${esc(f.name)}</b>.`, 'Restaurar', 'vermelho'))) return;
      try { await DB.restaurarTudo(obj); } catch (err) { return toast(err.message, 5000); }
      await DB.log('restauracao', f.name, u.login);
      S.cfg = await DB.config(); await carregarPessoas(); await carregarContingencia();
      toast('Backup restaurado'); telaLogin();
    };
  }

  /* ---------------- PWA ---------------- */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    let recarregou = false;
    const tinhaControle = !!navigator.serviceWorker.controller; // primeira instalação não precisa recarregar
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // versão nova instalada: recarrega só se ninguém estiver no meio de um registro
      if (recarregou || !tinhaControle) return;
      recarregou = true;
      if (!modalAtual && S.tela !== 'principal') location.reload();
      else toast('Versão nova do sistema baixada. Ela vale na próxima vez que o app for aberto.', 5000);
    });
    navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  }

  window.__app = { S, processarCartao }; // usado só nos testes automáticos
  iniciar();
})();
