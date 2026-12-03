# Deploying Rekordly on Oracle Cloud Always Free (Oracle Linux 9 ARM64)

## 1. Open Ports 80 & 443 in Oracle Cloud VCN Firewall
1. In Oracle Cloud Console → **Compute → Instances** → click your running instance.
2. Click the **Subnet** link (`public subnet-rekordly-vcn`) → click **Default Security List**.
3. Click **Add Ingress Rules**:
   - **Source CIDR:** `0.0.0.0/0`
   - **IP Protocol:** `TCP`
   - **Destination Port Range:** `80,443`
   - Click **Add Ingress Rules**.

## 2. Point Your Domain DNS to Your VM's Public IPv4
In your DNS provider (Cloudflare / Namecheap / etc.), add `A` records pointing to `<VM_PUBLIC_IP>`:
- `@` → `<VM_PUBLIC_IP>` (`rekordly.com`)
- `www` → `<VM_PUBLIC_IP>`
- `app` → `<VM_PUBLIC_IP>`
- `api` → `<VM_PUBLIC_IP>`
- `admin` → `<VM_PUBLIC_IP>`
*(If using Cloudflare, set Proxy Status to **DNS only (grey cloud)** initially so Caddy can issue Let's Encrypt TLS certificates cleanly.)*

## 3. SSH into Your Server & Install Docker (Oracle Linux 9)
From your laptop (replace `<KEY_FILE>` and `<VM_PUBLIC_IP>`):
```bash
chmod 600 ~/Downloads/<KEY_FILE>.key
ssh -i ~/Downloads/<KEY_FILE>.key opc@<VM_PUBLIC_IP>
```

Once inside the server, run:
```bash
# Open HTTP/HTTPS in Oracle Linux 9's local firewall (required!)
sudo firewall-cmd --permanent --add-service=http
sudo firewall-cmd --permanent --add-service=https
sudo firewall-cmd --reload

# Install Git + Docker + Docker Compose plugin
sudo dnf install -y git dnf-utils
sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker opc
newgrp docker
```

## 4. Clone Rekordly & Create Production `.env.prod` Files
```bash
git clone <YOUR_GITHUB_REPO_URL> ~/rekordly
cd ~/rekordly/implementation
```

Create 4 small env files (never commit these!):
1. **`implementation/.env`** (used by `docker-compose.prod.yml`):
   ```env
   REKORDLY_DOMAIN=rekordly.com
   ACME_EMAIL=codewithemperor@gmail.com
   POSTGRES_USER=rekordly
   POSTGRES_PASSWORD=<STRONG_RANDOM_DB_PASSWORD>
   POSTGRES_DB=rekordly
   NEXT_PUBLIC_API_BASE_URL=https://api.rekordly.com
   NEXT_PUBLIC_APP_BASE_URL=https://rekordly.com
   ```
2. **`implementation/api/.env.prod`** (copy from your local `api/.env.local` and update):
   - `APP_ENV=production`
   - `DATABASE_URL=postgres://rekordly:<STRONG_RANDOM_DB_PASSWORD>@rekordly-postgres:5432/rekordly?sslmode=disable`
   - `JWT_SIGNING_SECRET=<64-char random hex>`
   - `CORS_ALLOWED_ORIGINS=https://rekordly.com,https://www.rekordly.com,https://app.rekordly.com,https://admin.rekordly.com`
   - `PUBLIC_API_BASE_URL=https://api.rekordly.com`
   - `GUEST_SHARE_BASE_URL=https://rekordly.com/share`
   - `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET`, `RESEND_API_KEY`, `GEMINI_API_KEY`, `ADMIN_OPS_TOKEN`
   - `WHATSAPP_WEBHOOK_VERIFY_TOKEN=rk_wa_verify_84k2m9x7q3p1`
   - `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_DISPLAY_NUMBER`
   - `FCM_PROJECT_ID`, `FCM_ACCESS_TOKEN`
3. **`implementation/worker/.env.prod`**:
   - Same `DATABASE_URL`, SMTP/Resend settings, `WHATSAPP_*`, and `FCM_*`.
4. **`implementation/web/.env.prod`**:
   - `NEXT_PUBLIC_API_BASE_URL=https://api.rekordly.com`
   - `NEXT_PUBLIC_APP_BASE_URL=https://rekordly.com`
   - `INTERNAL_API_BASE_URL=http://rekordly-api:8080`

## 5. Build & Launch Production Stack
```bash
cd ~/rekordly/implementation
docker compose -f docker-compose.prod.yml up -d --build
```

Verify live HTTPS:
```bash
curl -fsS https://api.rekordly.com/api/v1/health
curl -fsS "https://api.rekordly.com/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=rk_wa_verify_84k2m9x7q3p1&hub.challenge=OK"
```
Now paste **`https://api.rekordly.com/api/v1/webhooks/whatsapp`** into Meta's **Configure Webhooks** screen and click **Verify and save**!

## 6. Promote Founder Admin & Schedule Daily Backups (OPS-01 / OPS-02)
```bash
# After signing up/signing in on production:
docker exec -i rekordly-postgres psql -U rekordly -d rekordly -c "UPDATE users SET is_platform_admin = true WHERE id IN (SELECT user_id FROM auth_identities WHERE lower(normalized_identifier) = 'codewithemperor@gmail.com');"

# Run first backup + isolated restore rehearsal:
sudo mkdir -p /var/backups/rekordly && sudo chown opc:opc /var/backups/rekordly
~/rekordly/implementation/scripts/backup-postgres.sh
~/rekordly/implementation/scripts/restore-rehearsal.sh

# Add daily 3:00 AM UTC backup cron:
(crontab -l 2>/dev/null; echo "0 3 * * * /home/opc/rekordly/implementation/scripts/backup-postgres.sh >> /var/backups/rekordly/backup.log 2>&1") | crontab -
```
