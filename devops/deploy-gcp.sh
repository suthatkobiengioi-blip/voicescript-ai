#!/usr/bin/env bash
# Agent DevOps — One-command secure deployment to Google Cloud Run
# Target Project ID: project-06e7aa23-67ed-4e16-802
set -euo pipefail

PROJECT_ID="project-06e7aa23-67ed-4e16-802"
REGION="australia-southeast1"
SERVICE_NAME="voicescript-ai-backend"

echo "==> 1. Setting active Google Cloud project: ${PROJECT_ID}"
gcloud config set project "${PROJECT_ID}"

echo "==> 2. Enabling required APIs (Cloud Run, Cloud Build, Firestore, Secret Manager, Vertex AI)"
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  aiplatform.googleapis.com

echo "==> 3. Checking GEMINI_API_KEY secret in Google Cloud Secret Manager"
if ! gcloud secrets describe GEMINI_API_KEY >/dev/null 2>&1; then
  echo "Secret GEMINI_API_KEY chưa tồn tại. Tạo mới bằng lệnh:"
  echo "  printf 'YOUR_GEMINI_KEY' | gcloud secrets create GEMINI_API_KEY --data-file=-"
  exit 1
fi

echo "==> 4. Deploying secure Cloud Run backend (max-instances=5 for budget protection)"
gcloud run deploy "${SERVICE_NAME}" \
  --source ../backend \
  --region "${REGION}" \
  --platform managed \
  --allow-unauthenticated \
  --max-instances 5 \
  --memory 512Mi \
  --cpu 1 \
  --set-env-vars "NODE_ENV=production,GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GOOGLE_CLOUD_LOCATION=${REGION},GEMINI_MODEL=gemini-2.5-flash,AI_MODE=live,STORAGE_MODE=firestore,AUTH_MODE=firebase" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest"

echo "==> Deployment complete! Copy the Service URL above into mobile/eas.json (EXPO_PUBLIC_API_BASE_URL)."
