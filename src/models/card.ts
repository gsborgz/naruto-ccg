import type { SetCode } from '../data/sets.ts';
import type { CardLayoutInfo } from './cardLayout.ts';

export type CardType = 'ninja' | 'jutsu' | 'mission' | 'client';

/** Símbolos elementais impressos no canto superior direito da carta. `void` (無) aparece a partir do S19. */
export type ElementSymbol = 'lightning' | 'fire' | 'wind' | 'water' | 'earth' | 'void';

/**
 * Atributo de combate do Ninja (ícone no canto inferior direito), como impresso
 * (ex.: "Ninjutsu", "Weapon", "Taijutsu", "Genjutsu", "Mist"). O jogo tem muitos.
 */
export type CombatAttribute = string;

export interface Power {
  /** `'X'` quando a carta imprime X (ex.: S20 N-1062 "X/0"); o valor vem do texto da carta. */
  combat: number | 'X';
  /** `'X'` quando a carta imprime X (ex.: TP3 N-1205 Nagato "0/X"). */
  support: number | 'X';
}

interface BaseCard {
  /** Identificador interno, estável. Não usar o número impresso (há números repetidos entre cartas). */
  id: string;
  /** Nome exibido, como impresso na carta. Para a regra de cópias, ver `deckName`. */
  name: string;
  type: CardType;
  elements: ElementSymbol[];
  /** Número impresso (ex.: "001", "US072", "PR-065"). Apenas informativo. */
  number: string;
  /** Coleção da carta (ex.: "S01", "TP1"; lista em `src/data/sets.ts`); `CUSTOM` nas cartas do criador. */
  set: SetCode | 'CUSTOM';
  /** Texto de efeito, uma linha por bloco impresso. */
  text: string[];
  /** Frase impressa acima da caixa de texto (fala do anime), quando a carta tem. Opcional. */
  flavor?: string;
  /** Nome do arquivo da imagem, sem extensão (ver `cardImageUrl`). */
  image: string;
  /**
   * Design padrão da carta: o id da versão escolhida (uma carta do criador importada desta, guardada na nuvem;
   * `src/lib/customCards/`). É o que fica gravado no conteúdo do jogo. Sem valor: a imagem impressa.
   */
  design?: string;
  /**
   * Layout da carta e enquadramento das artes, para montá-la virtualmente (ver `cardLayout.ts`). Não fica gravado: o
   * servidor monta a partir da versão escolhida (`design`) ao ler o conteúdo (`designLayout`).
   */
  layout?: CardLayoutInfo;
  /**
   * Carta de Token: fica na parte "Tokens" do deck (fora das 50 e do Baralho de Reforço), com no máximo
   * 1 cópia de cada (ver `src/lib/deckRules.ts`). Ausente = `false`; nenhuma carta impressa é Token por enquanto.
   */
  token?: boolean;
  /**
   * Carta de Reforço marcada à mão (no Criar carta ou na aba Editar): vai para o Baralho de Reforço mesmo sem a
   * característica Esquadrão/Reforço (`isReinforcementCard`). Nunca junto com `token`: uma carta não é as duas coisas.
   */
  reinforcement?: boolean;
}

export interface NinjaCard extends BaseCard {
  type: 'ninja';
  entranceCost: number;
  handCost: number;
  characteristics: string[];
  healthy: Power;
  injured: Power;
  attributes: CombatAttribute[];
}

/** Uma forma de pagar o custo de um Jutsu: símbolos específicos + Chakra genérico. */
export interface JutsuCostOption {
  /** Símbolos exigidos no Chakra (ex.: dois Raios). */
  symbols: ElementSymbol[];
  /** Quantidade de Chakra genérico, ou "X" quando o jogador escolhe quanto pagar. */
  generic: number | 'X';
  /**
   * Quantos ícones "X" estão impressos (ex.: "X | X" = 2). Ausente = 1.
   * Todos os X têm o mesmo valor, e para cada X move-se essa quantidade de Chakras (docs/REGRAS.md 3.5.3).
   */
  xCount?: number;
}

export interface JutsuCost extends JutsuCostOption {
  /**
   * Custos alternativos impressos depois de "or" (a partir do S15): o jogador escolhe qual pagar.
   * Ex.: "土 | 1 or 水 | 1" → custo principal 土+1 e alternativa 水+1; "土土 or 3" → alternativa 3 genérico.
   * Não está nos livros de regras; alguns textos se referem a ela ("If the higher cost of this Jutsu was paid").
   */
  alternatives?: JutsuCostOption[];
}

export interface JutsuCard extends BaseCard {
  type: 'jutsu';
  cost: JutsuCost;
}

export interface MissionCard extends BaseCard {
  type: 'mission';
  entranceCost: number;
  handCost: number;
}

export interface ClientCard extends BaseCard {
  type: 'client';
  entranceCost: number;
  handCost: number;
  characteristics: string[];
}

export type Card = NinjaCard | JutsuCard | MissionCard | ClientCard;

