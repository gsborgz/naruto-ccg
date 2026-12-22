/**
 * Estado de uma partida em funções puras (sem rede, sem Redis, sem Math.random direto).
 *
 * Por enquanto é um "tabuleiro manual": os jogadores movem as próprias cartas entre as zonas, compram,
 * embaralham e buscam cartas no deck. As regras de turno (custos, batalha) virão por cima disto.
 *
 * Visibilidade (docs/REGRAS.md, "Zonas"):
 * - Vila, Campo de Batalha, Chakra, Descartes e Removidos: face para cima, todos veem;
 * - Mão e Baralho de Reforço: só o dono vê; o oponente vê só a contagem (a mão, também as cartas enquanto o dono a
 *   mostra: `showHand`);
 * - Deck e Prêmios de Batalha: face para baixo, ninguém vê (nem o dono); só a contagem.
 */


export type Side = 'host' | 'guest';

export const ZONES = [
  'deck',
  'hand',
  'village',
  'battlefield',
  'chakra',
  'discard',
  'rewards',
  'reinforcement',
  'removed',
] as const;
export type ZoneName = (typeof ZONES)[number];

const PUBLIC_ZONES: ReadonlySet<ZoneName> = new Set(['village', 'battlefield', 'chakra', 'discard', 'removed']);
const OWNER_ZONES: ReadonlySet<ZoneName> = new Set(['hand', 'reinforcement']);

/** Uma carta física na partida: `uid` único na partida, `cardId` aponta para o catálogo. */
export interface CardInstance {
  uid: string;
  cardId: string;
  /**
   * Time [Team] a que o Ninja pertence (só na Vila e no Campo de Batalha). Os membros de um Time ficam
   * juntos na zona, e o primeiro deles é o Ninja Líder. Ninja sem `team` = Time de 1.
   */
  team?: string;
  /**
   * Ninja Ferido [Injured]: a carta fica na horizontal (docs/REGRAS.md 3.5.4, "Dano e Ninjas Feridos").
   * Só na Vila e no Campo de Batalha; continua ferido ao voltar do Campo para a Vila.
   */
  injured?: true;
  /**
   * Ajuste manual do Poder (efeitos de cartas, ex.: +2/+2): soma no Poder do Time do Ninja. Os botões +/− do
   * Time mexem no Líder; se o Ninja sai do Time, o ajuste vai com ele. Só na Vila e no Campo de Batalha.
   */
  power?: number;
  /**
   * Moedas sobre a carta (docs/REGRAS.md 6.4 e 6.5): tipo → quantidade (sempre ≥ 1). O tipo é o nome
   * impresso ("Growth", "+1/+1", "Poison", "Bomb"…) ou "Ninja" (a Moeda Ninja das Missões Permanentes (X)).
   * Moedas de Poder ("Growth", "+N/+N", "-N/-N") somam no Poder do Time (`teamPower.ts`). Só na Vila e no
   * Campo de Batalha, e continuam com a carta entre as duas.
   */
  coins?: Record<string, number>;
  /**
   * Fortalecer: bônus no Poder impresso do Ninja, separado em Combate (o número da esquerda) e Suporte (o da direita),
   * como os efeitos que dão "+1/+0", "+0/+1", "+2/+2"... (pode ser negativo, para os que enfraquecem). Soma no Poder
   * do Time como as moedas de Poder (`teamPower.ts`): o Combate no Líder, o Suporte nos Apoios. Só na Vila e no Campo
   * de Batalha, e continua com a carta entre as duas. Sem campo: +0/+0.
   */
  boost?: Boost;
  /**
   * Coluna do Time no Campo de Batalha (0 = esquerda da tela, 1 = centro, 2 = direita), igual para os dois
   * jogadores (a mesa não é espelhada): um Time bloqueia o Time do oponente na mesma coluna. Só nos Ninjas
   * do Campo; todos os membros de um Time têm a mesma, e cada Time fica numa coluna (`normalizeTeams`).
   */
  lane?: number;
}

/** Fortalecimento de um Ninja (`CardInstance.boost`): quanto soma no Combate e no Suporte. */
export interface Boost {
  combat: number;
  support: number;
}

export type PlayerZones = Record<ZoneName, CardInstance[]>;

export interface GameState {
  version: 1;
  /** Zonas de cada jogador. No deck, o índice 0 é o topo. */
  players: Record<Side, PlayerZones>;
  /** Posição do Marcador de Turnos de cada jogador. */
  turn: Record<Side, number>;
  /** Jogador do turno, o Atacante [Attacker] (docs/REGRAS.md 3.1). O outro é o Bloqueador. */
  active: Side;
  /** Número do turno da partida (começa em 1 e sobe a cada "passar turno"). */
  turnNumber: number;
  /** Registro de jogo: as últimas jogadas (até `LOG_MAX`), da mais antiga para a mais nova. */
  log?: LogEntry[];
  /**
   * Prêmio de Batalha que cada jogador olhou por último (`peekReward`): só ele vê essa carta (`GameView.peek`),
   * enquanto ela continuar naquela Área de Prêmios.
   */
  peek?: Partial<Record<Side, { owner: Side; uid: string }>>;
  /**
   * Tokens do deck de cada jogador (ids das cartas, a parte Tokens do deck): não entram no Deck. Na partida, o dono
   * baixa quantas cópias quiser na Vila (`createToken`); só ele vê a lista.
   */
  tokens?: Partial<Record<Side, string[]>>;
  /** Último número usado nos uids dos Tokens baixados (`tokenUid`). */
  tokenSeq?: number;
  /** Fim da partida (`surrender`): quem venceu. Depois dele, nenhuma jogada é aceita. */
  result?: GameResult;
  /**
   * Mão à vista (`showHand`): o jogador está mostrando a mão ao oponente, que vê as cartas dela (as que entram e
   * saem também) até ele esconder ou passar o turno.
   */
  handShown?: Partial<Record<Side, true>>;
}

/** Como a partida terminou: o vencedor e o motivo (por enquanto, só a desistência do outro jogador). */
export interface GameResult {
  winner: Side;
  reason: 'surrender';
}

/** Uid de uma cópia de Token baixada na partida (`createToken`): `htk1`, `gtk2`... */
export function tokenUid(side: Side, n: number): string {
  return `${side[0]}tk${n}`;
}

/** A carta é uma cópia de Token baixada na partida? */
export function isTokenUid(uid: string): boolean {
  return /^[hg]tk\d+$/.test(uid);
}

/** Quantas entradas do registro de jogo ficam guardadas na partida. */
export const LOG_MAX = 80;

/**
 * Uma jogada no registro de jogo. Guarda o `cardId` das cartas (não o uid); quem vê o nome é decidido na
 * visão de cada jogador (`gameView`), com as mesmas regras das zonas.
 */
export interface LogEntry {
  /** Número da entrada na partida (sobe sempre, mesmo quando as antigas saem do registro). */
  n: number;
  who: Side;
  /** Turno da partida em que a jogada aconteceu. */
  turn: number;
  type: GameAction['type'];
  /** Cartas envolvidas (a primeira é a principal; no Time, o Líder primeiro). */
  cards?: string[];
  from?: ZoneName;
  to?: ZoneName;
  /** joinTeam: o Ninja do Time em que a carta entrou. */
  target?: string;
  /** setInjured: ferido (true) ou curado (false). */
  injured?: boolean;
  /** returnHand: quantas cartas voltaram (o oponente vê só isso, sem os nomes). */
  count?: number;
  /** adjustPower: quanto o Poder mudou (somado nas jogadas seguidas no mesmo Time). */
  delta?: number;
  /** returnReward e peekReward: de quem é a Área de Prêmios. */
  owner?: Side;
  /** peekReward: posição do Prêmio olhado na Área (1 = o primeiro que entrou). */
  slot?: number;
  /** reveal: de onde do Deck saíram as cartas. */
  position?: 'top' | 'bottom';
  /** boost: quanto o fortalecimento mudou (somado nas jogadas seguidas no mesmo Ninja). */
  boost?: Boost;
  /** setCoins: o tipo de moeda (`delta` diz quantas entraram ou saíram). */
  coin?: string;
  /** flip: o lado sorteado da Moeda Ninja. */
  result?: 'heads' | 'tails';
  /** showHand: mostrou (true) ou escondeu (false) a mão. */
  shown?: boolean;
}

