# 将皇 (Shoko)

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
- Node.js (v22.0.0以上)
- npm (v10.0.0以上)
- Rust (`rustup` / `cargo`)
- OS の WebView / ビルド前提環境
  - Windows: Microsoft Edge WebView2、Visual Studio C++ Build Tools
  - macOS: Xcode Command Line Tools
  - Linux: WebKitGTK 等の Tauri v2 依存ライブラリ
- Windows 10/11, macOS, または Linux

## 開発環境のセットアップ
### 必要条件
- Node.js (v22.0.0以上)
- npm (v10.0.0以上)
- Rust (`rustup` / `cargo`)
- Git

## 使用方法
1. アプリケーションを起動
2. メインメニューから対局モードを選択
3. 必要に応じて設定をカスタマイズ
4. 対局開始

## ショートカットキー
- `Ctrl + N`: 新規対局
- `Ctrl + Z`: 一手戻る
- `Ctrl + S`: 局面保存
- `Ctrl + O`: 棋譜を開く
- `Esc`: メニューを開く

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
