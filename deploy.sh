#!/usr/bin/env bash
# =============================================================================
# Kobo knowledge retrieval and admin system - one-shot deployment
#
# Deploys or updates, in order:
#   1. The CDK stack KoboAdminStack (Cognito, API Gateway, Lambdas, DynamoDB,
#      SQS, S3, S3 Vectors, alarms), with CORS locked to the Amplify URL
#   2. The admin web app on AWS Amplify (Git-connected, Next.js SSR), including
#      its NEXT_PUBLIC_* variables, then a build of the branch
#   3. Optional: the first admin user, an alarm email subscription, and the
#      system-tier seed (the always-on question-design guidance)
#
# Safe to re-run: every step creates what is missing and updates what exists.
#
# Usage (Git Bash, WSL, macOS, Linux or AWS CloudShell):
#   ./deploy.sh              deploy or update
#   ./deploy.sh --dry-run    read-only: checks, cdk diff and a plan, no changes
#   ./deploy.sh --yes        skip the account confirmation prompt
#
# Settings (environment variables, all optional):
#   AWS_PROFILE          AWS CLI profile (default: the CLI default)
#   AWS_REGION           Region (default: the profile's region, else us-west-2)
#   AMPLIFY_APP_ID       Use this Amplify app instead of looking it up by name
#   AMPLIFY_APP_NAME     Amplify app name to find or create (default: Kobo)
#   AMPLIFY_BRANCH       Git branch Amplify builds (default: main)
#   GITHUB_REPO_URL      Repository URL (default: this repo's git remote)
#   GITHUB_TOKEN         GitHub personal access token. Needed only when the
#                        Amplify app does not exist yet. Asked for if missing.
#   ADMIN_EMAIL          Create this admin user and add it to kobo-admin
#   ALARM_EMAIL          Subscribe this address to the alarm topic
#   SEED_SYSTEM_TIER     yes = load the system tier, no = skip (default: ask)
#   CDK_REQUIRE_APPROVAL never | broadening | any-change (default: never)
#
# Secrets (the GitHub token and the admin password) are read from hidden
# prompts or the environment. They are never written to disk or printed.
# =============================================================================

set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/backend"
STACK_NAME="KoboAdminStack"      # fixed in backend/bin/backend.ts
ADMIN_GROUP="kobo-admin"         # created by the stack
BEDROCK_MODEL="amazon.titan-embed-text-v2:0"

DRY_RUN=0
ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --yes|-y)  ASSUME_YES=1 ;;
    -h|--help) sed -n '2,36p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)"; exit 2 ;;
  esac
done

# ---- Output helpers ----------------------------------------------------------
if [ -t 1 ]; then
  RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
else
  RED=''; GREEN=''; YELLOW=''; CYAN=''; NC=''
fi
log()  { echo -e "${CYAN}[deploy]${NC} $*"; }
ok()   { echo -e "${GREEN}[  ok  ]${NC} $*"; }
warn() { echo -e "${YELLOW}[ warn ]${NC} $*"; }
fail() { echo -e "${RED}[ fail ]${NC} $*" >&2; exit 1; }
step() { echo ""; echo -e "${CYAN}== $* ==${NC}"; }

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Git Bash on Windows: aws.exe and node.exe need Windows paths, not /c/... or /tmp/...
native_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# Read a value from JSON on stdin with a JavaScript expression over `d`.
# Node is required anyway, so no python or jq dependency.
json() { node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const d=JSON.parse(s||"null");const v=(new Function("d","return ("+process.argv[1]+")"))(d);process.stdout.write(v==null?"":String(v))})' "$1"; }

ask_yes_no() {  # ask_yes_no "question" default(y|n)
  local q="$1" def="${2:-n}" reply
  if [ "$ASSUME_YES" = "1" ] || [ ! -t 0 ]; then [ "$def" = "y" ]; return; fi
  read -r -p "$q [$( [ "$def" = "y" ] && echo Y/n || echo y/N )] " reply
  reply="$(printf '%s' "${reply:-$def}" | tr '[:upper:]' '[:lower:]')"
  [ "$reply" = "y" ] || [ "$reply" = "yes" ]
}

