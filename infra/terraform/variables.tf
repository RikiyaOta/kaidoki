variable "account_id" {
  description = "Cloudflare のアカウント ID（Environment の Variable CLOUDFLARE_ACCOUNT_ID から TF_VAR_account_id で渡す）"
  type        = string
}

variable "access_policy_id" {
  description = "platform が管理する共有の Access ポリシー「オーナーのみ」の ID（Environment の Variable ACCESS_OWNER_POLICY_ID から TF_VAR_access_policy_id で渡す）"
  type        = string
}

variable "zone_name" {
  description = "Cloudflare に登録済みのゾーン"
  type        = string
  default     = "rikiyaota.kyoto"
}

variable "hostname" {
  description = "サイトのホスト名"
  type        = string
  default     = "kaidoki.rikiyaota.kyoto"
}

variable "worker_name" {
  description = "GitHub Actions が wrangler でデプロイしている Worker の名前（wrangler.jsonc の name）"
  type        = string
  default     = "kaidoki"
}

variable "session_duration" {
  description = "Access のログインが続く時間"
  type        = string
  default     = "720h" # 30日
}

variable "custom_domain_enabled" {
  description = <<-EOT
    独自ドメインを Worker に割り当てるか。独自ドメインは、すでにある Worker にしか割り当てられない。
    最初は false で apply し、GitHub Actions で一度デプロイしてから true にする（docs/infra.md）。
  EOT
  type        = bool
  default     = false
}
