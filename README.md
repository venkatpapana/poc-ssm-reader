# poc-ssm-reader

A Node.js proof-of-concept demonstrating that a Containerized service can connect to AWS resources (eg. read secrets from AWS SSM Parameter Store) **without any AWS keys in source code**.

---

## The problem this solves

Storing plain AWS credentials in source repositories poses a significant security risk. While encrypting keys (decrypted during application bootstrap) mitigates some risk, it is still a substantial operational burden: any key rotation requires manual repository updates and full redeployments.

**This POC proves the application side of the fix:** the AWS SDK can pick up credentials automatically from the environment (Kubernates), with zero key files and zero bootstrap decryption logic in the application.

---

## How it works

```
Pod Identity Agent (AWS)
  └── injects temp credentials into pod environment
        └── AWS SDK picks them up automatically
              └── app reads from SSM Parameter Store
                    └── no keys anywhere in source code
```

In Stage 1 (this repo), credentials are injected via a Kubernetes secret as a stand-in for the Pod Identity Agent. 
In Stage 2 (real EKS), the k8s secret disappears entirely and the Pod Identity Agent handles credential injection transparently.

---

## Project structure

```
poc-ssm-reader/
├── app.js            # Node.js app — reads from SSM at startup
├── package.json      # AWS SDK v3 dependency only
├── Dockerfile        # node:20-alpine image
└── deployment.yaml   # Kubernetes deployment manifest
```

---

## Prerequisites

- [Podman](https://podman.io/) or Docker
- [minikube](https://minikube.sigs.k8s.io/) or [kind](https://kind.sigs.k8s.io/)
- [kubectl](https://kubernetes.io/docs/tasks/tools/)
- AWS CLI configured with access to a sandbox account
- An SSM parameter at `/poc/team-alpha/db-url` in `us-west-2`

---

## Setup

### 1. Create the SSM parameter in your sandbox AWS account

```bash
aws ssm put-parameter \
  --name "/poc/team-alpha/db-url" \
  --value "postgres://poc-db:5432/myapp" \
  --type SecureString \
  --region us-west-2
```

### 2. Create an IAM user with scoped SSM access (Stage 1 only)

```bash
# Create policy scoped to poc paths only
aws iam create-policy \
  --policy-name poc-ssm-read \
  --policy-document '{
    "Version": "2012-10-17",
    "Statement": [{
      "Effect": "Allow",
      "Action": ["ssm:GetParameter", "ssm:GetParameters"],
      "Resource": "arn:aws:ssm:us-west-2:<account-id>:parameter/poc/team-alpha/*"
    }]
  }'

# Create user and attach policy
aws iam create-user --user-name poc-ssm-user
aws iam attach-user-policy \
  --user-name poc-ssm-user \
  --policy-arn arn:aws:iam::<account-id>:policy/poc-ssm-read

# Generate access keys
aws iam create-access-key --user-name poc-ssm-user
```

### 3. Start minikube

```bash
# With Docker
minikube start --driver=docker

# With Podman (Apple Silicon)
podman machine set --rootful
podman machine start
minikube start --driver=podman --container-runtime=containerd
```

### 4. Inject credentials as a Kubernetes secret

```bash
kubectl create secret generic aws-creds \
  --from-literal=AWS_ACCESS_KEY_ID=<key-id> \
  --from-literal=AWS_SECRET_ACCESS_KEY=<secret-key>
```

> **Note:** The k8s secret is a Stage 1 stand-in only. In Stage 2 (EKS + Pod Identity), this secret does not exist — credentials are injected automatically by the Pod Identity Agent. This is intentional and the point of the POC.

### 5. Build and load the image into minikube

```bash
# Build with local podman/docker
podman build -t poc-ssm-reader:local .

# Load into minikube (podman driver)
podman save poc-ssm-reader:local -o poc-ssm-reader.tar
minikube image load poc-ssm-reader.tar

# Verify
minikube image ls | grep poc-ssm-reader
```

### 6. Deploy

```bash
kubectl apply -f deployment.yaml

# Watch pod come up
kubectl get pods -w

# Check logs once Running
kubectl logs -l app=poc-ssm-reader
```

### Expected output

```
Fetching config from SSM — no keys in source code...
SSM read successful:
{
  "/poc/team-alpha/db-url": "postgres://poc-db:5432/myapp"
}
App running — no hardcoded keys, no bootstrap decryption.
```

---

## What changes between Stage 1 and Stage 2

| | Stage 1 (this POC) | Stage 2 (EKS + Pod Identity) |
|---|---|---|
| Credential source | k8s secret (manual) | Pod Identity Agent (automatic) |
| Static key exists somewhere | Yes — in the k8s secret | No — nowhere at all |
| Key rotation needed | Yes | No — auto-rotates every hour |
| `deployment.yaml` change | `envFrom` referencing secret | Remove `envFrom` block entirely, add `serviceAccountName` |
| App code changes | None | None |

The only change to `deployment.yaml` when moving to Stage 2:

```yaml
# Remove this block entirely
envFrom:
  - secretRef:
      name: aws-creds

# Add this one line under spec
serviceAccountName: ssm-reader-sa
```

---

## Cleanup

```bash
# Remove k8s resources
kubectl delete deployment poc-ssm-reader
kubectl delete secret aws-creds

# Remove IAM user (sandbox account)
aws iam detach-user-policy \
  --user-name poc-ssm-user \
  --policy-arn arn:aws:iam::<account-id>:policy/poc-ssm-read
aws iam delete-access-key \
  --user-name poc-ssm-user \
  --access-key-id <key-id>
aws iam delete-user --user-name poc-ssm-user

# Stop minikube
minikube stop
```

---

## Next steps

- **Stage 2:** Spin up a real EKS cluster in a sandbox AWS account, install the Pod Identity Agent add-on, create the IAM role and Pod Identity Association, and redeploy with `serviceAccountName` — removing the k8s secret entirely.
- **Production:** Raise a DevOps request for the Pod Identity Association in the production cluster. The only per-repo change across all 30+ services is adding `serviceAccountName` to each deployment manifest.