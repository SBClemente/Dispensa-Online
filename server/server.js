#!/usr/bin/env node
// Dispensa Royale — servidor multijogador com salas (Node.js >= 14; dependências só para o Google e o email, ver auth.js)
//   node server/server.js            -> porta 8080
//   PORT=9000 node server/server.js  -> outra porta
// Serve o jogo (client/index.html), liga os jogadores por WebSocket em /ws, mostra salas + carga do PC em /status e /status.json.
'use strict';
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');

const PORT = +process.env.PORT || 8080;
const GAME = path.join(__dirname, '..', 'client', 'index.html');
const BUILD = (() => { try { return (/<meta name="dr-build" content="([0-9a-f]{12})">/.exec(fs.readFileSync(GAME, 'utf8')) || [])[1] || ''; } catch (e) { return ''; } })(); // versão da página no arranque
const AUTH = require('./auth'); // Google e email (lê o .env)
const L = require('./log'), TM = require('./telemetry'), PF = require('./profiles'), RK = require('../client/ranks.js'), INV = require('./inventory'), SOL = require('./solids'), BP = require('./botProfiles'), BD = require('./botDna'), SK = require('../client/skins.js'), DY = require('./daily'), TR = require('./training'), FB = require('./feedback'), RW = require('./rewards');
const MAX_CLIENTS = 64, ROOM_MAX = 14, COOP_MAX = 25, MAX_ROOMS = 20, MAX_MSG = 256 * 1024;
const COLORS = ['#ff7a3a', '#3ad1ff', '#c78bff', '#ffe14a', '#4aff8a', '#ff5a9a', '#ffffff', '#7a9cff', '#ffb0b0', '#9effd8'];
const STATE = ['no menu', 'a jogar', 'abatido', 'a ver'];
// eventos do mundo que só o anfitrião da sala pode mandar
const mkOf = (r) => r.mk || (r.mk = { s: (Math.random() * 1e9) | 0, g: [] }); // medkits da sala: semente dos sítios e quantos já se apanharam em cada slot
const HOST_EVENTS = new Set(['shot', 'throw', 'scream', 'raid', 'feed', 'win', 'reset', 'cargo', 'zone', 'zc', 'kz', 'sp']); // zone/zc/kz/sp: zonas no chão, kamikazes e faíscas do RAID

const clients = new Map(); // todos os ligados (id -> cliente)
const rooms = new Map();   // id -> { id, name, clients: Map, hostId, round }
let nextId = 1, nextRoom = 1, colorI = 0;
const started = Date.now();

const pvp = (r) => r.mode === 'ffa' || r.mode === 'tdm' || r.mode === 'air' || r.mode === 'gun' || r.mode === 'pay' || r.mode === 'comp' || r.mode === 'training'; // free for all, deathmatch, dogfight, gun race e payload: jogadores contra jogadores, com relógio
const MODE_NAME = { coop: 'raid', ffa: 'free for all', tdm: 'deathmatch', air: 'dogfight', gun: 'gun race', pay: 'payload', comp: 'competitivo', training: 'arena de treino' };
// ARENA DE TREINO: 1 pessoa, sem relógio. Nada do que lá se faz conta: as funções que gravam (career, styleDone, roundDone, BP.*) param em isTrain
const isTrain = (r) => !!r && r.mode === 'training';
const isMode = (x) => ['coop', 'ffa', 'tdm', 'air', 'gun', 'pay', 'comp', 'training'].includes(x);
const LIGHT_MS = 4000; // interruptor do quarto
const MAP_OK = { ffa: ['wc'], tdm: ['wc'], gun: ['wc'], comp: ['wc'], training: ['wc'], air: ['anf'] }; // mapas que cada modo aceita além do seu (o anfiteatro é só para o dogfight) ('' = quarto; no dogfight '' = sala 1)
const MAP_NAME = { wc: 'casas de banho', anf: 'anfiteatro' };
const mapOf = (mode, m) => (mode === 'pay' ? 'wc' : (MAP_OK[mode] || []).includes(m) ? m : ''); // 'wc' = casas de banho e corredor (o payload é sempre lá), 'anf' = anfiteatro
const rc = (r) => (r.mode === 'air' ? 'AIR' : r.mode === 'ffa' ? 'FFA' : r.mode === 'tdm' ? 'TDM' : r.mode === 'gun' ? 'GUN' : r.mode === 'pay' ? 'PAY' : r.mode === 'comp' ? 'COMP' : isTrain(r) ? 'SYS' : 'COOP'); // categoria do log de uma sala
const teams = (r) => r.mode === 'pay' || r.mode === 'tdm' || r.mode === 'comp' || isTrain(r); // modos com 2 equipas (ALUNOS 0 / COMANDO 1), sem fogo amigo
const dmLike = (r) => r.mode === 'ffa' || r.mode === 'tdm' || isTrain(r); // modos a pé com a aeronave da secretária
// deathmatch (por equipas, como no CS): 1v1 a 5v5; só começa com a sala cheia e ganha a equipa com mais abates quando o relógio acaba
const tdmSize = (m) => ([1, 2, 3, 4, 5].includes(m.size | 0) ? m.size | 0 : 2);
// deathmatch com bots: o criador escolhe quantos (0 até todos os lugares menos 1). Os bots ocupam lugares das equipas e quem os simula é o anfitrião
// da sala (src/game.html, "BOTS DO DEATHMATCH"); aqui só existem para as contas: equipa, abates, mortes, quadro e lugares livres.
const tdmBots = (m, size) => Math.max(0, Math.min(2 * size - 1, m.bots | 0));
const nBots = (r) => (r.bots ? r.bots.size : 0);
const cap = (r) => (isTrain(r) ? 1 : r.max - nBots(r)); // lugares para pessoas
const BOT_FITS = ['campanha', 'tripulante', 'desporto', 'servico_interno'];
const botList = () => BP.list(PF.players);
const FFA_BOTS = 9; // free for all: até 9 bots na sala
// bots pedidos ao criar/entrar: m.selectedBotIds. Cada entrada é um lugar: id de um bot, '' = Automático, 'livre' (ou nada) = lugar para uma pessoa.
// deathmatch: primeiro os lugares da equipa de quem cria (tamanho - 1), depois os adversários (tamanho). raid: só o 1.º conta (todos os inimigos).
function lineup(m, mode) {
  const L = botList(), size = tdmSize(m), out = { bots: [], bp: null, key: '', own: false, bad: 0 }, max = mode === 'tdm' ? 2 * size - 1 : mode === 'ffa' ? FFA_BOTS : mode === 'coop' ? 1 : 0;
  const ids = Array.isArray(m.selectedBotIds) ? m.selectedBotIds.slice(0, max) : null;
  if (!ids) { if (mode === 'tdm') for (let k = 0, n = tdmBots(m, size); k < n; k++) out.bots.push({ q: null, tm: (k + 1) % 2 }); } // página antiga: só o número
  else ids.forEach((id, i) => {
    if (typeof id !== 'string' || id === 'livre') return;
    const q = BP.find(L, id); if (id && !q) out.bad++; // já não existe (ou inventado): fica Automático
    if (mode === 'coop') out.bp = q; else out.bots.push({ q, tm: mode === 'tdm' ? (i < size - 1 ? 0 : 1) : undefined });
  });
  out.own = mode === 'tdm' && out.bots.some((b) => b.q); // dupla e adversários escolhidos a dedo: sala própria
  out.key = mode === 'coop' ? (out.bp ? out.bp.id : '') : out.bots.map((b) => (b.tm === undefined ? '' : b.tm) + (b.q ? b.q.id : '')).sort().join('|');
  return out;
}
function addBots(r, B) {
  r.bots = new Map(); const A = BP.mixed(botList(), B.filter((x) => !x.q).length, B.map((x) => x.q)), seen = {}; let k = 0;
  for (const x of B) {
    const q = x.q || A.pop(), i = seen[q.id] = (seen[q.id] | 0) + 1;
    const b = newBot(r, q, i, x.tm, k++);
    zeroStats(b); r.bots.set(b.id, b);
  }
}
function newBot(r, q, i, tm, k) { // i: quantos há iguais (nome); k: nº do bot (uniforme)
  const D = q.real ? BD.ai(BD.get(q.id.slice(2)), q.conf || 0) : null; // armas preferidas e trechos reais de duelos do jogador (server/botDna.js)
  return { id: nextId++, qid: q.id, bot: true, ai: { ...q.params, guns: q.guns || [], clips: D ? D.clips : [], hot: q.real ? BP.hotOf(PF.styleOf(q.id.slice(2)), solidMap(r)) : [] }, name: q.displayName + (i > 1 ? ' ' + i : ''), color: '#c8c8c8', outfit: q.real ? q.outfitId + (q.gender === 'F' ? ':F' : '') : BOT_FITS[k % BOT_FITS.length], tm, s: 0, hp: 100, cr: 0, cr0: 0, crAt: 0, wins: 0, kills: 0, deaths: 0 };
}
const who = (r, id) => r.clients.get(id | 0) || (r.bots && r.bots.get(id | 0)); // jogador ou bot da sala
// gun race: cada abate passa para a arma seguinte (RACE em src/game.html); o último nível é a faca e quem abate com ela ganha
const GUN_N = 11;
// deathmatch: a aeronave da secretária é uma das 9 da frota, sorteada (nunca a mesma 2 vezes seguidas) e trocada de tempos a tempos
const FLEET_N = 10, CT_MS = 45000;
const CT_WC = [0, 1, 2, 3, 4, 9]; // casas de banho (corredor de 1,6 m): só aeronaves que dão meia-volta lá dentro (sem os quadrimotores/bimotores de transporte)
function newCt(r) { const L = r.map === 'wc' ? CT_WC : null; let k; do k = L ? L[Math.floor(Math.random() * L.length)] : Math.floor(Math.random() * FLEET_N); while (k === r.ct); r.ct = k; r.ctAt = Date.now() + CT_MS; return k; }
// RAID: até 25 pessoas por sala, sem bots aliados (mais gente = inimigos com mais vida e mais reforços, ver vagaStart em src/game.html).
// Quem cria escolhe o nº de vagas (5, 10 ou 15); o JOGAR só junta salas com as mesmas vagas.
const RAID_VN = [5, 10, 15], vnOf = (m) => (RAID_VN.includes(m.vn) ? m.vn : 10);
const RAID_G = ['1', '2-4', '5-10', '11-25']; // tabelas de recordes por tamanho da equipa (profiles.raidG)
// altura do boneco por postura (0 de pé, 1 agachado, 2 deitado), igual a STANCE em src/game.html; folga para o arredondamento
const BODY = 1.2, STANCE_H = [0.105, 0.0651, 0.0315].map((h) => h * BODY), STANCE_MS = 300;
const solidMap = (r) => r.map || (r.mode === 'air' ? 'sala' : 'quarto'); // o mesmo que setMap() recebe no 'welcome' (src/game.html)
function covOk(r, from, to, at = null) { // linha livre do atirador (ou do centro da explosão) até ao alvo, com as caixas do mapa
  const o = Array.isArray(at) && at.length === 3 && at.every((v) => Number.isFinite(+v)) ? at.map(Number) : null;
  if ((at !== null && !o) || SOL.hit(solidMap(r), from, to, o, r.mode === 'pay' && r.pl && !r.pl.boom ? r.pl.z : undefined)) return true; // explosão sem centro (página antiga): passa
  r.cov = (r.cov | 0) + 1; if (r.cov === 1 || r.cov % 50 === 0) L.info(rc(r), `🛡 [${r.name}] ${r.cov} tiro(s) recusado(s): alvo atrás de um móvel (último: ${from.name} → ${to.name})`);
  return false;
}
function hitOk(t, y, tol = 0.002) { // tol: folga por cima (a faca tem mais: o golpe vale num cone, ver knifeCone) // o tiro acertou a uma altura onde o alvo tem corpo? (a postura anterior ainda vale 300 ms, pelo atraso da rede)
  const top = Math.max(STANCE_H[t.cr], Date.now() - t.crAt < STANCE_MS ? STANCE_H[t.cr0] : 0);
  return typeof y === 'number' && y >= -0.01 - (tol > 0.002 ? tol : 0) && y <= top + tol;
}
const clean = (s, n = 12, def = 'Soldado') => String(s || '').normalize('NFC').replace(/[^\p{L}\p{N} _.\-]|[\u115f\u1160\u3164\uffa0]/gu, '').replace(/ +/g, ' ').trim().slice(0, n).trim() || def;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const por = (n) => String(n).slice(0, 40).replace(/^a /, 'pela ').replace(/^o /, 'pelo ').replace(/^(?!pel)/, 'por ');
function uniqueName(name, self) { // dois jogadores não ficam com o mesmo nome
  const taken = (n) => (PF.has(n) && PF.keyOf(n) !== self.acct) || // nomes com conta ficam reservados
    [...clients.values()].some((c) => c !== self && c.ready && c.name.toLowerCase() === n.toLowerCase());
  if (!taken(name)) return name;
  for (let i = 2; ; i++) { const n = name.slice(0, 10) + i; if (!taken(n)) return n; }
}
const mins = (t) => { const s = Math.floor((Date.now() - t) / 1000); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min'; };
const rpOf = (c) => (c.acct && c.rp != null ? c.rp : -1); // -1 = convidado (sem posto)
const info = (c) => ({ id: c.id, name: c.name, color: c.color, o: c.outfit, s: c.s, hp: c.hp, kills: c.kills, deaths: c.deaths, rp: rpOf(c), sk: c.sk, dv: c.dev, tm: c.tm });
const devOf = (m) => (m.dev === 'm' || m.dev === 'p' ? m.dev : ''); // aparelho dito pelo jogo: telemóvel (m) ou PC (p)
const DEV_TXT = { m: ' 📱', p: ' 💻', x: ' 📱💻' };
const roomList = () => [...rooms.values()].map((r) => { const cl = [...r.clients.values()]; // lobby: modo, lotação, quem está a jogar e tempo que falta
  return { id: r.id, name: r.name, mode: r.mode, map: r.map || undefined, mins: Math.round((r.dur || 0) / 60000), n: r.clients.size, w: r.specs && r.specs.size ? r.specs.size : undefined, max: cap(r), vn: r.mode === 'coop' ? r.vn : undefined, b: nBots(r) || undefined, bn: r.bn, tv: r.mode === 'tdm' || r.mode === 'comp' ? r.max / 2 : undefined, round: r.round,
    play: cl.filter((c) => c.s === 1).length, cols: cl.map((c) => c.color), rk: cl.map(rpOf), over: !!r.over, wait: r.wait ? 1 : undefined, ts: r.mode === 'comp' && !r.wait ? r.ts : undefined, left: pvp(r) && r.mode !== 'comp' && !r.over && !r.wait ? Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000)) : 0 }; });

