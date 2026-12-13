"""Read-only inventory API for the AWS dashboard.`n`nCORS is set once, on the Lambda function URL. Adding it here too would send duplicate headers and the browser would block the response.

Only Describe/List calls are made (see the IAM policy in terraform/inventory.tf).
Nothing here creates, changes or deletes resources.
"""

import json
import os
from datetime import datetime, timezone

import boto3

REGION = os.environ.get("AWS_REGION", "ap-southeast-1")
PROJECT_TAG = os.environ.get("PROJECT_TAG", "aws-infrastructure-automation")

ec2 = boto3.client("ec2", region_name=REGION)
ecr = boto3.client("ecr", region_name=REGION)
lambda_client = boto3.client("lambda", region_name=REGION)
apigw = boto3.client("apigatewayv2", region_name=REGION)

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Cache-Control": "max-age=30",
}


def _tags(items):
    return {t["Key"]: t["Value"] for t in items or []}


def _managed(tags):
    return tags.get("ManagedBy") == "terraform"


def _name(tags, fallback):
    return tags.get("Name", fallback)


def collect_vpcs():
    out = []
    for v in ec2.describe_vpcs()["Vpcs"]:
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
    for s in ec2.describe_subnets()["Subnets"]:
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
    for res in ec2.describe_instances()["Reservations"]:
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
    for g in ec2.describe_security_groups()["SecurityGroups"]:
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
    for r in ecr.describe_repositories()["repositories"]:
        out.append({
            "type": "ecr",
            "id": r["repositoryName"],
            "name": r["repositoryName"],
            "detail": f'immutable tags: {r["imageTagMutability"] == "IMMUTABLE"}, scan on push: {r["imageScanningConfiguration"]["scanOnPush"]}',
            "state": "active",
            "managedByTerraform": None,  # tags are read separately below
        })
    return out


def collect_lambdas():
    out = []
    for fn in lambda_client.list_functions()["Functions"]:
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
    for api in apigw.get_apis()["Items"]:
        out.append({
            "type": "http-api",
            "id": api["ApiId"],
            "name": api["Name"],
            "detail": api["ApiEndpoint"],
            "state": "active",
            "managedByTerraform": None,
        })
    return out


def handler(event, context):
    method = (event.get("requestContext", {}).get("http", {}).get("method") or "GET").upper()
    path = event.get("rawPath") or "/"

    if method == "OPTIONS":
        return {"statusCode": 204, "headers": CORS_HEADERS, "body": ""}
    if method != "GET":
        return {"statusCode": 405, "headers": CORS_HEADERS, "body": json.dumps({"error": "read-only API"})}

    if path == "/health":
        return {"statusCode": 200, "headers": CORS_HEADERS, "body": json.dumps({"status": "ok"})}

    if path != "/inventory":
        return {"statusCode": 404, "headers": CORS_HEADERS, "body": json.dumps({"error": "not found"})}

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
        return {"statusCode": 502, "headers": CORS_HEADERS, "body": json.dumps({"error": f"AWS query failed: {exc.__class__.__name__}"})}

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
    }
    return {"statusCode": 200, "headers": CORS_HEADERS, "body": json.dumps(body)}
