import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import type { Inventory } from "./api";

const sample: Inventory = {
  region: "ap-southeast-1",
  generatedAt: "2026-12-13T12:00:00Z",
  projectTag: "aws-infrastructure-automation",
  counts: { vpc: 1, subnet: 1, ec2: 1, "security-group": 1 },
  terraform: { managed: 3, unmanaged: 1, unknown: 0, coverage: 0.75 },
  resources: [
    { type: "vpc", id: "vpc-1", name: "orders-platform-vpc", detail: "10.20.0.0/16", state: "available", managedByTerraform: true },
    { type: "subnet", id: "subnet-1", name: "public-a", detail: "10.20.1.0/24 in ap-southeast-1a", state: "available", vpcId: "vpc-1", managedByTerraform: true },
    { type: "ec2", id: "i-1", name: "app", detail: "t3.micro, public IP 1.2.3.4", state: "running", vpcId: "vpc-1", subnetId: "subnet-1", managedByTerraform: true },
    { type: "security-group", id: "sg-1", name: "legacy-sg", detail: "1 ingress rules, 1 egress rules", state: "active", vpcId: "vpc-1", managedByTerraform: false },
  ],
};

function renderApp(path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockFetch(impl: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(impl));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AWS dashboard states", () => {
  it("shows a loading state before data arrives", () => {
    mockFetch(() => new Promise(() => {}));
    renderApp();
    expect(screen.getByRole("status")).toHaveTextContent(/loading/i);
  });

  it("shows an error with a retry button when the API fails", async () => {
    mockFetch(() => Promise.resolve(new Response(JSON.stringify({ error: "AWS query failed: AccessDenied" }), { status: 502 })));
    renderApp();
    expect(await screen.findByRole("alert")).toHaveTextContent("AWS query failed: AccessDenied");
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("retries after an error and recovers", async () => {
    let calls = 0;
    mockFetch(() => {
      calls += 1;
      return Promise.resolve(
        calls === 1
          ? new Response(JSON.stringify({ error: "temporary" }), { status: 500 })
          : new Response(JSON.stringify(sample), { status: 200 }),
      );
    });
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Total resources")).toBeInTheDocument();
  });

  it("shows an empty state when the account has no resources", async () => {
    mockFetch(() => Promise.resolve(new Response(JSON.stringify({ ...sample, counts: {}, resources: [] }), { status: 200 })));
    renderApp("/inventory");
    expect(await screen.findByText(/no resources to list/i)).toBeInTheDocument();
  });
});

describe("AWS dashboard data", () => {
  beforeEach(() => {
    mockFetch(() => Promise.resolve(new Response(JSON.stringify(sample), { status: 200 })));
  });

  it("shows Terraform coverage from the API, not a hardcoded value", async () => {
    renderApp("/");
    expect(await screen.findByText("75%")).toBeInTheDocument();
  });

  it("filters inventory by Terraform management", async () => {
    renderApp("/inventory");
    await screen.findByText("Showing 4 of 4 resources");
    fireEvent.change(screen.getByLabelText("Terraform"), { target: { value: "unmanaged" } });
    expect(screen.getByText("Showing 1 of 4 resources")).toBeInTheDocument();
    expect(screen.getByText("legacy-sg")).toBeInTheDocument();
  });

  it("filters inventory by type and search text", async () => {
    renderApp("/inventory");
    await screen.findByText("Showing 4 of 4 resources");
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "ec2" } });
    expect(screen.getByText("Showing 1 of 4 resources")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nomatch" } });
    expect(screen.getByText("No resources match these filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    expect(screen.getByText("Showing 4 of 4 resources")).toBeInTheDocument();
  });

  it("lists unmanaged resources on the Terraform status page", async () => {
    renderApp("/terraform");
    const list = await screen.findByRole("list");
    expect(within(list).getByText("legacy-sg")).toBeInTheDocument();
  });

  it("draws the VPC and its subnet on the architecture page", async () => {
    renderApp("/architecture");
    const diagram = await screen.findByRole("img", { name: /network architecture/i });
    expect(within(diagram).getByText("orders-platform-vpc")).toBeInTheDocument();
    expect(within(diagram).getByText("public-a")).toBeInTheDocument();
    expect(within(diagram).getByText("app")).toBeInTheDocument();
  });
});

describe("AWS dashboard failure and section states", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows an error when the response is not valid JSON", async () => {
    mockFetch(() => Promise.resolve(new Response("<html>gateway</html>", { status: 200 })));
    renderApp();
    expect(await screen.findByRole("alert")).toHaveTextContent(/unexpected response shape/i);
  });

  it("shows an error when the network request fails", async () => {
    mockFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    renderApp();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the inventory API");
  });

  it("reports a failed section without hiding the rest of the inventory", async () => {
    mockFetch(() => Promise.resolve(new Response(JSON.stringify({
      ...sample,
      s3Buckets: [],
      iamRoles: [],
      logGroups: [],
      sectionErrors: { s3Buckets: "AccessDenied" },
    }), { status: 200 })));
    renderApp("/inventory");
    expect(await screen.findByText("Some data could not be read")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("S3 buckets: AccessDenied");
    expect(screen.getByText("Showing 4 of 4 resources")).toBeInTheDocument();
  });

  it("says a section was not reported rather than showing zero", async () => {
    mockFetch(() => Promise.resolve(new Response(JSON.stringify(sample), { status: 200 })));
    renderApp("/inventory");
    await screen.findByText("Showing 4 of 4 resources");
    expect(screen.getAllByText("Not reported by the API.")).toHaveLength(3);
  });

  it("renders storage, IAM and log rows from the API", async () => {
    mockFetch(() => Promise.resolve(new Response(JSON.stringify({
      ...sample,
      s3Buckets: [{ name: "orders-platform-dashboard-1", region: "ap-southeast-1", createdAt: "2026-01-01T00:00:00Z", publicAccessBlock: "blocked", versioning: "Enabled", managedByTerraform: true }],
      iamRoles: [{ name: "orders-platform-ec2-app", arn: "arn:aws:iam::1:role/orders-platform-ec2-app", createdAt: "2026-01-01T00:00:00Z", attachedPolicies: ["AmazonEC2ContainerRegistryReadOnly"], managedByTerraform: true }],
      logGroups: [{ name: "/aws/lambda/orders-platform-inventory", retentionDays: 365, storedBytes: 2048 }],
    }), { status: 200 })));
    renderApp("/inventory");
    expect(await screen.findByText("orders-platform-dashboard-1")).toBeInTheDocument();
    expect(screen.getByText("AmazonEC2ContainerRegistryReadOnly")).toBeInTheDocument();
    expect(screen.getByText("365 days")).toBeInTheDocument();
  });

  it("draws every instance in a subnet at its own position", async () => {
    const two = {
      ...sample,
      resources: [
        ...sample.resources,
        { type: "ec2", id: "i-2", name: "worker", detail: "t3.micro", state: "running", vpcId: "vpc-1", subnetId: "subnet-1", managedByTerraform: true },
      ],
    };
    mockFetch(() => Promise.resolve(new Response(JSON.stringify(two), { status: 200 })));
    renderApp("/architecture");
    const diagram = await screen.findByRole("img", { name: /network architecture/i });
    const app = within(diagram).getByText("app").closest("g")!;
    const worker = within(diagram).getByText("worker").closest("g")!;
    expect(app.getAttribute("transform")).not.toEqual(worker.getAttribute("transform"));
  });
});

