import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { createEmptyHandCounts } from '@/shogi/initialPosition';
import type { BasePieceType, PromotablePieceType } from '@/shogi/types';
import { PieceStand } from './PieceStand';
import { ShogiPiece } from './ShogiPiece';

afterEach(() => {
  cleanup();
});

describe('ShogiBoard / App', () => {
  it('起動直後に9×9の盤面・筋段座標・4つの星・平手初期配置40駒・双方の駒台が描画される', () => {
    const { container } = render(<App />);

    // 81マス
    const cells = container.querySelectorAll('[data-coord]');
    expect(cells).toHaveLength(81);

    // 筋 9〜1・段 一〜九
    const filesEl = container.querySelector('.shogi-board__files');
    expect(filesEl?.textContent).toBe('987654321');
    const ranksEl = container.querySelector('.shogi-board__ranks');
    expect(ranksEl?.textContent).toBe('一二三四五六七八九');

    // 星4箇所
    const stars = container.querySelectorAll('.shogi-board__star');
    expect(stars).toHaveLength(4);

    // 初期配置40駒（先手20・後手20）
    const pieces = container.querySelectorAll('[data-piece-type]');
    expect(pieces).toHaveLength(40);
    expect(
      container.querySelectorAll('[data-owner="sente"][data-piece-type]'),
    ).toHaveLength(20);
    expect(
      container.querySelectorAll('[data-owner="gote"][data-piece-type]'),
    ).toHaveLength(20);

    // 5九の先手玉・5一の後手王
    const senteKingCell = container.querySelector('[data-coord="59"]');
    const senteKing = senteKingCell?.querySelector('[data-piece-type="king"]');
    expect(senteKing?.textContent).toBe('玉');
    expect(senteKing?.classList.contains('shogi-piece--sente')).toBe(true);
    expect(senteKing?.classList.contains('shogi-piece--gote')).toBe(false);

    const goteKingCell = container.querySelector('[data-coord="51"]');
    const goteKing = goteKingCell?.querySelector('[data-piece-type="king"]');
    expect(goteKing?.textContent).toBe('王');
    expect(goteKing?.classList.contains('shogi-piece--gote')).toBe(true);

    // 双方の駒台（初期は持ち駒なし）
    const goteStand = screen.getByLabelText('後手の駒台');
    const senteStand = screen.getByLabelText('先手の駒台');
    expect(within(goteStand).getByText('☖ 後手')).toBeTruthy();
    expect(within(goteStand).getByText('持ち駒なし')).toBeTruthy();
    expect(within(senteStand).getByText('☗ 先手')).toBeTruthy();
    expect(within(senteStand).getByText('持ち駒なし')).toBeTruthy();
  });

  it('ShogiPiece が成駒を朱色クラス付き・後手を回転クラス付きで描画する', () => {
    const { container } = render(
      <>
        <ShogiPiece piece={{ owner: 'sente', type: 'pawn', promoted: true }} />
        <ShogiPiece piece={{ owner: 'gote', type: 'rook', promoted: true }} />
        <ShogiPiece piece={{ owner: 'sente', type: 'gold', promoted: true }} />
      </>,
    );

    const rendered = container.querySelectorAll('[data-piece-type]');
    expect(rendered).toHaveLength(3);

    expect(rendered[0]?.textContent).toBe('と');
    expect(rendered[0]?.classList.contains('shogi-piece--promoted')).toBe(true);
    expect(rendered[0]?.getAttribute('data-promoted')).toBe('true');

    expect(rendered[1]?.textContent).toBe('龍');
    expect(rendered[1]?.classList.contains('shogi-piece--gote')).toBe(true);
    expect(rendered[1]?.classList.contains('shogi-piece--promoted')).toBe(true);
    expect(rendered[1]?.getAttribute('data-promoted')).toBe('true');

    // 金は成れないため promoted=true が渡されても成駒扱いしない
    expect(rendered[2]?.textContent).toBe('金');
    expect(rendered[2]?.classList.contains('shogi-piece--promoted')).toBe(
      false,
    );
    expect(rendered[2]?.getAttribute('data-promoted')).toBe('false');
  });

  it('PieceStand が持ち駒を強い駒順で並べ、複数枚時のみ枚数バッジを表示する', () => {
    const hand = {
      ...createEmptyHandCounts(),
      pawn: 3,
      rook: 1,
    };
    const { container } = render(
      <PieceStand owner="gote" hand={hand} isActiveTurn />,
    );

    const stand = screen.getByLabelText('後手の駒台');
    expect(stand.classList.contains('piece-stand--active')).toBe(true);

    const items = container.querySelectorAll('[data-hand-piece]');
    expect(items).toHaveLength(2);
    expect(items[0]?.getAttribute('data-hand-piece')).toBe('rook');
    expect(items[0]?.querySelector('.piece-stand__count')).toBeNull();

    expect(items[1]?.getAttribute('data-hand-piece')).toBe('pawn');
    expect(items[1]?.querySelector('.piece-stand__count')?.textContent).toBe(
      '3',
    );
  });

  it('ShogiPiece が全駒種（成駒含む）に5段階のサイズランクを盤上・持ち駒の両方で付与する', () => {
    const expectedRanks: readonly (readonly [
      BasePieceType,
      'xl' | 'lg' | 'md' | 'sm' | 'xs',
    ])[] = [
      ['king', 'xl'],
      ['rook', 'lg'],
      ['bishop', 'lg'],
      ['gold', 'md'],
      ['silver', 'md'],
      ['knight', 'sm'],
      ['lance', 'sm'],
      ['pawn', 'xs'],
    ];

    const promotedChecks: readonly (readonly [
      PromotablePieceType,
      'lg' | 'md' | 'sm' | 'xs',
    ])[] = [
      ['rook', 'lg'],
      ['bishop', 'lg'],
      ['silver', 'md'],
      ['knight', 'sm'],
      ['lance', 'sm'],
      ['pawn', 'xs'],
    ];

    for (const size of ['board', 'hand'] as const) {
      const { container } = render(
        <>
          {expectedRanks.map(([type]) => (
            <ShogiPiece
              key={`${size}-${type}`}
              piece={{ owner: 'sente', type, promoted: false }}
              size={size}
            />
          ))}
          {promotedChecks.map(([type]) => (
            <ShogiPiece
              key={`${size}-promoted-${type}`}
              piece={{ owner: 'sente', type, promoted: true }}
              size={size}
            />
          ))}
        </>,
      );

      const rendered = container.querySelectorAll('[data-piece-type]');
      expect(rendered).toHaveLength(
        expectedRanks.length + promotedChecks.length,
      );

      expectedRanks.forEach(([type, rank], index) => {
        const el = rendered[index];
        expect(el?.getAttribute('data-piece-type')).toBe(type);
        expect(el?.getAttribute('data-size-rank')).toBe(rank);
        expect(el?.classList.contains(`shogi-piece--size-${rank}`)).toBe(true);
        expect(el?.classList.contains(`shogi-piece--${size}`)).toBe(true);
      });

      promotedChecks.forEach(([type, rank], index) => {
        const el = rendered[expectedRanks.length + index];
        expect(el?.getAttribute('data-piece-type')).toBe(type);
        expect(el?.getAttribute('data-promoted')).toBe('true');
        expect(el?.getAttribute('data-size-rank')).toBe(rank);
        expect(el?.classList.contains(`shogi-piece--size-${rank}`)).toBe(true);
      });

      cleanup();
    }
  });

  it('ShogiPiece と PieceStand が isFlipped に応じて向きと配置位置を反転する', () => {
    const hand = {
      ...createEmptyHandCounts(),
      rook: 2,
    };
    const { container } = render(
      <>
        <ShogiPiece
          piece={{ owner: 'sente', type: 'pawn', promoted: false }}
          isFlipped
        />
        <ShogiPiece
          piece={{ owner: 'gote', type: 'pawn', promoted: false }}
          isFlipped
        />
        <PieceStand owner="sente" hand={hand} isFlipped />
        <PieceStand owner="gote" hand={hand} isFlipped />
      </>,
    );

    const standalonePieces = Array.from(container.children).filter((el) =>
      el.hasAttribute('data-piece-type'),
    );
    expect(standalonePieces[0]?.getAttribute('data-orientation')).toBe('down');
    expect(
      standalonePieces[0]?.classList.contains('shogi-piece--inverted'),
    ).toBe(true);
    expect(standalonePieces[1]?.getAttribute('data-orientation')).toBe('up');
    expect(
      standalonePieces[1]?.classList.contains('shogi-piece--inverted'),
    ).toBe(false);

    const senteStand = screen.getByLabelText('先手の駒台');
    const goteStand = screen.getByLabelText('後手の駒台');
    expect(senteStand.getAttribute('data-position')).toBe('top');
    expect(senteStand.classList.contains('piece-stand--top')).toBe(true);
    expect(
      senteStand
        .querySelector('[data-piece-type="rook"]')
        ?.getAttribute('data-orientation'),
    ).toBe('down');

    expect(goteStand.getAttribute('data-position')).toBe('bottom');
    expect(goteStand.classList.contains('piece-stand--bottom')).toBe(true);
    expect(
      goteStand
        .querySelector('[data-piece-type="rook"]')
        ?.getAttribute('data-orientation'),
    ).toBe('up');
  });
});
