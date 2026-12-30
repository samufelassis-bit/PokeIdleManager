// bot.js — executa no contexto da página do Pokeidle (injetado pelo content.js)
(function () {
    'use strict';

    const ID_PAINEL = 'bot-controle-triplo';
    const ID_ESTILO = 'bot-controle-estilo';

    // Se houver uma instância anterior, encerra antes de iniciar outra
    if (typeof window.__pokeidleBotDestruir === 'function') window.__pokeidleBotDestruir();

    // =====================================================================
    // Seletores (centralizados: se o site mudar, ajuste só aqui)
    // =====================================================================
    const SEL = {
        // Painel da extensão "/hunt for PokeIdle"
        botaoHunt: 'button.pih-btn.pih-barra',
        caixaHunt: '.pih-painel',
        painelHunt: '.pih-tab',
        painelRegioes: '.pih-regioes',
        itensRegiao: '.pih-regioes [data-regiao]',
        checkboxLiberadas: '.pih-painel [data-pref="soLiberadas"]',
        fecharHunt: '.pih-painel [data-acao="fechar"]',
        botaoOrdem: '.pih-seg button[data-ordem]',
        melhorPokemon: '.pih-top .pih-hunt b',
        // Região da melhor hunt ("Outland · Nv 150"). A classe .pih-dim sozinha também aparece em outros pontos do painel
        dimensao: '.pih-melhor .pih-dim, .pih-top .pih-hunt small',

        // Jogo
        hudHunt: '#hud-hunt',
        irCentro: '#ir-centro',
        botaoMapa: 'button[data-modal="mapa"]',
        modoListaMapa: '#mapa-modo .mapa-modo-bt[data-modo="lista"]', // chave Mapa/Lista do mapa
        regiaoMapa: '.mapa-reg-bt',
        nomeRegiaoMapa: '.mapa-reg-nome',
        buscaMapa: '#f-mapa',
        linhaPokemon: 'button.ml-linha',
        nomePokemon: '.ml-nome',
        limparFiltrosMapa: '#ml-limpar', // só existe quando a lista do mapa está vazia por causa dos filtros
        cacarMapaCelular: '#hunt-analyser .ha-cacar', // no modo celular, a linha só abre a ficha com este botão
        fecharModal: '#modal-fechar',
        ouro: '#tr-gold',

        // Janela "Automações": os chips e a régua só existem com ela aberta no cartão certo
        abrirAutomacao: '#auto-corpo [data-am-abrir]',
        chipItem: '.am-chip',
        slider: '#am-limiar', // "usar poção abaixo de X%", no cartão da poção
        desafioHumano: '#desafio-humano', // verificação humana do jogo

        // Bosses
        botaoBosses: 'button[data-modal="bosses"]',
        listaBoss: '#boss-lista',
        itemBoss: '#boss-lista button.boss-item',
        fichaBoss: '#boss-ficha',
        entradaBoss: '#boss-ficha .boss-entrada',
        desafiarBoss: '#boss-ficha .boss-desafiar',
        repetirBoss: '#boss-ficha .boss-auto input[type="checkbox"]',
        vidaBoss: '#boss-vida', // barra de vida do boss: perde a classe "hidden" durante a luta
        sairBoss: '#boss-sair', // "Abandonar arena"
        nivelTreinador: '.tr-lv', // "Nv 736"
    };

    // Tipos de item das automações do jogo: o cartão da janela "Automações", o campo com os ids marcados
    // (a ordem da lista é a ordem de uso) e onde fica o estoque no estado do jogo
    const TIPOS_ITEM = {
        ball: { cartao: 'pokebola', lista: 'ballIds', estoque: 'balls', kind: 'ball', idMin: 'input-min-ball', minPadrao: 2000 },
        potion: { cartao: 'pocao', lista: 'potionIds', estoque: 'items', kind: 'item', idMin: 'input-min-potion', minPadrao: 2000 },
        revive: { cartao: 'revive', lista: 'reviveIds', estoque: 'items', kind: 'item', idMin: 'input-min-revive', minPadrao: 100 },
    };
    const NOME_BOLA = { 1: 'Poké Ball', 2: 'Great Ball', 3: 'Super Ball', 4: 'Ultra Ball', 5: 'Beast Ball' };
    const MAX_POR_COMPRA = 9999; // limite do campo de quantidade do market

    // Extensão gratuita da qual o Auto Hunt depende (ranking de hunts)
    const URL_EXTENSAO_HUNT = 'https://chromewebstore.google.com/detail/mhnplloljgchpfpcpbhmcokmnefodjnh';

    // =====================================================================
    // Utilidades
    // =====================================================================
    // ---- Relógio ----
    // Com a aba oculta (outra aba, janela minimizada) o Chrome segura os timers da página:
    // 1 vez por segundo e, depois de 5 min oculta, 1 vez por MINUTO. Timers de um Web Worker
    // não sofrem essa limitação forte, então todas as esperas do bot passam por um worker.
    // Se o worker não puder ser criado (a política do site hoje só aceita workers dele), volta para o
    // setTimeout, e cada mensagem que chega do servidor do jogo também confere as esperas vencidas:
    // sem isso, com a aba oculta, um corpo no chão sumiria antes da próxima bola.
    const relogio = (() => {
        const pendentes = new Map(); // id → { resolver, em }
        let proximoId = 1;
        let worker = null;

        const concluir = (id) => {
            const espera = pendentes.get(id);
            pendentes.delete(id);
            espera?.resolver();
        };
        const liberarPendentes = () => [...pendentes.keys()].forEach(concluir);

        try {
            const codigo = `
                const timers = new Map();
                onmessage = (e) => {
                    const { id, ms } = e.data;
                    timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
                };`;
            const url = URL.createObjectURL(new Blob([codigo], { type: 'text/javascript' }));
            worker = new Worker(url);
            URL.revokeObjectURL(url);
            worker.onmessage = (e) => concluir(e.data);
            worker.onerror = () => {
                console.warn('[Bot Pokeidle] Relógio em worker indisponível; usando o relógio da página.');
                worker = null;
                // As esperas em andamento continuam no relógio da página, pelo tempo que falta
                pendentes.forEach(({ em }, id) => setTimeout(() => concluir(id), Math.max(0, em - Date.now())));
            };
        } catch {
            worker = null;
        }

        return {
            esperar(ms) {
                return new Promise((resolver) => {
                    const id = proximoId++;
                    pendentes.set(id, { resolver, em: Date.now() + ms });
                    if (worker) worker.postMessage({ id, ms });
                    else setTimeout(() => concluir(id), ms);
                });
            },
            /** Conclui as esperas já vencidas (chamado a cada mensagem do servidor do jogo). */
            conferir() {
                if (worker) return;
                const agora = Date.now();
                [...pendentes].forEach(([id, { em }]) => { if (em <= agora) concluir(id); });
            },
            encerrar() {
                worker?.terminate();
                worker = null;
                liberarPendentes();
            },
            get usandoWorker() {
                return Boolean(worker);
            },
        };
    })();

    const sleep = (ms) => relogio.esperar(ms);
    const $ = (seletor, raiz = document) => raiz.querySelector(seletor);
    const $$ = (seletor, raiz = document) => Array.from(raiz.querySelectorAll(seletor));
    // Busca dentro do painel: no modo PiP ele mora em outra janela, fora do document do jogo
    let painel = null;
    const meu = (id) => painel?.querySelector(`#${id}`) || document.getElementById(id);

    /** "29.936" / "1.500/un." → 29936 / 1500 */
    const numero = (texto) => parseInt(String(texto || '').replace(/\D/g, ''), 10) || 0;

    /**
     * Espera `fn` retornar um valor "truthy" (polling). Retorna null em timeout.
     * Sempre confere mais uma vez depois do prazo: se a espera atrasou (aba oculta),
     * não desiste de algo que já aconteceu.
     */
    async function aguardar(fn, timeout = 5000, intervalo = 100) {
        const fim = Date.now() + timeout;
        for (;;) {
            const valor = fn();
            if (valor) return valor;
            if (Date.now() >= fim) return null;
            await sleep(intervalo);
        }
    }

    function definirValor(el, valor, eventos = ['input', 'change']) {
        el.value = valor;
        eventos.forEach((nome) => el.dispatchEvent(new Event(nome, { bubbles: true })));
    }

    /** Lê um inteiro de um input; usa o padrão se vazio/inválido e respeita o mínimo. */
    function lerInt(id, padrao, minimo = 1) {
        const n = parseInt(meu(id).value, 10);
        return Number.isFinite(n) ? Math.max(n, minimo) : padrao;
    }

    /** Normaliza: sem acento, minúsculo, só letras/números separados por espaço. */
    function normalizarNome(texto) {
        return String(texto || '')
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    /** Igual após normalizar, ou um nome contido no outro como palavras inteiras (ex.: "Pikachu Nv 150"). */
    function mesmoPokemon(a, b) {
        const x = normalizarNome(a);
        const y = normalizarNome(b);
        if (!x || !y) return false;
        return x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);
    }

    // =====================================================================
    // Trava: só uma automação mexe na tela por vez (market, mapa, painel /hunt, chips)
    // =====================================================================
    let filaTrava = Promise.resolve();
    function comTrava(fn) {
        const execucao = filaTrava.then(() => fn());
        filaTrava = execucao.catch(() => {});
        return execucao;
    }

    // =====================================================================
    // Ações no jogo
    // =====================================================================
    const jogo = {
        // Só o botão de verdade: o /hunt também mostra avisos com um botão "/hunt" que não faz nada
        botaoHunt: () => $(SEL.botaoHunt),
        painelAberto: () => Boolean($(SEL.caixaHunt)),
        /** O ranking já foi calculado (antes disso o painel mostra "Lendo o jogo…"). */
        rankingPronto: () => Boolean($(SEL.painelHunt) && $(SEL.painelRegioes)),

        /**
         * Abre o painel de hunt se estiver fechado e espera o ranking.
         * Retorna true se FOI ESTE CÓDIGO quem abriu. (O botão alterna: clicar com ele aberto fecharia.)
         */
        async abrirPainelHunt(espera = 600) {
            let abriu = false;
            if (!jogo.painelAberto()) {
                const botao = jogo.botaoHunt();
                if (!botao) return false;
                botao.click();
                abriu = true;
            }
            if (!jogo.rankingPronto()) {
                await aguardar(() => jogo.rankingPronto() || $('.pih-painel .pih-erro'), 10000);
                await sleep(espera);
            }
            return abriu;
        },

        /**
         * O /hunt põe o botão dele acima do #ativo-card, mas só se existir um #p-ativo na página. O jogo
         * juntou o "Em campo" com a Equipe e esse id sumiu: sem ele o botão nunca aparece. Um marcador
         * vazio com o id faz o /hunt achar o lugar (ele procura de novo a cada 1,5 s).
         */
        ajudarBotaoHunt() {
            if (!window.__pokeidleHunt || jogo.botaoHunt() || document.getElementById('p-ativo')) return;
            const equipe = $('#ativo-card')?.parentElement;
            if (!equipe) return;
            const marcador = document.createElement('div');
            marcador.id = 'p-ativo';
            marcador.setAttribute('aria-hidden', 'true');
            marcador.style.cssText = 'height:0;margin:0;padding:0;border:0;overflow:hidden;pointer-events:none';
            equipe.appendChild(marcador);
        },

        fecharPainelHunt() {
            $(SEL.fecharHunt)?.click();
        },

        modalAberto: () => Boolean($(SEL.fecharModal)?.offsetParent),

        /**
         * O jogo só aceita uma sessão por conta: se o jogador abriu outra aba, esta mostra
         * "Conta aberta em outro lugar" com o botão "Jogar aqui" e ignora compras e trocas.
         */
        // Também para enquanto o jogo pede a verificação humana: quem responde é o jogador.
        sessaoPausada: () => Boolean($(SEL.desafioHumano) || $('#sessao-tomada-jogar')?.offsetParent),

        /** No Safari ou na Torre: sair dali perde o ingresso ou a subida, então o bot não troca de lugar. */
        emAtividadeEspecial: () => Boolean($(SEL.hudHunt)?.matches('.hud-safari, .hud-torre')),

        async fecharModal() {
            if (!jogo.modalAberto()) return;
            $(SEL.fecharModal).click();
            await sleep(300);
        },

        centroLivre() {
            const botao = $(SEL.irCentro);
            return !botao || !botao.hasAttribute('disabled');
        },

        /** Aguarda o botão "ir ao centro" ficar disponível (até 60 s). */
        aguardarCentroLivre() {
            return aguardar(() => jogo.centroLivre(), 60000, 1000);
        },

        // "Curar equipe" só aparece na praça do Centro (vale em qualquer idioma); o texto do HUD é a reserva
        estaNoCentro() {
            const curar = $('#centro-curar');
            if (curar && !curar.classList.contains('hidden')) return true;
            return /centro pokemon|pokemon center/i.test($(SEL.hudHunt)?.textContent || '');
        },

        /**
         * Vai ao Centro Pokémon: espera o botão "ir ao centro" liberar (ele fica bloqueado com
         * contagem durante o combate), clica e espera o HUD mostrar o Centro.
         * Retorna true se terminou no Centro (ou já estava lá).
         */
        async irAoCentro() {
            if (jogo.estaNoCentro()) return true;
            if (!(await jogo.aguardarCentroLivre())) return false;
            const botao = $(SEL.irCentro);
            if (!botao) return false;
            botao.click();
            const chegou = await aguardar(() => jogo.estaNoCentro(), 8000, 250);
            await sleep(500);
            return Boolean(chegou);
        },
    };

    // ---- Itens das automações (bola / poção / revive) ----
    // Os chips só existem com a janela "Automações" aberta. O bot lê os itens marcados e o estoque do
    // `estadoDoJogo`, que acompanha as mensagens do servidor (veja aoMensagemDoJogo).
    const catalogoBolas = new Map(); // id → { nome, priceGold, compravel }, da mensagem "welcome"

    /**
     * Itens marcados na automação do jogo, na ordem de uso: [{ id, kind, nome, on, qtd, preco, compravel }].
     * Lista vazia: nada marcado, ou o bot ainda não conhece o estado (veja garantirItens).
     */
    function chipsDoTipo(tipo) {
        const { lista, estoque, kind } = TIPOS_ITEM[tipo];
        return (estadoDoJogo.automation?.[lista] ?? []).map((id) => {
            const dados = kind === 'ball' ? catalogoBolas.get(id) : catalogoItens?.get(id);
            const preco = Number(kind === 'ball' ? dados?.priceGold : dados?.npcPrice) || 0;
            return {
                id,
                kind,
                nome: (kind === 'ball' ? dados?.nome || NOME_BOLA[id] : dados?.name) || `#${id}`,
                on: true,
                qtd: Math.floor(estadoDoJogo[estoque]?.[id] ?? 0),
                preco,
                // Sem os dados do item, deixa o servidor decidir
                compravel: !dados || (kind === 'ball' ? dados.compravel !== false : preco > 0),
            };
        });
    }

    /** Abre a janela "Automações" num cartão, roda `fn` com ela aberta e fecha. null se não deu para abrir. */
    async function comCartaoAberto(cartao, seletor, fn) {
        if (jogo.modalAberto()) return null; // o jogador está usando uma janela: fica para a próxima
        const botao = $$(SEL.abrirAutomacao).find((b) => b.dataset.amAbrir === cartao && !b.closest(`#${ID_PAINEL}`));
        if (!botao) return null;
        botao.click();
        try {
            const el = await aguardar(() => $(seletor), 3000);
            return el ? await fn(el) : null;
        } finally {
            await jogo.fecharModal();
        }
    }

    /**
     * Garante que os itens marcados são conhecidos. O bot só perde o "welcome" quando entra com o jogo já
     * conectado (instalação ou atualização da extensão): aí lê uma vez os chips da janela "Automações".
     */
    async function garantirItens(tipo) {
        const { cartao, lista, estoque } = TIPOS_ITEM[tipo];
        await carregarCatalogoItens();
        if (estadoDoJogo.automation?.[lista] && estadoDoJogo[estoque]) return true;
        const chips = await comCartaoAberto(cartao, `[data-am-chips="${lista}"] ${SEL.chipItem}`, () =>
            $$(`[data-am-chips="${lista}"] ${SEL.chipItem}`).map((el) => ({
                id: Number(el.dataset.amChip),
                on: el.classList.contains('on'),
                ordem: numero($('.am-chip-n', el)?.textContent),
                qtd: numero($('.am-chip-q', el)?.textContent),
            })));
        if (!chips) return false;
        const marcados = chips.filter((c) => c.on).sort((a, b) => a.ordem - b.ordem).map((c) => c.id);
        estadoDoJogo.automation = { ...estadoDoJogo.automation, [lista]: marcados };
        estadoDoJogo[estoque] = { ...Object.fromEntries(chips.map((c) => [c.id, c.qtd])), ...estadoDoJogo[estoque] };
        return true;
    }

    // Itens do jogo por id (nome e preço), de /assets/items.json
    let catalogoItens = null;
    const PRECO_CORRIGIDO = { 206: 5000 }; // Max Revive: o jogo corrige este preço no próprio código
    async function carregarCatalogoItens() {
        if (catalogoItens) return;
        try {
            const { items = [] } = await (await fetch('/assets/items.json', { cache: 'force-cache' })).json();
            catalogoItens = new Map(items.map((i) => [i.id, { ...i, npcPrice: PRECO_CORRIGIDO[i.id] ?? i.npcPrice }]));
        } catch (erro) {
            console.warn('[Bot Pokeidle] Não consegui ler a lista de itens do jogo:', erro);
        }
    }

    // =====================================================================
    // Painel (UI)
    // =====================================================================
    const ESTILO_CSS = `
        #${ID_PAINEL} { position: fixed; top: 10px; right: 10px; z-index: 99999; background: #1a1a1a; color: #fff; padding: 12px; border-radius: 10px; font: 12px sans-serif; box-shadow: 0 4px 12px rgba(0,0,0,.5); display: flex; flex-direction: column; gap: 10px; width: 250px; border: 1px solid #333; max-height: calc(100vh - 20px); box-sizing: border-box; resize: both; overflow: hidden; min-width: 220px; min-height: 60px; }
        #${ID_PAINEL} .bp-topo { font-weight: bold; display: flex; justify-content: space-between; align-items: center; gap: 6px; border-bottom: 1px solid #333; padding-bottom: 6px; color: #4ade80; cursor: move; user-select: none; touch-action: none; flex: none; }
        #${ID_PAINEL} .bp-topo-botoes { display: flex; gap: 4px; }
        #${ID_PAINEL} .bp-min { background: #333; color: #fff; border: 1px solid #555; border-radius: 4px; width: 20px; height: 20px; cursor: pointer; font-size: 10px; padding: 0; display: flex; align-items: center; justify-content: center; }
        #${ID_PAINEL} .bp-conteudo { display: flex; flex-direction: column; gap: 10px; overflow-y: auto; min-height: 0; flex: 1 1 auto; }
        #${ID_PAINEL}.bp-pip { position: static !important; width: 100% !important; height: 100vh !important; max-height: none !important; min-height: 0 !important; border-radius: 0; border: 0; resize: none; }
        #${ID_PAINEL}.bp-pip .bp-topo { cursor: default; }
        #${ID_PAINEL} .bp-espelho .caidos { position: static; width: auto; }
        #${ID_PAINEL} .bp-espelho .caidos-lista:empty::after { content: 'Nenhum pokémon caído por perto'; display: block; padding: 6px 2px; font-size: 10.5px; color: var(--sobre-mad-dim, #aaa); }
        #${ID_PAINEL} .bp-espelho-auto { border-radius: 8px; padding: 2px 10px 8px; }
        #${ID_PAINEL} .bp-espelho-auto .painel-corpo-auto { margin-top: 6px; }
        #${ID_PAINEL} .bp-secao { display: flex; flex-direction: column; gap: 4px; }
        #${ID_PAINEL} .bp-secao + .bp-secao { border-top: 1px solid #333; padding-top: 8px; }
        #${ID_PAINEL} .bp-linha { display: flex; justify-content: space-between; align-items: center; gap: 4px; }
        #${ID_PAINEL} .bp-titulo { font-weight: 500; }
        #${ID_PAINEL} .bp-rotulo { font-size: 10px; color: #888; }
        #${ID_PAINEL} .bp-toggle { background: #ef4444; color: #fff; border: none; padding: 4px 12px; border-radius: 6px; cursor: pointer; font-weight: bold; font-size: 11px; }
        #${ID_PAINEL} .bp-toggle.on { background: #22c55e; }
        #${ID_PAINEL} input[type=number], #${ID_PAINEL} select { background: #111; color: #fff; border: 1px solid #444; border-radius: 4px; padding: 3px; font-size: 11px; }
        #${ID_PAINEL} input[type=number] { width: 70px; text-align: center; }
        #${ID_PAINEL} select { flex: 1; font-size: 10px; min-width: 0; }
        #${ID_PAINEL} #select-tipo-farm { flex: none; width: 78px; font-size: 11px; }
        #${ID_PAINEL} .bp-lupa { background: #3b82f6; color: #fff; border: none; padding: 3px 6px; border-radius: 4px; cursor: pointer; font-size: 10px; }
        #${ID_PAINEL} .bp-check { cursor: pointer; display: flex; align-items: center; gap: 6px; font-size: 11px; }
        #${ID_PAINEL} .bp-aviso { background: #422006; border: 1px solid #a16207; color: #fde68a; border-radius: 6px; padding: 6px 8px; font-size: 11px; line-height: 1.4; }
        #${ID_PAINEL} .bp-aviso a { display: block; margin-top: 4px; color: #fff; background: #2563eb; border-radius: 4px; padding: 4px; text-align: center; text-decoration: none; font-weight: bold; }
        #${ID_PAINEL} [hidden] { display: none !important; }
    `;

    function campoNumero(id, rotulo, valor) {
        return `<div class="bp-linha"><span class="bp-rotulo">${rotulo}</span><input type="number" id="${id}" value="${valor}" min="1"></div>`;
    }

    function secaoAuto({ titulo, idBotao, campos }) {
        return `
            <div class="bp-secao">
                <div class="bp-linha"><span class="bp-titulo">${titulo}</span><button class="bp-toggle" id="${idBotao}">OFF</button></div>
                ${campos}
            </div>`;
    }

    const estilo = document.createElement('style');
    estilo.id = ID_ESTILO;
    estilo.textContent = ESTILO_CSS;
    document.head.appendChild(estilo);

    painel = document.createElement('div');
    painel.id = ID_PAINEL;
    painel.innerHTML = `
        <div class="bp-topo" id="painel-topo" title="Arraste para mover · canto inferior direito redimensiona">
            <span>Auto Bot Manager</span>
            <span class="bp-topo-botoes">
                <button class="bp-min" id="btn-suporte" title="Falar com o suporte (abre o chat numa aba nova)">💬</button>
                <button class="bp-min" id="btn-pip" title="Abrir em janela flutuante (PiP)">⧉</button>
                <button class="bp-min" id="btn-minimizar" title="Minimizar">−</button>
            </span>
        </div>
        <div class="bp-conteudo" id="painel-conteudo">
            ${secaoAuto({
                titulo: 'Auto Hunt',
                idBotao: 'btn-auto-hunt',
                campos: `
                    <div class="bp-aviso" id="aviso-hunt" hidden>
                        O Auto Hunt precisa da extensão gratuita <b>/hunt for PokeIdle</b>.
                        <a href="${URL_EXTENSAO_HUNT}" target="_blank" rel="noopener noreferrer">Adicionar ao navegador</a>
                    </div>
                    ${campoNumero('input-tempo-hunt', 'Tempo (s):', 600)}
                    <div class="bp-linha">
                        <span class="bp-rotulo">Tipo de farm:</span>
                        <select id="select-tipo-farm">
                            <option value="xp">XP/h</option>
                            <option value="ouro">Ouro/h</option>
                            <option value="shiny">Shiny/h</option>
                        </select>
                    </div>
                    <span class="bp-rotulo">Região Alvo:</span>
                    <div class="bp-linha">
                        <select id="select-mapa-hunt"><option value="">(Automático / Melhor)</option></select>
                        <button class="bp-lupa" id="btn-carregar-mapas" title="Carregar regiões abertas no jogo">🔍</button>
                    </div>
                    <label class="bp-check"><input type="checkbox" id="chk-so-liberadas" checked> só hunts liberadas</label>
                    <label class="bp-check"><input type="checkbox" id="chk-sync-risco" checked> Sincronizar Poção (100% - Risco)</label>`,
            })}
            ${secaoAuto({
                titulo: 'Auto Potion',
                idBotao: 'btn-auto-potion',
                campos: campoNumero('input-min-potion', 'Mín Potion:', 2000) + campoNumero('input-tempo-potion', 'Tempo (s):', 300),
            })}
            ${secaoAuto({
                titulo: 'Auto Ball',
                idBotao: 'btn-auto-ball',
                campos: campoNumero('input-min-ball', 'Mín Ball:', 2000) + campoNumero('input-tempo-ball', 'Tempo (s):', 300),
            })}
            ${secaoAuto({
                titulo: 'Auto Revive',
                idBotao: 'btn-auto-revive',
                campos: campoNumero('input-min-revive', 'Mín Revive:', 100) + campoNumero('input-tempo-revive', 'Tempo (s):', 300),
            })}
            ${secaoAuto({
                titulo: 'Auto Boss',
                idBotao: 'btn-auto-boss',
                campos: `
                    <span class="bp-rotulo">Boss:</span>
                    <div class="bp-linha">
                        <select id="select-boss"><option value="">(abra a lista)</option></select>
                        <button class="bp-lupa" id="btn-carregar-bosses" title="Carregar os bosses do jogo">🔍</button>
                    </div>
                    ${campoNumero('input-min-boss', 'Mín tokens:', 1)}
                    ${campoNumero('input-tempo-boss', 'Tempo (s):', 300)}
                    <label class="bp-check"><input type="checkbox" id="chk-boss-repetir" checked> Repetir até acabar os tokens</label>`,
            })}
            <div class="bp-secao">
                <div class="bp-linha"><span class="bp-titulo">Auto Captura</span><button class="bp-toggle" id="btn-auto-captura">OFF</button></div>
                <span class="bp-rotulo">Joga 1 bola em cada pokémon caído: a 1ª marcada na automação Pokébola do jogo que tiver estoque; sem nenhuma marcada, a escolhida abaixo.</span>
                <div class="bp-espelho" id="espelho-caidos"></div>
            </div>
            <div class="bp-secao">
                <span class="bp-titulo">Automações do jogo</span>
                <span class="bp-rotulo">Clique para abrir no jogo. O bot repõe o 1º item marcado em Pokébola, Poção e Revive.</span>
                <div class="bp-espelho" id="espelho-estoque"></div>
                <div class="bp-espelho bp-espelho-auto" id="espelho-auto"></div>
            </div>
        </div>`;
    document.body.appendChild(painel);

    let minimizado = false;
    let alturaAntesDeMinimizar = '';
    meu('btn-minimizar').addEventListener('click', () => {
        minimizado = !minimizado;
        meu('painel-conteudo').style.display = minimizado ? 'none' : 'flex';
        meu('btn-minimizar').textContent = minimizado ? '+' : '−';
        // Altura definida pelo redimensionamento: some ao minimizar e volta ao expandir
        if (minimizado) {
            alturaAntesDeMinimizar = painel.style.height;
            painel.style.height = '';
        } else if (alturaAntesDeMinimizar) {
            painel.style.height = alturaAntesDeMinimizar;
        }
    });

    // =====================================================================
    // Painel: arrastar, redimensionar e janela flutuante (Picture-in-Picture)
    // =====================================================================
    const CHAVE_LAYOUT = 'pokeidleBotLayout';
    let janelaPip = null;

    function lerLayout() {
        try {
            return JSON.parse(localStorage.getItem(CHAVE_LAYOUT)) || {};
        } catch {
            return {};
        }
    }

    function salvarLayout() {
        if (janelaPip || minimizado) return;
        try {
            const r = painel.getBoundingClientRect();
            const layout = { width: Math.round(r.width) };
            if (painel.style.left) Object.assign(layout, { left: Math.round(r.left), top: Math.round(r.top) });
            if (painel.style.height) layout.height = Math.round(r.height);
            localStorage.setItem(CHAVE_LAYOUT, JSON.stringify(layout));
        } catch {
            /* sem localStorage: o painel só não lembra a posição */
        }
    }

    /** Mantém pelo menos o topo do painel dentro da janela do jogo, e a base acima da borda de baixo. */
    function posicionar(left, top) {
        const largura = painel.offsetWidth;
        const y = Math.min(Math.max(top, 0), window.innerHeight - 30);
        painel.style.left = `${Math.min(Math.max(left, 60 - largura), window.innerWidth - 60)}px`;
        painel.style.top = `${y}px`;
        painel.style.right = 'auto';
        painel.style.maxHeight = `${window.innerHeight - y - 10}px`;
    }

    function aplicarLayout(layout) {
        if (layout.width >= 220) painel.style.width = `${layout.width}px`;
        if (layout.height >= 60) painel.style.height = `${layout.height}px`;
        if (Number.isFinite(layout.left) && Number.isFinite(layout.top)) posicionar(layout.left, layout.top);
    }
    aplicarLayout(lerLayout());

    const topo = meu('painel-topo');
    topo.addEventListener('pointerdown', (e) => {
        if (janelaPip || e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        const r = painel.getBoundingClientRect();
        const dx = e.clientX - r.left;
        const dy = e.clientY - r.top;
        topo.setPointerCapture(e.pointerId);
        const mover = (ev) => posicionar(ev.clientX - dx, ev.clientY - dy);
        const soltar = () => {
            topo.removeEventListener('pointermove', mover);
            topo.removeEventListener('pointerup', soltar);
            topo.removeEventListener('pointercancel', soltar);
            salvarLayout();
        };
        topo.addEventListener('pointermove', mover);
        topo.addEventListener('pointerup', soltar);
        topo.addEventListener('pointercancel', soltar);
    });

    // Duplo clique no topo: volta para o canto superior direito, no tamanho padrão
    topo.addEventListener('dblclick', (e) => {
        if (janelaPip || e.target.closest('button')) return;
        painel.style.cssText = '';
        try { localStorage.removeItem(CHAVE_LAYOUT); } catch { /* ignora */ }
    });

    // Fim do redimensionamento (alça nativa do canto): salva o tamanho
    let timerLayout = null;
    const observadorTamanho = new ResizeObserver(() => {
        clearTimeout(timerLayout);
        timerLayout = setTimeout(salvarLayout, 400);
    });
    observadorTamanho.observe(painel);

    const aoRedimensionarJanela = () => {
        if (!janelaPip && painel.style.left) posicionar(parseFloat(painel.style.left), parseFloat(painel.style.top));
    };
    window.addEventListener('resize', aoRedimensionarJanela);

    /** Copia o CSS do jogo e do bot para a janela PiP (os elementos espelhados usam as classes do jogo). */
    function copiarEstilos(destino) {
        const base = destino.createElement('base');
        base.href = location.href;
        destino.head.appendChild(base);
        for (const folha of document.styleSheets) {
            if (folha.href) {
                // Arquivo externo: o link resolve os url() relativos ao próprio CSS
                const link = destino.createElement('link');
                link.rel = 'stylesheet';
                link.href = folha.href;
                destino.head.appendChild(link);
                continue;
            }
            try {
                const st = destino.createElement('style');
                st.textContent = Array.from(folha.cssRules, (r) => r.cssText).join('\n');
                destino.head.appendChild(st);
            } catch {
                /* folha inacessível: segue sem ela */
            }
        }
    }

    function voltarDoPip() {
        janelaPip = null;
        painel.classList.remove('bp-pip');
        meu('btn-pip').textContent = '⧉';
        meu('btn-pip').title = 'Abrir em janela flutuante (PiP)';
        if (encerrado) return;
        document.body.appendChild(painel);
        aplicarLayout(lerLayout());
        espelhos.forEach((e) => e.render());
    }

    // Chat de suporte (Brevo Conversations): abre a página do chat numa aba nova,
    // sem carregar nenhum script de fora na extensão nem na página do jogo.
    meu('btn-suporte').addEventListener('click', () => {
        window.open('https://conversations-widget.brevo.com/?hostId=6af49ba7e1e3f887f70cbfeb', '_blank', 'noopener');
    });

    meu('btn-pip').addEventListener('click', async () => {
        if (janelaPip) {
            janelaPip.close(); // dispara o pagehide, que devolve o painel
            return;
        }
        if (!('documentPictureInPicture' in window)) {
            alert('Este navegador não abre janelas flutuantes (PiP). Use o Chrome 116 ou mais novo.');
            return;
        }
        try {
            const r = painel.getBoundingClientRect();
            const pip = await window.documentPictureInPicture.requestWindow({
                width: Math.max(260, Math.round(r.width)),
                height: Math.min(Math.max(320, Math.round(r.height)), 900),
            });
            copiarEstilos(pip.document);
            pip.document.title = 'Pokeidle Bot';
            pip.document.body.style.cssText = 'margin:0;background:#1a1a1a;overflow:hidden;';
            painel.classList.add('bp-pip');
            pip.document.body.appendChild(painel);
            janelaPip = pip;
            meu('btn-pip').textContent = '⇲';
            meu('btn-pip').title = 'Voltar o painel para a tela do jogo';
            espelhos.forEach((e) => e.render()); // redesenha os canvas na nova janela
            pip.addEventListener('pagehide', voltarDoPip, { once: true });
        } catch (erro) {
            console.warn('[Bot Pokeidle] Não foi possível abrir a janela flutuante:', erro);
        }
    });

    /** alert() na janela onde o painel está (no PiP, o alert da página ficaria escondido). */
    const avisar = (texto) => (painel.ownerDocument.defaultView || window).alert(texto);

    // =====================================================================
    // Agendador: liga/desliga uma rotina periódica sem execuções sobrepostas
    // =====================================================================
    class Automacao {
        constructor({ idBotao, idTempo, tempoPadrao, executar }) {
            this.botao = meu(idBotao);
            this.idTempo = idTempo;
            this.tempoPadrao = tempoPadrao;
            this.executar = executar;
            this.ciclo = null; // objeto único de cada "ligar"; null = desligada
            this.emExecucao = false;
            this.botao.addEventListener('click', () => (this.ciclo === null ? this.ligar() : this.desligar()));
        }

        get ligada() {
            return this.ciclo !== null;
        }

        /** Laço com o relógio do worker (o setInterval da página é segurado com a aba oculta). */
        ligar() {
            const segundos = lerInt(this.idTempo, this.tempoPadrao, 5);
            const ciclo = {};
            this.ciclo = ciclo;
            this.atualizarBotao(true);
            (async () => {
                while (this.ciclo === ciclo) {
                    this.rodar();
                    await sleep(segundos * 1000);
                }
            })();
        }

        desligar() {
            this.ciclo = null;
            this.atualizarBotao(false);
        }

        atualizarBotao(ligado) {
            this.botao.classList.toggle('on', ligado);
            this.botao.textContent = ligado ? 'ON' : 'OFF';
        }

        async rodar() {
            if (this.emExecucao) return;
            // Sessão aberta em outra aba: o jogo ignoraria tudo; tenta de novo no próximo ciclo
            if (jogo.sessaoPausada()) return;
            this.emExecucao = true;
            try {
                await comTrava(() => (this.ligada && !jogo.sessaoPausada() ? this.executar() : null));
            } catch (erro) {
                console.error('[Bot Pokeidle]', erro);
            } finally {
                this.emExecucao = false;
            }
        }
    }

    // =====================================================================
    // Regiões (dropdown)
    // =====================================================================
    async function sincronizarCheckboxLiberadas() {
        const chkBot = meu('chk-so-liberadas');
        const chkJogo = $(SEL.checkboxLiberadas);
        if (chkBot && chkJogo && chkJogo.checked !== chkBot.checked) {
            chkJogo.checked = chkBot.checked;
            definirValor(chkJogo, chkJogo.checked, ['change', 'input']);
            await sleep(350);
        }
    }

    /** Preenche o select com as regiões do jogo. Retorna quantas foram adicionadas. */
    async function popularDropdownRegioes() {
        const select = meu('select-mapa-hunt');
        const selecionadoAntes = select.value;
        select.innerHTML = '<option value="">(Automático / Melhor)</option>';

        await sincronizarCheckboxLiberadas();

        if (!$(SEL.painelRegioes)) {
            await jogo.abrirPainelHunt(0);
            if (!$(SEL.painelRegioes)) return 0;
        }

        let adicionados = 0;
        $$(SEL.itensRegiao).forEach((el) => {
            const regiao = el.getAttribute('data-regiao');
            if (regiao === null) return;
            const existe = Array.from(select.options).some((o) => o.value.toLowerCase() === regiao.toLowerCase());
            if (existe) return;

            const opt = document.createElement('option');
            opt.value = regiao;
            opt.textContent = regiao === '' ? '(Automático / Melhor)' : regiao.charAt(0).toUpperCase() + regiao.slice(1);
            select.appendChild(opt);
            adicionados++;
        });

        if (Array.from(select.options).some((o) => o.value === selecionadoAntes)) select.value = selecionadoAntes;
        aplicarRegraShiny();
        return adicionados;
    }

    meu('btn-carregar-mapas').addEventListener('click', async () => {
        const qtd = await comTrava(async () => {
            const abriu = await jogo.abrirPainelHunt(500);
            const adicionadas = await popularDropdownRegioes();
            if (abriu) jogo.fecharPainelHunt();
            return adicionadas;
        });
        avisar(`Varredura concluída! Regiões adicionadas: ${qtd}`);
    });

    let encerrado = false;

    // ---- O /hunt está instalado? ----
    // Ele roda no mundo da página desde o início do carregamento (cria window.__pokeidleHunt)
    // e desenha o botão "/hunt" alguns segundos depois. O resultado vai para o content.js,
    // que guarda para o popup mostrar o botão de instalar.
    (async () => {
        const instalada =
            Boolean(window.__pokeidleHunt) || Boolean(await aguardar(() => encerrado || jogo.botaoHunt(), 30000, 1000));
        if (encerrado) return;
        meu('aviso-hunt').hidden = instalada;
        enviarParaExtensao({ acao: 'botStatusHunt', instalada });
    })();

    // Carga automática das regiões: vigia até o botão /hunt existir e então preenche o dropdown

    (async () => {
        // Se o botão não aparecer em 5 s, ajuda o /hunt a achar o lugar dele
        await aguardar(() => encerrado || jogo.botaoHunt(), 5000, 1000);
        const botao = await aguardar(() => {
            if (encerrado || jogo.botaoHunt()) return true;
            jogo.ajudarBotaoHunt();
            return false;
        }, Infinity, 1000);
        if (encerrado || !botao) return;

        // Algumas tentativas, caso o painel de regiões demore a montar
        for (let tentativa = 0; tentativa < 5 && !encerrado; tentativa++) {
            await comTrava(async () => {
                const jaAberto = jogo.painelAberto();
                await popularDropdownRegioes();
                if (!jaAberto) jogo.fecharPainelHunt();
            });
            if (meu('select-mapa-hunt')?.options.length > 1) break;
            await sleep(2000);
        }
    })();

    // =====================================================================
    // Espelhos: cópias vivas de partes da tela do jogo dentro do painel do bot
    // =====================================================================
    /**
     * Clona um elemento do jogo para dentro do painel e mantém a cópia em dia.
     * As classes do jogo são globais, então a cópia fica com a mesma aparência.
     * Todo clique na cópia é repassado ao elemento original: quem age é sempre o próprio jogo.
     */
    class Espelho {
        constructor({ origem, destino, ajustar }) {
            this.origem = origem; // função: o elemento do jogo pode ser recriado
            this.destino = destino;
            this.ajustar = ajustar;
            this.alvo = null;
            this.raiz = null;
            this.agendado = false;
            this.pausado = false;
            this.pendente = false;
            this.observador = new MutationObserver(() => this.agendar());

            // Enquanto o botão do mouse está apertado na cópia, ela não é recriada (senão o clique se perde)
            destino.addEventListener('pointerdown', () => {
                this.pausado = true;
                const doc = destino.ownerDocument;
                const soltar = () => {
                    doc.removeEventListener('pointerup', soltar, true);
                    doc.removeEventListener('pointercancel', soltar, true);
                    // Depois do click, que vem logo após o pointerup
                    setTimeout(() => {
                        this.pausado = false;
                        if (this.pendente) this.render();
                    }, 50);
                };
                doc.addEventListener('pointerup', soltar, true);
                doc.addEventListener('pointercancel', soltar, true);
            }, true);

            destino.addEventListener('click', (e) => this.repassarClique(e), true);
            destino.addEventListener('input', (e) => this.repassarValor(e, 'input'), true);
            destino.addEventListener('change', (e) => this.repassarValor(e, 'change'), true);
        }

        agendar() {
            if (this.agendado) return;
            this.agendado = true;
            queueMicrotask(() => {
                this.agendado = false;
                this.render();
            });
        }

        render() {
            if (this.pausado) {
                this.pendente = true;
                return;
            }
            this.pendente = false;
            const origem = this.origem();
            if (origem !== this.alvo) {
                this.observador.disconnect();
                this.alvo = origem;
                if (origem) this.observador.observe(origem, { subtree: true, childList: true, attributes: true, characterData: true });
            }
            if (!origem) {
                this.destino.replaceChildren();
                this.raiz = null;
                return;
            }

            const clone = origem.cloneNode(true);
            const originais = [origem, ...origem.querySelectorAll('*')];
            const copias = [clone, ...clone.querySelectorAll('*')];
            const canvas = [];
            copias.forEach((c, i) => {
                const o = originais[i];
                // Sem ids repetidos: o jogo e o próprio bot procuram elementos por id
                c.removeAttribute('id');
                c.removeAttribute('for');
                if (o.tagName === 'INPUT') {
                    c.checked = o.checked; // o estado vive na propriedade, não no atributo
                    c.value = o.value;
                } else if (o.tagName === 'IMG') {
                    c.src = o.src; // endereço completo: funciona também na janela PiP
                } else if (o.tagName === 'CANVAS') {
                    canvas.push([o, c]);
                }
            });
            this.ajustar?.(clone);
            this.raiz = clone;
            this.destino.replaceChildren(clone);
            for (const [o, c] of canvas) {
                try {
                    c.getContext('2d').drawImage(o, 0, 0);
                } catch {
                    /* canvas sem conteúdo ainda */
                }
            }
        }

        /** Elemento do jogo que corresponde ao elemento clicado na cópia. */
        correspondente(el) {
            if (!this.alvo || !this.raiz) return null;
            // Pokémon caído: identifica pelo slot (a lista muda de ordem o tempo todo)
            const comSlot = el.closest('[data-slot]');
            if (comSlot && this.raiz.contains(comSlot)) {
                const original = this.alvo.querySelector(`[data-slot="${CSS.escape(comSlot.dataset.slot)}"]`);
                if (!original) return null;
                if (comSlot === el) return original;
                return this.porCaminho(el, comSlot, original);
            }
            return this.porCaminho(el, this.raiz, this.alvo);
        }

        /** Refaz no original o caminho (índices dos filhos) do elemento na cópia; confere tag e title. */
        porCaminho(el, raizCopia, raizOriginal) {
            const caminho = [];
            for (let n = el; n && n !== raizCopia; n = n.parentElement) caminho.unshift(Array.prototype.indexOf.call(n.parentElement.children, n));
            let o = raizOriginal;
            for (const i of caminho) o = o?.children[i];
            if (o && o.tagName === el.tagName && (o.getAttribute('title') || '') === (el.getAttribute('title') || '')) return o;
            // A estrutura mudou: procura pelo mesmo title entre os elementos da mesma tag
            const titulo = el.getAttribute('title');
            if (!titulo) return null;
            return Array.from(raizOriginal.querySelectorAll(el.tagName)).find((x) => x.getAttribute('title') === titulo) || null;
        }

        repassarClique(e) {
            const el = e.target.closest('button, label, input, select');
            if (!el || !this.destino.contains(el) || el.matches('input[type="range"], select')) return;
            // A cópia não muda sozinha: o jogo age no original e a cópia acompanha
            e.preventDefault();
            e.stopPropagation();
            if (el.disabled) return;
            const original = this.correspondente(el);
            if (!original) return;
            original.click();
            this.agendar();
        }

        repassarValor(e, tipo) {
            const el = e.target;
            if (!el.matches?.('input[type="range"], select') || !this.destino.contains(el)) return;
            e.stopPropagation();
            const original = this.correspondente(el);
            if (original) {
                original.value = el.value;
                original.dispatchEvent(new Event(tipo, { bubbles: true }));
            }
            // Entre o "input" e o "change" (barra arrastada ou setas do teclado) a cópia não é
            // recriada: o "change" precisa chegar no mesmo elemento para o jogo salvar o valor
            if (tipo === 'input') {
                this.pausado = true;
            } else {
                this.pausado = false;
                this.agendar();
            }
        }

        encerrar() {
            this.observador.disconnect();
            this.destino.replaceChildren();
        }
    }

    const espelhos = [
        // "Proximidade para Capturar": lista de pokémon caídos e a bola escolhida
        new Espelho({
            origem: () => meuDoJogo('#caidos'),
            destino: meu('espelho-caidos'),
            ajustar: (clone) => clone.classList.remove('hidden', 'm-aberto'),
        }),
        // Painel "Automações" do jogo: estoque da mochila e a lista das automações (o clique abre a janela dela)
        new Espelho({ origem: () => meuDoJogo('#auto-itens'), destino: meu('espelho-estoque') }),
        new Espelho({ origem: () => meuDoJogo('#auto-corpo'), destino: meu('espelho-auto') }),
    ];

    /** Elemento do jogo (fora do painel do bot). */
    function meuDoJogo(seletor) {
        return $$(seletor).find((el) => !el.closest(`#${ID_PAINEL}`)) || null;
    }

    /** Fundo de madeira do painel Auto do jogo, copiado para a moldura do espelho. */
    function copiarFundoDoPainelAuto() {
        const painelJogo = meuDoJogo('#p-auto');
        if (!painelJogo) return;
        const cs = getComputedStyle(painelJogo);
        const moldura = meu('espelho-auto');
        for (const prop of ['backgroundColor', 'backgroundImage', 'backgroundSize', 'backgroundRepeat', 'backgroundPosition', 'boxShadow', 'color']) {
            moldura.style[prop] = cs[prop];
        }
    }

    // Mudanças que não aparecem no DOM (checked/value de inputs) e garantia periódica
    const aoMudarNoJogo = (e) => {
        if (e.target.closest?.(`#${ID_PAINEL}`)) return;
        espelhos.forEach((esp) => {
            if (esp.alvo?.contains(e.target)) esp.agendar();
        });
    };
    document.addEventListener('change', aoMudarNoJogo, true);
    document.addEventListener('input', aoMudarNoJogo, true);
    const timerEspelhos = setInterval(() => espelhos.forEach((esp) => esp.agendar()), 1000);

    // Quando o painel Auto do jogo existir: primeira cópia e fundo
    (async () => {
        const pronto = await aguardar(() => encerrado || meuDoJogo('#auto-corpo'), Infinity, 1000);
        if (encerrado || !pronto) return;
        copiarFundoDoPainelAuto();
        espelhos.forEach((esp) => esp.render());
    })();

    // =====================================================================
    // Auto Captura: uma bola em cada pokémon caído
    // =====================================================================
    // O servidor manda o evento "morte" de cada selvagem derrotado, com o slot do corpo, com ou sem
    // o Modo Economia. O bot escuta a conexão do jogo e manda a mesma mensagem que o botão da lista
    // "Proximidade para Capturar" manda ({ t: 'ball.throw', ballId, slot }). Assim:
    //  - funciona no Modo Economia, em que o jogo não monta a lista (a cena fica desligada);
    //  - cada morte vira UM arremesso, e o slot reaproveitado pelo próximo pokémon não atrapalha.
    // Cada arremesso espera a resposta do servidor (evento "bola" no mesmo slot) antes do próximo. Se ela
    // não vem (o servidor ignora a bola quando outra ainda está no ar) ou vem um "erro", o corpo volta
    // para a frente da fila e o bot tenta de novo enquanto ele estiver no chão.
    const ESPERA_ENTRE_BOLAS = 250; // depois da resposta do servidor, antes da próxima bola
    const ESPERA_RESPOSTA = 1500; // sem o evento "bola" nesse tempo, a bola foi ignorada: tenta de novo
    const ESPERA_APOS_ERRO = 600; // o servidor recusou: espera um pouco antes de repetir
    const MAX_TENTATIVAS = 6; // por corpo
    const ESPERA_FILA = 100; // de quanto em quanto tempo olha a fila
    const VIDA_CORPO_MS = 28000; // o corpo fica 30 s no chão (TEMPO_CHAO_MS do jogo); margem de 2 s
    const BOLA_POR_ARQUIVO = { 'ball-poke': 1, 'ball-great': 2, 'ball-super': 3, 'ball-ultra': 4, 'ball-beast': 5 };
    const corposNoChao = []; // { slot, nome, ate, tentativas }, um por evento "morte"
    // O que o bot fez por você (aparece no aviso de fim do teste). O content.js soma no chrome.storage.
    const estatisticas = { capturas: 0, bosses: 0, minutos: 0 };
    let bolaNoAr = null; // { corpo, limite }: arremesso esperando a resposta do servidor
    let proximaBolaEm = 0;
    let cicloCaptura = null;
    let conexaoJogo = null;
    let bolaLembrada = 1;
    // Partes do estado da conta que o bot usa. O servidor manda só o que mudou ("estado"), com cada campo
    // inteiro; o jogo manda as automações completas a cada mudança ("auto.set"). null = ainda não visto.
    const estadoDoJogo = { automation: null, balls: null, items: null, gold: null };
    let ultimoErroDoJogo = null; // { quando, texto }: mensagem "erro" do servidor, para explicar compra recusada

    function atualizarBotaoCaptura() {
        const botao = meu('btn-auto-captura');
        botao.classList.toggle('on', cicloCaptura !== null);
        botao.textContent = cicloCaptura !== null ? 'ON' : 'OFF';
    }

    /** ID da bola pelo ícone (o jogo desenha cada bola com o arquivo ball-poke.png, ball-great.png...). */
    function idDaBola(el) {
        const fonte = el?.querySelector('img')?.getAttribute('src')
            || el?.querySelector('[style*="background"]')?.style.backgroundImage || '';
        return BOLA_POR_ARQUIVO[(fonte.match(/(ball-[a-z]+)\.png/) || [])[1]] || null;
    }

    /**
     * Bola que o bot joga:
     *  1) a das automações do jogo (cartão Pokébola): a 1ª marcada, na ordem em que foram marcadas, que
     *     ainda tem estoque;
     *  2) sem nenhuma, a marcada na lista "Proximidade para Capturar";
     *  3) sem as duas, a última que deu para ler (ou a Poké Ball); se ela acabou, a 1ª com estoque.
     * Devolve null quando o estoque é conhecido e não há bola nenhuma.
     */
    function bolaEscolhida() {
        const { automation, balls } = estadoDoJogo;
        const tem = (id) => !balls || balls[id] > 0; // estoque ainda não visto: tenta
        const marcada = (automation?.ballIds || []).map(Number).find(tem);
        const daLista = idDaBola(meuDoJogo('#caidos-bolas .caidos-bola.on'));
        const id = marcada || [daLista, bolaLembrada, ...Object.keys(balls || {}).map(Number)].find((b) => b && tem(b));
        if (id) bolaLembrada = id;
        return id || null;
    }

    /** Guarda os campos de `estadoDoJogo` presentes em `parcial` (cada um substitui o anterior). */
    function lerEstadoDoJogo(parcial) {
        for (const campo of Object.keys(estadoDoJogo)) {
            if (parcial?.[campo] != null) estadoDoJogo[campo] = parcial[campo];
        }
    }

    function aoMensagemDoJogo(ev) {
        relogio.conferir();
        if (typeof ev.data !== 'string') return;
        const ehErro = ev.data.includes('"t":"erro"');
        const ehEstado = (ev.data.includes('"t":"estado"') || ev.data.includes('"t":"welcome"'))
            && Object.keys(estadoDoJogo).some((campo) => ev.data.includes(`"${campo}":`));
        const interessa = cicloCaptura && (ev.data.includes('"morte"') || ev.data.includes('"bola"'));
        if (!ehErro && !ehEstado && !interessa) return; // o resto não interessa: nem abre o JSON
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'estado' || m.t === 'welcome') {
            for (const b of m.catalogoBolas ?? []) catalogoBolas.set(b.id, b);
            lerEstadoDoJogo(m.estado);
            return;
        }
        if (m.t === 'erro') {
            ultimoErroDoJogo = { quando: Date.now(), texto: String(m.msg || m.chave || '').slice(0, 140) };
            if (bolaNoAr) devolverCorpo(ESPERA_APOS_ERRO); // pode ser a bola recusada: tenta de novo
            return;
        }
        if (m.t !== 'batalha' || !Array.isArray(m.ev)) return;
        for (const e of m.ev) {
            if (e.k === 'bola') {
                // Uma bola caiu nesse slot (do bot, do jogador ou da auto-ball do jogo): capturou ou o
                // pokémon fugiu; nos dois casos o corpo saiu do chão e não precisa de outra bola.
                for (let i = corposNoChao.length - 1; i >= 0; i--) if (corposNoChao[i].slot === e.slot) corposNoChao.splice(i, 1);
                if (bolaNoAr && e.slot === bolaNoAr.corpo.slot) {
                    if (e.sucesso) estatisticas.capturas++;
                    bolaNoAr = null;
                    proximaBolaEm = Date.now() + ESPERA_ENTRE_BOLAS;
                }
                continue;
            }
            if (e.k !== 'morte' || e.quem !== 'selvagem' || e.safari || e.slot == null) continue;
            corposNoChao.push({ slot: e.slot, nome: e.nome, ate: Date.now() + VIDA_CORPO_MS, tentativas: 0 });
        }
    }

    /** A bola no ar não foi aceita: o corpo volta para a frente da fila, se ainda der tempo. */
    function devolverCorpo(espera) {
        const { corpo } = bolaNoAr;
        bolaNoAr = null;
        proximaBolaEm = Date.now() + espera;
        if (corpo.tentativas < MAX_TENTATIVAS && corpo.ate > Date.now()) corposNoChao.unshift(corpo);
    }

    // A conexão do jogo fica numa variável interna dele: o bot pega a instância no próximo envio
    // (o jogo manda "ping" a cada poucos segundos) e troca sozinho quando o jogo reconecta.
    const enviarOriginal = WebSocket.prototype.send;
    const enviarDoBot = function (dados) {
        if (this !== conexaoJogo && typeof this.url === 'string' && this.url.includes(location.host)) {
            conexaoJogo?.removeEventListener('message', aoMensagemDoJogo);
            conexaoJogo = this;
            conexaoJogo.addEventListener('message', aoMensagemDoJogo);
        }
        if (this === conexaoJogo && typeof dados === 'string' && dados.startsWith('{"t":"auto.set"')) {
            // O jogador mexeu nas automações do jogo: o pacote leva todos os campos
            try {
                const { t, ...campos } = JSON.parse(dados);
                estadoDoJogo.automation = { ...estadoDoJogo.automation, ...campos };
            } catch { /* não é JSON: só segue o envio */ }
        }
        return enviarOriginal.call(this, dados);
    };
    WebSocket.prototype.send = enviarDoBot;
    function soltarConexaoJogo() {
        // Só desfaz se ninguém (outra extensão) embrulhou o send depois do bot
        if (WebSocket.prototype.send === enviarDoBot) WebSocket.prototype.send = enviarOriginal;
        conexaoJogo?.removeEventListener('message', aoMensagemDoJogo);
        conexaoJogo = null;
    }

    /** Joga uma bola no próximo corpo da fila. Devolve true se jogou. */
    function arremessar() {
        const agora = Date.now();
        if (bolaNoAr) {
            if (agora < bolaNoAr.limite) return false; // ainda esperando a resposta do servidor
            devolverCorpo(0); // sem resposta: a bola foi ignorada
        }
        if (agora < proximaBolaEm) return false;
        while (corposNoChao.length && corposNoChao[0].ate < agora) corposNoChao.shift(); // corpo já sumiu
        if (!corposNoChao.length || conexaoJogo?.readyState !== WebSocket.OPEN) return false;
        const ballId = bolaEscolhida();
        if (!ballId) return false; // sem bola nenhuma: espera a reposição
        const corpo = corposNoChao.shift();
        corpo.tentativas++;
        bolaNoAr = { corpo, limite: agora + ESPERA_RESPOSTA };
        conexaoJogo.send(JSON.stringify({ t: 'ball.throw', ballId, slot: corpo.slot }));
        return true;
    }

    function ligarCaptura() {
        const ciclo = {};
        cicloCaptura = ciclo;
        atualizarBotaoCaptura();
        (async () => {
            while (cicloCaptura === ciclo && !encerrado) {
                bolaEscolhida(); // mantém a bola lembrada em dia enquanto a lista do jogo aparece
                if (!jogo.sessaoPausada()) arremessar();
                await sleep(ESPERA_FILA);
            }
        })();
    }
    function desligarCaptura() {
        cicloCaptura = null;
        bolaNoAr = null;
        corposNoChao.length = 0;
        atualizarBotaoCaptura();
    }

    meu('btn-auto-captura').addEventListener('click', () => (cicloCaptura === null ? ligarCaptura() : desligarCaptura()));

    // =====================================================================
    // Auto Boss: desafia o boss escolhido quando houver tokens suficientes
    // =====================================================================
    // Fim de cada luta no jogo:
    //  1) ainda com a barra de vida, abre o sorteio do Fragmento de Z-Move (#recompensa, sem
    //     .rc-com-resumo). Enquanto ele estiver aberto, o jogo não segue;
    //  2) fechado o sorteio, vem o "Boss derrotado!" (#boss-loot);
    //  3) com "Repetir automaticamente", quando a repetição acaba, vem o "Resumo dos bosses"
    //     (#recompensa.rc-com-resumo).
    // A sessão de boss acaba no "Boss derrotado!" (sem repetir) ou no resumo (com repetir).
    // Sem relatório (derrota, abandono...), acaba sozinha 3 min depois da última luta.
    const FOLGA_SEM_RELATORIO_MS = 3 * 60 * 1000;
    const ESPERA_FECHAR_RELATORIO_MS = 2000;
    let ultimaVezEmBoss = 0;
    let aguardandoRelatorio = false;
    let bossSalvo = ''; // escolha salva; pode chegar antes da lista de bosses existir

    jogo.lutandoBoss = () => {
        const vida = $(SEL.vidaBoss);
        const emLuta = Boolean(vida && !vida.classList.contains('hidden')) || Boolean($(SEL.sairBoss)?.offsetParent);
        if (emLuta) {
            ultimaVezEmBoss = Date.now();
            aguardandoRelatorio = true;
        }
        return emLuta;
    };
    jogo.sessaoDeBoss = () => {
        if (jogo.lutandoBoss()) return true;
        if (aguardandoRelatorio && Date.now() - ultimaVezEmBoss >= FOLGA_SEM_RELATORIO_MS) aguardandoRelatorio = false;
        return aguardandoRelatorio;
    };

    const textoDe = (el) => el?.textContent.replace(/\s+/g, ' ').trim() || '';

    // Os popups são fixos (sem offsetParent): o que vale é a classe / aria-hidden
    /** Popup aberto do fim de luta: 'sorteio' (Z-Move), 'resumo' (fim da repetição),
     *  'luta' ("Boss derrotado!") — ou null. O #recompensa também serve a outras recompensas
     *  do jogo: o sorteio só conta enquanto há sessão de boss. */
    function popupDeBoss() {
        const rec = $('#recompensa');
        if (rec && rec.getAttribute('aria-hidden') === 'false') {
            if (rec.classList.contains('rc-com-resumo')) return { tipo: 'resumo', el: rec, ok: () => $('#rc-ok') };
            if (aguardandoRelatorio || jogo.lutandoBoss()) return { tipo: 'sorteio', el: rec, ok: () => $('#rc-ok') };
        }
        const loot = $('#boss-loot');
        // A Torre usa a mesma janela (data-torre): essa é do jogador
        if (loot && !loot.classList.contains('hidden') && !loot.dataset.torre) return { tipo: 'luta', el: loot, ok: () => $('#boss-loot-ok') };
        return null;
    }

    /** O "Repetir automaticamente" do jogo está marcado (a ficha fica no DOM mesmo fechada). */
    const jogoRepetindo = () => Boolean($(SEL.repetirBoss)?.checked);
    const autoBossLigado = () => automacoes.some((a) => a.botao.id === 'btn-auto-boss' && a.ligada);

    // Vigia os popups do fim da luta: registra cada um, encerra a sessão no relatório final e,
    // com o Auto Boss ligado, fecha os popups (o jogo só segue depois que o jogador fecha).
    let tratandoPopup = false;
    let ultimoPopup = null; // o mesmo popup aberto não é registrado duas vezes
    const timerRelatorio = setInterval(async () => {
        if (encerrado || tratandoPopup) return;
        const popup = popupDeBoss();
        const chave = popup && `${popup.tipo}|${textoDe(popup.el).slice(0, 120)}`;
        if (!popup || chave === ultimoPopup) {
            if (!popup) ultimoPopup = null;
            return;
        }
        tratandoPopup = true;
        try {
            ultimoPopup = chave;
            const encerra = popup.tipo === 'resumo' || (popup.tipo === 'luta' && !jogoRepetindo());
            if (encerra) aguardandoRelatorio = false;
            if (!autoBossLigado()) return; // sem o Auto Boss, o jogador fecha quando quiser
            await sleep(ESPERA_FECHAR_RELATORIO_MS);
            if (popupDeBoss()?.el === popup.el) {
                popup.ok()?.click();
                ultimoPopup = null; // o próximo popup igual (outra luta da repetição) também é tratado
            }
        } finally {
            tratandoPopup = false;
        }
    }, 1000);

    // Marca a hora sempre que a barra de vida do boss muda (luta começando ou acabando)
    const observadorBoss = new MutationObserver(() => jogo.lutandoBoss());
    (async () => {
        const vida = await aguardar(() => encerrado || $(SEL.vidaBoss), Infinity, 2000);
        if (!encerrado && vida) observadorBoss.observe(vida, { attributes: true, attributeFilter: ['class'] });
    })();

    const nivelDoTreinador = () => numero($(SEL.nivelTreinador)?.textContent);

    /** Abre a tela de Bosses se estiver fechada. Retorna true se FOI ESTE CÓDIGO quem abriu. */
    async function abrirBosses() {
        if ($(SEL.listaBoss)?.offsetParent) return false;
        const botao = $(SEL.botaoBosses);
        if (!botao) return false;
        botao.click();
        await aguardar(() => $(SEL.listaBoss)?.offsetParent, 4000);
        await sleep(300);
        return true;
    }

    /** Bosses da lista do jogo, com a região e o nível mínimo (a raid semanal fica de fora). */
    function lerBossesDaLista() {
        const bosses = [];
        let regiao = '';
        let nivel = 0;
        for (const el of $(SEL.listaBoss)?.children || []) {
            if (el.matches('.boss-lista-reg')) {
                regiao = el.querySelector('b')?.textContent.trim() || '';
                nivel = numero(el.querySelector('i')?.textContent);
            } else if (el.matches('button.boss-item') && el.dataset.key && !el.dataset.key.startsWith('@')) {
                bosses.push({ chave: el.dataset.key, nome: el.querySelector('.boss-item-nome')?.textContent.trim() || el.dataset.key, regiao, nivel });
            }
        }
        return bosses;
    }

    function preencherSelectBoss(bosses) {
        const select = meu('select-boss');
        const escolhido = select.value || bossSalvo;
        const meuNivel = nivelDoTreinador();
        select.replaceChildren(new Option('(escolha um boss)', ''));
        const grupos = new Map();
        for (const b of bosses) {
            if (!grupos.has(b.regiao)) {
                const grupo = document.createElement('optgroup');
                grupo.label = `${b.regiao} · Nv ${b.nivel.toLocaleString('pt-BR')}`;
                grupos.set(b.regiao, grupo);
                select.appendChild(grupo);
            }
            const bloqueado = meuNivel > 0 && b.nivel > meuNivel;
            const opcao = new Option(bloqueado ? `${b.nome} (precisa nv ${b.nivel.toLocaleString('pt-BR')})` : b.nome, b.chave);
            opcao.disabled = bloqueado;
            grupos.get(b.regiao).appendChild(opcao);
        }
        if (bosses.some((b) => b.chave === escolhido)) select.value = escolhido;
    }

    async function carregarBosses() {
        const abriu = await abrirBosses();
        const bosses = lerBossesDaLista();
        if (bosses.length) preencherSelectBoss(bosses);
        if (abriu) await jogo.fecharModal();
        return bosses.length;
    }

    meu('btn-carregar-bosses').addEventListener('click', async () => {
        const qtd = await comTrava(carregarBosses);
        if (!qtd) avisar('Não encontrei a lista de bosses. Abra o jogo e tente de novo.');
    });

    // Carga automática da lista depois do F5. O botão "Boss" aparece antes de o jogo terminar
    // de carregar a conta (aí a tela abre vazia), e o jogo pode abrir um aviso no login: espera
    // o nível do treinador aparecer e tenta algumas vezes, como na carga das regiões do /hunt.
    (async () => {
        const pronto = await aguardar(
            () => encerrado || ($(SEL.botaoBosses) && nivelDoTreinador() > 0),
            Infinity,
            1000
        );
        if (encerrado || !pronto) return;
        await sleep(2000);

        // Até ~1 min (cobre um aviso do jogo aberto no login)
        for (let tentativa = 0; tentativa < 20 && !encerrado; tentativa++) {
            const qtd = await comTrava(() =>
                jogo.sessaoPausada() || jogo.modalAberto() || jogo.sessaoDeBoss() ? 0 : carregarBosses()
            );
            if (qtd > 0 || meu('select-boss').options.length > 1) break;
            await sleep(3000);
        }
    })();

    /** Seleciona o boss na tela de Bosses e devolve a ficha dele (tokens, botão, repetir). */
    async function abrirFichaDoBoss(chave) {
        const item = $(`${SEL.itemBoss}[data-key="${CSS.escape(chave)}"]`);
        if (!item) return null;
        item.click();
        const ok = await aguardar(() => $(SEL.fichaBoss)?.dataset.boss === chave && $(SEL.desafiarBoss), 3000);
        if (!ok) return null;
        await sleep(300);
        return {
            tokens: numero($(SEL.entradaBoss)?.querySelector('em')?.textContent), // "você tem 3"
            custo: $(SEL.entradaBoss)?.querySelector('b')?.textContent.trim() || '',
            botao: $(SEL.desafiarBoss),
            repetir: $(SEL.repetirBoss),
            // Sem VIP o jogo não repete: marcar a caixa só abre o convite do VIP
            repetirTrancado: Boolean($(SEL.repetirBoss)?.closest('.boss-auto')?.querySelector('.selo-vip')?.textContent.includes('🔒')),
        };
    }

    /** Abre a tela de Bosses, lê a ficha do boss e fecha a tela se foi este código quem abriu. */
    async function consultarBoss(chave) {
        const abriu = await abrirBosses();
        try {
            if (!$(SEL.listaBoss)?.offsetParent) return null;
            const ficha = await abrirFichaDoBoss(chave);
            return ficha && { tokens: ficha.tokens, custo: ficha.custo };
        } finally {
            if (abriu && jogo.modalAberto()) await jogo.fecharModal();
        }
    }

    async function executarAutoBoss() {
        if (jogo.sessaoDeBoss()) return; // já está lutando (ou entre uma luta e outra)
        if (jogo.emAtividadeEspecial()) return;
        const chave = meu('select-boss').value;
        if (!chave) return;
        const minimo = lerInt('input-min-boss', 1, 1);

        // 1) Já juntou os tokens?
        const consulta = await consultarBoss(chave);
        if (!consulta) {
            console.warn('[Bot Pokeidle] Auto Boss: boss não encontrado na lista do jogo:', chave);
            return;
        }
        if (consulta.tokens < minimo) return; // ainda não juntou o mínimo

        // 2) Para entrar no boss é preciso estar no Centro: espera o botão "ir ao centro"
        //    liberar (fica bloqueado durante o combate), vai ao Centro e só então desafia
        if (!(await jogo.irAoCentro())) {
            console.warn('[Bot Pokeidle] Auto Boss: não consegui ir ao Centro; tento no próximo ciclo.');
            return;
        }

        // 3) Desafia
        const abriu = await abrirBosses();
        if (!$(SEL.listaBoss)?.offsetParent) return;
        try {
            const ficha = await abrirFichaDoBoss(chave);
            if (!ficha || ficha.tokens < minimo) return;
            if (ficha.botao.disabled) {
                console.warn(`[Bot Pokeidle] Auto Boss: o jogo não liberou a luta ("${ficha.botao.textContent.trim()}").`);
                return;
            }

            // "Repetir automaticamente" do próprio jogo: luta de novo enquanto houver entrada
            // Marcar o repetir já inicia a luta no jogo: aí não clica em desafiar (seria um 2º clique)
            const repetir = meu('chk-boss-repetir').checked && !ficha.repetirTrancado;
            let jaComecou = false;
            if (ficha.repetir && ficha.repetir.checked !== repetir) {
                ficha.repetir.click();
                jaComecou = repetir && Boolean(await aguardar(() => jogo.lutandoBoss(), 4000, 200));
                if (!jaComecou) await sleep(300);
            }

            if (!jaComecou && !jogo.lutandoBoss()) {
                // O jogo redesenha a ficha quando o repetir muda: usa o botão que está na tela agora
                const botao = $(SEL.fichaBoss)?.dataset.boss === chave ? $(SEL.desafiarBoss) : null;
                if (!botao || botao.disabled) {
                    console.warn('[Bot Pokeidle] Auto Boss: o botão de desafiar sumiu ou travou depois de marcar o repetir.');
                    return;
                }
                botao.click();
            }
            const comecou = await aguardar(() => jogo.lutandoBoss(), 15000, 250);
            if (!comecou) console.warn(`[Bot Pokeidle] Auto Boss: cliquei em desafiar, mas a luta não começou em 15 s (${chave}).`);
            else estatisticas.bosses++;
        } finally {
            if (abriu && jogo.modalAberto()) await jogo.fecharModal();
        }
    }


    // =====================================================================
    // Auto Hunt
    // =====================================================================

    /** Risco da 1ª hunt do /hunt, lido pela coluna "Risco". ☠ (1 hit / mortes por hora) = 100. */
    function lerRiscoDaMelhorHunt() {
        const tabela = $(SEL.painelHunt);
        if (!tabela) return null;
        const colunas = $$('thead th', tabela).map((th) => normalizarNome(th.textContent));
        const indice = colunas.indexOf('risco');
        const celula = indice >= 0 ? $('tbody tr', tabela)?.children[indice] : null;
        if (!celula) return null;

        const texto = celula.textContent;
        if (texto.includes('☠')) return 100;
        const m = texto.match(/(\d+)\s*%/);
        return m ? parseInt(m[1], 10) : null;
    }

    async function sincronizarRiscoComPocao() {
        const abriu = await jogo.abrirPainelHunt();
        if (!jogo.painelAberto()) return;
        const risco = lerRiscoDaMelhorHunt();
        if (abriu) jogo.fecharPainelHunt();
        if (risco === null) return;

        // O pior golpe tira `risco`% da vida. Arredonda o risco para cima (9% → 10%) e usa a
        // poção abaixo de (100 - risco)%: no pior caso ela entra logo depois do 2º golpe, e a vida
        // nunca leva um 3º golpe sem curar. Isso só fecha a conta com risco abaixo de 50%;
        // de 50% para cima (⚠) e com ☠, a única proteção é manter a vida sempre cheia (100%).
        const riscoArredondado = Math.ceil(risco / 10) * 10;
        const valorAlvo = riscoArredondado >= 50 ? 100 : Math.max(10, Math.min(100 - riscoArredondado, 90));
        await definirLimiarDaPocao(valorAlvo);
    }

    /**
     * Muda o "usar poção abaixo de X%" pela régua da janela "Automações". É o próprio jogo que envia a
     * mudança, então a cópia dele das automações continua certa. Se já está no valor, não abre nada.
     */
    async function definirLimiarDaPocao(porcento) {
        const atual = Math.round(Number(estadoDoJogo.automation?.hpLimiar) * 100);
        if (atual === porcento) return;
        await comCartaoAberto(TIPOS_ITEM.potion.cartao, SEL.slider, (regua) => {
            if (regua.value !== String(porcento)) definirValor(regua, porcento);
            // Fica anotado: senão, quem entrou depois do "welcome" veria a janela abrir a cada ciclo
            estadoDoJogo.automation = { ...estadoDoJogo.automation, hpLimiar: porcento / 100 };
        });
    }

    const tipoFarmEhShiny = () => meu('select-tipo-farm').value === 'shiny';

    /** Shiny/h exige região "Automático / Melhor": força o valor e trava o dropdown. */
    function aplicarRegraShiny() {
        const selectRegiao = meu('select-mapa-hunt');
        const shiny = tipoFarmEhShiny();
        if (shiny) selectRegiao.value = '';
        selectRegiao.disabled = shiny;
        selectRegiao.title = shiny ? 'Shiny/h exige a região Automático / Melhor' : '';
    }

    meu('select-tipo-farm').addEventListener('change', aplicarRegraShiny);

    /** Assinatura da tabela do /hunt, para saber quando ela terminou de mudar. */
    const assinaturaHunt = () => `${$(SEL.melhorPokemon)?.textContent}|${$(`${SEL.painelHunt} tbody tr`)?.textContent}`;

    /** Clica e espera a tabela do /hunt mudar (ou até `timeout`). */
    async function clicarEAguardarHunt(botao, timeout = 3000) {
        const antes = assinaturaHunt();
        botao.click();
        // Enquanto recalcula, o painel fica sem a tabela: isso ainda não é o resultado
        await aguardar(() => jogo.rankingPronto() && assinaturaHunt() !== antes, timeout);
        await aguardar(() => jogo.rankingPronto(), 10000);
        await sleep(200);
    }

    /** Seleciona no painel /hunt a ordenação escolhida (XP/h, Ouro/h ou Shiny/h). */
    async function selecionarTipoFarm() {
        const ordem = meu('select-tipo-farm').value;
        const botao = $(`${SEL.botaoOrdem}[data-ordem="${CSS.escape(ordem)}"]`);
        if (!botao || botao.classList.contains('on')) return;
        await clicarEAguardarHunt(botao);
    }

    async function obterMelhorPokemon() {
        await aguardar(() => $(SEL.melhorPokemon), 5000);
        return $(SEL.melhorPokemon)?.textContent.trim() || '';
    }

    const ESPERA_TROCA_HUNT_MS = 60 * 1000;

    /** Vai ao mapa, filtra pela região/pokémon e seleciona o hunt desejado. */
    async function selecionarNoMapa(pokemon, regiao) {
        const botaoMapa = $(SEL.botaoMapa);
        if (!botaoMapa) return;

        botaoMapa.click();
        await aguardar(() => $(SEL.regiaoMapa) || $(SEL.modoListaMapa), 3000);

        // O mapa abre no último modo usado. A busca e as linhas das hunts só existem no modo Lista.
        const lista = $(SEL.modoListaMapa);
        if (lista && !lista.classList.contains('on')) {
            lista.click();
            await aguardar(() => $(SEL.modoListaMapa)?.classList.contains('on'), 2000);
            await sleep(300);
        }
        await aguardar(() => $(SEL.regiaoMapa), 3000);

        const regiaoMin = regiao.toLowerCase();
        const botaoRegiao =
            $(`${SEL.regiaoMapa}[data-regiao="${CSS.escape(regiaoMin)}"]`) ||
            $$(SEL.regiaoMapa).find((b) => $(SEL.nomeRegiaoMapa, b)?.textContent.trim().toLowerCase() === regiaoMin);
        botaoRegiao?.click();
        await sleep(400);

        const busca = $(SEL.buscaMapa);
        if (!busca) return jogo.fecharModal();

        const slug = pokemon.toLowerCase().replace(/\s+/g, '_');
        const acharLinha = () =>
            $$(SEL.linhaPokemon).find((l) => normalizarNome($(SEL.nomePokemon, l)?.textContent) === normalizarNome(pokemon)) ||
            $(`${SEL.linhaPokemon}[data-slug="${CSS.escape(slug)}"]`);

        definirValor(busca, pokemon);
        let alvo = await aguardar(acharLinha, 3000);

        // Os filtros do mapa (tipo, nível, captura) ficam lembrados e podem esconder a hunt: limpa e busca de novo
        if (!alvo && $(SEL.limparFiltrosMapa)) {
            $(SEL.limparFiltrosMapa).click();
            await sleep(300);
            if ($(SEL.buscaMapa)) definirValor($(SEL.buscaMapa), pokemon);
            alvo = await aguardar(acharLinha, 3000);
        }

        if (!alvo) {
            console.warn('[Bot Pokeidle] Hunt não encontrada no mapa:', pokemon, regiao);
        } else if (alvo.getAttribute('aria-disabled') === 'true') {
            console.warn('[Bot Pokeidle] Hunt ainda bloqueada para o seu nível:', pokemon, regiao);
        } else if (!(await entrarNaHuntDoMapa(acharLinha))) {
            console.warn('[Bot Pokeidle] O jogo não aceitou a troca de hunt; tento no próximo ciclo:', pokemon, regiao);
        }
        await jogo.fecharModal();
    }

    /**
     * Clica na hunt até o jogo aceitar (aí ele fecha o mapa sozinho). Logo depois de um combate ou de
     * outra troca de área o jogo recusa por alguns segundos: repete por até 1 min, em vez de deixar
     * o jogador parado no Centro até o próximo ciclo.
     */
    async function entrarNaHuntDoMapa(acharLinha) {
        const fim = Date.now() + ESPERA_TROCA_HUNT_MS;
        while (!encerrado) {
            const linha = acharLinha();
            if (!linha || !jogo.modalAberto() || jogo.sessaoPausada()) return false; // o jogador fechou o mapa ou o jogo parou
            linha.click();
            await sleep(200);
            $(SEL.cacarMapaCelular)?.click();
            if (await aguardar(() => !jogo.modalAberto(), 1500)) return true;
            if (Date.now() >= fim) return false;
            await sleep(3000);
        }
        return false;
    }

    async function executarAutoHunt() {
        // Luta de boss em andamento (ou entre uma luta e outra): não troca de hunt
        if (jogo.sessaoDeBoss()) return;
        if (jogo.emAtividadeEspecial()) return;

        if (!jogo.painelAberto() && !jogo.botaoHunt()) {
            jogo.ajudarBotaoHunt();
            if (!(await aguardar(() => jogo.botaoHunt(), 4000, 250))) {
                console.warn(
                    window.__pokeidleHunt
                        ? '[Bot Pokeidle] Auto Hunt: o botão /hunt não apareceu. Confira se há um pokémon em campo e se a extensão /hunt está atualizada.'
                        : '[Bot Pokeidle] Auto Hunt: a extensão /hunt for PokeIdle não está instalada ou está desligada.'
                );
                return;
            }
        }

        // 1) Antes de tudo: compara o melhor Pokémon do /hunt com a hunt atual
        const abriuPainel = await jogo.abrirPainelHunt();
        const fecharSeAbri = () => { if (abriuPainel) jogo.fecharPainelHunt(); };

        if (!jogo.rankingPronto()) {
            const motivo = $('.pih-erro')?.textContent.trim() || 'o ranking não carregou';
            console.warn('[Bot Pokeidle] Auto Hunt: o /hunt não mostrou o ranking:', motivo);
            return fecharSeAbri();
        }

        const hudAtual = $(SEL.hudHunt);
        if (!hudAtual) return fecharSeAbri();

        const pokemonAtual = hudAtual.textContent.trim().split('·')[0].trim();

        await selecionarTipoFarm();

        // Shiny/h: sempre "Automático / Melhor", independentemente do dropdown
        const regiaoDesejada = tipoFarmEhShiny() ? '' : meu('select-mapa-hunt').value;
        const botaoRegiao = $(`${SEL.painelRegioes} [data-regiao="${CSS.escape(regiaoDesejada)}"]`);
        if (botaoRegiao && !botaoRegiao.classList.contains('on')) await clicarEAguardarHunt(botaoRegiao);

        let melhor = await obterMelhorPokemon();
        if (!melhor) return fecharSeAbri();

        // Melhor hunt da região escolhida mata o pokémon (☠ 1 hit / mortes por hora):
        // ignora a região e pega a melhor de "Todas"
        if (lerRiscoDaMelhorHunt() >= 100 && regiaoDesejada !== '') {
            const botaoTodas = $(`${SEL.painelRegioes} [data-regiao=""]`);
            if (botaoTodas) {
                await clicarEAguardarHunt(botaoTodas);
                melhor = await obterMelhorPokemon();
                if (!melhor) return fecharSeAbri();
            }
        }
        // Nem em "Todas" há hunt segura: fica onde está
        if (lerRiscoDaMelhorHunt() >= 100) {
            console.warn('[Bot Pokeidle] A melhor hunt disponível mata o pokémon (☠). Auto Hunt não trocou de hunt.');
            return fecharSeAbri();
        }

        // Já está no melhor Pokémon: nada a fazer
        if (mesmoPokemon(pokemonAtual, melhor)) return fecharSeAbri();

        // Região exibida na ficha (ex.: "Outland · Nv 150")
        const regiaoAlvo = $(SEL.dimensao)?.textContent.split('·')[0].trim() || 'Outland';

        if (meu('chk-sync-risco').checked) await sincronizarRiscoComPocao();
        fecharSeAbri();

        // 2) Hunt diferente: vai ao Centro (espera o botão liberar) e de lá para a melhor hunt
        if (!(await jogo.irAoCentro())) return;
        await selecionarNoMapa(melhor, regiaoAlvo);
    }

    // =====================================================================
    // Compras (Auto Potion / Auto Ball / Auto Revive)
    // =====================================================================

    /**
     * Item a repor: o 1º marcado (o jogo usa na ordem em que foram marcados) que se compra com ouro.
     * Sem nenhum marcado, o jogo usa qualquer um que houver: o bot não escolhe pelo jogador e não compra.
     */
    const itemParaRepor = (tipo) => chipsDoTipo(tipo).find((c) => c.compravel) || null;

    // O botão "Comprar" do market manda { t: 'shop.buy', kind: 'item' | 'ball', id, qty }. O bot manda
    // a mesma mensagem e confere pelo estoque que o servidor devolve em seguida.
    async function reporItem(tipo) {
        const cfg = TIPOS_ITEM[tipo];
        if (jogo.sessaoPausada() || !(await garantirItens(tipo))) return;
        const item = itemParaRepor(tipo);
        if (!item) return;
        const { nome } = item;
        const minimo = lerInt(cfg.idMin, cfg.minPadrao, 0);
        const qtdAtual = () => Math.floor(estadoDoJogo[cfg.estoque]?.[item.id] ?? 0);
        let tentativa = null; // quantidade a tentar; cai pela metade quando o servidor recusa

        for (let rodada = 0; rodada < 30; rodada++) {
            if (encerrado || jogo.sessaoPausada() || conexaoJogo?.readyState !== WebSocket.OPEN) return;
            const atual = qtdAtual();
            const faltante = minimo - atual;
            if (faltante <= 0) return;

            const ouro = estadoDoJogo.gold ?? numero($(SEL.ouro)?.textContent);
            const podePagar = item.preco > 0 ? Math.floor(ouro / item.preco) : Infinity;
            const quantidade = Math.min(faltante, MAX_POR_COMPRA, podePagar, tentativa ?? Infinity);
            if (quantidade <= 0) {
                console.warn('[Bot Pokeidle] Ouro insuficiente para comprar', nome);
                return;
            }

            const enviadoEm = Date.now();
            conexaoJogo.send(JSON.stringify({ t: 'shop.buy', kind: item.kind, id: item.id, qty: quantidade }));
            const erroDaCompra = () => (ultimoErroDoJogo?.quando >= enviadoEm ? ultimoErroDoJogo : null);
            await aguardar(() => qtdAtual() > atual || erroDaCompra(), 6000, 150);
            if (qtdAtual() > atual) {
                tentativa = null;
                continue;
            }
            const erro = erroDaCompra();
            // Sem estoque novo e sem recusa: a compra pode ter valido. Não repete, para não gastar em dobro.
            if (!erro || quantidade === 1) {
                console.warn(`[Bot Pokeidle] Compra não confirmada: ${quantidade}x ${nome}.` + (erro ? ` Mensagem do jogo: "${erro.texto}"` : ''));
                return;
            }
            tentativa = Math.floor(quantidade / 2); // talvez o ouro não dê para tudo: tenta metade
            console.warn(`[Bot Pokeidle] Compra de ${quantidade}x ${nome} recusada ("${erro.texto}"); tentando ${tentativa}.`);
        }
    }

    // =====================================================================
    // Automações
    // =====================================================================
    const automacoes = [
        new Automacao({ idBotao: 'btn-auto-hunt', idTempo: 'input-tempo-hunt', tempoPadrao: 600, executar: executarAutoHunt }),
        new Automacao({ idBotao: 'btn-auto-potion', idTempo: 'input-tempo-potion', tempoPadrao: 300, executar: () => reporItem('potion') }),
        new Automacao({ idBotao: 'btn-auto-ball', idTempo: 'input-tempo-ball', tempoPadrao: 300, executar: () => reporItem('ball') }),
        new Automacao({ idBotao: 'btn-auto-revive', idTempo: 'input-tempo-revive', tempoPadrao: 300, executar: () => reporItem('revive') }),
        new Automacao({ idBotao: 'btn-auto-boss', idTempo: 'input-tempo-boss', tempoPadrao: 300, executar: executarAutoBoss }),
    ];

    // A cada minuto: conta o minuto se alguma automação está ligada e manda o acumulado para o content.js
    const timerEstatisticas = setInterval(() => {
        if (encerrado) return;
        const trabalhando = (automacoes.some((a) => a.ligada) || cicloCaptura !== null) && !jogo.sessaoPausada();
        if (trabalhando) estatisticas.minutos++;
        if (!estatisticas.minutos && !estatisticas.capturas && !estatisticas.bosses) return;
        enviarParaExtensao({ acao: 'botEstatisticas', ...estatisticas });
        estatisticas.capturas = 0;
        estatisticas.bosses = 0;
        estatisticas.minutos = 0;
    }, 60 * 1000);

    // =====================================================================
    // Configurações persistentes (via content.js -> chrome.storage.local)
    // =====================================================================
    const CAMPOS_CONFIG = {
        tempoHunt: 'input-tempo-hunt',
        tempoPotion: 'input-tempo-potion',
        tempoBall: 'input-tempo-ball',
        tempoRevive: 'input-tempo-revive',
        minPotion: 'input-min-potion',
        minBall: 'input-min-ball',
        minRevive: 'input-min-revive',
        tempoBoss: 'input-tempo-boss',
        minBoss: 'input-min-boss',
    };
    let timerSalvar = null;

    function enviarParaExtensao(mensagem) {
        window.postMessage(mensagem, window.location.origin);
    }

    function aplicarConfig(config) {
        if (!config) return;
        const selectFarm = meu('select-tipo-farm');
        if (Array.from(selectFarm.options).some((o) => o.value === config.tipoFarm)) selectFarm.value = config.tipoFarm;
        aplicarRegraShiny();
        for (const [campo, idInput] of Object.entries(CAMPOS_CONFIG)) {
            if (Number.isFinite(config[campo])) meu(idInput).value = config[campo];
        }
        if (typeof config.bossRepetir === 'boolean') meu('chk-boss-repetir').checked = config.bossRepetir;
        if (typeof config.boss === 'string') {
            bossSalvo = config.boss;
            const select = meu('select-boss');
            // A lista pode ainda não ter carregado: aí o preencherSelectBoss usa o bossSalvo
            if (Array.from(select.options).some((o) => o.value === bossSalvo)) select.value = bossSalvo;
        }
    }

    function salvarConfig() {
        const config = {};
        for (const [campo, idInput] of Object.entries(CAMPOS_CONFIG)) {
            const n = parseInt(meu(idInput).value, 10);
            if (Number.isFinite(n)) config[campo] = n;
        }
        config.tipoFarm = meu('select-tipo-farm').value;
        config.boss = meu('select-boss').value || bossSalvo;
        config.bossRepetir = meu('chk-boss-repetir').checked;
        enviarParaExtensao({ acao: 'botSalvarConfig', config });
    }

    // Salva 0,5 s depois da última digitação...
    painel.addEventListener('input', (e) => {
        if (!e.target.matches('input[type=number], #select-tipo-farm')) return;
        clearTimeout(timerSalvar);
        timerSalvar = setTimeout(salvarConfig, 500);
    });

    // ...e na hora ao sair do campo / apertar Enter (evita perder o valor se der F5 logo em seguida)
    painel.addEventListener('change', (e) => {
        if (!e.target.matches('input[type=number], #select-tipo-farm, #select-boss, #chk-boss-repetir')) return;
        if (e.target.id === 'select-boss') bossSalvo = e.target.value;
        clearTimeout(timerSalvar);
        salvarConfig();
    });

    // =====================================================================
    // Encerramento (acionado pelo content.js quando a licença deixa de valer)
    // =====================================================================
    function destruir() {
        encerrado = true;
        clearTimeout(timerSalvar);
        automacoes.forEach((a) => a.desligar());
        desligarCaptura();
        soltarConexaoJogo();
        relogio.encerrar();
        clearInterval(timerEspelhos);
        clearInterval(timerRelatorio);
        clearInterval(timerEstatisticas);
        espelhos.forEach((esp) => esp.encerrar());
        observadorTamanho.disconnect();
        observadorBoss.disconnect();
        window.removeEventListener('message', aoReceberMensagem);
        window.removeEventListener('resize', aoRedimensionarJanela);
        document.removeEventListener('change', aoMudarNoJogo, true);
        document.removeEventListener('input', aoMudarNoJogo, true);
        janelaPip?.close();
        painel.remove();
        document.getElementById(ID_ESTILO)?.remove();
        delete window.__pokeidleBotDestruir;
    }

    function aoReceberMensagem(evento) {
        if (evento.source !== window || !evento.data) return;
        if (evento.data.acao === 'destruirBotMaster') destruir();
        else if (evento.data.acao === 'botConfig') aplicarConfig(evento.data.config);
    }

    window.addEventListener('message', aoReceberMensagem);
    window.__pokeidleBotDestruir = destruir;

    // Pede ao content.js as configurações salvas
    enviarParaExtensao({ acao: 'botCarregarConfig' });
})();