/** Gerador de números em [0, 1). No servidor é criptográfico; nos testes, previsível. */
export type Rng = () => number;

export type GameAction =
  /**
   * Mover uma carta sua para outra zona. Com `before` (uid de uma carta na zona de destino), entra logo antes
   * do Time dessa carta: é o que reordena os Times na Vila e no Campo de Batalha. Sem `before`, entra por último
   * (na Vila e no Campo, também dentro da mesma zona: vai para o fim). No Deck, entra no topo, ou no fundo
   * com `bottom`. No Campo de Batalha, `lane` escolhe a coluna do Ninja (ver `CardInstance.lane`); o Time que
   * estava nela troca de coluna com ele.
   */
  | { type: 'move'; uid: string; to: ZoneName; before?: string; bottom?: boolean; lane?: number }
  | { type: 'draw' }
  | { type: 'shuffle' }
  | { type: 'search'; cardId: string }
  /**
   * Devolver a mão inteira ao Deck e embaralhar (docs/REGRAS.md 2, passo 4-A: o mulligan). A compra das
   * novas cartas continua manual. Com `bottom`, a mão vai para o fundo do Deck, na ordem da mão, **sem
   * embaralhar** (efeitos como "put your hand on the bottom of your Deck").
   */
  | { type: 'returnHand'; bottom?: boolean }
  /** Juntar o Ninja `uid` ao Time do Ninja `target` (arrastar uma carta para cima da outra). */
  | { type: 'joinTeam'; uid: string; target: string }
  /** Mover o Time inteiro do Ninja `uid` para outra zona (ex.: enviar para o Campo de Batalha). */
  | { type: 'moveTeam'; uid: string; to: ZoneName; before?: string; lane?: number }
  /** Tornar o Ninja `uid` o Ninja Líder do Time dele. */
  | { type: 'setLeader'; uid: string }
  /** Virar o Ninja `uid` para Ferido (horizontal) ou de volta para Saudável. */
  | { type: 'setInjured'; uid: string; injured: boolean }
  /**
   * Prêmio de Batalha para o OPONENTE (docs/REGRAS.md 3.5.4): uma carta sua vai para a Área de Prêmios
   * dele, face para baixo. Sem `uid`, vai a carta do topo do seu Deck (o caso normal).
   */
  | { type: 'giveReward'; uid?: string }
  /**
   * Passar uma carta sua para a MÃO do oponente (efeitos como "put this card into your opponent's hand"): a carta
   * sai das suas zonas e passa a ser dele, que a usa como uma carta dele (move, joga, descarta). O uid continua o
   * mesmo, então o design e o sleeve continuam os do deck de onde ela veio. Os dois jogadores veem qual carta foi.
   * Tokens não podem ser passados (só existem na Vila e no Campo de Batalha).
   */
  | { type: 'giveToOpponent'; uid: string }
  /**
   * Mostrar a mão ao oponente (efeitos como "reveal your hand"), com `show: true`, ou escondê-la de novo: enquanto
   * está à vista, o oponente vê as cartas da sua mão (`GameState.handShown`). Passar o turno esconde.
   */
  | { type: 'showHand'; show: boolean }
  /**
   * Devolver um Prêmio de Batalha (ex.: dado por engano): a última carta que entrou na Área de Prêmios de
   * `owner` (ou, com `uid`, essa carta, depois de olhá-la com `peekReward`) volta, face para baixo, ao topo do
   * Deck do dono da carta (o oponente de `owner`); com `to: 'hand'`, vai para a mão dele (o "Recuperar" do
   * Prêmio olhado). Qualquer um dos dois pode devolver, de qualquer uma das Áreas.
   */
  | { type: 'returnReward'; owner: Side; uid?: string; to?: 'deck' | 'hand' }
  /**
   * Olhar o Prêmio de Batalha na posição `index` (0 = o primeiro que entrou) da Área de `owner`: só quem
   * olhou vê a carta (`GameView.peek`) e o registro anota que ele olhou (o nome, só para ele).
   */
  | { type: 'peekReward'; owner: Side; index: number }
  /**
   * Revelar `count` cartas do topo ou do fundo do seu Deck: elas vão para a sua Vila, face para cima, na ordem
   * do Deck (a primeira é a de cima), para os dois jogadores verem. Depois, cada uma é movida à mão.
   */
  | { type: 'reveal'; from: 'top' | 'bottom'; count: number }
  /** Aumentar (`delta` > 0) ou diminuir o Poder do Time do Ninja `uid` (o ajuste fica no Líder). */
  | { type: 'adjustPower'; uid: string; delta: number }
  /**
   * Fortalecer o Ninja `uid` (na Vila ou no Campo de Batalha): soma `combat` no Combate e `support` no Suporte do
   * fortalecimento dele (`CardInstance.boost`), ex.: `{ combat: 1, support: 0 }` = +1/+0. Valores negativos tiram.
   */
  | { type: 'boost'; uid: string; combat: number; support: number }
  /**
   * Pôr (`delta` > 0) ou tirar moedas do tipo `kind` da carta `uid` (na Vila ou no Campo de Batalha).
   * Com 0 moedas, o tipo some da carta.
   */
  | { type: 'setCoins'; uid: string; kind: string; delta: number }
  /**
   * Jogar a Moeda Ninja [Flip] (docs/REGRAS.md 4.16): o servidor sorteia Cara [Heads] ou Coroa [Tails] e
   * anota no registro, para os dois verem. Qualquer jogador, a qualquer momento.
   */
  | { type: 'flip' }
  /** Subir (`delta` > 0) ou descer o SEU Marcador de Turnos (efeitos de cartas), entre 0 e `TURN_MAX`. */
  | { type: 'adjustTurn'; delta: number }
  /**
   * Baixar uma cópia de um Token do seu deck (`GameState.tokens`) na sua Vila: sem limite de cópias (no deck é 1 de
   * cada). A cópia que sai da Vila e do Campo de Batalha (mão, Deck, Descarte, Removidos...) deixa de existir.
   */
  | { type: 'createToken'; cardId: string }
  /**
   * Passar o turno (docs/REGRAS.md 3.6 N): só o Atacante. Avança o próprio Marcador de Turnos 1 casa e o
   * oponente vira o Atacante. O limite de 6 cartas na mão (3.6 M) não é cobrado: os jogadores se policiam.
   */
  | { type: 'passTurn' }
  /** Desistir [Surrender]: a partida termina e o oponente vence (`GameState.result`). Qualquer jogador, a qualquer momento. */
  | { type: 'surrender' };

export class GameError extends Error {}

const REWARDS_FROM_OPPONENT =
  'Os Prêmios de Batalha vêm do Deck do oponente: arraste a sua carta para a Área de Prêmios dele.';
const REWARDS_LOCKED = 'Cartas na Área de Prêmios ficam lá (face para baixo).';

function otherSide(side: Side): Side {
  return side === 'host' ? 'guest' : 'host';
}

/**
 * docs/REGRAS.md 3.4 F: cada Time tem de 1 a 3 Ninjas (na Vila, o número de Times é livre). É só referência:
 * a arena não barra Times maiores, porque há efeitos que permitem mais Ninjas (ex.: Marionetes fora do limite).
 */
export const TEAM_MAX = 3;
/** docs/REGRAS.md 3.5.1: até 3 Times enviados à Batalha por turno. */
export const BATTLEFIELD_MAX_TEAMS = 3;

/** Zonas onde existem Times. */
const TEAM_ZONES: ReadonlySet<ZoneName> = new Set(['village', 'battlefield']);

