import { describe, expect, it } from 'vitest';
import { setPieceAt } from './board';
import {
  createEmptyHandCounts,
  createInitialGameState,
  getPieceAt,
} from './initialPosition';
import {
  applyMoveToState,
  canPromote,
  getAllLegalMoves,
  getLegalBoardMovesFrom,
  getLegalDropMovesForPiece,
  getPromotionOption,
  isInCheck,
  isLegalMove,
  isSquareAttackedBy,
  mustPromote,
} from './rules';
import type {
  Board,
  BoardFile,
  BoardPosition,
  BoardRank,
  BoardRow,
  GameState,
  HandCounts,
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

function coords(positions: readonly BoardPosition[]): string[] {
  return positions.map((p) => `${p.file}${p.rank}`).sort();
}

function uniqueCoords(positions: readonly BoardPosition[]): string[] {
  return [...new Set(coords(positions))];
}

describe('rules: 初期局面・駒の移動', () => {
  it('平手初期局面の先手合法手数が30手である', () => {
    const state = createInitialGameState();
    const moves = getAllLegalMoves(state);
    expect(moves).toHaveLength(30);
    expect(isInCheck(state.board, 'sente')).toBe(false);
    expect(isInCheck(state.board, 'gote')).toBe(false);
  });

  it('全生駒8種の移動方向（先手・後手）が正しい', () => {
    // 玉（55）: 8方向
    const kingMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(kingMoves.map((m) => m.to))).toEqual(
      ['44', '45', '46', '54', '56', '64', '65', '66'].sort(),
    );

    // 金（先手55 / 後手55）
    const senteGold = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(senteGold.map((m) => m.to))).toEqual(
      ['44', '45', '54', '56', '64', '65'].sort(),
    );

    const goteGold = getLegalBoardMovesFrom(
      makeState(
        [
          { file: 5, rank: 5, owner: 'gote', type: 'gold' },
          { file: 5, rank: 9, owner: 'sente', type: 'king' },
          { file: 1, rank: 1, owner: 'gote', type: 'king' },
        ],
        'gote',
      ),
      { file: 5, rank: 5 },
    );
    expect(coords(goteGold.map((m) => m.to))).toEqual(
      ['45', '46', '54', '56', '65', '66'].sort(),
    );

    // 銀（先手55）
    const senteSilver = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'silver' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(senteSilver.map((m) => m.to))).toEqual(
      ['44', '46', '54', '64', '66'].sort(),
    );

    // 銀（後手55）
    const goteSilver = getLegalBoardMovesFrom(
      makeState(
        [
          { file: 5, rank: 5, owner: 'gote', type: 'silver' },
          { file: 5, rank: 9, owner: 'sente', type: 'king' },
          { file: 1, rank: 1, owner: 'gote', type: 'king' },
        ],
        'gote',
      ),
      { file: 5, rank: 5 },
    );
    expect(coords(goteSilver.map((m) => m.to))).toEqual(
      ['44', '46', '56', '64', '66'].sort(),
    );

    // 桂馬（味方駒を飛び越えて2段前左右へ移動）
    const knightMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'knight' },
        { file: 5, rank: 4, owner: 'sente', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(uniqueCoords(knightMoves.map((m) => m.to))).toEqual(['43', '63']);
    // 敵陣3段へ入るため任意成り・不成の両方が生成される
    expect(knightMoves).toHaveLength(4);

    // 香車（遮蔽確認: 53の敵歩まで進めてそれより先は不可）
    const lanceMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 6, owner: 'sente', type: 'lance' },
        { file: 5, rank: 3, owner: 'gote', type: 'pawn' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 6 },
    );
    expect(uniqueCoords(lanceMoves.map((m) => m.to))).toEqual([
      '53',
      '54',
      '55',
    ]);

    // 飛車（味方駒手前で止まり、敵駒マスは捕獲可）
    const rookMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'rook' },
        { file: 5, rank: 4, owner: 'sente', type: 'gold' },
        { file: 3, rank: 5, owner: 'gote', type: 'pawn' },
        { file: 5, rank: 7, owner: 'gote', type: 'pawn' },
        { file: 7, rank: 5, owner: 'sente', type: 'gold' },
        { file: 1, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(rookMoves.map((m) => m.to))).toEqual(
      ['35', '45', '56', '57', '65'].sort(),
    );

    // 角（斜め遮蔽）
    const bishopMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'bishop' },
        { file: 4, rank: 4, owner: 'sente', type: 'gold' },
        { file: 6, rank: 4, owner: 'gote', type: 'pawn' },
        { file: 4, rank: 6, owner: 'sente', type: 'gold' },
        { file: 7, rank: 7, owner: 'gote', type: 'pawn' },
        { file: 1, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(bishopMoves.map((m) => m.to))).toEqual(['64', '66', '77']);

    // 歩（後手55 → 56）
    const gotePawn = getLegalBoardMovesFrom(
      makeState(
        [
          { file: 5, rank: 5, owner: 'gote', type: 'pawn' },
          { file: 1, rank: 9, owner: 'sente', type: 'king' },
          { file: 1, rank: 1, owner: 'gote', type: 'king' },
        ],
        'gote',
      ),
      { file: 5, rank: 5 },
    );
    expect(coords(gotePawn.map((m) => m.to))).toEqual(['56']);
  });

  it('全成駒6種（龍・馬・全・圭・杏・と）の移動が正しい', () => {
    // 龍（55）: 周辺を味方で塞ぎつつ斜め1マスを検証
    const dragonMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'rook', promoted: true },
        { file: 5, rank: 4, owner: 'sente', type: 'pawn' },
        { file: 5, rank: 6, owner: 'sente', type: 'pawn' },
        { file: 4, rank: 5, owner: 'sente', type: 'pawn' },
        { file: 6, rank: 5, owner: 'sente', type: 'pawn' },
        { file: 1, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(dragonMoves.map((m) => m.to))).toEqual(
      ['44', '46', '64', '66'].sort(),
    );

    // 馬（55）: 斜めを塞ぎつつ縦横1マスを検証
    const horseMoves = getLegalBoardMovesFrom(
      makeState([
        { file: 5, rank: 5, owner: 'sente', type: 'bishop', promoted: true },
        { file: 4, rank: 4, owner: 'sente', type: 'pawn' },
        { file: 6, rank: 4, owner: 'sente', type: 'pawn' },
        { file: 4, rank: 6, owner: 'sente', type: 'pawn' },
        { file: 6, rank: 6, owner: 'sente', type: 'pawn' },
        { file: 1, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ]),
      { file: 5, rank: 5 },
    );
    expect(coords(horseMoves.map((m) => m.to))).toEqual(
      ['45', '54', '56', '65'].sort(),
    );

    // 全・圭・杏・とは金と同じ6方向
    for (const type of ['silver', 'knight', 'lance', 'pawn'] as const) {
      const moves = getLegalBoardMovesFrom(
        makeState([
          { file: 5, rank: 5, owner: 'sente', type, promoted: true },
          { file: 1, rank: 9, owner: 'sente', type: 'king' },
          { file: 1, rank: 1, owner: 'gote', type: 'king' },
        ]),
        { file: 5, rank: 5 },
      );
      expect(coords(moves.map((m) => m.to))).toEqual(
        ['44', '45', '54', '56', '64', '65'].sort(),
      );
      // 既成駒のため promote=true の手は生成されない
      expect(moves.every((m) => !m.promote)).toBe(true);
    }
  });
});

