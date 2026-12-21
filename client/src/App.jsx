import { useEffect, useState } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./api.js";
import Dashboard from "./pages/Dashboard.jsx";
import Start from "./pages/Start.jsx";
import PartyRecords from "./pages/PartyRecords.jsx";
import Companies from "./pages/Companies.jsx";
import CompanySetup from "./pages/CompanySetup.jsx";
import Templates from "./pages/Templates.jsx";
import Library from "./pages/Library.jsx";
import CreateEnvelope from "./pages/CreateEnvelope.jsx";
import EnvelopeDetail from "./pages/EnvelopeDetail.jsx";
import SignRoom from "./pages/SignRoom.jsx";
import DiligenceRoom from "./pages/DiligenceRoom.jsx";
import Login from "./pages/Login.jsx";
import ComplianceCompany from "./pages/ComplianceCompany.jsx";

function isPublicRoom(pathname) {
  return pathname.startsWith("/sign/") || pathname.startsWith("/diligence/");
}

const NAV = [
  {
    label: "Work",
    items: [
      { to: "/contracts", label: "In progress", icon: "progress", current: (path, hash) => path === "/contracts" && hash !== "#completed" || path.startsWith("/envelopes/") },
      { to: "/contracts#completed", label: "Completed", icon: "done", current: (path, hash) => path === "/contracts" && hash === "#completed" },
    ],
  },
  {
    label: "Records",
    items: [
      { to: "/brokers", label: "Brokers", icon: "brokers", current: (path) => path.startsWith("/brokers") || path.startsWith("/companies") || path.startsWith("/entities") },
      { to: "/contractors", label: "Contractors", icon: "people", current: (path) => path.startsWith("/contractors") },
      { to: "/suppliers", label: "Suppliers", icon: "supplier", current: (path) => path.startsWith("/suppliers") },
      { to: "/clients", label: "Clients", icon: "clients", current: (path) => path.startsWith("/clients") },
    ],
  },
  {
    label: "Setup",
    items: [
      { to: "/compliance", label: "Compliance company", icon: "compliance", current: (path) => path.startsWith("/compliance") },
      { to: "/templates", label: "Contract templates", icon: "templates", current: (path) => path.startsWith("/templates") },
    ],
  },
];

function NavIcon({ name }) {
  const paths = {
    home: "M4 11 12 4l8 7v9H4z",
    progress: "M5 7h14M5 12h14M5 17h9",
    done: "M5 12.5 9.2 16.5 19 7",
    brokers: "M4 19V8l8-4 8 4v11M9 19v-6h6v6",
    people: "M12 12a3.2 3.2 0 1 0-3.2-3.2A3.2 3.2 0 0 0 12 12zM6 19.2a6 6 0 0 1 12 0",
    supplier: "M4 9h16v10H4zM8 9V7a4 4 0 0 1 8 0v2",
    clients: "M8.6 11.1a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM15.8 11.4a2.15 2.15 0 1 0 0-4.3 2.15 2.15 0 0 0 0 4.3zM3.8 19a4.9 4.9 0 0 1 9.6 0M13.4 19a4.1 4.1 0 0 1 6.8-2.4",
    compliance: "M12 3.5 5.5 6.2v5.4c0 3.8 2.6 6.5 6.5 7.4 3.9-.9 6.5-3.6 6.5-7.4V6.2z",
    templates: "M7 3.5h7.2L19 8.2V20.5H7zM14 3.5V8.2H19",
  };
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="Contract Builder home">
      <img className="brand-logo" src="/contract-builder-mark.png" alt="" width={64} height={42} />
      <span className="brand-copy">
        <span className="brand-mark">Contract Builder</span>
        <span className="brand-sub">Making Your Life Easier</span>
      </span>
    </Link>
  );
}

function StaffShell({ onSignOut, children }) {
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.hash]);

  const homeCurrent = location.pathname === "/";

  return (
    <div className={`app-shell has-sidebar${open ? " nav-open" : ""}`}>
      <aside className="sidebar">
        <Brand />
        <button
          className="nav-toggle"
          type="button"
          aria-expanded={open}
          aria-controls="app-nav-groups"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Close" : "Menu"}
        </button>
        <nav className="sidebar-groups" id="app-nav-groups" aria-label="Sections">
          <Link className="nav-item" to="/" aria-current={homeCurrent ? "page" : undefined}>
            <NavIcon name="home" />
            Home
          </Link>
          {NAV.map((group) => (
            <div key={group.label}>
              <div className="nav-label">{group.label}</div>
              {group.items.map((item) => {
                const active = item.current(location.pathname, location.hash);
                return (
                  <Link key={item.label} className="nav-item" to={item.to} aria-current={active ? "page" : undefined}>
                    <NavIcon name={item.icon} />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <button className="btn secondary sidebar-signout" type="button" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        <div className="main-column">{children}</div>
      </main>
    </div>
  );
}

export default function App() {
  const location = useLocation();
  const publicRoom = isPublicRoom(location.pathname);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onSignedOut = () => setUser(null);
    window.addEventListener("attest-signed-out", onSignedOut);
    return () => window.removeEventListener("attest-signed-out", onSignedOut);
  }, []);

  useEffect(() => {
    if (publicRoom) {
      setReady(true);
      return undefined;
    }
    let alive = true;
    api
      .me()
      .then((data) => {
        if (alive) setUser(data.user);
      })
      .catch(() => {
        if (alive) setUser(null);
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, [publicRoom]);

  async function signOut() {
    await api.logout();
    setUser(null);
  }

  const staffRoutes = (
    <Routes>
      <Route path="/" element={<Start />} />
      <Route path="/contracts" element={<Dashboard />} />
      <Route path="/companies" element={<Companies />} />
      <Route path="/companies/:id" element={<CompanySetup />} />
      <Route path="/compliance" element={<ComplianceCompany />} />
      <Route path="/brokers" element={<Companies />} />
      <Route path="/brokers/:id" element={<CompanySetup />} />
      <Route path="/entities" element={<Companies />} />
      <Route path="/contractors" element={<PartyRecords kind="contractor" />} />
      <Route path="/contractors/:id" element={<PartyRecords kind="contractor" />} />
      <Route path="/suppliers" element={<PartyRecords kind="supplier" />} />
      <Route path="/suppliers/:id" element={<PartyRecords kind="supplier" />} />
      <Route path="/clients" element={<PartyRecords kind="client" />} />
      <Route path="/clients/:id" element={<PartyRecords kind="client" />} />
      <Route path="/templates" element={<Templates />} />
      <Route path="/library" element={<Library />} />
      <Route path="/new" element={<CreateEnvelope />} />
      <Route path="/envelopes/:id" element={<EnvelopeDetail />} />
    </Routes>
  );

  if (user && !publicRoom) {
    return <StaffShell onSignOut={signOut}>{staffRoutes}</StaffShell>;
  }

  return (
    <div className={publicRoom ? "app-shell public-room" : "app-shell"}>
      <header className="topbar">
        <Brand />
      </header>
      <main className="main">
        <div className="main-column">
          {publicRoom ? (
            <Routes>
              <Route path="/sign/:token" element={<SignRoom />} />
              <Route path="/diligence/:token" element={<DiligenceRoom />} />
            </Routes>
          ) : !ready ? (
            <p className="muted">Loading…</p>
          ) : (
            <Login onSuccess={setUser} />
          )}
        </div>
      </main>
    </div>
  );
}