/** O que as ações precisam saber do catálogo. */
export interface CardRules {
  isNinja: (cardId: string) => boolean;
  /**
   * Moedas Ninja com que a carta entra na Vila: o X de uma Missão "Permanent (X)" (docs/REGRAS.md 6.4).
   * 0 (ou sem a função) = nenhuma.
   */
  permanentCoins?: (cardId: string) => number;
}

const ANY_CARD: CardRules = { isNinja: () => true };

/** Tipo da Moeda Ninja das Missões Permanentes (X). */
export const NINJA_COIN = 'Ninja';
/**
 * Atalhos de moeda na tela, por tipo de carta (qualquer outra é digitada como impressa, ex.: "+1/+1",
 * "Bomb"): nos Ninjas, Growth e Poison; nas outras cartas (Missões Permanentes, Clientes), a Moeda Ninja.
 */
export const COIN_SUGGESTIONS = { ninja: ['Growth', 'Poison'], other: [NINJA_COIN] } as const;
/** Mais moedas de um tipo numa carta. */
export const COINS_MAX = 99;
/** Mais tipos de moeda diferentes numa carta. */
export const COIN_KINDS_MAX = 12;
/** Maior nome de tipo de moeda. */
export const COIN_NAME_MAX = 24;

/**
 * Nome do tipo de moeda arrumado: sem espaços sobrando, sem aspas em volta e com o sinal de menos comum
 * ("−1/−1" vira "-1/-1"). Vazio, longo demais ou com caracteres de controle: `null`.
 */
export function coinKind(raw: string): string | null {
  const kind = raw
    .replace(/[−–]/g, '-')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!kind || kind.length > COIN_NAME_MAX || /[\u0000-\u001f\u007f]/.test(kind)) return null;
  return kind;
}

/** Chave do grupo de uma carta: o Time dela, ou ela mesma (Time de 1). */
function groupKey(c: CardInstance): string {
  return c.team ?? `solo:${c.uid}`;
}

/** Quantos Times (de Ninjas) há numa zona: outras cartas não contam. */
export function countTeams(cards: readonly CardInstance[], isNinja: (cardId: string) => boolean): number {
  return teamGroups(cards.filter((c) => isNinja(c.cardId))).length;
}

/** Cartas de uma zona agrupadas por Time, na ordem da zona (o primeiro de cada grupo é o Líder). */
export function teamGroups(cards: readonly CardInstance[]): CardInstance[][] {
  const groups = new Map<string, CardInstance[]>();
  for (const c of cards) {
    const key = groupKey(c);
    const g = groups.get(key);
    if (g) g.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()];
}

/** O estado de uma carta na mesa, além do uid e do id (ver `CardInstance`). */
type CardState = Partial<Pick<CardInstance, 'team' | 'power' | 'coins' | 'lane' | 'boost'>> & { injured?: boolean };

/** Uma carta só com os campos dados (sem `team`/`injured`/`power`/`coins`/`boost`/`lane` indefinidos no JSON). */
function card(uid: string, cardId: string, state: CardState = {}): CardInstance {
  const { team, injured, power, coins, lane, boost } = state;
  return {
    uid,
    cardId,
    ...(team ? { team } : {}),
    ...(injured ? { injured: true as const } : {}),
    ...(power ? { power } : {}),
    ...(coins && Object.keys(coins).length > 0 ? { coins } : {}),
    ...(boost && (boost.combat || boost.support) ? { boost: { combat: boost.combat, support: boost.support } } : {}),
    ...(lane !== undefined ? { lane } : {}),
  };
}

/** A mesma carta com outro Time/estado, mantendo o resto (Ferido, ajuste de Poder, moedas, Fortalecer e coluna). */
function keep(
  c: CardInstance,
  patch: { team?: string | null; injured?: boolean; power?: number; lane?: number | null; boost?: Boost | null },
): CardInstance {
  return card(c.uid, c.cardId, {
    team: patch.team === null ? undefined : (patch.team ?? c.team),
    injured: patch.injured ?? c.injured,
    power: patch.power ?? c.power,
    coins: c.coins,
    boost: patch.boost === null ? undefined : (patch.boost ?? c.boost),
    lane: patch.lane === null ? undefined : (patch.lane ?? c.lane),
  });
}

/** Colunas do Campo de Batalha (uma por Time). */
export const LANES = 3;
/** Coluna que um Time sem coluna escolhida ocupa: o centro primeiro, depois a esquerda e a direita. */
const LANE_PREFERENCE = [1, 0, 2];

function isLane(x: unknown): x is number {
  return Number.isInteger(x) && (x as number) >= 0 && (x as number) < LANES;
}

/**
 * Cada Time do Campo de Batalha numa coluna diferente: o Time fica com a coluna do primeiro membro que tem
 * uma (se ainda estiver livre, na ordem da zona); os outros vão para as livres, o centro primeiro. Fora do
 * Campo (e em cartas que não são Ninja) não há coluna.
 */
function assignLanes(zones: PlayerZones, isNinja: (cardId: string) => boolean) {
  const groups = teamGroups(zones.battlefield.filter((c) => isNinja(c.cardId)));
  const taken = new Set<number>();
  const laneOf = new Map<CardInstance[], number | undefined>();
  const pending: CardInstance[][] = [];
  for (const g of groups) {
    const lane = g.find((c) => c.lane !== undefined)?.lane;
    if (isLane(lane) && !taken.has(lane)) {
      taken.add(lane);
      laneOf.set(g, lane);
    } else pending.push(g);
  }
  for (const g of pending) {
    const lane = LANE_PREFERENCE.find((l) => !taken.has(l));
    if (lane !== undefined) taken.add(lane);
    laneOf.set(g, lane);
  }
  const byUid = new Map<string, number | undefined>();
  for (const [g, lane] of laneOf) for (const c of g) byUid.set(c.uid, lane);
  for (const zone of ZONES) {
    zones[zone] = zones[zone].map((c) => {
      const lane = zone === 'battlefield' ? byUid.get(c.uid) : undefined;
      return lane === c.lane ? c : keep(c, { lane: lane ?? null });
    });
  }
}

/**
 * Limpa Times desfeitos e estados fora de lugar: fora da Vila/Campo não há Time nem Ninja Ferido,
 * um Time de 1 é só um Ninja, e cada Time do Campo fica numa coluna.
 */
function normalizeTeams(zones: PlayerZones, rules: CardRules = ANY_CARD) {
  for (const zone of ZONES) {
    const counts = new Map<string, number>();
    for (const c of zones[zone]) if (c.team) counts.set(c.team, (counts.get(c.team) ?? 0) + 1);
    const here = TEAM_ZONES.has(zone);
    zones[zone] = zones[zone].map((c) => {
      const team = here && c.team && (counts.get(c.team) ?? 0) >= 2 ? c.team : undefined;
      const injured = here && !!c.injured;
      const power = here ? (c.power ?? 0) : 0;
      const coins = here ? c.coins : undefined;
      const boost = here ? c.boost : undefined;
      return team === c.team && injured === !!c.injured && power === (c.power ?? 0) && coins === c.coins && boost === c.boost
        ? c
        : card(c.uid, c.cardId, { team, injured, power, coins, boost, lane: c.lane });
    });
  }
  assignLanes(zones, rules.isNinja);
}

/**
 * Antes de pôr `movers` na coluna `lane` do Campo: o Time que está nela vai para a coluna de onde os
 * `movers` saíram (troca), se eles eram o Time inteiro; senão, para uma coluna livre (`assignLanes`).
 */
function clearLane(zones: PlayerZones, lane: number, movers: CardInstance[], wholeTeamLeft: boolean) {
  const moverUids = new Set(movers.map((c) => c.uid));
  const from = movers.find((c) => c.lane !== undefined)?.lane;
  const swap = wholeTeamLeft && from !== undefined && from !== lane ? from : null;
  zones.battlefield = zones.battlefield.map((c) =>
    !moverUids.has(c.uid) && c.lane === lane ? keep(c, { lane: swap }) : c,
  );
}

