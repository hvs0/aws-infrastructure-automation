output "instance_id" {
  value = aws_instance.app.id
}

output "public_ip" {
  value = aws_instance.app.public_ip
}

output "api_url" {
  description = "Public URL of orders-api running on the EC2 instance (after Ansible has run)"
  value       = "http://${aws_instance.app.public_ip}/healthz"
}

output "ssh_command" {
  value = "ssh -i ${var.ssh_key_path} ubuntu@${aws_instance.app.public_ip}"
}

output "ecr_repository_url" {
  value = aws_ecr_repository.orders.repository_url
}

output "vpc_id" {
  value = aws_vpc.main.id
}
