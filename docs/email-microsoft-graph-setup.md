# Microsoft Graph API Email Setup — AnviOne HRMS

AnviOne HRMS dispatches transactional emails strictly from the backend API (`apps/api`) using **Microsoft Graph API (`POST /v1.0/users/{sender}/sendMail`)** with **OAuth 2.0 Client Credentials**.

This approach works natively with **Microsoft Entra ID Security Defaults enabled** (no legacy SMTP AUTH required) and keeps all secrets strictly in backend `.env`.

---

## 1. Email Delivery Modes

| `EMAIL_MODE`          | Behaviour                                                                                                                                                                                                                 | Intended Environment                |
| :-------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------- |
| `preview` _(default)_ | Makes zero outbound HTTP calls. Encrypted onboarding credentials and password reset links are written to `employee_delivery_preview` (when `ONBOARDING_PREVIEW_KEY` is configured).                                       | Local development & automated tests |
| `graph`               | Authenticates via Microsoft Entra ID OAuth 2.0 Client Credentials, caches the bearer token in memory (refreshing 60s before expiry), and dispatches mail via Microsoft Graph API. Never falls back to `preview` on error. | Staging, live testing & production  |

---

## 2. Microsoft Entra ID (Azure Portal) Setup

Have your Microsoft 365 / Entra ID administrator perform these one-time steps:

1. **Register an Application**:
   - Open [Microsoft Entra Admin Center](https://entra.microsoft.com) → **Identity → Applications → App registrations → New registration**.
   - Name: `AnviOne-HRMS-Mailer`
   - Supported account types: **Accounts in this organizational directory only (Single tenant)**.
   - Click **Register**.
2. **Copy Tenant & Client IDs**:
   - **Directory (tenant) ID** → `MS_GRAPH_TENANT_ID`
   - **Application (client) ID** → `MS_GRAPH_CLIENT_ID`
3. **Create a Client Secret**:
   - Go to **Certificates & secrets → Client secrets → New client secret**.
   - Copy the secret **Value** (not the Secret ID) → `MS_GRAPH_CLIENT_SECRET`.
4. **Grant `Mail.Send` Application Permission**:
   - Go to **API permissions → Add a permission → Microsoft Graph → Application permissions** _(not Delegated)_.
   - Search and select **`Mail.Send`**.
   - Click **Grant admin consent for [Your Organization]** and verify the green **Granted** status.
5. _(Recommended Production Hardening)_ **Scope Mailbox Access**:
   - By default, `Mail.Send` allows sending as any mailbox in the tenant. Restrict the app strictly to `info@anvi.co` (or `noreply@anvi.co`) using Exchange Online PowerShell (`New-ApplicationAccessPolicy` or Exchange RBAC for Applications).

---

## 3. Environment Configuration (`.env`)

Never commit real secrets to Git or `.env.example`. Put your real values only in your gitignored `.env` (or deployment secret manager):

```env
EMAIL_MODE=graph
MS_GRAPH_TENANT_ID=<your-azure-directory-tenant-id>
MS_GRAPH_CLIENT_ID=<your-app-registration-client-id>
MS_GRAPH_CLIENT_SECRET=<your-app-client-secret-value>
MS_GRAPH_SENDER_EMAIL=info@anvi.co
EMAIL_FROM_NAME=Anvi HRMS
EMAIL_TIMEOUT_MS=10000
MS_GRAPH_SAVE_TO_SENT_ITEMS=false
```

Restart the API server after updating `.env`.

### Validation Rules (`apps/api/src/config.ts`)

- `EMAIL_MODE=graph` requires `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET`, and `MS_GRAPH_SENDER_EMAIL`.
- `MS_GRAPH_TENANT_ID` must be a specific tenant ID or domain (`common`, `organizations`, and `consumers` are rejected).
- `EMAIL_TIMEOUT_MS` must be `1000–60000` ms (default `10000`).

---

## 4. Domain Policy & Triggered Emails

- **HR-assigned employee official emails**: Must use the `@anvi.co` domain.
- **Candidate intake emails**: May use any valid email domain (e.g., `@gmail.com`, `@outlook.com`).
- **Emails sent strictly after DB transaction commit**:
  1. **Employee Welcome / Temporary Password** (`employee_welcome`) — Employee Code, `@anvi.co` login email, single-use 72h temporary password, `${APP_ORIGIN}/login` link. Idempotent activation retries skip duplicate emails; delivery failures do not roll back activation.
  2. **HR Credential Rotation** (`employee_credential_rotated`) — Reissued 72h temporary password; temporary password is never returned in HR API responses.
  3. **Forgot / Reset Password** (`employee_password_reset`) — Single-use 15-minute tokenized `${APP_ORIGIN}/reset-password?token=...` link; generic response prevents account enumeration; unsent tokens are invalidated on failure.
  4. **Candidate Portal Invitation** (`candidate_invitation`) — 72-hour candidate portal link.

---

## 5. Troubleshooting

| Error Code                | Likely Cause                                                                                                                                    | Resolution                                                                                                                           |
| :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| `GRAPH_AUTH_FAILED`       | Invalid `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, or `MS_GRAPH_CLIENT_SECRET` (or secret expired / Secret ID pasted instead of Secret Value). | Copy the **Value** column from Entra ID **Certificates & secrets** and confirm Tenant & Client IDs.                                  |
| `GRAPH_PERMISSION_DENIED` | Missing `Mail.Send` **Application** permission, Admin Consent not granted, or blocked by Exchange Application Access Policy.                    | Grant **Application permission `Mail.Send`** + **Admin Consent** in Entra ID (and ensure the mailbox is in the access policy group). |
| `GRAPH_SENDER_NOT_FOUND`  | `MS_GRAPH_SENDER_EMAIL` does not exist or has no Exchange Online mailbox.                                                                       | Confirm `MS_GRAPH_SENDER_EMAIL` is an active Exchange Online user or shared mailbox in your tenant.                                  |
| `GRAPH_THROTTLED`         | Microsoft Graph rate limit (`429`) hit.                                                                                                         | Retry shortly via HR **Rotate Login Credential** or employee **Forgot Password**.                                                    |
| `GRAPH_NETWORK_ERROR`     | Outbound HTTPS (`443`) to `login.microsoftonline.com` or `graph.microsoft.com` blocked or timed out.                                            | Confirm outbound TCP `443` access and check `EMAIL_TIMEOUT_MS`.                                                                      |
