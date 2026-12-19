#!/bin/bash
set -e
: "${ISSUER_ID:?اكتب ISSUER_ID}"
: "${CLOUDFLARE_API_TOKEN:?اكتب CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?اكتب CLOUDFLARE_ACCOUNT_ID}"
PROJECT=konafa-w-qahwa
gcloud config set project $PROJECT
echo ">> تفعيل Google Wallet API"
gcloud services enable walletobjects.googleapis.com
SA_NAME=wallet-sa
SA_EMAIL=$SA_NAME@$PROJECT.iam.gserviceaccount.com
gcloud iam service-accounts describe $SA_EMAIL >/dev/null 2>&1 || gcloud iam service-accounts create $SA_NAME --display-name="Wallet issuer"
echo ">> صلاحية كتابة Firestore للـService Account (الختم الذاتي)"
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA_EMAIL --role=roles/datastore.user --quiet >/dev/null
rm -f key.json
gcloud iam service-accounts keys create key.json --iam-account=$SA_EMAIL
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
mkdir -p worker && cd worker
cp "$SCRIPT_DIR/worker/index.js" ./index.js
cat > wrangler.toml <<EOF_TOML
name = "konafa-wallet"
main = "index.js"
compatibility_date = "2024-11-01"
workers_dev = true

[vars]
ISSUER_ID = "$ISSUER_ID"
ADMIN_EMAIL = "ya2518560@gmail.com"
SITE_URL = "https://ya2518560-hue.github.io"
LOGO_URL = "https://ya2518560-hue.github.io/Konafa-w-qahwa-card/logo.png"
PROJECT = "konafa-w-qahwa"
API_KEY = "AIzaSyBQH9qXBtI7KYK_Hh_yx65aPwa7y5_J3vA"
EOF_TOML
echo ">> نشر الدالة على Cloudflare"
npx --yes wrangler@3 deploy
npx --yes wrangler@3 secret put SA_JSON < ../key.json
rm -f ../key.json
echo
echo "=============================="
echo "رابط الدالة هو اللي بينتهي بـ workers.dev (ظاهر فوق). حطه مكان PASTE."
echo "إيميل الـService Account (ضيفه في Wallet Console > Users بصلاحية Developer):"
echo "$SA_EMAIL"
echo "=============================="