# =============================================================================
step "1/8 Pre-flight checks"
# =============================================================================
command -v aws  >/dev/null 2>&1 || fail "AWS CLI v2 not found: https://aws.amazon.com/cli/"
command -v node >/dev/null 2>&1 || fail "Node.js 20+ not found: https://nodejs.org"
command -v npm  >/dev/null 2>&1 || fail "npm not found"
command -v curl >/dev/null 2>&1 || fail "curl not found"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js 20+ required (found $(node --version))"
aws --version 2>&1 | grep -q 'aws-cli/2' || fail "AWS CLI v2 required (found: $(aws --version 2>&1))"

# Region: explicit > profile > us-west-2. Exported so the CLI and CDK agree.
if [ -z "${AWS_REGION:-}" ]; then
  AWS_REGION="$(aws configure get region 2>/dev/null || true)"
  AWS_REGION="${AWS_REGION:-us-west-2}"
fi
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"
[ -n "${AWS_PROFILE:-}" ] && export AWS_PROFILE

IDENTITY="$(aws sts get-caller-identity --output json 2>/dev/null)" \
  || fail "AWS credentials not available. Run: aws sso login${AWS_PROFILE:+ --profile $AWS_PROFILE}"
AWS_ACCOUNT="$(echo "$IDENTITY" | json 'd.Account')"
AWS_ARN="$(echo "$IDENTITY" | json 'd.Arn')"
ok "Node $(node --version), $(aws --version 2>&1 | cut -d' ' -f1)"
ok "Account $AWS_ACCOUNT | region $AWS_REGION | profile ${AWS_PROFILE:-default}"
ok "Identity $AWS_ARN"

MODEL_FOUND="$(aws bedrock list-foundation-models \
  --query "modelSummaries[?modelId=='$BEDROCK_MODEL'].modelId" --output text 2>/dev/null || true)"
if [ "$MODEL_FOUND" = "$BEDROCK_MODEL" ]; then
  ok "Bedrock model $BEDROCK_MODEL is available in $AWS_REGION"
else
  warn "Could not confirm $BEDROCK_MODEL in $AWS_REGION. Ingestion and search need it."
fi

STACK_STATUS="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
  --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE)"
case "$STACK_STATUS" in
  NONE) log "Stack $STACK_NAME does not exist yet: this is a fresh install" ;;
  *_IN_PROGRESS) fail "Stack $STACK_NAME is busy ($STACK_STATUS). Wait for it to finish." ;;
  ROLLBACK_COMPLETE|*_FAILED) fail "Stack $STACK_NAME is in $STACK_STATUS. Fix or delete it first." ;;
  *) log "Stack $STACK_NAME exists ($STACK_STATUS): this run updates it" ;;
esac

if [ "$DRY_RUN" = "1" ]; then
  warn "DRY RUN: nothing will be created or changed."
elif [ "$ASSUME_YES" = "0" ] && ! ask_yes_no "Deploy to account $AWS_ACCOUNT in $AWS_REGION?" n; then
  fail "Cancelled."
fi

# =============================================================================
step "2/8 Backend dependencies and CDK bootstrap"
# =============================================================================
cd "$BACKEND"
log "Installing backend dependencies (npm ci)..."
npm ci --no-audit --no-fund --loglevel=error
ok "Backend dependencies installed (CDK CLI $(npx --no-install cdk --version 2>/dev/null | cut -d' ' -f1))"

if aws cloudformation describe-stacks --stack-name CDKToolkit >/dev/null 2>&1; then
  ok "CDK is already bootstrapped in $AWS_ACCOUNT/$AWS_REGION"
elif [ "$DRY_RUN" = "1" ]; then
  warn "CDK is not bootstrapped. A real run would run: cdk bootstrap aws://$AWS_ACCOUNT/$AWS_REGION"
else
  log "Bootstrapping CDK in $AWS_ACCOUNT/$AWS_REGION..."
  npx --no-install cdk bootstrap "aws://$AWS_ACCOUNT/$AWS_REGION"
  ok "CDK bootstrapped"
fi

# =============================================================================
step "3/8 Amplify app"
# =============================================================================
# The app is created before the stack so its URL is known, and the stack is
# deployed once with CORS locked to it (no second deploy needed).
AMPLIFY_APP_NAME="${AMPLIFY_APP_NAME:-Kobo}"
AMPLIFY_BRANCH="${AMPLIFY_BRANCH:-main}"

