# ---------- Read-only inventory API (Lambda + function URL) ----------

data "aws_iam_policy_document" "inventory_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "inventory" {
  name               = "${var.name}-inventory-readonly"
  assume_role_policy = data.aws_iam_policy_document.inventory_trust.json
}

resource "aws_iam_role_policy_attachment" "inventory_logs" {
  role       = aws_iam_role.inventory.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# X-Ray tracing needs write access to the X-Ray API.
resource "aws_iam_role_policy_attachment" "inventory_xray" {
  role       = aws_iam_role.inventory.name
  policy_arn = "arn:aws:iam::aws:policy/AWSXrayWriteOnlyAccess"
}

# Least privilege: describe and list only. No write, no secret reads.
resource "aws_iam_role_policy" "inventory_read" {
  #checkov:skip=CKV_AWS_356:AWS Describe and List APIs do not support resource-level permissions, so "*" is required for these read-only actions
  #checkov:skip=CKV_AWS_355:Same read-only Describe and List actions as CKV_AWS_356. Resource-level permissions are not supported for these APIs
  name = "inventory-read-only"
  role = aws_iam_role.inventory.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ReadInventory"
        Effect = "Allow"
        Action = [
          "ec2:DescribeVpcs",
          "ec2:DescribeSubnets",
          "ec2:DescribeInstances",
          "ec2:DescribeSecurityGroups",
          "ecr:DescribeRepositories",
          "lambda:ListFunctions",
          "apigateway:GET",
          "s3:ListAllMyBuckets",
          "s3:GetBucketLocation",
          "s3:GetBucketPublicAccessBlock",
          "s3:GetBucketVersioning",
          "iam:ListRoles",
          "iam:ListAttachedRolePolicies",
          "tag:GetResources",
          "logs:DescribeLogGroups",
        ]
        Resource = "*"
      },
      {
        # Read-only access to the two report prefixes written by Ansible and Terraform. Nothing else in the bucket.
        Sid    = "ReadReportPrefixes"
        Effect = "Allow"
        Action = ["s3:GetObject"]
        Resource = [
          "${aws_s3_bucket.reports.arn}/ansible/*",
          "${aws_s3_bucket.reports.arn}/terraform/*",
        ]
      },
      {
        # Without ListBucket, S3 answers a missing key with AccessDenied. This lets a missing report return NoSuchKey.
        Sid      = "ListReportPrefixes"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.reports.arn
        Condition = {
          StringLike = {
            "s3:prefix" = ["ansible/*", "terraform/*"]
          }
        }
      },
      {
        # Failed invocations go to the dead-letter queue, and nothing else.
        Sid      = "SendToDeadLetterQueue"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.inventory_dlq.arn
      },
    ]
  })
}

