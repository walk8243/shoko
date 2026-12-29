import { describe, expect, it } from 'vitest';
import { serializePositionKey } from './board';
import {
  createGameSession,
  goToPly,
  goToStart,
  playMove,
  resignGame,
} from './game';
import {
  formatMoveJapanese,
  formatTerminalStatusJapanese,
  parseKif,
  serializeKif,
} from './kif';
import { makeState } from './testHelpers';
import type { GameState, Move } from './types';

function playMoves(initialState: GameState, moves: readonly Move[]) {
  let session = createGameSession(initialState);
  for (const move of moves) {
    session = playMove(session, move);
  }
  return session;
}

describe('kif: 日本語指し手表記と終局語フォーマッター', () => {
  it('通常移動・同〜・成り・打ち・成駒移動を正しく日本語表記する', () => {
    let session = createGameSession();
    session = playMove(session, {
      kind: 'move',
      from: { file: 7, rank: 7 },
      to: { file: 7, rank: 6 },
      pieceType: 'pawn',
      promote: false,
    });
    session = playMove(session, {
      kind: 'move',
      from: { file: 3, rank: 3 },
      to: { file: 3, rank: 4 },
      pieceType: 'pawn',
      promote: false,
    });
    session = playMove(session, {
      kind: 'move',
      from: { file: 8, rank: 8 },
      to: { file: 2, rank: 2 },
      pieceType: 'bishop',
      promote: true,
    });
    session = playMove(session, {
      kind: 'move',
      from: { file: 3, rank: 1 },
      to: { file: 2, rank: 2 },
      pieceType: 'silver',
      promote: false,
    });
    session = playMove(session, {
      kind: 'drop',
      to: { file: 5, rank: 5 },
      pieceType: 'bishop',
    });

    const records = session.history.map((entry) => entry.record);
    expect(
      formatMoveJapanese(records[0] as NonNullable<(typeof records)[0]>),
    ).toBe('☗７六歩');
    expect(
      formatMoveJapanese(
        records[1] as NonNullable<(typeof records)[1]>,
        records[0]?.move.to,
      ),
    ).toBe('☖３四歩');
    expect(
      formatMoveJapanese(
        records[2] as NonNullable<(typeof records)[2]>,
        records[1]?.move.to,
      ),
    ).toBe('☗２二角成');
    expect(
      formatMoveJapanese(
        records[3] as NonNullable<(typeof records)[3]>,
        records[2]?.move.to,
      ),
    ).toBe('☖同　銀');
    expect(
      formatMoveJapanese(
        records[4] as NonNullable<(typeof records)[4]>,
        records[3]?.move.to,
      ),
    ).toBe('☗５五角打');
  });

  it('すでに成っている駒（龍・成銀）の移動を正しく表記する', () => {
    const state = makeState([
      { file: 5, rank: 5, owner: 'sente', type: 'rook', promoted: true },
      { file: 3, rank: 4, owner: 'gote', type: 'silver', promoted: true },
      { file: 9, rank: 9, owner: 'sente', type: 'king' },
      { file: 1, rank: 1, owner: 'gote', type: 'king' },
    ]);
    const session = playMoves(state, [
      {
        kind: 'move',
        from: { file: 5, rank: 5 },
        to: { file: 4, rank: 5 },
        pieceType: 'rook',
        promote: false,
      },
      {
        kind: 'move',
        from: { file: 3, rank: 4 },
        to: { file: 3, rank: 5 },
        pieceType: 'silver',
        promote: false,
      },
    ]);

    expect(
      formatMoveJapanese(
        session.history[0]?.record as NonNullable<
          (typeof session.history)[0]
        >['record'],
      ),
    ).toBe('☗４五龍');
    expect(
      formatMoveJapanese(
        session.history[1]?.record as NonNullable<
          (typeof session.history)[1]
        >['record'],
        session.history[0]?.record.move.to,
      ),
    ).toBe('☖３五成銀');
  });

  it('任意成りを見送った移動を「不成」として日本語表記・KIF往復変換できる', () => {
    const state = makeState([
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
      { file: 4, rank: 4, owner: 'sente', type: 'silver' },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
    ]);
    const session = playMove(createGameSession(state), {
      kind: 'move',
      from: { file: 4, rank: 4 },
      to: { file: 3, rank: 3 },
      pieceType: 'silver',
      promote: false,
    });

    expect(
      formatMoveJapanese(
        session.history[0]?.record as NonNullable<
          (typeof session.history)[0]
        >['record'],
      ),
    ).toBe('☗３三銀不成');

    const kif = serializeKif(session);
    expect(kif).toContain('1 ３三銀不成(44)');
    const parsed = parseKif(kif);
    expect(parsed.history[0]?.record.move).toEqual({
      kind: 'move',
      from: { file: 4, rank: 4 },
      to: { file: 3, rank: 3 },
      pieceType: 'silver',
      promote: false,
    });

    // 外部KIFで「不成」を省略した任意非成り手も受理する
    const parsedWithoutSuffix = parseKif(
      kif.replace('３三銀不成(44)', '３三銀(44)'),
    );
    expect(parsedWithoutSuffix.history[0]?.record.move).toEqual(
      parsed.history[0]?.record.move,
    );
  });

  it('終局状態を KIF 終局語へ変換する', () => {
    expect(formatTerminalStatusJapanese({ type: 'playing' })).toBeNull();
    expect(
      formatTerminalStatusJapanese({
        type: 'resigned',
        winner: 'gote',
        loser: 'sente',
      }),
    ).toBe('投了');
    expect(
      formatTerminalStatusJapanese({ type: 'checkmate', winner: 'sente' }),
    ).toBe('詰み');
    expect(formatTerminalStatusJapanese({ type: 'sennichite' })).toBe('千日手');
    expect(
      formatTerminalStatusJapanese({
        type: 'perpetual_check_foul',
        winner: 'gote',
        loser: 'sente',
      }),
    ).toBe('反則負け');
  });
});