describe('rules: 成り・捕獲・イミュータブル性', () => {
  it('敵陣出入りによる任意成りと行き所のない強制成りを判定する', () => {
    const sentePawn: Piece = { owner: 'sente', type: 'pawn', promoted: false };
    expect(
      getPromotionOption(sentePawn, { file: 5, rank: 5 }, { file: 5, rank: 4 }),
    ).toBe('none');
    expect(
      getPromotionOption(sentePawn, { file: 5, rank: 4 }, { file: 5, rank: 3 }),
    ).toBe('optional');
    expect(
      getPromotionOption(sentePawn, { file: 5, rank: 2 }, { file: 5, rank: 1 }),
    ).toBe('forced');
    expect(mustPromote(sentePawn, { file: 5, rank: 1 })).toBe(true);

    // 敵陣から出る移動でも任意成り可能
    const senteSilver: Piece = {
      owner: 'sente',
      type: 'silver',
      promoted: false,
    };
    expect(
      canPromote(senteSilver, { file: 5, rank: 3 }, { file: 5, rank: 4 }),
    ).toBe(true);

    // 桂馬の強制成り（先手: 1〜2段、後手: 8〜9段）
    const senteKnight: Piece = {
      owner: 'sente',
      type: 'knight',
      promoted: false,
    };
    expect(
      getPromotionOption(
        senteKnight,
        { file: 5, rank: 4 },
        { file: 4, rank: 2 },
      ),
    ).toBe('forced');
    const goteKnight: Piece = {
      owner: 'gote',
      type: 'knight',
      promoted: false,
    };
    expect(
      getPromotionOption(
        goteKnight,
        { file: 5, rank: 6 },
        { file: 4, rank: 8 },
      ),
    ).toBe('forced');

    // 香車の強制成り（後手: 9段）
    const goteLance: Piece = { owner: 'gote', type: 'lance', promoted: false };
    expect(
      getPromotionOption(goteLance, { file: 1, rank: 7 }, { file: 1, rank: 9 }),
    ).toBe('forced');

    // 成れない駒・既成駒は成れない
    expect(
      getPromotionOption(
        { owner: 'sente', type: 'gold', promoted: false },
        { file: 5, rank: 4 },
        { file: 5, rank: 3 },
      ),
    ).toBe('none');
    expect(
      getPromotionOption(
        { owner: 'sente', type: 'king', promoted: false },
        { file: 5, rank: 3 },
        { file: 5, rank: 2 },
      ),
    ).toBe('none');
    expect(
      getPromotionOption(
        { owner: 'sente', type: 'pawn', promoted: true },
        { file: 5, rank: 2 },
        { file: 5, rank: 1 },
      ),
    ).toBe('none');

    // isLegalMove で強制成りの不成拒否・敵陣外の成り拒否を確認
    const forcedPawnState = makeState([
      { file: 5, rank: 2, owner: 'sente', type: 'pawn' },
      { file: 5, rank: 5, owner: 'sente', type: 'silver' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 1, rank: 1, owner: 'gote', type: 'king' },
    ]);
    expect(
      isLegalMove(forcedPawnState, {
        kind: 'move',
        from: { file: 5, rank: 2 },
        to: { file: 5, rank: 1 },
        pieceType: 'pawn',
        promote: false,
      }),
    ).toBe(false);
    expect(
      isLegalMove(forcedPawnState, {
        kind: 'move',
        from: { file: 5, rank: 2 },
        to: { file: 5, rank: 1 },
        pieceType: 'pawn',
        promote: true,
      }),
    ).toBe(true);
    expect(
      isLegalMove(forcedPawnState, {
        kind: 'move',
        from: { file: 5, rank: 5 },
        to: { file: 5, rank: 4 },
        pieceType: 'silver',
        promote: true,
      }),
    ).toBe(false);
  });

  it('敵の成駒を捕獲すると生駒として持ち駒に加わり、元の局面は変更されない', () => {
    const state = makeState([
      { file: 5, rank: 5, owner: 'sente', type: 'rook' },
      { file: 5, rank: 3, owner: 'gote', type: 'pawn', promoted: true },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 1, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const originalHand = { ...state.hands.sente };

    const result = applyMoveToState(state, {
      kind: 'move',
      from: { file: 5, rank: 5 },
      to: { file: 5, rank: 3 },
      pieceType: 'rook',
      promote: true,
    });

    expect(result.captured).toBe('pawn');
    expect(result.wasPromotedBefore).toBe(false);
    expect(result.state.hands.sente.pawn).toBe(1);
    expect(result.state.turn).toBe('gote');
    expect(getPieceAt(result.state.board, { file: 5, rank: 3 })).toEqual({
      owner: 'sente',
      type: 'rook',
      promoted: true,
    });
    expect(getPieceAt(result.state.board, { file: 5, rank: 5 })).toBeNull();

    // イミュータブル性確認
    expect(state.hands.sente).toEqual(originalHand);
    expect(getPieceAt(state.board, { file: 5, rank: 5 })?.type).toBe('rook');
    expect(getPieceAt(state.board, { file: 5, rank: 3 })?.promoted).toBe(true);
  });
});

describe('rules: 打ち込み・禁じ手・王手回避', () => {
  it('行き所のないマスへの打ち込みを禁止し、空マスにのみ打てる', () => {
    const state = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { pawn: 1, lance: 1, knight: 1 },
    );

    const pawnDrops = getLegalDropMovesForPiece(state, 'pawn');
    expect(pawnDrops.every((m) => m.to.rank >= 2)).toBe(true);
    expect(pawnDrops).toHaveLength(9 * 8 - 1); // 59は自玉

    const lanceDrops = getLegalDropMovesForPiece(state, 'lance');
    expect(lanceDrops.every((m) => m.to.rank >= 2)).toBe(true);

    const knightDrops = getLegalDropMovesForPiece(state, 'knight');
    expect(knightDrops.every((m) => m.to.rank >= 3)).toBe(true);
    expect(knightDrops).toHaveLength(9 * 7 - 1);

    // 後手側の行き所のない打ち込み禁止（歩・香: 9段禁止、桂: 8〜9段禁止）
    const goteState = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ],
      'gote',
      {},
      { pawn: 1, lance: 1, knight: 1 },
    );
    expect(
      getLegalDropMovesForPiece(goteState, 'pawn').every((m) => m.to.rank <= 8),
    ).toBe(true);
    expect(
      getLegalDropMovesForPiece(goteState, 'lance').every(
        (m) => m.to.rank <= 8,
      ),
    ).toBe(true);
    expect(
      getLegalDropMovesForPiece(goteState, 'knight').every(
        (m) => m.to.rank <= 7,
      ),
    ).toBe(true);
  });

  it('二歩を禁止するが、成駒「と」や相手歩がある筋への歩打ちは合法である', () => {
    const state = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 6, owner: 'sente', type: 'pawn' }, // 5筋: 生歩あり → 禁止
        { file: 4, rank: 4, owner: 'sente', type: 'pawn', promoted: true }, // 4筋: と金 → 合法
        { file: 3, rank: 4, owner: 'gote', type: 'pawn' }, // 3筋: 相手歩 → 合法
      ],
      'sente',
      { pawn: 1 },
    );

    const pawnDrops = getLegalDropMovesForPiece(state, 'pawn');
    expect(pawnDrops.some((m) => m.to.file === 5)).toBe(false);
    expect(pawnDrops.some((m) => m.to.file === 4 && m.to.rank === 6)).toBe(
      true,
    );
    expect(pawnDrops.some((m) => m.to.file === 3 && m.to.rank === 6)).toBe(
      true,
    );

    // 後手側の二歩禁止・と金除外
    const goteNifuState = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
        { file: 6, rank: 4, owner: 'gote', type: 'pawn' },
        { file: 7, rank: 7, owner: 'gote', type: 'pawn', promoted: true },
      ],
      'gote',
      {},
      { pawn: 1 },
    );
    const gotePawnDrops = getLegalDropMovesForPiece(goteNifuState, 'pawn');
    expect(gotePawnDrops.some((m) => m.to.file === 6)).toBe(false);
    expect(gotePawnDrops.some((m) => m.to.file === 7 && m.to.rank === 5)).toBe(
      true,
    );
  });

  it('打ち歩詰めを禁止し、玉逃げ/取りが可能な打ち歩および突き歩詰めは合法である', () => {
    // 打ち歩詰め局面: 後手玉11、後手香21、後手銀22、先手金13（先手歩持ち）
    // 11玉は事前に王手されておらず、12に歩を打つと詰みになるため禁止
    const uchifuzumeState = makeState(
      [
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
        { file: 2, rank: 1, owner: 'gote', type: 'lance' },
        { file: 2, rank: 2, owner: 'gote', type: 'silver' },
        { file: 1, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { pawn: 1 },
    );
    expect(isInCheck(uchifuzumeState.board, 'gote')).toBe(false);
    expect(
      isLegalMove(uchifuzumeState, {
        kind: 'drop',
        to: { file: 1, rank: 2 },
        pieceType: 'pawn',
      }),
    ).toBe(false);

    // 21 が空いていて玉逃げ可能な場合は打ち歩でも合法
    const escapableState = makeState(
      [
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
        { file: 2, rank: 2, owner: 'gote', type: 'silver' },
        { file: 1, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { pawn: 1 },
    );
    expect(isInCheck(escapableState.board, 'gote')).toBe(false);
    expect(
      isLegalMove(escapableState, {
        kind: 'drop',
        to: { file: 1, rank: 2 },
        pieceType: 'pawn',
      }),
    ).toBe(true);

    // 他駒（後手金22）が 12 の歩を取れる場合は打ち歩詰めにならないので合法
    const capturableByOtherState = makeState(
      [
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
        { file: 2, rank: 1, owner: 'gote', type: 'lance' },
        { file: 2, rank: 2, owner: 'gote', type: 'gold' },
        { file: 1, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { pawn: 1 },
    );
    expect(isInCheck(capturableByOtherState.board, 'gote')).toBe(false);
    expect(
      isLegalMove(capturableByOtherState, {
        kind: 'drop',
        to: { file: 1, rank: 2 },
        pieceType: 'pawn',
      }),
    ).toBe(true);

    // 突き歩詰め: 13 の歩を 12 へ突いて（14飛車で紐付き）詰ます手は合法
    const tsukifuzumeState = makeState([
      { file: 1, rank: 1, owner: 'gote', type: 'king' },
      { file: 2, rank: 1, owner: 'gote', type: 'lance' },
      { file: 2, rank: 2, owner: 'gote', type: 'silver' },
      { file: 1, rank: 3, owner: 'sente', type: 'pawn' },
      { file: 1, rank: 4, owner: 'sente', type: 'rook' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
    ]);
    expect(isInCheck(tsukifuzumeState.board, 'gote')).toBe(false);
    expect(
      isLegalMove(tsukifuzumeState, {
        kind: 'move',
        from: { file: 1, rank: 3 },
        to: { file: 1, rank: 2 },
        pieceType: 'pawn',
        promote: false,
      }),
    ).toBe(true);

    // ピンされた駒しか歩を取れない場合は打ち歩詰め（禁止）
    // 後手玉51、後手香41・61、後手金42（33先手角にピンされている）、先手金53
    const pinnedCapturerState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 4, rank: 1, owner: 'gote', type: 'lance' },
        { file: 6, rank: 1, owner: 'gote', type: 'lance' },
        { file: 4, rank: 2, owner: 'gote', type: 'gold' },
        { file: 3, rank: 3, owner: 'sente', type: 'bishop' },
        { file: 5, rank: 3, owner: 'sente', type: 'gold' },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { pawn: 1 },
    );
    expect(isInCheck(pinnedCapturerState.board, 'gote')).toBe(false);
    expect(
      isLegalMove(pinnedCapturerState, {
        kind: 'drop',
        to: { file: 5, rank: 2 },
        pieceType: 'pawn',
      }),
    ).toBe(false);

    // 強制成りが必要な駒（後手桂27→19成）で打ち歩を取れる場合は打ち歩詰めではない（合法）
    const forcedPromoteCaptureState = makeState(
      [
        { file: 1, rank: 8, owner: 'gote', type: 'king' },
        { file: 1, rank: 7, owner: 'gote', type: 'pawn' },
        { file: 2, rank: 8, owner: 'gote', type: 'pawn' },
        { file: 2, rank: 7, owner: 'gote', type: 'knight' },
        { file: 5, rank: 9, owner: 'sente', type: 'rook' },
        { file: 9, rank: 9, owner: 'sente', type: 'king' },
      ],
      'sente',
      { pawn: 1 },
    );
    expect(isInCheck(forcedPromoteCaptureState.board, 'gote')).toBe(false);
    expect(
      isLegalMove(forcedPromoteCaptureState, {
        kind: 'drop',
        to: { file: 1, rank: 9 },
        pieceType: 'pawn',
      }),
    ).toBe(true);

    // 後手側の打ち歩詰めも禁止される
    const goteUchifuzumeState = makeState(
      [
        { file: 1, rank: 9, owner: 'sente', type: 'king' },
        { file: 2, rank: 9, owner: 'sente', type: 'lance' },
        { file: 2, rank: 8, owner: 'sente', type: 'silver' },
        { file: 1, rank: 7, owner: 'gote', type: 'gold' },
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
      ],
      'gote',
      {},
      { pawn: 1 },
    );
    expect(isInCheck(goteUchifuzumeState.board, 'sente')).toBe(false);
    expect(
      isLegalMove(goteUchifuzumeState, {
        kind: 'drop',
        to: { file: 1, rank: 8 },
        pieceType: 'pawn',
      }),
    ).toBe(false);
  });

  it('ピンされた駒の王手放置移動を禁止し、玉逃げ・王手駒取り・合駒のみ許可する', () => {
    // 5筋に先手玉59・先手金56・後手飛51（金はピンされている）
    const pinnedState = makeState([
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
      { file: 5, rank: 6, owner: 'sente', type: 'gold' },
      { file: 5, rank: 1, owner: 'gote', type: 'rook' },
      { file: 1, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const goldMoves = getLegalBoardMovesFrom(pinnedState, { file: 5, rank: 6 });
    expect(coords(goldMoves.map((m) => m.to))).toEqual(['55', '57']);

    // 王手中の局面: 玉逃げ・駒取り・合駒のみ許可
    const checkedState = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 4, rank: 5, owner: 'sente', type: 'gold' },
        { file: 5, rank: 5, owner: 'gote', type: 'rook' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { silver: 1 },
    );
    expect(isInCheck(checkedState.board, 'sente')).toBe(true);
    expect(
      isSquareAttackedBy(checkedState.board, { file: 5, rank: 9 }, 'gote'),
    ).toBe(true);

    const legalDrops = getLegalDropMovesForPiece(checkedState, 'silver');
    expect(coords(legalDrops.map((m) => m.to))).toEqual(['56', '57', '58']);

    const allLegal = getAllLegalMoves(checkedState);
    // 55の飛車を金で取る手が含まれる
    expect(
      allLegal.some(
        (m) => m.kind === 'move' && m.to.file === 5 && m.to.rank === 5,
      ),
    ).toBe(true);
    // 58へ逃げる手は王手放置のため除外される
    expect(
      allLegal.some(
        (m) =>
          m.kind === 'move' &&
          m.pieceType === 'king' &&
          m.to.file === 5 &&
          m.to.rank === 8,
      ),
    ).toBe(false);

    // 両王手（飛55と角37の同時王手）では合駒・片方の駒取りが不可で玉逃げのみ合法
    const doubleCheckState = makeState(
      [
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
        { file: 4, rank: 5, owner: 'sente', type: 'gold' },
        { file: 5, rank: 5, owner: 'gote', type: 'rook' },
        { file: 3, rank: 7, owner: 'gote', type: 'bishop' },
        { file: 1, rank: 1, owner: 'gote', type: 'king' },
      ],
      'sente',
      { silver: 1 },
    );
    const doubleCheckLegal = getAllLegalMoves(doubleCheckState);
    expect(doubleCheckLegal.length).toBeGreaterThan(0);
    expect(
      doubleCheckLegal.every(
        (m) => m.kind === 'move' && m.pieceType === 'king',
      ),
    ).toBe(true);
  });
});
