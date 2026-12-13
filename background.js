// background.js — service worker (MV3)
importScripts('config.js', 'api.js');

const ALARME_LICENCA = 'verificar-licenca';

function agendarVerificacao() {
    chrome.alarms.get(ALARME_LICENCA, (alarme) => {
        if (alarme) return;
        chrome.alarms.create(ALARME_LICENCA, {
            delayInMinutes: 1,
            periodInMinutes: CONFIG.INTERVALO_VERIFICACAO_MIN,
        });
    });
}

async function verificarEmSegundoPlano() {
    const { emailUsuario, tokenSessao } = await chrome.storage.local.get(['emailUsuario', 'tokenSessao']);
    if (!emailUsuario) return;

    try {
        // Sem token (ex.: quem atualizou de uma versão antiga) a licença local é desligada
        // até o usuário confirmar o e-mail no popup.
        await verificarLicenca(emailUsuario, tokenSessao);
        // O content.js reage sozinho a mudanças em chrome.storage (storage.onChanged).
    } catch (err) {
        console.error('[Background] Erro na checagem recorrente:', err);
    }
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
    agendarVerificacao();
    verificarEmSegundoPlano();
    definirPaginaDeDesinstalacao();
    if (reason === 'install') {
        registrarFunil('instalado');
    } else if (reason === 'update') {
        // Quem já usava não entra no funil de instalação: o popup e o jogo já foram abertos antes
        await chrome.storage.local.set({ funil_popup_aberto: true, funil_jogo_aberto: true });
    }
    if (reason === 'install' || reason === 'update') injetarNasAbasDoJogo();
});

chrome.runtime.onStartup.addListener(() => {
    agendarVerificacao();
    verificarEmSegundoPlano();
    definirPaginaDeDesinstalacao();
});

// ---------------------------------------------------------------- Abas do jogo já abertas
// Depois de instalar ou atualizar, as abas abertas antes ficam sem o content.js novo (o Chrome só
// coloca nas páginas carregadas depois). Ele entra nelas agora, sem precisar recarregar.
const ABAS_DO_JOGO = ['https://pokeidle.io/*', 'https://*.pokeidle.io/*'];

async function injetarNasAbasDoJogo() {
    try {
        const abas = await chrome.tabs.query({ url: ABAS_DO_JOGO });
        for (const aba of abas) {
            chrome.scripting.executeScript({ target: { tabId: aba.id }, files: ['content.js'] }).catch(() => {});
        }
    } catch {
        /* sem abas do jogo ou sem permissão: o content.js entra quando a página recarregar */
    }
}

// ---------------------------------------------------------------- Funil e página de desinstalação
const PAGINA_DESINSTALACAO = 'https://samufelassis-bit.github.io/PokeIdleManager/docs/desinstalou.html';

async function dadosDoAmbiente() {
    let so = null;
    try { so = (await chrome.runtime.getPlatformInfo()).os; } catch { /* indisponível */ }
    return {
        instalacao: await obterIdInstalacao(),
        versao: chrome.runtime.getManifest().version,
        fuso: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        idioma: chrome.i18n.getUILanguage(),
        so,
    };
}

/** Abre a pesquisa "por que desinstalou?" quando a extensão for removida. */
async function definirPaginaDeDesinstalacao() {
    try {
        const { instalacao, versao } = await dadosDoAmbiente();
        await chrome.runtime.setUninstallURL(`${PAGINA_DESINSTALACAO}?i=${instalacao}&v=${encodeURIComponent(versao)}`);
    } catch { /* fica sem a página */ }
}

/** Funil anônimo (instalado, popup_aberto, jogo_aberto): cada etapa uma vez por instalação. */
async function registrarFunil(tipo) {
    const chave = `funil_${tipo}`;
    try {
        if ((await chrome.storage.local.get(chave))[chave]) return;
        const resposta = await Api.registrarEvento({ tipo, ...(await dadosDoAmbiente()) });
        if (resposta?.sucesso) await chrome.storage.local.set({ [chave]: true });
    } catch { /* sem conexão: tenta na próxima vez */ }
}