function checkBattlefield(zones: PlayerZones, rules: CardRules) {
  if (countTeams(zones.battlefield, rules.isNinja) > BATTLEFIELD_MAX_TEAMS) {
    throw new GameError(`No máximo ${BATTLEFIELD_MAX_TEAMS} Times no Campo de Batalha.`);
  }
}

/** Mais cartas que dá para revelar de uma vez (um Deck tem 50). */
export const REVEAL_MAX = 60;

/** Maior ajuste manual de Poder num Ninja (para cima ou para baixo). */
export const POWER_MOD_MAX = 99;
/** Maior fortalecimento (para mais ou para menos) em Combate ou Suporte. */
export const BOOST_MAX = 99;

/** Cartas compradas na preparação (docs/REGRAS.md 2.3). */
export const OPENING_HAND = 6;
/**
 * Teto do Marcador de Turnos (começa em 0). O jogo não tem limite de turnos: isto só
 * protege o estado de valores absurdos. A barra da arena mostra `TURN_PIPS` casas.
 */
export const TURN_MAX = 99;
/** Casas desenhadas na barra do Marcador; acima disso, vale o número. */
export const TURN_PIPS = 10;

/** Jogador do turno. Partidas criadas antes do campo existir começam pelo anfitrião. */
export function activeSide(game: GameState): Side {
  return game.active ?? 'host';
}

/** Fisher–Yates com o gerador dado. Não altera o original. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function emptyZones(): PlayerZones {
  return Object.fromEntries(ZONES.map((z) => [z, []])) as unknown as PlayerZones;
}

/**
 * Prepara a partida: cada deck vira cartas na Área do Deck (embaralhadas) e as cartas do Baralho de
 * Reforço vão para a zona de Reforço. Cada jogador compra a mão inicial.
 * Os Tokens (`isToken`) não entram no Deck: ficam na lista de Tokens do jogador (`GameState.tokens`), de onde ele
 * baixa cópias na Vila (`createToken`).
 */
export function createGame(
  decks: Record<Side, Record<string, number>>,
  isReinforcement: (cardId: string) => boolean,
  rng: Rng,
  isToken: (cardId: string) => boolean = () => false,
): GameState {
  const players = {} as Record<Side, PlayerZones>;
  const tokens: Record<Side, string[]> = { host: [], guest: [] };
  for (const side of ['host', 'guest'] as const) {
    const zones = emptyZones();
    let n = 0;
    const main: CardInstance[] = [];
    for (const [cardId, qty] of Object.entries(decks[side])) {
      if (isToken(cardId)) {
        if (qty > 0) tokens[side].push(cardId);
        continue;
      }
      for (let i = 0; i < qty; i++) {
        const card = { uid: `${side[0]}${++n}`, cardId };
        (isReinforcement(cardId) ? zones.reinforcement : main).push(card);
      }
    }
    zones.deck = shuffle(main, rng);
    zones.hand = zones.deck.splice(0, OPENING_HAND);
    players[side] = zones;
  }
  // Quem começa é sorteado (docs/REGRAS.md 2.3, passo 3).
  const active: Side = rng() < 0.5 ? 'host' : 'guest';
  return {
    version: 1,
    players,
    turn: { host: 0, guest: 0 },
    active,
    turnNumber: 1,
    ...(tokens.host.length || tokens.guest.length ? { tokens } : {}),
  };
}

/**
 * Põe `cards` na lista logo antes do Time da carta `before` (o primeiro membro dele), ou no fim se `before`
 * não estiver na lista.
 */
function insertBefore(list: CardInstance[], cards: CardInstance[], before: string | undefined) {
  const target = before ? list.find((c) => c.uid === before) : undefined;
  const index = target ? list.findIndex((c) => groupKey(c) === groupKey(target)) : -1;
  if (index < 0) list.push(...cards);
  else list.splice(index, 0, ...cards);
}

/** Cópias de Token só existem na Vila e no Campo de Batalha: a que foi para outra zona deixa de existir. */
function dropTokensOutOfPlay(zones: PlayerZones) {
  for (const zone of ZONES) {
    if (TEAM_ZONES.has(zone)) continue;
    if (zones[zone].some((c) => isTokenUid(c.uid))) zones[zone] = zones[zone].filter((c) => !isTokenUid(c.uid));
  }
}

function findCard(zones: PlayerZones, uid: string): { zone: ZoneName; index: number } | null {
  for (const zone of ZONES) {
    const index = zones[zone].findIndex((c) => c.uid === uid);
    if (index >= 0) return { zone, index };
  }
  return null;
}

/** Aplica uma ação do jogador `who` nas zonas DELE. Lança GameError se não for possível. */
/**
 * Aplica uma ação do jogador `who` e, se ela mudou algo, anota no registro de jogo. Lança GameError se não
 * for possível.
 */
export function applyGameAction(
  game: GameState,
  who: Side,
  action: GameAction,
  rng: Rng,
  rules: CardRules = ANY_CARD,
): GameState {
  if (game.result) throw new GameError('A partida terminou.');
  // Desistir: o oponente vence e a partida para (a mesa fica como estava).
  if (action.type === 'surrender') {
    const log = game.log ?? [];
    const n = (log.at(-1)?.n ?? 0) + 1;
    return {
      ...game,
      result: { winner: otherSide(who), reason: 'surrender' },
      log: [...log, { n, who, turn: game.turnNumber ?? 1, type: 'surrender' as const }].slice(-LOG_MAX),
    };
  }
  // Jogar a moeda não muda a mesa: só o registro, com o resultado.
  if (action.type === 'flip') {
    const log = game.log ?? [];
    const result = rng() < 0.5 ? ('heads' as const) : ('tails' as const);
    const n = (log.at(-1)?.n ?? 0) + 1;
    return { ...game, log: [...log, { n, who, turn: game.turnNumber ?? 1, type: 'flip' as const, result }].slice(-LOG_MAX) };
  }
  // Olhar um Prêmio também não muda a mesa: guarda o que o jogador viu e anota no registro.
  if (action.type === 'peekReward') {
    const rewards = game.players[action.owner].rewards;
    const seen = rewards[action.index];
    if (!seen) throw new GameError('Esse Prêmio não existe (a Área de Prêmios mudou).');
    const log = game.log ?? [];
    const n = (log.at(-1)?.n ?? 0) + 1;
    const entry: LogEntry = {
      n,
      who,
      turn: game.turnNumber ?? 1,
      type: 'peekReward',
      cards: [seen.cardId],
      from: 'rewards',
      owner: action.owner,
      slot: action.index + 1,
    };
    return {
      ...game,
      peek: { ...game.peek, [who]: { owner: action.owner, uid: seen.uid } },
      log: [...log, entry].slice(-LOG_MAX),
    };
  }
  // Mostrar ou esconder a mão não muda a mesa: só quem vê a mão e o registro (ao mostrar, com as cartas).
  if (action.type === 'showHand') {
    const shown = !!game.handShown?.[who];
    if (shown === action.show) return game;
    const { [who]: _was, ...others } = game.handShown ?? {};
    const handShown = action.show ? { ...others, [who]: true as const } : others;
    const log = game.log ?? [];
    const n = (log.at(-1)?.n ?? 0) + 1;
    const hand = game.players[who].hand.map((c) => c.cardId);
    const entry: LogEntry = {
      n,
      who,
      turn: game.turnNumber ?? 1,
      type: 'showHand',
      shown: action.show,
      ...(action.show ? { cards: hand, count: hand.length, from: 'hand' as const } : {}),
    };
    const { handShown: _old, ...rest } = game;
    return {
      ...rest,
      ...(Object.keys(handShown).length ? { handShown } : {}),
      log: [...log, entry].slice(-LOG_MAX),
    };
  }
  const next = applyAction(game, who, action, rng, rules);
  if (next === game) return game;
  // Reordenar na mesma zona sem mudar a ordem (ex.: soltar a última carta no fim): nada a fazer nem anotar.
  if ((action.type === 'move' || action.type === 'moveTeam') && action.to !== 'deck') {
    const from = findCard(game.players[who], action.uid)?.zone;
    if (from === action.to && JSON.stringify(game.players[who][from]) === JSON.stringify(next.players[who][from])) {
      return game;
    }
  }
  const entry = describe(game, next, who, action);
  const log = game.log ?? [];
  // Cliques seguidos no mesmo +/− (Poder do mesmo Time, moedas do mesmo tipo na mesma carta, Marcador de
  // Turnos, Fortalecer o mesmo Ninja) viram uma jogada só no registro.
  const last = log.at(-1);
  if (
    entry.type === 'boost' &&
    last?.type === 'boost' &&
    last.who === who &&
    last.turn === (game.turnNumber ?? 1) &&
    last.cards?.[0] === entry.cards?.[0]
  ) {
    const combat = (last.boost?.combat ?? 0) + (entry.boost?.combat ?? 0);
    const support = (last.boost?.support ?? 0) + (entry.boost?.support ?? 0);
    const rest = log.slice(0, -1);
    return { ...next, log: combat === 0 && support === 0 ? rest : [...rest, { ...last, boost: { combat, support } }] };
  }
  if (
    (entry.type === 'adjustPower' || entry.type === 'setCoins' || entry.type === 'adjustTurn') &&
    last?.type === entry.type &&
    last.who === who &&
    last.turn === (game.turnNumber ?? 1) &&
    last.cards?.[0] === entry.cards?.[0] &&
    last.coin === entry.coin
  ) {
    const delta = (last.delta ?? 0) + (entry.delta ?? 0);
    const rest = log.slice(0, -1);
    return { ...next, log: delta === 0 ? rest : [...rest, { ...last, delta }] };
  }
  const n = (log.at(-1)?.n ?? 0) + 1;
  return { ...next, log: [...log, { n, who, turn: game.turnNumber ?? 1, ...entry }].slice(-LOG_MAX) };
}

