import io
import json
from datetime import datetime, timezone

import pytest
from botocore.response import StreamingBody

import handler

CREATED = datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
ALL_METHODS_BAD = ["POST", "PUT", "PATCH", "DELETE"]
FAKE_SECRET = "SUPERSECRETVALUE123"
FAKE_DB_PASSWORD = "hunter2-do-not-leak"


def event(method="GET", path="/inventory"):
    return {"rawPath": path, "requestContext": {"http": {"method": method}}}


def body_of(response):
    return json.loads(response["body"])


def queue_empty_existing(stubbers):
    """Empty answers for the seven existing collectors, so only the new sections are exercised."""
    stubbers["ec2"].add_response("describe_vpcs", {"Vpcs": []})
    stubbers["ec2"].add_response("describe_subnets", {"Subnets": []})
    stubbers["ec2"].add_response("describe_instances", {"Reservations": []})
    stubbers["ec2"].add_response("describe_security_groups", {"SecurityGroups": []})
    stubbers["ecr"].add_response("describe_repositories", {"repositories": []})
    stubbers["lambda"].add_response("list_functions", {"Functions": []})
    stubbers["apigw"].add_response("get_apis", {"Items": []})


def queue_full_inventory(stubbers):
    """One VPC, one subnet, one instance and one security group, plus storage, IAM and log data."""
    stubbers["ec2"].add_response("describe_vpcs", {"Vpcs": [{
        "VpcId": "vpc-1", "CidrBlock": "10.0.0.0/16", "State": "available", "IsDefault": False,
        "Tags": [{"Key": "ManagedBy", "Value": "terraform"}, {"Key": "Name", "Value": "orders-platform-vpc"}],
    }]})
    stubbers["ec2"].add_response("describe_subnets", {"Subnets": [{
        "SubnetId": "subnet-1", "CidrBlock": "10.0.1.0/24", "AvailabilityZone": "ap-southeast-1a",
        "VpcId": "vpc-1", "State": "available",
    }]})
    stubbers["ec2"].add_response("describe_instances", {"Reservations": [{"Instances": [{
        "InstanceId": "i-1", "InstanceType": "t3.micro", "State": {"Name": "running"},
        "PublicIpAddress": "203.0.113.10", "VpcId": "vpc-1", "SubnetId": "subnet-1",
        "SecurityGroups": [{"GroupId": "sg-1", "GroupName": "app"}],
        "Tags": [{"Key": "ManagedBy", "Value": "terraform"}],
    }]}]})
    stubbers["ec2"].add_response("describe_security_groups", {"SecurityGroups": [{
        "GroupId": "sg-1", "GroupName": "app", "Description": "app", "VpcId": "vpc-1",
        "IpPermissions": [{"IpProtocol": "tcp", "FromPort": 22, "ToPort": 22}],
        "IpPermissionsEgress": [],
    }]})
    stubbers["ecr"].add_response("describe_repositories", {"repositories": []})
    stubbers["lambda"].add_response("list_functions", {"Functions": []})
    stubbers["apigw"].add_response("get_apis", {"Items": []})

    # Tagging API: buckets first (collect_s3_buckets), then IAM roles (collect_iam_roles).
    stubbers["tagging"].add_response("get_resources", {"ResourceTagMappingList": []})
    stubbers["s3"].add_response("list_buckets", {
        "Buckets": [
            {"Name": "orders-platform-dashboard-111111111111", "CreationDate": CREATED},
            {"Name": "unrelated-customer-bucket", "CreationDate": CREATED},
        ],
        "Owner": {"ID": "owner-id"},
    })
    stubbers["s3"].add_response("get_bucket_location", {"LocationConstraint": "ap-southeast-1"})
    stubbers["s3"].add_response("get_bucket_versioning", {"Status": "Enabled"})
    stubbers["s3"].add_response("get_public_access_block", {"PublicAccessBlockConfiguration": {
        "BlockPublicAcls": True, "IgnorePublicAcls": True, "BlockPublicPolicy": True, "RestrictPublicBuckets": True,
    }})

    stubbers["tagging"].add_response("get_resources", {"ResourceTagMappingList": [
        {"ResourceARN": "arn:aws:iam::111111111111:role/service/tagged-by-terraform"},
    ]})
    stubbers["iam"].add_response("list_roles", {
        "Roles": [
            {"Path": "/", "RoleName": "orders-platform-inventory-readonly", "RoleId": "AROAEXAMPLEID0001",
             "Arn": "arn:aws:iam::111111111111:role/orders-platform-inventory-readonly", "CreateDate": CREATED},
            {"Path": "/", "RoleName": "unrelated-role", "RoleId": "AROAEXAMPLEID0002",
             "Arn": "arn:aws:iam::111111111111:role/unrelated-role", "CreateDate": CREATED},
            {"Path": "/service/", "RoleName": "tagged-by-terraform", "RoleId": "AROAEXAMPLEID0003",
             "Arn": "arn:aws:iam::111111111111:role/service/tagged-by-terraform", "CreateDate": CREATED},
        ],
        "IsTruncated": False,
    })
    stubbers["iam"].add_response("list_attached_role_policies", {
        "AttachedPolicies": [{"PolicyName": "AWSLambdaBasicExecutionRole",
                              "PolicyArn": "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"}],
        "IsTruncated": False,
    })
    stubbers["iam"].add_response("list_attached_role_policies", {"AttachedPolicies": [], "IsTruncated": False})

    stubbers["logs"].add_response("describe_log_groups", {"logGroups": [
        {"logGroupName": "/aws/lambda/orders-platform-inventory", "retentionInDays": 365, "storedBytes": 2048},
        {"logGroupName": "/aws/unrelated/group", "storedBytes": 0},
    ]})


