# Dispensa Royale — online no Lenovo (Linux)

Pastas:
- `server/` — servidor (`server.js` = entrada, salas, voz/signaling, `/status`; `log.js` logs; `telemetry.js` carga do PC). O jogo corre sem `npm install`; só o Google e o email precisam dele (Node 22 ou mais recente).
- `src/` — código-fonte do jogo. Depois de mexer aqui: `node src/build.js` (ou `npm run build`).
- `client/uniforms.js` — os 10 uniformes do RUFA, as skins extra e os 16 uniformes das caixas Fardas e Palhaçada (texturas e modelos procedurais); o build mete-o dentro do `index.html`.
- `data/` — contas dos jogadores (`profiles.json`), feitos do dia e recordes do servidor (`daily.json`) e a aba **Bugs & Sugestões** com as opiniões do fim da partida (`feedback.json`). Criada sozinha, só existe no servidor e nunca vai para o GitHub. Faz cópia de segurança desta pasta.
- `client/index.html` — o jogo, gerado a partir de `src/` (não editar à mão). Também funciona sozinho com duplo clique (modo solo).
- `server/maps.json` — caixas sólidas e rampas de cada mapa, geradas pelo mesmo `node src/build.js` (`src/colliders.js`) a partir do código que desenha os móveis: há uma só lista (`SOLIDS`), usada por jogadores, bots, balas, explosões e servidor. O servidor (`server/solids.js`) recusa tiros de jogadores e bots contra outros jogadores quando o alvo está tapado. `?debugColliders=1` na morada desenha as caixas. Móvel novo: com `solid: false` fica só visual; `ch: 1` = sólido, mas não conta para os aviões.
- `logs/` — `server.log` (roda aos 2 MB para `server.log.1`). Formato: `HH:MM:SS NÍVEL [NET|COOP|FFA|VOICE|SYS] mensagem`.
- `deploy/` — `AFA_Dispensa_Royale.service` (arranque automático), `monitor` (painel no terminal) e `update.sh` (atualizar a partir do GitHub).
- `tools/check.js` — verificação antes de um Pull Request (`npm run check`); o GitHub corre-a sozinho em cada PR (`.github/workflows/check.yml`).
- `package.json` — atalhos `npm start`, `npm run build`, `npm run monitor` e `npm run check`.

## 1. Instalar o Node.js (uma vez)
```bash
sudo apt update && sudo apt install -y nodejs     # Ubuntu/Debian/Mint (precisa de Node 14 ou mais recente)
node -v
```

## 2. Arrancar
Copia a pasta para o Lenovo (por exemplo para `~/AFA_Dispensa_Royale`) e:
```bash
cd ~/AFA_Dispensa_Royale
node server/server.js        # ou: npm start
```
Aparece algo como `http://192.168.1.50:8080/`. É esse o endereço que os outros abrem no navegador
(PC ou telemóvel, ligados à mesma rede Wi-Fi/cabo). Outra porta: `PORT=9000 node server/server.js`.

Se tiveres firewall ligada:
```bash
sudo ufw allow 8080/tcp
```

## 3. Ver quem entra e quem está a jogar
- No terminal do servidor aparece tudo: quem entra/sai, quem morreu e porquê, que bosses caíram, vagas e raids ganhos.
- `http://<ip>:8080/status` — carga do PC (CPU, RAM, temperatura, rede, lag) + salas e jogadores (atualiza sozinha).
- `http://<ip>:8080/status.json` — o mesmo em JSON (CPU/RAM/temp/rede/lag, salas, abates/mortes/assistências, anfitrião ⚑, piloto ✈, timer FFA, uptime).
- **Monitor no terminal** (no Lenovo, com o servidor manual ou via systemd):
  ```bash
  AFA_Dispensa_Royale monitor                # atalho (também: AFA_Dispensa_Royale logs · restart · estado) · ou deploy/monitor
  ```
  Barras de CPU/RAM/temperatura/rede/lag (verde <60 %, amarelo 60–85 %, vermelho >85 %), salas e jogadores ao vivo e as últimas linhas de `logs/server.log`. Ctrl+C sai.
- No próprio Lenovo, abre `http://localhost:8080/` e carrega em **ASSISTIR**: a câmara segue os jogadores
  na 3.ª pessoa (clique/espaço troca de jogador, ESC sai). Dá para pôr na TV.

## Contas e skins
- **Conta obrigatória**: o primeiro ecrã é **Entrar** ou **Criar conta** (nome único + PIN ou palavra-passe com 6 ou mais caracteres; os PIN antigos de 4 e 5 dígitos continuam a entrar). Sem conta não há menu nem salas. O navegador entra sozinho da próxima vez; **Sair da conta** está no topo do menu.
- O nome não distingue maiúsculas e o servidor guarda só o hash do PIN (scrypt com sal). Cada conta tem `createdAt` e `lastSeen` em `data/profiles.json`.
- Fica guardado: skin, sensibilidade e volumes, e a carreira (abates, mortes, assistências, dano, rondas e vitórias). Assistências e dano só contam no Deathmatch.
- **Código de recuperação**: aparece uma vez ao criar a conta; quem já tinha conta cria-o no aviso do menu. Perdeste o PIN? **Entrar → Esqueci-me do PIN**, nome + código + PIN novo. Isso fecha todas as sessões e dá um código novo.
- **Entrar com Google e recuperar o PIN por email (opcional)**: `npm install`, copia `.env.example` para `.env`, preenche e reinicia o servidor. Sem `.env`, fica só nome + PIN.
  - `GOOGLE_CLIENT_ID`: ID de cliente OAuth (tipo *Aplicação Web*) da Google Cloud, com o endereço do jogo nas *origens JavaScript autorizadas*. O popup da Google só funciona em `https://` ou `localhost`.
  - `GMAIL_USER` e `GMAIL_APP_PASSWORD`: conta Gmail que envia os códigos e a *palavra-passe de app* dela (precisa da verificação em dois passos).
  - Contas com PIN ligam o email ou o Google em **Definições → Conta**. O código do email tem 6 dígitos, vale 10 min e 5 tentativas.
- **Sem PIN nem código**: no servidor, `AFA_Dispensa_Royale recuperar <nome>` mostra um código de uma utilização, válido 24 h. Confirma que é mesmo o dono antes de lho dares.
- **Bugs & Sugestões** (aba no topo do menu): qualquer conta publica um bug ou uma sugestão, vota (▲) e comenta. Quem escreveu pode apagar. Os devs (`ADMINS=` no `.env`, separados por vírgulas; vazio = 142710F, MikeMathew, ordePSTA, Texas e PenisPikino) marcam o estado (a tratar, feito, não vai acontecer) e apagam tudo, e têm uma badge dourada **DEV** ao lado do nome no jogo. No fim de cada partida online aparece "Como correu esta partida?" (1 a 5 e comentário opcional), com **Saltar** e **Não perguntar mais**; a média e os últimos comentários aparecem na mesma aba (os nomes só para os devs).
- **Definições → Conta**: mudar o PIN, pedir outro código, sair dos outros aparelhos. Uma sessão sem uso durante 90 dias expira.
- Cinco PIN errados bloqueiam a entrada nessa conta por 1 min (depois 2, 4… até 60). O código de recuperação continua a funcionar durante o bloqueio.
- Os IP dos jogadores só aparecem em `/status` aberto no próprio servidor. Cuida da pasta `data/`: tem as contas todas.
- **Vestiário**: 10 uniformes do RUFA (Desporto, Serviço Interno, Instrução, Campanha, Tripulante Voo e Cabedal, N.º 2, Grande Uniforme, Banda e Gala) e **Nu com Bomboca**, em versão Homem (M) ou Mulher (F). A hitbox é igual em todas. Estes 11 são de todos; os **16 das caixas Fardas e Palhaçada** aparecem com 🔒 até os teres no Arsenal (ver Arsenal).
- Aberto com duplo clique (sem servidor), o jogo continua a dar para jogar sozinho sem conta.

