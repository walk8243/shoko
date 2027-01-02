# 将皇 (Shoko)

<p align="center">
  <img src="assets/cover.jpg" alt="将皇 (Shoko)" width="240" />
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
### フロントエンド（Vite / Vitest / Biome / Stylelint / Prettier）
```bash
# フロントエンド開発サーバーを起動（Vite）
npm run dev

# デスクトップアプリを開発モードで起動（Tauri）
npm run dev:app

# ユニットテストを実行（Vitest）
npm test

# ユニットテストをウォッチモードで実行（Vitest）
npm run test:watch

# Lint・Format・Import 整理を一括チェック（Biome + Stylelint / Prettier）
npm run check

# Lint・Format・Import 整理の自動修正を適用（Biome + Stylelint / Prettier）
npm run check:fix

# Lint チェックを実行（Biome + Stylelint）
npm run lint

# SCSS の Lint チェック・自動修正を実行（Stylelint）
npm run lint:scss
npm run lint:scss:fix

# コードフォーマットを適用（Biome + Prettier）
npm run format

# コードフォーマットをチェック（Biome + Prettier）
npm run format:check

# SCSS のフォーマット適用・チェックを実行（Prettier）
npm run format:scss
npm run format:scss:check

# TypeScript 型チェック（tsc --noEmit）およびフロントエンドビルド（Vite）
npm run build

# デスクトップアプリをビルド（Tauri）
npm run build:app

# ビルド済みフロントエンドをローカルプレビュー（Vite）
npm run preview

# アプリアイコン・ブラウザ用アイコンを一括再生成（assets/ から生成）
npm run icons:generate

# 全 5 マニフェストのアプリバージョンを一括更新・整合検証（x.y.z または major / minor / patch、事前確認は --dry-run）
npm run version:bump -- 1.1.0
npm run version:bump -- patch --dry-run

# 全 5 マニフェストのバージョン整合・WiX MSI 上限を読み取り専用で検証
npm run version:check
```

### Rust / Tauri バックエンド（`src-tauri`）
※ 通常（`dev`）モードの `cargo clippy` / `cargo test` は `npm run build` または `mkdir -p dist` で実行可能です。`--features tauri/custom-protocol` 付きのコマンドは実 `dist/` 成果物の埋め込みを検証するため、事前に `npm run build` を実行してください。

```bash
# フォーマットチェック（自動整形は --check を外して実行）
cargo fmt --manifest-path src-tauri/Cargo.toml --check

# Clippy 静的解析（通常 dev モード・警告をエラー扱い）
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# Rust ユニットテストを実行（通常 dev モード）
cargo test --manifest-path src-tauri/Cargo.toml

# 本番アセット埋め込み結合検証（事前に npm run build が必要）
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
```

## CI（継続的インテグレーション）
`main` ブランチへの push および `main` 向け Pull Request の作成・更新時に、GitHub Actions（`.github/workflows/ci.yml`）が以下の 3 ジョブを自動実行します（Frontend / Rust 単体の 2 ジョブが並列で走り、両方の通過後に結合検証ジョブが実行されます）。

- **`Frontend (Lint, Test, Build)`**: `npm ci` → `npm run check` → `npm test` → `npm run build` → `dist/` Artifact（`frontend-dist`）アップロード
- **`Rust (fmt, clippy, test)`**: `cargo fmt --manifest-path src-tauri/Cargo.toml --check` → 空 `dist/` プレースホルダー（`mkdir -p dist`）→ `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` → `cargo test --manifest-path src-tauri/Cargo.toml`
- **`Integration (custom-protocol, dist)`**: `frontend` / `rust` 完了後に `frontend-dist` Artifact を `dist/` へ展開 → `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings` → `cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol`

### main ブランチ保護とマージ運用（Protect main）
デフォルトブランチ（`main`）は GitHub Repository Ruleset **`Protect main`**（管理者を含めバイパスなし: `bypass_actors: []`）およびリポジトリ設定により、以下のポリシーで運用されています。

