'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  ARENA_SCREEN,
  GameArena,
  type ArenaControls,
  type ArenaSide,
} from '@/components/arena/GameArena';
import { ArenaCardsProvider } from '@/components/arena/arenaCards';
import { SearchDeckDialog } from '@/components/arena/SearchDeckDialog';
import { MatchMenu, MenuAction, MenuDivider, MenuTheme } from '@/components/arena/MatchMenu';
import { useActiveTheme } from '@/lib/themes/client';
import { HeaderSlot } from '@/components/HeaderSlot';
import { DeckSelect, RoomEntryButton, useValidDecks } from '@/components/PlayerSetup';
import { DECK_RULES } from '@/lib/deckRules';
import type { GameAction } from '@/lib/game/state';
import { roomApi, useNickname } from '@/lib/rooms/client';
import type { PlayerView, RoomView, SeatName } from '@/lib/rooms/model';
import { useRoom } from '@/lib/rooms/useRoom';
import { useRoomCustomCards } from '@/lib/rooms/useRoomCustomCards';
import { withCustomCards } from '@/lib/cardMaker/customDeck';
import { useCustomCards } from '@/lib/cardMaker/store';
import { useDecks } from '@/lib/deckStore';

const card = 'flex flex-col gap-4 rounded-xl border border-border bg-surface p-5';

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-2 rounded-xl border border-dashed border-border p-10 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="text-sm text-muted">{children}</div>}
      <Link href="/jogar" className="mt-2 text-sm text-accent hover:underline">
        Voltar para Jogar
      </Link>
    </div>
  );
}

