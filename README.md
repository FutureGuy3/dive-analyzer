# DIVE ANALYZER

スイミングスタートのスロー動画から、離台時の速度・角度・重心の高さ・飛距離・運動エネルギーなどを算出するスマホ向けWebアプリです。ビルド不要で動作します。許可された Google アカウントでのログインが必要です。

## ファイル構成

- `index.html` … アプリ本体
- `auth/` … ログイン(ほかのアプリにも使える。[docs/auth.md](docs/auth.md))
- `vendor/firebase.mjs` … Firebase SDK(Apache License 2.0)
- `sw.js` … オフライン用
- `manifest.json`・アイコン … ホーム画面追加(PWA)用
- `tests/` … ログインのテスト

公開の手順は [docs/auth.md](docs/auth.md) にあります。

## 注意

- 動画のデコード・解析はすべて端末内（ブラウザ内）で完結し、サーバーには送信されません
- 手動でフレームを送りながら各ポイントを確定する方式で、自動追跡は行いません