/** O que a jogada fez, lido do estado de ANTES (onde as cartas estavam) e do de depois. */
function describe(
  before: GameState,
  after: GameState,
  who: Side,
  action: GameAction,
): Omit<LogEntry, 'n' | 'who' | 'turn'> {
  const zones = before.players[who];
  const at = (uid: string) => {
    const found = findCard(zones, uid);
    return found ? { zone: found.zone, card: zones[found.zone][found.index] } : null;
  };
  switch (action.type) {
    case 'move': {
      const c = at(action.uid);
      return {
        type: 'move',
        cards: c ? [c.card.cardId] : [],
        from: c?.zone,
        to: action.to,
        ...(action.to === 'deck' && action.bottom ? { position: 'bottom' as const } : {}),
      };
    }
    case 'moveTeam': {
      const c = at(action.uid);
      if (!c) return { type: 'moveTeam', to: action.to };
      const key = groupKey(c.card);
      const members = zones[c.zone].filter((x) => groupKey(x) === key).map((x) => x.cardId);
      return { type: 'moveTeam', cards: members, from: c.zone, to: action.to };
    }
    case 'draw':
      return { type: 'draw', cards: zones.deck[0] ? [zones.deck[0].cardId] : [], from: 'deck', to: 'hand' };
    case 'search':
      return { type: 'search', cards: [action.cardId], from: 'deck', to: 'hand' };
    case 'reveal': {
      const n = Math.min(action.count, zones.deck.length);
      const cards = action.from === 'top' ? zones.deck.slice(0, n) : zones.deck.slice(zones.deck.length - n);
      return {
        type: 'reveal',
        cards: cards.map((c) => c.cardId),
        count: n,
        from: 'deck',
        to: 'village',
        position: action.from,
      };
    }
    case 'returnHand':
      return {
        type: 'returnHand',
        cards: zones.hand.map((c) => c.cardId),
        count: zones.hand.length,
        from: 'hand',
        to: 'deck',
        ...(action.bottom ? { position: 'bottom' as const } : {}),
      };
    case 'joinTeam': {
      const c = at(action.uid);
      const t = at(action.target);
      return { type: 'joinTeam', cards: c ? [c.card.cardId] : [], from: c?.zone, to: t?.zone, target: t?.card.cardId };
    }
    case 'setLeader':
    case 'setInjured': {
      const c = at(action.uid);
      return {
        type: action.type,
        cards: c ? [c.card.cardId] : [],
        from: c?.zone,
        ...(action.type === 'setInjured' ? { injured: action.injured } : {}),
      };
    }
    case 'giveToOpponent': {
      const c = at(action.uid);
      return { type: 'giveToOpponent', cards: c ? [c.card.cardId] : [], from: c?.zone, to: 'hand' };
    }
    case 'giveReward': {
      const c = action.uid ? at(action.uid) : zones.deck[0] ? { zone: 'deck' as const, card: zones.deck[0] } : null;
      return { type: 'giveReward', cards: c ? [c.card.cardId] : [], from: c?.zone, to: 'rewards' };
    }
    case 'returnReward': {
      // Com `uid` (o Prêmio olhado), quem devolveu sabe qual foi: o registro guarda a carta (só ele vê).
      const c = action.uid ? before.players[action.owner].rewards.find((x) => x.uid === action.uid) : undefined;
      return {
        type: 'returnReward',
        from: 'rewards',
        to: action.to ?? 'deck',
        owner: action.owner,
        ...(c ? { cards: [c.cardId] } : {}),
      };
    }
    case 'peekReward':
      return { type: 'peekReward', from: 'rewards', owner: action.owner, slot: action.index + 1 };
    case 'adjustPower': {
      const c = at(action.uid);
      const leader = c && zones[c.zone].find((x) => groupKey(x) === groupKey(c.card));
      return { type: 'adjustPower', cards: leader ? [leader.cardId] : [], from: c?.zone, delta: action.delta };
    }
    case 'boost': {
      const c = at(action.uid);
      return { type: 'boost', cards: c ? [c.card.cardId] : [], from: c?.zone, boost: { combat: action.combat, support: action.support } };
    }
    case 'setCoins': {
      const c = at(action.uid);
      return { type: 'setCoins', cards: c ? [c.card.cardId] : [], from: c?.zone, coin: action.kind, delta: action.delta };
    }
    case 'adjustTurn':
      return { type: 'adjustTurn', delta: after.turn[who] - before.turn[who] };
    case 'createToken':
      return { type: 'createToken', cards: [action.cardId], to: 'village' };
    case 'showHand':
      return { type: 'showHand', shown: action.show };
    case 'flip':
    case 'shuffle':
    case 'passTurn':
    case 'surrender':
      return { type: action.type };
  }
}