# Private bucket for run records (Ansible) and plan summaries (Terraform). Not behind CloudFront.
resource "aws_s3_bucket" "reports" {
  #checkov:skip=CKV_AWS_18:Access logging needs a second bucket and adds storage and request cost. Objects are small JSON reports
  #checkov:skip=CKV_AWS_144:Cross-region replication is not needed for small JSON report objects
  #checkov:skip=CKV_AWS_145:Customer KMS key costs money outside the free tier. Bucket uses AES256 server-side encryption
  #checkov:skip=CKV2_AWS_62:No event consumers. The inventory Lambda reads objects on demand
  bucket = "${var.name}-reports-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "reports" {
  bucket                  = aws_s3_bucket.reports.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "reports" {
  bucket = aws_s3_bucket.reports.id

  rule {
    id     = "expire-reports-90-days"
    status = "Enabled"

    filter {}

    expiration {
      days = 90
    }

    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

resource "aws_s3_bucket_versioning" "reports" {
  bucket = aws_s3_bucket.reports.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "reports" {
  bucket = aws_s3_bucket.reports.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Dead-letter queue for failed invocations (free tier covers SQS requests).
resource "aws_sqs_queue" "inventory_dlq" {
  #checkov:skip=CKV_AWS_27:Queue holds only failed-invocation events with no sensitive data. SSE-SQS is not used to keep the free-tier setup simple
  name                      = "${var.name}-inventory-dlq"
  message_retention_seconds = 1209600
}

data "archive_file" "inventory" {
  type        = "zip"
  source_file = "${path.module}/../inventory-api/handler.py"
  output_path = "${path.module}/build/inventory.zip"
}

resource "aws_cloudwatch_log_group" "inventory" {
  #checkov:skip=CKV_AWS_158:Log group uses default CloudWatch encryption. A KMS key adds monthly cost outside the free tier
  name              = "/aws/lambda/${var.name}-inventory"
  retention_in_days = 365
}

resource "aws_lambda_function" "inventory" {
  #checkov:skip=CKV_AWS_115:Account concurrency limit is 10. Reserving concurrency would leave fewer than the minimum unreserved executions, so AWS rejects it
  #checkov:skip=CKV_AWS_117:Read-only API that calls only AWS control-plane endpoints. A VPC needs a NAT gateway for those calls, which costs money outside the free tier
  #checkov:skip=CKV_AWS_272:Code signing needs a signing profile and adds cost. The code is built from this repo and deployed by Terraform
  #checkov:skip=CKV_AWS_173:Only a non-sensitive project tag is stored in environment variables. Default AWS-managed encryption applies, and a customer KMS key adds monthly cost
  function_name    = "${var.name}-inventory"
  role             = aws_iam_role.inventory.arn
  runtime          = "python3.12"
  handler          = "handler.handler"
  filename         = data.archive_file.inventory.output_path
  source_code_hash = data.archive_file.inventory.output_base64sha256
  memory_size      = 256
  timeout          = 20

  tracing_config {
    mode = "Active"
  }

  dead_letter_config {
    target_arn = aws_sqs_queue.inventory_dlq.arn
  }

  environment {
    variables = {
      PROJECT_TAG     = "aws-infrastructure-automation"
      RESOURCE_PREFIX = var.name
      REPORTS_BUCKET  = aws_s3_bucket.reports.id
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.inventory,
    aws_iam_role_policy_attachment.inventory_logs,
    aws_iam_role_policy_attachment.inventory_xray,
    aws_iam_role_policy.inventory_read,
  ]
}

# Public, read-only endpoint for the dashboard. The handler rejects non-GET methods.
resource "aws_lambda_function_url" "inventory" {
  #checkov:skip=CKV_AWS_258:Public read-only endpoint by design. Dashboard visitors have no login, and the handler accepts only GET
  function_name      = aws_lambda_function.inventory.function_name
  authorization_type = "NONE"

  cors {
    allow_origins = ["*"]
    allow_methods = ["GET"]
    allow_headers = ["content-type"]
    max_age       = 300
  }
}

# ---------- Dashboard hosting (private S3 origin behind CloudFront, HTTPS) ----------

resource "aws_s3_bucket" "dashboard" {
  #checkov:skip=CKV_AWS_18:Access logging needs a second bucket and adds storage and request cost. Hosting is public static content only
  #checkov:skip=CKV_AWS_144:Cross-region replication for a static demo site costs extra storage and transfer. Site is rebuilt from the repo
  #checkov:skip=CKV_AWS_145:Customer KMS key costs about $1 per month, outside the free tier. Bucket uses AES256 server-side encryption
  #checkov:skip=CKV2_AWS_62:No downstream consumers. Bucket holds static build output only
  bucket        = "${var.name}-dashboard-${data.aws_caller_identity.current.account_id}"
  force_destroy = true
}

resource "aws_s3_bucket_versioning" "dashboard" {
  bucket = aws_s3_bucket.dashboard.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "dashboard" {
  bucket = aws_s3_bucket.dashboard.id

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.dashboard]
}

resource "aws_s3_bucket_public_access_block" "dashboard" {
  bucket                  = aws_s3_bucket.dashboard.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "dashboard" {
  bucket = aws_s3_bucket.dashboard.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "dashboard" {
  name                              = "${var.name}-dashboard-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Security headers on every response: HSTS, nosniff, frame and referrer policies.
resource "aws_cloudfront_response_headers_policy" "dashboard" {
  name = "${var.name}-dashboard-security-headers"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = true
      preload                    = true
      override                   = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
}

resource "aws_cloudfront_distribution" "dashboard" {
  #checkov:skip=CKV2_AWS_42:No custom domain or ACM certificate is configured. The default *.cloudfront.net HTTPS certificate is used
  #checkov:skip=CKV_AWS_174:Default CloudFront certificate supports only TLSv1 for viewers. TLS 1.2 enforcement needs a custom domain and ACM certificate
  #checkov:skip=CKV_AWS_310:Single S3 origin for static content. Origin failover needs a second origin and adds cost
  #checkov:skip=CKV_AWS_68:AWS WAF costs a monthly fee per web ACL and per rule, outside the free tier. Dashboard is read-only static content
  #checkov:skip=CKV2_AWS_47:AWS WAF costs a monthly fee, outside the free tier. Dashboard is read-only static content
  #checkov:skip=CKV_AWS_86:CloudFront access logs need an S3 bucket and add storage cost
  #checkov:skip=CKV_AWS_374:Geo restriction is not needed for a public portfolio demo
  enabled             = true
  default_root_object = "index.html"
  price_class         = "PriceClass_200"
  comment             = "${var.name} dashboard"

  origin {
    domain_name              = aws_s3_bucket.dashboard.bucket_regional_domain_name
    origin_id                = "dashboard-s3"
    origin_access_control_id = aws_cloudfront_origin_access_control.dashboard.id
  }

  default_cache_behavior {
    target_origin_id       = "dashboard-s3"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    # AWS managed "CachingOptimized" policy
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.dashboard.id
  }

  # Single-page app: unknown paths return index.html.
  custom_error_response {
    error_code         = 403
    response_code      = 200
    response_page_path = "/index.html"
  }

  custom_error_response {
    error_code         = 404
    response_code      = 200
    response_page_path = "/index.html"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

data "aws_iam_policy_document" "dashboard_read" {
  statement {
    sid       = "AllowCloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.dashboard.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.dashboard.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "dashboard" {
  bucket = aws_s3_bucket.dashboard.id
  policy = data.aws_iam_policy_document.dashboard_read.json
}

data "aws_caller_identity" "current" {}

output "inventory_api_url" {
  value = aws_lambda_function_url.inventory.function_url
}

output "dashboard_url" {
  value = "https://${aws_cloudfront_distribution.dashboard.domain_name}"
}

output "dashboard_bucket" {
  value = aws_s3_bucket.dashboard.id
}

# Newer Lambda behavior also requires InvokeFunction for anonymous function-URL calls.
resource "aws_lambda_permission" "public_invoke" {
  #checkov:skip=CKV_AWS_301:Intentional. The function URL is a public, read-only GET endpoint for the dashboard. The handler rejects every other method
  statement_id  = "AllowPublicInvokeForUrl"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.inventory.function_name
  principal     = "*"
}