describe('kif: シリアライズ・パース往復変換', () => {
  it('平手開始（同〜・成り・打ち・投了）を往復変換でき、過去局面表示中でも全手順を出力する', () => {
    const moves: readonly Move[] = [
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
      {
        kind: 'drop',
        to: { file: 5, rank: 5 },
        pieceType: 'bishop',
      },
    ];
    const original = resignGame(playMoves(createGameSession().state, moves));
    const replayingAtStart = goToStart(original);

    const kif = serializeKif(replayingAtStart);
    expect(kif).toContain('#KIF version=2.0 encoding=UTF-8');
    expect(kif).toContain('手合割：平手');
    expect(kif).toContain('1 ７六歩(77)');
    expect(kif).toContain('2 ３四歩(33)');
    expect(kif).toContain('3 ２二角成(88)');
    expect(kif).toContain('4 同　銀(31)');
    expect(kif).toContain('5 ５五角打');
    expect(kif).toContain('6 投了');

    // 過去局面（2手目）からも同じ全手順が出力される
    expect(serializeKif(goToPly(original, 2))).toBe(kif);

    const parsed = parseKif(kif);
    expect(parsed.history).toHaveLength(5);
    expect(parsed.currentPly).toBe(5);
    expect(parsed.finalStatus).toEqual({
      type: 'resigned',
      winner: 'sente',
      loser: 'gote',
    });
    expect(parsed.status).toEqual(parsed.finalStatus);
    expect(serializePositionKey(parsed.state)).toBe(
      serializePositionKey(original.state),
    );
  });

  it('任意局面（BOD・後手番・複数持駒・成駒）の往復変換が完全に一致する', () => {
    const customState = makeState(
      [
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 4, rank: 2, owner: 'gote', type: 'silver', promoted: true },
        { file: 2, rank: 4, owner: 'sente', type: 'rook', promoted: true },
        { file: 3, rank: 5, owner: 'sente', type: 'pawn', promoted: true },
        { file: 8, rank: 8, owner: 'sente', type: 'bishop', promoted: true },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ],
      'gote',
      { gold: 1, pawn: 12 },
      { rook: 1, silver: 2 },
    );

    const original = playMoves(customState, [
      {
        kind: 'move',
        from: { file: 4, rank: 2 },
        to: { file: 4, rank: 3 },
        pieceType: 'silver',
        promote: false,
      },
      {
        kind: 'drop',
        to: { file: 5, rank: 2 },
        pieceType: 'gold',
      },
    ]);

    const kif = serializeKif(original);
    expect(kif).toContain('後手の持駒：飛　銀二');
    expect(kif).toContain('先手の持駒：金　歩十二');
    expect(kif).toContain('後手番');
    expect(kif).toContain('1 ４三成銀(42)');
    expect(kif).toContain('2 ５二金打');

    const parsed = parseKif(kif);
    expect(serializePositionKey(parsed.initialState)).toBe(
      serializePositionKey(original.initialState),
    );
    expect(serializePositionKey(parsed.state)).toBe(
      serializePositionKey(original.state),
    );
    expect(parsed.history).toHaveLength(2);
    expect(parsed.finalStatus).toEqual({ type: 'playing' });
  });

  it('0手平手 KIF および 0手投了 KIF を往復変換できる', () => {
    const empty = createGameSession();
    const parsedEmpty = parseKif(serializeKif(empty));
    expect(parsedEmpty.history).toHaveLength(0);
    expect(parsedEmpty.finalStatus).toEqual({ type: 'playing' });

    const resigned0 = resignGame(empty);
    const parsedResigned0 = parseKif(serializeKif(resigned0));
    expect(parsedResigned0.history).toHaveLength(0);
    expect(parsedResigned0.finalStatus).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });
  });

  it('詰み・千日手・連続王手の千日手の全終局状態を往復変換できる', () => {
    // 詰み（任意局面から頭金）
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
    const mateKif = serializeKif(mateSession);
    expect(mateKif).toContain('2 詰み');
    const parsedMate = parseKif(mateKif);
    expect(parsedMate.finalStatus).toEqual({
      type: 'checkmate',
      winner: 'sente',
    });

    // 通常千日手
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
    const sennichiteSession = playMoves(createGameSession().state, [
      ...cycle,
      ...cycle,
      ...cycle,
    ]);
    const sennichiteKif = serializeKif(sennichiteSession);
    expect(sennichiteKif).toContain('13 千日手');
    const parsedSennichite = parseKif(sennichiteKif);
    expect(parsedSennichite.finalStatus).toEqual({ type: 'sennichite' });

    // 連続王手の千日手（反則負け）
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
    const foulSession = playMoves(perpetualInitial, [
      ...checkCycle,
      ...checkCycle,
      ...checkCycle,
    ]);
    const foulKif = serializeKif(foulSession);
    expect(foulKif).toContain('1 ４三飛不成(53)');
    expect(foulKif).toContain('13 反則負け');
    const parsedFoul = parseKif(foulKif);
    expect(parsedFoul.finalStatus).toEqual({
      type: 'perpetual_check_foul',
      winner: 'gote',
      loser: 'sente',
    });
  });

  it('手合割：その他・先手番明示・持駒十八・0手BOD（詰み含む）・までN手でサマリー行をパースできる', () => {
    // 手合割：その他 + 先手番 + 歩十八 + 0手詰み BOD
    const bodMateKif = [
      '#KIF version=2.0 encoding=UTF-8',
      '手合割：その他',
      '後手の持駒：なし',
      '  ９ ８ ７ ６ ５ ４ ３ ２ １',
      '+---------------------------+',
      '| ・ ・ ・ ・v玉 ・ ・ ・ ・|一',
      '| ・ ・ ・ ・ 金 ・ ・ ・ ・|二',
      '| ・ ・ ・ ・ 金 ・ ・ ・ ・|三',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|四',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|五',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|六',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|七',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|八',
      '| ・ ・ ・ ・ 玉 ・ ・ ・ ・|九',
      '+---------------------------+',
      '先手の持駒：歩十八',
      '後手番',
      '手数----指手---------消費時間--',
      '   1 詰み',
      'まで0手で先手の勝ち',
    ].join('\n');
    const parsedBodMate = parseKif(bodMateKif);
    expect(parsedBodMate.history).toHaveLength(0);
    expect(parsedBodMate.initialState.hands.sente.pawn).toBe(18);
    expect(parsedBodMate.finalStatus).toEqual({
      type: 'checkmate',
      winner: 'sente',
    });

    // 手合割：その他 + 先手番 + 0手BOD（手数ヘッダーなし）
    const bodZeroPlaying = [
      '手合割：その他',
      '後手の持駒：飛二　歩十',
      '  9 8 7 6 5 4 3 2 1',
      '+---------------------------+',
      '| ・ ・ ・ ・v王 ・ ・ ・ ・|一',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|二',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|三',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|四',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|五',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|六',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|七',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|八',
      '| ・ ・ ・ ・ 玉 ・ ・ ・ ・|九',
      '+---------------------------+',
      '先手の持駒：なし',
      '先手番',
    ].join('\n');
    const parsedZeroPlaying = parseKif(bodZeroPlaying);
    expect(parsedZeroPlaying.initialState.turn).toBe('sente');
    expect(parsedZeroPlaying.initialState.hands.gote.rook).toBe(2);
    expect(parsedZeroPlaying.initialState.hands.gote.pawn).toBe(10);
    expect(parsedZeroPlaying.finalStatus).toEqual({ type: 'playing' });

    // 投了 + までN手で先手の勝ち + 半角筋 + 同  銀（半角スペース2つ）
    const withSummary = [
      '手合割：平手',
      '手数----指手---------消費時間--',
      '   1 7六歩(77)',
      '   2 3四歩(33)',
      '   3 2二角成(88)',
      '   4 同  銀(31)',
      '   5 投了   ( 0:05/00:00:05)',
      'まで4手で後手の勝ち',
    ].join('\n');
    const parsedSummary = parseKif(withSummary);
    expect(parsedSummary.history).toHaveLength(4);
    expect(parsedSummary.finalStatus).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });
  });

  it('BOM・CRLF・コメント・メタデータ・消費時間・異体字表記（竜/王/全/同）を許容してパースする', () => {
    const externalKif = [
      '\uFEFF# コメント行',
      '開始日時：2026/12/27 12:00:00',
      '先手：プレイヤー1',
      '後手：プレイヤー2',
      '手合割：平手',
      '手数----指手---------消費時間--',
      '   1 ７六歩(77)   ( 0:01/00:00:01)',
      '* 序盤のコメント',
      '   2 ３四歩(33)   ( 0:02/00:00:02)',
      '   3 ２二角成(88) ( 0:03/00:00:04)',
      '   4 同銀(31)     ( 0:01/00:00:03)',
      '   5 ５九王(59)',
    ].join('\r\n');

    // 5手目の 5九王(59) は移動元＝移動先で非合法なので、正しい手 6八玉(59) に置換して確認
    const validExternal = externalKif.replace(
      '   5 ５九王(59)',
      '   5 ６八王(59)   ( 0:01/00:00:05)',
    );
    const parsed = parseKif(validExternal);
    expect(parsed.history).toHaveLength(5);
    expect(parsed.history[3]?.record.move.to).toEqual({ file: 2, rank: 2 });
    expect(parsed.history[4]?.record.move).toEqual({
      kind: 'move',
      from: { file: 5, rank: 9 },
      to: { file: 6, rank: 8 },
      pieceType: 'king',
      promote: false,
    });

    // 竜・全・圭・杏の異体字を BOD & 指し手で受理する
    const variantState = makeState([
      { file: 5, rank: 1, owner: 'gote', type: 'king' },
      { file: 5, rank: 5, owner: 'sente', type: 'rook', promoted: true },
      { file: 4, rank: 4, owner: 'gote', type: 'silver', promoted: true },
      { file: 2, rank: 4, owner: 'sente', type: 'knight', promoted: true },
      { file: 1, rank: 4, owner: 'gote', type: 'lance', promoted: true },
      { file: 5, rank: 9, owner: 'sente', type: 'king' },
    ]);
    const variantKif = serializeKif(createGameSession(variantState))
      .replace('龍', '竜')
      .concat('   1 ４五竜(55)\n   2 ４五全(44)\n');
    const parsedVariant = parseKif(variantKif);
    expect(parsedVariant.history).toHaveLength(2);
  });
});