if [ -z "${GITHUB_REPO_URL:-}" ]; then
  GITHUB_REPO_URL="$(git -C "$ROOT" remote get-url origin 2>/dev/null || true)"
fi
# Normalise git@github.com:owner/repo.git and https://...repo.git to https://github.com/owner/repo
GITHUB_REPO_URL="$(printf '%s' "$GITHUB_REPO_URL" | sed -E 's#^git@github\.com:#https://github.com/#; s#\.git$##; s#/$##')"
[ -n "$GITHUB_REPO_URL" ] || fail "Could not detect the repository. Set GITHUB_REPO_URL=https://github.com/<owner>/<repo>"
log "Repository $GITHUB_REPO_URL, branch $AMPLIFY_BRANCH"

if [ -n "${AMPLIFY_APP_ID:-}" ]; then
  aws amplify get-app --app-id "$AMPLIFY_APP_ID" >/dev/null 2>&1 || fail "AMPLIFY_APP_ID $AMPLIFY_APP_ID not found in $AWS_REGION"
else
  AMPLIFY_APP_ID="$(aws amplify list-apps --output json \
    | json "(d.apps.find(a => a.name === '$AMPLIFY_APP_NAME' && (a.repository||'').replace(/\\.git\$/,'') === '$GITHUB_REPO_URL') || {}).appId")"
fi

if [ -n "$AMPLIFY_APP_ID" ]; then
  ok "Using Amplify app $AMPLIFY_APP_ID"
elif [ "$DRY_RUN" = "1" ]; then
  warn "No Amplify app named '$AMPLIFY_APP_NAME' for this repository. A real run would create one (needs GITHUB_TOKEN)."
else
  log "Creating Amplify app '$AMPLIFY_APP_NAME'..."
  if [ -z "${GITHUB_TOKEN:-}" ]; then
    [ -t 0 ] || fail "GITHUB_TOKEN is required to connect Amplify to the repository."
    read -r -s -p "GitHub personal access token (public_repo scope is enough for public repos; hidden): " GITHUB_TOKEN; echo ""
  fi
  [ -n "$GITHUB_TOKEN" ] || fail "A GitHub token is required to create the Amplify app."
  [ -f "$ROOT/amplify.yml" ] || fail "amplify.yml not found at the repository root."
  AMPLIFY_APP_ID="$(aws amplify create-app \
    --name "$AMPLIFY_APP_NAME" \
    --repository "$GITHUB_REPO_URL" \
    --access-token "$GITHUB_TOKEN" \
    --platform WEB_COMPUTE \
    --build-spec "file://$(native_path "$ROOT/amplify.yml")" \
    --environment-variables AMPLIFY_MONOREPO_APP_ROOT=frontend,AMPLIFY_DIFF_DEPLOY=false \
    --query 'app.appId' --output text)"
  unset GITHUB_TOKEN
  ok "Created Amplify app $AMPLIFY_APP_ID"
fi

if [ -n "$AMPLIFY_APP_ID" ]; then
  if aws amplify get-branch --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" >/dev/null 2>&1; then
    ok "Branch $AMPLIFY_BRANCH is connected"
  elif [ "$DRY_RUN" = "1" ]; then
    warn "Branch $AMPLIFY_BRANCH is not connected. A real run would connect it."
  else
    aws amplify create-branch --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" \
      --framework "Next.js - SSR" --stage PRODUCTION --enable-auto-build >/dev/null
    ok "Connected branch $AMPLIFY_BRANCH (auto-build on push)"
  fi
  FRONTEND_URL="https://${AMPLIFY_BRANCH}.${AMPLIFY_APP_ID}.amplifyapp.com"
else
  FRONTEND_URL="https://${AMPLIFY_BRANCH}.<new-app-id>.amplifyapp.com"
fi
log "Frontend URL $FRONTEND_URL"

# =============================================================================
step "4/8 Backend stack ($STACK_NAME)"
# =============================================================================
OUTPUTS_FILE="$TMP_DIR/cdk-outputs.json"
if [ "$DRY_RUN" = "1" ]; then
  if [ -n "$AMPLIFY_APP_ID" ]; then
    log "Changes a deploy would make (cdk diff):"
    npx --no-install cdk diff "$STACK_NAME" -c "frontendUrl=$FRONTEND_URL" || true
  else
    log "Synthesizing the stack (runs the cdk-nag checks)..."
    npx --no-install cdk synth "$STACK_NAME" -c "frontendUrl=https://main.example.amplifyapp.com" >/dev/null
    ok "Synth and cdk-nag passed"
  fi
