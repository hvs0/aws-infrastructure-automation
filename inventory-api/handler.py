"""Read-only inventory API for the AWS dashboard.

CORS is set once, on the Lambda function URL. Adding it here too would send duplicate headers and the browser would block the response.

Only Describe, List and Get calls are made, plus GetObject on two report prefixes (see terraform/inventory.tf).
Nothing here creates, changes or deletes resources. Non-GET methods return 405.
The response schema is documented in docs/ARCHITECTURE.md.
"""

import json
import os
import re
from datetime import datetime, timezone

import boto3
from botocore.exceptions import ClientError

REGION = os.environ.get("AWS_REGION", "ap-southeast-1")
PROJECT_TAG = os.environ.get("PROJECT_TAG", "aws-infrastructure-automation")
RESOURCE_PREFIX = os.environ.get("RESOURCE_PREFIX", "orders-platform")
REPORTS_BUCKET = os.environ.get("REPORTS_BUCKET", "")

ANSIBLE_HISTORY_KEY = "ansible/history.json"
TERRAFORM_LATEST_KEY = "terraform/latest.json"

ec2 = boto3.client("ec2", region_name=REGION)
ecr = boto3.client("ecr", region_name=REGION)
lambda_client = boto3.client("lambda", region_name=REGION)
apigw = boto3.client("apigatewayv2", region_name=REGION)
s3 = boto3.client("s3", region_name=REGION)
iam = boto3.client("iam", region_name=REGION)
logs = boto3.client("logs", region_name=REGION)
tagging = boto3.client("resourcegroupstaggingapi", region_name=REGION)

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Cache-Control": "max-age=30",
}

# Keys whose values are never returned, even if a report contains them.
_SENSITIVE_KEY = re.compile(r"(password|passwd|secret|token|key|credential|dsn|url|uri|authorization)", re.I)
# Connection strings with embedded credentials, e.g. postgres://user:pass@host.
_URL_WITH_CREDENTIALS = re.compile(r"[a-z][a-z0-9+.\-]*://[^\s/:@]+:[^\s/@]+@", re.I)


def _all_items(client, operation, result_key, **kwargs):
    """Follow every page of a list call. Without this, accounts with more than one page are silently truncated."""
    paginator = client.get_paginator(operation)
    return [item for page in paginator.paginate(**kwargs) for item in page.get(result_key, [])]


def _tags(items):
    return {t["Key"]: t["Value"] for t in items or []}


def _managed(tags):
    return tags.get("ManagedBy") == "terraform"


def _name(tags, fallback):
    return tags.get("Name", fallback)


def _error_name(exc):
    """Short AWS error code for ClientError, else the exception class name. Never the message."""
    if isinstance(exc, ClientError):
        return exc.response.get("Error", {}).get("Code", "ClientError")
    return exc.__class__.__name__


def _json(status, body):
    return {"statusCode": status, "headers": CORS_HEADERS, "body": json.dumps(body)}


def redact(value, key=""):
    """Remove secret-looking values from report data before it leaves the API."""
    if isinstance(value, dict):
        return {k: redact(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v, key) for v in value]
    if _SENSITIVE_KEY.search(str(key)) and value not in (None, ""):
        return "[redacted]"
    if isinstance(value, str) and _URL_WITH_CREDENTIALS.search(value):
        return _URL_WITH_CREDENTIALS.sub("[redacted]@", value)
    return value


# ---------- Existing collectors (unchanged fields) ----------

def collect_vpcs():
    out = []
    for v in _all_items(ec2, "describe_vpcs", "Vpcs"):
        tags = _tags(v.get("Tags"))
        out.append({
            "type": "vpc",
            "id": v["VpcId"],
            "name": _name(tags, v["VpcId"]),
            "detail": v["CidrBlock"],
            "state": v["State"],
            "managedByTerraform": _managed(tags),
            "isDefault": v["IsDefault"],
        })
    return out


def collect_subnets():
    out = []
    for s in _all_items(ec2, "describe_subnets", "Subnets"):
        tags = _tags(s.get("Tags"))
        out.append({
            "type": "subnet",
            "id": s["SubnetId"],
            "name": _name(tags, s["SubnetId"]),
            "detail": f'{s["CidrBlock"]} in {s["AvailabilityZone"]}',
            "state": s["State"],
            "vpcId": s["VpcId"],
            "managedByTerraform": _managed(tags),
        })
    return out


