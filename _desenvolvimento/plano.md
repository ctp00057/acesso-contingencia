# Acesso de Contingência (tablet) — Plano de implementação

> Execução: nativa (Marcelo pediu "pode criar assim, só me avise quando terminar").

**Goal:** App offline para tablet Android que registra acessos no portão durante a contingência do sistema principal e exporta no modelo ACESSO.

**Architecture:** Página única (HTML/CSS/JS puro, sem build) com IndexedDB. Regras de negócio puras em `js/regras.js` (testadas em Node). Teste via navegador (PWA); depois o mesmo código vira APK.

**Tech Stack:** HTML/CSS/JS, IndexedDB, SheetJS 0.18.5 (vendor), node:test.

**Spec:** conversa de 04/12/2026 (resumo abaixo).

## Global Constraints
- Sem internet; tudo salvo no tablet.
- Cores: ENTRADA azul, SAÍDA verde, erro/bloqueio vermelho, aviso amarelo, modo veículo laranja.
- Sentido: dois botões grandes no topo, fixo até trocar.
- Cartão fixo (colaborador/terceiro) registra sem toque. Visitante só por CPF. Acesso por CPF vale para todos.
- Sem "Desfazer". Bloqueio: entrada repetida/saída repetida dentro da mesma contingência. Primeira saída sem entrada na contingência = aceita, marcada "entrou pelo sistema principal".
- Repetição do mesmo cartão/sentido em < 60 s = aviso amarelo, nada gravado.
- Contingência: abrir/encerrar (supervisor ou admin). Fechada = não registra. Estado dentro/fora só da contingência aberta.
- Papéis: admin (Marcelo), supervisor (abre/encerra/libera bloqueio com motivo), operador (só registra). Login usuário + PIN numérico.
- Importação de base: CPF, NOME, EMPRESA, TIPO, CARTAO, PLACA. Atualiza por CPF, vincula cartão; VISITANTE importa sem cartão; conflitos não gravados e listados.
- Exportação modelo ACESSO: aba "ACESSO", colunas NUMERO DOCUMENTO, NOME DO AUTORIZADO, AREA, SENTIDO, DATA/HORA ACESSO, CPF RESPONSAVEL, PLACA VEÍCULO (pedestre) / PLACAVEÍCULO (veicular), TIPO VEÍCULO, IDENTIFICADOR DO EQUIPAMENTO. Valores: AREA Terminal_Cotegipe; SENTIDO Entrada/Saida; data dd/mm/aaaa hh:mm (texto); CPF responsável 81510144587; veículo TIPO PASSEIO, ident. entrada 3206489439232063 / saída 3206489439232046; pedestre ident. 4008342653511978 (todos editáveis em Configurações). Pedestre e veicular em arquivos separados. Marca exportado.

## Review Focus
1. Leitor envia zeros à esquerda ou espaços → cartão "000123" deve achar "123".
2. Cartão lido com uma janela/caixa aberta → não pode registrar por baixo do modal.
3. Contingência reaberta um mês depois → registros antigos não bloqueiam.
4. Base importada com o mesmo cartão em duas pessoas → conflito, nenhum dos dois vinculado por esse arquivo.
5. CPF com máscara (pontos/traço) na importação e na digitação → normalizado para 11 dígitos.

## Files
- `app/js/regras.js` — puro: cpf, placa, cartão, avaliarAcesso, planejarImportacao, linhasAcesso. Testes: `tests/regras.test.js`.
- `app/js/db.js` — IndexedDB (stores: pessoas, registros, contingencias, usuarios, config, log).
- `app/js/app.js` — telas e fluxo.
- `app/index.html`, `app/css/app.css`, `app/manifest.json`, `app/sw.js`.

## Tasks
### Task 1: regras.js + testes (cpfValido, normCpf, normPlaca, placaValida, normCartao, avaliarAcesso, planejarImportacao, linhasAcesso)
### Task 2: db.js (open, get, put, all, byIndex, tx helpers)
### Task 3: Telas: setup admin, login, sem contingência, principal (sentido/veículo/cartão/CPF), cadastro rápido, bloqueio/liberação
### Task 4: Admin: importar base, exportar, cadastros novos, operadores, registros (cancelar com motivo), configurações, backup/restaurar, encerrar
### Task 5: PWA offline (manifest + sw) e verificação no navegador (Playwright) com leitor simulado por teclado