- **禁止操作**: ブランチ削除禁止（`deletion`）・force push 禁止（`non_fast_forward`）・直 push 禁止（Pull Request 経由必須）
- **必須ステータスチェック**: 上記 CI 3 ジョブ（`Frontend (Lint, Test, Build)` / `Rust (fmt, clippy, test)` / `Integration (custom-protocol, dist)`）の通過が必須（マージ前の最新 `main` 追従強制 `strict_required_status_checks_policy` は無効）
- **レビュー・承認設定**: 個人開発での自己 PR マージを阻害しないよう、必須承認レビュー数は `0`（`required_approving_review_count: 0`）、帰属不明コミット混入時の追加承認要求も無効（`require_extra_approval_for_unattributed_changes: false`）
- **マージ方式**: Ruleset（`allowed_merge_methods: ["merge"]`）およびリポジトリ設定ともに **Merge commit（`Create a merge commit`）のみ許可**（Squash merge・Rebase merge は無効、マージ後のブランチ自動削除は有効）

## CD（マルチ OS ビルド＆リリース自動化）
`v*` バージョンタグの push または手動トリガー（`workflow_dispatch`）により、GitHub Actions（`.github/workflows/release.yml`）が以下の 4 ターゲット向けデスクトップアプリパッケージを並列ビルドします（現時点ではコード署名・公証および自動アップデータは未導入）。

- **Windows (x64)**: `_ja-JP.msi` / NSIS `-setup.exe`（日本語インストーラー、`windows-latest` / `x86_64-pc-windows-msvc`）
- **macOS (Apple Silicon)**: `_aarch64.dmg` / `.app.tar.gz`（`macos-latest` / `aarch64-apple-darwin`）
- **macOS (Intel)**: `_x64.dmg` / `.app.tar.gz`（`macos-latest` / `x86_64-apple-darwin`）
- **Linux (x64)**: `.deb` / `.rpm` / `.AppImage`（`ubuntu-24.04` / `x86_64-unknown-linux-gnu`）

### 手動ビルド検証（`workflow_dispatch`）
GitHub Actions の `Release` ワークフローを手動実行（または `gh workflow run release.yml`）すると、GitHub Release は作成せず、全 4 ターゲットのビルドを実行して **GitHub Actions Artifacts**（`shoko-windows-x64` / `shoko-macos-arm64` / `shoko-macos-x64` / `shoko-linux-x64`）にパッケージを保存します。

### バージョンリリース手順（`v*` タグ）
1. `npm run version:bump -- <バージョン>`（例: `npm run version:bump -- 1.1.0` または `npm run version:bump -- minor`、事前確認は `--dry-run`）を実行して全 5 マニフェスト（`package.json`・`package-lock.json`・`src-tauri/tauri.conf.json`・`src-tauri/Cargo.toml`・`src-tauri/Cargo.lock`）を同一の SemVer に一括更新し、`npm run version:check` で整合・WiX MSI 上限（`255.255.65535`）を確認したうえで Pull Request 経由で `main` へマージ
2. 対象コミットに `v<バージョン>` タグ（例: `v1.1.0`）を作成して push（`git tag v1.1.0 && git push origin v1.1.0`）
3. `prepare` ジョブで `node scripts/bump-version.mjs --verify --github-actions` によるマニフェスト整合・WiX MSI 上限・タグ一致検証および、直リンク付きの OS・CPU 別主要ファイル対応表（`.app.tar.gz`・`.AppImage` を除く 6 ファイル）を自動生成リリースノート上部に挿入した単一の **Draft（下書き）GitHub Release** 作成が行われ、`build` ジョブで全 4 ターゲットの成果物が添付される
4. GitHub Releases 画面で添付ファイルと自動生成されたリリースノートを確認し、手動で **Publish release** を実行して公開する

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
1. このリポジトリをフォーク（または最新 `main` を取得）
2. 作業用ブランチを作成 (`git checkout -b feature/issue-<番号>-<概要>` または `fix/issue-<番号>-<概要>`)
3. 日本語 Conventional Commits 形式でコミット (`git commit -m "feat: 新機能を追加"`)
4. ブランチにプッシュ (`git push -u origin <ブランチ名>`)
5. `.github/pull_request_template.md` に沿って関連 Issue（`Closes #<番号>`）・達成条件・検証手順を記載し、Pull Request を作成（マージ方式は `Create a merge commit`）

## 今後の開発予定
- [ ] 詰将棋モードの追加
- [ ] AIの強化
- [ ] テーマのカスタマイズ機能の拡張
- [ ] 棋譜の分析機能
- [ ] 多言語対応

## バグ報告・機能リクエスト
GitHubのIssueセクションをご利用ください。
