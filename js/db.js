/* Banco local do tablet (IndexedDB). Tudo fica no aparelho. */
(function () {
  'use strict';
  const NOME = 'acesso_contingencia';
  const VERSAO = 2;
  let conexao = null;

  function abrir() {
    if (conexao) return Promise.resolve(conexao);
    return new Promise((ok, erro) => {
      const req = indexedDB.open(NOME, VERSAO);
      req.onupgradeneeded = ev => {
        const db = req.result;
        if (ev.oldVersion >= 1) {
          // v1 → v2: índice por CPF nos registros (busca do último acesso). Os dados existentes ficam.
          const r = req.transaction.objectStore('registros');
          if (!r.indexNames.contains('cpf')) r.createIndex('cpf', 'cpf', { unique: false });
          return;
        }
        const p = db.createObjectStore('pessoas', { keyPath: 'cpf' });
        p.createIndex('cartao', 'cartao', { unique: false });
        const r = db.createObjectStore('registros', { keyPath: 'id', autoIncrement: true });
        r.createIndex('contingencia', 'contingencia', { unique: false });
        r.createIndex('cont_cpf', ['contingencia', 'cpf'], { unique: false });
        r.createIndex('cpf', 'cpf', { unique: false });
        db.createObjectStore('contingencias', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('usuarios', { keyPath: 'login' });
        db.createObjectStore('config', { keyPath: 'chave' });
        db.createObjectStore('log', { keyPath: 'id', autoIncrement: true });
      };
      req.onsuccess = () => { conexao = req.result; ok(conexao); };
      req.onerror = () => erro(req.error);
    });
  }

  function pedir(req) {
    return new Promise((ok, erro) => { req.onsuccess = () => ok(req.result); req.onerror = () => erro(req.error); });
  }

  async function loja(nome, modo) {
    const db = await abrir();
    return db.transaction(nome, modo || 'readonly').objectStore(nome);
  }

  const DB = {
    abrir,
    async get(nome, chave) { return pedir((await loja(nome)).get(chave)); },
    async put(nome, valor) { return pedir((await loja(nome, 'readwrite')).put(valor)); },
    async del(nome, chave) { return pedir((await loja(nome, 'readwrite')).delete(chave)); },
    async all(nome) { return pedir((await loja(nome)).getAll()); },
    async porIndice(nome, indice, valor) { return pedir((await loja(nome)).index(indice).getAll(valor)); },
    async umPorIndice(nome, indice, valor) { return pedir((await loja(nome)).index(indice).get(valor)); },
    async limpar(nome) { return pedir((await loja(nome, 'readwrite')).clear()); },
    /* Grava vários de uma vez numa transação só. */
    async putVarios(nome, valores) {
      const db = await abrir();
      return new Promise((ok, erro) => {
        const tx = db.transaction(nome, 'readwrite');
        const s = tx.objectStore(nome);
        valores.forEach(v => s.put(v));
        tx.oncomplete = () => ok(valores.length);
        tx.onerror = () => erro(tx.error);
      });
    },
    async log(acao, detalhe, usuario) {
      return DB.put('log', { t: Date.now(), acao, detalhe: detalhe || '', usuario: usuario || '' });
    },
    async config() {
      const linhas = await DB.all('config');
      const c = { ...window.Regras.CONFIG_PADRAO };
      linhas.forEach(l => { c[l.chave] = l.valor; });
      return c;
    },
    async salvarConfig(obj) {
      return DB.putVarios('config', Object.entries(obj).map(([chave, valor]) => ({ chave, valor })));
    },
    /* Backup completo em objeto JSON. */
    async exportarTudo() {
      const lojas = ['pessoas', 'registros', 'contingencias', 'usuarios', 'config', 'log'];
      const out = { app: 'acesso_contingencia', versao: VERSAO, gerado: new Date().toISOString() };
      for (const l of lojas) out[l] = await DB.all(l);
      return out;
    },
    async restaurarTudo(obj) {
      if (!obj || obj.app !== 'acesso_contingencia') throw new Error('Arquivo não é um backup deste sistema.');
      for (const l of ['pessoas', 'registros', 'contingencias', 'usuarios', 'config', 'log']) {
        await DB.limpar(l);
        if (Array.isArray(obj[l]) && obj[l].length) await DB.putVarios(l, obj[l]);
      }
    },
  };
  window.DB = DB;
})();