def collect_instances():
    out = []
    for res in _all_items(ec2, "describe_instances", "Reservations"):
        for i in res["Instances"]:
            tags = _tags(i.get("Tags"))
            out.append({
                "type": "ec2",
                "id": i["InstanceId"],
                "name": _name(tags, i["InstanceId"]),
                "detail": f'{i["InstanceType"]}, public IP {i.get("PublicIpAddress", "none")}',
                "state": i["State"]["Name"],
                "vpcId": i.get("VpcId"),
                "subnetId": i.get("SubnetId"),
                "securityGroupIds": [g["GroupId"] for g in i.get("SecurityGroups", [])],
                "managedByTerraform": _managed(tags),
            })
    return out


def collect_security_groups():
    out = []
    for g in _all_items(ec2, "describe_security_groups", "SecurityGroups"):
        tags = _tags(g.get("Tags"))
        out.append({
            "type": "security-group",
            "id": g["GroupId"],
            "name": g["GroupName"],
            "detail": f'{len(g.get("IpPermissions", []))} ingress rules, {len(g.get("IpPermissionsEgress", []))} egress rules',
            "state": "active",
            "vpcId": g.get("VpcId"),
            "managedByTerraform": _managed(tags),
        })
    return out


def collect_ecr():
    out = []
    for r in _all_items(ecr, "describe_repositories", "repositories"):
        out.append({
            "type": "ecr",
            "id": r["repositoryName"],
            "name": r["repositoryName"],
            "detail": f'immutable tags: {r["imageTagMutability"] == "IMMUTABLE"}, scan on push: {r["imageScanningConfiguration"]["scanOnPush"]}',
            "state": "active",
            "managedByTerraform": None,  # tags are not read for this type, so the status is unknown
        })
    return out


def collect_lambdas():
    out = []
    for fn in _all_items(lambda_client, "list_functions", "Functions"):
        out.append({
            "type": "lambda",
            "id": fn["FunctionName"],
            "name": fn["FunctionName"],
            "detail": f'{fn.get("Runtime", fn.get("PackageType", "image"))}, {fn["MemorySize"]} MB',
            "state": fn.get("State", "Active").lower(),
            "managedByTerraform": None,
        })
    return out


def collect_http_apis():
    out = []
    for api in _all_items(apigw, "get_apis", "Items"):
        out.append({
            "type": "http-api",
            "id": api["ApiId"],
            "name": api["Name"],
            "detail": api["ApiEndpoint"],
            "state": "active",
            "managedByTerraform": None,
        })
    return out


# ---------- New collectors: storage, IAM, logs ----------

def _terraform_tagged_arns(resource_type):
    """ARNs of resources of one type that carry ManagedBy=terraform (free tagging API)."""
    arns = []
    kwargs = {
        "ResourceTypeFilters": [resource_type],
        "TagFilters": [{"Key": "ManagedBy", "Values": ["terraform"]}],
    }
    while True:
        page = tagging.get_resources(**kwargs)
        arns.extend(item["ResourceARN"] for item in page.get("ResourceTagMappingList", []))
        token = page.get("PaginationToken")
        if not token:
            return arns
        kwargs["PaginationToken"] = token


def _bucket_public_access(name):
    try:
        cfg = s3.get_public_access_block(Bucket=name)["PublicAccessBlockConfiguration"]
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "NoSuchPublicAccessBlockConfiguration":
            return "not_configured"
        raise
    fully_blocked = all(cfg.get(k) for k in (
        "BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"))
    return "blocked" if fully_blocked else "partially_blocked"


def collect_s3_buckets():
    managed_names = {arn.split(":::", 1)[1] for arn in _terraform_tagged_arns("s3:bucket") if ":::" in arn}
    out = []
    for b in s3.list_buckets()["Buckets"]:
        name = b["Name"]
        if not (name.startswith(RESOURCE_PREFIX) or name in managed_names):
            continue
        location = s3.get_bucket_location(Bucket=name).get("LocationConstraint") or "us-east-1"
        versioning = s3.get_bucket_versioning(Bucket=name).get("Status", "Disabled")
        out.append({
            "name": name,
            "region": location,
            "createdAt": b["CreationDate"].isoformat(),
            "publicAccessBlock": _bucket_public_access(name),
            "versioning": versioning,
            "managedByTerraform": name in managed_names,
        })
    return out