else
  log "Deploying $STACK_NAME with CORS locked to $FRONTEND_URL..."
  npx --no-install cdk deploy "$STACK_NAME" \
    -c "frontendUrl=$FRONTEND_URL" \
    --require-approval "${CDK_REQUIRE_APPROVAL:-never}" \
    --outputs-file "$(native_path "$OUTPUTS_FILE")"
  ok "Stack deployed"
fi

# Outputs: from the deploy, or read from CloudFormation (dry run / existing stack).
if [ -s "$OUTPUTS_FILE" ]; then
  OUT_JSON="$(json "JSON.stringify(d['$STACK_NAME'])" < "$OUTPUTS_FILE")"
elif [ "$STACK_STATUS" != "NONE" ]; then
  OUT_JSON="$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --output json \
    | json "JSON.stringify(Object.fromEntries(d.Stacks[0].Outputs.map(o => [o.OutputKey, o.OutputValue])))")"
else
  OUT_JSON='{}'
fi
out() { echo "$OUT_JSON" | json "d['$1'] || ''"; }
API_URL="$(out ApiUrl)"; API_URL="${API_URL%/}"
USER_POOL_ID="$(out UserPoolId)"
CLIENT_ID="$(out UserPoolClientId)"
ALARM_TOPIC_ARN="$(out AlarmTopicArn)"
VECTOR_BUCKET="$(out VectorBucketName)"

if [ "$DRY_RUN" = "0" ]; then
  [ -n "$API_URL" ] && [ -n "$USER_POOL_ID" ] && [ -n "$CLIENT_ID" ] \
    || fail "Could not read ApiUrl, UserPoolId and UserPoolClientId from the stack outputs."
fi
[ -n "$API_URL" ] && ok "API $API_URL"

# =============================================================================
step "5/8 Web app variables and build"
# =============================================================================
if [ "$DRY_RUN" = "1" ]; then
  log "A real run would set NEXT_PUBLIC_API_URL, NEXT_PUBLIC_COGNITO_USER_POOL_ID and"
  log "NEXT_PUBLIC_COGNITO_CLIENT_ID on the Amplify app, then build branch $AMPLIFY_BRANCH."
else
  # Merge into the existing variables (update-app replaces the whole map).
  CURRENT_VARS="$(aws amplify get-app --app-id "$AMPLIFY_APP_ID" --query 'app.environmentVariables' --output json)"
  NEW_VARS="$(echo "$CURRENT_VARS" | json "JSON.stringify(Object.assign({}, d || {}, {
    AMPLIFY_MONOREPO_APP_ROOT: 'frontend',
    AMPLIFY_DIFF_DEPLOY: 'false',
    NEXT_PUBLIC_API_URL: '$API_URL',
    NEXT_PUBLIC_COGNITO_USER_POOL_ID: '$USER_POOL_ID',
    NEXT_PUBLIC_COGNITO_CLIENT_ID: '$CLIENT_ID'
  }))")"
  printf '%s' "$NEW_VARS" > "$TMP_DIR/amplify-env.json"
  aws amplify update-app --app-id "$AMPLIFY_APP_ID" \
    --environment-variables "file://$(native_path "$TMP_DIR/amplify-env.json")" >/dev/null
  ok "Amplify variables set"

  # Wait for any build already running (for example one started by a push).
  RUNNING_JOB="$(aws amplify list-jobs --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" --max-items 1 --output json \
    | json "((d.jobSummaries||[])[0] && ['PENDING','PROVISIONING','RUNNING'].includes(d.jobSummaries[0].status)) ? d.jobSummaries[0].jobId : ''")"
  if [ -n "$RUNNING_JOB" ]; then
    log "Waiting for running build $RUNNING_JOB to finish first..."
    while :; do
      S="$(aws amplify get-job --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" --job-id "$RUNNING_JOB" --query 'job.summary.status' --output text)"
      case "$S" in PENDING|PROVISIONING|RUNNING) sleep 15 ;; *) break ;; esac
    done
  fi

  # A new build is needed so the NEXT_PUBLIC_* values (read at build time) apply.
  JOB_ID="$(aws amplify start-job --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" \
    --job-type RELEASE --query 'jobSummary.jobId' --output text)"
  log "Building the web app (job $JOB_ID). This usually takes 3-6 minutes..."
  for i in $(seq 1 120); do   # up to 30 minutes
    STATUS="$(aws amplify get-job --app-id "$AMPLIFY_APP_ID" --branch-name "$AMPLIFY_BRANCH" \
      --job-id "$JOB_ID" --query 'job.summary.status' --output text 2>/dev/null || echo UNKNOWN)"
    case "$STATUS" in
      SUCCEED) echo ""; ok "Web app built and deployed"; break ;;
      FAILED|CANCELLED) echo ""; fail "Amplify build $STATUS. Open the Amplify console, app $AMPLIFY_APP_ID, job $JOB_ID." ;;
    esac
    printf '\r         status: %-12s (%ss)' "$STATUS" "$((i * 15))"
    sleep 15
  done
  [ "$STATUS" = "SUCCEED" ] || fail "Timed out waiting for the Amplify build. Check the Amplify console."