## Jogadores e convites
- A aba **Jogadores** mostra todas as contas: online primeiro, depois o último acesso. Estado: No Menu, Em Raid, Em Free for all, Em Deathmatch, Em Dogfight, Em Gun Race, Em Payload ou Offline (há X).
- **Convidar** alguém online: aparece-lhe um aviso com som e o botão **ACEITAR E ENTRAR** (tecla J a meio do jogo). Se não estiveres numa sala, abre-se um RAID.
- **Convidar** alguém offline: o convite espera 15 min no servidor e o link é copiado para colares numa mensagem (`/?join=<sala>&from=<nome>`).
- Links diretos: `/?join=coop`, `/?join=ffa` (free for all), `/?join=tdm` (deathmatch 2v2), `/?join=gun`, `/?join=pay` ou `/?join=air` entram logo numa sala desse modo.
- **Avisos no telemóvel (opcional)**: instala a app [ntfy](https://ntfy.sh), subscreve um tópico difícil de adivinhar e escreve-o em **Definições**. Os convites feitos quando estás offline chegam lá (no máximo 1 por minuto). Quem souber o tópico consegue ler os avisos.
- `PUBLIC_URL` (variável de ambiente opcional) fixa o endereço usado nos links do ntfy.

## Controlos
- WASD mover · rato olhar · clique disparar · espaço saltar · **botão direito mira** (AWP, G3 e G36) · **R** recarrega · **B** menu de armas · só no RAID: **Q** ou **clique na roda do rato** escudo (o Q/E já não rodam a câmara a pé; as setas sim) (protege de frente e gasta energia a bloquear; a 0 = DEFESA QUEBRADA)
- Shift correr (gasta energia) · C ou Ctrl agachar (mais lento, mais preciso e alvo mais baixo; sem correr) · F lanterna (ao pé de um avião: entrar/sair)
- **Modo noite** (só no quarto): dispara no interruptor da parede, ao pé da porta, para apagar ou acender a luz de toda a sala (espera de 4 s). **F** lanterna: vês melhor, mas os outros veem o facho. Apontada à cara de um adversário que esteja a olhar para ti, cega-o. Às escuras, os adversários sem lanterna não aparecem no radar nem com o nome por cima.
- **N** visão noturna: só muda o teu ecrã, desliga a lanterna e encandeia com as luzes acesas. No telemóvel: botões LUZ e NVG.
- **Z ou X** deitar/levantar (no telemóvel: segura AGACHAR): muito lento, quase sem imprecisão e com ~30% da altura do alvo. Só te levantas se houver espaço por cima.
- **Telemóvel**: o FOGO dispara enquanto o seguras (arrastar a partir dele aponta). AGACHAR: toque agacha, segurar deita. No avião, o analógico da esquerda pilota (cima sobe, baixo desce, lados viram) e a alavanca à direita é o motor: fica onde a deixas, no fundo trava, no topo (PC) liga a pós-combustão. No helicóptero a alavanca sobe/desce e volta ao meio (pairar) quando a largas. Os botões do topo (pausa, 3.ª pessoa, chat…) ficam sempre à esquerda da caixa de abates/vagas.
- No Chipmunk: W/S motor · A/D leme · rato, setas ou Espaço/C (ou Ctrl) para subir/descer · clique metralhadora · S com o motor no mínimo trava (no chão) ou abre o aerofreio (no ar)
- Nas outras aeronaves (Dogfight, Free for all e Deathmatch): o mesmo, mais **Shift** pós-combustão (só o F-16), **R** recolhe/baixa o trem de aterragem e **botão direito / E** arma secundária (mísseis: aponta para trancar o alvo; foguetes: disparo direto). Nos helicópteros: W/S frente/trás · A/D lados · Espaço/C ou rato sobe/desce · largar tudo = pairar
- **COMPETITIVO**: **B** compras · **G** atira granada · **4** escolhe a granada. **Killstreaks** (FFA, Deathmatch, Gun Race): **5** drone · **6** míssil · **7** A-10 · **8** nuclear (todas mudam-se em Teclas e comando).
- **3** faca (clique ataca: 55 de dano, **pelas costas mata**; 1 volta à arma). O golpe vale num cone de 32° à frente da mira e até 11 cm do corpo, sem paredes pelo meio (`knifeCone()`, `KNIFE`): já não precisa de acertar com um raio fino · no telemóvel, botão FACA
- **2** ou **rodar a roda do rato** troca entre todas as armas (menos a AWP; no telemóvel, botão ARMA ⇄). **B** abre o menu de armas: o número escolhe (no telemóvel, botão 🔫 em cima). **R** (ou **1**) recarrega quando quiseres, sem esvaziar o carregador (no telemóvel, botão RECARREGAR).
- Com a AWP, a G3 ou a G36: **botão direito** = mira (AWP: 1.º clique zoom, 2.º mais zoom, 3.º sai; G3 e G36: liga/desliga) · no telemóvel, botão MIRA
- **Teclas e comando** (botão "⌨ Teclas e comando" nas **Definições** e na **Pausa**): cada jogador escolhe as suas teclas. Clica numa ação e carrega na tecla nova (ou num botão lateral do rato, 4 ou 5); se a tecla já fizer outra coisa, as duas trocam. Cada ação tem uma tecla extra opcional; Esc cancela e ⌫ apaga. No comando, escolhe-se que botão faz cada função (também por troca). **Repor predefinições** volta a tudo como de origem. Fica guardado no aparelho e, com conta, no perfil (segue-te para outros aparelhos). A ajuda no ecrã (H) mostra as tuas teclas. Fixos: rato/setas olhar, clique disparar, botão direito mira, roda trocar de arma, clique na roda escudo, Esc pausa; os números escolhem sempre no menu de armas e nos bónus. Código: secção TECLAS CONFIGURÁVEIS em `src/game.html` (as teclas escolhidas viram as de origem logo na fase de captura, por isso o resto do jogo não muda).

### Comando (Xbox / PlayStation)

- Liga o comando por USB ou Bluetooth e carrega num botão: aparece "🎮 comando ligado" e a ajuda (H) passa a mostrar os botões do teu comando. Mexer no rato volta à ajuda do teclado.
- A pé: analógico esquerdo move · direito olha · **RT/R2** dispara · **LT/L2** mira (AWP, G3 e G36) · **A/✕** salta · **B/○** agacha (manter) · clicar **R3** ou D-pad ↓ deita (no RAID o D-pad ↓ é o escudo e deita-se só com o R3) · clicar **L3** corre · **Y/△** (segurar) ou **LB/L1** abre a **roda de armas** — no competitivo, a de **compras**: o analógico aponta a fatia, **A/✕** confirma, **B/○** fecha, **RB/R1** muda de página; no competitivo o D-pad ↓ atira a granada (segurar troca) e deita-se com o R3 · **Y/△** (toque) faca → leve → pesada → faca · D-pad → troca de arma (2) · D-pad ← menu de armas (B: escolhe com o D-pad, **A/✕** equipa, **B/○** fecha) · **X/□** entra/sai do avião (F; ao pé dele a dica mostra "X · PILOTAR O …" ou "□ · …") · **RB/R1** = tecla R (recarrega) · **View/Share** (manter) quadro · D-pad ↑ micro · **Menu/Options** pausa
- **Ajuda à mira** (só com comando, a pé): com um inimigo visível a menos de ~4° da mira, o analógico direito abranda. Contra jogadores só 10 %, sem puxão; contra os bots do RAID 30 % e a mira acompanha-os um pouco na horizontal enquanto apontas. Desliga-se em **Definições** ou na **Pausa** ("🎮 Ajuda à mira", aparece quando há um comando ligado).
- No avião: analógico esquerdo ↕ motor (no helicóptero frente/trás) e ↔ leme (no helicóptero lados) · direito aponta o avião (como o rato) · **A/✕**/**B/○** sobe/desce · **LB/L1** pós-combustão · **RT/R2** metralhadora · **LT/L2** arma secundária (nos pesados sem mísseis/foguetes, bomba) · **Y/△** flares ou Rajada Ás (Q) · D-pad ← bomba (B) · **RB/R1** = tecla R (trem) · **X/□** sai
- Menus, pausa e escolha da aeronave: D-pad ou analógico escolhe, **A/✕** carrega, **B/○** fecha, **Menu/Options** carrega no botão principal (JOGAR, CONTINUAR, REINICIAR). Nas barras da pausa, ←/→ muda o valor. A ajuda dos controlos no ecrã (tecla H) liga e desliga na **Pausa** ("Mostrar os controlos no ecrã").
- Cada botão envia a mesma tecla que o teclado, por isso faz sempre o mesmo que essa tecla. Chrome e Edge: funciona em http. Firefox: só com https ou em `localhost`.
- Código: secção COMANDO em `src/game.html` (`padPoll`, chamada no início de cada frame).

### Telemóvel

- Joga deitado. Polegar esquerdo move (até à borda: corre), direito aponta. **FOGO**: segurar dispara; um toque liga/desliga nas armas automáticas e no avião (mira âmbar com um anel). Nas outras armas é um tiro por toque, e o laser segura-se para carregar. Não há disparo automático. Morrer, pausar, trocar de arma, entrar/sair do avião ou perder o foco larga o fogo.
- **Aim Assist Mobile** (Definições ou Pausa): OFF, Fraco (de origem) ou Médio. Só com a mira a menos de 3° de um inimigo à vista. Contra jogadores só abranda 10/18 %; contra os bots do RAID abranda 30/40 % e acompanha-os um pouco na horizontal, só enquanto o dedo arrasta. **Controlos simples**: salto automático e escudo por toque; ⋯ abre AGACHAR, DEITAR e FACA.
- A pé há botões para tudo o que o teclado faz: FOGO, SALTO, MIRA, RECARREGAR, troca de arma, FACA, AGACHAR, DEITAR, AVIÃO e 🔫 menu de armas (em cima). No RAID aparece também o ESCUDO (controlos simples: um toque liga, outro desliga; sem eles: manter premido).
- Analógico esquerdo: 1 toque agacha (ou levanta), 2 toques deitam; correr levanta.
- No avião: joystick acelera e vira (todo para a frente: pós-combustão), SOBE/DESCE, FOGO, MÍSSIL/FOGUETE, FLARES ou RAJADA ÁS, 💣 bomba, TREM (nas aeronaves com trem recolhível), SAIR. Em cima: pausa, quadro, micro e ecrã inteiro.
- Sem barra de endereços: no menu do navegador (iPhone: Partilhar) escolhe **Adicionar ao Ecrã Principal** e abre o jogo pelo ícone. No iPhone é a forma mais segura de ter ecrã inteiro.
- Código: `client/mobile.js` e `touchAim()` em `src/game.html` (embutido no `index.html` por `node src/build.js`).
- H mostra/esconde o bloco de controlos (canto inferior direito; muda sozinho a pé / no avião)
- Tab (manter) quadro ao vivo · M liga/desliga o micro · ESC pausa: volume de efeitos, volume da voz, sensibilidade (desde 0,05) e SAIR PARA O MENU

## Modos (salas separadas)
- **RAID** (id interno `coop`, antes chamado co-op; `/?join=raid` também serve): **até 25 jogadores** juntos contra **5, 10 ou 15 vagas** de bots (escolhidas no cartão do RAID ao criar a sala; o JOGAR só junta salas com as mesmas vagas: `vn`, `VAGA_N`). Sem bots aliados: quanto mais gente, mais inimigos e mais vida nos bosses. Zero fogo amigo (cliente e servidor). É o único modo com **escudo** (nos outros tornava muito difícil causar dano). Online, ficar **3 s ao pé do corpo de um colega abatido** revive-o ali com metade da vida (`REV_T`, `REV_R`, `REV_HP` e `reviveTick()` em `src/game.html`); quem ninguém reviver volta na vaga seguinte. Cada colega abatido e cada aliado caído tem um ✚ verde por cima (através das paredes, `revMarks()`) e no radar (`revDown()`). Os ataques aéreos só vêm quando o GENERAL os chama (`callAir()`, no máximo um a cada 25 s: `AIR_GEN`), até 36 de dano (`AIR_DMG`).
  Cada vaga é de uma fação **ao calhas** (`vagaOrder()`; com 15 vagas baralha-se outra vez sem repetir a mesma seguida). Os bosses foram nivelados (vida 50 a 56) e a dificuldade vem do **nível da vaga** (`vagaLv()`: 1 a 10 ao longo do raid, seja de 5, 10 ou 15 vagas) e do n.º de jogadores (`teamK()`: +50% de vida por jogador até 4, depois +35% por cada um; 25 jogadores ≈ 9×). São **17 fações**: **infetados** (correm para ti e cospem esporos), **robôs** (rajadas de laser), **militares**, **demónios** (bolas de fogo), **anjos** (pairam, raios de luz), **feiticeiros**, **insetos** (aranhas e vespas, vêm em maior número), **vazios** (só corpo a corpo), **samurais** (katanas e arqueiros), **culto do sangue** (só corpo a corpo) e as 7 novas: **piratas** (bucaneiros de pistola e abordadores de sabre), **aliens** (DRONES voadores de plasma e rastejantes que correm para ti), **fantasmas** (todos voam: almas penadas que mergulham e espectros que gemem de longe), **ents** (rebentos rápidos e ents de casca grossa que atiram pedras), **elfos** (arqueiros certeiros de longe e dançarinos de lâminas), **orcs** (brutos de machado, corpo a corpo, e lançadores de machadinhas) e **anões** (mais baixos, `RIG.dwarf`: besteiros e mineiros de picareta). Desenhos nossos (`pirateGeo()`, `droneGeo()`, `ghostGeo()`, `entGeo()`, `elfGeo()`, `orcGeo()`, `dwarfGeo()`, todos sobre `humB()`).
  **Inimigos voadores** (`fly: true` na fação ou variante, `flyMove()`): nascem no sítio de sempre e sobem; patrulham no ar por cima dos móveis (`FLY_Y`); com alguém à vista, os de longe dão voltas à volta dele a ~0,7 m e ~30 cm acima, e os de perto mergulham, batem e voltam a subir. Abatidos, caem até ao móvel ou ao chão que tiverem por baixo.
  Quando restam 30% dos minions (vivos + reforços por entrar) chega o **boss** da fação: EXTERMINADOR (salvas; só leva dano a sério nas costas), ASCO (persegue, cospe esporos e regenera), GENERAL (reforços e ataques aéreos), SENHOR DO INFERNO (onda de fogo e chamas no chão), ARCANJO (cura e só aí fica vulnerável), ARQUIMAGO (raios onde estás, teletransporta-se, escudo mágico com guardas), ARANHA-RAINHA (teias que prendem, chama a ninhada), ERRANTE ESCRAVO (montante partido de perto, ONDAS DE CORTE de longe, sino, chama vazios, na fase 3 levanta-se uma vez), RONIN (GUARDA e contra-ataque, fica EXPOSTO), LÂMINA ESCARLATE (FÚRIA e DANÇA DE SANGUE, depois SEM FÔLEGO) e os 7 novos, que usam os ataques especiais (`sp`) dos outros com a sua própria fação a acudir (`call`, `callF()`) e textos próprios (`tip`, `stTxt`; os avisos trocam o nome sozinhos, `bTxt()`): CAPITÃ MARÉ-NEGRA (bordadas em leque e a 360°), SOBERANO ESTELAR (raios orbitais, teletransporte, escudo de aliens), DAMA DO VÉU (paira; só vulnerável enquanto canaliza o LAMENTO), ANCIÃO DA FLORESTA (raízes que prendem, chama rebentos), SENHORA DAS FOLHAS (guarda e contra-ataque), CHEFE ROMPE-OSSOS (fúria e investidas) e REI DA FORJA (onda da bigorna e metal em brasa no chão). Todos mudam aos 50% e aos 25% da vida (`bossStage()`). Na **última vaga** chegam **dois bosses** e depois vem o boss final, o **DEVORADOR**: engole os bosses que a equipa derrotou nesse raid (`VAGA.eaten`) e usa os ataques deles (`devPlan()`, `DEV_PW`): fase 1 os 3 primeiros, fase 2 os 3 seguintes, fase 3 todos baralhados e uma **4.ª fase, FOME FINAL**, aos 10% da vida (mais rápido, ataques seguidos). A **arena fecha-se** a cada fase: uma parede vermelha em círculo no meio do quarto (`devArena()`, `DEV_R`: 3,6 → 2,7 → 2,0 → 1,45 m); fora dela perde-se 9 de vida por segundo (`DEV_DPS`). Cada jogador calcula o raio pela fase do boss (que já vem no snap), por isso não há mensagens novas na rede. A **BERTS** é rara: 12% de hipótese por vaga (a partir da 2.ª, no máximo uma vez por raid) de ser ela o boss.
  **Castigos de vaga** (`MODS`, `FAC_MOD`): cada fação traz sempre o seu, em todas as vagas dela: robôs BLINDADOS (+60% vida), infetados NUVEM DE ESPOROS (ao morrer largam esporos: quem está perto perde vida aos poucos, até 10%; `kzBoom`, `sporeTick`), militares FRENESIM (mais rápidos), demónios ESCURIDÃO (só no quarto; nos outros mapas NEVOEIRO), anjos BÊNÇÃO (curam-se ao fim de 3 s sem levar dano), feiticeiros MALDIÇÃO (-25% ao teu dano), insetos VENENO (cada tiro abranda-te), vazios MORTOS-VIVOS (metade levanta-se uma vez), samurais SANGRAMENTO (cada golpe tira 1,5/s durante 3 s), culto do sangue HEMORRAGIA (cada golpe abre uma ferida que tira 1,5/s até apanhares um medkit, `HEMO_DPS`), piratas ABORDAGEM (+25% vida, mais rápidos), aliens ESCURIDÃO, fantasmas NEVOEIRO, ents BÊNÇÃO, elfos VENENO, orcs SANGRAMENTO e anões AÇO DA FORJA (+60% vida, mais lentos). A chuva ácida saiu. **Zonas no chão** (fogo, ácido, raios, teias: `ZK`, `zoneAdd()`): o anfitrião cria-as e cada um sofre o efeito no próprio boneco.
  Cada vaga é mais forte: mais bots (4 + nível da vaga, +2 por jogador extra; insetos ×1,6; até 90 por vaga, `VAGA_MAX`), mais vida, dano, cadência e pontaria; o boss tem mais vida por nível e por jogador. No quarto cabem 15 minions de cada vez (`SPAWNS`): o resto entra como **reforço** num lugar vazio 2,5 s depois de um cair, longe dos jogadores (`VAGA.left`, `vagaReinf()`, `REINF_T`). Limpar uma vaga devolve a vida toda e dá 9 s de pausa, em que cada jogador escolhe **1 de 3 bónus** só para si (`BONUS`, teclas 1/2/3, toque ou comando: D-pad ← → marca e A ou ↑ confirma, `bonusSel()`; sem escolha, sai um ao acaso). Online, quem foi abatido volta na vaga seguinte; a equipa perde se cair toda ao mesmo tempo e ganha ao limpar a última vaga e o DEVORADOR.
  Afinar em `src/game.html`, secção "RAID": `FAC` (fações), `BOSS` (bosses), `MODS`, `BONUS`, `VAGA_N`, `VAGA_PAUSE`, `BERTS_P` e `vagaStart()` (quantos bots e vida do boss). O anfitrião decide as vagas e manda o estado no snap (`rw`, e o 9.º campo de cada bot com fação/fase: `botFlagsOf()`).
  Um só Chipmunk por sala: o servidor decide quem pilota; os outros veem-no a voar e o avião fica onde ele aterrar.
  Salas de RAID com **até 25 jogadores** (`COOP_MAX` em `server/server.js`). Os **bots de apoio** (BOT 1, 2, 3, `ALLY_DEFS`) ficaram desligados (`allyN()` devolve 0): com mais gente são os inimigos que crescem.
  **Com 25 jogadores**: o servidor aguenta (até 64 ligações), mas cada jogador manda o seu estado a todos, e a voz é P2P (cada um liga-se a todos os outros: 24 ligações de áudio por jogador). Se a voz falhar ou a rede do PC ficar curta, fala só quem precisa (M desliga o micro).
- **FREE FOR ALL** (`ffa`, antes chamado Deathmatch): todos contra todos, só jogadores, sem bots, sem Berts e sem ataques aéreos (o Chipmunk, a carga e os medkits ficam). Renasces em pontos próprios dos jogadores (chão, camas, secretária), não nos dos bots. Duração escolhida ao criar (5, 10, 15, 20 ou 30 min).
  Renasces em 2 s longe dos outros (1,5 s protegido). Cada abate dá +20 HP. Quadro final: A (abates) / M (mortes) / As (assistências) / Dano / Precisão.
  O avião da secretária é uma das 9 aeronaves da frota, sorteada pelo servidor (nunca a mesma duas vezes seguidas) e trocada a cada 45 s enquanto ninguém a pilota. Aqui as aeronaves aguentam 1,8× mais.
  Quando alguém pega na aeronave, ela desaparece da secretária para toda a gente, também para quem entra na sala a meio (e quem entra depois de ela aterrar vê-a onde o piloto a deixou).
- **DEATHMATCH** (`tdm`, por equipas, como no CS): **1v1, 2v2, 3v3, 4v4 ou 5v5**, escolhido ao criar a sala (lotação = 2 × equipa). Enquanto a sala não enche é **aquecimento**: podes andar e disparar, mas nada conta, e o HUD mostra quantos faltam (ex.: 3/4). Quando entra o último jogador, a partida começa para todos: estatísticas a zero e cada equipa nasce na sua metade do mapa.
  **Bots** (de 0 até todos os lugares menos 1): ocupam lugares das equipas (quem cria a sala fica nos ALUNOS) e a sala começa quando os lugares das pessoas encherem; 1v1 com 1 bot = jogar sozinho contra um bot. O servidor guarda-os como lugares da sala (`r.bots`, `addBots()`, `cap()`, `botMsg()`) e conta abates, mortes e pontos da equipa; o anfitrião da sala simula-os (`dmbTick()` em src/game.html, secção "BOTS DO DEATHMATCH": grelha de navegação de 5 cm, alvos à vista, rajadas com AK-47, G36 ou Scorpion Evo) e manda o estado deles (`st` com `bot: id`). Os tiros nos bots vão ao servidor como num jogador e seguem para o anfitrião; para os outros jogadores, um bot é um jogador como os outros.
  **Bots que imitam os jogadores**: cada conta tem um clone `<Nome>_Bot` (`server/botProfiles.js`, lista em `GET /api/bots`) com a farda, o K/D e o estilo do jogador: mira, reação, rajadas, duelos, posturas, recargas, zonas preferidas de cada mapa, saltos, trocas de arma, faca ao perto, velocidade da mira (e se passa do alvo), distância a que mata se fecha os abates ou fica nas assistências, e no duelo se anda de lado ou fica parado, se se baixa e se se desvia quando lhe apontam. Um hábito ainda sem medidas usa o valor normal. No fim de cada ronda o servidor junta-a à média (a ronda nova pesa 28 %) em `playstyle` no `data/profiles.json`; até às 3 rondas ou 15 abates aparece «Em calibração» e joga misturado com um nível base (Recruta, Médio, Veterano, Ás).
  **Calibração** (`calibrate()` em `server/botProfiles.js`): em cada ronda o anfitrião manda os tiros, acertos e tiros na cabeça de cada bot (`sf`, `sh`, `hh`) e o **tempo até ao 1.º tiro** (`rt`, `rn`: medido como a `reactionMs` do jogador), e o servidor junta os abates e as mortes. No fim da ronda (`botsDone()` em `server/server.js`) o `<Nome>_Bot` compara-se com o jogador real e **o K/D manda**: primeiro o ritmo (`pace`: pausa entre rajadas e rapidez com que a mira assenta, 0,5×–4×); se bater no limite, o resto reparte-se pela mira (`aim`), pela reação (`rx`) e pelos tiros na cabeça (`hsx`). A precisão do bot fica entre 80 % e 150 % da do jogador e a reação entre 50 % e 140 %; dentro disso só se puxam para as do jogador quando o K/D já está certo. O K/D de cada ronda pesa conforme o número de duelos. Guarda-se em `botCal` no `data/profiles.json`. Os bots fazem o **mesmo dano** que as pessoas (antes a AK e a HK416 dos bots faziam 60 %). Em combate, quando levam dano, vão a correr para um abrigo perto e voltam a espreitar (muitas vezes agachados); ao perseguir já vão a apontar para onde viram o inimigo.
  **Medir os bots** (`node tools/botsim.js [segundos]` ou `node tools/botsim.js cal [rondas] [segundos]`, precisa do Playwright): abre o jogo com `?botsim` (`BSIM` em `src/game.html`, avança o jogo sem desenhar) e põe o bot de uma conta de teste (precisão 32 %, K/D 2) contra um jogador de referência com 32 % de precisão; com `cal` corre a calibração do servidor ronda a ronda.
  **Clone profundo** (`server/botDna.js`, guardado à parte em `data/botdna.json` para não pesar no lobby): o jogo manda também, no resumo de 10 s, os segundos com cada arma (`w`), hábitos extra (`e`: counter-strafe, recuo no fim da rajada, avançar ou recuar com pouca vida) e até 2 **trechos de duelos** (`cl`: passos de 0,2 s relativos ao inimigo com o lado, a frente, a postura, se disparou e se saltou). Só conta em modos PvP a pé. Cada conta guarda as armas preferidas, os hábitos (média móvel), os 8 trechos mais recentes e **5 versões anteriores** do playstyle e do botCal (uma a cada 5 rondas): **/meubot** na Arena de Treino mostra-as e **/meubot reverter** volta à anterior. A **confiança** (0–100 %: rondas, abates, hábitos, trechos e rondas do próprio bot) decide quantas vezes o bot repete um trecho real ao entrar num duelo (`replay`).
  **Regras iguais às dos jogadores**: o bot usa a arma que o jogador mais usa (sorteada pelo tempo com cada uma, `DMB_ALL`), com a cadência, o carregador, a recarga, o dano, a queda com a distância e o peso dela; a pontaria passa pelo cone da arma (`dmbCone()`: o 1.º tiro a 35 %, a rajada abre menos em quem controla o recuo, andar, correr e saltar abrem conforme o `mov` da arma, a postura fecha). Os trechos e o counter-strafe mexem-no pela mesma grelha de navegação e colisões, e os tiros continuam a precisar de linha de vista (o servidor confirma a cobertura).
  **Aprendizagem contínua** (`learnW()` em `server/server.js`): todos os modos a pé ensinam o bot, com peso por ronda: competitivo 1,3, deathmatch 1,15, free for all 1, gun race e payload 0,85, RAID 0,6; com bots na sala ×0,6 e menos de 60 s ativos ×0,6. Rondas sem atividade (`isActive`), dogfight e Arena de Treino não contam. Quem desliga **Aprender também com partidas reais** só ensina o bot no Modo Espelho.
  **O teu bot / Modo Espelho** (🤖 O meu bot no teu cartão em Jogadores, no teu perfil ou nas opções da Arena de Treino; no perfil é um só painel com o nível, Tu vs Bot, treinar e afinar): uma Arena de Treino só tua (`r.mirror`), por isso nada conta para XP, créditos, postos, K/D, recordes, caixas ou conquistas, e os comandos do terminal ficam desligados. **Sessão de Coleta**: 3 bots variados; a cada 60 s ativos junta-se uma ronda ao teu estilo (peso 0,6) e o HUD mostra a confiança. **Duelo Espelho**: 1v1 contra o teu `_Bot`; aos 5 abates compara precisão, cabeça e abates, dá a **semelhança**, guarda a versão anterior e calibra o bot para a tua precisão e K/D 1 (`mirrorRound()`). No perfil: **Tu vs _Bot**, afinação (mais/menos preciso, reativo, agressivo/cauteloso, de -3 a 3, `tune` em `data/botdna.json`), reverter, limpar calibração e o toggle. Só mexe no bot da própria conta (`myBot()`).
  **Jogadores**: cada conta mostra o estilo do seu bot (🤖 Rushador, 🤖 Em calibração…). No perfil, o painel do bot (`card()`) diz numa frase a que nível está, compara jogador e bot (K/D, precisão, cabeça, reação até ao 1.º tiro), o estilo, os **perks** e, em «Detalhes técnicos», os specs e o ajuste automático (`PERKS`: os traços em que o bot sai do normal, até 6). A precisão dos bots também aparece no quadro, na escolha de bots e no `/bot`.
  **Escolher**: botão 🤖 do cartão. No DEATHMATCH (2v2 e os outros tamanhos) escolhe-se **lugar a lugar**, a tua equipa e os adversários: Livre (pessoa), Automático (misto por K/D) ou um bot. No FREE FOR ALL até 9 bots (essas salas não contam para os postos). No RAID um só perfil muda a pontaria, a velocidade, a cadência, a esquiva e a reação de todos os inimigos (não conta para os recordes). A escolha segue em `selectedBotIds` e o servidor só aceita bots da lista (`lineup()`).
  Os bots têm as regras dos jogadores: velocidade, stamina, colisões, linha de vista e carregador; fora do RAID não há escudo para ninguém.
  Equipas **ALUNOS** (azul) e **COMANDO** (vermelho), iguais em todos os modos por equipas, sem fogo amigo; cada abate de um inimigo dá 1 ponto à equipa (marcador no topo). Quando o relógio acaba ganha a equipa com mais pontos (empate = ninguém ganha). Se alguém sair a meio, a partida continua e o lugar fica livre; para a ronda seguinte a sala tem de voltar a encher. Também tem a aeronave da secretária. Não conta para os postos (Elo).
- **COMPETITIVO** (`comp`, Fase 3, rondas como no CS): **1v1 a 5v5** (lotação = 2 × equipa), no quarto ou nas casas de banho. Aquecimento até a sala encher, como no Deathmatch. Depois, cada ronda tem 3 fases (servidor, `COMP` e `compTick()` em `server/server.js`): **COMPRA** (12 s, todos de volta à base da equipa com a vida cheia, **parados** e sem disparar) → **RONDA** (1:45) → **FIM** (5 s). Ganha a ronda a equipa que abater a outra toda; se o tempo acabar, a que tiver mais gente viva (empate: ninguém). **Ganha a partida a 1.ª equipa a 7 rondas** (mesmo quadro final do Deathmatch). Quem morre **não renasce**: fica a ver os colegas (espectador só da equipa) até à ronda seguinte; quem entra a meio de uma ronda também espera.
- **ARENA DE TREINO** (`training`): 1 jogador, sem relógio, no quarto ou nas casas de banho. O servidor não grava nada (XP, pontos, K/D, recordes, feitos, caixas nem o estilo dos `_Bot`) e mostra-se o dano causado.
- **Terminal** (só na Arena; **Enter**, **/** ou **`**, 💬 no telemóvel; **Tab**/**Shift+Tab** completa, no telemóvel tocam-se as sugestões): `/spawn mob <tipo> [1-15]`, `/spawn bot <nome> [inimigo|aliado]`, `/give <item>`, `/remove <colete|capacete|asas|granadas|skins|mobs|bots|bonecos|tudo>`, `/boneco [colete|capacete]`, `/clear`, `/god`, `/heal`, `/ammo`, `/help`; basta o nome (`colete`, `robo 5`). Sem `/` é uma paleta com separadores: um clique ou toque executa, **1-9** também, **←/→** muda de separador, escrever procura, **T** repete o último comando.
- **Ficha de um bot** (`/bot <nome>`; só `/bot` fecha): o que foi medido ao jogador, o valor que o bot usa, em quantas rondas (a média guarda até 4) e as zonas favoritas do mapa. «normal» = ainda sem medidas (`describe` em `server/botProfiles.js`).
- **Boneco de treino** (`/boneco`, até 5): fica onde está a mira (`dumSpot`), não morre e mostra o dano total, por segundo e em quanto tempo abatia um jogador; a conta recomeça ao fim de 4 s sem tiros. Notas do terminal: As listas e a validação estão em `server/training.js`.
- **Chat** (todos os outros modos online): a mesma barra escreve `[Equipa] Nome: mensagem` para a sala (120 caracteres, 1 por 0,7 s e 5 em 10 s, sem HTML). Comandos fora da Arena são recusados no servidor, e os tiros de AWP só contam a quem a apanhou.
  **Dinheiro e compras** (o dinheiro vive no servidor; o cliente só pede: `cbuy` → `bought`, `money`): começas com $800 (máx. $16000). Abate +$300 (faca +$1500), ronda ganha +$3250, ronda perdida +$1400 e mais $500 por cada derrota seguida (até $3400). **B** abre as compras (só na COMPRA e nos primeiros 15 s da ronda): pistolas, Scorpion, Supernova, AK-47, HK416, G36, G3 (sem laser, espada nem AWP), **Q** colete ($650: −35% de dano no corpo), **E** colete + capacete ($1000, ou $350 por cima do colete: também −35% na cabeça; a facada nas costas e a AWP passam), **Z** HE ($300), **X** flash ($200, até 2) e **V** fumo ($300). Começas só com a USP e a faca; o que compras vai para o seu lugar (pesada/leve). **Quem sobrevive guarda tudo** para a ronda seguinte; quem morre perde o que comprou. Preços iguais em `COMP_SHOP` nos dois ficheiros. Sem a caixa da AWP, **sem medkits e sem aeronaves** (o servidor recusa `mk` e `chip`). Não conta para os postos (Elo).
  **Granadas** (`NADE` em `src/game.html`): **G** atira a escolhida, **4** troca. Quem atira manda a posição e a velocidade iniciais (`nade`); o servidor confirma que a tens e passa aos outros; cada PC simula a mesma trajetória (passo fixo de 1/120 s, pelo relógio real, ressaltos nas caixas do mapa), por isso rebenta no mesmo sítio para todos. **HE** (1,6 s): até 96 de dano a 45 cm, metade a quem a atirou, sem fogo amigo, atrás de cobertura não fere. **Flash** (1,4 s): cega até ~4,6 s quem tiver linha de vista, conforme estiver a olhar para ela e a distância (também os colegas, como no CS). **Fumo** (1,7 s): nuvem de ~65 cm que tapa a vista 15 s. O dano e a cegueira calculam-se no PC de cada um.
- **Killstreaks** (Fase 3, só **FREE FOR ALL, DEATHMATCH e GUN RACE**): abates seguidos sem morrer (o servidor conta: `ksKill()`). **3 = DRONE** kamikaze (tecla **5**): sobe, voa até ao inimigo vivo mais perto e mergulha nele. **5 = MÍSSIL** guiado pelo portátil (**6**): a câmara vai no nariz do míssil (o rato aponta, clique acelera), ficas parado e vulnerável até ele bater. **7 = A-10** (**7**): o ataque aéreo do RAID com os rockets em cima dos inimigos. **10 = BOMBA NUCLEAR** (**8**): 10 s de sirene para todos; quando rebenta há uma **cutscene** de ~5 s igual em todos os ecrãs (a câmara sobe a um canto, clarão, cogumelo e onda de choque; ninguém se mexe nem dispara, nem os bots) e no fim morre toda a gente que não é da tua equipa. **Só acaba a partida se já tiver passado 80% dela** (no Gun Race: o líder em 80% dos níveis; `matchProg()`/`NUKE_END` em `server/server.js`) e aí ganhas tu ou a tua equipa; antes disso os abates contam e o jogo continua no **mapa pós-nuke**: céu laranja, luz baixa, móveis carbonizados, manchas queimadas, destroços, fogos a crepitar e cinza a cair (só visual: as colisões não mudam). Quem entra a meio já o vê assim; a ronda seguinte volta ao normal. Ganhas cada uma ao chegar ao número; guardas as que não usaste mesmo que morras (até ao fim da partida), mas a contagem volta a zero. Ninguém se fere com as suas nem com as dos colegas; o abate conta para quem a lançou. Quem lança é a autoridade da trajetória (`ksB`, `ksM`, `ksAir`); o dano é calculado por cada vítima no seu PC e o anfitrião trata dos bots do Deathmatch.
- **DOGFIGHT**: combate aéreo entre jogadores noutro mapa, a **Sala 1** (sala de aula com 7 filas de bancadas em 2 blocos). Antes de entrar escolhes a aeronave (teclas 1–9 ou clique; ao fim de uns segundos escolhe sozinho) e nasces já dentro dela, estacionada numa bancada longe dos outros. Não há ejeção: ser abatido (ou cair) é morrer, e o abate vai para o último que te acertou. Ao renascer escolhes outra vez, mas não podes repetir a da vida anterior. Duração e quadro como no Deathmatch, e as vitórias contam para o campeão da sala. Os postos (Elo) só contam no Deathmatch.
- **GUN RACE**: só jogadores, como no Deathmatch, mas cada abate passa-te para a arma seguinte: **AK-47 → G36 → G3 → Benelli Supernova → Scorpion Evo 3 → AWP → USP → Mauser C96 → Glock 18 → espada longa → faca**. Quem fizer o último abate com a faca ganha logo a ronda (como o Arms Race do CS). A faca (3) está sempre à mão: matar alguém à facada também te faz subir e rouba-lhe um nível. Não há troca de arma, avião nem caixa da AWP. Se o relógio acabar antes, ganha quem estiver no nível mais alto (depois abates). O nível de cada um aparece no quadro; não conta para os postos (Elo). Duração escolhida ao criar (10 min por defeito).

## Vida, cobertura e tamanho
- **Barras de vida**: a tua é a barra fina em baixo ao centro. Ao apontares a um adversário, ou ao acertares-lhe, o nome e a vida dele aparecem por cima da tua e somem 1,5 s depois. A lista à direita só mostra colegas.
- **Cobertura**: com um móvel inteiro entre ti e a explosão (ataque aéreo, mísseis, foguetes, bombas e balas explosivas) o dano é 0 e aparece "COBERTURA". Se se vir parte do corpo, o dano é normal. Os foguetes do ataque aéreo rebentam no primeiro móvel que encontram.
- O servidor não conhece os mapas: quem calcula a cobertura é o jogo (quem dispara ou, no ataque aéreo, quem é atingido).
- **Tamanho**: jogadores, bots e aliados estão à escala 1,2 (de pé 12 cm, agachado 7,4 cm, deitado 3,6 cm). Muda-se em `BODY`, igual em `src/game.html` e `server/server.js`.
- **SAIR PARA O MENU** a meio de uma partida pede confirmação; no fim da ronda sai logo.

## Espectador, killcam e recargas

- **Modo espectador**: na lista de salas, **👁 Ver** entra numa sala a decorrer só para ver, sem ocupar lugar nem contar para as equipas (a lista mostra quantos estão a ver). **V** troca entre 3.ª pessoa, 1.ª pessoa e câmara livre (WASD, Espaço/C para subir/descer, Shift mais rápido, arrastar o rato para rodar); clique ou ←/→ muda de jogador; ESC sai. No servidor: `watchRoom()`/`unwatch()` em `server/server.js`.
- **Killcam com o POV real** (deathmatch, FFA, Gun Race, payload): ao morrer vês os últimos ~3 s **exatamente como os viu quem te matou**: a câmara dele (com recuo e abanão), a arma e a skin dele, a mira (abre com o recuo e com zoom quando ele mirava), os clarões e o som dos tiros, a recarga, a vida e as balas dele. Cada jogador grava ~4,5 s do próprio ecrã (`kcRec()`, 20 por segundo); quando a vítima avisa que morreu, quem a matou manda-lhe esse clip (mensagem `kc`, ~8 KB) e o servidor só o entrega a essa vítima e só se foi mesmo ele a matá-la. Dos bots do deathmatch (ou se o clip não chegar em 1 s) faz-se um clip parecido com o histórico da rede (`kcSynth()`). Clicar salta a repetição.
- **Indicador de dano direcional**: cada golpe mostra um arco vermelho à volta da mira a apontar para quem te atingiu; o arco acompanha enquanto rodas a câmara (`dmgDirTick()`). Venenos, sangramentos e zonas no chão só fazem a vinheta.
- **Animações de recarga** em todas as armas (carregador, caçadeira cartucho a cartucho, Mauser por cima); os outros também te veem a recarregar (`reloadPose()`).
- Os bots do deathmatch já não disparam de costas: olham para quem estão a atacar.

## Armas
| Arma | Tipo | Dano (corpo) | Cadência | Carregador | Recarga |
|---|---|---|---|---|---|
| Laser | tiro a tiro **carregado**: segura o clique até 1 s, larga e sai um feixe de 2 s que segue a mira, atravessa quem estiver no caminho e faz dano numa faixa mais larga | 30 a 110 no feixe inteiro (x3 em aviões e helicópteros) | 1 feixe de cada vez | aquece 20–45% por feixe | — |
| AK-47 | espingarda automática 7,62×39, só miras de ferro (sem zoom). **Cabeça ×3: um tiro mata**; 3 no peito (4 com colete). Muito imprecisa em automático: o 1.º tiro é certeiro, a rajada espalha. No RAID conta 12 (`pve`) | 39 | 0,1 s | 30 | 2,4 s |
| HK416 | espingarda automática 5,56, o par da AK-47: menos dano, mais cadência, menos recuo e mais certeira. **Cabeça ×3,4: um tiro mata**; 4 no peito. No RAID conta 11 (`pve`) | 30 | 0,08 s | 30 | 2,0 s |
| HK G36 | espingarda 5,56, **rajada de 3** por clique, **ótica** na asa (botão direito, zoom mais curto que a G3). 5 balas no corpo, 2 na cabeça | 20 | 0,065 s na rajada, 0,3 s entre rajadas | 30 | 2,1 s |
| HK G3 | espingarda de batalha 7,62, semiautomática, **luneta** (botão direito) e a **menor dispersão** de todas. 1 tiro na cabeça (2 com capacete), 3 no corpo | 34 | 0,22 s | 20 | 2,4 s |
| CZ Scorpion Evo 3 | pistola-metralhadora 9 mm (arma leve; perde dano a partir de 5 m; certeira a correr) | 8 | 0,06 s | 30 | 1,7 s |
| Benelli Supernova | caçadeira de bomba calibre 12: **8 bagos** por tiro, muito forte ao perto e fraca ao longe; certeira a correr | 9 por bago (72 se acertarem todos) | 0,85 s | 8 | 2,6 s |
| HK USP | pistola, tiro a tiro. 7 no corpo; na cabeça 1 só de perto (até ~6 m), 2 com capacete | 16 | 0,16 s | 12 | 1,3 s |
| Glock 18 | pistola 9 mm, **rajada de 3** por clique. Na cabeça: 2 balas de perto, 3 a partir de ~6 m | 10 | 0,05 s na rajada, 0,36 s entre rajadas | 18 | 1,4 s |
| Mauser C96 | pistola "broomhandle" 7,63 mm, tiro a tiro, forte mas lenta. 5 no corpo, 2 na cabeça | 20 | 0,22 s | 10 | 2,4 s |
| Espada longa | corpo a corpo, **dano em área** | 55 (pelas costas mata) | 0,85 s | — | — |
| Faca | corpo a corpo | 50 (pelas costas mata) | 0,45 s | — | — |
- O equilíbrio de PvP está todo na tabela `BAL` em `src/game.html` (dano, multiplicador da cabeça `hs`, queda com a distância `fall` em metros do jogo, dispersão e `mov`). O colete tira 35% no corpo e o capacete 35% na cabeça.
- **Queda de dano**: as leves (pistolas e Scorpion) não perdem dano até 5 m; a HK416 até 30 m; a AK-47, a G3, a G36, a AWP e as armas com mira não perdem. A caçadeira perde a partir de 8 m. Nos bots do RAID o dano é 1/10 (`pve`).
- **Precisão**: o 1.º tiro com a arma pousada leva só 35% da dispersão da arma (`FIRST_SHOT`); andar, saltar e correr abrem muito a mira (`MOVE_SP`), menos com as leves e a caçadeira (`mov` 0,45).
- A espada acerta em **todos** os que estão ao alcance num arco de ~120° à tua frente (bots e, no Deathmatch/Gun Race, jogadores), sem atravessar paredes.
- A **AWP** não está no menu nem na roda: só vem na caixa do C-130, com **5 balas**. Na última, vai fora e voltas à outra arma; para ter outra, apanha a próxima caixa. Morrer perde-a. No Gun Race a AWP do nível não acaba.
- O **laser** é a arma mais eficaz contra veículos: o feixe faz o triplo do dano a aviões e helicópteros.

## Menu de armas (B)
- **3 lugares de armas**: cada jogador leva só uma **pesada** (espingardas, caçadeira, laser), uma **leve** (USP, Glock 18, Mauser C96, Scorpion Evo) e uma de **corpo a corpo** (faca ou espada). **1 / 2 / 3** ou a roda do rato mudam de lugar (carregar no lugar que já tens na mão recarrega). A AWP da caixa do C-130 entra no lugar das pesadas enquanto tiver balas (o 1 alterna entre ela e a tua pesada). Renasces com a pesada na mão. Fica guardado no navegador (`dr_slots`); `ARM.slots`, `slotGo()`, `slotSet()` em `src/game.html`.
- **Peso da arma** (`ARM_SPD`): corpo a corpo 1,00x, leve 0,92x, pesada 0,82x; junta-se à postura e à corrida, com um mínimo de 0,2 m/s (`SPD_MIN`). Vale também para os bots.
- **Menu (B)**: sem compras nem dinheiro; teclas 1–9, 0, - e = escolhem (no telemóvel, botão 🔫 em cima). A arma escolhida **vai para o seu lugar e substitui a que lá estava**. Cada linha diz o lugar e mostra «NO LUGAR» nas que levas.
- **Roda de armas (segurar Alt)**: aparece uma roda com o desenho de cada arma (com a tua skin), o lugar e as balas; o rato deixa de rodar a câmara e basta um movimento rápido a partir do centro para apontar uma fatia; largar o Alt (ou clicar) pega nela, e ela substitui a do seu lugar. O centro é a faca. O que fica em cada direção escolhe-se em **Teclas e comando › Roda de armas** (guardado em `dr_roda`); a tecla também se pode mudar.
- Ordem do menu: USP, Glock 18, Mauser C96, Scorpion Evo 3, Benelli Supernova, AK-47, HK416, G36, G3, Laser, Espada longa, Faca. No Gun Race a arma vem com o nível; no Dogfight todos voam.
- A HK416 usava na rede o mesmo código do GAU-8 do A-10: os outros jogadores viam e ouviam as balas dela como o canhão. Passou a ter código próprio.
- Recarregar a meio (R) deita fora as balas que sobravam no carregador, como numa arma a sério.

## Frota da FAP (aeronaves)
Nove aeronaves à escala (comprimida) do mapa, com física por classe: **jato** (com pós-combustão), **hélice**, **pesado** (lento a responder) e **helicóptero** (paira). Os maiores são alvos maiores mas têm mais vida.

| Aeronave | Classe | Armas | Vida |
|---|---|---|---|
| F-16M | jato | canhão M61 20 mm + 2 mísseis AIM-9 (guiados) | 80 |
| Chipmunk Mk20 | hélice | metralhadoras | 100 |
| Epsilon TB-30 | hélice | metralhadoras + 4 foguetes | 85 |
| AW119 Koala | helicóptero | metralhadora 12,7 mm + 6 foguetes | 100 |
| EH-101 Merlin | helicóptero | duas M3M .50 nas portas (alternam esquerda/direita, disparam até 90° para os lados, mais cadência e precisão) | 180 |
| C-295M | pesado | metralhadoras pesadas .50 | 185 |
| P-3C Orion | pesado | .50 + 4 foguetes | 200 |
| KC-390 | pesado a jato | metralhadoras pesadas .50 | 210 |
| C-130H | pesado | metralhadoras pesadas .50 | 240 |
- As torres dos aviões disparam **balas explosivas**: rebentam onde batem com clarão, bola de fogo, faíscas e fumo (também nos tiros dos outros jogadores), maiores e mais graves conforme o calibre: 7,62 mm (Chipmunk, TB-30), .50 (helicópteros e pesados) e 20 mm (F-16).

### Pilotagem
- **Trem de aterragem (R)**: recolhido, a aeronave fica mais rápida (+14% no jato, +16% nos de hélice, +15% nos pesados, +10% no Merlin), acelera melhor e perde menos velocidade quando cortas o motor. Leva entre 0,9 s (F-16) e 2,1 s (pesados) a subir ou descer. No chão não recolhe. O Chipmunk (trem fixo) e o Koala (esquis) não têm trem recolhível.
- Perto do chão, devagar e a descer com o trem recolhido, soa um aviso e o HUD mostra **BAIXA O TREM!**. Aterrar de barriga causa dano, o avião arrasta-se com faíscas e não acelera até baixares o trem.
- **Travões e aerofreio**: S com o motor no mínimo trava no chão e abre o aerofreio no ar (mais forte no F-16, fraco nos pesados).
- **Pós-combustão (F-16)**: dá para cerca de 8 s seguidos. Recupera sozinha e só volta a acender acima de 30% (o HUD mostra **PC %**).
- **Armas aquecem**: fogo contínuo aquece a arma (o canhão do F-16 em ~3,7 s, as .50 em ~5 s, as metralhadoras ligeiras em ~8 s). Quente dispersa mais; a 100% bloqueia até arrefecer. Rajadas curtas não aquecem.
- **Dano**: abaixo de 40% de vida o motor perde até 15% de potência e de viragem (HUD: DANIFICADO).
- **Helicópteros**: efeito de solo (perto do chão descem mais devagar e sobem melhor) e sobem melhor quando já vão a andar.

Afinar velocidade, viragem, vida e armas em `src/game.html` (`FM`, `GUN`, `SEC` e `FLEET`; `gearUp`, `gearT` e `brake` em `FM`, `heat` em `GUN`). No RAID o Chipmunk continua a ser o avião da secretária.

## Carga do C-130, AWP e medkits (os dois modos)
- Aos 45 s (e 60 s depois de cada caixa ser apanhada) passa um **C-130 da FAP** que larga uma caixa de paraquedas na cama 1, na cama 2 ou na secretária (aparece no radar a amarelo).
- Quem lhe tocar primeiro fica com a **AWP**: substitui a arma principal até morreres. Um tiro mata (os bosses aguentam vários: 20 de dano cada). Sem mira é muito imprecisa; com mira e parado é certeira. Depois de cada tiro manobra a culatra (1,45 s) e volta à mira sozinha.
- **Medkits** (estojos brancos com cruz verde, também no radar): aparecem em sítios ao calhas onde se anda (6 no quarto, 6 nas casas de banho, repartidos 2/2/2 pelo balneário, pelo corredor e pelas sanitas para o Payload não favorecer os ALUNOS, 9 no anfiteatro). Por cima de cada um há um ícone que se vê de longe e através das paredes (mais apagado quando está tapado). Tocar num dá **+40 de vida** (com a vida cheia não o gastas). Depois de apanhado volta 14 s depois noutro sítio. Online o servidor decide quem chegou primeiro e todos veem os medkits nos mesmos sítios (secção MEDKITS em `src/game.html`, mensagens `mk`/`mkT`/`mkS` em `server/server.js`).
- **Cimo do roupeiro**: só lá se chega de Chipmunk. Tem pista marcada (aterra no sentido do comprimento), uma mala e uma caixa como cobertura.

## Vitórias e campeão da sala
- O quadro (Tab e fim da partida) tem a coluna **V**: vitórias de cada jogador nesta sala (RAID: a equipa toda, quando limpa as 10 vagas; DEATHMATCH: acabar em 1.º com pelo menos 1 abate). Sair da sala põe a contagem a zero.
- Quem tem mais vitórias é o **campeão** 👑 (coroa no quadro e no nome; em empate, todos os empatados): aura dourada e **G3 dourada** (o laser em ouro) com disparo cintilante.
- Nos outros jogadores vê-se a arma que têm na mão.
- Cada inimigo abatido mostra uma caveira vermelha por cima durante 4 s, que depois desvanece.

## Postos da Força Aérea

- Todos começam a **Soldado**. Há 23 postos, como na FAP: Praças (Soldado → Cabo-Adjunto), Sargentos (2.º Furriel → Sargento-Mor), Capitães e Subalternos (Aspirante → Capitão), Oficiais Superiores (Major → Coronel) e Oficiais Generais (Brigadeiro-General → Marechal). Botão **🎖 POSTOS** no menu mostra todos, com as divisas e os pontos de cada um.
- Sobe-se a jogar **FREE FOR ALL** com conta. No fim de cada ronda o servidor compara cada jogador com cada adversário pela classificação final (Elo): ganhar a quem tem posto mais alto dá muitos pontos (até ~48), ganhar a quem está muito abaixo quase nada; perder para quem está muito abaixo custa muito. Para contar é preciso pelo menos 2 jogadores e 1 abate. Convidados contam como adversários de 0 pontos, mas não ganham posto.
- Limiares: 2.º Cabo 100 · 1.º Cabo 220 · Cabo-Adjunto 360 · 2.º Furriel 520 · Furriel 700 · 2.º Sargento 900 · 1.º Sargento 1120 · Sargento-Ajudante 1360 · Sargento-Chefe 1620 · Sargento-Mor 1900 · Aspirante 2200 · Alferes 2520 · Tenente 2860 · Capitão 3220 · Major 3600 · Tenente-Coronel 4000 · Coronel 4450 · Brigadeiro-General 4950 · Major-General 5500 · Tenente-General 6100 · General 6800 · Marechal 7600. Afinar em `client/ranks.js` (`LIST` e `ELO`).
- O posto aparece na conta (com barra até ao próximo), na lista de salas, na lista de jogadores da sala, por cima da cabeça dos jogadores e nos quadros (TAB e fim da partida, com os pontos ganhos/perdidos). Fica guardado na conta (`rp` em `data/profiles.json`).

## Arsenal: caixas, skins, facas e trocas

- Aba **Arsenal** do menu (só com conta): vestiário, inventário e trocas. A aba **Cases** mostra as caixas e o que sai em cada uma. Três separadores: **Inventário** (equipar/tirar e vender), **Caixas** (abrir e comprar) e **Trocas**.
- **Créditos** 🪙: no fim de cada ronda, **4 por minuto jogado** (até 30 min) × **1,6 se ganhaste** ou **0,8 se perdeste/empataste** (mínimo 3; ex.: 5 min a ganhar = 32, a perder = 16); mais +2 por abate (`EARN` em `server/inventory.js`); subir de posto e conquistas também pagam (ver Recompensas por progressão). Contas novas começam com 150 🪙 e uma caixa de cada. A cada **3 rondas** jogadas ganhas uma caixa grátis. Comprar uma caixa custa **120 🪙**.
- **Asas** (`wings`, Lendárias: `x_fap` na Caixa Esquadra, `x_dragao` na Caixa Delírio): saltar outra vez no ar abre-as. Até 6 s de voo sem levar nem dar dano; recuperam em 24 s (`WING` em `client/skins.js`). O servidor confirma que estão equipadas e conta o depósito (`wingSt` em `server/server.js`). Fora do competitivo e do dogfight; na Arena de Treino, `/give asas`.
- **Vista em 3.ª pessoa**: tecla **V**, 👤 no telemóvel: costas, cara, 1.ª pessoa (`tpsCam` em `src/game.html`; guardada no aparelho). No competitivo é sempre 1.ª pessoa. O colete e o capacete comprados veem-se no corpo.
- **Skins animadas**: as raras, épicas, lendárias e as facas mexem-se na mão (padrão a correr, cor a rodar, brilho a passar e pulsar; `anim()` em `client/skins.js`, shader em `skinMat()`); no inventário têm a etiqueta ✦ ANIMADA. As militares têm grão, riscos e desgaste.
- **Duas caixas**: **Caixa Esquadra** (militar a sério: camuflados, digital, carbono, Esquadrilha, Cruz de Cristo, Marechal, Águia Real) e **Caixa Delírio** (troll e fantástica: pastilha elástica, cartão, pizza, banana, néon, galáxia, unicórnio, holograma, **Androide** para a AWP, inspirada na Asiimov, e **Lenda do Dragão** para a AWP, inspirada na Dragon Lore).
- **Caixas de uniformes** (120 🪙 cada; também saem na caixa grátis, que passa a ser qualquer uma das 4): **Caixa Fardas** — Paraquedista, Ártico, Deserto (Comuns), Farda Branca de Verão, Piloto de Caça (Invulgares), Busca e Salvamento (Rara), Atirador Ghillie (Épica), **Operações Especiais** (Lendária); **Caixa Palhaçada** — Pijama, Turista Havaiano, Fato de Banana (Comuns), Palhaço, Astronauta (Invulgares), Dinossauro Insuflável (Rara), Rei do Disco (Épica), **Capitão Bacalhau** (Lendária). Não têm facas: os 0,3% passam para a Lendária (1,5%). Um uniforme que saia fica no Inventário (filtro Uniformes) e desbloqueia-o no vestiário: **Vestir** no Arsenal ou no vestiário. Vende-se e troca-se como as skins; se venderes ou trocares o que tens vestido, voltas ao Instrução. O servidor só aceita um uniforme das caixas a quem o tem (`fixOutfit`/`owned` em `server/profiles.js`); sem conta só os 11 de todos.
- **Probabilidades** (iguais nas caixas de skins; dentro de cada raridade, todas as skins têm a mesma chance): Comum 55% · Invulgar 25% · Rara 13% · Épica 5,5% · Lendária 1,2% · **★ Faca 0,3%** (a mais rara). Lenda do Dragão: 0,6% por caixa; uma faca concreta (modelo + acabamento): 0,015%.
- **Facas**: Karambit, Borboleta, Baioneta e Faca da Messe (de cozinha). Acabamentos na Esquadra: Têmpera, Teia Carmesim, Matança, Noturna. No Delírio: Fade, Doppler, Fade Mármore, Dente de Tigre, Ultravioleta. Quem não tem faca usa a **Faca de Combate** (aço) de série.
- Abrir uma caixa mostra a fita a rodar até ao item e, no fim, **o que saiu ao lado do que tens equipado** nesse lugar (com o botão Equipar, ou «Já equipada»). **O sorteio é feito no servidor** (`crypto.randomInt`), não no navegador. Vender dá: Comum 8 · Invulgar 20 · Rara 50 · Épica 140 · Lendária 400 · Faca 1500 🪙.
- **Uma skin por arma**: USP (as skins da antiga "Arma" do laser passaram para ela), Glock 18 (4 skins próprias), Mauser C96, Scorpion Evo, Benelli Supernova (4 skins próprias), AK-47 (4 skins próprias), HK416, G36, G3, Laser, AWP, espada longa, escudo (só se usa no RAID) e faca; 28 skins novas para as armas novas, nas duas caixas. As skins veem-se na tua mão e nos outros jogadores em 3.ª pessoa (que agora seguram o modelo verdadeiro da arma). A **G3 dourada do campeão** passa por cima da skin.
- **Trocas**: em Trocas › Nova proposta escolhe um jogador, toca nos teus itens e nos dele (até 12 de cada lado), junta créditos e uma mensagem. Quem recebe vê um número vermelho no botão Arsenal e pode **Aceitar** ou **Recusar**; quem propôs pode **Cancelar**. Ao aceitar, o servidor volta a confirmar que os itens e os créditos ainda existem. As propostas duram 24 h e perdem-se se o servidor reiniciar (os itens nunca se perdem).
- Fica guardado na conta (`arsenal` em `data/profiles.json`). Afinar raridades, preços e skins em `client/skins.js`; créditos e caixa grátis em `server/inventory.js` (`EARN`, `CRATE_EVERY`).

## Recompensas por progressão
- Tudo em `server/rewards.js`; as listas e os valores em `client/ranks.js` (`ACH`, `PROMO_CR`). Cada coisa paga **uma vez por conta**: o que já foi pago fica em `rw` de cada conta em `data/profiles.json` (`ach` conquistas feitas, `car`/`comp` último posto pago, `rec` recordes pagos por dia, `raidDay` último raid do dia pago, `news` o que ganhou enquanto estava fora).
- **Conquistas** (aba Postos, painel CONQUISTAS): 22 metas de abates, vitórias, rondas, assistências, dano, melhor série de sempre, raids feitos e raids limpos. Cada uma dá 1 a 3 caixas (qualquer das 4).
- **Subir de posto**: patente de carreira (XP) e posto competitivo (Elo, pelo melhor de sempre `rpPeak`, para descer e voltar a subir não pagar outra vez) dão **25 🪙 × n.º do posto** (2.º Cabo 25 … Marechal 550; de Soldado a Marechal são 6325 🪙 em cada um).
- **Recordes batidos**: 1 caixa por bater um recorde de sempre do servidor (maior série, mais abates, mais dano e mais vitórias num dia; não as mortes nem a sorte nas caixas), um recorde pessoal do RAID (por tabela de vagas e equipa) ou o 1.º lugar de uma tabela do RAID. No máximo 1 caixa por recorde por dia.
- **Caixa do dia**: 1 caixa no primeiro dia em que entras (ou acabas uma ronda) em cada dia de Lisboa (`rw.day`). Retroativo: quem já tinha conta recebeu 1 caixa por cada dia entre a criação da conta e a última visita (no máximo 30).
- **Raid do dia**: o primeiro raid de cada dia (dia de Lisboa, pelo menos 1 vaga limpa) dá 1 caixa.
- **Retroativo**: ao arrancar, as contas que ainda não têm `rw` recebem tudo o que já tinham feito (conquistas, postos e os recordes que têm agora). Quem está fora vê um aviso ao entrar. A Arena de Treino não conta para nada disto.

## Recordes RAID

- Aba **Records** → **Recordes RAID**: o melhor raid de cada **conta**, ordenado pelas **vagas limpas**, depois pelo tempo (menos é melhor), depois pela precisão. Há uma tabela por **n.º de vagas** (5, 10 ou 15) e filtros por **tamanho da equipa** (Solo, 2–4, 5–10, 11–25: cada conta tem o seu melhor em cada grupo, para um raid a solo não ser comparado com um de 20) e por aparelho. Mostra também quantos jogadores tinha a equipa e quantos raids contaram.
- O relógio é do servidor: começa quando o 1.º jogador da sala entra em jogo e para quando o raid acaba (DEVORADOR abatido ou equipa toda abatida). Conta a partir de 1 vaga limpa, também nas derrotas, para todos os que jogaram, cada um com a sua precisão.
- No fim aparece o teu resultado e se foi **novo recorde pessoal** (com a posição na tabela).
- Fica em `data/profiles.json` (campo `raidBy` de cada conta, `'<vagas>:<grupo>'` → recorde; `raid` guarda o melhor de todos para o perfil; os recordes de antes passaram para a tabela de 10 vagas ao arrancar; os recordes do antigo co-op foram apagados: o servidor limpa o campo `coop` ao arrancar). Também em `http://<ip>:8080/leaderboard.json` (lista `raid`).
- **Aparelho**: 📱 telemóvel, 💻 PC, 📱💻 os dois na mesma ronda. Aparece nos recordes (com filtro), feitos do dia, perfis, salas e quadros. É o que o próprio jogo indica. Recordes anteriores a este registo mostram "—".

## Menu: abas, feitos do dia, perfis, novidades e música
- **Abas**: Jogar, Arsenal, Cases, Postos, Records e Jogadores. O ponto numa aba diz que há caixas por abrir, patente nova por ver ou mais alguém online.
- **Jogar**: 1) modo e opções, 2) mapa, **ENTRAR** (junta-te a uma sala igual ou abre uma) ou **Criar sala**. A escolha fica guardada no aparelho. Modo novo: um cartão em `#modeTiles` e as opções em `#modeOpts` (`src/partA.html`). Mapa novo: uma linha em `PMAPS` (`src/game.html`).
- **Postos**: a **patente de carreira** é XP das estatísticas da conta (abate 10, assistência 5, ronda 20, vitória 50), conta em todos os modos e nunca desce. **Bónus de sala**: no fim da partida o XP dela vale 1,2x com 3–4 pessoas ativas, 1,4x com 5 e 1,5x com 6 ou mais (`roomMult()`; bots e AFK não contam; não mexe no Elo nem nos créditos). É só do menu: o posto que aparece no jogo é o **competitivo**, do Free For All.
- **Records**: **Hall of Fame** com os 10 melhores em K/D (mínimo 5 rondas), abates, vitórias e rondas (`hall()` em `server/profiles.js`).
- **Feitos do dia**: os melhores e os piores de hoje no servidor (mais abates, maior série, mais dano, mais vitórias, melhor ala, sorte e azar nas caixas, mais mortes, pacifista, quem mais jogou…), com uma frase para cada um, e os **recordes de sempre** do servidor. O dia é o de Lisboa: à meia-noite os feitos recomeçam, os recordes ficam. Guardado em `data/daily.json` (`server/daily.js`).
- **Perfil de jogador**: clica num nome na aba Jogadores ou no Hall of Fame para ver a carreira, o dia de hoje, o posto e o arsenal dessa conta.
- **Novidades**: o que mudou em cada versão, escrito em `src/partA.html` (`#devList`). Quem fizer uma alteração visível acrescenta lá uma entrada.
- **Música**: tema de guerra no menu, gerado no navegador (sem ficheiros de áudio). Liga/desliga em **Definições** (♪ MÚSICA).

