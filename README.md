# 将皇 (Shoko)

<p align="center">
  <img src="assets/icon-large.jpg" alt="将皇 (Shoko)" width="240" />
</p>

## 概要
将皇（しょうこう）は、シンプルで使いやすいデスクトップ将棋アプリケーションです。オフラインで動作する軽量な将棋アプリとして、初心者から上級者まで幅広いユーザーに対応します。

## 主な機能
- 🎮 対局プレイ
  - コンピュータとの対局
  - 2人対戦モード
  - 駒の動きガイド表示
- 📝 棋譜機能
  - 棋譜の保存（ローカル）
  - 棋譜の再生
  - 局面の保存
- 🔧 カスタマイズ
  - 盤面・駒のデザイン変更
  - 音声設定
  - 操作設定

## 技術スタック
- 開発言語: TypeScript / Rust
- フレームワーク: Tauri v2 + Vite
- UI: React

## インストール方法
```bash
# リポジトリのクローン
git clone https://github.com/walk8243/shoko.git

# 依存関係のインストール
cd shoko
npm install

# 開発モードで起動（フロントエンド単体）
npm run dev

# 開発モードで起動（デスクトップアプリケーション）
npm run dev:app

# フロントエンドのビルド
npm run build

# デスクトップアプリケーションのビルド
npm run build:app
```

## 動作環境
### 必要条件
- Node.js (v26.0.0以上)
- npm (v11.0.0以上)
- Rust (1.94.0以上、`rustup` / `cargo`)
- OS の WebView / ビルド前提環境
  - Windows: Microsoft Edge WebView2、Visual Studio C++ Build Tools
  - macOS: Xcode Command Line Tools
  - Linux: WebKitGTK 等の Tauri v2 依存ライブラリ
- Windows 10/11, macOS, または Linux

## 開発環境のセットアップ
### 必要条件
- Node.js (v26.0.0以上)
- npm (v11.0.0以上)
- Rust (1.94.0以上、`rustup` / `cargo`、`rustfmt`・`clippy` コンポーネント — `rust-toolchain.toml` により `stable` チャンネルと必須コンポーネントを自動構成)
- Git

## 開発コマンド
### フロントエンド（Vite / Vitest / Biome）
```bash
# フロントエンド開発サーバーを起動（Vite）
npm run dev

# デスクトップアプリを開発モードで起動（Tauri）
npm run dev:app

# ユニットテストを実行（Vitest）
npm test

# ユニットテストをウォッチモードで実行（Vitest）
npm run test:watch

# Lint・Format・Import 整理を一括チェック（Biome）
npm run check

# Lint・Format・Import 整理の自動修正を適用（Biome）
npm run check:fix

# Lint チェックを実行（Biome）
npm run lint

# コードフォーマットを適用（Biome）
npm run format

# コードフォーマットをチェック（Biome）
npm run format:check

# TypeScript 型チェック（tsc --noEmit）およびフロントエンドビルド（Vite）
npm run build

# デスクトップアプリをビルド（Tauri）
npm run build:app

# ビルド済みフロントエンドをローカルプレビュー（Vite）
npm run preview

# アプリアイコン・ブラウザ用アイコンを一括再生成（assets/ から生成）
npm run icons:generate
```

### Rust / Tauri バックエンド（`src-tauri`）
※ `cargo clippy` / `cargo test` は `frontendDist`（`dist/`）を参照するため、事前に `npm run build`（または `mkdir -p dist`）を実行してください。

```bash
# フォーマットチェック（自動整形は --check を外して実行）
cargo fmt --manifest-path src-tauri/Cargo.toml --check

# Clippy 静的解析（警告をエラー扱い）
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# Rust ユニットテストを実行
cargo test --manifest-path src-tauri/Cargo.toml
```

## CI（継続的インテグレーション）
`main` ブランチへの push および `main` 向け Pull Request の作成・更新時に、GitHub Actions（`.github/workflows/ci.yml`）が以下の 2 ジョブを並列で自動実行します。

- **`Frontend (Lint, Test, Build)`**: `npm ci` → `npm run check` → `npm test` → `npm run build`
- **`Rust (fmt, clippy, test)`**: `cargo fmt --manifest-path src-tauri/Cargo.toml --check` → `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` → `cargo test --manifest-path src-tauri/Cargo.toml`

`main` ブランチは GitHub Repository Rulesets で保護されており、直 push・force push・ブランチ削除は禁止され、Pull Request 経由かつ上記 2 ジョブの通過がマージ必須条件になっています。

## 使用方法
1. アプリケーションを起動
2. メインメニューから対局モードを選択
3. 必要に応じて設定をカスタマイズ
4. 対局開始

## ショートカットキー
- `矢印キー（↑ / ↓ / ← / →）`: 盤面上のフォーカス移動（盤面反転時は画面の見た目方向に連動）
- `Enter / Space`: フォーカス中のマス・持ち駒の選択、移動・打ちの確定
- `Tab / Shift + Tab`: 盤面・手番側の駒台・各操作パネル間のフォーカス移動
- `Ctrl + N`: 新規対局
- `Ctrl + Z`: 一手戻る
- `Ctrl + S`: 棋譜保存（`.kif`）
- `Ctrl + O`: 棋譜・局面を開く（`.kif` / `.sfen`）
- `Esc`: 選択解除・確認／成りダイアログキャンセル

## ライセンス
このプロジェクトは MIT ライセンスのもとで公開されています。

## 開発への参加
プロジェクトへの貢献を歓迎します：
1. このリポジトリをフォーク
2. 新しい機能用のブランチを作成 (`git checkout -b feature/amazing-feature`)
3. 変更をコミット (`git commit -m '新機能を追加'`)
4. ブランチにプッシュ (`git push origin feature/amazing-feature`)
5. プルリクエストを作成

## 今後の開発予定
- [ ] 詰将棋モードの追加
- [ ] AIの強化
- [ ] テーマのカスタマイズ機能の拡張
- [ ] 棋譜の分析機能
- [ ] 多言語対応

## バグ報告・機能リクエスト
GitHubのIssueセクションをご利用ください。