def stream(obj):
    raw = json.dumps(obj).encode("utf-8")
    return StreamingBody(io.BytesIO(raw), len(raw))


# ---------- /health and routing ----------

def test_health_returns_ok(stubbers):
    response = handler.handler(event(path="/health"), None)
    assert response["statusCode"] == 200
    assert body_of(response) == {"status": "ok"}


def test_unknown_path_is_404(stubbers):
    response = handler.handler(event(path="/nope"), None)
    assert response["statusCode"] == 404


# ---------- /inventory schema ----------

def test_inventory_schema_and_backward_compatible_fields(stubbers):
    queue_full_inventory(stubbers)
    response = handler.handler(event(), None)
    assert response["statusCode"] == 200
    body = body_of(response)

    # Existing fields keep their names and types.
    assert isinstance(body["region"], str)
    assert isinstance(body["generatedAt"], str)
    assert isinstance(body["projectTag"], str)
    assert body["counts"] == {"vpc": 1, "subnet": 1, "ec2": 1, "security-group": 1}
    assert set(body["terraform"]) == {"managed", "unmanaged", "unknown", "coverage"}
    assert isinstance(body["resources"], list)
    vpc = next(r for r in body["resources"] if r["type"] == "vpc")
    assert vpc["managedByTerraform"] is True and vpc["name"] == "orders-platform-vpc"

    # New sections.
    assert body["sectionErrors"] == {}
    bucket = body["s3Buckets"]
    assert [b["name"] for b in bucket] == ["orders-platform-dashboard-111111111111"]
    b = bucket[0]
    assert isinstance(b["region"], str)
    assert isinstance(b["createdAt"], str)
    assert b["publicAccessBlock"] in {"blocked", "partially_blocked", "not_configured"}
    assert b["versioning"] in {"Enabled", "Suspended", "Disabled"}
    assert isinstance(b["managedByTerraform"], bool)

    roles = body["iamRoles"]
    assert [r["name"] for r in roles] == ["orders-platform-inventory-readonly", "tagged-by-terraform"]
    for role in roles:
        assert isinstance(role["arn"], str) and role["arn"].startswith("arn:aws:iam::")
        assert isinstance(role["createdAt"], str)
        assert isinstance(role["attachedPolicies"], list)
        assert all(isinstance(p, str) for p in role["attachedPolicies"])
        assert isinstance(role["managedByTerraform"], bool)
    assert roles[0]["attachedPolicies"] == ["AWSLambdaBasicExecutionRole"]
    assert roles[1]["managedByTerraform"] is True

    groups = body["logGroups"]
    assert [g["name"] for g in groups] == ["/aws/lambda/orders-platform-inventory"]
    assert groups[0]["retentionDays"] == 365
    assert isinstance(groups[0]["storedBytes"], int)


def test_inventory_excludes_unrelated_buckets_and_roles(stubbers):
    queue_full_inventory(stubbers)
    body = body_of(handler.handler(event(), None))
    names = [b["name"] for b in body["s3Buckets"]] + [r["name"] for r in body["iamRoles"]]
    assert "unrelated-customer-bucket" not in names
    assert "unrelated-role" not in names


