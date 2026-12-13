import { NavLink, Route, Routes } from "react-router-dom";
import { useInventory } from "./hooks";
import Overview from "./pages/Overview";
import Inventory from "./pages/Inventory";
import Architecture from "./pages/Architecture";
import Terraform from "./pages/Terraform";

export default function App() {
  const inventory = useInventory();
  const generated = inventory.data?.generatedAt;

  return (
    <div className="shell">
      <header className="topbar">
        <div>
          <h1>AWS Infrastructure Dashboard</h1>
          <p className="muted">
            Read-only view of live AWS resources
            {inventory.data ? ` in ${inventory.data.region}` : ""}
          </p>
        </div>
        <div className="topbar-right">
          <span className="muted small">
            {generated ? `Updated ${new Date(generated).toLocaleTimeString()}` : inventory.isLoading ? "Loading..." : ""}
          </span>
          <button className="btn" onClick={() => inventory.refetch()} disabled={inventory.isFetching}>
            {inventory.isFetching ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </header>

      <nav className="tabs" aria-label="Dashboard sections">
        <NavLink to="/" end>Overview</NavLink>
        <NavLink to="/inventory">Inventory</NavLink>
        <NavLink to="/architecture">Architecture</NavLink>
        <NavLink to="/terraform">Terraform status</NavLink>
      </nav>

      <main>
        <Routes>
          <Route path="/" element={<Overview query={inventory} />} />
          <Route path="/inventory" element={<Inventory query={inventory} />} />
          <Route path="/architecture" element={<Architecture query={inventory} />} />
          <Route path="/terraform" element={<Terraform query={inventory} />} />
        </Routes>
      </main>

      <footer className="footer muted small">
        Data comes from a read-only Lambda API (Describe and List calls only). No credentials are exposed in this page.
      </footer>
    </div>
  );
}
