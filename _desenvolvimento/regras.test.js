const test = require('node:test');
const assert = require('node:assert');
const R = require('../js/regras.js');

test('cpf', () => {
  assert.strictEqual(R.normCpf('529.982.247-25'), '52998224725');
  assert.strictEqual(R.cpfValido('529.982.247-25'), true);
  assert.strictEqual(R.cpfValido('123.456.789-00'), false);
  assert.strictEqual(R.cpfValido('111.111.111-11'), false);
  assert.strictEqual(R.cpfValido('123'), false);
  assert.strictEqual(R.normCpf(8174652506), '08174652506'); // número do Excel perde zero à esquerda
});

test('placa', () => {
  assert.strictEqual(R.normPlaca(' rpj-3g49 '), 'RPJ3G49');
  assert.strictEqual(R.placaValida('RPJ3G49'), true);
  assert.strictEqual(R.placaValida('ABC1234'), true);
  assert.strictEqual(R.placaValida('AB1234'), false);
});

test('cartão normalizado (zeros e espaços)', () => {
  assert.strictEqual(R.normCartao(' 000123 \n'), '123');
  assert.strictEqual(R.normCartao('0'), '0');
  assert.strictEqual(R.normCartao(''), '');
});

const t0 = new Date('2026-12-04T07:00:00').getTime();
const reg = (sentido, min) => ({ sentido, t: t0 + min * 60000 });

test('avaliarAcesso: primeira entrada ok', () => {
  assert.deepStrictEqual(R.avaliarAcesso([], 'Entrada', t0).tipo, 'ok');
});
test('avaliarAcesso: primeira saída aceita e marcada sistema principal', () => {
  const r = R.avaliarAcesso([], 'Saida', t0);
  assert.strictEqual(r.tipo, 'ok');
  assert.strictEqual(r.sistemaPrincipal, true);
});
test('avaliarAcesso: entrada repetida bloqueia', () => {
  const r = R.avaliarAcesso([reg('Entrada', 0)], 'Entrada', t0 + 5 * 60000);
  assert.strictEqual(r.tipo, 'bloqueio');
  assert.strictEqual(r.dentro, true);
});
test('avaliarAcesso: saída repetida bloqueia', () => {
  const r = R.avaliarAcesso([reg('Entrada', 0), reg('Saida', 10)], 'Saida', t0 + 30 * 60000);
  assert.strictEqual(r.tipo, 'bloqueio');
  assert.strictEqual(r.dentro, false);
});
test('avaliarAcesso: mesmo sentido em menos de 60 s é aviso', () => {
  const r = R.avaliarAcesso([reg('Entrada', 0)], 'Entrada', t0 + 20000);
  assert.strictEqual(r.tipo, 'aviso');
});
test('avaliarAcesso: alternado ok', () => {
  assert.strictEqual(R.avaliarAcesso([reg('Entrada', 0)], 'Saida', t0 + 60000).tipo, 'ok');
  assert.strictEqual(R.avaliarAcesso([reg('Entrada', 0)], 'Saida', t0 + 60000).sistemaPrincipal, false);
});
test('avaliarAcesso: registros cancelados são ignorados', () => {
  const r = R.avaliarAcesso([{ ...reg('Entrada', 0), cancelado: true }], 'Entrada', t0 + 5 * 60000);
  assert.strictEqual(r.tipo, 'ok');
});

