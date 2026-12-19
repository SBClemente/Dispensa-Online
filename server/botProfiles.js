// «DNA de playstyle» de cada jogador e os bots <Nome>_Bot que o imitam.
// Duas fontes: o estado que o jogador já manda 10x/s (postura, corrida, escudo, sítios) e um resumo de 28 números que o jogo manda a cada 10 s
// (o que só se sabe no ecrã dele: reação, rajadas, duelos, recargas, saltos, trocas de arma, faca, movimento da mira e desvios; ver DNA em src/game.html). Só influencia o clone do próprio.
// Por sala e por jogador só há contadores em memória (c.mv); a média vai para data/profiles.json no fim da ronda (PF.playstyle).
'use strict';
const BD = require('./botDna');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;

// ---------------- medir (um jogador a pé, em jogo) ----------------
const STEP = 200, GAP = 1000, IDLE = 3, SPRINT = 0.8, LATERAL = 0.25, MIN_S = 20; // ms entre amostras · ms sem notícias · s parado · m/s a correr (a andar são 0,72; com arma pesada corre-se a 0,89) · m/s de lado · s mínimos para a ronda contar
const HOT_N = 8, HOT_W = 32, HOT_KILL = 4; // zonas favoritas por mapa · célula de 1 m = z * 32 + x · um abate vale 4 s no sítio
const fresh = () => ({ at: 0, x: 0, z: 0, yaw: 0, side: 0, idle: 0, t: 0, cr: 0, pr: 0, sp: 0, sd: 0, st: 0, hd: 0, hn: 0, hh: 0, kr: 0, kn: 0, hot: new Map(), d: null, dAt: 0 });
const heat = (S, x, z, w) => { if (x >= 0 && x < HOT_W && z >= 0 && z < 64) { const k = Math.floor(z) * HOT_W + Math.floor(x); S.hot.set(k, (S.hot.get(k) || 0) + w); } };
function sample(c, m, now = Date.now()) { // c.cr: postura já validada (0 de pé, 1 agachado, 2 deitado)
  const S = c.mv || (c.mv = fresh()), x = +m.x, z = +m.z, yaw = +m.yaw, ms = now - S.at;
  if (![x, z, yaw].every(Number.isFinite)) return;
  if (S.at && ms < STEP) return;
  const dt = ms / 1000, dx = x - S.x, dz = z - S.z, v = Math.hypot(dx, dz) / dt, still = dx === 0 && dz === 0 && yaw === S.yaw;
  const skip = !S.at || ms > GAP || v > 3; // primeira amostra, renasceu ou foi levado para outro sítio
  S.at = now; S.x = x; S.z = z; S.yaw = yaw; if (skip) { S.side = 0; return; }
  S.idle = still ? S.idle + dt : 0; if (S.idle > IDLE) return; // parado a olhar para o ar não diz nada do estilo
  S.t += dt; if (c.cr === 1) S.cr += dt; else if (c.cr === 2) S.pr += dt;
  if (v > SPRINT) S.sp += dt; if (m.sd === 1) S.sd += dt; heat(S, x, z, dt);
  const lat = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dt, side = lat > LATERAL ? 1 : lat < -LATERAL ? -1 : 0;
  if (side && S.side && side !== S.side) S.st++; if (side) S.side = side;
}
const pause = (c) => { if (c.mv) c.mv.at = 0; }; // morto, a voar ou fora do jogo
function hit(c, t, head) { // tiro aceite noutro jogador ou bot
  if (c.mv && Number.isFinite(c.px) && Number.isFinite(t.px)) { const d = Math.hypot(c.px - t.px, c.pz - t.pz); if (d < 20) { c.mv.hd += d; c.mv.hn++; if (head) c.mv.hh++; } }
}
function kill(c, t) { // abate de c em t: o sítio e a distância a que o fechou
  if (!c.mv || c.fly) return; heat(c.mv, c.px, c.pz, HOT_KILL);
  const d = t && !t.fly ? Math.hypot(c.px - t.px, c.pz - t.pz) : NaN; if (d < 20) { c.mv.kr += d; c.mv.kn++; }
}
// resumo do jogo: [ms até ao 1.º tiro, nº] [tiros, rajadas] [inversões, s de duelo] [baixou-se ao disparar, duelos] [avançou -1..1, nº] [escudo depois de dano, nº] [recargas tapado, nº]
// [saltos em duelo, saltos] [trocas de arma, s vivo] [encontros colados com facada, nº] [rad/s a virar a mira para o alvo, nº, vezes que passou do alvo]
// [s de duelo a andar de lado, parado, baixado] [desviou-se a tempo, vezes que lhe apontaram]
const DNA_MAX = [40000, 20, 400, 80, 80, 12, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 12, 20, 20, 300, 20, 20, 12, 12, 12, 20, 20], DNA_OLD = 14; // DNA_OLD: separadores ainda com o jogo anterior
function dna(c, a, now = Date.now()) {
  if (!Array.isArray(a) || (a.length !== DNA_MAX.length && a.length !== DNA_OLD) || !a.every(Number.isFinite)) return;
  const S = c.mv || (c.mv = fresh()); if (now - S.dAt < 5000) return; S.dAt = now;
  S.d = S.d || DNA_MAX.map(() => 0); a.forEach((v, i) => { S.d[i] += clamp(v, i === 8 ? -DNA_MAX[i] : 0, DNA_MAX[i]); });
}
function finish(c, o) { // fim da ronda: métricas desta ronda (só as que foram mesmo medidas), ou null se jogou pouco. o = { pvp, raid, map }
  const S = c.mv; c.mv = null; if (!S || S.t < MIN_S) return null;
  const q = { crouchRatio: S.cr / S.t, proneRatio: S.pr / S.t, sprintRatio: S.sp / S.t, strafeRate: S.st / S.t };
  if (S.hn >= 3) q.avgKillDist = S.hd / S.hn;
  if (S.hn >= 5) q.headshotRate = S.hh / S.hn;
  if (S.kn >= 2 && o.pvp) q.killRange = S.kr / S.kn;
  if (o.pvp && c.fk + c.fa >= 3) q.finishRatio = c.fk / (c.fk + c.fa); // 1 fecha os abates, 0 fica nas assistências
  if (c.sf >= 10) q.accuracy = c.sh / c.sf;
  if (o.pvp && c.fk + c.fd > 0) q.kd = c.fk / Math.max(1, c.fd); // no RAID abatem-se dezenas de bots: não serve de K/D
  const d = S.d, part = (i, min) => (d && d[i + 1] >= min ? clamp(d[i] / d[i + 1], i === 8 ? -1 : 0, 1) : undefined), put = (k, v) => { if (v !== undefined) q[k] = v; };
  if (d) {
    if (d[1] >= 2) q.reactionMs = clamp(d[0] / d[1], 100, 2000);
    if (d[3] >= 3) q.burstLen = clamp(d[2] / d[3], 1, 15);
    if (d[5] >= 5) q.strafeRate = clamp(d[4] / d[5], 0, 4); // em duelo: melhor do que a da ronda toda
    put('dropShotRate', part(6, 3)); const pk = part(8, 3); if (pk !== undefined) q.peekAggression = 0.5 + pk / 2; // 0 segura o ângulo, 1 avança
    put('reloadCoverPct', part(12, 2));
    if (d[17] && d[5] >= 5) q.duelJump = clamp(d[14] / d[5], 0, 2); // saltos por segundo em duelo
    if (d[17] && d[5] >= 5) { q.duelLateral = clamp(d[23] / d[5], 0, 1); q.duelStill = clamp(d[24] / d[5], 0, 1); q.duelLow = clamp(d[25] / d[5], 0, 1); }
    put('dodgeRate', part(26, 3)); // desvia-se quando lhe apontam, antes de levar
    if (d[17] - d[5] >= 15) q.moveJump = clamp((d[15] - d[14]) / (d[17] - d[5]), 0, 2); // e fora dele
    if (d[17] >= 20) q.swapRate = clamp(60 * d[16] / d[17], 0, 30); // trocas de arma por minuto
    put('knifeRate', part(18, 2));
    if (d[21] >= 3) { q.aimSpeed = clamp(d[20] / d[21], 0.2, 15); q.overshoot = clamp(d[22] / d[21], 0, 1); }
  }
  if (o.raid) { q.shieldRatio = S.sd / S.t; put('shieldReactive', part(10, 3)); } // só no RAID há escudo
  const tot = [...S.hot.values()].reduce((a, b) => a + b, 0);
  return { q, kills: o.pvp ? c.fk | 0 : 0, map: o.map, hot: tot ? [...S.hot].map(([k, v]) => [k, 100 * v / tot]) : [] };
}
const WEIGHT = 0.28, CAL_ROUNDS = 3, CAL_KILLS = 15; // a ronda nova pesa 28 % (as primeiras fazem média simples) · amostra mínima para «calibrado»
function merge(old, f) { // f.wt: peso da ronda (1 normal; competitivo mais, contra bots ou curta menos: learnW em server.js) · old = p.playstyle (ou nada); n = rondas de cada média (até 4), r = rondas, k = abates medidos, hot = { mapa: [[célula, peso]] }
  const s = { ...(old || {}), n: { ...((old && old.n) || {}) }, hot: { ...((old && old.hot) || {}) } };
  const fw = f.wt > 0 ? f.wt : 1; for (const k of Object.keys(f.q)) { const n = s.n[k] = Math.min(4, (s.n[k] | 0) + 1); s[k] = r3((+s[k] || 0) + (f.q[k] - (+s[k] || 0)) * clamp(Math.max(WEIGHT, 1 / n) * fw, 0.05, 1)); }
  s.r = (s.r | 0) + 1; s.k = (s.k | 0) + f.kills;
  if (f.map && f.hot.length) {
    const H = new Map((s.hot[f.map] || []).map(([k, w]) => [k, w * (1 - WEIGHT)])), w = s.hot[f.map] ? WEIGHT : 1;
    for (const [k, v] of f.hot) H.set(k, (H.get(k) || 0) + v * w);
    s.hot[f.map] = [...H].sort((a, b) => b[1] - a[1]).slice(0, HOT_N).map(([k, v]) => [k, Math.round(v)]).filter((x) => x[1] > 0);
  }
  s.archetype = archetype(s);
  return s;
}