describe('kif: 異常系・厳密バリデーション', () => {
  it('空入力・コメントのみ・破損テキストを拒否する', () => {
    expect(() => parseKif('')).toThrowError();
    expect(() => parseKif('   \n\t\r\n')).toThrowError();
    expect(() => parseKif('# only comment\n* note\n')).toThrowError();
    expect(() => parseKif('これは棋譜データではありません')).toThrowError();
    expect(() => parseKif('不明キー：値')).toThrowError();
  });

  it('未対応の手合割・変化手順・手番欠落・不完全な BOD を拒否する', () => {
    expect(() =>
      parseKif('手合割：二枚落ち\n手数----指手---------消費時間--\n'),
    ).toThrowError(/handicap/i);

    expect(() =>
      parseKif('手合割：その他\n手数----指手---------消費時間--\n'),
    ).toThrowError(/BOD/i);

    expect(() =>
      parseKif(
        [
          '手合割：平手',
          '手数----指手---------消費時間--',
          '   1 ７六歩(77)',
          '変化：1手',
          '   1 ２六歩(27)',
        ].join('\n'),
      ),
    ).toThrowError(/variation/i);

    // BOD が8段しかない
    expect(() =>
      parseKif(
        [
          '後手の持駒：なし',
          '  ９ ８ ７ ６ ５ ４ ３ ２ １',
          '+---------------------------+',
          '| ・ ・ ・ ・v玉 ・ ・ ・ ・|一',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|二',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|三',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|四',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|五',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|六',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|七',
          '| ・ ・ ・ ・ 玉 ・ ・ ・ ・|八',
          '+---------------------------+',
          '先手の持駒：なし',
        ].join('\n'),
      ),
    ).toThrowError(/9 board ranks/i);

    // 先手の持駒が欠落
    expect(() =>
      parseKif(
        [
          '後手の持駒：なし',
          '  ９ ８ ７ ６ ５ ４ ３ ２ １',
          '+---------------------------+',
          '| ・ ・ ・ ・v玉 ・ ・ ・ ・|一',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|二',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|三',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|四',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|五',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|六',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|七',
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|八',
          '| ・ ・ ・ ・ 玉 ・ ・ ・ ・|九',
          '+---------------------------+',
        ].join('\n'),
      ),
    ).toThrowError(/先手の持駒/);
  });

  it('非合法手・駒種不一致・1手目の「同」・手数飛び・終局矛盾・終局後の指し手を拒否する', () => {
    // 非合法手（歩を2マス進む）
    expect(() =>
      parseKif('手合割：平手\n手数----指手---------\n   1 ７五歩(77)\n'),
    ).toThrowError(/illegal/i);

    // 移動元駒不一致（77には歩があるのに角と表記）
    expect(() =>
      parseKif('手合割：平手\n手数----指手---------\n   1 ７六角(77)\n'),
    ).toThrowError(/mismatch/i);

    // 1手目で「同」
    expect(() =>
      parseKif('手合割：平手\n手数----指手---------\n   1 同　歩(77)\n'),
    ).toThrowError(/同/);

    // 手数番号の飛び
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   3 ３四歩(33)\n',
      ),
    ).toThrowError(/expected move number 2/i);

    // 未対応の終局語
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   2 中断\n',
      ),
    ).toThrowError();

    // 局面と矛盾する終局語（詰みでないのに「詰み」）
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   2 詰み\n',
      ),
    ).toThrowError(/not checkmate/i);

    // 投了後の余分な指し手
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   2 投了\n   3 ３四歩(33)\n',
      ),
    ).toThrowError(/after terminal/i);

    // ゼロ埋め手数番号
    expect(() =>
      parseKif('手合割：平手\n手数----指手---------\n  01 ７六歩(77)\n'),
    ).toThrowError();

    // 不正な「不成」（成域外）
    expect(() =>
      parseKif('手合割：平手\n手数----指手---------\n   1 ７六歩不成(77)\n'),
    ).toThrowError(/不成/);

    // 移動元が相手の駒
    expect(() =>
      parseKif('手合割：平手\n手数----指手---------\n   1 ３四歩(33)\n'),
    ).toThrowError(/opponent/i);

    // 成駒に対して「成」を指定 / 生駒ラベルで移動
    const promotedRookBod = serializeKif(
      createGameSession(
        makeState([
          { file: 5, rank: 1, owner: 'gote', type: 'king' },
          { file: 5, rank: 3, owner: 'sente', type: 'rook', promoted: true },
          { file: 5, rank: 9, owner: 'sente', type: 'king' },
        ]),
      ),
    );
    expect(() =>
      parseKif(`${promotedRookBod}   1 ４三龍成(53)\n`),
    ).toThrowError(/already promoted/i);
    expect(() => parseKif(`${promotedRookBod}   1 ４三飛(53)\n`)).toThrowError(
      /mismatch/i,
    );

    // までN手でサマリー行の手数不一致・勝者矛盾・対局中・サマリー後続行
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   2 投了\nまで2手で先手の勝ち\n',
      ),
    ).toThrowError(/move count/i);
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   2 投了\nまで1手で後手の勝ち\n',
      ),
    ).toThrowError(/inconsistent/i);
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\nまで1手で先手の勝ち\n',
      ),
    ).toThrowError(/inconsistent/i);
    expect(() =>
      parseKif(
        '手合割：平手\n手数----指手---------\n   1 ７六歩(77)\n   2 投了\nまで1手で先手の勝ち\n   3 ３四歩(33)\n',
      ),
    ).toThrowError(/after terminal/i);
  });

  it('BOD の不正持駒枚数・重複持駒・不正筋順・枠線外行・段順逆転・v・空マス・重複手合割を拒否する', () => {
    const validBodLines = [
      '後手の持駒：なし',
      '  ９ ８ ７ ６ ５ ４ ３ ２ １',
      '+---------------------------+',
      '| ・ ・ ・ ・v玉 ・ ・ ・ ・|一',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|二',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|三',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|四',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|五',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|六',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|七',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|八',
      '| ・ ・ ・ ・ 玉 ・ ・ ・ ・|九',
      '+---------------------------+',
      '先手の持駒：なし',
    ];
    const validBod = validBodLines.join('\n');

    // 歩一・歩一十・歩十十・重複持駒・玉持駒
    expect(() =>
      parseKif(validBod.replace('先手の持駒：なし', '先手の持駒：歩一')),
    ).toThrowError(/hand count/i);
    expect(() =>
      parseKif(validBod.replace('先手の持駒：なし', '先手の持駒：歩一十')),
    ).toThrowError(/hand count/i);
    expect(() =>
      parseKif(validBod.replace('先手の持駒：なし', '先手の持駒：歩十十')),
    ).toThrowError(/hand count/i);
    expect(() =>
      parseKif(validBod.replace('先手の持駒：なし', '先手の持駒：歩　歩')),
    ).toThrowError(/duplicate hand/i);
    expect(() =>
      parseKif(validBod.replace('先手の持駒：なし', '先手の持駒：玉')),
    ).toThrowError(/hand token/i);

    // 不正筋ヘッダー（昇順）
    expect(() =>
      parseKif(
        validBod.replace(
          '  ９ ８ ７ ６ ５ ４ ３ ２ １',
          '  １ ２ ３ ４ ５ ６ ７ ８ ９',
        ),
      ),
    ).toThrowError();

    // 空マスに後手マーカー v・
    expect(() =>
      parseKif(
        validBod.replace(
          '| ・ ・ ・ ・ ・ ・ ・ ・ ・|二',
          '|v・ ・ ・ ・ ・ ・ ・ ・ ・|二',
        ),
      ),
    ).toThrowError(/empty square/i);

    // 段順逆転（二段が一段より先）
    const swappedRanks = [...validBodLines];
    const row1 = swappedRanks[3] as string;
    const row2 = swappedRanks[4] as string;
    swappedRanks[3] = row2;
    swappedRanks[4] = row1;
    expect(() => parseKif(swappedRanks.join('\n'))).toThrowError(
      /unexpected rank/i,
    );

    // 重複手合割
    expect(() =>
      parseKif('手合割：平手\n手合割：平手\n手数----指手---------\n'),
    ).toThrowError(/duplicate/i);

    // serializeKif の不正な成駒（金成り）拒否
    const invalidPromotedGold = createGameSession(
      makeState([
        { file: 5, rank: 1, owner: 'gote', type: 'king' },
        { file: 5, rank: 5, owner: 'sente', type: 'gold', promoted: true },
        { file: 5, rank: 9, owner: 'sente', type: 'king' },
      ]),
    );
    expect(() => serializeKif(invalidPromotedGold)).toThrowError(
      /cannot be promoted/i,
    );
  });

  it('外部将棋ソフト（Kifu for Windows / 将棋所等）のしおり行・拡張ヘッダ・HH:MM:SS/小数秒消費時間を許容する', () => {
    const externalKif = [
      '# ---- Kifu for Windows V7 ----',
      '棋譜番号：42',
      '対局日：2026/12/29',
      'イベント：テスト棋戦',
      'サイト：ローカル対局',
      '先手持ち時間：00:10:00',
      '後手持ち時間：00:10:00',
      '先手段位：三段',
      '後手段位：三段',
      '作品番号：100',
      '作者：テスト作者',
      '手番：先手',
      '手合割：平手　　',
      '&序盤の分岐',
      '手数----指手---------消費時間--',
      '   1 ７六歩(77)   (00:00:01/00:00:01)',
      '&中盤のしおり',
      '   2 ３四歩(33)   ( 0:02.5/00:00:03.5)',
      '   3 投了         ( 0:00/00:00:03.5)',
      'まで2手で後手の勝ち',
    ].join('\r\n');

    const parsed = parseKif(externalKif);
    expect(parsed.history).toHaveLength(2);
    expect(parsed.finalStatus).toEqual({
      type: 'resigned',
      winner: 'gote',
      loser: 'sente',
    });

    // BOD + 「手番：後手」（単独の「後手番」行なし）でも後手番として復元される
    const bodWithTurnHeader = [
      '手番：後手',
      '後手の持駒：なし',
      '  ９ ８ ７ ６ ５ ４ ３ ２ １',
      '+---------------------------+',
      '| ・ ・ ・ ・v玉 ・ ・ ・ ・|一',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|二',
      '| ・ ・ ・ ・ ・ ・v歩 ・ ・|三',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|四',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|五',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|六',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|七',
      '| ・ ・ ・ ・ ・ ・ ・ ・ ・|八',
      '| ・ ・ ・ ・ 玉 ・ ・ ・ ・|九',
      '+---------------------------+',
      '先手の持駒：なし',
      '手数----指手---------消費時間--',
      '   1 ３四歩(33)',
    ].join('\n');
    const parsedBodTurn = parseKif(bodWithTurnHeader);
    expect(parsedBodTurn.initialState.turn).toBe('gote');
    expect(parsedBodTurn.history).toHaveLength(1);

    // 「手番」と BOD 手番の矛盾・重複・未対応値・初期局面なしは拒否される
    expect(() =>
      parseKif(bodWithTurnHeader.replace('手数----', '先手番\n手数----')),
    ).toThrowError(/conflicting turn/i);
    expect(() =>
      parseKif('手番：先手\n手番：先手\n手合割：平手\n'),
    ).toThrowError(/duplicate/i);
    expect(() => parseKif('手番：上手\n手合割：平手\n')).toThrowError(
      /Unsupported KIF turn/i,
    );
    expect(() => parseKif('手番：先手\n')).toThrowError(/initial position/i);

    // しおり行のみのファイル（初期局面なし）は拒否される
    expect(() => parseKif('&しおりのみ\n')).toThrowError();
  });
});
