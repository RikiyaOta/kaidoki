# Cloudflare の設定のうち「サイトの中身以外」を管理する。
# - Worker 本体（スクリプト・静的ファイル）は GitHub Actions が wrangler でデプロイする（.github/workflows/deploy.yml）。ここでは触らない。
# - 許可するメールアドレス（Access のポリシー）は platform が管理する。ここではポリシーの ID を参照するだけ。
# - ここで管理するのは、サイト用データのバケット、Access アプリケーション、独自ドメイン。

data "cloudflare_zone" "site" {
  filter = {
    name = var.zone_name
  }
}

# Mac mini が site-data.json を置き、GitHub Actions が取りに来るバケット。
# 中身は Mac mini のパイプラインがいつでも作り直せるので、消えても困らない。
resource "cloudflare_r2_bucket" "data" {
  account_id    = var.account_id
  name          = "kaidoki-data"
  jurisdiction  = "default"
  storage_class = "Standard"

  # データは作り直せるが、うっかり消すとサイトの更新が止まるので、削除を含む plan を失敗させる
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zero_trust_access_application" "site" {
  account_id                = var.account_id
  name                      = "kaidoki"
  type                      = "self_hosted"
  domain                    = var.hostname
  session_duration          = var.session_duration
  app_launcher_visible      = false
  auto_redirect_to_identity = false

  destinations = [{
    type = "public"
    uri  = var.hostname
  }]

  # platform の共有ポリシー「オーナーのみ」
  policies = [{
    id         = var.access_policy_id
    precedence = 1
  }]
}

# 独自ドメインを Worker に割り当てる（DNS レコードと証明書は Cloudflare が作る）。
# Access で守られてから公開されるよう、アプリケーションの作成後に割り当てる。
resource "cloudflare_workers_custom_domain" "site" {
  count = var.custom_domain_enabled ? 1 : 0

  account_id = var.account_id
  zone_id    = data.cloudflare_zone.site.zone_id
  hostname   = var.hostname
  service    = var.worker_name

  depends_on = [cloudflare_zero_trust_access_application.site]
}