/**
 * Nome da carta na montagem do deck (rulebook PT-BR, "Nome de um Card", p. 43–44; o app não aplica o limite
 * de 3 cartas com o mesmo nome, ver `src/lib/deckRules.ts`):
 * - é o nome impresso completo, incluindo o que estiver entre parênteses
 *   ("Naruto Uzumaki (Sage Mode)" ≠ "Naruto Uzumaki");
 * - a característica "Name: X" NÃO conta na montagem (ela vale só em jogo, ver `getInPlayNames`).
 */
export function deckName(card: Pick<Card, 'name'>): string {
  return card.name;
}

/** Chave de comparação do nome: ignora maiúsculas e espaços extras (diferenças de transcrição). */
export function deckNameKey(card: Pick<Card, 'name'>): string {
  return card.name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** "Nome: X" (PT-BR, o texto das cartas no conteúdo do jogo) ou "Name: X" (como impresso, nas cartas criadas). */
const NAME_PREFIX = /^(?:Nome|Name):/;

/**
 * Nomes da carta EM JOGO (rulebook PT-BR, p. 44, (B)): o nome impresso mais cada "Name: X" das
 * características. Serve para a regra da Vila (não pode haver 2 Ninjas/Clientes com o mesmo nome) e
 * para efeitos que procuram cartas por nome. Não é usado na montagem do deck.
 */
export function getInPlayNames(card: Card): string[] {
  const extra =
    'characteristics' in card
      ? card.characteristics
          .filter((c) => NAME_PREFIX.test(c))
          .map((c) => c.replace(NAME_PREFIX, '').trim())
          .filter(Boolean)
      : [];
  return [card.name, ...extra];
}

/** A carta é um Token (vai para a parte "Tokens" do deck, ver `src/lib/deckRules.ts`). */
export function isTokenCard(card: Card): boolean {
  return card.token === true;
}

/** Características que mandam a carta para o Baralho de Reforço em vez do Deck. */
/** Em PT-BR (o texto das cartas no conteúdo do jogo) e como impresso (nas cartas criadas, digitadas em inglês). */
export const REINFORCEMENT_CHARACTERISTICS = ['Esquadrão', 'Reforço', 'Squad', 'Reinforcement'] as const;

/**
 * A carta fica no Baralho de Reforço [Reinforcement Deck], nunca no Deck (docs/REGRAS.md 4.17 e 6.8):
 * - Esquadrões [Squad] (desde o S13): o rulebook diz que ficam no Baralho de Reforço e nunca vão para a mão;
 * - Ninjas com a característica "Reinforcement" (desde o S17, ex.: "Hidan (Curse Mode)"): não estão no
 *   rulebook, mas todos os efeitos que os citam os colocam em jogo "from your Reinforcement Deck"
 *   (o rulebook já previa que "outros tipos podem vir a ser permitidos").
 */
export function isReinforcementCard(card: Card): boolean {
  // Token nunca é de Reforço (fica na parte Tokens do deck).
  if (card.token === true) return false;
  return card.reinforcement === true || ('characteristics' in card && hasReinforcementCharacteristic(card));
}

/** A carta tem a característica Esquadrão/Reforço (que já a manda para o Baralho de Reforço)? */
export function hasReinforcementCharacteristic(card: { characteristics?: readonly string[] }): boolean {
  return !!card.characteristics?.some((c) => (REINFORCEMENT_CHARACTERISTICS as readonly string[]).includes(c.trim()));
}

/**
 * Moedas Ninja com que uma Missão "Permanent (X)" entra na Vila (docs/REGRAS.md 6.4): o X impresso, ou 0
 * se a carta não for Permanente com um número (as "Permanent (X)" com X no texto ficam por conta do jogador).
 */
export function permanentCoins(card: Card): number {
  if (card.type !== 'mission') return 0;
  for (const line of card.text ?? []) {
    // "Permanent (2)" numa linha própria ou junto de "Counter" ("Counter Permanent (2)").
    const m = /^(?:Counter )?Permanent \((\d+)\)/.exec(line);
    if (m) return Number(m[1]);
  }
  return 0;
}

export const CARD_TYPE_LABEL: Record<CardType, string> = {
  ninja: 'Ninja',
  jutsu: 'Jutsu',
  mission: 'Missão',
  client: 'Cliente',
};

export const ELEMENT_LABEL: Record<ElementSymbol, string> = {
  lightning: 'Raio',
  fire: 'Fogo',
  wind: 'Vento',
  water: 'Água',
  earth: 'Terra',
  void: 'Vazio',
};

export const ELEMENT_KANJI: Record<ElementSymbol, string> = {
  lightning: '雷',
  fire: '火',
  wind: '風',
  water: '水',
  earth: '土',
  void: '無',
};

/**
 * URL da imagem otimizada da carta (gerada por `npm run cards:images`).
 * As imagens ficam numa pasta por set: /cards/<set>/<id>.webp e /cards/<set>/thumbs/<id>.webp.
 */
export function cardImageUrl(card: Pick<Card, 'set' | 'image'>, size: 'full' | 'thumb' = 'full'): string {
  const dir = `/cards/${card.set.toLowerCase()}`;
  return size === 'thumb' ? `${dir}/thumbs/${card.image}.webp` : `${dir}/${card.image}.webp`;
}