def collect_iam_roles():
    managed_names = {arn.rsplit("/", 1)[-1] for arn in _terraform_tagged_arns("iam:role") if "/" in arn}
    out = []
    marker = None
    while True:
        kwargs = {"Marker": marker} if marker else {}
        page = iam.list_roles(**kwargs)
        for role in page["Roles"]:
            name = role["RoleName"]
            if not (name.startswith(RESOURCE_PREFIX) or name in managed_names):
                continue
            attached = iam.list_attached_role_policies(RoleName=name)["AttachedPolicies"]
            out.append({
                "name": name,
                "arn": role["Arn"],
                "createdAt": role["CreateDate"].isoformat(),
                "attachedPolicies": [p["PolicyName"] for p in attached],
                "managedByTerraform": name in managed_names,
            })
        if not page.get("IsTruncated"):
            return out
        marker = page["Marker"]


def collect_log_groups():
    out = []
    kwargs = {}
    while True:
        page = logs.describe_log_groups(**kwargs)
        for g in page.get("logGroups", []):
            name = g["logGroupName"]
            if RESOURCE_PREFIX not in name:
                continue
            out.append({
                "name": name,
                "retentionDays": g.get("retentionInDays"),  # absent means never expire
                "storedBytes": g.get("storedBytes", 0),
            })
        token = page.get("nextToken")
        if not token:
            return out
        kwargs["nextToken"] = token


def _section(name, collector, errors):
    """Run one optional collector. A failure is reported under sectionErrors and does not fail the response."""
    try:
        return collector()
    except ClientError as exc:
        errors[name] = _error_name(exc)
    except Exception as exc:  # noqa: BLE001 - report the error name only, never the message
        errors[name] = _error_name(exc)
    return []


# ---------- Report readers (S3 objects written by Ansible and Terraform) ----------

def _read_report(key):
    """Return the parsed JSON object, or None when it is absent. Other errors are raised."""
    if not REPORTS_BUCKET:
        return None
    try:
        obj = s3.get_object(Bucket=REPORTS_BUCKET, Key=key)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            return None
        raise
    return json.loads(obj["Body"].read().decode("utf-8"))


def ansible_report():
    data = _read_report(ANSIBLE_HISTORY_KEY)
    if not data or not data.get("runs"):
        return {"runs": [], "status": "no_runs_recorded"}
    return redact(data)


def terraform_report():
    data = _read_report(TERRAFORM_LATEST_KEY)
    if not data:
        return {"status": "not_recorded"}
    return redact(data)


# ---------- Routing ----------

def handler(event, context):
    method = (event.get("requestContext", {}).get("http", {}).get("method") or "GET").upper()
    path = event.get("rawPath") or "/"

    if method == "OPTIONS":
        return {"statusCode": 204, "headers": CORS_HEADERS, "body": ""}
    if method != "GET":
        return _json(405, {"error": "read-only API"})

    if path == "/health":
        return _json(200, {"status": "ok"})

    if path == "/ansible":
        try:
            return _json(200, ansible_report())
        except Exception as exc:  # noqa: BLE001
            return _json(502, {"error": f"report read failed: {_error_name(exc)}"})

    if path == "/terraform":
        try:
            return _json(200, terraform_report())
        except Exception as exc:  # noqa: BLE001
            return _json(502, {"error": f"report read failed: {_error_name(exc)}"})

    if path != "/inventory":
        return _json(404, {"error": "not found"})

    try:
        resources = (
            collect_vpcs()
            + collect_subnets()
            + collect_instances()
            + collect_security_groups()
            + collect_ecr()
            + collect_lambdas()
            + collect_http_apis()
        )
    except Exception as exc:  # surface AWS errors to the dashboard instead of a blank page
        return _json(502, {"error": f"AWS query failed: {_error_name(exc)}"})

    section_errors = {}
    s3_buckets = _section("s3Buckets", collect_s3_buckets, section_errors)
    iam_roles = _section("iamRoles", collect_iam_roles, section_errors)
    log_groups = _section("logGroups", collect_log_groups, section_errors)

    by_type = {}
    for r in resources:
        by_type[r["type"]] = by_type.get(r["type"], 0) + 1

    managed = [r for r in resources if r.get("managedByTerraform") is True]
    unmanaged = [r for r in resources if r.get("managedByTerraform") is False]

    body = {
        "region": REGION,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "projectTag": PROJECT_TAG,
        "counts": by_type,
        "terraform": {
            "managed": len(managed),
            "unmanaged": len(unmanaged),
            "unknown": len(resources) - len(managed) - len(unmanaged),
            "coverage": round(len(managed) / max(1, len(managed) + len(unmanaged)), 3),
        },
        "resources": resources,
        # Added in schema 2. Existing fields above are unchanged.
        "s3Buckets": s3_buckets,
        "iamRoles": iam_roles,
        "logGroups": log_groups,
        "sectionErrors": section_errors,
    }
    return _json(200, body)
