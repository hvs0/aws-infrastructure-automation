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
  /** true = tagged ManagedBy=terraform, false = tagged otherwise, null = this type is not checked for tags. */
  managedByTerraform: boolean | null;
  isDefault?: boolean;
}

export interface S3Bucket {
  name: string;
  region: string;
  createdAt: string;
  publicAccessBlock: "blocked" | "partially_blocked" | "not_configured" | string;
  versioning: "Enabled" | "Suspended" | "Disabled" | string;
  managedByTerraform: boolean;
}

export interface IamRole {
  name: string;
  arn: string;
  createdAt: string;
  attachedPolicies: string[];
  managedByTerraform: boolean;
}

export interface LogGroup {
  name: string;
  /** Absent when the group never expires. */
  retentionDays?: number;
  storedBytes: number;
}

export interface Inventory {
  region: string;
  generatedAt: string;
  projectTag: string;
  counts: Record<string, number>;
  terraform: { managed: number; unmanaged: number; unknown: number; coverage: number };
  resources: Resource[];
  /** Added in schema 2. Undefined means the API did not report this section. */
  s3Buckets?: S3Bucket[];
  iamRoles?: IamRole[];
  logGroups?: LogGroup[];
  /** Section name to AWS error code, for sections that failed while the rest of the response succeeded. */
  sectionErrors?: Record<string, string>;
}

export const API_BASE: string = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(path: string): never {
  throw new ApiError(`Unexpected response shape at ${path}`, 200);
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path);
  return value;
}

function expectNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) fail(path);
  return value;
}

function expectArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path);
  return value;
}

function expectObject(value: unknown, path: string): Json {
  if (!isObject(value)) fail(path);
  return value;
}

function parseResource(raw: unknown, path: string): Resource {
  const r = expectObject(raw, path);
  const m = r.managedByTerraform;
  if (m !== true && m !== false && m !== null) fail(`${path}.managedByTerraform`);
  return {
    type: expectString(r.type, `${path}.type`) as ResourceType,
    id: expectString(r.id, `${path}.id`),
    name: expectString(r.name, `${path}.name`),
    detail: expectString(r.detail, `${path}.detail`),
    state: expectString(r.state, `${path}.state`),
    vpcId: typeof r.vpcId === "string" ? r.vpcId : undefined,
    subnetId: typeof r.subnetId === "string" ? r.subnetId : undefined,
    securityGroupIds: Array.isArray(r.securityGroupIds) ? (r.securityGroupIds as string[]) : undefined,
    managedByTerraform: m,
    isDefault: typeof r.isDefault === "boolean" ? r.isDefault : undefined,
  };
}

function parseS3(raw: unknown, path: string): S3Bucket {
  const b = expectObject(raw, path);
  return {
    name: expectString(b.name, `${path}.name`),
    region: expectString(b.region, `${path}.region`),
    createdAt: expectString(b.createdAt, `${path}.createdAt`),
    publicAccessBlock: expectString(b.publicAccessBlock, `${path}.publicAccessBlock`),
    versioning: expectString(b.versioning, `${path}.versioning`),
    managedByTerraform: b.managedByTerraform === true,
  };
}

function parseRole(raw: unknown, path: string): IamRole {
  const r = expectObject(raw, path);
  return {
    name: expectString(r.name, `${path}.name`),
    arn: expectString(r.arn, `${path}.arn`),
    createdAt: expectString(r.createdAt, `${path}.createdAt`),
    attachedPolicies: expectArray(r.attachedPolicies, `${path}.attachedPolicies`).map((p, i) =>
      expectString(p, `${path}.attachedPolicies[${i}]`),
    ),
    managedByTerraform: r.managedByTerraform === true,
  };
}

function parseLogGroup(raw: unknown, path: string): LogGroup {
  const g = expectObject(raw, path);
  return {
    name: expectString(g.name, `${path}.name`),
    retentionDays: g.retentionDays === undefined ? undefined : expectNumber(g.retentionDays, `${path}.retentionDays`),
    storedBytes: expectNumber(g.storedBytes, `${path}.storedBytes`),
  };
}

/**
 * Validates the /inventory body. Anything that does not match is an error, never rendered as data.
 * Optional sections stay undefined when absent, so the UI can say "not reported" instead of showing zero.
 */
export function parseInventory(body: unknown): Inventory {
  const b = expectObject(body, "$");
  const terraform = expectObject(b.terraform, "$.terraform");
  const counts = expectObject(b.counts, "$.counts");
  for (const [type, count] of Object.entries(counts)) expectNumber(count, `$.counts.${type}`);

  const inventory: Inventory = {
    region: expectString(b.region, "$.region"),
    generatedAt: expectString(b.generatedAt, "$.generatedAt"),
    projectTag: expectString(b.projectTag, "$.projectTag"),
    counts: counts as Record<string, number>,
    terraform: {
      managed: expectNumber(terraform.managed, "$.terraform.managed"),
      unmanaged: expectNumber(terraform.unmanaged, "$.terraform.unmanaged"),
      unknown: expectNumber(terraform.unknown, "$.terraform.unknown"),
      coverage: expectNumber(terraform.coverage, "$.terraform.coverage"),
    },
    resources: expectArray(b.resources, "$.resources").map((r, i) => parseResource(r, `$.resources[${i}]`)),
  };

  if (b.s3Buckets !== undefined) {
    inventory.s3Buckets = expectArray(b.s3Buckets, "$.s3Buckets").map((r, i) => parseS3(r, `$.s3Buckets[${i}]`));
  }
  if (b.iamRoles !== undefined) {
    inventory.iamRoles = expectArray(b.iamRoles, "$.iamRoles").map((r, i) => parseRole(r, `$.iamRoles[${i}]`));
  }
  if (b.logGroups !== undefined) {
    inventory.logGroups = expectArray(b.logGroups, "$.logGroups").map((r, i) => parseLogGroup(r, `$.logGroups[${i}]`));
  }
  if (b.sectionErrors !== undefined) {
    const errors = expectObject(b.sectionErrors, "$.sectionErrors");
    for (const [section, code] of Object.entries(errors)) expectString(code, `$.sectionErrors.${section}`);
    inventory.sectionErrors = errors as Record<string, string>;
  }
  return inventory;
}

export async function fetchInventory(signal?: AbortSignal): Promise<Inventory> {
  if (!API_BASE) {
    throw new ApiError("VITE_API_URL is not set for this build", 0);
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE.replace(/\/$/, "")}/inventory`, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("Could not reach the inventory API", 0);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const message = isObject(body) && typeof body.error === "string" ? body.error : `Request failed with HTTP ${res.status}`;
    throw new ApiError(message, res.status);
  }
  return parseInventory(body);
}