function statusJson() { // tudo o que o monitor e o /status precisam
  const ffa = pvp;
  return { uptime: Math.floor((Date.now() - started) / 1000), port: PORT, sys: TM.stats, online: clients.size,
    lobby: [...clients.values()].filter((c) => c.ready && !c.room).map((c) => c.name),
    rooms: [...rooms.values()].map((r) => ({ id: r.id, name: r.name, mode: r.mode, round: r.round, host: r.hostId, pilot: r.chipBy || 0,
      left: ffa(r) && !r.over && !r.wait ? Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000)) : 0, over: !!r.over,
      players: [...r.clients.values()].map((c) => ({ id: c.id, name: c.name, dev: c.dev, color: c.color, state: STATE[c.s] || '?', hp: c.s === 1 ? c.hp : 0,
        k: ffa(r) ? c.fk : c.kills, d: ffa(r) ? c.fd : c.deaths, a: ffa(r) ? c.fa : 0, dmg: ffa(r) ? Math.round(c.fdmg) : 0,
        acc: c.sf ? Math.round(100 * c.sh / c.sf) : 0, w: c.wins || 0, champ: champIds(r).includes(c.id), host: c.id === r.hostId, pilot: c.id === r.chipBy })) })) };
}
const sysHtml = () => { const s = TM.stats, b = (v, t) => `<b style="color:${v > 85 ? '#f55' : v > 60 ? '#fd3' : '#7f7'}">${t}</b>`;
  return `<p class="sys">CPU jogo ${b(s.cpu.proc, s.cpu.proc + '%')} · CPU PC ${b(s.cpu.total, s.cpu.total + '%')} · load ${s.cpu.load.join(' / ')}
 · RAM jogo ${s.mem.rss} MB (heap ${s.mem.heap}) · RAM PC ${b(100 * s.mem.used / (s.mem.total || 1), s.mem.used + ' / ' + s.mem.total + ' MB')}
 · temp ${s.temp == null ? 'N/A' : b(s.temp, s.temp + ' °C')}<br>rede: ${s.net.clients} ligados · ${s.net.msgInS}/${s.net.msgOutS} msg/s (in/out) · ${s.net.kbInS}/${s.net.kbOutS} KB/s · lag ${b(s.lag.max * 2, s.lag.mean + ' ms (máx ' + s.lag.max + ')')}</p>`; };

