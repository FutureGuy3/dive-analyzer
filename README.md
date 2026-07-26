# DIVE ANALYZER

スイミングスタートのスロー動画から、離台時の速度・角度・重心の高さ・飛距離・運動エネルギーなどを算出するスマホ向けWebアプリです。ビルド不要・単一HTMLファイルで動作します。

## ファイル構成

- `index.html` … アプリ本体（GitHub Pagesがこのファイルを自動で表示します）
- `manifest.json` … ホーム画面追加（PWA）用の設定
- `icon-192.png` / `icon-512.png` / `apple-touch-icon.png` / `favicon.ico` … アプリアイコン

## GitHub Pagesで公開する手順

1. このリポジトリの **Settings → Pages** を開く
2. "Build and deployment" の **Source** を `Deploy from a branch` に設定
3. **Branch** を `main`（またはpushしたブランチ）、フォルダを `/ (root)` にして **Save**
4. 数分待つと、ページ上部に公開URL（`https://ユーザー名.github.io/リポジトリ名/`）が表示されるので、それをスマホのブラウザで開く
5. Safari/Chromeの共有メニューから「ホーム画面に追加」すると、添付画像のアイコンでホーム画面から起動できます

## 注意

- 動画のデコード・解析はすべて端末内（ブラウザ内）で完結し、サーバーには送信されません
- 手動でフレームを送りながら各ポイントを確定する方式で、自動追跡は行いません