// ---------------- classificar ----------------
function archetype(s) { // o traço que mais passa do normal; nenhum = Equilibrado
  const T = [['Sniper Deitado', (s.proneRatio || 0) / 0.15], ['Escudeiro', (s.shieldRatio || 0) / 0.25], ['Tático Agachado', (s.crouchRatio || 0) / 0.25], ['Rushador', (s.sprintRatio || 0) / 0.3 * (0.6 + 0.8 * (s.peekAggression === undefined ? 0.5 : s.peekAggression))], ['ADAD Duelista', (s.strafeRate || 0) / 0.9], ['Saltitão', (s.duelJump || 0) / 0.4], ['Faquista', (s.knifeRate || 0) / 0.5]];
  const b = T.reduce((a, x) => (x[1] > a[1] ? x : a)); return b[1] >= 1 ? b[0] : 'Equilibrado';
}
function params(s, kd) { // métricas -> como o bot joga. Velocidades nunca acima das de um jogador; o dano e a física são os do jogo
  const sk = 0.45 + 0.28 * Math.log2(Math.max(0.15, kd)), ac = s.accuracy === undefined ? sk : (s.accuracy - 0.08) / 0.35, v = (x, d) => (x === undefined ? d : x);
  const low = s.duelLow === undefined ? -1 : 1.2 * s.duelLow, pz = low < 0 ? 0 : (s.proneRatio || 0) / Math.max(0.01, (s.proneRatio || 0) + (s.crouchRatio || 0)); // baixar-se a combater manda sobre a média da ronda toda
  const k = clamp(0.6 * sk + 0.4 * clamp(ac, 0, 1), 0, 1); // k: 0 = fraco, 0,45 = médio, 1 = ás
  return { speed: r3(clamp(0.56 + 0.14 * k, 0.5, 0.72)), strafeCadence: r2(clamp(0.6 + 1.5 * v(s.strafeRate, 0.3), 0.5, 2.6)), crouchChance: r2(clamp(low < 0 ? 1.3 * v(s.crouchRatio, 0.08) : low * (1 - pz), 0, 0.8)), proneChance: r2(clamp(low < 0 ? 1.2 * v(s.proneRatio, 0) : low * pz, 0, 0.6)),
    aimSpread: r3(k < 0.45 ? 0.075 - 0.03 * k / 0.45 : 0.045 - 0.017 * (k - 0.45) / 0.55), reactionMs: Math.round(clamp(s.reactionMs === undefined ? (k < 0.45 ? 850 - 350 * k / 0.45 : 500 - 260 * (k - 0.45) / 0.55) : 0.55 * s.reactionMs, 180, 1200)), // o jogador mede-se até ao 1.º tiro (ver, virar, apontar); ao bot ainda se soma a viragem: começa em 55 % e a calibração (rx) acerta
    burst: r2(clamp(v(s.burstLen, 3 + 2 * k), 1, 10)), firePause: r2(1.5 - 0.95 * k), headshot: r2(clamp(v(s.headshotRate, 0.1), 0.02, 0.3)),
    preferredRange: r2(clamp(v(s.killRange, v(s.avgKillDist, s.proneRatio >= 0.15 ? 2.2 : s.sprintRatio >= 0.3 ? 0.9 : 1.4)), 0.6, 3)), sprintChance: r2(clamp(1.6 * v(s.sprintRatio, 0.15), 0, 0.9)),
    dropShot: r2(clamp(v(s.dropShotRate, 0.08), 0, 0.9)), peek: r2(clamp(v(s.peekAggression, 0.5), 0, 1)), reloadCover: r2(clamp(v(s.reloadCoverPct, 0.2 + 0.5 * k), 0, 1)),
    jump: r2(clamp(v(s.duelJump, 0.05), 0, 0.8)), jumpMove: r2(clamp(v(s.moveJump, 0.03), 0, 0.4)), swap: r2(clamp(v(s.swapRate, 1), 0, 8)), knife: r2(clamp(v(s.knifeRate, 0.1), 0, 0.9)),
    finish: r2(clamp(v(s.finishRatio, 0.5), 0, 1)), aimTurn: r2(clamp(v(s.aimSpeed, 3.6) / 3.6, 0.5, 1.3)), overshoot: r2(clamp(v(s.overshoot, 0.15), 0, 0.8)), still: r2(clamp(s.duelLateral === undefined ? 0.2 : s.duelStill / Math.max(0.05, s.duelStill + s.duelLateral), 0.02, 0.95)), dodge: r2(clamp(v(s.dodgeRate, 0.1 + 0.3 * k), 0, 0.9)), // 3,6 rad/s: a viragem média de um bot
    shieldUseChance: r2(clamp(v(s.shieldRatio, 0), 0, 0.9)), shieldReactive: r2(clamp(v(s.shieldReactive, 0), 0, 1)) };
}
const blend = (a, b, w) => { const o = {}; for (const k of Object.keys(a)) o[k] = r3(a[k] + (b[k] - a[k]) * w); o.reactionMs = Math.round(o.reactionMs); return o; };
const isCal = (s) => !!s && ((s.r | 0) >= CAL_ROUNDS || (s.k | 0) >= CAL_KILLS);