const isLocal = (a) => /^(::ffff:)?127\.|^::1$/.test(String(a || ''));
function ipOf(req) { // só o proxy deste PC pode dizer o IP; vale o último, que é o que ele acrescenta
  const fwd = isLocal(req.socket.remoteAddress) ? String(req.headers['x-forwarded-for'] || '').split(',').pop() : '';
  return String(fwd || req.socket.remoteAddress || '').trim().replace(/^::ffff:/, '');
}
// ---------------- HTTP ----------------
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(o)); };
function googleLogin(req, res) { // { credential } -> { name, token } (o token serve no "hello" do WebSocket), { needsUsername } ou { err }
  if (!AUTH.config().googleEnabled) return json(res, 404, { err: 'Entrar com Google não está disponível neste servidor.' });
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(res, 415, { err: 'Pedido inválido.' }); // obriga outros sites ao preflight, que aqui falha
  const ip = ipOf(req), buf = []; let n = 0;
  req.on('data', (d) => { if (n > 16384) return; n += d.length; if (n > 16384) { json(res, 413, { err: 'Pedido inválido.' }); req.destroy(); } else buf.push(d); });
  req.on('error', () => {});
  req.on('end', async () => {
    if (n > 16384) return;
    try {
      let m; try { m = JSON.parse(Buffer.concat(buf).toString('utf8')); } catch (e) { m = null; }
      if (!m || typeof m !== 'object') return json(res, 400, { err: 'Pedido inválido.' });
      const wait = PF.googleWait(ip); if (wait) return json(res, 429, wait);
      const g = await AUTH.verify(m.credential); if (!g) return json(res, 401, PF.googleBad(ip));
      const a = await PF.google(g, { name: m.name ? clean(m.name, 12, '') || '-' : '', pin: m.pin, outfit: m.o }, ip);
      if (a.token) L.info('NET', `🔑 ${a.name} ${a.created ? 'criou conta com o Google' : a.linked ? 'ligou o Google à conta' : 'entrou com o Google'} (${ip})`);
      json(res, 200, { name: a.name, token: a.token, created: a.created, linked: a.linked, needsUsername: a.needsUsername, err: a.err });
    } catch (e) { L.err('NET', 'google: ' + e.message); if (!res.headersSent) json(res, 500, { err: 'Algo falhou no servidor. Tenta outra vez.' }); }
  });
}
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/api/auth/google' && req.method === 'POST') return googleLogin(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  if (url === '/' || url === '/index.html') {
    return fs.readFile(GAME, (err, data) => {
      if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Falta client/index.html'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'", 'Referrer-Policy': 'strict-origin-when-cross-origin' }); // o botão da Google precisa de saber a origem (só a origem, nunca o endereço todo)
      res.end(data);
    });
  }
  if (url === '/api/bots') return json(res, 200, { bots: botList() }); // bots para escolher no lobby, do mais forte para o mais fraco
  if (url === '/api/auth/config') return json(res, 200, AUTH.config()); // o client ID é público; as credenciais do email nunca saem daqui
  if (url === '/manifest.json' || url === '/icon.png' || url === '/logo.webp') { // "Adicionar ao Ecrã Principal" no telemóvel
    return fs.readFile(path.join(path.dirname(GAME), url.slice(1)), (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': url === '/icon.png' ? 'image/png' : url === '/logo.webp' ? 'image/webp' : 'application/manifest+json; charset=utf-8', 'Cache-Control': 'max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    });
  }
  const sfx = /^\/sfx\/(sfx\.mp3|sfx\.json)$/.exec(url); // sons gravados (CC0) num só ficheiro + mapa
  if (sfx) {
    return fs.readFile(path.join(path.dirname(GAME), 'sfx', sfx[1]), (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': sfx[1].endsWith('.mp3') ? 'audio/mpeg' : 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    });
  }
  if (url === '/status.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(statusJson()));
  }
  if (url === '/leaderboard.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ raid: lbList(100).map(([name, t, acc, n, runs, at, dev, w]) => ({ name, w, t, acc, n, runs, at, dev })) }));
  }
  if (url === '/status') {
    const loc = !req.headers['x-forwarded-for'] && isLocal(req.socket.remoteAddress); // os IPs só aparecem a quem abre a página no próprio servidor
    const tables = [...rooms.values()].map((r) => `<h2>sala "${esc(r.name)}" · ${pvp(r) ? MODE_NAME[r.mode] + (r.over ? ' (acabou)' : ' · faltam ' + Math.max(0, Math.ceil((r.endAt - Date.now()) / 1000)) + ' s') : 'raid'} · ronda ${r.round}</h2><table><tr><th>jogador</th><th>estado</th><th>vida</th><th>abates</th><th>mortes</th>${loc ? '<th>IP</th>' : ''}<th>ligado há</th></tr>` +
      [...r.clients.values()].map((c) => `<tr><td><span style="background:${esc(c.color)}"></span>${esc(c.name)}${DEV_TXT[c.dev] || ''}${c.id === r.hostId ? ' ⚑' : ''}</td>` +
        `<td>${esc(STATE[c.s] || '?')}</td><td>${c.s === 1 ? c.hp : '-'}</td><td>${c.kills}</td><td>${c.deaths}</td>${loc ? `<td>${esc(c.ip)}</td>` : ''}<td>${mins(c.joined)}</td></tr>`).join('') + '</table>').join('');
    const lobby = [...clients.values()].filter((c) => c.ready && !c.room).map((c) => esc(c.name)).join(', ');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(`<!DOCTYPE html><html lang="pt"><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Dispensa Royale · salas</title>
<style>body{background:#111;color:#eee;font:15px "Courier New",monospace;padding:20px}h1{color:#ffd23a}h2{color:#9fd27a;font-size:16px;margin-top:22px}table{border-collapse:collapse}td,th{padding:6px 14px;border-bottom:1px solid #333;text-align:left}
.sys{background:#1c1c1c;padding:8px 12px;border-left:3px solid #ffd23a}span{display:inline-block;width:12px;height:12px;margin-right:8px}</style></head><body>
<h1>DISPENSA ROYALE</h1>${sysHtml()}<p>${clients.size} ligado(s) · ${rooms.size} sala(s) · servidor ligado há ${mins(started)} · ⚑ = anfitrião da sala</p>
<p>no menu (sem sala): ${lobby || '-'}</p>${tables || '<p>ainda não há salas</p>'}</body></html>`);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404');
});

// ---------------- WebSocket (RFC 6455, só o necessário) ----------------
server.on('upgrade', (req, sock) => {
  if ((req.url || '').split('?')[0] !== '/ws' || String(req.headers.upgrade).toLowerCase() !== 'websocket' || !req.headers['sec-websocket-key']) return sock.destroy();
  if (clients.size >= MAX_CLIENTS) { sock.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  sock.setNoDelay(true);
  const ip = ipOf(req);
  const c = { id: nextId++, sock, name: 'Soldado', color: COLORS[colorI++ % COLORS.length], ip, room: null,
    base: baseUrl(req), joined: Date.now(), ready: false, // ready = com conta autenticada
    acct: null, dev: '', rdev: '', outfit: PF.validOutfit(), // dev = aparelho agora; rdev = aparelho(s) usados nesta ronda
    vis: true, s: 0, cr: 0, cr0: 0, crAt: 0, fly: false, hp: 100, kills: 0, deaths: 0, buf: Buffer.alloc(0), frag: [], fragLen: 0, last: Date.now(), dead: false };
  clients.set(c.id, c);
  sock.on('data', (d) => { try { onData(c, d); } catch (e) { L.warn('NET', `erro na mensagem de ${c.name}: ${e.message}`); drop(c); } });
  sock.on('close', () => drop(c));
  sock.on('error', () => drop(c));
});
function frame(payload, op = 1) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
  if (n >= 65536) { head[0] = 0x80 | op; head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(n, 6); }
  return Buffer.concat([head, payload]);
}
function write(c, buf) {
  if (c.dead || !c.sock.writable) return;
  if (c.sock.writableLength > 2 * 1024 * 1024) { L.warn('NET', `${c.name}: ligação demasiado lenta, a desligar`); return drop(c); }
  TM.net.msgOut++; TM.net.bytesOut += buf.length;
  c.sock.write(buf);
}
const send = (c, obj) => write(c, frame(Buffer.from(JSON.stringify(obj))));
function toRoom(room, obj, except) {
  const f = frame(Buffer.from(JSON.stringify(obj)));
  for (const c of room.clients.values()) if (c !== except) write(c, f);
  if (room.specs) for (const c of room.specs.values()) if (c !== except) write(c, f); // espectadores veem tudo o que se passa na sala
}
// ---- modo espectador: ver uma sala sem ocupar lugar (não conta para a lotação, equipas, anfitrião nem quadros) ----
function watchRoom(c, r) {
  if (!c.ready || !r) return;
  if (isTrain(r)) return toast(c, 'A Arena de Treino é só para um jogador.', 1);
  if (c.room) leaveRoom(c, true); unwatch(c, true);
  (r.specs || (r.specs = new Map())).set(c.id, c); c.watch = r;
  send(c, welcomeOf(r, c, true));
  L.info(rc(r), `👁 ${c.name} está a ver a sala "${r.name}"`); pushRooms();
}
function unwatch(c, quiet) {
  const r = c.watch; if (!r) return; c.watch = null;
  if (r.specs) r.specs.delete(c.id);
  if (!quiet) { send(c, { t: 'left' }); pushRooms(); }
}
let roomsDirty = false; // estados mudaram: a lista do lobby atualiza no máximo 1x por segundo
let usersDirty = false; // idem para o painel JOGADORES
setInterval(() => {
  if (roomsDirty) { roomsDirty = false; usersDirty = true; pushRooms(); }
  if (usersDirty) { usersDirty = false; const f = frame(Buffer.from(JSON.stringify(userList()))); for (const c of clients.values()) if (c.ready && c.s !== 1) write(c, f); }
}, 1000).unref();
function pushRooms() { // a lista de salas vai para quem está no menu
  usersDirty = true;
  const f = frame(Buffer.from(JSON.stringify({ t: 'rooms', list: roomList() })));
  for (const c of clients.values()) if (c.ready && !c.room) write(c, f);
}
function onData(c, d) {
  c.last = Date.now(); TM.net.bytesIn += d.length;
  c.buf = c.buf.length ? Buffer.concat([c.buf, d]) : d;
  while (c.buf.length >= 2) {
    const b0 = c.buf[0], b1 = c.buf[1], fin = b0 & 0x80, op = b0 & 0x0f;
    let len = b1 & 0x7f, off = 2;
    if (!(b1 & 0x80)) return drop(c); // o cliente tem de mascarar
    if (len === 126) { if (c.buf.length < 4) return; len = c.buf.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (c.buf.length < 10) return; if (c.buf.readUInt32BE(2)) return drop(c); len = c.buf.readUInt32BE(6); off = 10; }
    if (len > MAX_MSG) return drop(c);
    if (c.buf.length < off + 4 + len) return;
    const mask = c.buf.subarray(off, off + 4), data = Buffer.from(c.buf.subarray(off + 4, off + 4 + len));
    for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
    c.buf = c.buf.subarray(off + 4 + len);
    if (op === 8) return drop(c);
    if (op === 9) { write(c, frame(data, 10)); continue; }
    if (op === 10) continue;
    if (op === 0 || op === 1 || op === 2) {
      c.frag.push(data); c.fragLen += len;
      if (c.fragLen > MAX_MSG) return drop(c);
      if (fin) { const txt = Buffer.concat(c.frag).toString('utf8'); c.frag = []; c.fragLen = 0; onMsg(c, txt); }
    }
  }
}

// ---------------- salas ----------------
function pickHost(r) { // anfitrião = quem já é (com a janela visível) ou o mais antigo com a janela visível
  const list = [...r.clients.values()], cur = r.clients.get(r.hostId);
  const h = cur && cur.vis ? cur : list.find((c) => c.vis) || cur || list[0];
  const id = h ? h.id : 0;
  if (id !== r.hostId) { r.hostId = id; if (h) { toRoom(r, { t: 'host', id }); L.info(rc(r), `⚑ [${r.name}] anfitrião: ${h.name}`); } }
}
// ---- deathmatch (FFA): 5 min, estatísticas por jogador ----
const FFA_MS = (+process.env.FFA_SECS || 300) * 1000; // FFA_SECS só para testes
function zeroStats(c) { c.fk = c.fd = c.fa = c.fdmg = c.sf = c.sh = c.hh = c.gl = c.rt = c.rn = 0; c.cal0 = null; c.played = false; c.rd = null; c.mxp = c.actS = c.idlS = 0; c.ks = 0; c.ksAv = {}; } // ks: abates seguidos (killstreaks)
// ---- contas: login, uniforme e carreira ----
const XP_W = { totalKills: 10, totalAssists: 5, roundsPlayed: 20, wins: 50 }; // igual a XP em src/game.html
const career = (c, d) => { if (c && c.acct && !isTrain(c.room)) { for (const k in XP_W) c.mxp = (c.mxp || 0) + XP_W[k] * (d[k] || 0); PF.add(c.acct, d); DY.add(c.acct, PF.nameOf(c.acct), d, c.dev); if (d.totalKills) INV.kill(c.acct); } }; // cada abate também dá créditos; DY = feitos do dia
const sendStats = (c) => { if (c.acct && !c.dead) send(c, { t: 'stats', stats: PF.view(c.acct).stats }); };
// APRENDIZAGEM CONTÍNUA do <Nome>_Bot: todos os modos a pé ensinam o bot, cada ronda com o seu peso. Sob pressão pesa mais (competitivo, deathmatch só com pessoas);
// contra bots, no RAID ou numa sessão curta pesa menos. Ronda com pouca atividade (isActive) ou AFK, dogfight e Arena de Treino: nada. O Modo Espelho ensina sempre (é para isso).
// Quem desligou «Aprender também com partidas reais» (Modo Espelho, no perfil) só ensina o bot no Modo Espelho.
const LEARN_W = { comp: 1.3, tdm: 1.15, ffa: 1, gun: 0.85, pay: 0.85, coop: 0.6 };
function learnW(r, c) {
  if (!c.acct || r.mode === 'air') return 0;
  if (isTrain(r)) return r.mirror && r.mOwner === c.acct ? 0.6 : 0;
  if (!isActive(c) || !BD.learns(c.acct)) return 0;
  return (LEARN_W[r.mode] || 0.8) * (nBots(r) ? 0.6 : 1) * (c.actS < 60 ? 0.6 : 1);
}
const learnOn = (r) => !isTrain(r) || !!r.mirror; // onde se mede o estilo (o peso decide-se no fim, em learnW)
function styleDone(r, c) { // estilo desta ronda -> média da conta (playstyle) e clone profundo (server/botDna.js)
  const w = learnW(r, c); if (!w) { BD.pause(c); c.mv = null; return false; }
  BD.finish(c, c.acct, PF.styleOf(c.acct), PF.calOf(c.acct), w);
  const q = BP.finish(c, { pvp: pvp(r), raid: !pvp(r), map: solidMap(r) }); if (q) { q.wt = w; PF.playstyle(c.acct, q); } BP.refresh(); return !!q;
}
// BÓNUS DE SALA: mais pessoas a jogar a sério = mais XP no fim da partida (tudo o que o XP dela valeu × a parte extra). Só contam humanos na sala
// com pelo menos 20 s ativos e mais tempo ativos do que parados; bots, espectadores e AFK ficam de fora. Teto fixo: 1,5x.
const roomMult = (n) => (n >= 6 ? 1.5 : n === 5 ? 1.4 : n >= 3 ? 1.2 : 1);
const isActive = (c) => c.played && c.actS >= 20 && c.actS > c.idlS;
function activity(c, m) { // a cada 'st' de quem está vivo: mexeu-se ou olhou para outro lado nos últimos 20 s?
  const now = Date.now(), k = [m.x, m.z, m.yaw].join(), dt = Math.min(1, (now - (c.stAt || now)) / 1000); c.stAt = now;
  if (k !== c.stK) { c.stK = k; c.mvAt = now; }
  if (now - c.mvAt < 20000) c.actS += dt; else c.idlS += dt;
}
function botsDone(r) { // fim de ronda: cada <Nome>_Bot que jogou compara-se com o jogador real (BP.calibrate). Só conta o que mudou desde a última vez
  if (!r.bots || !pvp(r) || r.mode === 'air') return;
  for (const b of r.bots.values()) {
    const z = b.cal0 || {}, f = { sf: b.sf - (z.sf | 0), sh: b.sh - (z.sh | 0), hh: (b.hh | 0) - (z.hh | 0), k: b.fk - (z.k | 0), d: b.fd - (z.d | 0), rt: (b.rt || 0) - (z.rt || 0), rn: (b.rn | 0) - (z.rn | 0) };
    b.cal0 = { sf: b.sf, sh: b.sh, hh: b.hh | 0, k: b.fk, d: b.fd, rt: b.rt || 0, rn: b.rn | 0 };
    if (!b.dum && b.played && typeof b.qid === 'string' && b.qid.startsWith('j:')) PF.botCal(b.qid.slice(2), f);
  }
}
function roundDone(r, winner) { // fim de ronda: conta para quem jogou
  if (isTrain(r)) return;
  botsDone(r);
  const n = [...r.clients.values()].filter(isActive).length, x = roomMult(n);
  for (const c of r.clients.values()) {
    const won = winner === c || (winner === 'team' && c.played) || (winner && winner.tm != null && winner.tm === c.tm && c.played); // co-op: ganha a equipa toda; payload: a equipa vencedora
    if (c.played || won) {
      styleDone(r, c); career(c, { roundsPlayed: 1, wins: won ? 1 : 0 }); if (c.acct) PF.devRound(c.acct, c.dev);
      const g = c.acct && INV.round(c.acct, won, c.pt0 ? (Date.now() - c.pt0) / 1000 : 0); // créditos (tempo de jogo × vitória/derrota) e caixas do arsenal
      if (g) toast(c, `+${g.coins} créditos (${g.mins} min · ${won ? 'vitória ×' : 'derrota ×'}${String(g.f).replace('.', ',')})` + (g.crate ? ` · ganhaste uma ${SK.CRATES[g.crate].name}!` : ''));
      if (c.acct) RW.sync(c.acct); // conquistas e patente de carreira (server/rewards.js)
    }
    const bx = x > 1 && c.acct && isActive(c) ? Math.round(c.mxp * (x - 1)) : 0; if (bx) PF.add(c.acct, { bonusXp: bx });
    send(c, { t: 'roomBx', x, n, xp: bx });
    c.played = false; c.mxp = c.actS = c.idlS = 0; c.pt0 = 0; c.mv = null; c.dx = null; sendStats(c);
  }
}
const lbList = (n, dev, vn, g) => PF.coopTop(n, dev, vn, g).map((e) => [e.name, e.t, e.acc, e.n, e.runs, String(e.at).slice(0, 10), e.dev, e.w, e.vn]);
function coopRecords(r, w) { // fim de um raid (ganho, ou perdido com pelo menos 1 vaga limpa): vagas, tempo e precisão de cada um que jogou
  const t = r.t0 ? (Date.now() - r.t0) / 1000 : 0, who = [...r.clients.values()].filter((c) => c.played), out = [];
  if (t < 3 || !who.length || w < 1) return out;
  for (const c of who) {
    const acc = c.sf ? Math.round(100 * c.sh / c.sf) : 0, msg = { t: 'coopRec', w, vn: r.vn, time: Math.round(t * 10) / 10, acc, n: who.length };
    if (c.acct) {
      const res = PF.coopRun(c.acct, { w, vn: r.vn, t, acc, n: who.length, dev: c.rdev });
      if (res) { msg.best = res.best; msg.rank = res.rank; if (res.prev) msg.prev = [res.prev.t, res.prev.acc, res.prev.w]; }
      RW.raid(c.acct, res, r.vn, PF.raidG(who.length)); // raid do dia, recordes batidos e conquistas: caixas
      if (res && res.best) L.info('COOP', `🏆 [${r.name}] ${c.name}: novo recorde pessoal no raid ${w}/${r.vn} vagas (equipa ${who.length}) em ${msg.time} s · ${acc}% (#${res.rank})`);
    } else msg.guest = 1;
    out.push([c, msg]);
  }
  return out;
}
function signOut(c, msg) { // volta ao ecrã de entrada
  if (c.room) leaveRoom(c);
  PF.touch(c.acct); c.acct = null; c.rp = null; c.ready = false; usersDirty = true; send(c, { t: 'auth', msg });
}
function kick(key, but, msg) { for (const o of [...clients.values()]) if (o !== but && o.ready && o.acct === key) signOut(o, msg); } // as outras sessões desta conta
const whoOf = (s) => (String(s || '').includes('@') ? String(s).slice(0, 254) : clean(s, 12, '')); // recuperar: nome ou email
function authDone(c, p, how) { // login e recuperação são assíncronos: um pedido de cada vez por ligação
  c.busy = true;
  p.then((a) => {
    c.busy = false; if (c.dead || c.ready) return;
    if (a.err) return send(c, { t: 'acctErr', msg: a.err });
    if (a.recovered) kick(a.key, c, 'O PIN desta conta foi mudado. Entra com o novo.');
    enter(c, a); L.info('NET', `+ ${c.name} ${a.created ? 'criou conta' : how} (${c.ip}) · ${clients.size} online`);
  }).catch((e) => { c.busy = false; L.err('NET', 'entrada: ' + e.message); });
}
function mailCode(a, why) { if (a.mail) AUTH.sendCode(a.mail.to, a.mail.code, a.mail.name, why); return a.err ? { err: a.err } : { sent: a.gone ? 0 : 1 }; } // o código nunca volta para o browser
const SEC = { // Definições > Conta: email e Google
  mail: (c, m) => (AUTH.mail || !m.email ? PF.mailAsk(c.acct, m.email, m.pin, c.ip).then((a) => mailCode(a, 'add')) : Promise.resolve({ err: 'Este servidor não consegue enviar emails.' })),
  mailOk: (c, m) => Promise.resolve(PF.mailOk(c.acct, m.code, c.ip)),
  google: async (c, m) => { const key = c.acct, w = PF.googleWait(c.ip); if (w) return w; const g = await AUTH.verify(m.credential); return g ? PF.linkGoogle(key, g, m.pin, c.ip) : PF.googleBad(c.ip); },
};
function security(c, m) { // Definições > Conta: código de recuperação, mudar o PIN, fechar as outras sessões
  if (c.busy) return;
  const key = c.acct, p = m.do === 'code' ? PF.recNew(key, m.pin, c.ip) : m.do === 'pin' ? PF.changePin(key, m.pin, m.npin, c.ip) : m.do === 'out' ? Promise.resolve(PF.outOthers(key)) : Object.prototype.hasOwnProperty.call(SEC, m.do) ? SEC[m.do](c, m) : null;
  if (!p) return;
  c.busy = true;
  p.then((a) => {
    c.busy = false;
    if (a.token) kick(key, c, m.do === 'pin' ? 'O PIN desta conta foi mudado. Entra com o novo.' : 'A sessão foi terminada noutro aparelho.');
    if (c.dead || c.acct !== key) return;
    send(c, { t: 'sec', do: m.do, err: a.err, code: a.code, token: a.token, sent: a.sent, sec: PF.view(key).sec });
    if (!a.err) L.info('NET', `🔒 ${c.name}: ${{ code: 'código de recuperação novo', pin: 'mudou o PIN', out: 'fechou as outras sessões', mail: a.sent ? 'pediu para confirmar um email' : 'tirou o email', mailOk: 'confirmou o email', google: 'ligou o Google' }[m.do]}`);
  }).catch((e) => { c.busy = false; L.err('NET', 'conta: ' + e.message); });
}
function enter(c, a) { // conta validada (a = resultado do PF.login / PF.resume): só agora entra no menu
  const v = PF.view(a.key); c.acct = a.key; c.outfit = v.outfit; c.rp = v.rp; c.name = uniqueName(v.name, c); c.ready = true; PF.touch(a.key); PF.setDev(a.key, c.dev);
  send(c, { t: 'hi', id: c.id, name: c.name, color: c.color });
  send(c, { t: 'rooms', list: roomList() }); send(c, userList());
  send(c, { t: 'acct', ...v, token: a.token, created: a.created, code: a.code, recovered: a.recovered });
  c.sk = INV.skinsOf(a.key); send(c, INV.view(a.key)); send(c, INV.tradesOf(a.key)); // arsenal: skins, caixas e trocas
  RW.login(c); // recompensas por progressão: o que falta pagar, avisos de quando estava fora e lista das conquistas
  for (const i of takeInvites(a.key)) send(c, i);
  send(c, { t: 'devs', list: FB.devs() }); // contas dos devs: badge dourada DEV no menu, perfis, quadros e Bugs & Sugestões
  send(c, { t: 'fbNews', at: FB.last() }); // Bugs & Sugestões: ponto na aba se houver publicações que ainda não viste
  usersDirty = true;
}
// ---- jogadores registados e convites ----
const MODE_N = { coop: 2, ffa: 3, air: 4, gun: 5, pay: 6, tdm: 7, comp: 8, training: 9 };
function userList() { // [nome, estado (0 offline, 1 menu, 2 co-op, 3 ffa, 4 dogfight), segundos desde o último acesso, último aparelho]: online primeiro, depois o mais recente
  const on = new Map(); for (const c of clients.values()) if (c.ready) on.set(c.acct, Math.max(on.get(c.acct) || 0, c.room ? MODE_N[c.room.mode] : 1));
  const now = Date.now(), all = PF.list().map((p) => ({ n: p.name, s: on.get(p.key) || 0, seen: p.seen, dev: p.dev, bot: p.bot }));
  all.sort((a, b) => !!b.s - !!a.s || b.seen - a.seen);
  return { t: 'users', list: all.slice(0, 300).map((p) => [p.n, p.s, p.s ? 0 : Math.max(0, Math.round((now - p.seen) / 1000)), p.dev, p.bot]) };
}
const INVITE_MS = 15 * 60000, pending = new Map(); // conta do alvo -> convites à espera que abra o jogo
const toast = (c, msg, bad) => send(c, { t: 'toast', msg, bad: bad ? 1 : 0 });
INV.init({ send, toast, L, clientsOf: (key) => [...clients.values()].filter((c) => c.ready && !c.dead && c.acct === key),
  skins(c, sk) { c.sk = sk; if (c.room) toRoom(c.room, { t: 'sk', id: c.id, sk }, c); }, // skins equipadas: os outros da sala veem
  outfit(key) { // a conta deixou de ter o uniforme vestido (vendeu/trocou): todas as janelas dela voltam ao de origem, e a sala vê a mudança
    const o = PF.fixOutfit(key); if (!o) return;
    for (const c of [...clients.values()].filter((x) => x.acct === key)) { c.outfit = o; send(c, { t: 'myOutfit', o }); if (c.room) toRoom(c.room, { t: 'outfit', id: c.id, o }, c); }
  } });
RW.init({ send, toast, L, clientsOf: (key) => [...clients.values()].filter((c) => c.ready && !c.dead && c.acct === key) }); // recompensas por progressão (paga o retroativo ao arrancar)
const inviteMsg = (from, r, key) => ({ t: 'invite', from, key, room: r.id, name: r.name, mode: r.mode });
function takeInvites(key) {
  const a = (pending.get(key) || []).filter((i) => i.exp > Date.now() && rooms.has(i.room)); pending.delete(key);
  return a.map((i) => inviteMsg(i.from, rooms.get(i.room), i.fk));
}
setInterval(() => { const now = Date.now(); for (const [k, a] of pending) { const b = a.filter((i) => i.exp > now); if (b.length) pending.set(k, b); else pending.delete(k); } }, 60000).unref();
function baseUrl(req) { // endereço público do jogo, para os links de convite
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const h = String(req.headers.host || ''); if (!/^[\w.\-]+(:\d+)?$|^\[[\da-f:]+\](:\d+)?$/i.test(h)) return '';
  return (String(req.headers['x-forwarded-proto'] || '').startsWith('https') || /^https:/i.test(req.headers.origin || '') ? 'https://' : 'http://') + h;
}
const NTFY = (process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/+$/, ''), ntfyLast = new Map(); // NTFY_URL: outro servidor ntfy, ou testes
function ntfy(key, text, link) { // aviso no telemóvel de quem configurou o tópico; no máximo 1 por minuto por pessoa
  const topic = PF.ntfyOf(key); if (!topic || Date.now() - (ntfyLast.get(key) || 0) < 60000) return false;
  ntfyLast.set(key, Date.now());
  const req = (NTFY.startsWith('https:') ? https : http).request(NTFY + '/' + topic, { method: 'POST', timeout: 5000,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: 'Dispensa Royale', Tags: 'video_game', ...(link ? { Click: link } : {}) } }, (res) => {
    res.resume(); if (res.statusCode >= 300) L.warn('NET', 'ntfy respondeu ' + res.statusCode);
  });
  req.on('timeout', () => req.destroy(new Error('sem resposta'))); req.on('error', (e) => L.warn('NET', 'ntfy falhou: ' + e.message));
  req.end(text + (link ? '\n' + link : '')); return true;
}
function invite(c, name) {
  const key = PF.keyOf(name), now = Date.now();
  if (key === c.acct || !PF.has(name)) return;
  c.inv = (c.inv || []).filter((i) => now - i.t < 60000);
  if (c.inv.length >= 10 || c.inv.some((i) => i.key === key && now - i.t < 10000)) return toast(c, 'Espera um pouco antes de convidar outra vez.', 1);
  if (isTrain(c.room)) return toast(c, 'A Arena de Treino é só para um jogador.', 1);
  if (!c.room) createRoom(c, 'coop'); // convidar a partir do menu abre logo uma sala co-op
  const r = c.room; if (!r) return toast(c, 'Não há lugar para mais salas agora.', 1);
  if (r.clients.size >= cap(r)) return toast(c, `A tua sala está cheia (${r.clients.size}/${cap(r)}).`, 1);
  const to = [...clients.values()].filter((o) => o.ready && o.acct === key), who = PF.view(key).name, from = PF.view(c.acct).name;
  if (to.some((o) => o.room === r)) return toast(c, who + ' já está na tua sala.');
  c.inv.push({ key, t: now });
  L.info('NET', `✉ ${c.name} convidou ${who} para "${r.name}"${to.length ? '' : ' (offline)'}`);
  if (to.length) { for (const o of to) send(o, inviteMsg(from, r, c.acct)); return send(c, { t: 'invited', name: who, on: 1 }); }
  pending.set(key, [...(pending.get(key) || []).filter((i) => i.fk !== c.acct), { from, fk: c.acct, room: r.id, exp: now + INVITE_MS }].slice(-5));
  const q = '/?join=' + r.id + '&from=' + encodeURIComponent(from), link = c.base ? c.base + q : '';
  const push = ntfy(key, `${from} convidou-te para jogar ${MODE_NAME[r.mode]}. O convite dura 15 minutos.`, link);
  send(c, { t: 'invited', name: who, on: 0, q, push: push ? 1 : 0 });
}
function createRoom(c, mode, mins, name, max, map, size, vn, lu) { // lu: lineup() (bots escolhidos)
  if (rooms.size >= MAX_ROOMS) return toast(c, 'Não há lugar para mais salas agora.', 1);
  const r = { id: nextRoom++, name: clean(name, 16, c.name), clients: new Map(), hostId: 0, round: 1, t0: 0, mode: isMode(mode) ? mode : 'coop', endAt: 0, over: false };
  r.max = r.mode === 'coop' ? COOP_MAX : r.mode === 'tdm' || r.mode === 'comp' ? 2 * (size || 2) : isTrain(r) ? 1 : ROOM_MAX; r.map = mapOf(r.mode, map); if (r.mode === 'coop') r.vn = vn || 10;
  r.dur = process.env.FFA_SECS ? FFA_MS : Math.max(5, Math.min(30, (mins | 0) || 5)) * 60000; // FFA: 5 a 30 min
  r.bp = lu ? lu.bp : null; r.bkey = lu ? lu.key : ''; if (r.mode === 'tdm' || r.mode === 'ffa') addBots(r, lu ? lu.bots : []);
  { const N = r.bp ? [r.bp.displayName] : [...new Set((lu ? lu.bots : []).filter((b) => b.q).map((b) => b.q.displayName))]; r.bn = N.length ? N.slice(0, 2).join(', ') + (N.length > 2 ? ' +' + (N.length - 2) : '') : undefined; }
  if (lu && lu.bad) toast(c, 'Um dos bots escolhidos já não existe: entrou um automático.', 1);
  rooms.set(r.id, r); L.info(rc(r), `＋ ${c.name} criou a sala "${r.name}" (${MODE_NAME[r.mode]}${r.mode === 'coop' ? ' ' + r.vn + ' vagas' : ''}${r.mode === 'tdm' || r.mode === 'comp' ? ' ' + r.max / 2 + 'v' + r.max / 2 : ''}${nBots(r) ? ' com ' + nBots(r) + ' bots' : ''}${r.bn ? ' · bots: ' + r.bn : ''}${r.map ? ' · ' + MAP_NAME[r.map] : ''})`);
  if (r.mode === 'tdm' || r.mode === 'comp') { r.round = 0; r.wait = true; r.ts = [0, 0]; } // deathmatch e competitivo: aquecimento até a sala encher
  else if (pvp(r)) { r.round = 0; startFfa(r); }
  if (dmLike(r)) { r.ct = -1; newCt(r); }
  joinRoom(c, r, (nBots(r) && r.mode === 'tdm') || isTrain(r) ? 0 : undefined); // com bots, quem cria é sempre dos ALUNOS (os aliados escolhidos também)
}
const roomOf = (from) => { const o = from && [...clients.values()].find((x) => x.ready && x.room && x.acct === PF.keyOf(from)); return o && o.room; };
function startFfa(r) {
  r.endAt = Date.now() + r.dur; r.over = false; r.wait = false; r.round++; r.nuke = null; r.nuked = false; if (r.mode === 'tdm' || r.mode === 'comp') r.ts = [0, 0];
  for (const c of r.clients.values()) { zeroStats(c); c.mv = null; }
  if (r.bots) for (const b of r.bots.values()) zeroStats(b);
  toRoom(r, { t: 'ffaStart', left: r.dur }); roomsDirty = true; if (r.mode === 'gun') sendGr(r, {}); if (r.mode === 'pay') { payReset(r); payTick(r, 0, true); }
  if (r.mode === 'comp') compStart(r);
  L.info(rc(r), `⚔ [${r.name}] ${MODE_NAME[r.mode]}: ronda ${r.round} (${Math.round(r.dur / 60000)} min)`);
}
function board(r) { // ordena por abates, depois menos mortes, depois assistências (gun race: primeiro o nível da arma)
  const gun = r.mode === 'gun';
  return [...r.clients.values(), ...(r.bots ? r.bots.values() : [])].sort((a, b) => (gun ? b.gl - a.gl : 0) || b.fk - a.fk || a.fd - b.fd || b.fa - a.fa)
    .map((c) => [c.name, teams(r) ? TEAM_CSS[c.tm | 0] : c.color, c.fk, c.fd, c.fa, Math.round(c.fdmg), c.sf ? Math.round(100 * c.sh / c.sf) : 0, c.id, c.wins || 0, rpOf(c), c.rd, c.dev, ...(gun ? [c.gl + 1] : [])]);
}
// ---- payload (escolta): a equipa dos ALUNOS (0) empurra a aeronave-bomba pelo corredor até às sanitas; a do COMANDO (1) defende ----
// Caminho em linha reta no eixo do corredor (x = 1,825, de z 3,7 no balneário a z 16,0 em frente às cabines); igual a PAY em src/game.html.
const PL = { x: 1.825, z0: 3.7, z1: 16.0, r: 0.45, cps: [5.1, 13.1], v: 0.1, vMore: 0.03, back: 0.05, idle: 8, cpBonus: 60000 };
if (process.env.PAY_V) PL.v = +process.env.PAY_V; // testes: aeronave mais rápida
const TEAM_CSS = ['#4aa8ff', '#ff5a48'];
function payTeam(r, c) { const n = [0, 0]; for (const o of [...r.clients.values(), ...(r.bots ? r.bots.values() : [])]) if (o !== c && (o.tm === 0 || o.tm === 1)) n[o.tm]++; return n[1] < n[0] ? 1 : n[0] < n[1] ? 0 : Math.random() < 0.5 ? 0 : 1; }
function payReset(r) { r.pl = { z: PL.z0, cp: 0, st: 0, idle: 0, a: 0, d: 0, sent: 0, boom: false }; }
const plMsg = (p) => ({ t: 'pl', z: Math.round(p.z * 1000) / 1000, st: p.st, a: p.a, d: p.d, cp: p.cp, ...(p.boom ? { boom: 1 } : {}) });
function payTick(r, dt, force) { // quem está ao pé da aeronave decide: só atacantes = avança; os dois = contestada; ninguém 8 s = recua até ao último checkpoint
  const p = r.pl; if (!p || r.over || p.boom) return;
  let a = 0, d = 0;
  for (const o of r.clients.values()) if (o.s === 1 && o.hp > 0 && Number.isFinite(o.px) && Number.isFinite(o.pz) && Math.hypot(o.px - PL.x, o.pz - p.z) < PL.r) { if (o.tm === 0) a++; else if (o.tm === 1) d++; }
  let st = 0;
  if (a && d) { st = 2; p.idle = 0; }
  else if (a) { st = 1; p.idle = 0; p.z = Math.min(PL.z1, p.z + (PL.v + PL.vMore * Math.min(2, a - 1)) * dt); }
  else if ((p.idle += dt) > PL.idle) { const floor = p.cp ? PL.cps[p.cp - 1] : PL.z0; if (p.z > floor) { st = 3; p.z = Math.max(floor, p.z - PL.back * dt); } }
  while (p.cp < PL.cps.length && p.z >= PL.cps[p.cp]) { // checkpoint: mais 1 minuto no relógio
    p.cp++; r.endAt += PL.cpBonus; toRoom(r, { t: 'plCp', n: p.cp, left: Math.max(0, r.endAt - Date.now()) });
    L.info('PAY', `🚩 [${r.name}] checkpoint ${p.cp}`);
  }
  if (p.z >= PL.z1) { // chegou às sanitas: rebenta e ganham os ALUNOS
    p.boom = true; p.st = 1; toRoom(r, plMsg(p)); L.info('PAY', `💥 [${r.name}] a aeronave-bomba rebentou nas sanitas`);
    setTimeout(() => { if (rooms.get(r.id) === r && !r.over) endPay(r, 0); }, 1800); return;
  }
  const now = Date.now();
  if (force || st !== p.st || a !== p.a || d !== p.d || (st && now - p.sent > 240) || now - p.sent > 2000) { p.st = st; p.a = a; p.d = d; p.sent = now; toRoom(r, plMsg(p)); }
}
function endPay(r, tm) { // fim do payload ou do deathmatch: ganha uma equipa inteira (deathmatch empatado: tm = -1, ninguém ganha)
  r.over = true; r.overAt = Date.now(); r.nxt = null; r.nxtN = 0; for (const c of r.clients.values()) if (c.tm === tm) c.wins++;
  if (r.bots) for (const b of r.bots.values()) if (b.tm === tm) b.wins++;
  roundDone(r, tm >= 0 ? { tm } : null); pushWins(r); roomsDirty = true;
  toRoom(r, { t: 'ffaEnd', board: board(r), tw: tm, nx: NEXT_MS, of: r.clients.size, ...(r.ts ? { ts: r.ts } : {}) });
  if (r.mode === 'tdm') L.info('TDM', `★★ [${r.name}] fim do deathmatch ${r.ts[0]}-${r.ts[1]}: ${tm < 0 ? 'empate' : tm ? 'ganhou o COMANDO' : 'ganharam os ALUNOS'}`);
  else if (r.mode === 'comp') L.info('COMP', `★★ [${r.name}] fim do competitivo ${r.ts[0]}-${r.ts[1]}: ${tm ? 'ganhou o COMANDO' : 'ganharam os ALUNOS'}`);
  else L.info('PAY', `★★ [${r.name}] fim do payload: ${tm ? 'ganhou o COMANDO (defesa)' : 'ganharam os ALUNOS (ataque)'}`);
}
// nova ronda depois do quadro final: só começa quando o último jogador sair do quadro (NOVA RONDA) ou passados NEXT_MS da espera
const NEXT_MS = 15000;
function ffaNext(r) { // deathmatch e competitivo: sem a sala cheia, voltam ao aquecimento
  r.overAt = 0; r.nxt = null;
  if ((r.mode === 'tdm' || r.mode === 'comp') && r.clients.size < cap(r)) { r.over = false; r.wait = true; tdmWait(r); } else startFfa(r);
}
function nxtCheck(r) { // chamado quando alguém fica pronto ou sai da sala, e no relógio do servidor
  if (!pvp(r) || !r.over || isTrain(r)) return;
  if (!r.overAt) r.overAt = Date.now();
  const n = [...r.clients.values()].filter((c) => r.nxt && r.nxt.has(c.id)).length, left = r.overAt + NEXT_MS - Date.now();
  if (n >= r.clients.size || left <= 0) return ffaNext(r);
  if (n !== r.nxtN) { r.nxtN = n; toRoom(r, { t: 'ffaNxt', n, of: r.clients.size, left }); }
}
function tdmWait(r) { // deathmatch: quantos faltam para começar (todos na sala veem; o lobby também)
  toRoom(r, { t: 'wait', n: r.clients.size + nBots(r), max: r.max }); roomsDirty = true;
}
// ---- COMPETITIVO (Fase 3): rondas como no CS. Compra (12 s, congelados) → ronda (1:45) → fim (5 s). Ganha a ronda a equipa que abater
// a outra toda; se o tempo acabar, a que tiver mais gente viva (empate: ninguém). A partida acaba quando uma equipa chega a 7 rondas.
// O DINHEIRO e as compras vivem aqui (o cliente só pede: 'cbuy'; 'buy' é a compra de caixas do arsenal); quem morre fica de fora até à ronda seguinte e perde o que comprou.
// Preços iguais a COMP_SHOP em src/game.html.
const COMP = { buy: 12000, live: 105000, end: 5000, late: 15000, win: 7, start: 800, max: 16000, kill: 300, knife: 1500, winR: 3250, lose: [1400, 1900, 2400, 2900, 3400] };
const COMP_SHOP = { glock: 200, usp: 200, c96: 300, evo: 1300, nova: 1050, g36: 2200, ak47: 2700, hk416: 3100, hkg3: 4200, kev: 650, kevh: 1000, he: 300, fl: 200, sm: 300 };
const COMP_NADE = { he: 1, fl: 2, sm: 1 }; // granadas: máximo de cada uma
const compMsg = (r) => { const al = [0, 0]; for (const o of r.clients.values()) if (o.cAlive && (o.tm === 0 || o.tm === 1)) al[o.tm]++;
  return { t: 'cr', ph: r.cp.ph, n: r.cp.n, left: Math.max(0, r.cp.until - Date.now()), ts: r.ts, al, win: r.cp.win, ...(r.cp.why ? { why: r.cp.why } : {}) }; };
