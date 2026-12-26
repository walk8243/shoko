import { describe, expect, it } from 'vitest';
import { serializePositionKey, setPieceAt } from './board';
import {
  createGameSession,
  playMove,
  resetGame,
  resignGame,
  undoMove,
} from './game';
import { createEmptyHandCounts, getPieceAt } from './initialPosition';
import type {
  Board,
  BoardFile,
  BoardRank,
  BoardRow,
  GameState,
  HandCounts,
  Move,
  Piece,
  Player,
} from './types';

function createEmptyBoard(): Board {
  const emptyRow: BoardRow = [
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  return [
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
    emptyRow,
  ];
}

interface PiecePlacement {
  readonly file: BoardFile;
  readonly rank: BoardRank;
  readonly owner: Player;
  readonly type: Piece['type'];
  readonly promoted?: boolean;
}

function makeState(
  placements: readonly PiecePlacement[],
  turn: Player = 'sente',
  senteHand: Partial<HandCounts> = {},
  goteHand: Partial<HandCounts> = {},
): GameState {
  let board = createEmptyBoard();
  for (const p of placements) {
    board = setPieceAt(
      board,
      { file: p.file, rank: p.rank },
      { owner: p.owner, type: p.type, promoted: p.promoted ?? false },
    );
  }
  return {
    board,
    hands: {
      sente: { ...createEmptyHandCounts(), ...senteHand },
      gote: { ...createEmptyHandCounts(), ...goteHand },
    },
    turn,
  };
}

function playMoves(initialState: GameState, moves: readonly Move[]) {
  let session = createGameSession(initialState);
  for (const move of moves) {
    session = playMove(session, move);
  }
  return session;
}

describe('game: 対局進行・履歴・待った・投了・リセット', () => {
  it('指し手進行に伴い手番・手数・MoveRecord が正しく記録される', () => {
    let session = createGameSession();
    expect(session.status).toEqual({ type: 'playing' });
    expect(session.inCheck).toBe(false);
    expect(session.history).toHaveLength(0);

    session = playMove(session, {
      kind: 'move',
      from: { file: 7, rank: 7 },
      to: { file: 7, rank: 6 },
      pieceType: 'pawn',
      promote: false,
    });
    expect(session.state.turn).toBe('gote');
    expect(session.history).toHaveLength(1);
    expect(session.history[0]?.record).toEqual({
      move: {
        kind: 'move',
        from: { file: 7, rank: 7 },
        to: { file: 7, rank: 6 },
        pieceType: 'pawn',
        promote: false,
      },
      player: 'sente',
      captured: null,
      wasPromotedBefore: false,
      givesCheck: false,
      ply: 1,
    });
  });

  it('非合法手および終局後の playMove はエラーを送出する', () => {
    const session = createGameSession();
    expect(() =>
      playMove(session, {
        kind: 'move',
        from: { file: 7, rank: 7 },
        to: { file: 7, rank: 5 },
        pieceType: 'pawn',
        promote: false,
      }),
    ).toThrowError();

    const resigned = resignGame(session);
    expect(() =>
      playMove(resigned, {
        kind: 'move',
        from: { file: 7, rank: 7 },
        to: { file: 7, rank: 6 },
        pieceType: 'pawn',
        promote: false,
      }),
    ).toThrowError();
  });

  it('頭金による詰みを自動検出し、待ったで直前局面へ戻せる', () => {
    const preMateState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { gold: 1 },
    );

    const mateSession = playMove(createGameSession(preMateState), {
      kind: 'drop',
      to: { file: 5, rank: 2 },
      pieceType: 'gold',
    });

    expect(mateSession.inCheck).toBe(true);
    expect(mateSession.status).toEqual({ type: 'checkmate', winner: 'sente' });

    const undone = undoMove(mateSession);
    expect(undone.status).toEqual({ type: 'playing' });
    expect(undone.inCheck).toBe(false);
    expect(undone.state.hands.sente.gold).toBe(1);
    expect(undone.history).toHaveLength(0);
  });

  it('成駒捕獲・成り移動からの undoMove が盤面と持ち駒を完全に復元する', () => {
    const state = makeState([
      { file: 5, rank: 4, owner: 'sente', type: 'silver' },
      { file: 5, rank: 3, owner: 'gote', type: 'pawn', promoted: true },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 1, rank: 1, owner: 'gote', type: 'king' },
    ]);

    const afterCapture = playMove(createGameSession(state), {
      kind: 'move',
      from: { file: 5, rank: 4 },
      to: { file: 5, rank: 3 },
      pieceType: 'silver',
      promote: true,
    });
    expect(afterCapture.history[0]?.record.captured).toBe('pawn');
    expect(afterCapture.history[0]?.record.wasPromotedBefore).toBe(false);
    expect(afterCapture.state.hands.sente.pawn).toBe(1);

    const undone = undoMove(afterCapture);
    expect(undone.state.hands.sente.pawn).toBe(0);
    expect(getPieceAt(undone.state.board, { file: 5, rank: 4 })).toEqual({
      owner: 'sente',
      type: 'silver',
      promoted: false,
    });
    expect(getPieceAt(undone.state.board, { file: 5, rank: 3 })).toEqual({
      owner: 'gote',
      type: 'pawn',
      promoted: true,
    });
  });

  it('0手時の undoMove は no-op、投了からの undoMove は対局中へ戻り、resetGame で初期化される', () => {
    const initial = createGameSession();
    expect(undoMove(initial)).toBe(initial);

    const resigned = resignGame(initial, 'sente');
    expect(resigned.status).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });

    const resumed = undoMove(resigned);
    expect(resumed.status).toEqual({ type: 'playing' });

    const progressed = playMove(resumed, {
      kind: 'move',
      from: { file: 2, rank: 7 },
      to: { file: 2, rank: 6 },
      pieceType: 'pawn',
      promote: false,
    });
    const reset = resetGame();
    expect(reset.history).toHaveLength(0);
    expect(reset.state.turn).toBe('sente');
    expect(progressed.history).toHaveLength(1);
  });
});

