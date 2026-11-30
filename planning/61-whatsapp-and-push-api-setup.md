# WhatsApp Cloud API & Push (FCM) Setup Guide for Rekordly

This guide explains how to obtain credentials for **Meta WhatsApp Cloud API** and **Firebase Cloud Messaging (Web + Android + iOS Push)**, plus exact Nigeria WhatsApp pricing and the **free user-initiated (`wa.me`) verification flow**.

---

## 1. WhatsApp Cloud API Pricing (Nigeria — Direct Meta Cloud API, \$0 BSP Markup)

Because Rekordly connects **directly to Meta's WhatsApp Cloud API** (`implementation/api/internal/notify/whatsapp_plugin.go`), you pay **zero third-party BSP fees** (no Twilio/Wati markup) — only Meta's official per-delivered-message rates for **Nigeria (Rest of Africa)**:

| Message Type | When It Applies | Est. Meta Rate (Nigeria) |
|---|---|---|
| **Service (Free-Form Reply)** | User messages Rekordly first (e.g., clicks `wa.me`, sends a code, or chats with Rekordly AI). Opens a **24-hour customer service window**. | **FREE (\$0.00)** inside the 24h window *(check Meta WhatsApp Manager for any post-Oct 2026 regional updates)* |
| **Utility Template (Inside 24h Window)** | Payment receipts, order updates, invoice alerts sent while the user's 24h window is open. | **FREE (\$0.00)** (under Meta's per-message rules) |
| **Utility Template (Outside 24h Window)** | Rekordly initiates an alert (e.g., low stock, payment received) when the user hasn't messaged in 24h. | **~\$0.0067 / delivered message** (~₦10–₦11) |
| **Authentication Template** | Rekordly initiates an OTP template to a Nigerian number. | **~\$0.0067** (Nigerian-registered business) or **\$0.075** (international auth rate if registered outside Nigeria) |
| **Marketing Template** | Promotions, offers, broadcasts. | **~\$0.0516 / delivered message** |

> **Key rule:** You are only billed for **delivered** messages, and Meta requires a debit/credit card attached in **Meta Business Suite → Billing** for paid templates.

### Confirming Your `wa.me` Free Verification & AI Strategy
**Yes — your idea works cleanly and saves both OTP cost and friction:**
1. User clicks a link in Rekordly:
   `https://wa.me/<REKORDLY_WA_NUMBER>?text=LINK%20<SHORT_ONE_TIME_CODE>`
2. User taps **Send** in WhatsApp.
3. Meta delivers an inbound webhook to Rekordly containing:
   - `from`: the user's verified WhatsApp phone number
   - `text.body`: `LINK <SHORT_ONE_TIME_CODE>`
4. Rekordly verifies that `<SHORT_ONE_TIME_CODE>` is valid, unexpired, and matches the user who requested it:
   - **Option A (Instant 1-step verification — recommended):** Because WhatsApp itself verified `from`, you can immediately mark `users.whatsapp_phone = from` as verified and reply `"Your WhatsApp is now linked to Rekordly!"` for **\$0.00** inside the 24h window.
   - **Option B (2-step OTP reply):** If the user specifically requested an OTP to enter back on the website, Rekordly confirms `from == requested_number` and replies with the 6-digit OTP inside the open 24h window as a free-form service message (**\$0.00**).
5. **Bonus for Rekordly AI:** Every time a user messages Rekordly on WhatsApp (e.g., `"I bought fuel for 15,000"`), they reset the 24-hour window, so Rekordly's AI draft + confirmation replies are **free-form service replies**!

---

## 2. How to Get Meta WhatsApp Cloud API Credentials

You need two environment variables for Rekordly (`implementation/api/.env.local` and production env):
```env
WHATSAPP_ACCESS_TOKEN=EAAG...
WHATSAPP_PHONE_NUMBER_ID=123456789012345
```

### Step-by-step
1. Go to [developers.facebook.com](https://developers.facebook.com) and sign in with your Meta Business account.
2. Click **My Apps → Create App → Other → Business** → name it `Rekordly`.
3. On the app dashboard, find **WhatsApp** and click **Set up**.
4. **For local/staging testing (instant, free):**
   - Go to **WhatsApp → API Setup**.
   - Copy the **Phone number ID** (`WHATSAPP_PHONE_NUMBER_ID`).
   - Add your personal WhatsApp number under **To → Manage phone number list** (test numbers only deliver to up to 5 verified test recipients).
   - Copy the **Temporary access token** (valid 24 hours) for quick testing.
5. **For production (permanent token — never expires):**
   - Open [business.facebook.com/settings](https://business.facebook.com/settings) → **Users → System Users → Add** (role: **Admin**, name: `rekordly-api`).
   - Click **Assign Assets → Apps → Rekordly → Full Control**.
   - Click **Generate New Token** → select `Rekordly` → enable permissions:
     - `whatsapp_business_messaging`
     - `whatsapp_business_management`
   - Copy the generated permanent token into `WHATSAPP_ACCESS_TOKEN`.
   - Under **WhatsApp Accounts → Phone Numbers**, add a dedicated phone number (cannot be currently registered on personal WhatsApp or WhatsApp Business App) and verify via SMS/voice.
   - Add a payment card under **Meta Business Settings → Billing & Payments**.
   - Create & submit any business-initiated **Utility** templates (e.g. `payment_received`, `order_confirmed`) under **WhatsApp Manager → Message Templates**.

---

## 3. How to Get Push Notification API Credentials (Firebase FCM v1 — 100% Free)

Firebase Cloud Messaging (FCM HTTP v1) is **completely free** (unlimited notifications) across **Web (Chrome/Edge/Firefox/Safari PWA), Android, and iOS**.

You need two environment variables for Rekordly:
```env
FCM_PROJECT_ID=rekordly-prod
FCM_ACCESS_TOKEN=ya29....
```
*(In production, we will auto-mint short-lived OAuth2 tokens from a Firebase Service Account JSON so `FCM_ACCESS_TOKEN` refreshes automatically without manual rotation.)*

### Step-by-step
1. Go to [console.firebase.google.com](https://console.firebase.google.com) → **Create a project** (e.g., `rekordly-prod`).
2. Go to **Project Settings (gear icon) → General**:
   - Copy **Project ID** → `FCM_PROJECT_ID`.
   - Click **Add app → Web (`</>`)** to get your frontend Firebase Web config (`apiKey`, `messagingSenderId`, `appId`).
   - Go to **Cloud Messaging → Web Push certificates → Generate key pair** (gives you the frontend VAPID public key for browser push permission).
3. Go to **Project Settings → Service accounts → Generate new private key**:
   - Downloads a JSON key file (keep this secret; never commit to git!).
   - For quick testing via CLI:
     ```bash
     gcloud auth activate-service-account --key-file=firebase-sa.json
     gcloud auth print-access-token
     ```
     Paste the output into `FCM_ACCESS_TOKEN`.
4. **For iOS (when mobile app launches):** Upload your Apple APNs Auth Key (`.p8`) under **Firebase Console → Project Settings → Cloud Messaging → Apple app configuration**. FCM handles iOS delivery through the exact same `PushChannelPlugin` with zero backend code changes.

---

## 4. Verifying Both Channels in Rekordly

Once the env vars are set and `rekordly-api` + `rekordly-worker` are restarted, call:
```http
GET /api/v1/notifications/channels
```
You should see `"enabled": true` for `in_app`, `email`, `push`, and `whatsapp`.
