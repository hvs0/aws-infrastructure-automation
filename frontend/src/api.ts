export type ResourceType = "vpc" | "subnet" | "ec2" | "security-group" | "ecr" | "lambda" | "http-api";

export interface Resource {
  type: ResourceType;
  id: string;
  name: string;
  detail: string;
  state: string;
  vpcId?: string;
  subnetId?: string;
  securityGroupIds?: string[];
  managedByTerraform: boolean | null;
  isDefault?: boolean;
}

export interface Inventory {
  region: string;
  generatedAt: string;
  projectTag: string;
  counts: Record<string, number>;
  terraform: { managed: number; unmanaged: number; unknown: number; coverage: number };
  resources: Resource[];
}

export const API_BASE: string = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function fetchInventory(signal?: AbortSignal): Promise<Inventory> {
  if (!API_BASE) {
    throw new ApiError("VITE_API_URL is not set for this build", 0);
  }
  const res = await fetch(`${API_BASE.replace(/\/$/, "")}/inventory`, { signal });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(body.error ?? `Request failed with HTTP ${res.status}`, res.status);
  }
  return body as Inventory;
}

