# Toorex Incident Response & Recovery Runbook (1-Page Quick Reference)

> **Scope:** GCP Project `project-06e7aa23-67ed-4e16-802` • Region `australia-southeast1` • Cloud Run `voicescript-ai-backend` (`https://voicescript-ai.cloud.run`) • Firebase Hosting `https://toorex.com.au`  
> **Safety Principle:** Never wipe Firestore (`users`, `credit_ledger`, `admin_audit_logs`). Contain with kill switches first, rollback code second, rotate credentials if compromise is suspected.

---

## 1. Emergency Kill Switches (Zero-Data-Loss Containment)

### A. Enable `MAINTENANCE_MODE=true` (blocks AI/TTS/video generation & new signups with HTTP 503; keeps `/health`, `/api/admin/*`, and `/support` live)
```bash
gcloud run services update voicescript-ai-backend \
  --project=project-06e7aa23-67ed-4e16-802 \
  --billing-project=project-06e7aa23-67ed-4e16-802 \
  --region=australia-southeast1 \
  --update-env-vars=MAINTENANCE_MODE=true \
  --quiet
```
**Disable maintenance mode after recovery:** replace `MAINTENANCE_MODE=true` with `MAINTENANCE_MODE=false`, then verify `GET https://voicescript-ai.cloud.run/health` reports `"maintenanceMode": false`.

### B. Disable Only Admin AI Assistant (`ADMIN_AI_ASSISTANT_ENABLED=false` — keeps `/admin` fully operational)
```bash
gcloud run services update voicescript-ai-backend \
  --project=project-06e7aa23-67ed-4e16-802 \
  --billing-project=project-06e7aa23-67ed-4e16-802 \
  --region=australia-southeast1 \
  --update-env-vars=ADMIN_AI_ASSISTANT_ENABLED=false \
  --quiet
```

---

## 2. Rollback Cloud Run Backend (`voicescript-ai-backend`)

1. **List recent healthy revisions:**
   ```bash
   gcloud run revisions list \
     --project=project-06e7aa23-67ed-4e16-802 \
     --billing-project=project-06e7aa23-67ed-4e16-802 \
     --service=voicescript-ai-backend \
     --region=australia-southeast1 \
     --sort-by="~metadata.creationTimestamp" \
     --limit=5 \
     --format="table(metadata.name,metadata.creationTimestamp,status.conditions[0].status)" \
     --quiet
   ```
   *(Current verified rollback candidates: `voicescript-ai-backend-00030-f4b`, `voicescript-ai-backend-00029-rbn`, `voicescript-ai-backend-00028-qd8`.)*

2. **Route 100% traffic back to a known-good revision:**
   ```bash
   gcloud run services update-traffic voicescript-ai-backend \
     --project=project-06e7aa23-67ed-4e16-802 \
     --billing-project=project-06e7aa23-67ed-4e16-802 \
     --region=australia-southeast1 \
     --to-revisions=<KNOWN_GOOD_REVISION>=100 \
     --quiet
   ```

---

## 3. Rollback Firebase Hosting (`https://toorex.com.au`)

1. **Console (fastest — 1 click):** Open Firebase Console → Project `project-06e7aa23-67ed-4e16-802` → **Hosting** → Release History → click **Rollback** on the previous verified release (e.g., `1798272264858000` / version `8dac3d50a377f44a`).
2. **CLI / API alternative:** Re-release a prior finalized version via Firebase Hosting REST API (`POST /v1beta1/sites/project-06e7aa23-67ed-4e16-802/releases?versionName=sites/project-06e7aa23-67ed-4e16-802/versions/<PREVIOUS_VERSION_ID>`) or `git checkout <GOOD_COMMIT> -- web/` followed by `npm --prefix web run build` and redeploy.

---

## 4. Suspected Compromise / Secret Rotation Checklist

1. **Contain immediately:** Enable `MAINTENANCE_MODE=true` (and `ADMIN_AI_ASSISTANT_ENABLED=false` if Admin compromise is suspected).
2. **Audit activity:** Inspect `GET /api/admin/alerts`, `GET /api/admin/audit-logs?limit=200`, and Cloud Run logs:
   ```bash
   gcloud logging read \
     'resource.type="cloud_run_revision" AND resource.labels.service_name="voicescript-ai-backend" AND severity>=WARNING' \
     --project=project-06e7aa23-67ed-4e16-802 \
     --billing-project=project-06e7aa23-67ed-4e16-802 \
     --limit=50 --quiet
   ```
3. **Rotate secrets & invalidate sessions (never paste raw secrets into git/chat):**
   - Rotate `LOCAL_AUTH_SECRET` (invalidates all active local bearer tokens immediately; forces re-login) and `REVENUECAT_WEBHOOK_SECRET` via Cloud Run `--update-env-vars` or Secret Manager new version.
   - Rotate `RESEND_API_KEY` / `GEMINI_API_KEY` (if used) in provider consoles and update Cloud Run secret bindings; revoke compromised Expo `EXPO_TOKEN` on `expo.dev` if build credentials leaked.
   - **Caution on `TWO_FACTOR_ENCRYPTION_KEY`:** Rotating without re-encrypting existing `users/{uid}/security/two_factor` docs breaks enrolled TOTP secrets — only rotate with a planned 2FA re-enrollment notice.
   - Lock compromised accounts via `/admin` (`PATCH /api/admin/users/:uid` with `disabled: true`) and confirm `ADMIN_TEST_EMAILS` only contains trusted emails.

---

## 5. Recommended Preventive Hardening (Pending Owner Confirmation)

- **Enable Firestore PITR (7-day recovery) + Delete Protection:**
  ```bash
  gcloud firestore databases update --database='(default)' \
    --enable-pitr --delete-protection \
    --project=project-06e7aa23-67ed-4e16-802 \
    --billing-project=project-06e7aa23-67ed-4e16-802 --quiet
  ```
- **Create Cloud Monitoring 5xx Alert Policy** on `run.googleapis.com/request_count` (`response_code_class="5xx"`) in Cloud Monitoring Console.
- **Set Monthly Cloud Billing Budget & Alerts** (50% / 80% / 100%) on Billing Account `0146D5-78634E-680A56` in Cloud Billing Console.