// ---------------- lista de bots ----------------
const botName = (n) => String(n).trim().split(/\s+/).map((w) => { const c = [...w]; return (c[0] || '').toUpperCase() + c.slice(1).join('').toLowerCase(); }).join('_') + '_Bot'; // ordePSTA -> Ordepsta_Bot
const preset = (id, name, kd, s) => ({ id, displayName: name + '_Bot', name, kdRef: kd, archetype: archetype(s), outfitId: '', gender: 'M', real: false, calibrated: true, acc: s.accuracy, conf: 1, guns: [], params: { ...params(s, kd), recoilCtl: 0.35 + 0.15 * Math.log2(kd + 1), counterStrafe: 0.2 + 0.15 * Math.log2(kd + 1), lowHpPush: 0.5, replay: 0 } });
const PRESETS = [
  preset('as', 'Ás', 4, { accuracy: 0.4, strafeRate: 0.7, crouchRatio: 0.2, sprintRatio: 0.28, avgKillDist: 1.6 }),
  preset('veterano', 'Veterano', 2, { accuracy: 0.28, strafeRate: 0.5, crouchRatio: 0.15, sprintRatio: 0.25, avgKillDist: 1.5 }),
  preset('medio', 'Médio', 1, { accuracy: 0.22, strafeRate: 0.3, crouchRatio: 0.06, sprintRatio: 0.15, avgKillDist: 1.4 }),
  preset('recruta', 'Recruta', 0.4, { accuracy: 0.12, strafeRate: 0.1, crouchRatio: 0.02, sprintRatio: 0.05, avgKillDist: 1.2 })];
