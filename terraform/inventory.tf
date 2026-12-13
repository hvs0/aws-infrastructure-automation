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

# Least privilege: describe and list only. No write, no secret reads.
data "aws_iam_policy_document" "inventory_read" {
  statement {
    sid    = "ReadInventory"
    effect = "Allow"
    actions = [
      "ec2:DescribeVpcs",
      "ec2:DescribeSubnets",
      "ec2:DescribeInstances",
      "ec2:DescribeSecurityGroups",
      "ecr:DescribeRepositories",
      "lambda:ListFunctions",
      "apigateway:GET",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "inventory_read" {
  name   = "inventory-read-only"
  role   = aws_iam_role.inventory.id
  policy = data.aws_iam_policy_document.inventory_read.json
}

data "archive_file" "inventory" {
  type        = "zip"
  source_file = "${path.module}/../inventory-api/handler.py"
  output_path = "${path.module}/build/inventory.zip"
}

resource "aws_cloudwatch_log_group" "inventory" {
  #checkov:skip=CKV_AWS_158:Log group uses default CloudWatch encryption. A KMS key adds monthly cost outside the free tier
  name              = "/aws/lambda/${var.name}-inventory"
  retention_in_days = 14
}

resource "aws_lambda_function" "inventory" {
  function_name    = "${var.name}-inventory"
  role             = aws_iam_role.inventory.arn
  runtime          = "python3.12"
  handler          = "handler.handler"
  filename         = data.archive_file.inventory.output_path
  source_code_hash = data.archive_file.inventory.output_base64sha256
  memory_size      = 256
  timeout          = 15

  environment {
    variables = {
      PROJECT_TAG = "aws-infrastructure-automation"
    }
  }

  depends_on = [aws_cloudwatch_log_group.inventory, aws_iam_role_policy_attachment.inventory_logs]
}

# Public, read-only endpoint for the dashboard. The handler rejects non-GET methods.
resource "aws_lambda_function_url" "inventory" {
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
  bucket        = "${var.name}-dashboard-${data.aws_caller_identity.current.account_id}"
  force_destroy = true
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

resource "aws_cloudfront_distribution" "dashboard" {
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
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"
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
  statement_id  = "AllowPublicInvokeForUrl"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.inventory.function_name
  principal     = "*"
}