def test_inventory_section_error_is_reported_without_failing(stubbers):
    queue_empty_existing(stubbers)
    stubbers["tagging"].add_response("get_resources", {"ResourceTagMappingList": []})
    stubbers["s3"].add_client_error("list_buckets", service_error_code="AccessDenied",
                                    service_message="not allowed", http_status_code=403)
    stubbers["tagging"].add_response("get_resources", {"ResourceTagMappingList": []})
    stubbers["iam"].add_response("list_roles", {"Roles": [], "IsTruncated": False})
    stubbers["logs"].add_response("describe_log_groups", {"logGroups": []})

    response = handler.handler(event(), None)
    assert response["statusCode"] == 200
    body = body_of(response)
    assert body["s3Buckets"] == []
    assert body["sectionErrors"] == {"s3Buckets": "AccessDenied"}


# ---------- /ansible ----------

def test_ansible_no_runs_when_object_missing(stubbers):
    stubbers["s3"].add_client_error("get_object", service_error_code="NoSuchKey",
                                    service_message="missing", http_status_code=404)
    response = handler.handler(event(path="/ansible"), None)
    assert response["statusCode"] == 200
    assert body_of(response) == {"runs": [], "status": "no_runs_recorded"}


def test_ansible_no_runs_when_history_is_empty(stubbers):
    stubbers["s3"].add_response("get_object", {"Body": stream({"runs": []})})
    body = body_of(handler.handler(event(path="/ansible"), None))
    assert body == {"runs": [], "status": "no_runs_recorded"}


def test_ansible_runs_schema_and_redaction(stubbers):
    report = {"runs": [{
        "playName": "Deploy orders-api to EC2",
        "host": "ec2-app",
        "start": "2026-12-13T10:00:00Z",
        "end": "2026-12-13T10:02:30Z",
        "status": "ok",
        "tasks": [
            {"name": "Install Docker and unzip", "host": "ec2-app", "status": "ok",
             "durationSeconds": 12.4, "errorOutput": None},
            {"name": "Connect to database", "host": "ec2-app", "status": "failed",
             "durationSeconds": 1.1,
             "errorOutput": f"could not connect to postgres://app:{FAKE_DB_PASSWORD}@db.internal/orders"},
            {"name": "Write env", "host": "ec2-app", "status": "changed", "durationSeconds": 0.2,
             "password": FAKE_DB_PASSWORD, "DATABASE_URL": f"postgresql://u:{FAKE_DB_PASSWORD}@h/x"},
        ],
    }]}
    stubbers["s3"].add_response("get_object", {"Body": stream(report)})
    response = handler.handler(event(path="/ansible"), None)
    assert response["statusCode"] == 200
    body = body_of(response)
    assert FAKE_DB_PASSWORD not in response["body"]

    run = body["runs"][0]
    assert run["playName"] == "Deploy orders-api to EC2"
    assert run["host"] == "ec2-app"
    assert run["status"] == "ok"
    assert isinstance(run["start"], str) and isinstance(run["end"], str)
    assert [t["status"] for t in run["tasks"]] == ["ok", "failed", "changed"]
    assert isinstance(run["tasks"][1]["durationSeconds"], float)
    assert run["tasks"][2]["password"] == "[redacted]"
    assert run["tasks"][2]["DATABASE_URL"] == "[redacted]"


# ---------- /terraform ----------

def test_terraform_not_recorded_when_absent(stubbers):
    stubbers["s3"].add_client_error("get_object", service_error_code="NoSuchKey",
                                    service_message="missing", http_status_code=404)
    response = handler.handler(event(path="/terraform"), None)
    assert response["statusCode"] == 200
    assert body_of(response) == {"status": "not_recorded"}


def test_terraform_summary_schema_has_no_values(stubbers):
    summary = {
        "recordedAt": "2026-12-13T10:00:00Z",
        "validate": {"valid": True, "errorCount": 0, "warningCount": 0},
        "plan": {
            "counts": {"create": 1, "update": 2, "delete": 0, "replace": 0, "no-op": 14},
            "resources": [
                {"address": "aws_s3_bucket.reports", "type": "aws_s3_bucket", "actions": ["create"]},
                {"address": "aws_iam_role_policy.inventory_read", "type": "aws_iam_role_policy",
                 "actions": ["update"]},
            ],
        },
    }
    stubbers["s3"].add_response("get_object", {"Body": stream(summary)})
    body = body_of(handler.handler(event(path="/terraform"), None))
    assert body["validate"] == {"valid": True, "errorCount": 0, "warningCount": 0}
    assert body["plan"]["counts"]["create"] == 1
    for res in body["plan"]["resources"]:
        assert set(res) == {"address", "type", "actions"}
        assert all(a in {"create", "update", "delete", "replace", "no-op", "read"} for a in res["actions"])