/** Evento do aviso no jogo (apareceu, fechou, clicou), com a sessão da conta. */
async function registrarEventoDoAviso(tipo, variante) {
    try {
        const { emailUsuario, tokenSessao } = await chrome.storage.local.get(['emailUsuario', 'tokenSessao']);
        if (!emailUsuario || !tokenSessao) return;
        await Api.registrarEvento({ tipo, variante, email: emailUsuario, token: tokenSessao, ...(await dadosDoAmbiente()) });
    } catch { /* evento perdido: não atrapalha o jogo */ }
}

const FUNIL_PERMITIDO = ['popup_aberto', 'jogo_aberto'];
const EVENTOS_DO_AVISO = ['aviso_mostrado', 'aviso_fechado', 'aviso_clicado'];

chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.acao === 'funil' && FUNIL_PERMITIDO.includes(msg.tipo)) registrarFunil(msg.tipo);
    else if (msg?.acao === 'eventoAviso' && EVENTOS_DO_AVISO.includes(msg.tipo)) registrarEventoDoAviso(msg.tipo, String(msg.variante || ''));
    return false;
});

chrome.alarms.onAlarm.addListener((alarme) => {
    if (alarme.name === ALARME_LICENCA) verificarEmSegundoPlano();
});

// Garante o alarme mesmo quando o worker é reativado sem onInstalled/onStartup
agendarVerificacao();

// ---------------------------------------------------------------- Precificador
// Vendas do mercado (precos.json do Precificador de Pokémon). A página do jogo não deixa baixar dados de outros
// sites, então o precificar.js pede aqui. O site libera CORS para todos: não precisa de permissão de host.
const URL_PRECOS = 'https://briaoale.github.io/precificador-pokemon/precos.json';
const VALIDADE_PRECOS_MS = 2 * 60 * 60 * 1000; // o site atualiza algumas vezes por dia
const CACHE_PRECOS = 'precificador-v1';

async function precosDoPrecificador() {
    const cache = await caches.open(CACHE_PRECOS);
    const guardado = await cache.match(URL_PRECOS);
    const baixadoEm = Number(guardado?.headers.get('x-baixado-em')) || 0;
    if (guardado && Date.now() - baixadoEm < VALIDADE_PRECOS_MS) return guardado.json();

    try {
        const resp = await fetch(URL_PRECOS, { cache: 'no-cache' });
        if (!resp.ok) throw new Error(`o site do precificador respondeu ${resp.status}`);
        const corpo = await resp.text();
        const precos = JSON.parse(corpo);
        await cache.put(URL_PRECOS, new Response(corpo, {
            headers: { 'content-type': 'application/json', 'x-baixado-em': String(Date.now()) },
        }));
        return precos;
    } catch (err) {
        // Sem internet ou site fora do ar: usa a cópia antiga, se houver
        if (guardado) return guardado.json();
        throw err;
    }
}

// ---------------------------------------------------------------- Aviso de licença no jogo
// O botão "Assinar" do aviso (content.js) pede aqui: o e-mail vem do storage, nunca da página.
const PAGINA_DO_JOGO = /^https:\/\/([a-z0-9-]+\.)?pokeidle\.io\//;

chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
    if (msg?.acao !== 'abrirPagamento') return false;
    if (!remetente.tab || !PAGINA_DO_JOGO.test(remetente.url || '')) return false;
    (async () => {
        try {
            const { emailUsuario } = await chrome.storage.local.get('emailUsuario');
            if (!emailUsuario) return responder({ ok: false, mensagem: 'Entre com o seu e-mail no ícone da extensão.' });
            const data = await Api.criarPagamento(emailUsuario, 'aviso_jogo');
            const url = typeof data.checkout_url === 'string' && data.checkout_url.startsWith('https://') ? data.checkout_url : null;
            if (!data.sucesso || !url) return responder({ ok: false, mensagem: data.mensagem || 'Não consegui gerar o pagamento. Tente de novo.' });
            await chrome.tabs.create({ url, index: remetente.tab.index + 1 });
            responder({ ok: true });
        } catch {
            responder({ ok: false, mensagem: 'Erro de conexão. Tente de novo em instantes.' });
        }
    })();
    return true; // resposta assíncrona
});

chrome.runtime.onMessage.addListener((msg, _remetente, responder) => {
    if (msg?.tipo !== 'precificador:precos') return false;
    precosDoPrecificador()
        .then((precos) => responder({ ok: true, precos }))
        .catch((err) => responder({ ok: false, erro: `Não consegui baixar as vendas do mercado: ${err.message}` }));
    return true; // resposta assíncrona
});