const MAX_CLONES = 120, TTL = 30000;
// ---------------- calibração: o _Bot joga, mede-se e corrige-se ----------------
// O DNA diz como o jogador joga; a calibração confirma que o bot chega ao mesmo nível. Em cada ronda em que um <Nome>_Bot joga (deathmatch ou free for all)
// o anfitrião conta-lhe os tiros, os acertos e os tiros na cabeça, e o servidor os abates e as mortes. No fim, comparam-se com os do jogador real:
// acertou mais do que ele, a mira (aim) baixa; acertou menos, sobe. Ganhou mais duelos do que ele costuma, o ritmo (pace: reação e pausas entre rajadas) abranda.
// Passos de no máximo ±12 % por ronda, para uma ronda de sorte ou azar não o fazer oscilar. Fica em data/profiles.json (PF.botCal).
// Passo de cada ronda: até ±12 % perto do alvo e até ±30 % quando o bot ainda está longe (mais de 25 % de diferença), para não levar dezenas de rondas a lá chegar.
// Decide-se pela média das rondas do bot (c.acc, c.kd), não só pela última, para o ruído de uma ronda não o fazer saltar.
// A reação calibra-se pelo tempo até ao 1.º tiro, medido igual ao jogador e ao bot (rx). O K/D acerta-se pela pausa entre rajadas e pela rapidez com que a mira assenta (pace → settle).
// Se o ritmo já está no limite e o K/D continua longe, a diferença passa para a mira e depois para a reação, sem se afastarem muito das tuas.
const CAL_SHOTS = 15, CAL_DUELS = 3, CAL_STEP = 0.12, CAL_FAR = 0.3, AIM = [0.3, 4], PACE = [0.5, 4], RX = [0.25, 2];
const targetKd = (s, T) => (s && s.kd !== undefined ? s.kd : T ? T.totalKills / Math.max(1, T.totalDeaths) : undefined);
const stepOf = (x) => { const far = Math.abs(Math.log(x)) > 0.22; return clamp(x, 1 - (far ? CAL_FAR : CAL_STEP), 1 + (far ? CAL_FAR : CAL_STEP)); };
function calibrate(old, f, s, T) { // old = p.botCal; f = { sf, sh, hh, k, d, rt, rn } desta ronda do bot; s = playstyle e T = stats do jogador real. Devolve o botCal novo (ou o antigo, se a ronda não chegou)
  const acc = f.sf >= CAL_SHOTS ? clamp(f.sh / f.sf, 0, 1) : undefined, kd = f.k + f.d >= CAL_DUELS ? f.k / Math.max(1, f.d) : undefined, rt = f.rn >= 3 ? f.rt / f.rn : undefined;
  if (acc === undefined && kd === undefined && rt === undefined) return old || null;
  const c = { aim: 1, pace: 1, rx: 1, r: 0, ...(old || {}) }, w = Math.max(0.4, 1 / (c.r + 1)), ema = (a, b) => r3(a === undefined ? b : a + (b - a) * w);
  if (acc !== undefined) { c.acc = ema(c.acc, acc); if (f.sh >= 5) c.hs = ema(c.hs, clamp(f.hh / f.sh, 0, 1)); }
  if (rt !== undefined) c.rt = Math.round(c.rt === undefined ? rt : c.rt + (rt - c.rt) * w); // tempo até ao 1.º tiro, medido da mesma forma ao jogador (reactionMs) e ao bot
  if (kd !== undefined) c.kd = r3(c.kd === undefined ? kd : c.kd + (kd - c.kd) * clamp((f.k + f.d) / 60, 0.15, w)); // o K/D de uma ronda varia muito: pesa conforme o número de duelos
  const tk = targetKd(s, T), gap = tk !== undefined && c.kd !== undefined ? (tk + 0.15) / (c.kd + 0.15) : 1; // gap > 1: o bot ainda está mais fraco do que tu
  // mira e reação ficam perto das tuas (precisão entre 80 % e 150 % da tua, reação entre 50 % e 140 %); dentro disso manda o K/D. Só se puxam para as tuas quando o K/D já está certo
  const band = (v, me, lo, hi, e) => (v > me * hi ? Math.pow(me * hi / v, e) : v < me * lo ? Math.pow(me * lo / v, e) : gap > 0.87 && gap < 1.15 ? Math.pow(me / v, e / 2) : 1);
  if (acc !== undefined && s && s.accuracy !== undefined) c.aim = r3(clamp(c.aim * stepOf(band(c.acc + 0.02, s.accuracy + 0.02, 0.8, 1.5, 0.85)), AIM[0], AIM[1])); // +0,02: uma ronda a 0 % não o põe a acertar tudo
  if (c.rt !== undefined && s && s.reactionMs !== undefined) c.rx = r3(clamp(c.rx * stepOf(band(Math.max(150, c.rt), s.reactionMs, 0.5, 1.4, 0.9)), RX[0], RX[1]));
  if (kd !== undefined && tk !== undefined) {
    const x = Math.pow(gap, 0.5), p0 = c.pace; c.pace = r3(clamp(c.pace * stepOf(x), PACE[0], PACE[1]));
    const left = x * p0 / c.pace; // o ritmo bateu no limite: o resto reparte-se pela mira (até 50 % acima da tua precisão), pela reação (até 2× mais rápido do que tu) e pelos tiros na cabeça
    if (Math.abs(Math.log(left)) > 0.05) {
      const k = clamp(Math.cbrt(left), 0.92, 1.1), up = left > 1;
      if (!s || s.accuracy === undefined || c.acc === undefined || (up ? c.acc < s.accuracy * 1.5 : c.acc > s.accuracy * 0.8)) c.aim = r3(clamp(c.aim * k, AIM[0], AIM[1]));
      if (!s || s.reactionMs === undefined || c.rt === undefined || (up ? c.rt > s.reactionMs * 0.5 : c.rt < s.reactionMs * 1.4)) c.rx = r3(clamp(c.rx / k, RX[0], RX[1]));
      c.hsx = r3(clamp((c.hsx || 1) * k, 0.6, 1.6));
    }
  }
  c.r++; c.at = Date.now(); return c;
}
const withCal = (P, cal) => { if (!cal) return P; const pc = +cal.pace || 1;
  return { ...P, aimCal: r3(clamp(+cal.aim || 1, AIM[0], AIM[1])), reactionMs: Math.round(clamp(P.reactionMs * (+cal.rx || 1), 120, 1500)), firePause: r2(clamp(P.firePause / pc, 0.3, 2)), settle: r2(clamp(pc, 0.5, 4)), headshot: r2(clamp(P.headshot * (+cal.hsx || 1), 0.02, 0.6)) }; };