# ---------- Method and secret rules ----------

@pytest.mark.parametrize("path", ["/inventory", "/ansible", "/terraform", "/health"])
@pytest.mark.parametrize("method", ALL_METHODS_BAD)
def test_non_get_methods_return_405_without_calling_aws(stubbers, path, method):
    # No responses are queued, so any AWS call would raise and fail the test.
    response = handler.handler(event(method=method, path=path), None)
    assert response["statusCode"] == 405
    assert body_of(response) == {"error": "read-only API"}


def test_inventory_response_contains_no_secret_values(stubbers):
    queue_full_inventory(stubbers)
    response = handler.handler(event(), None)
    text = response["body"]
    for marker in ("AWS_SECRET", "SecretAccessKey", "AccessKeyId", "PRIVATE KEY", "DATABASE_URL", "password"):
        assert marker not in text
    assert FAKE_SECRET not in text


def test_redact_removes_secret_keys_and_embedded_credentials():
    data = {
        "apiToken": FAKE_SECRET,
        "note": f"see postgres://user:{FAKE_SECRET}@host/db",
        "status": "ok",
        "nested": [{"client_secret": FAKE_SECRET}],
    }
    out = handler.redact(data)
    dumped = json.dumps(out)
    assert FAKE_SECRET not in dumped
    assert out["status"] == "ok"
    assert out["apiToken"] == "[redacted]"
    assert out["nested"][0]["client_secret"] == "[redacted]"


# ---------- Pagination, error paths ----------

def test_lambda_listing_follows_every_page(stubbers):
    # Two pages of functions. Only the first page used to be read, so the second page went missing.
    stubbers["ec2"].add_response("describe_vpcs", {"Vpcs": []})
    stubbers["ec2"].add_response("describe_subnets", {"Subnets": []})
    stubbers["ec2"].add_response("describe_instances", {"Reservations": []})
    stubbers["ec2"].add_response("describe_security_groups", {"SecurityGroups": []})
    stubbers["ecr"].add_response("describe_repositories", {"repositories": []})
    stubbers["lambda"].add_response("list_functions", {
        "Functions": [{"FunctionName": "fn-page-1", "Runtime": "python3.12", "MemorySize": 128}],
        "NextMarker": "page-2",
    })
    stubbers["lambda"].add_response("list_functions", {
        "Functions": [{"FunctionName": "fn-page-2", "Runtime": "python3.12", "MemorySize": 256}],
    })
    stubbers["apigw"].add_response("get_apis", {"Items": []})
    stubbers["tagging"].add_response("get_resources", {"ResourceTagMappingList": []})
    stubbers["s3"].add_response("list_buckets", {"Buckets": [], "Owner": {"ID": "owner-id"}})
    stubbers["tagging"].add_response("get_resources", {"ResourceTagMappingList": []})
    stubbers["iam"].add_response("list_roles", {"Roles": [], "IsTruncated": False})
    stubbers["logs"].add_response("describe_log_groups", {"logGroups": []})

    body = body_of(handler.handler(event(), None))
    names = sorted(r["name"] for r in body["resources"] if r["type"] == "lambda")
    assert names == ["fn-page-1", "fn-page-2"]
    assert body["counts"]["lambda"] == 2


def test_aws_failure_on_inventory_returns_502(stubbers):
    stubbers["ec2"].add_client_error("describe_vpcs", service_error_code="UnauthorizedOperation",
                                     service_message="denied", http_status_code=403)
    response = handler.handler(event(), None)
    assert response["statusCode"] == 502
    assert body_of(response) == {"error": "AWS query failed: UnauthorizedOperation"}


def test_report_read_error_other_than_missing_returns_502(stubbers):
    stubbers["s3"].add_client_error("get_object", service_error_code="AccessDenied",
                                    service_message="denied", http_status_code=403)
    response = handler.handler(event(path="/ansible"), None)
    assert response["statusCode"] == 502
    assert body_of(response) == {"error": "report read failed: AccessDenied"}
