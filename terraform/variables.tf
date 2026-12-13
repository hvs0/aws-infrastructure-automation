variable "region" {
  description = "AWS region (Singapore, next to the Neon database)"
  type        = string
  default     = "ap-southeast-1"
}

variable "name" {
  description = "Name prefix for all resources"
  type        = string
  default     = "orders-platform"
}

variable "admin_cidr" {
  description = "CIDR allowed to SSH to the instance, e.g. 203.0.113.10/32. Keep this in terraform.tfvars (not committed)."
  type        = string
}

variable "instance_type" {
  description = "EC2 instance type (t3.micro is free-tier eligible)"
  type        = string
  default     = "t3.micro"
}

variable "ssh_key_path" {
  description = "Where the generated private key is written on this machine. Never committed."
  type        = string
  default     = "~/.ssh/orders-platform.pem"
}

variable "ecr_repository_name" {
  description = "ECR repository that holds the orders-api image (imported into Terraform)"
  type        = string
  default     = "orders-api"
}