function clone(p) { // p = PF.players(): { key, name, outfitId, sex, stats, playstyle, botCal } (+ o clone profundo de server/botDna.js)
  const s = p.playstyle || {}, T = p.stats, career = T.totalKills / Math.max(1, T.totalDeaths), kd = s.kd !== undefined ? s.kd : career;
  const calibrated = (s.r | 0) >= CAL_ROUNDS || (s.k | 0) >= CAL_KILLS, w = calibrated ? 1 : Math.max((s.r | 0) / CAL_ROUNDS, (s.k | 0) / CAL_KILLS);
  const base = T.roundsPlayed < 3 || T.totalKills + T.totalDeaths < 10 ? PRESETS[2] : PRESETS.reduce((a, b) => (Math.abs(Math.log(b.kdRef / Math.max(0.1, career))) < Math.abs(Math.log(a.kdRef / Math.max(0.1, career))) ? b : a)); // em calibração: parte do nível mais parecido com a carreira
  return { id: 'j:' + p.key, displayName: botName(p.name), name: p.name, kdRef: r2(kd), archetype: calibrated ? archetype(s) : 'Em calibração', outfitId: p.outfitId, gender: p.sex === 'F' ? 'F' : 'M', real: true, calibrated, rounds: s.r | 0,
    acc: p.botCal && p.botCal.acc !== undefined ? p.botCal.acc : s.accuracy, ...deep(p.key, s, p.botCal, withCal(blend(base.params, params(s, Math.min(kd, 8)), w), p.botCal)) }; // acc: precisão do bot (medida em jogo; antes disso, a do jogador)
}
function deep(key, s, cal, P) { // clone profundo: confiança da amostra, armas preferidas e hábitos extra (recuo, counter-strafe, pouca vida). Os trechos só vão ao criar o bot (newBot)
  const D = BD.get(key), conf = BD.confidence(s, cal, D), A = BD.ai(D, conf), t = BD.tuneOf(D); // t: afinação que o próprio jogador escolheu no Modo Espelho (-3..3)
  const Q = { ...P, recoilCtl: A.recoilCtl, counterStrafe: A.counterStrafe, lowHpPush: A.lowHpPush, replay: A.replay };
  if (t.aim) Q.aimCal = r3(clamp((Q.aimCal || 1) * (1 + 0.08 * t.aim), AIM[0], AIM[1]));
  if (t.react) Q.reactionMs = Math.round(clamp(Q.reactionMs * (1 - 0.08 * t.react), 150, 1500));
  if (t.aggr) { Q.peek = r2(clamp(Q.peek + 0.1 * t.aggr, 0, 1)); Q.sprintChance = r2(clamp(Q.sprintChance + 0.08 * t.aggr, 0, 0.9)); Q.lowHpPush = r2(clamp(Q.lowHpPush + 0.1 * t.aggr, 0, 1)); Q.reloadCover = r2(clamp(Q.reloadCover - 0.08 * t.aggr, 0, 1)); }
  return { conf, guns: A.guns, params: Q };
}
let cache = null, at = 0;
function list(players) { // calibrados por K/D, depois os que estão em calibração. players: função, só chamada quando a lista guardada passa de 30 s
  if (!cache || Date.now() - at > TTL) {
    const C = players().filter((p) => p.stats).sort((a, b) => b.stats.roundsPlayed - a.stats.roundsPlayed).slice(0, MAX_CLONES).map(clone);
    for (const b of [...C, ...PRESETS]) { b.perks = perks(b.params).slice(0, 3); b.confTxt = BD.confTxt(b.conf || 0); } // para os seletores de bot
    cache = [...C, ...PRESETS].sort((a, b) => b.calibrated - a.calibrated || b.kdRef - a.kdRef); at = Date.now();
  }
  return cache;
}
const refresh = () => { cache = null; }; // o jogador mexeu no seu bot (Modo Espelho): a lista volta a ser calculada
const find = (L, id) => (typeof id === 'string' && id && L.find((b) => b.id === id)) || null;
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);
function mixed(L, n, used = []) { // Automático: n bots calibrados espalhados pela escala de K/D (um ao calhas de cada fatia), sem repetir antes de esgotar
  const out = []; let P = L.filter((b) => b.calibrated && !used.includes(b));
  while (out.length < n) {
    if (!P.length) P = L.filter((b) => b.calibrated);
    const k = Math.min(n - out.length, P.length), pick = []; for (let i = 0; i < k; i++) { const a = Math.floor(i * P.length / k), b = Math.floor((i + 1) * P.length / k); pick.push(P[a + Math.floor(Math.random() * (b - a))]); }
    out.push(...pick); P = [];
  }
  return shuffle(out);
}
const hotOf = (ps, map) => (ps && ps.hot && ps.hot[map] || []).map(([k, w]) => [k % HOT_W + 0.5, Math.floor(k / HOT_W) + 0.5, w]); // zonas favoritas neste mapa: [x, z, peso]
// ---------------- /bot <nome> (Arena de Treino): de onde vem cada valor ----------------
const PC = (v) => Math.round(v * 100) + '%', N1 = (v) => String(Math.round(v * 100) / 100).replace('.', ','), U = (u) => (v) => N1(v) + u;
// [grupo, nome, valor do bot (params), medidas de onde sai (a primeira que existir), como se lê a medida, como se lê o valor do bot]
const ROWS = [
  ['Pontaria', 'Dispersão da mira', 'aimSpread', ['accuracy', 'kd'], (v, k) => (k === 'kd' ? 'K/D ' + N1(v) : PC(v) + ' certeiros'), (v) => String(v).replace('.', ',')], ['Pontaria', 'Tiros na cabeça', 'headshot', ['headshotRate'], PC, PC],
  ['Pontaria', 'Viragem da mira', 'aimTurn', ['aimSpeed'], U(' rad/s'), U('×')], ['Pontaria', 'Passa do alvo', 'overshoot', ['overshoot'], PC, PC],
  ['Tiro', 'Reação', 'reactionMs', ['reactionMs'], (v) => Math.round(v) + ' ms', (v) => v + ' ms'], ['Tiro', 'Balas por rajada', 'burst', ['burstLen'], N1, N1], ['Tiro', 'Pausa entre rajadas', 'firePause', ['kd'], U(' K/D'), U(' s')],
  ['Movimento', 'Velocidade', 'speed', ['kd'], U(' K/D'), U(' m/s')], ['Movimento', 'Troca de lado', 'strafeCadence', ['strafeRate'], U('/s'), U('/s')], ['Movimento', 'Parado em duelo', 'still', ['duelStill'], PC, PC],
  ['Movimento', 'Corre', 'sprintChance', ['sprintRatio'], PC, PC], ['Movimento', 'Salta em duelo', 'jump', ['duelJump'], U('/s'), U('/s')], ['Movimento', 'Salta a andar', 'jumpMove', ['moveJump'], U('/s'), U('/s')], ['Movimento', 'Desvia-se', 'dodge', ['dodgeRate'], PC, PC],
  ['Postura', 'Agachado', 'crouchChance', ['duelLow', 'crouchRatio'], PC, PC], ['Postura', 'Deitado', 'proneChance', ['proneRatio'], PC, PC], ['Postura', 'Baixa-se ao disparar', 'dropShot', ['dropShotRate'], PC, PC],
  ['Tática', 'Distância preferida', 'preferredRange', ['killRange', 'avgKillDist'], U(' m'), U(' m')], ['Tática', 'Avança (0% segura)', 'peek', ['peekAggression'], PC, PC], ['Tática', 'Recarrega tapado', 'reloadCover', ['reloadCoverPct'], PC, PC],
  ['Tática', 'Fecha os abates', 'finish', ['finishRatio'], PC, PC], ['Tática', 'Troca de arma', 'swap', ['swapRate'], U('/min'), U('/min')], ['Tática', 'Faca ao perto', 'knife', ['knifeRate'], PC, PC],
  ['Escudo (RAID)', 'Usa o escudo', 'shieldUseChance', ['shieldRatio'], PC, PC], ['Escudo (RAID)', 'Levanta-o com dano', 'shieldReactive', ['shieldReactive'], PC, PC]];