function applyAction(
  game: GameState,
  who: Side,
  action: GameAction,
  rng: Rng,
  rules: CardRules,
): GameState {
  const zones: PlayerZones = Object.fromEntries(ZONES.map((z) => [z, [...game.players[who][z]]])) as PlayerZones;
  const done = (extra?: Partial<GameState>): GameState => {
    dropTokensOutOfPlay(zones);
    normalizeTeams(zones, rules);
    checkBattlefield(zones, rules);
    return { ...game, ...extra, players: { ...game.players, [who]: zones } };
  };
  const mustFind = (uid: string) => {
    const at = findCard(zones, uid);
    if (!at) throw new GameError('Essa carta não é sua ou não está mais em jogo.');
    return at;
  };

  switch (action.type) {
    case 'move': {
      if (action.to === 'rewards') throw new GameError(REWARDS_FROM_OPPONENT);
      const at = mustFind(action.uid);
      if (at.zone === 'rewards') throw new GameError(REWARDS_LOCKED);
      const moved = zones[at.zone][at.index];
      // Na mesma zona, só a Vila e o Campo reordenam (sem `before` = para o fim); nas outras, nada muda.
      if (at.zone === action.to && !moved.team && !TEAM_ZONES.has(at.zone)) return game;
      if (action.before === moved.uid) return game;
      // Ninja sozinho solto na coluna em que já está: nada muda.
      if (at.zone === 'battlefield' && action.to === 'battlefield' && !moved.team && action.lane !== undefined && moved.lane === action.lane) {
        return game;
      }
      zones[at.zone].splice(at.index, 1);
      // Mover uma carta sozinha a tira do Time (o ajuste de Poder e as moedas vão junto).
      let solo = keep(moved, { team: null });
      // Missão Permanente (X) entrando na Vila: já com as X Moedas Ninja (docs/REGRAS.md 6.4).
      const x = rules.permanentCoins?.(moved.cardId) ?? 0;
      if (action.to === 'village' && !TEAM_ZONES.has(at.zone) && x > 0) {
        solo = card(solo.uid, solo.cardId, { coins: { [NINJA_COIN]: Math.min(COINS_MAX, x) } });
      }
      // Coluna escolhida no Campo: quem estava nela troca com o Ninja (se ele era um Time de 1 no Campo).
      if (action.to === 'battlefield' && isLane(action.lane) && rules.isNinja(moved.cardId)) {
        clearLane(zones, action.lane, [moved], at.zone === 'battlefield' && !moved.team);
        solo = keep(solo, { lane: action.lane });
      }
      // Carta devolvida ao Deck vai para o topo (ou o fundo, com `bottom`); nas outras zonas, antes do Time de
      // `before` ou por último.
      if (action.to === 'deck') {
        if (action.bottom) zones.deck.push(solo);
        else zones.deck.unshift(solo);
      }
      else insertBefore(zones[action.to], [solo], action.before);
      return done();
    }
    case 'createToken': {
      if (!game.tokens?.[who]?.includes(action.cardId)) throw new GameError('Esse Token não está no seu deck.');
      const n = (game.tokenSeq ?? 0) + 1;
      zones.village.push(card(tokenUid(who, n), action.cardId));
      return done({ tokenSeq: n });
    }
    case 'draw': {
      const card = zones.deck.shift();
      if (!card) throw new GameError('Seu deck está vazio.');
      zones.hand.push(card);
      return done();
    }
    case 'shuffle':
      zones.deck = shuffle(zones.deck, rng);
      return done();
    case 'returnHand': {
      if (zones.hand.length === 0) throw new GameError('Sua mão está vazia.');
      const back = zones.hand.map((c) => card(c.uid, c.cardId));
      // Para o fundo: na ordem da mão, sem embaralhar. Senão, junto com o Deck e embaralha (o mulligan).
      zones.deck = action.bottom ? [...zones.deck, ...back] : shuffle([...zones.deck, ...back], rng);
      zones.hand = [];
      return done();
    }
    case 'reveal': {
      if (!Number.isInteger(action.count) || action.count < 1) throw new GameError('Escolha quantas cartas revelar.');
      if (zones.deck.length === 0) throw new GameError('Seu deck está vazio.');
      const n = Math.min(action.count, zones.deck.length);
      const cards = action.from === 'top' ? zones.deck.splice(0, n) : zones.deck.splice(zones.deck.length - n, n);
      zones.village.push(...cards.map((c) => card(c.uid, c.cardId)));
      return done();
    }
    case 'search': {
      const index = zones.deck.findIndex((c) => c.cardId === action.cardId);
      if (index < 0) throw new GameError('Essa carta não está no seu deck.');
      zones.hand.push(...zones.deck.splice(index, 1));
      zones.deck = shuffle(zones.deck, rng); // buscar no deck sempre termina embaralhando
      return done();
    }
    case 'joinTeam': {
      if (action.uid === action.target) return game;
      const from = mustFind(action.uid);
      const joining = zones[from.zone][from.index];
      const targetAt = mustFind(action.target);
      const target = zones[targetAt.zone][targetAt.index];
      if (!TEAM_ZONES.has(targetAt.zone)) throw new GameError('Times só existem na Vila e no Campo de Batalha.');
      if (!rules.isNinja(joining.cardId) || !rules.isNinja(target.cardId)) {
        throw new GameError('Só Ninjas formam Times.');
      }
      const teamId = target.team ?? `t-${target.uid}`;
      if (joining.team === teamId) return game;
      // Sem limite de Ninjas: efeitos de cartas permitem Times com mais de TEAM_MAX (docs/REGRAS.md 6.2).

      zones[from.zone].splice(from.index, 1);
      const list = zones[targetAt.zone];
      for (let i = 0; i < list.length; i++) if (list[i].uid === target.uid) list[i] = { ...list[i], team: teamId };
      // Entra logo depois do último membro: o Líder continua sendo o primeiro.
      const last = list.reduce((acc, c, i) => (c.team === teamId ? i : acc), -1);
      list.splice(last + 1, 0, keep(joining, { team: teamId }));
      return done();
    }
    case 'moveTeam': {
      if (action.to === 'rewards') throw new GameError(REWARDS_FROM_OPPONENT);
      const at = mustFind(action.uid);
      if (at.zone === 'rewards') throw new GameError(REWARDS_LOCKED);
      if (at.zone === action.to && !TEAM_ZONES.has(at.zone)) return game;
      const key = groupKey(zones[at.zone][at.index]);
      let members = zones[at.zone].filter((c) => groupKey(c) === key);
      if (action.before && members.some((c) => c.uid === action.before)) return game; // antes de si mesmo
      // Solto na coluna em que já está: nada muda.
      if (at.zone === 'battlefield' && action.to === 'battlefield' && action.lane !== undefined && members[0].lane === action.lane) {
        return game;
      }
      zones[at.zone] =zones[at.zone].filter((c) => groupKey(c) !== key);
      // Coluna escolhida no Campo: o Time que estava nela troca de coluna com este.
      if (action.to === 'battlefield' && isLane(action.lane)) {
        const lane = action.lane;
        clearLane(zones, lane, members, at.zone === 'battlefield');
        members = members.map((c) => keep(c, { lane }));
      }
      if (action.to === 'deck') zones.deck.unshift(...members);
      else insertBefore(zones[action.to], members, action.before);
      return done();
    }
    case 'giveReward': {
      let given: CardInstance | undefined;
      if (action.uid) {
        if (isTokenUid(action.uid)) throw new GameError('Um Token não pode ser Prêmio de Batalha.');
        const at = mustFind(action.uid);
        if (at.zone === 'rewards') throw new GameError(REWARDS_LOCKED);
        given = zones[at.zone].splice(at.index, 1)[0];
      } else {
        given = zones.deck.shift();
        if (!given) throw new GameError('Seu deck está vazio.');
      }
      const opponent = otherSide(who);
      const theirs = { ...game.players[opponent], rewards: [...game.players[opponent].rewards, card(given.uid, given.cardId)] };
      normalizeTeams(zones, rules);
      checkBattlefield(zones, rules);
      return { ...game, players: { ...game.players, [who]: zones, [opponent]: theirs } as Record<Side, PlayerZones> };
    }
    case 'giveToOpponent': {
      if (isTokenUid(action.uid)) throw new GameError('Um Token não pode ir para a mão do oponente.');
      const at = mustFind(action.uid);
      if (at.zone === 'rewards') throw new GameError(REWARDS_LOCKED);
      const given = zones[at.zone].splice(at.index, 1)[0];
      const opponent = otherSide(who);
      // Chega na mão dele como uma carta nova: sem Time, Ferido, ajuste de Poder, moedas nem coluna.
      const theirs = { ...game.players[opponent], hand: [...game.players[opponent].hand, card(given.uid, given.cardId)] };
      normalizeTeams(zones, rules);
      checkBattlefield(zones, rules);
      return { ...game, players: { ...game.players, [who]: zones, [opponent]: theirs } as Record<Side, PlayerZones> };
    }
    case 'returnReward': {
      const owner = action.owner;
      const deckOwner = otherSide(owner);
      const rewards = [...game.players[owner].rewards];
      let back: CardInstance | undefined;
      if (action.uid) {
        const i = rewards.findIndex((c) => c.uid === action.uid);
        if (i < 0) throw new GameError('Esse Prêmio não está mais nessa Área de Prêmios.');
        back = rewards.splice(i, 1)[0];
      } else {
        back = rewards.pop();
      }
      if (!back) throw new GameError('Essa Área de Prêmios está vazia.');
      const players = { ...game.players };
      players[owner] = { ...players[owner], rewards };
      const back2 = card(back.uid, back.cardId);
      players[deckOwner] =
        action.to === 'hand'
          ? { ...players[deckOwner], hand: [...players[deckOwner].hand, back2] }
          : { ...players[deckOwner], deck: [back2, ...players[deckOwner].deck] };
      return { ...game, players };
    }
    case 'adjustPower': {
      if (!Number.isInteger(action.delta) || action.delta === 0) return game;
      const at = mustFind(action.uid);
      if (!TEAM_ZONES.has(at.zone)) throw new GameError('Só Times na Vila ou no Campo de Batalha têm Poder.');
      const list = zones[at.zone];
      const key = groupKey(list[at.index]);
      const li = list.findIndex((c) => groupKey(c) === key);
      const leader = list[li];
      if (!rules.isNinja(leader.cardId)) throw new GameError('Só Ninjas têm Poder.');
      const power = Math.max(-POWER_MOD_MAX, Math.min(POWER_MOD_MAX, (leader.power ?? 0) + action.delta));
      if (power === (leader.power ?? 0)) return game;
      list[li] = keep(leader, { power });
      return done();
    }
    case 'boost': {
      if (!Number.isInteger(action.combat) || !Number.isInteger(action.support)) return game;
      if (action.combat === 0 && action.support === 0) return game;
      const at = mustFind(action.uid);
      if (!TEAM_ZONES.has(at.zone)) throw new GameError('Só Ninjas na Vila ou no Campo de Batalha são fortalecidos.');
      const target = zones[at.zone][at.index];
      if (!rules.isNinja(target.cardId)) throw new GameError('Só Ninjas são fortalecidos.');
      const clamp = (n: number) => Math.max(-BOOST_MAX, Math.min(BOOST_MAX, n));
      const now = target.boost ?? { combat: 0, support: 0 };
      const boost = { combat: clamp(now.combat + action.combat), support: clamp(now.support + action.support) };
      if (boost.combat === now.combat && boost.support === now.support) return game;
      zones[at.zone][at.index] = keep(target, { boost: boost.combat || boost.support ? boost : null });
      return done();
    }
    case 'setCoins': {
      if (!Number.isInteger(action.delta) || action.delta === 0) return game;
      const kind = coinKind(action.kind);
      if (!kind) throw new GameError(`Dê um nome à moeda (até ${COIN_NAME_MAX} letras).`);
      const at = mustFind(action.uid);
      if (!TEAM_ZONES.has(at.zone)) throw new GameError('Moedas só ficam em cartas na Vila ou no Campo de Batalha.');
      const target = zones[at.zone][at.index];
      const coins = { ...target.coins };
      const now = coins[kind] ?? 0;
      if (now === 0 && action.delta < 0) return game;
      if (now === 0 && Object.keys(coins).length >= COIN_KINDS_MAX) {
        throw new GameError(`No máximo ${COIN_KINDS_MAX} tipos de moeda numa carta.`);
      }
      const count = Math.max(0, Math.min(COINS_MAX, now + action.delta));
      if (count === now) return game;
      if (count === 0) delete coins[kind];
      else coins[kind] = count;
      zones[at.zone][at.index] = card(target.uid, target.cardId, { ...target, coins });
      return done();
    }
    case 'adjustTurn': {
      if (!Number.isInteger(action.delta) || action.delta === 0) return game;
      const turn = Math.max(0, Math.min(TURN_MAX, game.turn[who] + action.delta));
      if (turn === game.turn[who]) return game;
      return { ...game, turn: { ...game.turn, [who]: turn } as Record<Side, number> };
    }
    case 'flip':
    case 'peekReward':
    case 'showHand':
    case 'surrender':
      return game; // tratados em applyGameAction (a mesa não muda)
    case 'passTurn': {
      if (activeSide(game) !== who) throw new GameError('Só o Atacante (o jogador do turno) pode passar o turno.');
      // Passar o turno esconde a mão de quem a mostrava.
      const { handShown: _shown, ...rest } = game;
      return {
        ...rest,
        turn: { ...game.turn, [who]: Math.min(TURN_MAX, game.turn[who] + 1) } as Record<Side, number>,
        active: otherSide(who),
        turnNumber: (game.turnNumber ?? 1) + 1,
      };
    }
    case 'setInjured': {
      const at = mustFind(action.uid);
      const target = zones[at.zone][at.index];
      if (!TEAM_ZONES.has(at.zone)) throw new GameError('Só Ninjas na Vila ou no Campo de Batalha ficam Feridos.');
      if (!rules.isNinja(target.cardId)) throw new GameError('Só Ninjas ficam Feridos.');
      if (!!target.injured === action.injured) return game;
      zones[at.zone][at.index] = keep(target, { injured: action.injured });
      return done();
    }
    case 'setLeader': {
      const at = mustFind(action.uid);
      const list = zones[at.zone];
      const leader = list[at.index];
      if (!leader.team) return game;
      const first = list.findIndex((c) => c.team === leader.team);
      if (first === at.index) return game;
      list.splice(at.index, 1);
      list.splice(first, 0, leader);
      return done();
    }
  }
}

