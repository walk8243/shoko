## 関連Issue
<!-- マージ時に対象 Issue が自動クローズされるよう `Closes #<Issue番号>` を記載してください（Issue 紐付けなしの PR では「なし」と記載） -->
Closes #

## 変更の概要
<!-- 何を・なぜ変更したのかを簡潔に記載してください -->
- <変更点を記載>

## 実行計画との対応
- [ ] Issue コメントの実行計画に沿って実装した
- [ ] 計画からの差分・追加変更点: なし

## 達成条件の確認
<!-- 対象 Issue の「達成条件 (Acceptance Criteria / Definition of Done)」を転記し、満たした項目にチェックを入れてください -->
- [ ] <達成条件 1>

## 動作確認・検証手順
<!-- ローカル環境で実行した検証コマンドと確認結果を記載してください -->
1. `npm run check`
2. `npm test`
3. `npm run build`
4. `cargo fmt --manifest-path src-tauri/Cargo.toml --check`
5. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
6. `cargo test --manifest-path src-tauri/Cargo.toml`
7. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features tauri/custom-protocol -- -D warnings`
8. `cargo test --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol`

## 影響範囲・レビュー観点 / 特記事項
- **影響範囲**: <変更が影響するモジュール・機能>
- **レビュー観点 / 懸念点**: <レビュアーに特に確認してほしい箇所や特記事項>
