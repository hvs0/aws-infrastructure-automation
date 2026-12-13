import type { Inventory } from "../api";

const SECTION_LABELS: Record<string, string> = {
  s3Buckets: "S3 buckets",
  iamRoles: "IAM roles",
  logGroups: "CloudWatch log groups",
};

// Shown when the API could not read a section. The rest of the page still uses the other sections.
export function SectionErrors({ errors }: { errors?: Record<string, string> }) {
  const entries = Object.entries(errors ?? {});
  if (entries.length === 0) return null;
  return (
    <div className="state error" role="alert">
      <h2>Some data could not be read</h2>
      <ul className="list">
        {entries.map(([section, code]) => (
          <li key={section}>{SECTION_LABELS[section] ?? section}: <code>{code}</code></li>
        ))}
      </ul>
    </div>
  );
}

// Storage, IAM and log data from the API. A section the API did not return is labelled as not reported,
// so it is never confused with a section that was read and found empty.
export default function Supporting({ data }: { data: Inventory }) {
  return (
    <section aria-label="Storage, IAM and logs">
      <SectionErrors errors={data.sectionErrors} />

      <h2>S3 buckets</h2>
      {data.s3Buckets === undefined ? (
        <p className="muted">Not reported by the API.</p>
      ) : data.s3Buckets.length === 0 ? (
        <p className="muted">No buckets matched this project's name prefix or Terraform tag.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Region</th><th>Public access block</th><th>Versioning</th><th>Terraform</th></tr></thead>
            <tbody>
              {data.s3Buckets.map((b) => (
                <tr key={b.name}>
                  <td><code>{b.name}</code></td>
                  <td>{b.region}</td>
                  <td>{b.publicAccessBlock.replace(/_/g, " ")}</td>
                  <td>{b.versioning}</td>
                  <td>{b.managedByTerraform ? <span className="pill ok">managed</span> : <span className="pill warn">not managed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>IAM roles</h2>
      {data.iamRoles === undefined ? (
        <p className="muted">Not reported by the API.</p>
      ) : data.iamRoles.length === 0 ? (
        <p className="muted">No roles matched this project's name prefix or Terraform tag.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Attached policies</th><th>Terraform</th></tr></thead>
            <tbody>
              {data.iamRoles.map((r) => (
                <tr key={r.arn}>
                  <td><code>{r.name}</code></td>
                  <td>{r.attachedPolicies.length > 0 ? r.attachedPolicies.join(", ") : "none"}</td>
                  <td>{r.managedByTerraform ? <span className="pill ok">managed</span> : <span className="pill warn">not managed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Log groups</h2>
      {data.logGroups === undefined ? (
        <p className="muted">Not reported by the API.</p>
      ) : data.logGroups.length === 0 ? (
        <p className="muted">No log groups matched this project's name prefix.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Retention</th><th>Stored bytes</th></tr></thead>
            <tbody>
              {data.logGroups.map((g) => (
                <tr key={g.name}>
                  <td><code>{g.name}</code></td>
                  <td>{g.retentionDays === undefined ? "Never expires" : `${g.retentionDays} days`}</td>
                  <td>{g.storedBytes.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
