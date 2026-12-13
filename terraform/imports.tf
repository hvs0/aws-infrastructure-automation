# The ECR repository was created before Terraform was introduced. Adopt it instead of recreating it.
import {
  to = aws_ecr_repository.orders
  id = "orders-api"
}