function describe(b, s, map) { // b: entrada da lista; s: playstyle da conta (os níveis base não têm). Linha: [grupo, nome, medido ou '', valor do bot, rondas que contaram]
  s = s || {}; const n = s.n || {}, r = s.r | 0, k = s.k | 0, of = (p) => s[p] !== undefined && n[p] > 0;
  return { name: b.displayName, arch: b.archetype, acc: b.acc === undefined ? null : b.acc, real: b.real ? 1 : 0, cal: b.calibrated ? 1 : 0, kd: b.kdRef, r, k, w: Math.round(100 * (!b.real ? 0 : b.calibrated ? 1 : Math.min(1, Math.max(r / CAL_ROUNDS, k / CAL_KILLS)))), need: [CAL_ROUNDS, CAL_KILLS],
    rows: ROWS.map(([g, t, p, M, fm, fb]) => { const m = M.find(of); return [g, t, m ? fm(s[m], m) : '', fb(b.params[p]), m ? n[m] : 0]; }), hot: hotOf(s, map).slice(0, 3) };
}
// ---------------- página Jogadores: a versão bot de cada um ----------------
// perks: os traços em que o bot sai do normal (o mesmo valor que ele usa em jogo). [ícone, nome, o que faz, quando]
const PERKS = [
  ['⚡', 'Reflexos', 'reage em menos de 1/3 de segundo', (p) => p.reactionMs <= 330], ['🎯', 'Cabeceiro', 'procura a cabeça', (p) => p.headshot >= 0.18],
  ['🧊', 'Mão firme', 'mira que assenta depressa', (p) => p.aimSpread <= 0.034], ['🔫', 'Gatilho leve', 'rajadas longas', (p) => p.burst >= 6],
  ['↔', 'ADAD', 'troca de lado sem parar', (p) => p.strafeCadence >= 1.6 && p.still < 0.35], ['🏃', 'Rushador', 'corre e avança para o duelo', (p) => p.sprintChance >= 0.45 && p.peek >= 0.6],
  ['🏕', 'Paciente', 'segura o ângulo e espera', (p) => p.peek <= 0.3 && p.still >= 0.5], ['🐇', 'Saltitão', 'salta a meio do duelo', (p) => p.jump >= 0.3],
  ['🐍', 'Rasteiro', 'baixa-se ou deita-se a disparar', (p) => p.proneChance >= 0.25 || p.dropShot >= 0.4], ['💨', 'Esquivo', 'sai da mira antes de levar', (p) => p.dodge >= 0.5],
  ['🔪', 'Faquista', 'colado a ti, puxa da faca', (p) => p.knife >= 0.45], ['🪓', 'Finalizador', 'não larga quem está ferido', (p) => p.finish >= 0.7],
  ['🔭', 'Longe', 'prefere lutar à distância', (p) => p.preferredRange >= 2.2], ['🧱', 'Recarrega tapado', 'procura abrigo para recarregar', (p) => p.reloadCover >= 0.65],
  ['🔄', 'Troca rápida', 'muda de arma em vez de recarregar', (p) => p.swap >= 3], ['🛡', 'Escudeiro', 'escudo sempre à mão (RAID)', (p) => p.shieldUseChance >= 0.3],
  ['🎚', 'Controla o recuo', 'acerta até ao fim da rajada', (p) => p.recoilCtl >= 0.8], ['⏸', 'Counter-strafe', 'para antes de disparar', (p) => p.counterStrafe >= 0.65],
  ['🩸', 'Kamikaze', 'com pouca vida, vai para cima', (p) => p.lowHpPush >= 0.72], ['🐢', 'Recua ferido', 'com pouca vida, procura abrigo', (p) => p.lowHpPush <= 0.28]];