const money = (c, d) => { c.money = Math.max(0, Math.min(COMP.max, (c.money | 0) + d)); send(c, { t: 'money', v: c.money, d }); };
function compStart(r) {
  r.ts = [0, 0]; r.cp = { n: 0, ph: 'buy', until: 0, lose: [0, 0] };
  for (const c of r.clients.values()) { c.money = COMP.start; c.cn = {}; c.arm = 0; c.cAlive = false; }
  compRound(r);
}
function compRound(r) { // ronda nova: todos vivos; quem morreu na anterior perde o que tinha
  const p = r.cp; p.n++; p.ph = 'buy'; p.until = Date.now() + COMP.buy; p.win = undefined; p.why = '';
  for (const c of r.clients.values()) { if (!c.cAlive) { c.cn = {}; c.arm = 0; } c.cAlive = true; send(c, { t: 'money', v: c.money | 0, d: 0 }); }
  toRoom(r, compMsg(r)); L.info('COMP', `▶ [${r.name}] ronda ${p.n} · ${r.ts[0]}-${r.ts[1]}`);
}
function compWin(r, tm, why) {
  const p = r.cp; p.ph = 'end'; p.until = Date.now() + COMP.end; p.win = tm; p.why = why;
  if (tm >= 0) { r.ts[tm]++; p.lose[tm] = 0; }
  for (const c of r.clients.values()) {
    if (c.tm !== 0 && c.tm !== 1) continue;
    if (c.tm === tm) money(c, COMP.winR); else money(c, COMP.lose[Math.min(4, p.lose[c.tm])]); // quem perde seguidas ganha mais (até 3400)
  }
  if (tm >= 0) p.lose[1 - tm] = Math.min(4, p.lose[1 - tm] + 1);
  toRoom(r, compMsg(r)); L.info('COMP', `■ [${r.name}] ronda ${p.n}: ${tm < 0 ? 'empate' : tm ? 'ganhou o COMANDO' : 'ganharam os ALUNOS'} (${why}) · ${r.ts[0]}-${r.ts[1]}`);
}
function compTick(r, now) {
  const p = r.cp; if (!p) return;
  if (p.ph === 'buy' && now >= p.until) { p.ph = 'live'; p.until = now + COMP.live; p.liveAt = now; toRoom(r, compMsg(r)); return; }
  if (p.ph === 'live') {
    const al = compMsg(r).al, n = [0, 0]; for (const o of r.clients.values()) if (o.tm === 0 || o.tm === 1) n[o.tm]++;
    if (n[0] && n[1] && (!al[0] || !al[1])) return compWin(r, al[0] ? 0 : al[1] ? 1 : -1, 'equipa abatida');
    if (!n[0] || !n[1]) return compWin(r, n[0] ? 0 : n[1] ? 1 : -1, 'a outra equipa saiu');
    if (now >= p.until) return compWin(r, al[0] > al[1] ? 0 : al[1] > al[0] ? 1 : -1, 'tempo');
  }
  if (p.ph === 'end' && now >= p.until) {
    const w = r.ts[0] >= COMP.win ? 0 : r.ts[1] >= COMP.win ? 1 : -1;
    if (w >= 0) return endPay(r, w); // fim da partida: mesmo quadro final do deathmatch
    compRound(r);
  }
}
function compDied(r, c, k, m) {
  if (!r.cp || r.cp.ph !== 'live') return;
  c.cAlive = false; c.cn = {}; c.arm = 0;
  if (k && k !== c && !k.bot && k.tm !== c.tm) money(k, m.kn === 1 ? COMP.knife : COMP.kill); // facada: 1500
}
function compBuy(r, c, m) {
  const p = r.cp, it = String(m.it || ''), now = Date.now(), no = (why) => send(c, { t: 'bought', it, no: why, v: c.money | 0 });
  if (!p || r.over || !c.cAlive) return no('morto');
  if (!(p.ph === 'buy' || (p.ph === 'live' && now - p.liveAt < COMP.late))) return no('tempo de compra acabou');
  if (!(it in COMP_SHOP)) return no('?');
  let cost = COMP_SHOP[it];
  if (it === 'kev' && c.arm >= 1) return no('já tens colete');
  if (it === 'kevh') { if (c.arm >= 2) return no('já tens colete e capacete'); if (c.arm === 1) cost = COMP_SHOP.kevh - COMP_SHOP.kev; }
  if (COMP_NADE[it] && ((c.cn || {})[it] | 0) >= COMP_NADE[it]) return no('já tens o máximo');
  if ((c.money | 0) < cost) return no('sem dinheiro');
  c.money -= cost;
  if (it === 'kev') c.arm = 1; else if (it === 'kevh') c.arm = 2; else if (COMP_NADE[it]) { c.cn = c.cn || {}; c.cn[it] = (c.cn[it] | 0) + 1; }
  send(c, { t: 'bought', it, v: c.money });
}
// ---- KILLSTREAKS (Fase 3, só free for all, deathmatch e gun race): abates seguidos sem morrer. 3 = drone explosivo, 5 = míssil guiado pelo
// portátil, 7 = ataque do A-10, 10 = bomba nuclear (mata toda a gente da outra equipa e acaba a partida). O servidor conta os abates e
// só deixa usar o que foi ganho; o dano das explosões é calculado por cada vítima no seu PC (como o ataque aéreo do RAID).
const KS = [[3, 'uav'], [5, 'msl'], [7, 'air'], [10, 'nuke']], KS_NUKE_MS = 10000, NUKE_CS_MS = 5200, NUKE_END = 0.8;
// quanto da partida já passou (0..1): pelo relógio; no gun race (sem tempo fixo) pelo nível do líder
function matchProg(r) {
  if (r.mode === 'gun') return Math.max(0, ...[...r.clients.values()].map((c) => c.gl | 0)) / (GUN_N - 1);
  return r.dur ? Math.max(0, Math.min(1, 1 - (r.endAt - Date.now()) / r.dur)) : 1;
}
const ksMode = (r) => r.mode === 'ffa' || r.mode === 'tdm' || r.mode === 'gun';
function ksKill(r, c, k) {
  c.ks = 0;
  if (!k || k === c || k.bot || (teams(r) && k.tm === c.tm)) return;
  k.ks = (k.ks | 0) + 1; const e = KS.find((x) => x[0] === k.ks); if (!e) return send(k, { t: 'ksN', n: k.ks }); // só a contagem (HUD)
  k.ksAv = k.ksAv || {}; k.ksAv[e[1]] = (k.ksAv[e[1]] | 0) + 1;
  send(k, { t: 'ksGet', k: e[1], n: k.ks }); L.info(rc(r), `🔥 [${r.name}] ${k.name}: ${k.ks} abates seguidos (${e[1]})`);
}
function ksUse(r, c, m) {
  const k = String(m.k || ''); if (r.over || r.wait || !c.ksAv || !(c.ksAv[k] > 0) || r.nuke) return;
  c.ksAv[k]--;
  if (k === 'nuke') { // contagem de 10 s para todos; depois rebenta: cutscene igual para todos e, no fim dela, mata os adversários
    // só acaba a partida se já tiver passado 80% dela (decidido quando rebenta); antes disso o jogo continua no mapa destruído
    r.nuke = { by: c.id }; toRoom(r, { t: 'ksGo', from: c.id, k, ms: KS_NUKE_MS, end: matchProg(r) >= NUKE_END ? 1 : 0 }); L.info(rc(r), `☢ [${r.name}] ${c.name} lançou a BOMBA NUCLEAR`);
    setTimeout(() => {
      if (rooms.get(r.id) !== r || r.over || !r.nuke || r.nuke.by !== c.id || !r.clients.has(c.id)) { r.nuke = null; return; }
      const end = matchProg(r) >= NUKE_END; r.nuke = null; r.nuked = true; // a sala fica pós-nuke até à ronda seguinte (quem entra a meio também a vê)
      toRoom(r, { t: 'nukeBoom', from: c.id, end: end ? 1 : 0, cs: NUKE_CS_MS }); // cada um que não é da equipa de quem a lançou morre no seu PC no fim da cutscene (o anfitrião trata dos bots)
      L.info(rc(r), `☢ [${r.name}] a bomba rebentou (${Math.round(matchProg(r) * 100)}% da partida): ${end ? 'acaba a partida' : 'o jogo continua no mapa destruído'}`);
      if (end) setTimeout(() => { if (rooms.get(r.id) !== r || r.over) return; if (r.mode === 'tdm') endPay(r, c.tm); else endPvp(r, c); }, NUKE_CS_MS + 400);
    }, KS_NUKE_MS);
    return;
  }
  toRoom(r, { t: 'ksGo', from: c.id, k, tg: m.tg | 0 });
}
// ---- gun race ----
function sendGr(r, ev) { toRoom(r, { ...ev, t: 'gr', l: [...r.clients.values()].map((c) => [c.id, c.gl | 0]) }); } // níveis de todos + o que mudou
function gunKill(r, k, v, kn) { // k abateu v: sobe um nível; facada rouba um nível a quem morreu (como no CS)
  if (k.gl >= GUN_N - 1) { sendGr(r, { up: k.id, win: k.id }); return endPvp(r, k); } // abate final com a faca
  k.gl++; const ev = { up: k.id };
  if (kn && v.gl > 0) { v.gl--; ev.dn = v.id; }
  sendGr(r, ev);
  if (k.gl === GUN_N - 1) L.info('GUN', `🔪 [${r.name}] ${k.name} chegou à faca`);
}
function endPvp(r, wc) { // fim da ronda (relógio ou abate final do gun race): vitória para wc
  r.over = true; r.overAt = Date.now(); r.nxt = null; r.nxtN = 0; if (wc) wc.wins++;
  if (r.mode === 'ffa' && !nBots(r)) rankMatch(r); // postos: só o free for all a pé e sem bots
  roundDone(r, wc); pushWins(r); roomsDirty = true; const b = board(r); toRoom(r, { t: 'ffaEnd', board: b, nx: NEXT_MS, of: r.clients.size, ...(r.mode === 'gun' && wc && wc.gl >= GUN_N - 1 ? { win: wc.name } : {}) }); // coroa antes do quadro final
  L.info(rc(r), `★★ [${r.name}] fim do ${MODE_NAME[r.mode]}: ${wc ? 'ganhou ' + wc.name + ' (' + wc.fk + ' abates' + (r.mode === 'gun' ? ', nível ' + (wc.gl + 1) : '') + ')' : b.length ? 'sem vencedor' : 'sala vazia'}`);
}
// vitórias nesta sala: campeão(ões) = quem tem mais (pelo menos 1); empate -> todos os empatados
function champIds(r) {
  const max = Math.max(0, ...[...r.clients.values()].map((c) => c.wins || 0));
  return max > 0 ? [...r.clients.values()].filter((c) => c.wins === max).map((c) => c.id) : [];
}
function pushWins(r) {
  const champ = champIds(r), key = champ.join();
  if (key !== r.champKey && champ.length) L.info(rc(r), `👑 [${r.name}] campeão: ${champ.map((id) => r.clients.get(id).name).join(', ')}`);
  r.champKey = key;
  toRoom(r, { t: 'wins', w: [...r.clients.values()].map((c) => [c.id, c.wins || 0]), champ });
}
setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) if (dmLike(r) && !isTrain(r) && !r.chipBy && r.ctAt && now >= r.ctAt) toRoom(r, { t: 'chipType', ct: newCt(r) }); // aeronave parada: troca
  for (const r of rooms.values()) if (r.mode === 'pay' && !r.over) { payTick(r, Math.min(1, (now - (r.plT || now)) / 1000)); r.plT = now; }
  for (const r of rooms.values()) if (r.mode === 'comp' && !r.over && !r.wait) compTick(r, now); // competitivo: rondas (sem relógio da partida)
  for (const r of rooms.values()) if (pvp(r) && r.over) nxtCheck(r); // quadro final: nova ronda passados NEXT_MS
  for (const r of rooms.values()) if (pvp(r) && r.mode !== 'comp' && !isTrain(r) && !r.over && !r.wait && now >= r.endAt) {
    if (r.mode === 'pay') { if (!(r.pl && r.pl.boom)) endPay(r, 1); continue; } // tempo esgotado: a defesa aguentou
    if (r.mode === 'tdm') { endPay(r, r.ts[0] > r.ts[1] ? 0 : r.ts[1] > r.ts[0] ? 1 : -1); continue; } // mais abates da equipa
    const top = board(r)[0]; endPvp(r, top && top[2] > 0 ? r.clients.get(top[7]) : null); // vitória para quem acabou em 1.º (com abates)
  }
}, 250).unref();
// fim de um deathmatch: pontos de posto (Elo) para quem jogou a ronda. Convidados contam como adversários com 0 pontos.
function rankMatch(r) {
  const who = board(r).map((row) => r.clients.get(row[7])).filter((c) => c && c.played);
  if (who.length < 2 || !who.some((c) => c.fk > 0)) return; // precisa de 2 jogadores e de pelo menos 1 abate
  let place = 0;
  const ps = who.map((c, i) => { const p = who[i - 1]; if (i && !(p.fk === c.fk && p.fd === c.fd && p.fa === c.fa)) place = i; return { pts: c.acct ? c.rp || 0 : 0, place }; });
  RK.elo(ps).forEach((d, i) => {
    const c = who[i]; if (!c.acct) return;
    const old = c.rp || 0, rp = PF.rank(c.acct, d); if (rp == null) return;
    c.rp = rp; c.rd = rp - old;
    toRoom(r, { t: 'rank', id: c.id, rp, d: c.rd });
    const a = RK.of(old), b = RK.of(rp); RW.sync(c.acct); // posto competitivo novo: créditos (server/rewards.js)
    L.info('FFA', `🎖 [${r.name}] ${c.name}: ${c.rd >= 0 ? '+' : ''}${c.rd} → ${rp} pts (${RK.LIST[b].name}${b > a ? ', PROMOVIDO' : b < a ? ', despromovido' : ''})`);
  });
}
function joinRoom(c, r, tm) {
  if (!c.ready || !PF.view(c.acct)) return; // sem conta válida ninguém entra numa sala
  if (r === c.room) return;
  if (r.clients.size >= cap(r)) return toast(c, `A sala está cheia (${r.clients.size}/${cap(r)}).`, 1);
  unwatch(c, true); // estava a ver: passa a jogar
  if (c.room) leaveRoom(c, true);
  c.tm = teams(r) ? (tm === undefined ? payTeam(r, c) : tm) : undefined; c.px = c.pz = undefined;
  r.clients.set(c.id, c); c.room = r; c.s = 0; c.hp = 100; c.wins = 0; zeroStats(c); c.mv = null; c.awp = !!(r.awpOf && r.awpOf.k === c.acct && Date.now() - r.awpOf.at < 60000); if (c.awp) r.awpOf = null; // caiu a ligação com a AWP na mão: volta com ela
  if (r.mode === 'comp') { c.money = COMP.start; c.cn = {}; c.arm = 0; c.cAlive = !!(r.cp && r.cp.ph === 'buy'); } // competitivo: quem entra a meio da ronda espera pela seguinte
  pickHost(r);
  send(c, welcomeOf(r, c));
  toRoom(r, { t: 'join', id: c.id, name: c.name, color: c.color, o: c.outfit, rp: rpOf(c), sk: c.sk, dv: c.dev, tm: c.tm }, c);
  pushWins(r); if (r.mode === 'gun') sendGr(r, {});
  L.info(rc(r), `▶ ${c.name} entrou na sala "${r.name}" · ${r.clients.size} na sala`);
  if (r.wait) { if (r.clients.size >= cap(r)) startFfa(r); else tdmWait(r); } // deathmatch: a sala encheu, começa
  pushRooms();
}
function welcomeOf(r, c, spec) { // estado da sala para quem entra (spec: espectador)
  return { t: 'welcome', id: c.id, spec: spec ? 1 : undefined, room: r.id, roomName: r.name, host: r.hostId, mode: r.mode, map: r.map || undefined, tm: spec ? undefined : c.tm, pl: r.mode === 'pay' && r.pl ? plMsg(r.pl) : undefined, left: pvp(r) && !r.wait ? Math.max(0, r.endAt - Date.now()) : 0, over: r.over, wait: r.wait ? 1 : undefined, max: r.max, vn: r.vn, ts: r.ts, cp: r.mode === 'comp' && r.cp ? compMsg(r) : undefined, money: r.mode === 'comp' ? c.money | 0 : undefined, dk: r.dark ? 1 : undefined, nk: r.nuked ? 1 : undefined, chip: r.chipBy || 0, chipP: r.chipBy ? undefined : r.chipP || undefined, ct: dmLike(r) ? r.ct : undefined, tr: isTrain(r) ? TR.LISTS : undefined, awp: c.awp && !spec ? 1 : undefined, mk: r.mode === 'comp' ? undefined : mkOf(r), cargo: r.cargo && !r.cargo.taken ? { id: r.cargo.id, s: r.cargo.s } : null, players: [...r.clients.values()].filter((o) => o !== c).map(info).concat(r.bots ? [...r.bots.values()].map((b) => ({ ...info(b), bot: 1, ai: b.ai })) : []), bp: r.mode === 'coop' && r.bp ? { name: r.bp.displayName, ai: r.bp.params } : undefined };
}
function leaveRoom(c, quiet) {
  const r = c.room; if (!r) return;
  if (c.played && !r.over && !r.wait && !r.wonRound) styleDone(r, c); c.mv = null; // saiu a meio: o que jogou também conta
  if (c.dead && c.awp) r.awpOf = { k: c.acct, at: Date.now() };
  r.clients.delete(c.id); c.room = null; c.s = 0;
  if (r.chipBy === c.id) { r.chipBy = 0; r.chipP = null; toRoom(r, { t: 'chip', from: c.id, o: 2, ...(dmLike(r) ? { ct: newCt(r) } : {}) }); } // o avião cai com quem sai
  toRoom(r, { t: 'leave', id: c.id });
  if (!quiet) L.info(rc(r), `◀ ${c.name} saiu da sala "${r.name}" · ${r.clients.size} na sala`);
  if (!r.clients.size) { rooms.delete(r.id); L.info(rc(r), `✕ sala "${r.name}" fechada`); if (r.specs) for (const o of [...r.specs.values()]) { unwatch(o); toast(o, 'A sala que estavas a ver fechou.'); } }
  else { if (r.hostId === c.id) { r.hostId = 0; pickHost(r); } pushWins(r); if (r.wait) tdmWait(r); if (r.over) { r.nxtN = -1; nxtCheck(r); } }
  if (!c.dead) { send(c, { t: 'left' }); sendStats(c); }
  pushRooms();
}
function onMsg(c, txt) {
  TM.net.msgIn++;
  let m; try { m = JSON.parse(txt); } catch (e) { return; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return;
  if (!c.ready) {
    if (c.busy) return;
    if (m.dev) c.dev = devOf(m);
    let a = null; // sem conta só se aceita o auto-login (hello) e o ecrã ENTRAR / CRIAR CONTA (login)
    if (m.t === 'hello') {
      if (BUILD) send(c, { t: 'ver', v: BUILD }); // um separador antigo recarrega quando estiver parado no menu
      c.vis = m.vis !== false; c.outfit = PF.validOutfit(m.o);
      a = m.token ? PF.resume(clean(m.acct), m.token) : null;
      if (!a) return send(c, { t: 'auth', msg: m.token ? 'A sessão expirou. Entra outra vez com o PIN.' : '' });
    } else if (m.t === 'login') {
      return authDone(c, PF.login(clean(m.name, 12, ''), m.pin, c.ip, c.outfit, m.create === true), 'entrou');
    } else if (m.t === 'rec') { // esqueci-me do PIN
      return authDone(c, PF.recover(whoOf(m.name), m.code, m.pin, c.ip), 'recuperou a conta');
    } else if (m.t === 'recMail') { // pedir o código por email: a resposta é sempre a mesma, haja ou não conta e email
      const a = AUTH.mail ? mailCode(PF.recAsk(whoOf(m.name), c.ip), 'rec') : { err: 'Este servidor não consegue enviar emails.' };
      return send(c, a.err ? { t: 'acctErr', msg: a.err } : { t: 'mailSent' });
    } else return;
    enter(c, a); L.info('NET', `+ ${c.name} entrou (${c.ip}) · ${clients.size} online`);
    return;
  }
  if (m.t === 'sec') return security(c, m);
  if (m.t === 'logout') {
    L.info('NET', `- ${c.name} saiu da conta`);
    PF.logout(c.acct, m.token); return signOut(c, '');
  }
  if (m.t === 'invite') return invite(c, clean(m.name, 12, ''));
  if (m.t === 'ntfy') return PF.setNtfy(c.acct, m.topic) ? toast(c, PF.ntfyOf(c.acct) ? 'Avisos no telemóvel ligados.' : 'Avisos no telemóvel desligados.') : toast(c, 'Tópico inválido: usa letras, números, - e _ (até 64).', 1);
  if (m.t === 'lb') return send(c, { t: 'lb', dev: devOf(m), list: lbList(25, devOf(m), vnOf(m), RAID_G.includes(m.g) ? m.g : ''), vn: vnOf(m), g: RAID_G.includes(m.g) ? m.g : '' }); // recordes do raid (também no menu)
  if (m.t === 'hall') return send(c, { t: 'hall', ...PF.hall() }); // Hall of Fame (aba Records)
  if (m.t === 'feats') return send(c, DY.feats()); // feitos do dia + recordes de sempre
  if (m.t === 'myBot') return myBot(c, m); // Modo Espelho: o jogador afina o seu próprio bot (e só o seu)
  if (m.t === 'prof') return sendProf(c, PF.keyOf(clean(m.name, 12, '')));
  if (m.t === 'dev') { // passou do rato para o toque, ou ao contrário
    const d = devOf(m); if (!d || d === c.dev) return;
    c.dev = d; PF.setDev(c.acct, d); usersDirty = true; if (c.room) toRoom(c.room, { t: 'dev', id: c.id, dv: d }, c); return;
  }
  if (m.t === 'prefs') { if (c.acct) PF.setPrefs(c.acct, m); return; }
  if (isTrain(c.room) && ['open', 'buy', 'sell', 'tradeNew', 'tradeAns'].includes(m.t)) return toast(c, 'Na Arena de Treino não se mexe em caixas nem em trocas.', 1);
  if (INV.handle(c, m)) return; // arsenal: caixas, equipar, vender, trocas
  if (typeof m.t === 'string' && m.t.startsWith('fb')) { // Bugs & Sugestões e opinião no fim da partida (server/feedback.js)
    if (m.t === 'fbMatch' && c.room) { m.mode = c.room.mode; m.map = c.room.map || ''; } // o modo e o mapa vêm da sala, não do cliente
    if (m.t === 'fbMatch' && isTrain(c.room)) return;
    const o = FB.handle(c.acct, PF.nameOf(c.acct) || c.name, m); if (!o) return; // o nome da conta (c.name pode ter um número a mais com 2 janelas)
    if (o.toast) toast(c, o.toast, o.bad);
    if (o.list) send(c, FB.list(c.acct));
    if (o.news || (o.list && m.t !== 'fbList')) { const n = { t: 'fbNews', at: FB.last(), ch: o.news ? undefined : 1 }; for (const x of clients.values()) if (x.ready && x !== c) send(x, n); } // quem tiver a aba aberta pede a lista outra vez
    return;
  }
  if (m.t === 'outfit') { // só a string do uniforme, e só quando muda
    const o = c.acct ? PF.anyOutfit(m.o) : PF.validOutfit(m.o); if (o === c.outfit || (c.acct && !PF.setOutfit(c.acct, o))) return; // com conta: só os uniformes que tem (setOutfit verifica)
    c.outfit = o; if (c.room) toRoom(c.room, { t: 'outfit', id: c.id, o }, c);
    return;
  }
  if (m.t === 'create') { createRoom(c, m.mode, m.mins, m.name, 0, m.map, tdmSize(m), vnOf(m), lineup(m, isMode(m.mode) ? m.mode : 'coop')); if (MIRROR[m.mirror] && isTrain(c.room) && c.room.hostId === c.id) mirrorStart(c.room, c, m.mirror); return; }
  if (m.t === 'quick') { // JOGAR: a sala desse modo onde está quem convidou, senão a que tem mais gente e lugar; se não houver, cria
    const mode = isMode(m.mode) ? m.mode : 'coop', f = roomOf(m.from), mx = mode === 'tdm' || mode === 'comp' ? 2 * tdmSize(m) : 0, map = mapOf(mode, m.map), lu = lineup(m, mode);
    const r = f && f.mode === mode && f.clients.size < cap(f) ? f : [...rooms.values()].filter((x) => x.mode === mode && (x.map || '') === map && (!mx || x.max === mx) && (mode !== 'coop' || x.vn === vnOf(m)) && !lu.own && (x.bkey || '') === lu.key && x.clients.size < cap(x)).sort((a, b) => b.clients.size - a.clients.size)[0];
    if (!r) return createRoom(c, mode, m.mins, m.name, 0, map, tdmSize(m), vnOf(m), lu);
    if (r !== c.room) joinRoom(c, r); return;
  }
  if (m.t === 'join') { // convite: se essa sala já fechou, vale a sala onde está agora quem convidou
    const r = rooms.get(m.room | 0) || roomOf(m.from);
    if (!r) return toast(c, 'Essa sala já fechou.', 1);
    if (r !== c.room) joinRoom(c, r); return;
  }
  if (m.t === 'watch') return watchRoom(c, rooms.get(m.room | 0)) || (!rooms.get(m.room | 0) && toast(c, 'Essa sala já fechou.', 1));
  if (m.t === 'leave') { if (c.watch) return unwatch(c); return leaveRoom(c); }
  if (m.t === 'cmd') return command(c, c.room, m.x); // terminal: só a Arena de Treino executa
  const r = c.room; if (!r) return; // o resto só dentro de uma sala
  m.from = c.id;
  if (m.bot != null) return botMsg(c, r, m);
  switch (m.t) {
    case 'vis': c.vis = !!m.v; pickHost(r); break;
    case 'dna': if (c.played && !r.over && !r.wait && !r.wonRound && learnOn(r)) { BP.dna(c, m.d); if (r.mode !== 'air') BD.add(c, m); if (r.mirror) mirrorTick(r, c); } break; // resumo de 10 s do estilo de quem joga (server/botProfiles.js)
    case 'st': {
      const s = m.s | 0;
      if (s !== c.s) { L.info(rc(r), `· [${r.name}] ${c.name}: ${STATE[s] || '?'}`); roomsDirty = true; } // o lobby mostra quem está a jogar
      if (s === 1 && !r.over && !r.wonRound) { c.rdev = PF.mixDev(c.played ? c.rdev : '', c.dev); if (!c.played || !c.pt0) c.pt0 = Date.now(); c.played = true; if (!pvp(r) && !r.t0) r.t0 = Date.now(); } // conta para rondas jogadas; o relógio do recorde co-op começa com o 1.º a jogar
      if (s === 1 && !r.over && !r.wait && !r.wonRound) activity(c, m); // para o bónus de sala
      c.s = s; c.hp = Math.max(0, Math.min(100, m.hp | 0)); c.px = +m.x; c.pz = +m.z; // posição: o payload vê quem está ao pé da aeronave
      if (m.f && r.mode !== 'air' && r.chipBy !== c.id) delete m.f; // dogfight: todos voam // só o piloto (pilotId) manda a posição do Chipmunk
      c.fly = s === 1 && !!m.f; const cr = s === 1 && !c.fly && (m.cr === 1 || m.cr === 2) ? m.cr : 0;
      if (cr !== c.cr) { c.cr0 = c.cr; c.cr = cr; c.crAt = Date.now(); }
      if (s === 1) SOL.seen(c, m, STANCE_H[cr], c.fly && Array.isArray(m.f) ? m.f : null); else c.trail = null; // morto ou no menu: o rasto recomeça onde renascer
      wingSt(r, c, m, s); if (r.mode === 'comp' && s === 1 && c.arm) m.ar = c.arm; else delete m.ar; // asas abertas e colete comprado: o servidor confirma
      if (m.aw && !c.awp && r.mode !== 'gun') delete m.aw; // AWP na mão: só quem a apanhou
      if (s === 1 && !c.fly && !r.over && !r.wait && !r.wonRound && learnOn(r)) BP.sample(c, m); else BP.pause(c);
      if (m.sf != null) { if (!pvp(r) || !r.over) { c.sf = Math.max(0, m.sf | 0); c.sh = Math.min(c.sf, Math.max(0, m.sh | 0)); } delete m.sf; delete m.sh; }
      toRoom(r, m, c); break;
    }
    case 'snap': if (c.id === r.hostId) toRoom(r, m, c); break;
    case 'ev': {
      if (HOST_EVENTS.has(m.e) && c.id !== r.hostId) return;
      if (m.e === 'died') died(r, c, m);
      if (m.e === 'feed' && !isTrain(r) && typeof m.txt === 'string' && m.txt.includes(' eliminou ')) {
        const k = [...r.clients.values()].find((o) => m.txt.startsWith(o.name + ' ')); if (k) { k.kills++; career(k, { totalKills: 1 }); }
      }
      if (m.e === 'win' && !r.wonRound && !pvp(r)) { // uma vitória por ronda
        const ok = m.ok === 1; r.wonRound = true; if (ok) for (const o of r.clients.values()) if (o.played) o.wins++;
        const w = ok ? r.vn : Math.max(0, Math.min(r.vn - 1, m.w | 0)); // vagas limpas (o anfitrião conta)
        L.info('COOP', `★★ [${r.name}] raid ${r.round}: ${ok ? 'RAID COMPLETO' : 'derrota (equipa abatida)'} · ${w}/${r.vn} vagas · ${r.clients.size} jogadores`);
        const recs = r.bp ? [] : coopRecords(r, w); if (r.bp && w > 0) for (const o of r.clients.values()) if (o.played) toast(o, 'Raid com bots escolhidos: não conta para os recordes.'); // conta para os recordes a partir de 1 vaga limpa
        roundDone(r, ok ? 'team' : null); toRoom(r, m, c); pushWins(r);
        for (const [o, msg] of recs) if (!o.dead) send(o, msg);
        break;
      }
      if (m.e === 'win') return;
      if (m.e === 'cargo') r.cargo = { id: m.id | 0, s: m.s | 0, taken: false }; // caixa do C-130: o primeiro a chegar fica com a AWP
      if (m.e === 'reset') { r.round++; r.wonRound = false; r.cargo = null; r.t0 = 0; for (const o of r.clients.values()) o.played = false; L.info('COOP', `↻ [${r.name}] ronda ${r.round} começou`); }
      toRoom(r, m, c); break;
    }
    case 'hit': case 'reset': { const h = r.clients.get(r.hostId); if (h && h !== c) send(h, m); break; } // só para o anfitrião
    case 'took': { // o atingido confirma o dano que levou (estatísticas)
      const a = who(r, m.by), d = +m.d;
      if (pvp(r) && !r.over && !r.wait && a && a !== c && d > 0 && d <= 100) { a.fdmg += d; career(a, { totalDamage: d }); } // até 100: tiro de AWP
      break;
    }
    case 'board': // TAB: quadro ao vivo (co-op: abates/mortes/precisão)
      send(c, { t: 'board', board: pvp(r) ? board(r) : [...r.clients.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
        .map((o) => [o.name, o.color, o.kills, o.deaths, 0, 0, o.sf ? Math.round(100 * o.sh / o.sf) : 0, o.id, o.wins || 0, rpOf(o), null, o.dev]) }); break;
    case 'mk': { // tocou num medkit (slot i, geração g): o primeiro fica com ele; quem chegou tarde recebe o estado certo
      if (r.mode === 'comp') break; // competitivo: sem medkits
      const i = m.i | 0, g = m.g | 0, k = mkOf(r);
      if (i < 0 || i >= 16 || c.s !== 1) break;
      if ((k.g[i] | 0) === g) { k.g[i] = g + 1; toRoom(r, { t: 'mkT', i, g: g + 1, by: c.id }); } else send(c, { t: 'mkS', s: k.s, g: k.g });
      break;
    }
    case 'cargoTake': // tocou na caixa do C-130
      if (r.cargo && !r.cargo.taken && (m.id | 0) === r.cargo.id) {
        r.cargo.taken = true; c.awp = true; toRoom(r, { t: 'cargoTaken', id: r.cargo.id, by: c.id });
        L.info(rc(r), `🎯 [${r.name}] ${c.name} apanhou a AWP`);
      }
      break;
    case 'chip': { // Chipmunk: um piloto de cada vez por sala (co-op, free for all e deathmatch); o servidor decide
      if (r.mode === 'comp') break; // competitivo: sem aeronaves
      const o = m.o | 0;
      if (o === 1) { if (r.chipBy && r.chipBy !== c.id && r.clients.has(r.chipBy)) break; r.chipBy = c.id; }
      else if (r.chipBy === c.id) r.chipBy = 0; else break;
      const p = Array.isArray(m.p) ? m.p.slice(0, 4).map((v) => +v || 0) : undefined;
      const lost = o !== 1 && !(o === 0 && p); // abatido: a próxima aeronave é outra
      r.chipP = o === 0 && p ? p : null; // parada onde o piloto a deixou: quem entrar depois vê-a lá
      toRoom(r, { t: 'chip', from: c.id, o: o === 1 ? 1 : o === 0 && p ? 0 : 2, p, ...(lost && dmLike(r) ? { ct: newCt(r) } : {}) }); break;
    }
    case 'light': { // tiro no interruptor do quarto: luz da sala inteira, no máximo uma troca a cada 4 s
      const now = Date.now(); if (c.s !== 1 || r.mode === 'air' || r.map || now - (r.lightAt || 0) < LIGHT_MS) break;
      r.lightAt = now; r.dark = !r.dark; toRoom(r, { t: 'light', on: r.dark ? 0 : 1, by: c.name });
      L.info(rc(r), `💡 [${r.name}] ${c.name} ${r.dark ? 'apagou' : 'acendeu'} a luz`); break;
    }
    case 'cbuy': if (r.mode === 'comp') compBuy(r, c, m); break; // competitivo: compra validada aqui (dinheiro do servidor)
    case 'nade': { // competitivo: granada atirada; só se a compraste e ainda a tens, com a ronda a decorrer
      const k = String(m.k || ''), ok = (a) => Array.isArray(a) && a.length === 3 && a.every((x) => Number.isFinite(+x) && Math.abs(+x) < 100);
      if (r.mode !== 'comp' || !r.cp || r.cp.ph !== 'live' || !c.cAlive || !COMP_NADE[k] || !((c.cn || {})[k] > 0) || !ok(m.p) || !ok(m.v)) break;
      c.cn[k]--; toRoom(r, { t: 'nade', from: c.id, k, p: m.p.map(Number), v: m.v.map(Number) }, c); break;
    }
    case 'chat': chat(c, r, m.x); break;
    case 'ksUse': if (ksMode(r)) ksUse(r, c, m); break; // killstreak ganha: o servidor confirma e avisa a sala
    case 'ffaNew': if (pvp(r) && r.over) { (r.nxt || (r.nxt = new Set())).add(c.id); nxtCheck(r); } break; // pronto para a ronda seguinte (começa quando todos estiverem prontos ou ao fim de NEXT_MS)
    case 'kc': { // killcam com o POV real (18/12): quem matou manda à vítima os ~4 s que viu (≈ 70 frames de números, < 16 KB).
      // Só passa para essa vítima, se o servidor a registou morta por este jogador há menos de 5 s, e só uma vez por morte.
      const t = r.clients.get(m.to | 0);
      if (!pvp(r) || !t || t === c || t.bot || t.kcBy !== c.id || Date.now() - t.kcAt > 5000 || !Array.isArray(m.f) || m.f.length > 120) break;
      t.kcBy = 0; send(t, { t: 'kc', from: c.id, f: m.f });
      break;
    }
    case 'rtc': { // signaling de voz (offer/answer/ice) só para um jogador da mesma sala; o áudio vai direto P2P
      const t = r.clients.get(m.to | 0);
      if (t && t !== c && m.d && typeof m.d === 'object') { send(t, { t: 'rtc', from: c.id, d: m.d }); if (m.d.type === 'offer') L.info('VOICE', `[${r.name}] ${c.name} → ${t.name}: chamada de voz P2P`); }
      break;
    }
    case 'vo': { // reserva de voz quando o P2P falha (NAT): só para jogadores da mesma sala
      if (typeof m.d !== 'string' || m.d.length > 4000 || !Array.isArray(m.to)) break;
      if (!c.voLog) { c.voLog = true; L.warn('VOICE', `[${r.name}] ${c.name}: P2P falhou, voz pelo servidor`); }
      const f = frame(Buffer.from(JSON.stringify({ t: 'vo', from: c.id, d: m.d })));
      for (const id of m.to.slice(0, 16)) { const t = r.clients.get(id | 0); if (t && t !== c) write(t, f); }
      break;
    }
    case 'pvp': { // tiro num jogador: só para esse jogador
      const t = who(r, m.to), d = +m.d;
      if (t && !m.k && !t.fly && !hitOk(t, m.y, m.kn ? 0.02 : 0.002)) break; // tiro/facada por cima de quem está agachado ou deitado
      if (t && t !== c && pvp(r) && !covOk(r, c, t, m.k ? m.o || 0 : null)) break; // o alvo está tapado por uma parede ou um móvel
      if (m.aw && !c.awp && r.mode !== 'gun') break; // AWP: só quem a apanhou na caixa (no gun race vem com o nível)
      if (flying(c) || flying(t)) break; // de asas abertas não se leva dano, e também não se dá
      if (t && teams(r) && t.tm === c.tm) break; // payload e deathmatch: sem fogo amigo
      if (t && t !== c && pvp(r) && !r.over && !r.wait && d > 0 && !m.k && !m.kn && !m.sw && !c.fly && learnOn(r)) { BP.hit(c, t, m.head === 1 || m.head === true); if (r.mirror) { c.mhn = (c.mhn | 0) + 1; if (m.head) c.mhh = (c.mhh | 0) + 1; } }
      if (r.mode === 'comp' && !r.wait && (!r.cp || r.cp.ph !== 'live' || !c.cAlive)) break; // (no aquecimento luta-se à vontade) // competitivo: só se luta com a ronda a decorrer
      if (t && t.bot) { const h = r.clients.get(r.hostId), d2 = Math.min(+m.d || 0, m.aw || m.kn || m.sw || m.head ? 100 : m.k ? 50 : 40); if (h && pvp(r) && d2 > 0) send(h, { t: 'pvp', from: c.id, to: t.id, d: d2, head: m.head ? 1 : 0, aw: m.aw ? 1 : 0, k: m.k ? 1 : 0, kn: m.kn ? 1 : 0, sw: m.sw ? 1 : 0 }); break; } // tiro num bot: vai para quem o simula
      if (pvp(r) && t && t !== c && d > 0 && d <= (m.aw || m.kn || m.sw || m.head ? 100 : m.k ? 50 : 40)) send(t, { t: 'pvp', from: c.id, d, head: m.head ? 1 : 0, aw: m.aw ? 1 : 0, k: m.k ? 1 : 0, kn: m.kn ? 1 : 0, sw: m.sw ? 1 : 0 }); // AWP, facada nas costas e espada: até 100; k: míssil/rocket; balas: até 40 (C96 na cabeça: 38)
      break;
    }
  }
}
// ASAS (Lendárias, só das caixas): a voar não se leva dano. Só conta para quem as tem equipadas e enquanto houver depósito, medido aqui
const WG_MAX = SK.WING.max + 0.6; // folga para a rede
const flying = (c) => !!c && c.wg && Date.now() - c.wgAt < 800; // sem notícias há mais de 0,8 s: já não conta
function wingSt(r, c, m, s) {
  const now = Date.now(), dt = Math.min(2, Math.max(0, now - (c.wgT || now)) / 1000); c.wgT = now; if (c.wf == null) c.wf = WG_MAX;
  c.wf = Math.max(0, Math.min(WG_MAX, c.wf + (c.wg ? -dt : dt * SK.WING.refill * 1.05)));
  const ok = m.wg === 1 && s === 1 && !c.fly && r.mode !== 'comp' && r.mode !== 'air' && (isTrain(r) || (c.sk && c.sk.wings)) && c.wf > (c.wg ? 0 : SK.WING.min * 0.8);
  if (ok) { c.wg = true; c.wgAt = now; } else { c.wg = false; delete m.wg; }
}
function died(r, c, m) { // c (jogador ou bot do deathmatch) foi abatido por m.kp (jogador ou bot)
  const tr = isTrain(r); c.awp = false; c.wg = false; c.wf = WG_MAX; if (!tr) c.deaths++;
  const k = who(r, m.kp); if (k && k !== c && !tr) k.kills++;
  c.kcBy = k && k !== c && !k.bot ? k.id : 0; c.kcAt = Date.now(); // killcam: só quem te matou te pode mandar o clip, e só agora
  if (r.mode === 'comp') compDied(r, c, k, m);
  if (ksMode(r) && !r.over && !r.wait) ksKill(r, c, k);
  if (pvp(r) && !r.over && !r.wait) { // deathmatch em aquecimento: não conta
    c.fd++; career(c, { totalDeaths: 1 }); if (k && k !== c) { k.fk++; if (!k.bot && learnOn(r)) BP.kill(k, c); career(k, { totalKills: 1 }); }
    if (r.mode === 'tdm' && k && k !== c && k.tm !== c.tm && (k.tm === 0 || k.tm === 1)) { r.ts[k.tm]++; toRoom(r, { t: 'ts', ts: r.ts }); } // ponto para a equipa
    if (r.mode === 'gun' && k && k !== c) gunKill(r, k, c, m.kn === 1);
    if (Array.isArray(m.as)) for (const id of new Set(m.as.slice(0, 8))) { const a = who(r, id); if (a && a !== c && a !== k) { a.fa++; career(a, { totalAssists: 1 }); } }
  } else if (!pvp(r)) career(c, { totalDeaths: 1 });
  L.info(rc(r), `✝ [${r.name}] ${c.name} foi abatido ${por(m.by)}`);
  if (r.mirror === 'duel' && k && k !== c && pvp(r)) mirrorKill(r);
}
// ---- terminal (Arena de Treino) e chat (todos os outros modos online) ----
// ---- perfil público (lista JOGADORES): carreira, hoje, arsenal e a versão bot; o próprio vê também o Modo Espelho (afinação, aprender, semelhança) ----
function sendProf(c, key) {
  const v = PF.pub(key); if (!v) return toast(c, 'Esse jogador já não existe.', 1);
  const sk = v.items.map((id) => SK.get(id)).filter(Boolean).sort((a, b) => b.r - a.r)[0];
  const on = [...clients.values()].find((o) => o.ready && o.acct === key);
  let bq = BP.find(botList(), 'j:' + key); if (!bq) { BP.refresh(); bq = BP.find(botList(), 'j:' + key); } // conta nova: a lista guardada ainda não a tinha
  const bot = bq ? BP.card(bq, PF.styleOf(key), PF.calOf(key)) : null; // a versão bot dele (specs, perks e precisão)
  if (bot && key === c.acct) { const D = BD.get(key); Object.assign(bot, { mine: 1, learn: BD.learns(key) ? 1 : 0, tune: BD.tuneOf(D), sim: D && D.sim ? D.sim.score : null }); }
  return send(c, { t: 'prof', ...v, bot, items: v.items.length, bestSkin: sk ? [sk.name, sk.r] : null, st: on ? (on.room ? MODE_N[on.room.mode] : 1) : 0, ...DY.of(key) });
}
function myBot(c, m) { // só mexe no bot de quem pede (c.acct): nunca recebe o nome de outra conta
  const key = c.acct; if (!key) return toast(c, 'Precisas de conta.', 1);
  const style = PF.styleOf(key), cal = PF.calOf(key);
  if (m.do === 'learn') BD.setLearn(key, m.on === 1 || m.on === true);
  else if (m.do === 'tune') { if (!BD.tune(key, String(m.k), +m.d || 0)) return; }
  else if (m.do === 'revert') { const h = BD.revert(key); if (!h || !PF.restoreStyle(key, h)) return toast(c, 'Não há versões anteriores do teu bot.', 1); toast(c, 'O teu bot voltou à versão anterior.'); L.info('SYS', `↩ ${c.name} reverteu o seu _Bot`); }
  else if (m.do === 'clear') { BD.clearCal(key, style, cal); PF.clearBotCal(key); toast(c, 'Calibração do teu bot limpa (a versão anterior ficou guardada).'); }
  else return;
  BP.refresh(); sendProf(c, key);
}
// ---- MODO ESPELHO: calibrar e testar o próprio <Nome>_Bot numa Arena de Treino só tua ----
// O resto continua isolado como no treino (sem XP, créditos, postos, K/D, recordes, caixas nem conquistas): só o estilo e o bot de quem criou a sala mudam.
// collect: Sessão de Coleta contra bots variados; a cada 60 s ativos junta o que mediu ao teu estilo (peso 0,6: learnW) e mostra a confiança no HUD.
// duel: Duelo Espelho 1v1 contra a tua cópia; cada ronda acaba aos 5 abates: compara-te com o bot, dá a semelhança e calibra-o suavemente (guarda a versão anterior).
const MIRROR = { collect: 1, duel: 1 }, MIR_COMMIT = 60, MIR_KILLS = 5;
const mirOwner = (r) => [...r.clients.values()].find((o) => o.acct === r.mOwner) || null;
const mirBot = (r) => (r.bots ? [...r.bots.values()].find((b) => !b.dum) : null);
function mirBots(r, c, list) { if (!r.bots) r.bots = new Map(); for (const [q, tm] of list) { const b = newBot(r, q, 1, tm, r.bots.size); zeroStats(b); r.bots.set(b.id, b); send(c, { t: 'join', ...info(b), bot: 1, ai: b.ai }); } }
function mirBase(r, c) { const b = mirBot(r) || {}; return { sf: c.sf | 0, sh: c.sh | 0, k: c.fk | 0, d: c.fd | 0, hn: c.mhn | 0, hh: c.mhh | 0, b: { sf: b.sf | 0, sh: b.sh | 0, hh: b.hh | 0, k: b.fk | 0, d: b.fd | 0, rt: b.rt || 0, rn: b.rn | 0 } }; }
function mirrorStart(r, c, kind) {
  if (!c.acct) return toast(c, 'O Modo Espelho precisa de conta.', 1);
  r.mirror = kind; r.mOwner = c.acct; r.name = kind === 'duel' ? 'Duelo Espelho' : 'Sessão de Coleta'; roomsDirty = true;
  const all = botList(), me = BP.find(all, 'j:' + c.acct);
  if (kind === 'duel') mirBots(r, c, [[me || BP.PRESETS[2], 1]]);
  else { const others = all.filter((b) => b.real && b.calibrated && b.id !== 'j:' + c.acct); mirBots(r, c, [[BP.PRESETS[1], 1], [BP.PRESETS[2], 1], [others.length ? others[Math.floor(Math.random() * others.length)] : BP.PRESETS[3], 1]]); }
  r.m0 = mirBase(r, c); mirrorSend(r, c, kind === 'duel' ? `Duelo Espelho: o primeiro a ${MIR_KILLS} abates fecha a ronda; no fim vês a semelhança.` : 'Sessão de Coleta: joga como costumas, com as tuas armas. A cada minuto ativo o teu bot aprende.');
  L.info('SYS', `🪞 ${c.name} abriu ${r.name}`);
}
function mirrorSend(r, c, msg) { // progresso para o HUD: confiança, rondas do clone, trechos e segundos ativos desde a última vez que juntou
  const D = BD.get(c.acct), conf = BD.confidence(PF.styleOf(c.acct), PF.calOf(c.acct), D);
  send(c, { t: 'mirror', kind: r.mirror, conf, r: D ? D.r | 0 : 0, clips: D ? (D.clips || []).length : 0, live: c.mv ? Math.round(c.mv.t) : 0, need: MIR_COMMIT, msg: msg || undefined });
}
function mirrorTick(r, c) { // a cada resumo de 10 s
  if (c.acct !== r.mOwner) return;
  if (r.mirror === 'collect' && c.mv && c.mv.t >= MIR_COMMIT && styleDone(r, c)) return mirrorSend(r, c, '+1 ronda para o teu bot.');
  mirrorSend(r, c);
}
function mirrorKill(r) {
  const c = mirOwner(r), b = mirBot(r), z = r.m0; if (!c || !b || !z) return;
  if ((c.fk | 0) - z.k >= MIR_KILLS || (b.fk | 0) - z.b.k >= MIR_KILLS) mirrorRound(r, c, b);
}
function mirrorRound(r, c, b) { // fim de uma ronda do Duelo Espelho: tu vs a tua cópia
  const z = r.m0, key = c.acct, pos = (v) => Math.max(0, v | 0);
  const me = { sf: pos(c.sf - z.sf), sh: pos(c.sh - z.sh), k: pos(c.fk - z.k), d: pos(c.fd - z.d), hn: pos((c.mhn | 0) - z.hn), hh: pos((c.mhh | 0) - z.hh) };
  const bt = { sf: pos(b.sf - z.b.sf), sh: pos(b.sh - z.b.sh), hh: pos((b.hh | 0) - z.b.hh), k: pos(b.fk - z.b.k), d: pos(b.fd - z.b.d), rt: Math.max(0, (b.rt || 0) - z.b.rt), rn: pos((b.rn | 0) - z.b.rn) };
  const rate = (a, n, min) => (n >= min ? a / n : null), sim = (a, x) => (a === null || x === null ? null : Math.max(0, 1 - Math.abs(a - x) / Math.max(a, x, 0.05)));
  const A = { acc: rate(me.sh, me.sf, 10), hs: rate(me.hh, me.hn, 4), k: me.k, d: me.d }, B = { acc: rate(bt.sh, bt.sf, 10), hs: rate(bt.hh, bt.sh, 4), k: bt.k, d: bt.d };
  const parts = [[0.4, sim(A.acc, B.acc)], [0.25, sim(A.hs, B.hs)], [0.35, (Math.min(me.k, bt.k) + 1) / (Math.max(me.k, bt.k) + 1)]].filter((p) => p[1] !== null);
  const score = Math.round(100 * parts.reduce((s, p) => s + p[0] * p[1], 0) / parts.reduce((s, p) => s + p[0], 0));
  BD.snapshot(key, PF.styleOf(key), PF.calOf(key)); // antes de mexer: a versão de agora fica para reverter
  styleDone(r, c); // o teu estilo desta ronda
  PF.botCal(key, bt, { ...(A.acc !== null ? { accuracy: A.acc } : {}), kd: 1 }); // a cópia perfeita empata contigo: K/D 1 e a tua precisão desta sessão
  BD.setSim(key, score); BP.refresh();
  r.bots.delete(b.id); send(c, { t: 'leave', id: b.id, q: 1 }); mirBots(r, c, [[BP.find(botList(), 'j:' + key) || BP.PRESETS[2], 1]]); // a cópia volta já calibrada
  r.m0 = mirBase(r, c); send(c, { t: 'mirRes', score, me: A, bot: B }); mirrorSend(r, c);
  L.info('SYS', `🪞 ${c.name}: Duelo Espelho ${me.k}-${bt.k}, semelhança ${score}%`);
}
function command(c, r, x) { // fora do treino não executa nada: só avisa quem escreveu
  const now = Date.now(); if (now - (c.cmdAt || 0) < 80) return; c.cmdAt = now;
  if (!isTrain(r)) return toast(c, 'Comandos só na Arena de Treino.', 1);
  const q = TR.parse(x, botList()), say = (msg, bad) => send(c, { t: 'cmdR', msg, bad: bad ? 1 : 0 });
  if (q.err) return say(q.err, 1);
  if (q.help) { for (const l of q.help) say(l); return; }
  if (r.mirror && q.do !== 'mybot' && q.do !== 'revert') return say('No Modo Espelho os comandos estão desligados: aqui só conta como jogas.', 1);
  if (q.do === 'mybot' || q.do === 'revert') { // o teu _Bot: versões guardadas e voltar à anterior
    if (!c.acct) return say('Precisas de conta.', 1); const I = BD.info(c.acct);
    if (q.do === 'mybot') return say(`O teu bot: ${I.r} rondas no clone profundo, ${I.clips} trechos de duelos, ${I.hist.length} versões guardadas.` + (I.hist.length ? ' /meubot reverter volta à de ' + new Date(I.hist[I.hist.length - 1][0]).toLocaleDateString('pt-PT') + '.' : ''));
    const h = BD.revert(c.acct); if (!h || !PF.restoreStyle(c.acct, h)) return say('Não há versões anteriores do teu bot.', 1);
    L.info('SYS', `↩ ${c.name} reverteu o seu _Bot para a versão de ${new Date(h.at).toISOString().slice(0, 10)}`); return say('O teu bot voltou à versão anterior (os trechos de duelos recomeçam).');
  }
  if (q.do === 'info') return send(c, { t: 'botInfo', ...BP.describe(q.q, q.q.real ? PF.styleOf(q.q.id.slice(2)) : null, solidMap(r)) });
  if (q.do === 'bot') {
    if (!r.bots) r.bots = new Map();
    if ([...r.bots.values()].filter((b) => !b.dum).length >= TR.MAX_BOTS) return say(`Já tens ${TR.MAX_BOTS} bots: usa /clear.`, 1);
    const i = [...r.bots.values()].filter((b) => b.qid === q.q.id).length + 1, b = newBot(r, q.q, i, q.tm, r.bots.size);
    zeroStats(b); r.bots.set(b.id, b); return send(c, { t: 'join', ...info(b), bot: 1, ai: b.ai });
  }
  if (q.do === 'dummy') { // boneco parado com medidor de dano: para a sala é um bot; o jogo põe-no onde está a mira. A mais do limite sai o mais antigo
    if (!r.bots) r.bots = new Map();
    const L = [...r.bots.values()].filter((b) => b.dum); if (L.length >= TR.MAX_DUMMIES) { r.bots.delete(L[0].id); send(c, { t: 'leave', id: L[0].id, q: 1 }); }
    const b = newBot(r, botList()[0], 1, 1, r.bots.size); b.name = 'BONECO'; b.dum = true; zeroStats(b); r.bots.set(b.id, b);
    return send(c, { t: 'join', ...info(b), bot: 1, dum: 1, ar: q.ar });
  }
  if (q.do === 'rem' && (q.it === 'bots' || q.it === 'dummies') && r.bots) for (const b of [...r.bots.values()]) if (!!b.dum === (q.it === 'dummies')) { r.bots.delete(b.id); send(c, { t: 'leave', id: b.id, q: 1 }); }
  if (q.do === 'clear') r.bots = null;
  if (q.do === 'plane') { if (r.chipBy) return say('Sai primeiro do avião.', 1); r.ct = q.ct; }
  if (q.do === 'gun' && q.it === 'awp') c.awp = true;
  send(c, { ...q, t: 'cmdDo' });
}
const CHAT_MAX = 120; // caracteres por mensagem; anti-spam: 1 por 0,7 s e 5 em cada 10 s
function chat(c, r, x) {
  if (isTrain(r) || typeof x !== 'string') return;
  const txt = x.slice(0, 1000).normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX); if (!txt) return; // sem HTML nem caracteres invisíveis
  if (txt[0] === '/') return toast(c, 'Comandos só na Arena de Treino.', 1);
  const now = Date.now(); c.chatT = (c.chatT || []).filter((t) => now - t < 10000);
  if (c.chatT.length >= 5 || now - (c.chatT[c.chatT.length - 1] || 0) < 700) return toast(c, 'Estás a escrever depressa demais.', 1);
  c.chatT.push(now); toRoom(r, { t: 'chat', from: c.id, name: c.name, tm: teams(r) ? c.tm : undefined, x: txt });
}
function botMsg(c, r, m) { // o anfitrião da sala fala pelos bots do deathmatch: estado, mortes, tiros e dano levado
  const b = r.bots && r.bots.get(m.bot | 0); if (!b || c.id !== r.hostId) return;
  delete m.bot; m.from = b.id;
  switch (m.t) {
    case 'st': {
      const s = m.s === 1 || m.s === 2 ? m.s : 0; b.s = s; b.hp = Math.max(0, Math.min(100, m.hp | 0)); b.px = +m.x; b.pz = +m.z;
      const cr = s === 1 && (m.cr === 1 || m.cr === 2) ? m.cr : 0; if (cr !== b.cr) { b.cr0 = b.cr; b.cr = cr; b.crAt = Date.now(); }
      if (s === 1) SOL.seen(b, m, STANCE_H[cr]); else b.trail = null;
      if (s === 1 && !r.over) b.played = true;
      const sf = Math.min(60, Math.max(0, m.sf | 0)); if (sf && pvp(r) && !r.over && !r.wait) { const sh = Math.min(sf, Math.max(0, m.sh | 0)); b.sf += sf; b.sh += sh; b.hh = (b.hh | 0) + Math.min(sh, Math.max(0, m.hh | 0)); } // tiros desde o último estado (precisão do bot)
      const rn = Math.min(10, Math.max(0, m.rn | 0)); if (rn && pvp(r) && !r.over && !r.wait) { b.rt = (b.rt || 0) + Math.min(3000 * rn, Math.max(0, +m.rt || 0)); b.rn = (b.rn | 0) + rn; } delete m.rt; delete m.rn; // tempo até ao 1.º tiro do bot (ms)
      delete m.sf; delete m.sh; delete m.hh; if (!cr) delete m.cr; toRoom(r, m, c); break;
    }
    case 'ev': if (m.e === 'died') { died(r, b, m); toRoom(r, m, c); } break;
    case 'pvp': { // tiro do bot num jogador (nos outros bots o anfitrião aplica-o sozinho)
      const t = r.clients.get(m.to | 0), d = +m.d;
      if (t && pvp(r) && !r.over && !(teams(r) && t.tm === b.tm) && d > 0 && d <= (m.head || m.kn ? 100 : 40) && (t.fly || hitOk(t, m.y, m.kn ? 0.02 : 0.002)) && covOk(r, b, t)) send(t, { t: 'pvp', from: b.id, d, head: m.head ? 1 : 0, kn: m.kn ? 1 : 0 });
      break;
    }
    case 'took': { const a = who(r, m.by), d = +m.d; if (pvp(r) && !r.over && !r.wait && a && a !== b && d > 0 && d <= 100) { a.fdmg += d; career(a, { totalDamage: d }); } break; }
  }
}
function drop(c) {
  if (c.dead) return;
  c.dead = true; c.sock.destroy();
  clients.delete(c.id);
  if (c.room) leaveRoom(c);
  unwatch(c, true);
  if (c.acct) { PF.touch(c.acct); usersDirty = true; }
  if (c.ready) L.info('NET', `- ${c.name} desligou-se · ${clients.size} online`);
}
// ping a cada 15 s; quem não responde em 45 s sai
setInterval(() => {
  const now = Date.now(), ping = frame(Buffer.alloc(0), 9);
  for (const c of clients.values()) { if (now - c.last > 45000) drop(c); else write(c, ping); }
}, 15000).unref();

server.listen(PORT, '0.0.0.0', () => {
  L.info('SYS', `Dispensa Royale a correr na porta ${PORT}. Abre num navegador:`);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || [])
    if (a.family === 'IPv4' || a.family === 4) L.info('SYS', `     http://${a.address}:${PORT}/${a.internal ? '   (só neste PC)' : ''}`);
  L.info('SYS', `   salas + carga: http://<ip>:${PORT}/status (JSON: /status.json) · monitor: deploy/monitor · Ctrl+C para parar`);
  TM.start(() => clients.size);
});
server.on('error', (e) => { L.err('SYS', e.code === 'EADDRINUSE' ? `A porta ${PORT} já está ocupada. Usa: PORT=8081 node server.js` : e.message); process.exit(1); });
const seenAll = () => { for (const c of clients.values()) if (c.acct) PF.touch(c.acct); }; // ao desligar, quem está online fica com a hora certa
process.on('SIGINT', () => { seenAll(); L.info('SYS', 'a desligar…'); for (const c of clients.values()) c.sock.destroy(); process.exit(0); });
process.on('SIGTERM', () => { seenAll(); process.exit(0); });
