terraform {
  required_version = ">= 1.0"
}

variable "environment" {
  type    = string
  default = "production"
}

output "environment" {
  value = var.environment
}
