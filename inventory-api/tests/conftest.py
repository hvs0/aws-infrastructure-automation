import os
import sys

# Dummy credentials and region so botocore can sign requests. Stubber never sends them anywhere.
os.environ.setdefault("AWS_ACCESS_KEY_ID", "testing")
os.environ.setdefault("AWS_SECRET_ACCESS_KEY", "testing")
os.environ.setdefault("AWS_REGION", "ap-southeast-1")
os.environ.setdefault("RESOURCE_PREFIX", "orders-platform")
os.environ.setdefault("REPORTS_BUCKET", "orders-platform-reports-111111111111")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import pytest  # noqa: E402
from botocore.stub import Stubber  # noqa: E402

import handler  # noqa: E402


@pytest.fixture
def stubbers():
    """One Stubber per boto3 client used by the handler. Each test queues the responses it needs."""
    clients = {
        "ec2": handler.ec2,
        "ecr": handler.ecr,
        "lambda": handler.lambda_client,
        "apigw": handler.apigw,
        "s3": handler.s3,
        "iam": handler.iam,
        "logs": handler.logs,
        "tagging": handler.tagging,
    }
    active = {name: Stubber(client) for name, client in clients.items()}
    for s in active.values():
        s.activate()
    yield active
    for s in active.values():
        s.deactivate()