/** Uma zona como o jogador `viewer` a vê: sempre a contagem; as cartas só se ele puder vê-las. */
export interface ZoneView {
  count: number;
  cards?: CardInstance[];
}

export type SideView = Record<ZoneName, ZoneView>;

export interface GameView {
  players: Record<Side, SideView>;
  turn: Record<Side, number>;
  /** Jogador do turno (Atacante). */
  active: Side;
  turnNumber: number;
  /** Registro de jogo, com o nome das cartas só quando o jogador pode vê-las. */
  log: LogEntryView[];
  /**
   * O Prêmio de Batalha que ESTE jogador olhou por último, se ainda estiver na mesma Área: de quem é a Área,
   * a posição (0 = o primeiro que entrou) e a carta. O oponente não recebe isto.
   */
  peek?: { owner: Side; index: number; card: CardInstance };
  /** Os Tokens do deck DESTE jogador (ids), para baixar cópias na Vila. O oponente não recebe a lista. */
  tokens?: string[];
  /** Fim da partida (`GameState.result`), para os dois. */
  result?: GameResult;
  /** Quem está mostrando a mão ao oponente (`GameState.handShown`), para os dois. */
  handShown?: Partial<Record<Side, true>>;
}

/** Entrada do registro como um jogador a vê: sem `cards` (e com `hidden`) se ele não pode ver as cartas. */
export type LogEntryView = LogEntry & { hidden?: boolean };

/**
 * Quem vê as cartas de uma jogada: quem pode vê-las na zona de origem ou na de destino (as zonas são de
 * quem jogou; os Prêmios dados ao oponente são face para baixo para todos).
 */