describe('game: 千日手・連続王手の千日手', () => {
  it('serializePositionKey が手番・持ち駒・成り状態を区別する', () => {
    const base = makeState([
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 5, owner: 'sente', type: 'pawn', promoted: false },
    ]);
    const diffTurn = { ...base, turn: 'gote' as const };
    const diffHand = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 5, owner: 'sente', type: 'pawn', promoted: false },
      ],
      'sente',
      { pawn: 1 },
    );
    const diffPromoted = makeState([
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 5, owner: 'sente', type: 'pawn', promoted: true },
    ]);
    expect(serializePositionKey(base)).not.toBe(serializePositionKey(diffTurn));
    expect(serializePositionKey(base)).not.toBe(serializePositionKey(diffHand));
    expect(serializePositionKey(base)).not.toBe(
      serializePositionKey(diffPromoted),
    );
  });

  it('同一局面が3回までは継続し、4回目出現で通常千日手（引き分け）になる', () => {
    const cycle: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 2, rank: 8 },
        to: { file: 3, rank: 8 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 8, rank: 2 },
        to: { file: 7, rank: 2 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 3, rank: 8 },
        to: { file: 2, rank: 8 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 7, rank: 2 },
        to: { file: 8, rank: 2 },
        pieceType: 'rook',
        promote: false,
      },
    ];

    const initial = createGameSession();
    // 2周目終了時 = 初期局面が3回目 → まだ playing
    let session = initial;
    for (let i = 0; i < 2; i += 1) {
      for (const move of cycle) {
        session = playMove(session, move);
      }
    }
    expect(session.status).toEqual({ type: 'playing' });

    // 3周目終了時 = 初期局面が4回目 → sennichite
    for (const move of cycle) {
      session = playMove(session, move);
    }
    expect(session.status).toEqual({ type: 'sennichite' });

    // 千日手からの undoMove で対局中へ戻れる
    const undone = undoMove(session);
    expect(undone.status).toEqual({ type: 'playing' });
    expect(undone.history).toHaveLength(11);
  });

  it('連続王手の千日手（先手が王手側・4回目到達が先手手番）で先手の反則負けになる', () => {
    // 初期局面: 後手玉41、先手飛53、先手玉99
    // 1. 先手飛 53→43 (王手!) 2. 後手玉 41→51 3. 先手飛 43→53 (王手!) 4. 後手玉 51→41 (初期局面に戻る!)
    const perpetualInitial = makeState([
      { file: 4, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 3, owner: 'sente', type: 'rook' },
      { file: 9, rank: 9, owner: 'sente', type: 'king' },
    ]);
    const checkCycle: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 5, rank: 3 },
        to: { file: 4, rank: 3 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 1 },
        to: { file: 5, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 3 },
        to: { file: 5, rank: 3 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 1 },
        to: { file: 4, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
    ];

    const session = playMoves(perpetualInitial, [
      ...checkCycle,
      ...checkCycle,
      ...checkCycle,
    ]);
    expect(session.state.turn).toBe('sente');
    expect(session.status).toEqual({
      type: 'perpetual_check_foul',
      winner: 'gote',
      loser: 'sente',
    });
  });

  it('連続王手の千日手（先手が王手側・4回目到達が後手手番）でも先手の反則負けになる', () => {
    // 初期局面（後手手番・王手されている状態）: 後手玉41、先手飛43、先手玉99
    // 1. 後手玉 41→51 2. 先手飛 43→53 (王手!) 3. 後手玉 51→41 4. 先手飛 53→43 (王手! 初期局面に戻る)
    const perpetualInitial = makeState(
      [
        { file: 4, rank: 1, owner: 'gote', type: 'king' },
        { file: 4, rank: 3, owner: 'sente', type: 'rook' },
        { file: 9, rank: 9, owner: 'sente', type: 'king' },
      ],
      'gote',
    );
    const checkCycle: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 4, rank: 1 },
        to: { file: 5, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 3 },
        to: { file: 5, rank: 3 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 1 },
        to: { file: 4, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 3 },
        to: { file: 4, rank: 3 },
        pieceType: 'rook',
        promote: false,
      },
    ];

    const session = playMoves(perpetualInitial, [
      ...checkCycle,
      ...checkCycle,
      ...checkCycle,
    ]);
    expect(session.state.turn).toBe('gote');
    expect(session.status).toEqual({
      type: 'perpetual_check_foul',
      winner: 'gote',
      loser: 'sente',
    });

    // 連続王手の千日手からの undoMove で対局中・王手状態が復元される
    const undone = undoMove(session);
    expect(undone.status).toEqual({ type: 'playing' });
    expect(undone.inCheck).toBe(false);
    expect(undone.history).toHaveLength(11);
  });

  it('後手が王手側の連続王手の千日手で後手の反則負けになる', () => {
    // 初期局面（後手手番）: 先手玉49、後手飛57、後手玉11
    const gotePerpetualInitial = makeState(
      [
        { file: 4, rank: 9, owner: 'sente', type: 'king' },
        { file: 5, rank: 7, owner: 'gote', type: 'rook' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ],
      'gote',
    );
    const checkCycle: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 5, rank: 7 },
        to: { file: 4, rank: 7 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 9 },
        to: { file: 5, rank: 9 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 7 },
        to: { file: 5, rank: 7 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 9 },
        to: { file: 4, rank: 9 },
        pieceType: 'king',
        promote: false,
      },
    ];

    const session = playMoves(gotePerpetualInitial, [
      ...checkCycle,
      ...checkCycle,
      ...checkCycle,
    ]);
    expect(session.status).toEqual({
      type: 'perpetual_check_foul',
      winner: 'sente',
      loser: 'gote',
    });
  });

  it('序盤の非王手手を挟んだ途中からの連続王手の千日手を正しく反則負け判定する', () => {
    // 序盤2手（非王手）で 53飛 の位置へ進めてから、その局面を起点に連続王手サイクルに入る
    const openingInitial = makeState([
      { file: 4, rank: 1, owner: 'gote', type: 'king' },
      { file: 6, rank: 4, owner: 'sente', type: 'rook' },
      { file: 9, rank: 8, owner: 'sente', type: 'king' },
      { file: 1, rank: 2, owner: 'gote', type: 'pawn' },
    ]);
    const prelude: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 6, rank: 4 },
        to: { file: 5, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 1, rank: 2 },
        to: { file: 1, rank: 3 },
        pieceType: 'pawn',
        promote: false,
      },
    ];
    const checkCycle: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 5, rank: 4 },
        to: { file: 4, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 1 },
        to: { file: 5, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 4 },
        to: { file: 5, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 1 },
        to: { file: 4, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
    ];

    const session = playMoves(openingInitial, [
      ...prelude,
      ...checkCycle,
      ...checkCycle,
      ...checkCycle,
    ]);
    expect(session.history).toHaveLength(14);
    expect(session.status).toEqual({
      type: 'perpetual_check_foul',
      winner: 'gote',
      loser: 'sente',
    });
  });

  it('初回出現〜4回目出現の途中に非王手手が含まれる場合は通常千日手（引き分け）になる', () => {
    // 1周目は非王手の往復で初期局面（2回目）へ戻り、2・3周目のみ連続王手で4回目へ到達
    const initial = makeState([
      { file: 4, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 4, owner: 'sente', type: 'rook' },
      { file: 9, rank: 9, owner: 'sente', type: 'king' },
      { file: 1, rank: 1, owner: 'gote', type: 'rook' },
    ]);
    const nonCheckLoop: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 5, rank: 4 },
        to: { file: 6, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 1, rank: 1 },
        to: { file: 2, rank: 1 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 6, rank: 4 },
        to: { file: 5, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 2, rank: 1 },
        to: { file: 1, rank: 1 },
        pieceType: 'rook',
        promote: false,
      },
    ];
    const checkLoop: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 5, rank: 4 },
        to: { file: 4, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 1 },
        to: { file: 5, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 4 },
        to: { file: 5, rank: 4 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 1 },
        to: { file: 4, rank: 1 },
        pieceType: 'king',
        promote: false,
      },
    ];

    const session = playMoves(initial, [
      ...nonCheckLoop,
      ...checkLoop,
      ...checkLoop,
    ]);
    expect(session.status).toEqual({ type: 'sennichite' });
  });

  it('受け側が一部の手で逆王手しても、王手側のみ全手王手なら王手側の反則負けになる', () => {
    // 31後手角の斜線(31-42-53-64-75-86-97)に42後手玉・53先手飛・97先手玉
    // 1. 先手飛 53→43 (王手) 2. 後手玉 42→52 (開き逆王手!) 3. 先手飛 43→53 (合駒兼王手!) 4. 後手玉 52→42 (非王手)
    const counterCheckInitial = makeState([
      { file: 3, rank: 1, owner: 'gote', type: 'bishop' },
      { file: 4, rank: 2, owner: 'gote', type: 'king' },
      { file: 5, rank: 3, owner: 'sente', type: 'rook' },
      { file: 9, rank: 7, owner: 'sente', type: 'king' },
    ]);
    const cycle: readonly Move[] = [
      {
        kind: 'move',
        from: { file: 5, rank: 3 },
        to: { file: 4, rank: 3 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 2 },
        to: { file: 5, rank: 2 },
        pieceType: 'king',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 4, rank: 3 },
        to: { file: 5, rank: 3 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 5, rank: 2 },
        to: { file: 4, rank: 2 },
        pieceType: 'king',
        promote: false,
      },
    ];

    const session = playMoves(counterCheckInitial, [
      ...cycle,
      ...cycle,
      ...cycle,
    ]);
    // 2手目が実際に逆王手になっていることを確認
    expect(session.history[1]?.record.givesCheck).toBe(true);
    expect(session.history[3]?.record.givesCheck).toBe(false);
    expect(session.status).toEqual({
      type: 'perpetual_check_foul',
      winner: 'gote',
      loser: 'sente',
    });
  });
});