test('planejarImportacao: novo, atualização, visitante sem cartão, conflitos', () => {
  const existentes = [
    { cpf: '52998224725', nome: 'PAULO', empresa: 'A', tipo: 'COLABORADOR', cartao: '', placa: '' },
    { cpf: '11144477735', nome: 'ANA', empresa: 'B', tipo: 'TERCEIRO', cartao: '777', placa: '' },
  ];
  const linhas = [
    { CPF: '529.982.247-25', NOME: 'Paulo Roberto', EMPRESA: 'Alfa', TIPO: 'colaborador', CARTAO: '0055', PLACA: 'abc-1d23' },
    { CPF: '390.533.447-05', NOME: 'Joao Visitante', EMPRESA: 'X', TIPO: 'VISITANTE', CARTAO: '999', PLACA: '' },
    { CPF: '123.456.789-00', NOME: 'Invalido', EMPRESA: '', TIPO: 'TERCEIRO', CARTAO: '1', PLACA: '' },
    { CPF: '935.411.347-80', NOME: 'Rafael', EMPRESA: '', TIPO: 'TERCEIRO', CARTAO: '777', PLACA: '' },
    { CPF: '987.654.321-00', NOME: 'Dup1', EMPRESA: '', TIPO: 'TERCEIRO', CARTAO: '888', PLACA: '' },
    { CPF: '453.178.287-91', NOME: 'Dup2', EMPRESA: '', TIPO: 'TERCEIRO', CARTAO: '888', PLACA: '' },
    { CPF: '', NOME: '', EMPRESA: '', TIPO: '', CARTAO: '', PLACA: '' },
  ];
  const p = R.planejarImportacao(linhas, existentes);
  const by = Object.fromEntries(p.gravar.map(x => [x.cpf, x]));
  assert.strictEqual(by['52998224725'].nome, 'PAULO ROBERTO');
  assert.strictEqual(by['52998224725'].cartao, '55');
  assert.strictEqual(by['52998224725'].placa, 'ABC1D23');
  assert.strictEqual(by['39053344705'].cartao, '');
  assert.ok(p.avisos.some(a => /VISITANTE/.test(a.motivo)));
  assert.ok(p.conflitos.some(c => c.cpf === '12345678900' && /CPF inválido/.test(c.motivo)));
  assert.ok(p.conflitos.some(c => c.cpf === '93541134780' && /777/.test(c.motivo)));
  assert.strictEqual(by['93541134780'].cartao, '');           // gravado sem o cartão em conflito
  assert.ok(p.conflitos.some(c => /888/.test(c.motivo)));
  assert.strictEqual(by['45317828791'] && by['45317828791'].cartao, '');
  assert.strictEqual(p.gravar.length, 5);                       // 6 linhas com CPF, 1 inválida
});

test('linhasAcesso: modelo ACESSO pedestre e veicular', () => {
  const cfg = R.CONFIG_PADRAO;
  const pessoas = { '52998224725': { cpf: '52998224725', nome: 'PAULO ROBERTO' } };
  const regs = [
    { cpf: '52998224725', sentido: 'Entrada', t: new Date(2026, 11, 4, 7, 5).getTime(), placa: '' },
    { cpf: '52998224725', sentido: 'Saida', t: new Date(2026, 11, 4, 17, 9).getTime(), placa: 'RPJ3G49' },
    { cpf: '52998224725', sentido: 'Saida', t: new Date(2026, 11, 4, 18, 0).getTime(), placa: '', cancelado: true },
  ];
  const { pedestre, veicular } = R.linhasAcesso(regs, pessoas, cfg);
  assert.deepStrictEqual(R.CABECALHO_PEDESTRE, ['NUMERO DOCUMENTO','NOME DO AUTORIZADO','AREA','SENTIDO','DATA/HORA ACESSO','CPF RESPONSAVEL','PLACA VEÍCULO','TIPO VEÍCULO','IDENTIFICADOR DO EQUIPAMENTO']);
  assert.strictEqual(R.CABECALHO_VEICULAR[6], 'PLACAVEÍCULO');
  assert.deepStrictEqual(pedestre, [['52998224725','PAULO ROBERTO','Terminal_Cotegipe','Entrada','04/12/2026 07:05','81510144587','','','4008342653511978']]);
  assert.deepStrictEqual(veicular, [['52998224725','PAULO ROBERTO','Terminal_Cotegipe','Saida','04/12/2026 17:09','81510144587','RPJ3G49','PASSEIO','3206489439232046']]);
});

test('tipos sem cartão: prestador e carreteiro importam sem cartão', () => {
  const p = R.planejarImportacao([
    { CPF: '529.982.247-25', NOME: 'A B', EMPRESA: '', TIPO: 'Prestador de Serviço', CARTAO: '3965929', PLACA: '' },
    { CPF: '111.444.777-35', NOME: 'C D', EMPRESA: '', TIPO: 'CARRETEIRO', CARTAO: '10132636', PLACA: 'RPQ4H81' },
    { CPF: '390.533.447-05', NOME: 'E F', EMPRESA: '', TIPO: 'Colaborador Interno', CARTAO: '11720163', PLACA: '' },
  ], []);
  const by = Object.fromEntries(p.gravar.map(x => [x.cpf, x]));
  assert.strictEqual(by['52998224725'].tipo, 'PRESTADOR');
  assert.strictEqual(by['52998224725'].cartao, '');
  assert.strictEqual(by['11144477735'].tipo, 'CARRETEIRO');
  assert.strictEqual(by['11144477735'].placa, 'RPQ4H81');
  assert.strictEqual(by['39053344705'].tipo, 'COLABORADOR');
  assert.strictEqual(by['39053344705'].cartao, '11720163');
});