function logView(entry: LogEntry, viewer: Side | null): LogEntryView {
  if (!entry.cards?.length) return entry;
  // Carta passada para a mão do oponente: quem passou e quem recebeu sabem qual é; quem só assiste, se ela estava à vista.
  if (entry.type === 'giveToOpponent') {
    if (viewer || (entry.from && canSee(entry.from, entry.who, viewer))) return entry;
    const { cards: _hidden, ...rest } = entry;
    return { ...rest, hidden: true };
  }
  // Mão mostrada: os dois jogadores veem as cartas; quem só assiste, não.
  if (entry.type === 'showHand') {
    if (viewer) return entry;
    const { cards: _hidden, ...rest } = entry;
    return { ...rest, hidden: true };
  }
  // Prêmio olhado (e devolvido depois de olhado): só quem olhou sabe qual é.
  if (entry.type === 'peekReward' || entry.type === 'returnReward') {
    if (entry.who === viewer) return entry;
    const { cards: _hidden, ...rest } = entry;
    return { ...rest, hidden: true };
  }
  const sees = (zone: ZoneName | undefined) => !!zone && zone !== 'rewards' && canSee(zone, entry.who, viewer);
  if (sees(entry.from) || sees(entry.to)) return entry;
  const { cards: _hidden, ...rest } = entry;
  return { ...rest, hidden: true };
}

export function canSee(zone: ZoneName, owner: Side, viewer: Side | null): boolean {
  return PUBLIC_ZONES.has(zone) || (OWNER_ZONES.has(zone) && owner === viewer);
}

/** Tipos de jogada que já existiram e saíram: as entradas antigas no registro das partidas salvas são ignoradas. */
const RETIRED_LOG = new Set(['setTheme', 'nextPhase']);

export function gameView(game: GameState, viewer: Side | null): GameView {
  const side = (owner: Side): SideView =>
    Object.fromEntries(
      ZONES.map((z) => {
        const cards = game.players[owner][z];
        const shown = z === 'hand' && !!viewer && viewer !== owner && !!game.handShown?.[owner];
        return [z, shown || canSee(z, owner, viewer) ? { count: cards.length, cards } : { count: cards.length }];
      }),
    ) as SideView;
  return {
    players: { host: side('host'), guest: side('guest') },
    turn: game.turn,
    active: activeSide(game),
    turnNumber: game.turnNumber ?? 1,
    // Entradas de jogadas que saíram (o tema da partida e as fases do turno) não aparecem.
    log: (game.log ?? []).filter((e) => !RETIRED_LOG.has(e.type as string)).map((e) => logView(e, viewer)),
    ...peekView(game, viewer),
    ...(viewer && game.tokens?.[viewer]?.length ? { tokens: game.tokens[viewer] } : {}),
    ...(game.result ? { result: game.result } : {}),
    ...(game.handShown && Object.keys(game.handShown).length ? { handShown: game.handShown } : {}),
  };
}

/** `GameView.peek` do jogador: o Prêmio que ele olhou, se a carta ainda estiver naquela Área. */
function peekView(game: GameState, viewer: Side | null): Pick<GameView, 'peek'> {
  const p = viewer ? game.peek?.[viewer] : undefined;
  if (!p) return {};
  const index = game.players[p.owner].rewards.findIndex((c) => c.uid === p.uid);
  return index < 0 ? {} : { peek: { owner: p.owner, index, card: game.players[p.owner].rewards[index] } };
}

/**
 * Conteúdo do deck do jogador para a busca: os ids das cartas **na ordem do deck** (do topo para o
 * fundo), como ao procurar no deck físico. Só o dono vê; a busca termina embaralhando o deck.
 */
export function deckContents(game: GameState, who: Side): string[] {
  return game.players[who].deck.map((c) => c.cardId);
}

export function parseGameAction(x: unknown): GameAction | null {
  const a = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
  const before = (o: Record<string, unknown>) => ({
    ...(typeof o.before === 'string' ? { before: o.before } : {}),
    ...(isLane(o.lane) ? { lane: o.lane } : {}),
  });
  if (a.type === 'move' && typeof a.uid === 'string' && (ZONES as readonly unknown[]).includes(a.to)) {
    return { type: 'move', uid: a.uid, to: a.to as ZoneName, ...before(a), ...(a.bottom === true ? { bottom: true } : {}) };
  }
  if (
    a.type === 'draw' ||
    a.type === 'shuffle' ||
    a.type === 'passTurn' ||
    a.type === 'flip' ||
    a.type === 'surrender'
  ) {
    return { type: a.type };
  }
  if (a.type === 'returnHand') return a.bottom === true ? { type: 'returnHand', bottom: true } : { type: 'returnHand' };
  if (a.type === 'setInjured' && typeof a.uid === 'string' && typeof a.injured === 'boolean') {
    return { type: 'setInjured', uid: a.uid, injured: a.injured };
  }
  if (a.type === 'search' && typeof a.cardId === 'string') return { type: 'search', cardId: a.cardId };
  if (a.type === 'joinTeam' && typeof a.uid === 'string' && typeof a.target === 'string') {
    return { type: 'joinTeam', uid: a.uid, target: a.target };
  }
  if (a.type === 'moveTeam' && typeof a.uid === 'string' && (ZONES as readonly unknown[]).includes(a.to)) {
    return { type: 'moveTeam', uid: a.uid, to: a.to as ZoneName, ...before(a) };
  }
  if (a.type === 'setLeader' && typeof a.uid === 'string') return { type: 'setLeader', uid: a.uid };
  if (
    a.type === 'reveal' &&
    (a.from === 'top' || a.from === 'bottom') &&
    Number.isInteger(a.count) &&
    (a.count as number) >= 1 &&
    (a.count as number) <= REVEAL_MAX
  ) {
    return { type: 'reveal', from: a.from, count: a.count as number };
  }
  if (a.type === 'returnReward' && (a.owner === 'host' || a.owner === 'guest')) {
    if (a.uid !== undefined && typeof a.uid !== 'string') return null;
    if (a.to !== undefined && a.to !== 'deck' && a.to !== 'hand') return null;
    return {
      type: 'returnReward',
      owner: a.owner,
      ...(typeof a.uid === 'string' ? { uid: a.uid } : {}),
      ...(a.to === 'hand' ? { to: 'hand' as const } : {}),
    };
  }
  if (
    a.type === 'peekReward' &&
    (a.owner === 'host' || a.owner === 'guest') &&
    Number.isInteger(a.index) &&
    (a.index as number) >= 0
  ) {
    return { type: 'peekReward', owner: a.owner, index: a.index as number };
  }
  if (a.type === 'adjustPower' && typeof a.uid === 'string' && Number.isInteger(a.delta) && a.delta !== 0) {
    return { type: 'adjustPower', uid: a.uid, delta: a.delta as number };
  }
  if (
    a.type === 'boost' &&
    typeof a.uid === 'string' &&
    Number.isInteger(a.combat) &&
    Number.isInteger(a.support) &&
    Math.abs(a.combat as number) <= BOOST_MAX &&
    Math.abs(a.support as number) <= BOOST_MAX &&
    (a.combat !== 0 || a.support !== 0)
  ) {
    return { type: 'boost', uid: a.uid, combat: a.combat as number, support: a.support as number };
  }
  if (
    a.type === 'setCoins' &&
    typeof a.uid === 'string' &&
    typeof a.kind === 'string' &&
    coinKind(a.kind) !== null &&
    Number.isInteger(a.delta) &&
    a.delta !== 0 &&
    Math.abs(a.delta as number) <= COINS_MAX
  ) {
    return { type: 'setCoins', uid: a.uid, kind: coinKind(a.kind)!, delta: a.delta as number };
  }
  if (a.type === 'adjustTurn' && Number.isInteger(a.delta) && a.delta !== 0 && Math.abs(a.delta as number) <= TURN_MAX) {
    return { type: 'adjustTurn', delta: a.delta as number };
  }
  if (a.type === 'createToken' && typeof a.cardId === 'string' && a.cardId.length <= 200) {
    return { type: 'createToken', cardId: a.cardId };
  }
  if (a.type === 'giveToOpponent' && typeof a.uid === 'string') return { type: 'giveToOpponent', uid: a.uid };
  if (a.type === 'showHand' && typeof a.show === 'boolean') return { type: 'showHand', show: a.show };
  if (a.type === 'giveReward' && (a.uid === undefined || typeof a.uid === 'string')) {
    return a.uid === undefined ? { type: 'giveReward' } : { type: 'giveReward', uid: a.uid };
  }
  return null;
}
