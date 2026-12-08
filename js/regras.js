/* Regras de negócio puras (sem tela, sem banco). Funciona no navegador (window.Regras) e no Node (testes). */
(function (raiz) {
  'use strict';

  const CONFIG_PADRAO = {
    area: 'Terminal_Cotegipe',
    cpfResponsavel: '81510144587',
    tipoVeiculo: 'PASSEIO',
    identPedestre: '4008342653511978',
    identVeiculoEntrada: '3206489439232063',
    identVeiculoSaida: '3206489439232046',
    janelaRepeticaoSeg: 60,
  };

  const CABECALHO_PEDESTRE = ['NUMERO DOCUMENTO', 'NOME DO AUTORIZADO', 'AREA', 'SENTIDO', 'DATA/HORA ACESSO',
    'CPF RESPONSAVEL', 'PLACA VEÍCULO', 'TIPO VEÍCULO', 'IDENTIFICADOR DO EQUIPAMENTO', 'OBSERVAÇÃO'];
  const CABECALHO_VEICULAR = CABECALHO_PEDESTRE.map((c, i) => (i === 6 ? 'PLACAVEÍCULO' : c));

  const TIPOS = ['COLABORADOR', 'TERCEIRO', 'PRESTADOR', 'CARRETEIRO', 'VISITANTE'];
  /* Tipos que usam cartão rotativo: acessam só por CPF, nunca ficam com cartão vinculado. */
  const TIPOS_SEM_CARTAO = ['PRESTADOR', 'CARRETEIRO', 'VISITANTE'];

  function soDigitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

  function normCpf(v) {
    const d = soDigitos(v);
    if (!d) return '';
    return d.length < 11 ? d.padStart(11, '0') : d;
  }

  function cpfValido(v) {
    const c = normCpf(v);
    if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    for (const n of [9, 10]) {
      let s = 0;
      for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
      if (((s * 10) % 11) % 10 !== Number(c[n])) return false;
    }
    return true;
  }

  function formatarCpf(v) {
    const c = normCpf(v);
    return c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c;
  }

  function normPlaca(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function placaValida(v) { return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(normPlaca(v)); }

  /* Cartão: só dígitos e letras, sem zeros à esquerda (o leitor pode mandar 000123). */
  function normCartao(v) {
    const s = String(v == null ? '' : v).trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (!s) return '';
    const semZeros = s.replace(/^0+/, '');
    return semZeros || '0';
  }

  function normNome(v) { return String(v == null ? '' : v).trim().replace(/\s+/g, ' ').toUpperCase(); }

  function normTipo(v) {
    let t = normNome(v).normalize('NFD').replace(/[̀-ͯ]/g, '');
    const sinonimos = { 'COLABORADOR INTERNO': 'COLABORADOR', 'COLABORADOR TERCEIRO': 'TERCEIRO', 'PRESTADOR DE SERVICO': 'PRESTADOR', 'MOTORISTA': 'CARRETEIRO' };
    t = sinonimos[t] || t;
    return TIPOS.includes(t) ? t : '';
  }

  /*
   * Decide o que fazer com um acesso.
   * registrosPessoa: registros da pessoa NA CONTINGÊNCIA ABERTA (qualquer ordem).
   * Retorna { tipo: 'ok'|'aviso'|'bloqueio', sistemaPrincipal, dentro, ultimo }.
   */
  function avaliarAcesso(registrosPessoa, sentido, agora, janelaSeg) {
    const janela = (janelaSeg == null ? CONFIG_PADRAO.janelaRepeticaoSeg : janelaSeg) * 1000;
    const validos = (registrosPessoa || []).filter(r => !r.cancelado).sort((a, b) => a.t - b.t);
    const ultimo = validos[validos.length - 1] || null;
    if (!ultimo) {
      return { tipo: 'ok', sistemaPrincipal: sentido === 'Saida', dentro: null, ultimo: null };
    }
    const dentro = ultimo.sentido === 'Entrada';
    if (ultimo.sentido === sentido) {
      if (agora - ultimo.t < janela) return { tipo: 'aviso', sistemaPrincipal: false, dentro, ultimo };
      return { tipo: 'bloqueio', sistemaPrincipal: false, dentro, ultimo };
    }
    return { tipo: 'ok', sistemaPrincipal: false, dentro, ultimo };
  }

  /*
   * Planeja a importação da base. linhas: objetos com chaves CPF, NOME, EMPRESA, TIPO, CARTAO, PLACA
   * (maiúsculas, já mapeadas). existentes: pessoas do tablet.
   * Retorna { gravar: [pessoa], conflitos: [{linha, cpf, nome, motivo}], avisos: [...] }.
   */
  function planejarImportacao(linhas, existentes) {
    const porCpf = new Map((existentes || []).map(p => [p.cpf, { ...p }]));
    const conflitos = [], avisos = [], candidatos = [];

    (linhas || []).forEach((l, i) => {
      const linha = i + 2; // linha 1 = cabeçalho
      const vazio = ['CPF', 'NOME', 'CARTAO'].every(k => !String(l[k] == null ? '' : l[k]).trim());
      if (vazio) return;
      const cpf = normCpf(l.CPF);
      const nome = normNome(l.NOME);
      if (!cpfValido(cpf)) { conflitos.push({ linha, cpf, nome, motivo: 'CPF inválido — linha não importada' }); return; }
      let tipo = normTipo(l.TIPO);
      if (!tipo) { tipo = 'TERCEIRO'; avisos.push({ linha, cpf, nome, motivo: `TIPO "${l.TIPO || ''}" não reconhecido — gravado como TERCEIRO` }); }
      let cartao = normCartao(l.CARTAO);
      if (TIPOS_SEM_CARTAO.includes(tipo) && cartao) {
        avisos.push({ linha, cpf, nome, motivo: `${tipo} — cartão ignorado (cartão rotativo; acessa só por CPF)` });
        cartao = '';
      }
      const placaBruta = normPlaca(l.PLACA);
      let placa = '';
      if (placaBruta) {
        if (placaValida(placaBruta)) placa = placaBruta;
        else avisos.push({ linha, cpf, nome, motivo: `Placa "${l.PLACA}" inválida — ignorada` });
      }
      candidatos.push({ linha, cpf, nome, empresa: normNome(l.EMPRESA), tipo, cartao, placa });
    });

    // Último registro do mesmo CPF no arquivo vale.
    const unicos = new Map();
    for (const c of candidatos) {
      if (unicos.has(c.cpf)) avisos.push({ linha: c.linha, cpf: c.cpf, nome: c.nome, motivo: 'CPF repetido no arquivo — vale a última linha' });
      unicos.set(c.cpf, c);
    }

    // Cartão repetido dentro do arquivo: ninguém fica com ele.
    const contagem = new Map();
    for (const c of unicos.values()) if (c.cartao) contagem.set(c.cartao, (contagem.get(c.cartao) || 0) + 1);

    const gravar = [];
    for (const c of unicos.values()) {
      const atual = porCpf.get(c.cpf);
      let cartao = c.cartao;
      if (cartao && contagem.get(cartao) > 1) {
        conflitos.push({ linha: c.linha, cpf: c.cpf, nome: c.nome, motivo: `Cartão ${cartao} aparece em mais de uma pessoa no arquivo — não vinculado` });
        cartao = '';
      } else if (cartao) {
        const dono = [...porCpf.values()].find(p => p.cartao === cartao && p.cpf !== c.cpf && !unicos.has(p.cpf));
        const donoNoArquivoTrocando = [...porCpf.values()].find(p => p.cartao === cartao && p.cpf !== c.cpf && unicos.has(p.cpf) && unicos.get(p.cpf).cartao === cartao);
        if (dono || donoNoArquivoTrocando) {
          const d = dono || donoNoArquivoTrocando;
          conflitos.push({ linha: c.linha, cpf: c.cpf, nome: c.nome, motivo: `Cartão ${cartao} já pertence a ${d.nome} (${formatarCpf(d.cpf)}) — não vinculado` });
          cartao = '';
        }
      }
      const pessoa = {
        ...(atual || {}),
        cpf: c.cpf,
        nome: c.nome || (atual && atual.nome) || '',
        empresa: c.empresa || (atual && atual.empresa) || '',
        tipo: c.tipo,
        // cartão novo válido substitui; sem cartão (ou em conflito) mantém o que já estava no tablet
        cartao: cartao || (atual && atual.cartao) || '',
        placa: c.placa || (atual && atual.placa) || '',
        origem: (atual && atual.origem) || 'base',
      };
      if (TIPOS_SEM_CARTAO.includes(pessoa.tipo)) pessoa.cartao = '';
      gravar.push(pessoa);
    }
    return { gravar, conflitos, avisos };
  }

  function dataHora(t) {
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /* Horário do acesso criado por justificativa: 5 min antes do atual, mas nunca antes de 1 min depois do anterior. */
  function horarioAjuste(tAtual, tAnterior) {
    const cinco = tAtual - 5 * 60000;
    if (tAnterior == null) return cinco;
    return Math.max(cinco, tAnterior + 60000);
  }

  /* Próximo sentido lógico pela sequência da contingência: oposto ao último; sem registro = null (pode ser qualquer um). */
  function proximoSentido(registrosPessoa) {
    const v = (registrosPessoa || []).filter(r => !r.cancelado).sort((a, b) => a.t - b.t);
    if (!v.length) return null;
    return v[v.length - 1].sentido === 'Entrada' ? 'Saida' : 'Entrada';
  }

  const semAcentoMaius = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

  /* Busca por CPF (11 dígitos, exato) ou por nome (mínimo 3 letras, palavras em qualquer ordem). Até 10 resultados. */
  function buscarPessoas(pessoas, termo) {
    const t = String(termo == null ? '' : termo).trim();
    const dig = soDigitos(t);
    if (dig.length >= 11 && /^[\d.\-\s]+$/.test(t)) return (pessoas || []).filter(p => p.cpf === normCpf(dig)).slice(0, 10);
    const palavras = semAcentoMaius(t).split(/\s+/).filter(Boolean);
    if (palavras.join('').length < 3) return [];
    return (pessoas || []).filter(p => { const n = semAcentoMaius(p.nome); return palavras.every(w => n.includes(w)); })
      .sort((a, b) => a.nome.localeCompare(b.nome)).slice(0, 10);
  }

  const OBS_AJUSTE = 'Acesso de ajuste criado pelo operador';

  /* Monta as linhas do modelo ACESSO. Registro com placa vai para o arquivo veicular. */
  function linhasAcesso(registros, pessoasPorCpf, cfg) {
    const c = { ...CONFIG_PADRAO, ...(cfg || {}) };
    const pedestre = [], veicular = [];
    [...registros].filter(r => !r.cancelado).sort((a, b) => a.t - b.t).forEach(r => {
      const p = pessoasPorCpf[r.cpf] || {};
      const nome = normNome(p.nome || r.nome || '');
      const obs = r.ajuste ? `${OBS_AJUSTE} — ${r.justificativa || ''}`.trim() : '';
      if (r.placa) {
        veicular.push([r.cpf, nome, c.area, r.sentido, dataHora(r.t), c.cpfResponsavel, r.placa, c.tipoVeiculo,
          r.sentido === 'Entrada' ? c.identVeiculoEntrada : c.identVeiculoSaida, obs]);
      } else {
        pedestre.push([r.cpf, nome, c.area, r.sentido, dataHora(r.t), c.cpfResponsavel, '', '', c.identPedestre, obs]);
      }
    });
    return { pedestre, veicular };
  }

  const api = {
    CONFIG_PADRAO, CABECALHO_PEDESTRE, CABECALHO_VEICULAR, TIPOS, TIPOS_SEM_CARTAO,
    soDigitos, normCpf, cpfValido, formatarCpf, normPlaca, placaValida, normCartao, normNome, normTipo,
    avaliarAcesso, planejarImportacao, dataHora, linhasAcesso, horarioAjuste, proximoSentido, buscarPessoas, OBS_AJUSTE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.Regras = api;
})(typeof window !== 'undefined' ? window : globalThis);