const perks = (P) => PERKS.filter((x) => x[3](P)).slice(0, 8).map(([i, n, d]) => [i, n, d]);
// specs: o essencial do que o bot usa. [nome, valor]
const SPECS = [['Reação', (p) => p.reactionMs + ' ms'], ['Tiros na cabeça', (p) => PC(p.headshot)], ['Balas por rajada', (p) => String(Math.round(p.burst * 10) / 10).replace('.', ',')], ['Velocidade', (p) => N1(p.speed) + ' m/s'],
  ['Distância preferida', (p) => N1(p.preferredRange) + ' m'], ['Corre', (p) => PC(p.sprintChance)], ['Avança', (p) => PC(p.peek)], ['Agachado / deitado', (p) => PC(p.crouchChance) + ' / ' + PC(p.proneChance)],
  ['Controlo do recuo', (p) => PC(Math.min(1, p.recoilCtl))], ['Para antes de disparar', (p) => PC(p.counterStrafe)], ['Com pouca vida avança', (p) => PC(p.lowHpPush)]];
function card(b, s, cal) { // b: entrada da lista (clone); s: playstyle; cal: botCal. Tudo o que o perfil mostra do <Nome>_Bot
  s = s || {}; const P = b.params, c = cal || {};
  return { name: b.displayName, arch: b.archetype, cal: b.calibrated ? 1 : 0, w: Math.round(100 * (b.calibrated ? 1 : Math.min(1, Math.max((s.r | 0) / CAL_ROUNDS, (s.k | 0) / CAL_KILLS)))), r: s.r | 0, need: [CAL_ROUNDS, CAL_KILLS], kd: b.kdRef,
    acc: s.accuracy === undefined ? null : r3(s.accuracy), hs: s.headshotRate === undefined ? null : r3(s.headshotRate), react: s.reactionMs === undefined ? null : Math.round(s.reactionMs), pkd: s.kd === undefined ? null : r2(s.kd), // o jogador real
    bacc: c.acc === undefined ? null : c.acc, bhs: c.hs === undefined ? null : c.hs, bkd: c.kd === undefined ? null : r2(c.kd), cr: c.r | 0, aim: r2(+c.aim || 1), pace: r2(+c.pace || 1), rx: r2(+c.rx || 1), brt: c.rt === undefined ? null : Math.round(c.rt), // o bot, medido nas rondas dele
    specs: SPECS.map(([n, f]) => [n, f(P)]), perks: perks(P), breact: P.reactionMs, conf: b.conf, confTxt: BD.confTxt(b.conf || 0), guns: b.guns || [], clips: b.real ? BD.info(b.id.slice(2)).clips : 0, hist: b.real ? BD.info(b.id.slice(2)).hist.length : 0 };
}
module.exports = { refresh, clone, card, perks, calibrate, isCal, describe, sample, pause, hit, kill, dna, finish, merge, archetype, params, list, find, mixed, hotOf, botName, PRESETS };
