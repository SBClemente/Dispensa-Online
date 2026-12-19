// Mede o nível dos bots sem jogar: node tools/botsim.js [segundos de jogo] | node tools/botsim.js cal [rondas] [segundos por ronda] (precisa do Playwright e do Chromium: npm i -D playwright; npx playwright install chromium)
// Arranca um servidor à parte (dados temporários), cria uma conta com um estilo parecido com o de um jogador forte (precisão 32 %, cabeça 25 %, K/D 2),
// abre a Arena de Treino com ?botsim e põe frente a frente, sem desenhar nada (BSIM em src/game.html):
//   A) o <Nome>_Bot dessa conta contra um «jogador de referência» (um bot que acerta 32 % dos tiros com o dano normal da arma, como uma pessoa com essa precisão);
//   B) o mesmo bot contra uma cópia de si próprio (tem de dar K/D perto de 1).
// Mostra abates, mortes, K/D, dano e precisão de cada um. Não grava nada fora da pasta temporária.
// Com «cal»: começa sem calibração e, no fim de cada ronda contra a referência, corre a calibração do servidor (BP.calibrate) e aplica os parâmetros novos,
// como acontece no jogo a seguir a cada ronda. Mostra o K/D, a precisão e o tempo até ao 1.º tiro ronda a ronda.
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const CAL = process.argv[2] === 'cal', ARGS = CAL ? process.argv.slice(3) : process.argv.slice(2), ROUNDS = CAL ? +ARGS[0] || 12 : 0;
const ROOT = path.join(__dirname, '..'), SECS = +ARGS[CAL ? 1 : 0] || (CAL ? 150 : 600), PORT = 19000 + Math.floor(Math.random() * 900);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'botsim-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REF_ACC = 0.32;
function seed() { // conta «Alvo» com o estilo de um jogador forte e já calibrada (como as contas reais)
  process.env.DATA_DIR = DIR; const BP = require(path.join(ROOT, 'server', 'botProfiles.js'));
  let ps = null; for (let i = 0; i < 6; i++) ps = BP.merge(ps, { q: { accuracy: REF_ACC, headshotRate: 0.25, reactionMs: 1300, strafeRate: 0.9, sprintRatio: 0.3, crouchRatio: 0.03, proneRatio: 0.05, peekAggression: 0.84, kd: 2, duelLateral: 0.5, duelStill: 0.3, killRange: 1.8, reloadCoverPct: 0.5 }, kills: 10, map: 'quarto', hot: [] });
  return { ps, dna: { v: 1, w: { ak47: 93, usp: 7 }, x: { recoilCtl: 0.67, counterStrafe: 0.63, lowHpPush: 0.69 }, n: { recoilCtl: 4, counterStrafe: 4, lowHpPush: 4 }, clips: [], hist: [], r: 10 } };
}
(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DIR }, stdio: 'ignore' });
  const br = await chromium.launch(), pg = await br.newPage();
  try {
    await sleep(1200);
    await pg.addInitScript(() => { const S = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { window.__ws = this; return S.call(this, d); }; });
    const url = `http://127.0.0.1:${PORT}/?botsim`, send = (o) => pg.evaluate((x) => window.__ws.send(JSON.stringify(x)), o);
    const login = async (create) => { await pg.goto(url); await sleep(1500); if (!(await pg.isVisible('#nameIn'))) return; if (create) await pg.click('#tabNew'); await pg.fill('#nameIn', 'Alvo'); await pg.fill('#pinIn', 'Botsim#2026'); await pg.click('#btnLogin'); await sleep(1500); }; // a 2.ª vez já entra sozinho
    await login(true); srv.kill(); await sleep(500);
    const J = JSON.parse(fs.readFileSync(path.join(DIR, 'profiles.json'), 'utf8')), p = J.profiles.alvo, S = seed();
    Object.assign(p.stats, { roundsPlayed: 30, totalKills: 200, totalDeaths: 100 }); p.playstyle = S.ps; if (process.env.BOTSIM_CAL) p.botCal = JSON.parse(process.env.BOTSIM_CAL); // ex.: BOTSIM_CAL='{"aim":1.5,"pace":2}'
    fs.writeFileSync(path.join(DIR, 'profiles.json'), JSON.stringify(J)); fs.writeFileSync(path.join(DIR, 'botdna.json'), JSON.stringify({ alvo: S.dna }));
    const srv2 = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DIR }, stdio: 'ignore' });
    try {
      await sleep(1200); await login(false);
      const duel = async (title, ally, refAcc) => {
        await send({ t: 'create', mode: 'training', map: 'quarto' }); await sleep(1500);
        await send({ t: 'cmd', x: '/spawn bot alvo_bot inimigo' }); await send({ t: 'cmd', x: '/spawn bot ' + ally + ' aliado' }); await sleep(1500);
        const r = await pg.evaluate(([secs, acc]) => { const B = window.BSIM, L = B.bots(); const ref = L.find((b) => b.tm === 0); if (acc) B.ref(ref.id, acc); B.reset(); B.run(secs); return L.map((b) => ({ ...b, bp: undefined, ref: b === ref && !!acc, ...(B.s[b.id] || {}) })); }, [SECS, refAcc]);
        console.log('\n' + title + ` (${SECS} s de jogo)`);
        for (const b of r) console.log(`  ${(b.name + (b.ref ? ' [referência ' + Math.round(100 * refAcc) + '%]' : '')).padEnd(34)} A ${String(b.k).padStart(3)}  M ${String(b.d).padStart(3)}  K/D ${(b.k / Math.max(1, b.d)).toFixed(2)}  dano ${Math.round(b.dmg)}  precisão ${b.sf ? Math.round(100 * b.sh / b.sf) : 0}%`);
        await send({ t: 'leave' }); await sleep(800); return r;
      };
      const calLoop = async (p, S) => { // rondas contra a referência; no fim de cada uma, a calibração do servidor com os números do bot
        for (const f of ['botProfiles.js', 'botDna.js']) delete require.cache[path.join(ROOT, 'server', f)]; // voltar a ler o botdna.json que já escrevemos
        const BP = require(path.join(ROOT, 'server', 'botProfiles.js')), prof = { key: 'alvo', name: 'Alvo', outfitId: p.outfitId, sex: p.sex, stats: p.stats, playstyle: S.ps };
        await send({ t: 'create', mode: 'training', map: 'quarto' }); await sleep(1500);
        await send({ t: 'cmd', x: '/spawn bot alvo_bot inimigo' }); await send({ t: 'cmd', x: '/spawn bot medio aliado' }); await sleep(1500);
        const ids = await pg.evaluate((acc) => { const L = window.BSIM.bots(), ref = L.find((b) => b.tm === 0), me = L.find((b) => b !== ref); window.BSIM.ref(ref.id, acc); return { me: me.id, ref: ref.id }; }, REF_ACC);
        let cal = null, tk = 0, td = 0;
        console.log(`\nCalibração: ${ROUNDS} rondas de ${SECS} s contra a referência (${Math.round(100 * REF_ACC)} %, K/D alvo ${S.ps.kd.toFixed(2)}, reação do jogador ${S.ps.reactionMs} ms)`);
        for (let i = 1; i <= ROUNDS; i++) {
          const f = await pg.evaluate(([secs, id]) => { const B = window.BSIM; B.reset(); B.run(secs); return B.s[id] || {}; }, [SECS, ids.me]);
          const g = { sf: f.sf | 0, sh: f.sh | 0, hh: f.hh | 0, k: f.k | 0, d: f.d | 0, rt: Math.round(1000 * (f.rt || 0)), rn: f.rn | 0 };
          if (i > ROUNDS - 4) { tk += g.k; td += g.d; }
          console.log(`  ronda ${String(i).padStart(2)}  A ${String(g.k).padStart(3)} M ${String(g.d).padStart(3)}  K/D ${(g.k / Math.max(1, g.d)).toFixed(2)}  precisão ${g.sf ? Math.round(100 * g.sh / g.sf) : 0}%  1.º tiro ${g.rn ? Math.round(g.rt / g.rn) : '-'} ms` + (cal ? `  (mira ${cal.aim}× ritmo ${cal.pace}× reação ${cal.rx}× cabeça ${cal.hsx || 1}×)` : '  (sem calibração)'));
          cal = BP.calibrate(cal, g, S.ps, p.stats); const c = BP.clone({ ...prof, botCal: cal });
          await pg.evaluate(([id, ai]) => window.BSIM.set(id, ai), [ids.me, { ...c.params, guns: c.guns }]);
        }
        console.log(`  últimas 4 rondas: K/D ${(tk / Math.max(1, td)).toFixed(2)} (${tk}-${td})`);
      };
      if (CAL) await calLoop(p, S); else {
        await duel('A) Alvo_Bot contra um jogador de referência', 'medio', REF_ACC);
        await duel('B) Alvo_Bot contra si próprio', 'alvo_bot', 0);
      }
    } finally { srv2.kill(); }
  } finally { await br.close(); srv.kill(); fs.rmSync(DIR, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