## Voz por proximidade
- Voz por proximidade entre jogadores da mesma sala (direto P2P; se não ligar, passa pelo servidor).
- Últimas palavras: quem te mata ouve-te a volume total durante 2,5 s.

## Como funciona o online
- Um dos navegadores é o "anfitrião do mundo" (marcado com ⚑): é ele que simula bots, bosses, vagas, aliados e avião.
  Se fechar ou esconder a janela, outro jogador passa a anfitrião automaticamente.
  Dica: uma janela ASSISTIR aberta no Lenovo é um bom anfitrião estável.
- Na pausa (ESC) online o jogo não para: ficas parado e vulnerável.
- Morrer: RENASCER volta ao jogo; quando a sala limpa o quarto, NOVA RONDA recomeça para todos.
- Fim de uma partida contra jogadores (quadro final): a ronda seguinte só começa quando todos carregarem em NOVA RONDA (o último a sair do quadro) ou passados 15 s; quem sair da sala deixa de contar (`NEXT_MS`, `nxtCheck()` em `server/server.js`).

## Arrancar sozinho no arranque (opcional)
Serviço de utilizador (sem sudo):
```bash
mkdir -p ~/.config/systemd/user && cp deploy/AFA_Dispensa_Royale.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now AFA_Dispensa_Royale
systemctl --user restart AFA_Dispensa_Royale    # depois de atualizar ficheiros
tail -f logs/server.log              # ou: journalctl --user -u AFA_Dispensa_Royale -f
```