fi

# =============================================================================
step "6/8 Admin user and alarm email (optional)"
# =============================================================================
if [ -z "${ADMIN_EMAIL:-}" ] && [ "$DRY_RUN" = "0" ] && [ -t 0 ] && [ "$ASSUME_YES" = "0" ]; then
  read -r -p "Admin email to create or add to $ADMIN_GROUP (Enter to skip): " ADMIN_EMAIL
fi
if [ -n "${ADMIN_EMAIL:-}" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    log "A real run would create $ADMIN_EMAIL (if missing) and add it to $ADMIN_GROUP."
  else
    if aws cognito-idp admin-get-user --user-pool-id "$USER_POOL_ID" --username "$ADMIN_EMAIL" >/dev/null 2>&1; then
      ok "User $ADMIN_EMAIL already exists"
    else
      aws cognito-idp admin-create-user --user-pool-id "$USER_POOL_ID" --username "$ADMIN_EMAIL" \
        --user-attributes Name=email,Value="$ADMIN_EMAIL" Name=email_verified,Value=true \
        --message-action SUPPRESS >/dev/null
      # The web app cannot answer Cognito's temporary-password challenge, so set a permanent one.
      [ -t 0 ] || fail "A password prompt is needed for the new user. Run interactively."
      while :; do
        read -r -s -p "Password for $ADMIN_EMAIL (8+ chars, upper, lower, digit, symbol; hidden): " ADMIN_PW; echo ""
        read -r -s -p "Confirm password: " ADMIN_PW2; echo ""
        [ "$ADMIN_PW" = "$ADMIN_PW2" ] || { warn "Passwords do not match"; continue; }
        if aws cognito-idp admin-set-user-password --user-pool-id "$USER_POOL_ID" --username "$ADMIN_EMAIL" \
             --password "$ADMIN_PW" --permanent >/dev/null 2>"$TMP_DIR/pw.err"; then
          break
        fi
        warn "Password rejected: $(sed 's/.*: //' "$TMP_DIR/pw.err")"
      done
      unset ADMIN_PW ADMIN_PW2
      ok "Created $ADMIN_EMAIL with a permanent password"
    fi
    aws cognito-idp admin-add-user-to-group --user-pool-id "$USER_POOL_ID" \
      --username "$ADMIN_EMAIL" --group-name "$ADMIN_GROUP"
    ok "$ADMIN_EMAIL is in $ADMIN_GROUP (sign out and in again if already signed in)"
  fi
else
  log "Skipped admin user. Without the $ADMIN_GROUP group, users get 'not authorized'."
fi

if [ -n "${ALARM_EMAIL:-}" ] && [ -n "$ALARM_TOPIC_ARN" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    log "A real run would subscribe $ALARM_EMAIL to $ALARM_TOPIC_ARN."
  else
    aws sns subscribe --topic-arn "$ALARM_TOPIC_ARN" --protocol email \
      --notification-endpoint "$ALARM_EMAIL" >/dev/null
    ok "Subscribed $ALARM_EMAIL to alarms. Confirm the email that SNS sends."
  fi
fi

# =============================================================================
step "7/8 System-tier seed (optional)"
# =============================================================================
# Loads only the manifest rows with folder=system, so the CLI never puts sector
# documents into the index behind the admin app's back.
MANIFEST="${KOBO_RAG_MANIFEST:-$BACKEND/manifest.csv}"
DATA_DIR="${KOBO_RAG_DATA_DIR:-$ROOT/data}"
if [ ! -f "$MANIFEST" ] || [ ! -d "$DATA_DIR" ]; then
  warn "No manifest.csv or data/ folder found: skipping the system-tier seed."
  warn "You can upload system-tier documents via the admin UI instead:"
  warn "  1. Open the Upload page in the admin app"
  warn "  2. Set Document Tier to 'System guidance'"
  warn "  3. Upload the Questionnaire Methodology Reference (.md)"
  warn "  Without any system-tier document, the always-on guidance floor returns nothing."
else
  SEED="${SEED_SYSTEM_TIER:-}"
  if [ -z "$SEED" ]; then
    if [ "$DRY_RUN" = "0" ] && ask_yes_no "Load the system-tier guidance into $VECTOR_BUCKET now?" n; then SEED=yes; else SEED=no; fi
  fi
  if [ "$SEED" = "yes" ] && [ "$DRY_RUN" = "0" ]; then
    SYSTEM_MANIFEST="$TMP_DIR/system-manifest.csv"
    (cd "$BACKEND" && node -e '
      const fs = require("fs");
      const { parse } = require("csv-parse/sync");
      const { stringify } = require("csv-stringify/sync");
      const rows = parse(fs.readFileSync(process.argv[1], "utf8"), { columns: true, skip_empty_lines: true });
      const sys = rows.filter(r => (r.folder || "").trim() === "system");
      if (sys.length === 0) { console.error("No folder=system rows in the manifest"); process.exit(3); }
      fs.writeFileSync(process.argv[2], stringify(sys, { header: true }));
      console.log(sys.length);
    ' "$(native_path "$MANIFEST")" "$(native_path "$SYSTEM_MANIFEST")") > "$TMP_DIR/sys-count" \
      || fail "Could not build the system-only manifest."
    log "Loading $(cat "$TMP_DIR/sys-count") system document(s) into $VECTOR_BUCKET..."
    (cd "$BACKEND" && KOBO_RAG_BUCKET="$VECTOR_BUCKET" KOBO_RAG_MANIFEST="$(native_path "$SYSTEM_MANIFEST")" \
      KOBO_RAG_DATA_DIR="$(native_path "$DATA_DIR")" npx --no-install ts-node src/ingest.ts)
    ok "System tier loaded"
  else
    log "Skipped the system-tier seed. Run again with SEED_SYSTEM_TIER=yes to load it."
  fi
fi

# =============================================================================
step "8/8 Smoke test and summary"
# =============================================================================
if [ -n "$API_URL" ]; then
  CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API_URL/retrieve" || echo 000)"
  [ "$CODE" = "401" ] && ok "API rejects requests without a token (401)" \
    || warn "Expected 401 from POST $API_URL/retrieve, got $CODE"
fi
if [ "$DRY_RUN" = "0" ]; then
  CODE="$(curl -s -o /dev/null -w '%{http_code}' -L "$FRONTEND_URL/login" || echo 000)"
  [ "$CODE" = "200" ] && ok "Web app responds (200)" || warn "Expected 200 from $FRONTEND_URL/login, got $CODE"
fi

echo ""
echo -e "${GREEN}============================================================${NC}"
if [ "$DRY_RUN" = "1" ]; then
  echo -e "${GREEN}  Dry run complete. No changes were made.${NC}"
else
  echo -e "${GREEN}  Deployment complete${NC}"
fi
echo -e "${GREEN}============================================================${NC}"
echo "  Web app      : $FRONTEND_URL"
echo "  API          : ${API_URL:-<created on deploy>}"
echo "  User pool    : ${USER_POOL_ID:-<created on deploy>}"
echo "  Account      : $AWS_ACCOUNT ($AWS_REGION)"
echo ""
echo "  Next: sign in at $FRONTEND_URL/login, upload a small .md file,"
echo "  wait for Ready, then search for it. See docs/deploymentGuide.md."
echo ""
