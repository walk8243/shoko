import { describe, expect, it } from 'vitest';
import { serializePositionKey } from './board';
import {
  createGameSession,
  createGameSessionFromSfen,
  goToEnd,
  goToNext,
  goToPly,
  goToPrev,
  goToStart,
  playMove,
  resetGame,
  resignGame,
  undoMove,
} from './game';
import { createInitialGameState, getPieceAt } from './initialPosition';
import { INITIAL_SFEN, serializeSfen } from './sfen';
import { makeState } from './testHelpers';
import type { GameState, Move } from './types';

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

describe('game: 履歴カーソル・非破壊再生・SFENセッション生成', () => {
  const openingMoves: readonly Move[] = [
    {
      kind: 'move',
      from: { file: 7, rank: 7 },
      to: { file: 7, rank: 6 },
      pieceType: 'pawn',
      promote: false,
    },
    {
      kind: 'move',
      from: { file: 3, rank: 3 },
      to: { file: 3, rank: 4 },
      pieceType: 'pawn',
      promote: false,
    },
    {
      kind: 'move',
      from: { file: 8, rank: 8 },
      to: { file: 2, rank: 2 },
      pieceType: 'bishop',
      promote: true,
    },
    {
      kind: 'move',
      from: { file: 3, rank: 1 },
      to: { file: 2, rank: 2 },
      pieceType: 'silver',
      promote: false,
    },
  ];

  it('goToStart / goToPrev / goToNext / goToEnd / goToPly が履歴を破壊せずに任意局面を復元する', () => {
    const initial = createGameSession();
    expect(initial.currentPly).toBe(0);
    expect(initial.finalStatus).toEqual({ type: 'playing' });
    expect(serializePositionKey(initial.initialState)).toBe(
      initial.initialPositionKey,
    );

    const progressed = playMoves(initial.initialState, openingMoves);
    expect(progressed.history).toHaveLength(4);
    expect(progressed.currentPly).toBe(4);
    expect(progressed.history[2]?.stateAfter).toBeDefined();

    // 範囲外・NaN・同一手数の境界動作
    expect(goToNext(progressed)).toBe(progressed);
    expect(goToEnd(progressed)).toBe(progressed);
    expect(goToPly(progressed, 4)).toBe(progressed);
    expect(goToPly(progressed, Number.NaN)).toBe(progressed);

    // 2手目へジャンプ（履歴は4手のまま維持される）
    const atPly2 = goToPly(progressed, 2);
    expect(atPly2.currentPly).toBe(2);
    expect(atPly2.history).toHaveLength(4);
    expect(atPly2.state.turn).toBe('sente');
    expect(getPieceAt(atPly2.state.board, { file: 7, rank: 6 })?.type).toBe(
      'pawn',
    );
    expect(getPieceAt(atPly2.state.board, { file: 3, rank: 4 })?.type).toBe(
      'pawn',
    );
    expect(getPieceAt(atPly2.state.board, { file: 8, rank: 8 })?.type).toBe(
      'bishop',
    );
    expect(atPly2.state.hands.sente.bishop).toBe(0);

    // 3手目（角成り捕獲直後）へ進む
    const atPly3 = goToNext(atPly2);
    expect(atPly3.currentPly).toBe(3);
    expect(atPly3.state.turn).toBe('gote');
    expect(atPly3.state.hands.sente.bishop).toBe(1);
    expect(getPieceAt(atPly3.state.board, { file: 2, rank: 2 })).toEqual({
      owner: 'sente',
      type: 'bishop',
      promoted: true,
    });

    // 小数・負数・Infinity・上限超過のクランプ
    const backToStart = goToPly(atPly3, -5);
    expect(backToStart.currentPly).toBe(0);
    expect(serializePositionKey(backToStart.state)).toBe(
      progressed.initialPositionKey,
    );
    expect(goToStart(atPly3).currentPly).toBe(0);
    expect(goToPrev(backToStart)).toBe(backToStart);
    expect(goToPly(atPly2, 2.9).currentPly).toBe(2);
    expect(goToPly(atPly2, -0).currentPly).toBe(0);
    expect(goToPly(atPly2, Number.NEGATIVE_INFINITY).currentPly).toBe(0);
    expect(goToPly(backToStart, Number.POSITIVE_INFINITY).currentPly).toBe(4);
    expect(goToPly(backToStart, 99).currentPly).toBe(4);
    expect(goToEnd(backToStart).state).toBe(progressed.state);
  });

  it('終局後の過去局面再生中は status が playing になり、最終手へ戻ると finalStatus が復元される', () => {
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
    expect(mateSession.status).toEqual({ type: 'checkmate', winner: 'sente' });
    expect(mateSession.finalStatus).toEqual({
      type: 'checkmate',
      winner: 'sente',
    });

    const atStart = goToStart(mateSession);
    expect(atStart.currentPly).toBe(0);
    expect(atStart.inCheck).toBe(false);
    expect(atStart.status).toEqual({ type: 'playing' });
    expect(atStart.finalStatus).toEqual({ type: 'checkmate', winner: 'sente' });

    const backAtEnd = goToEnd(atStart);
    expect(backAtEnd.currentPly).toBe(1);
    expect(backAtEnd.inCheck).toBe(true);
    expect(backAtEnd.status).toEqual({ type: 'checkmate', winner: 'sente' });
  });

  it('過去局面から playMove すると以降の履歴が切り捨てられ、新手順として対局続行できる', () => {
    const progressed = playMoves(createInitialGameState(), openingMoves);
    const atPly1 = goToPly(progressed, 1);

    // 1手目から別手順（8四歩）を指す
    const branched = playMove(atPly1, {
      kind: 'move',
      from: { file: 8, rank: 3 },
      to: { file: 8, rank: 4 },
      pieceType: 'pawn',
      promote: false,
    });
    expect(branched.history).toHaveLength(2);
    expect(branched.currentPly).toBe(2);
    expect(branched.history[0]?.record.move).toEqual(openingMoves[0]);
    expect(branched.history[1]?.record.move).toEqual({
      kind: 'move',
      from: { file: 8, rank: 3 },
      to: { file: 8, rank: 4 },
      pieceType: 'pawn',
      promote: false,
    });
    expect(branched.history[1]?.record.ply).toBe(2);
    expect(branched.status).toEqual({ type: 'playing' });
    expect(branched.finalStatus).toEqual({ type: 'playing' });
  });

  it('過去局面での undoMove と resignGame が履歴を切り詰めて整合動作する', () => {
    const progressed = resignGame(
      playMoves(createInitialGameState(), openingMoves),
    );
    expect(progressed.finalStatus).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });

    // 最終手での undoMove は投了取消のみ（手数4維持）
    const cancelResign = undoMove(progressed);
    expect(cancelResign.currentPly).toBe(4);
    expect(cancelResign.history).toHaveLength(4);
    expect(cancelResign.status).toEqual({ type: 'playing' });
    expect(cancelResign.finalStatus).toEqual({ type: 'playing' });

    // 過去局面（2手目）での undoMove は 1手目まで切り詰めて playing に戻す
    const atPly2 = goToPly(progressed, 2);
    const undoneFromPast = undoMove(atPly2);
    expect(undoneFromPast.currentPly).toBe(1);
    expect(undoneFromPast.history).toHaveLength(1);
    expect(undoneFromPast.status).toEqual({ type: 'playing' });
    expect(undoneFromPast.finalStatus).toEqual({ type: 'playing' });

    // 0手目に移動して undoMove は no-op
    const atStart = goToStart(progressed);
    expect(undoMove(atStart)).toBe(atStart);

    // 過去局面（2手目）での resignGame は 2手目以降を切り詰めて投了にする
    const resignedAtPast = resignGame(atPly2);
    expect(resignedAtPast.history).toHaveLength(2);
    expect(resignedAtPast.currentPly).toBe(2);
    expect(resignedAtPast.status).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });
    expect(resignedAtPast.finalStatus).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });
  });

  it('createGameSessionFromSfen が平手・任意局面（王手/詰み含む）を正しく構築し不正文字列で例外を送出する', () => {
    const hirate = createGameSessionFromSfen(INITIAL_SFEN);
    expect(serializePositionKey(hirate.state)).toBe(
      createGameSession().initialPositionKey,
    );
    expect(hirate.currentPly).toBe(0);

    const mateState = makeState([
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 2, owner: 'sente', type: 'gold' },
      { file: 5, rank: 3, owner: 'sente', type: 'gold' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
    ]);
    const mateGoteTurn = { ...mateState, turn: 'gote' as const };
    const mateSession = createGameSessionFromSfen(serializeSfen(mateGoteTurn));
    expect(mateSession.inCheck).toBe(true);
    expect(mateSession.status).toEqual({ type: 'checkmate', winner: 'sente' });
    expect(mateSession.finalStatus).toEqual({
      type: 'checkmate',
      winner: 'sente',
    });
    // 初期局面詰みセッションでの goToPly / undoMove / resignGame は安全に状態維持される
    expect(goToPly(mateSession, 0)).toBe(mateSession);
    expect(goToPly(mateSession, 5)).toBe(mateSession);
    expect(undoMove(mateSession)).toBe(mateSession);
    expect(resignGame(mateSession)).toBe(mateSession);

    expect(() => createGameSessionFromSfen('invalid-sfen')).toThrowError();
  });
});