## Créditos e licença
**Autores / DEVs** (os quatro, em pé de igualdade):

| Quem | GitHub | Papel |
| --- | --- | --- |
| **João Teixeira** | `joaooctaviot` | Autor / Dev |
| **Simão Clemente** | `SBClemente` | Autor / Dev |
| **Miguel Matias** | `Miguel-Matias` | Autor / Dev |
| **Pedro Carmo** | `Pedro14Carmo` | Autor / Dev |

<sub>Conceito e protótipo inicial: João Teixeira.</sub>

- **Quem testou o jogo:** João Berlim, Pedro Bernardo e João Belo.
- **Assistência de programação:** Claude (Anthropic).
- **Three.js r149** (MIT, © 2010-2023 three.js authors), embutido em `src/partA.html`.
- **Chipmunk 1319 "70 Aniversário"**: pintura comemorativa recriada a partir de fotos públicas do [scramble.nl](https://www.scramble.nl/) (nenhuma foto está incluída no jogo).

O jogo está licenciado sob **[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.pt)**: podes partilhar e adaptar, mantendo o crédito aos quatro autores e sem fins comerciais. Texto completo em [LICENSE](LICENSE); avisos de terceiros em [NOTICE](NOTICE).

## Colaborar
Vê o [CONTRIBUTING.md](CONTRIBUTING.md): como correr o jogo no teu PC e enviar alterações por Pull Request.

## Atualizar o servidor no Lenovo
Depois de aceitares um Pull Request:
```bash
cd ~/AFA_Dispensa_Royale && ./deploy/update.sh
```
Se houver novidades reinicia o jogo, mas só com todas as salas vazias: com gente lá dentro avisa e não muda nada (código 3).
`./deploy/update.sh agora` publica à força e desliga quem estiver a jogar: só para emergências.

Os separadores abertos recarregam sozinhos quando a página muda: só no menu, fora de salas, sem janelas abertas e após 10 s sem teclas nem toques.
O `src/build.js` grava a versão na página (`dr-build`) e o servidor anuncia-a em cada ligação.

Só da primeira vez, ligar a pasta do Lenovo ao GitHub. Substitui os ficheiros do jogo pelos do repositório; os `logs/` ficam:
```bash
cd ~/AFA_Dispensa_Royale
git init -b main
git remote add origin ENDERECO_DO_REPO
git fetch origin
git reset --hard origin/main
```

## Jogar fora de casa
Link público fixo (funciona em qualquer lado, sem instalar nada):

**https://lenovo.tail9a3253.ts.net:8443/**

Vem do **Tailscale Funnel** no Lenovo, que passa o tráfego para o jogo (porta 8080). O endereço não muda,
nem depois de reiniciar o Lenovo. Ver ou refazer a configuração:
```bash
tailscale funnel status
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:8080
```
