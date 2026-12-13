# Architecture

This document describes what the code in this repository does today and what has been tested. Items marked **not verified** were not exercised against live AWS in this audit.

## Components

| Component | Location | Role |
| --- | --- | --- |
| Terraform | `terraform/` | VPC, app security group, EC2 `t3.micro`, ECR repository (imported), VPC flow logs, inventory Lambda and its read-only role, report bucket, dashboard S3 bucket, CloudFront distribution. |
| Ansible | `ansible/` | Installs Docker and AWS CLI on the EC2 instance, logs in to ECR with the instance role, runs `orders-api` on port 80, waits for `/healthz`. |
| Inventory API | `inventory-api/handler.py` | Python 3.12 Lambda behind a public function URL. GET only. Reads AWS with Describe, List and Get calls and returns JSON. |
| Dashboard | `frontend/` | React 18, TypeScript, Vite. Reads `GET /inventory` and renders it. No data is hardcoded. |

## Request flow

```
Browser -> Dashboard (S3 via CloudFront, static build)
        -> GET <lambda function URL>/inventory   (CORS: GET, allow *)
              -> EC2, ECR, Lambda, API Gateway v2, Resource Groups Tagging,
                 S3, IAM, CloudWatch Logs (read-only APIs)
              <- JSON (see schema below)
```

The dashboard calls the Lambda function URL directly. The CloudFront distribution serves only the static build from a private S3 bucket with origin access control.

## Inventory API

### Routes

| Method and path | Behaviour |
| --- | --- |
| `OPTIONS *` | 204. CORS preflight. |
| any other method | 405 `{"error": "read-only API"}`. No AWS call is made. |
| `GET /health` | 200 `{"status": "ok"}`. |
| `GET /inventory` | 200 with the inventory body, or 502 `{"error": "AWS query failed: <code>"}` when a core collector fails. |
| `GET /ansible` | Reads `ansible/history.json` from the report bucket. 200, or 502 on a read error. |
| `GET /terraform` | Reads `terraform/latest.json` from the report bucket. 200, or 502 on a read error. |
| other paths | 404. |

### `/inventory` response

Core fields (schema 1, unchanged):

- `region`, `generatedAt`, `projectTag`
- `counts`: resource count per type
- `terraform`: `managed`, `unmanaged`, `unknown`, `coverage` (managed / (managed + unmanaged), 3 decimals)
- `resources[]`: `type` (`vpc`, `subnet`, `ec2`, `security-group`, `ecr`, `lambda`, `http-api`), `id`, `name`, `detail`, `state`, `managedByTerraform` (`true`, `false`, or `null` when the type is not checked for tags), plus type-specific fields such as `vpcId` and `subnetId`.

Added in schema 2:

- `s3Buckets[]`: buckets whose name starts with the project prefix or that carry `ManagedBy=terraform`. Fields: `name`, `region`, `createdAt`, `publicAccessBlock` (`blocked`, `partially_blocked`, `not_configured`), `versioning`, `managedByTerraform`.
- `iamRoles[]`: roles with the project prefix or the Terraform tag. Fields: `name`, `arn`, `createdAt`, `attachedPolicies`, `managedByTerraform`.
- `logGroups[]`: log groups containing the project prefix. Fields: `name`, `retentionDays` (absent means never expires), `storedBytes`.
- `sectionErrors`: map of section name to AWS error code for each optional section that failed. A failed section is empty and reported here. It does not fail the whole response.

Error messages carry AWS error codes only, never exception text.

### Redaction

Report data (`/ansible`, `/terraform`) passes through `redact()`. Keys matching password, secret, token, key, credential, dsn, url, uri or authorization are replaced with `[redacted]`. Strings that contain `scheme://user:pass@` are rewritten. Inventory data is not redacted because it contains no secret values by design.

### IAM

The Lambda role (`terraform/inventory.tf`) grants:

- Lambda basic execution logs and X-Ray write (AWS managed policies).
- An inline read-only policy with Describe and List actions on EC2, ECR, Lambda, API Gateway (`apigateway:GET`), S3 bucket metadata, IAM role listing, Resource Groups Tagging `GetResources`, and CloudWatch Logs `DescribeLogGroups`. These APIs do not support resource-level permissions, so `Resource: "*"` is required.
- `s3:GetObject` on `ansible/*` and `terraform/*` in the report bucket only, and `s3:ListBucket` limited by prefix condition so a missing report returns `NoSuchKey` instead of `AccessDenied`.
- `sqs:SendMessage` to the dead-letter queue only.

The role has no write permission on any service other than its own logs and DLQ.

## Dashboard

Pages: Overview, Inventory, Architecture, Terraform status. Each page is a view over one `GET /inventory` query, refreshed every 60 seconds and on the Refresh button.

States on every page:

- Loading: skeleton with a status message.
- Error: the API error message (or "Could not reach the inventory API", or "Unexpected response shape at <path>") with a Try again button.
- Empty: a message that says what is empty.
- Partial failure: `sectionErrors` shown as an alert; the other sections still render.

Response validation: `parseInventory()` in `frontend/src/api.ts` checks every field the UI uses. A body that does not match is an error state, never rendered. Optional sections stay `undefined` when the API did not return them, and the UI says "Not reported by the API" rather than showing zero.

Charts and counts come only from the response. The network diagram is laid out from `vpcs`, `subnets` and `ec2` resources; instances in one subnet are stacked, and each subnet grows with its instance count.

## Terraform

- Remote state: none. State is local (`terraform/terraform.tfstate`, gitignored). The state contains the generated SSH private key.
- Provider default tags: `Project=aws-infrastructure-automation`, `ManagedBy=terraform`. These tags drive the inventory's managed/unmanaged classification.
- `terraform validate` passes (Terraform 1.9.8). No `plan` or `apply` was run in this audit.

### Security group rules on the app instance

| Direction | Port | Source or destination | Purpose |
| --- | --- | --- | --- |
| ingress | 22 | `admin_cidr` | SSH |
| ingress | 80 | 0.0.0.0/0 | orders-api (public demo) |
| ingress | 8080 | CloudFront origin-facing managed prefix list | dashboard status API origin |
| egress | 80, 443, 53 (UDP and TCP) | 0.0.0.0/0 | apt, AWS CLI, ECR, Docker Hub, DNS |
| egress | 5432 | 0.0.0.0/0 | Postgres (Neon) |

The port 8080 rule is in the Terraform but nothing in this repository listens on 8080 or fronts it with CloudFront. Its consumer is outside this repo. This audit did not change the rule.

## Ansible

- Playbook: `ansible/playbook.yml`, one play against `[app]`.
- Image: `orders-api:ec2-1.0.1` in the account's ECR registry.
- Secrets: `DATABASE_URL` is read from the control node environment and passed to Docker through the task environment. Tasks that touch it use `no_log`.
- Does not write run records to S3. The `/ansible` endpoint therefore reports `no_runs_recorded` until a writer exists.

## What is not implemented

- No producer for `ansible/history.json` or `terraform/latest.json`. The `/ansible` and `/terraform` endpoints exist and are tested with fixtures, but no run writes to them.
- The Lambda and report bucket are not wired to a CloudFront origin. The dashboard calls the function URL.
- The API Gateway IAM action `apigateway:GET` is not scoped to a resource ARN. Narrowing it needs a live check of the ARN format and is not done here.
- Lambda function URL permissions are managed with `lambda:InvokeFunction` only. Whether that is sufficient for anonymous calls was verified by the live e2e run, not by reading AWS docs.