/** Código da sala com botões de copiar o código e o link. */
function InviteBox({ id }: { id: string }) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const copy = async (what: 'code' | 'link') => {
    const text = what === 'code' ? id : `${window.location.origin}/salas/${id}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };
  const btn = 'shrink-0 rounded-lg px-3 py-2 text-sm font-semibold';
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">Envie o código (ou o link) para seu oponente entrar:</p>
      <div className="flex flex-wrap gap-2">
        <input
          readOnly
          value={id}
          onFocus={(e) => e.target.select()}
          aria-label="Código da sala"
          className="min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-2 font-mono text-sm"
        />
        <button type="button" onClick={() => copy('code')} className={`${btn} bg-accent text-bg hover:bg-accent-strong`}>
          {copied === 'code' ? 'Copiado ✓' : 'Copiar código'}
        </button>
        <button type="button" onClick={() => copy('link')} className={`${btn} bg-surface-2 hover:bg-border`}>
          {copied === 'link' ? 'Copiado ✓' : 'Copiar link'}
        </button>
      </div>
    </div>
  );
}

function PlayerSlot({ player, isYou, label }: { player: PlayerView | undefined; isYou: boolean; label: string }) {
  if (!player) {
    return (
      <div className="flex min-h-28 flex-col justify-center gap-1 rounded-lg border border-dashed border-border p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
        <p className="animate-pulse text-muted">Aguardando oponente…</p>
      </div>
    );
  }
  return (
    <div className={`flex min-h-28 flex-col gap-1 rounded-lg border p-4 ${player.ready ? 'border-ok' : 'border-border'}`}>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="flex items-center gap-2 text-lg font-semibold">
        <span
          className={`size-2 shrink-0 rounded-full ${player.online ? 'bg-ok' : 'bg-muted'}`}
          title={player.online ? 'Online' : 'Offline'}
          aria-label={player.online ? 'Online' : 'Offline'}
        />
        <span className="truncate">{player.nickname}</span>
        {isYou && <span className="text-sm font-normal text-muted">(você)</span>}
      </p>
      <p className="truncate text-sm text-muted">
        {player.deckName
          ? `Deck: ${player.deckName} · ${player.deckSize}/${DECK_RULES.size}` +
            (player.reinforcementSize > 0 ? ` + ${player.reinforcementSize} Reforço` : '')
          : 'Ainda sem deck'}
      </p>
      <p className={`text-sm font-semibold ${player.ready ? 'text-ok' : 'text-muted'}`}>
        {player.ready ? '✓ Pronto' : player.deckName ? 'Não está pronto' : 'Escolhendo o deck…'}
      </p>
    </div>
  );
}

/** Botão "Sair da sala", com confirmação que explica o que acontece com a sala. */
function LeaveButton({ view, room, menu }: { view: RoomView; room: ReturnType<typeof useRoom>; menu?: boolean }) {
  const router = useRouter();
  const other = view.players.find((p) => p.seat !== view.you);
  const leave = async () => {
    const msg = other
      ? `Sair da sala? ${other.nickname} continua nela${view.you === 'host' ? ' e vira o anfitrião' : ''}.`
      : 'Sair da sala? Você é o último jogador, então a sala será apagada.';
    if (!confirm(msg)) return;
    if (await room.act({ type: 'leave' })) router.push('/jogar');
  };
  if (menu) {
    return (
      <MenuAction onClick={() => void leave()} disabled={room.busy} danger>
        Sair da sala
      </MenuAction>
    );
  }
  return (
    <button
      type="button"
      onClick={leave}
      disabled={room.busy}
      className="rounded-lg px-4 py-2 text-sm text-muted ring-1 ring-border hover:bg-danger/15 hover:text-danger"
    >
      Sair da sala
    </button>
  );
}

/** Os dois prontos: a arena com as cartas da partida. Você move as suas; o servidor confere tudo. */
function Match({ view, room }: { view: RoomView; room: ReturnType<typeof useRoom> }) {
  const [searching, setSearching] = useState(false);
  const game = view.game;
  const you = view.you;
  const opponentSeat: SeatName = you === 'host' ? 'guest' : 'host';
  const me = view.players.find((p) => p.seat === you);
  const opponent = view.players.find((p) => p.seat === opponentSeat);
  const { act } = room;

  const play = useCallback((action: GameAction) => act({ type: 'game', action }), [act]);
  const loadDeck = useCallback(async () => (await roomApi.deck(view.id)).cards, [view.id]);
  // Tema escolhido por você (na sua conta); o oponente vê o dele.
  const theme = useActiveTheme();
  // Cartas criadas dos dois decks (docs/SALAS.md, "Cartas criadas").
  const roomCards = useRoomCustomCards(view);

  if (!game || !you) return <p className="text-muted">Carregando a partida…</p>;

  const controls: ArenaControls = {
    onMove: (uid, to, before, lane) =>
      play({ type: 'move', uid, to, ...(before ? { before } : {}), ...(lane !== undefined ? { lane } : {}) }),
    onMoveToDeckBottom: (uid) => play({ type: 'move', uid, to: 'deck', bottom: true }),
    onDraw: () => play({ type: 'draw' }),
    onShuffle: () => play({ type: 'shuffle' }),
    onReturnHand: () => play({ type: 'returnHand' }),
    onReturnHandToBottom: () => play({ type: 'returnHand', bottom: true }),
    onSearch: () => setSearching(true),
    onJoinTeam: (uid, target) => play({ type: 'joinTeam', uid, target }),
    onMoveTeam: (uid, to, before, lane) =>
      play({ type: 'moveTeam', uid, to, ...(before ? { before } : {}), ...(lane !== undefined ? { lane } : {}) }),
    onSetLeader: (uid) => play({ type: 'setLeader', uid }),
    onGiveReward: (uid) => play(uid ? { type: 'giveReward', uid } : { type: 'giveReward' }),
    onGiveToOpponent: (uid) => play({ type: 'giveToOpponent', uid }),
    onShowHand: (show) => play({ type: 'showHand', show }),
    onSetInjured: (uid, injured) => play({ type: 'setInjured', uid, injured }),
    onReturnReward: (area, uid, to) =>
      play({
        type: 'returnReward',
        owner: area === 'mine' ? you : opponentSeat,
        ...(uid ? { uid } : {}),
        ...(to === 'hand' ? { to } : {}),
      }),
    onPeekReward: (area, index) => play({ type: 'peekReward', owner: area === 'mine' ? you : opponentSeat, index }),
    onBoost: (uid, combat, support) => play({ type: 'boost', uid, combat, support }),
    onSetCoins: (uid, kind, delta) => play({ type: 'setCoins', uid, kind, delta }),
    onFlip: () => play({ type: 'flip' }),
    onAdjustTurn: (delta) => play({ type: 'adjustTurn', delta }),
    onReveal: (from, count) => play({ type: 'reveal', from, count }),
    onPassTurn: () => play({ type: 'passTurn' }),
    onCreateToken: (cardId) => play({ type: 'createToken', cardId }),
    busy: room.busy,
  };
  const side = (seat: SeatName, nickname: string | undefined): ArenaSide => ({
    nickname: nickname ?? '…',
    zones: game.players[seat],
    turn: game.turn[seat],
    attacker: game.active === seat,
    handShown: !!game.handShown?.[seat],
    // O verso das cartas de cada um é o sleeve do deck dele (os dois veem o mesmo).
    sleeve: view.players.find((p) => p.seat === seat)?.sleeve,
    ...(seat === you && game.tokens ? { tokens: game.tokens } : {}),
  });

  const endGame = () => {
    if (confirm('Encerrar a partida? Os dois voltam para a escolha de decks.')) act({ type: 'endGame' });
  };
  // Desistir: o oponente vence; a mesa fica à vista até alguém voltar para a escolha de decks.
  const surrender = () => {
    if (confirm('Desistir da partida? O oponente vence.')) play({ type: 'surrender' });
  };
  const over = !!game.result;

  // Quem joga: no topo do card do turno da arena (no cabeçalho, cobria os botões).
  const players = (
    <>
      <b>{me?.nickname ?? '…'}</b> × <b>{opponent?.nickname ?? '…'}</b>
    </>
  );
  // Os mesmos controles vão para o cabeçalho e, em tela cheia (sem cabeçalho), para o menu ⋯ da arena.
  const controlsBar = (
    <>
      <MenuTheme />
      <MenuDivider />
      <MenuAction onClick={endGame} disabled={room.busy}>
        Encerrar partida
      </MenuAction>
      <LeaveButton view={view} room={room} menu />
      {!over && (
        <MenuAction
          onClick={surrender}
          disabled={room.busy}
          danger
          title="Desistir [Surrender]: a partida termina e o oponente vence"
        >
          🏳 Desistir
        </MenuAction>
      )}
    </>
  );

  return (
    <ArenaCardsProvider roomCards={roomCards}>
      <div className={ARENA_SCREEN}>
        <HeaderSlot name="actions">
          {room.actionError && <span className="text-sm text-danger">{room.actionError}</span>}
          <MatchMenu>{controlsBar}</MatchMenu>
        </HeaderSlot>
        <GameArena
          you={side(you, me?.nickname)}
          opponent={side(opponentSeat, opponent?.nickname)}
          controls={over ? undefined : controls}
          turnNumber={game.turnNumber}
          theme={theme}
          fullscreenMenu={controlsBar}
          notice={room.actionError}
          log={game.log}
          yourSide={you}
          peek={game.peek}
          matchInfo={players}
          result={game.result}
          resultActions={
            <button
              type="button"
              onClick={() => act({ type: 'endGame' })}
              disabled={room.busy}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg hover:bg-accent-strong"
            >
              Voltar à escolha de decks
            </button>
          }
        />
        <SearchDeckDialog
          open={searching}
          owner={you}
          load={loadDeck}
          onPick={(cardId) => {
            setSearching(false);
            play({ type: 'search', cardId });
          }}
          onClose={() => setSearching(false)}
        />
      </div>
    </ArenaCardsProvider>
  );
}

function Lobby({ view, room }: { view: RoomView; room: ReturnType<typeof useRoom> }) {
  const decks = useValidDecks();
  const allDecks = useDecks();
  const host = view.players.find((p) => p.seat === 'host');
  const guest = view.players.find((p) => p.seat === 'guest');
  const me = view.you === 'host' ? host : guest;
  const starting = view.status === 'starting';

  const customCards = useCustomCards();
  const [deckError, setDeckError] = useState<string | null>(null);
  // As cartas criadas do deck vão junto (as artes já estão no Vercel Blob); as alters escolhidas, pelo `designs` do deck.
  const changeDeck = async (deckId: string) => {
    const deck = decks?.find((d) => d.id === deckId);
    if (!deck) return;
    setDeckError(null);
    try {
      const shared = await withCustomCards(deck, customCards ?? []);
      await room.act({ type: 'changeDeck', deck: shared, deckId: deck.id });
    } catch (e) {
      setDeckError((e as Error).message);
    }
  };
  // Pronto leva a versão atual do deck escolhido: a cópia da sala é de quando ele foi escolhido, e o deck pode ter sido
  // editado depois (por exemplo entre uma partida e outra). Deck excluído: fica a cópia da sala; deck que deixou de
  // seguir as regras: o servidor recusa e mostra o motivo.
  const toggleReady = async () => {
    if (me?.ready) return room.act({ type: 'setReady', ready: false });
    setDeckError(null);
    const deck = view.yourDeckId ? allDecks?.find((d) => d.id === view.yourDeckId) : undefined;
    try {
      const shared = deck ? await withCustomCards(deck, customCards ?? []) : undefined;
      await room.act(shared ? { type: 'setReady', ready: true, deck: shared } : { type: 'setReady', ready: true });
    } catch (e) {
      setDeckError((e as Error).message);
    }
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Sala de {host?.nickname ?? '…'}</h1>
        <p className="text-sm text-muted">
          {view.status === 'waiting'
            ? 'Esperando o oponente entrar.'
            : starting
              ? 'Os dois estão prontos.'
              : 'Cada um escolhe o deck e marca Pronto.'}
        </p>
      </div>

      {view.you === 'host' && view.status === 'waiting' && (
        <section className={card}>
          <InviteBox id={view.id} />
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-2">
        <PlayerSlot player={host} isYou={view.you === 'host'} label="Anfitrião" />
        <PlayerSlot player={guest} isYou={view.you === 'guest'} label="Convidado" />
      </section>

      {me && !starting && (
        <section className={card}>
          <div className="flex flex-col gap-1 text-sm text-muted">
            {me.deckName ? 'Seu deck (trocar desmarca o Pronto)' : 'Escolha seu deck para esta partida'}
            <DeckSelect
              value=""
              onChange={changeDeck}
              disabled={room.busy}
              placeholder={me.deckName ? `Atual: ${me.deckName}` : 'Escolha um deck…'}
            />
          </div>
          {(deckError ?? room.actionError) && <p className="text-sm text-danger">{deckError ?? room.actionError}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={room.busy || !me.deckName}
              onClick={toggleReady}
              className={`rounded-lg px-5 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                me.ready ? 'bg-surface-2 hover:bg-border' : 'bg-ok text-bg hover:brightness-110'
              }`}
            >
              {me.ready ? 'Cancelar pronto' : 'Pronto'}
            </button>
            <span className="text-sm text-muted">
              {!me.deckName
                ? 'Escolha um deck para poder marcar Pronto.'
                : view.status === 'waiting'
                  ? 'A partida começa quando os dois estiverem prontos.'
                  : null}
            </span>
          </div>
        </section>
      )}

      <div>
        <LeaveButton view={view} room={room} />
      </div>
    </div>
  );
}

export default function RoomPage() {
  const { id } = useParams<{ id: string }>();
  const room = useRoom(id);
  const { view, loadError } = room;
  // O apelido da sala acompanha o do cabeçalho (trocado aqui ou em outra tela enquanto o jogador estava fora).
  const nickname = useNickname().trim();
  const seated = view?.players.find((p) => p.seat === view.you)?.nickname;
  useEffect(() => {
    if (seated && nickname && seated !== nickname) void roomApi.act(id, { type: 'rename', nickname }).catch(() => undefined);
  }, [id, seated, nickname]);

  if (!view) {
    if (loadError && loadError.status !== 0) return <Notice title={loadError.message} />;
    return <p className="text-muted">{loadError ? loadError.message : 'Carregando sala…'}</p>;
  }

  if (!view.you) {
    const host = view.players.find((p) => p.seat === 'host');
    if (view.status !== 'waiting') return <Notice title="Sala cheia">Esta sala já tem dois jogadores.</Notice>;
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <div>
          <h1 className="text-2xl font-bold">Sala de {host?.nickname}</h1>
          <p className="text-sm text-muted">Entre na sala. O deck você escolhe lá dentro.</p>
        </div>
        <section className={card}>
          <RoomEntryButton submitLabel="Entrar na sala" busy={room.busy} error={room.actionError} onSubmit={room.join} />
        </section>
      </div>
    );
  }

  return (
    <>
      {loadError?.status === 0 && (
        <p className="mx-auto mb-4 max-w-4xl rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {loadError.message} Tentando reconectar…
        </p>
      )}
      {view.status === 'starting' ? <Match view={view} room={room} /> : <Lobby view={view} room={room} />}
    </>
  );
}
